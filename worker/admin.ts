import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { allow, setup, type Env, type OrderRow, type ProductRow } from './db'
import { int, Invalid, network, phone, province, text, type Body } from './input'
import { sendDue } from './meta'

const COOKIE = 'watch_admin'
const cookieOptions = { path: '/', prefix: 'host', secure: true, httpOnly: true, sameSite: 'Strict' } as const
const SESSION_DAYS = 30
const MIN_PASSWORD = 10
const MAX_IMAGE = 900_000 // حد D1 للصف الواحد 2MB
const PAGE = 30
const STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled']

const bytes = (value: string) => new TextEncoder().encode(value)

// كلمة المرور جزء من المفتاح، فتغييرها يطلّع كل الأجهزة المسجلة
async function sessionKey(env: Env) {
  const raw = bytes(`${await setup(env.DB)}:${env.ADMIN_PASSWORD}`)
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

async function samePassword(a: string, b: string) {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest('SHA-256', bytes(v))))
  return crypto.subtle.timingSafeEqual(x, y)
}

async function validSession(env: Env, token = '') {
  const [expires, mac = ''] = token.split('.')
  if (!(Number(expires) > Date.now()) || !/^([\da-f]{2}){32}$/.test(mac)) return false
  const signature = Uint8Array.from(mac.match(/../g)!, (h) => parseInt(h, 16))
  return crypto.subtle.verify('HMAC', await sessionKey(env), signature, bytes(expires))
}

export const admin = new Hono<{ Bindings: Env }>()

admin.use(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.header('Origin') !== new URL(c.req.url).origin) return c.json({ code: 'origin' }, 403)
  // بدون كلمة مرور قوية الأدمن يبقى مقفول
  const password = c.env.ADMIN_PASSWORD ?? ''
  if (password.length < MIN_PASSWORD || password.startsWith('ChangeMe')) return c.json({ code: 'no_password' }, 503)
  if (c.req.path !== '/api/admin/login' && !(await validSession(c.env, getCookie(c, COOKIE, 'host')))) {
    return c.json({ code: 'login' }, 401)
  }
  await next()
})

admin.post('/login', async (c) => {
  if (!(await allow(c.env.DB, `login:${network(c.req.raw)}`, 10))) return c.json({ code: 'too_many' }, 429)
  const { password } = await c.req.json<Body>()
  if (typeof password !== 'string' || !(await samePassword(password, c.env.ADMIN_PASSWORD!))) {
    return c.json({ code: 'wrong' }, 403)
  }
  const expires = String(Date.now() + SESSION_DAYS * 86_400_000)
  const mac = await crypto.subtle.sign('HMAC', await sessionKey(c.env), bytes(expires))
  const hex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('')
  setCookie(c, COOKIE, `${expires}.${hex}`, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400 })
  return c.json({ ok: true })
})

admin.post('/logout', (c) => {
  deleteCookie(c, COOKIE, cookieOptions)
  return c.json({ ok: true })
})

// ---------- الساعات ----------
const listProducts = (db: D1Database) =>
  db.prepare(
    `SELECT p.*, EXISTS (SELECT 1 FROM watch_orders o WHERE o.product_id = p.id) AS has_orders
     FROM watch_products p ORDER BY position, id`,
  ).all<ProductRow & { has_orders: number }>()

admin.get('/products', async (c) => c.json((await listProducts(c.env.DB)).results))

function isImage(b: Uint8Array): string | null {
  const ascii = String.fromCharCode(...b.subarray(0, 12))
  if (ascii.startsWith('RIFF') && ascii.endsWith('WEBP')) return 'image/webp'
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : null
}

/** النموذج: data = الحقول JSON، وimage = الصورة بعد ما صغرها المتصفح (اختيارية بالتعديل). */
async function readProduct(req: Request) {
  const form = await req.formData()
  const data = JSON.parse(String(form.get('data'))) as Body
  const file = form.get('image') as unknown as File | string | null
  let image: { id: string; mime: string; data: ArrayBuffer } | null = null
  if (file && typeof file !== 'string') {
    const buffer = await file.arrayBuffer()
    const mime = isImage(new Uint8Array(buffer))
    if (!mime || buffer.byteLength > MAX_IMAGE) throw new Invalid('image')
    image = { id: crypto.randomUUID(), mime, data: buffer }
  }
  const features = String(data.features ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
  return {
    image,
    name: text(data.name, 'name', 2, 60),
    tagline: text(data.tagline ?? '', 'tagline', 0, 120),
    features: text(features, 'features', 0, 600),
    price: int(data.price, 'price', 250, 100_000_000), // 25 بدل 25000 غلطة شائعة
    active: data.is_active === false ? 0 : 1,
    position: int(data.position ?? 0, 'position', 0, 999),
    stock: int(data.stock ?? 0, 'stock', -100_000, 100_000), // بالإضافة: الكمية. بالتعديل: زيادة أو نقصان
  }
}

const saveImage = (db: D1Database, image: { id: string; mime: string; data: ArrayBuffer }) =>
  db.prepare(`INSERT INTO watch_images (id, mime, data) VALUES (?, ?, ?)`).bind(image.id, image.mime, image.data)

admin.post('/products', async (c) => {
  const p = await readProduct(c.req.raw)
  if (!p.image) throw new Invalid('image')
  if (p.stock < 0) throw new Invalid('stock')
  const slug = `watch-${crypto.randomUUID().slice(0, 8)}`
  await c.env.DB.batch([
    saveImage(c.env.DB, p.image),
    c.env.DB.prepare(
      `INSERT INTO watch_products (slug, name, tagline, features, price, is_active, position, stock, image_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(slug, p.name, p.tagline, p.features, p.price, p.active, p.position, p.stock, p.image.id),
  ])
  return c.json({ ok: true }, 201)
})

admin.post('/products/:id', async (c) => {
  const db = c.env.DB
  const id = Number(c.req.param('id'))
  const p = await readProduct(c.req.raw)
  const old = await db.prepare(`SELECT * FROM watch_products WHERE id = ?`).bind(id).first<ProductRow>()
  if (!old) return c.json({ code: 'missing' }, 404)
  // المخزون ينزاد وينقص بس: لو ينكتب رقم مباشر، الطلبات اللي توصل والصفحة مفتوحة تنمسح من الحساب
  const statements = [
    db.prepare(
      `UPDATE watch_products SET name = ?, tagline = ?, features = ?, price = ?, is_active = ?, position = ?,
         stock = stock + ?, image_id = coalesce(?, image_id) WHERE id = ?`,
    ).bind(p.name, p.tagline, p.features, p.price, p.active, p.position, p.stock, p.image?.id ?? null, id),
  ]
  if (p.image) {
    statements.push(saveImage(db, p.image))
    if (old.image_id) statements.push(db.prepare(`DELETE FROM watch_images WHERE id = ?`).bind(old.image_id))
  }
  return stockGuard(db, id, () => db.batch(statements))
})

admin.delete('/products/:id', async (c) => {
  const db = c.env.DB
  const id = c.req.param('id')
  const free = `id = ?1 AND NOT EXISTS (SELECT 1 FROM watch_orders WHERE product_id = ?1)`
  const [, gone] = await db.batch([
    db.prepare(`DELETE FROM watch_images WHERE id = (SELECT image_id FROM watch_products WHERE ${free})`).bind(id),
    db.prepare(`DELETE FROM watch_products WHERE ${free} RETURNING id`).bind(id),
  ])
  return gone.results.length ? c.json({ ok: true }) : c.json({ code: 'has_orders' }, 409)
})

/** ينفذ التغيير، وإذا المخزون ما يكفي (CHECK) يرجع المتوفر. */
async function stockGuard(db: D1Database, productId: number, run: () => Promise<unknown>) {
  try {
    await run()
    return Response.json({ ok: true })
  } catch (err) {
    if (!String(err).includes('CHECK constraint failed: stock')) throw err
    const left = await db.prepare(`SELECT stock FROM watch_products WHERE id = ?`).bind(productId).first<number>('stock')
    return Response.json({ code: 'not_enough', left }, { status: 409 })
  }
}

// ---------- الطلبات ----------
admin.get('/orders', async (c) => {
  const db = c.env.DB
  const status = STATUSES.includes(c.req.query('status') ?? '') ? c.req.query('status')! : ''
  const q = (c.req.query('q') ?? '').trim().slice(0, 60)
  // 0770 بالبحث، و964770 بالقاعدة
  const digits = q.replace(/\D/g, '').replace(/^(00964|964|0)/, '')
  const before = Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER
  const [orders, counts] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT id, status, product_name, unit_price, quantity, total, gift_wrap, gift_text, name, phone, province, address,
         purchase_capi, confirmed_capi, created_at
       FROM watch_orders
       WHERE id < ?1 AND (?2 = '' OR status = ?2)
         AND (?3 = '' OR instr(name, ?3) > 0 OR (?4 != '' AND (instr(phone, ?4) > 0 OR id = CAST(?4 AS INTEGER))))
       ORDER BY id DESC LIMIT ?5`,
    ).bind(before, status, q, digits, PAGE + 1),
    db.prepare(`SELECT status, count(*) AS n FROM watch_orders GROUP BY status`),
  ])
  return c.json({
    orders: orders.results.slice(0, PAGE),
    more: orders.results.length > PAGE,
    counts: Object.fromEntries(counts.results.map((r) => [r.status, r.n])),
  })
})

admin.post('/orders/:id', async (c) => {
  const db = c.env.DB
  const id = Number(c.req.param('id'))
  const body = await c.req.json<Body>()
  const order = await db.prepare(`SELECT * FROM watch_orders WHERE id = ?`).bind(id).first<OrderRow>()
  if (!order) return c.json({ code: 'missing' }, 404)
  const status = body.status ?? order.status
  if (typeof status !== 'string' || !STATUSES.includes(status)) throw new Invalid('status')
  const v = { ...order, ...body } as Body
  const quantity = int(v.quantity, 'quantity', 1, 100)
  const res = await stockGuard(db, order.product_id, () =>
    db.prepare(
      `UPDATE watch_orders SET status = ?1, total = total + (?2 - quantity) * unit_price, quantity = ?2,
         name = ?3, phone = ?4, province = ?5, address = ?6, gift_text = ?7 WHERE id = ?8`,
    ).bind(
      status, quantity, text(v.name, 'name', 2, 80), phone(v.phone), province(v.province),
      text(v.address, 'address', 3, 200), text(v.gift_text, 'gift_text', 0, 90), id,
    ).run(),
  )
  c.executionCtx.waitUntil(sendDue(c.env))
  return res
})
