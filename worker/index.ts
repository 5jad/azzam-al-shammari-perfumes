import { Hono } from 'hono'
import { admin } from './admin'
import { allow, setup, type Env, type OrderRow, type ProductRow } from './db'
import { DELIVERY_FEE, int, Invalid, network, phone, province, text, tracking, uuid, type Body } from './input'
import { enabled, orderData, pixelId, sendBrowse, sendDue } from './meta'

const app = new Hono<{ Bindings: Env }>()

app.use(async (c, next) => {
  await setup(c.env.DB)
  await next()
  if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store')
})

app.onError((err, c) => {
  if (err instanceof Invalid || err instanceof SyntaxError) return c.json({ code: 'invalid', field: err.message }, 422)
  console.error(err)
  return c.json({ code: 'error' }, 500)
})

app.route('/api/admin', admin)

/** الكمية ما تطلع هنا أبداً، بس متوفرة أو لا. */
app.get('/api/store', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM watch_products WHERE is_active = 1 ORDER BY position, id`,
  ).all<ProductRow>()
  return c.json({
    pixel_id: pixelId(c.env),
    products: results.map((p) => ({
      id: p.slug,
      name: p.name,
      tagline: p.tagline,
      features: p.features.split('\n').filter(Boolean),
      price: p.price,
      image: p.image_id ? `/media/${p.image_id}` : '',
      look: p.look,
      available: p.stock > 0,
    })),
  })
})

app.post('/api/orders', async (c) => {
  const db = c.env.DB
  // إذا عداد المحاولات عطل، الطلب أهم منه
  const allowed = await allow(db, `order:${network(c.req.raw)}`, 20).catch(() => true)
  if (!allowed) return c.json({ code: 'too_many' }, 429)

  const body = await c.req.json<Body>()
  const track = tracking(body, c.req.raw)
  const ref = uuid(body.ref)
  const slug = text(body.product_id, 'product_id', 1, 60)
  const quantity = int(body.quantity, 'quantity', 1, 5)
  const expected = int(body.expected_total, 'expected_total', 0, 1e9)
  const wrap = body.gift_wrap === true

  // السعر من قاعدة البيانات، والطلب ينحفظ بس إذا الكمية تكفي والسعر نفس اللي شافه الزبون.
  // نفس الـ ref (ضغطتين أو إعادة محاولة) ما يسوي طلب ثاني، ونرجع الطلب الأول.
  const [, order, product] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `INSERT INTO watch_orders (ref, product_id, product_slug, product_name, unit_price, quantity, total,
         gift_wrap, gift_text, name, phone, province, address, source_url, client_ip, user_agent, fbp, fbc)
       SELECT ?1, id, slug, name, price, ?2, price * ?2 + ?3, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16
       FROM watch_products WHERE slug = ?4 AND is_active = 1 AND stock >= ?2 AND price * ?2 + ?3 = ?5
       ON CONFLICT (ref) DO NOTHING`,
    ).bind(
      ref, quantity, DELIVERY_FEE, slug, expected, wrap ? 1 : 0, wrap ? text(body.gift_text ?? '', 'gift_text', 0, 90) : '',
      text(body.name, 'name', 2, 80), phone(body.phone), province(body.province), text(body.address, 'address', 3, 200),
      track.source_url, track.client_ip, track.user_agent, track.fbp, track.fbc,
    ),
    db.prepare(`SELECT * FROM watch_orders WHERE ref = ?`).bind(ref),
    db.prepare(`SELECT * FROM watch_products WHERE slug = ? AND is_active = 1`).bind(slug),
  ])

  const saved = order.results[0] as OrderRow | undefined
  if (!saved) {
    const p = product.results[0] as ProductRow | undefined
    if (!p || p.stock === 0) return c.json({ code: 'sold_out' }, 409)
    return c.json({ code: p.stock < quantity ? 'not_enough' : 'price_changed' }, 409)
  }
  c.executionCtx.waitUntil(sendDue(c.env))
  return c.json({ number: saved.id, total: saved.total, event_id: saved.ref, pixel: orderData(c.env, saved) })
})

app.post('/api/events', async (c) => {
  if (!enabled(c.env)) return c.body(null, 204)
  // شبكات الموبايل تجمع هواية زبائن على IP واحد، فالحد عالي
  if (!(await allow(c.env.DB, `event:${network(c.req.raw)}`, 1000).catch(() => true))) return c.body(null, 429)
  const body = await c.req.json<Body>()
  const { source_url, ...browser } = tracking(body, c.req.raw)
  if (body.name !== 'ViewContent' && body.name !== 'InitiateCheckout') throw new Invalid('name')
  const event_id = uuid(body.event_id)
  const product = await c.env.DB.prepare(`SELECT slug, price FROM watch_products WHERE slug = ?`)
    .bind(text(body.product_id, 'product_id', 1, 60))
    .first<{ slug: string; price: number }>()
  if (product) c.executionCtx.waitUntil(sendBrowse(c.env, body.name, event_id, source_url, browser, product))
  return c.body(null, 204)
})

app.get('/media/:id', async (c) => {
  const image = await c.env.DB.prepare(`SELECT mime, data FROM watch_images WHERE id = ?`)
    .bind(c.req.param('id'))
    .first<{ mime: string; data: number[] }>()
  if (!image) return c.notFound()
  return new Response(new Uint8Array(image.data), {
    headers: {
      'Content-Type': image.mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=31536000, immutable', // كل صورة جديدة إلها id جديد
    },
  })
})

export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    await setup(env.DB)
    await sendDue(env)
    await env.DB.prepare(`DELETE FROM watch_limits WHERE hour < ?`).bind(Math.floor(Date.now() / 3_600_000)).run()
  },
} satisfies ExportedHandler<Env>
