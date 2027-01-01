import { Hono } from 'hono'
import { STATUSES, type Status } from '../shared/statuses'
import { admin, stockGuard } from './admin'
import { allow, parseSettings, readSettings, settingsQuery, setup, type Env, type OrderRow, type ProductRow, type Settings } from './db'
import { int, Invalid, network, phone, province, text, tracking, uuid, type Body } from './input'
import { enabled, orderData, sendBrowse, sendDue } from './meta'
import { sheetKey, syncSheet } from './sheet'

const BROWSE = ['ViewContent', 'AddToCart', 'InitiateCheckout']

const app = new Hono<{ Bindings: Env; Variables: { settings: Settings } }>()

/** كل شي تحتاجه صفحة الزبون. الكمية ما تطلع هنا أبداً، بس متوفرة أو لا. */
async function storefront(env: Env) {
  await setup(env.DB)
  const [settings, products] = await env.DB.batch<never>([
    settingsQuery(env.DB),
    env.DB.prepare(`SELECT * FROM watch_products WHERE is_active = 1 ORDER BY position, id`),
  ])
  const { content, meta } = parseSettings(env, settings.results)
  return {
    pixel_id: meta.pixel_id,
    content,
    products: (products.results as ProductRow[]).map((p) => ({
      id: p.slug,
      name: p.name,
      color: p.color,
      tagline: p.tagline,
      features: p.features.split('\n').filter(Boolean),
      price: p.price,
      image: p.image_id ? `/media/${p.image_id}` : '',
      look: p.look,
      available: p.stock > 0,
    })),
  }
}

/** نحط البيانات داخل الصفحة نفسها، فما تطلع نصوص قديمة وتتبدل كدام الزبون. */
app.get('/', async (c) => {
  // الصفحة تتغير وية التعديلات، فما نستخدم الـ ETag مال الملف الثابت
  const page = await c.env.ASSETS.fetch(new URL('/', c.req.url))
  const res = new Response(page.body, page)
  res.headers.delete('ETag')
  res.headers.set('Cache-Control', 'no-cache')
  let store: Awaited<ReturnType<typeof storefront>>
  try {
    store = await storefront(c.env)
  } catch (err) {
    console.error(err)
    return res // الصفحة تفتح وتحاول تجيب البيانات من ‎/api/store
  }
  const { content } = store
  const image = content.hero_image ? `/media/${content.hero_image}` : '/renders/hero-dress.webp'
  const set = (value: string) => ({ element: (el: Element) => void el.setAttribute('content', value) })
  return new HTMLRewriter()
    .on('title', { element: (el) => void el.setInnerContent(content.page_title) })
    .on('meta[name="description"]', set(content.page_description))
    .on('meta[name="theme-color"]', set(content.color))
    .on('meta[property="og:title"]', set(content.page_title))
    .on('meta[property="og:description"]', set(content.page_description))
    .on('meta[property="og:image"]', set(new URL(image, c.req.url).href))
    .on('head', {
      element(el) {
        const json = JSON.stringify(store).replaceAll('<', '\\u003c')
        el.append(`<script>window.__STORE__=${json}</script>`, { html: true })
      },
    })
    .transform(res)
})

app.use(async (c, next) => {
  await setup(c.env.DB)
  if (c.req.path.startsWith('/api/')) c.set('settings', await readSettings(c.env))
  await next()
  if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store')
})

app.onError((err, c) => {
  if (err instanceof Invalid || err instanceof SyntaxError) return c.json({ code: 'invalid', field: err.message }, 422)
  console.error(err)
  return c.json({ code: 'error' }, 500)
})

app.route('/api/admin', admin)

app.get('/api/store', async (c) => c.json(await storefront(c.env)))

app.post('/api/orders', async (c) => {
  const db = c.env.DB
  const { content, meta, secret, sheet_url } = c.get('settings')
  // إذا عداد المحاولات عطل، الطلب أهم منه
  const allowed = await allow(db, `order:${network(c.req.raw)}`, 20).catch(() => true)
  if (!allowed) return c.json({ code: 'too_many' }, 429)

  const body = await c.req.json<Body>()
  const track = tracking(body, c.req.raw)
  const ref = uuid(body.ref)
  const slug = text(body.product_id, 'product_id', 1, 60)
  const quantity = int(body.quantity, 'quantity', 1, 5)
  const expected = int(body.expected_total, 'expected_total', 0, 1e9)

  // السعر من قاعدة البيانات، والطلب ينحفظ بس إذا الكمية تكفي والسعر نفس اللي شافه الزبون.
  // نفس الـ ref (ضغطتين أو إعادة محاولة) ما يسوي طلب ثاني، ونرجع الطلب الأول.
  const [, order, product] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `INSERT INTO watch_orders (ref, product_id, product_slug, product_name, unit_price, quantity, total,
         gift_wrap, gift_text, name, phone, province, address, source_url, client_ip, user_agent, fbp, fbc)
       SELECT ?1, id, slug, name || iif(color = '', '', '، ' || color), price, ?2, price * ?2 + ?3, 0, '',
         ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14
       FROM watch_products WHERE slug = ?4 AND is_active = 1 AND stock >= ?2 AND price * ?2 + ?3 = ?5
       ON CONFLICT (ref) DO NOTHING`,
    ).bind(
      ref, quantity, content.delivery_fee, slug, expected,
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
  c.executionCtx.waitUntil(Promise.allSettled([sendDue(db, meta), syncSheet(db, sheet_url, secret)]))
  return c.json({ number: saved.id, total: saved.total, event_id: saved.ref, pixel: orderData(meta, saved) })
})

app.post('/api/events', async (c) => {
  const { meta } = c.get('settings')
  if (!enabled(meta)) return c.body(null, 204)
  // شبكات الموبايل تجمع هواية زبائن على IP واحد، فالحد عالي
  if (!(await allow(c.env.DB, `event:${network(c.req.raw)}`, 1000).catch(() => true))) return c.body(null, 429)
  const body = await c.req.json<Body>()
  const { source_url, ...browser } = tracking(body, c.req.raw)
  const name = text(body.name, 'name', 1, 30)
  if (!BROWSE.includes(name)) throw new Invalid('name')
  const event_id = uuid(body.event_id)
  const product = await c.env.DB.prepare(`SELECT slug, price FROM watch_products WHERE slug = ?`)
    .bind(text(body.product_id, 'product_id', 1, 60))
    .first<{ slug: string; price: number }>()
  if (product) c.executionCtx.waitUntil(sendBrowse(meta, name, event_id, source_url, browser, product))
  return c.body(null, 204)
})

/** صاحب المتجر غيّر الحالة من الشيت. الرمز هو الحماية، لأن الطلب جاي من كوكل بدون تسجيل دخول. */
app.post('/api/sheet', async (c) => {
  const db = c.env.DB
  const { secret, meta } = c.get('settings')
  const { key, changes } = await c.req.json<Body>()
  const mine = new TextEncoder().encode(await sheetKey(secret))
  const sent = new TextEncoder().encode(String(key))
  if (sent.length !== mine.length || !crypto.subtle.timingSafeEqual(sent, mine)) return c.json({ code: 'key' }, 403)
  if (!Array.isArray(changes) || changes.length > 10) throw new Invalid('changes')

  const results: Record<string, string> = {}
  for (const change of changes as Body[]) {
    const id = int(change.id, 'id', 1, Number.MAX_SAFE_INTEGER)
    const status = (Object.keys(STATUSES) as Status[]).find((s) => STATUSES[s] === change.status)
    if (!status) throw new Invalid('status')
    const order = await db.prepare(`SELECT product_id FROM watch_orders WHERE id = ?`).bind(id).first<OrderRow>()
    if (!order) {
      results[id] = 'missing'
      continue
    }
    // الشيت عنده الحالة الجديدة، فما نرجعها إله: sheet_rev يلحق rev إذا ماكو تعديل ثاني ينتظر
    const res = await stockGuard(db, order.product_id, () =>
      db.prepare(`UPDATE watch_orders SET status = ?1, sheet_rev = iif(sheet_rev = rev, rev + 1, sheet_rev) WHERE id = ?2 AND status <> ?1`)
        .bind(status, id).run(),
    )
    results[id] = res.ok ? 'ok' : 'not_enough'
  }
  c.executionCtx.waitUntil(sendDue(db, meta))
  return c.json({ results })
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
    const { meta, secret, sheet_url } = await readSettings(env)
    // عطل بواحد منهم ما يوقف الثاني
    await Promise.allSettled([sendDue(env.DB, meta), syncSheet(env.DB, sheet_url, secret)])
    await env.DB.prepare(`DELETE FROM watch_limits WHERE hour < ?`).bind(Math.floor(Date.now() / 3_600_000)).run()
  },
} satisfies ExportedHandler<Env>
