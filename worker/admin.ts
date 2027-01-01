import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { STATUSES } from '../shared/statuses'
import { allow, saveSetting, type Account, type Env, type OrderRow, type ProductRow, type Settings } from './db'
import { content, int, Invalid, network, phone, province, text, type Body } from './input'
import { sendDue } from './meta'
import { isSheetUrl, PENDING, postToSheet, sheetKey, syncSheet } from './sheet'

const COOKIE = 'watch_admin'
const cookieOptions = { path: '/', prefix: 'host', secure: true, httpOnly: true, sameSite: 'Strict' } as const
const SESSION_DAYS = 30
const MAX_IMAGE = 900_000 // حد D1 للصف الواحد 2MB
const PAGE = 30

// ---------- الدخول ----------
const bytes = (value: string) => new TextEncoder().encode(value)
const toHex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16))

/** الصيغة: pbkdf2$عدد الدورات$salt$hash. الدورات قليلة لأن الخطة المجانية تحدد وقت المعالج. */
async function hashPassword(password: string, salt = toHex(crypto.getRandomValues(new Uint8Array(16)).buffer), rounds = 25_000) {
  const key = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveBits'])
  const params = { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: rounds }
  return `pbkdf2$${rounds}$${salt}$${toHex(await crypto.subtle.deriveBits(params, key, 256))}`
}

async function checkPassword(password: string, hash: string) {
  const [, rounds, salt] = hash.split('$')
  return crypto.subtle.timingSafeEqual(bytes(await hashPassword(password, salt, Number(rounds))), bytes(hash))
}

const normalUser = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '')

/** ADMIN_PASSWORD بـ Cloudflare هو باب الطوارئ: يفتح بأي يوزر إذا انّسى الرمز. */
async function checkLogin(env: Env, account: Account | null, username: unknown, password: unknown) {
  if (typeof password !== 'string' || !password || password.length > 200) return false
  const rescue = env.ADMIN_PASSWORD ?? ''
  if (rescue.length >= 10) {
    const [a, b] = await Promise.all([password, rescue].map((v) => crypto.subtle.digest('SHA-256', bytes(v))))
    if (crypto.subtle.timingSafeEqual(a, b)) return true
  }
  // نفحص الرمز حتى لو اليوزر غلط، فالوقت ما يكشف أي واحد الغلط
  return !!account && (await checkPassword(password, account.hash)) && normalUser(username) === account.username
}

// الحساب جزء من المفتاح، فتغيير الرمز يطلّع كل الأجهزة المسجلة
function sessionKey(env: Env, { secret, account }: Pick<Settings, 'secret' | 'account'>) {
  const raw = bytes(`${secret}:${account?.hash}:${env.ADMIN_PASSWORD}`)
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

async function newSession(env: Env, settings: Pick<Settings, 'secret' | 'account'>) {
  const expires = String(Date.now() + SESSION_DAYS * 86_400_000)
  return `${expires}.${toHex(await crypto.subtle.sign('HMAC', await sessionKey(env, settings), bytes(expires)))}`
}

async function validSession(env: Env, settings: Settings, token = '') {
  const [expires, mac = ''] = token.split('.')
  if (!(Number(expires) > Date.now()) || !/^[\da-f]{64}$/.test(mac)) return false
  return crypto.subtle.verify('HMAC', await sessionKey(env, settings), fromHex(mac), bytes(expires))
}

export const admin = new Hono<{ Bindings: Env; Variables: { settings: Settings } }>()

admin.use(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.header('Origin') !== new URL(c.req.url).origin) return c.json({ code: 'origin' }, 403)
  const settings = c.get('settings')
  if (!settings.account && (c.env.ADMIN_PASSWORD ?? '').length < 10) return c.json({ code: 'no_password' }, 503)
  if (c.req.path !== '/api/admin/login' && !(await validSession(c.env, settings, getCookie(c, COOKIE, 'host')))) {
    return c.json({ code: 'login' }, 401)
  }
  await next()
})

admin.post('/login', async (c) => {
  // حد لكل شبكة، وحد للكل حتى لو التخمين جاي من هواية عناوين
  const db = c.env.DB
  if (!(await allow(db, `login:${network(c.req.raw)}`, 10)) || !(await allow(db, 'login', 100))) {
    return c.json({ code: 'too_many' }, 429)
  }
  const { username, password } = await c.req.json<Body>()
  const settings = c.get('settings')
  if (!(await checkLogin(c.env, settings.account, username, password))) return c.json({ code: 'wrong' }, 403)
  setCookie(c, COOKIE, await newSession(c.env, settings), { ...cookieOptions, maxAge: SESSION_DAYS * 86_400 })
  return c.json({ ok: true })
})

admin.post('/logout', (c) => {
  deleteCookie(c, COOKIE, cookieOptions)
  return c.json({ ok: true })
})

// ---------- الإعدادات ----------
admin.get('/settings', async (c) => {
  const { content, meta, account, secret, sheet_url } = c.get('settings')
  const { token, ...visible } = meta // التوكن ما يرجع للمتصفح أبداً
  const pending = await c.env.DB.prepare(`SELECT count(*) AS n FROM watch_orders WHERE ${PENDING}`).first<number>('n')
  return c.json({
    content,
    meta: { ...visible, has_token: !!token },
    sheet: { url: sheet_url, key: await sheetKey(secret), pending },
    username: account?.username ?? '',
  })
})

admin.post('/account', async (c) => {
  if (!(await allow(c.env.DB, `login:${network(c.req.raw)}`, 10))) return c.json({ code: 'too_many' }, 429)
  const settings = c.get('settings')
  const body = await c.req.json<Body>()
  if (!(await checkLogin(c.env, settings.account, settings.account?.username, body.current))) return c.json({ code: 'wrong' }, 403)
  const username = normalUser(body.username)
  if (!/^[\w.-]{3,40}$/.test(username)) throw new Invalid('username')
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200) throw new Invalid('password')
  const account = { username, hash: await hashPassword(body.password) }
  await saveSetting(c.env.DB, 'account', account).run()
  const session = await newSession(c.env, { ...settings, account })
  setCookie(c, COOKIE, session, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400 })
  return c.json({ ok: true })
})

admin.post('/meta', async (c) => {
  const body = await c.req.json<Body>()
  const pixel_id = text(body.pixel_id ?? '', 'pixel_id', 0, 30)
  if (!/^\d*$/.test(pixel_id)) throw new Invalid('pixel_id')
  await saveSetting(c.env.DB, 'meta', {
    pixel_id,
    token: text(body.token ?? '', 'token', 0, 1000) || c.get('settings').meta.token, // فارغ = يبقى القديم
    test_code: text(body.test_code ?? '', 'test_code', 0, 40),
    iqd_per_usd: int(body.iqd_per_usd, 'iqd_per_usd', 100, 100_000),
  }).run()
  return c.json({ ok: true })
})

admin.post('/sheet', async (c) => {
  const db = c.env.DB
  const { secret, sheet_url } = c.get('settings')
  const url = text((await c.req.json<Body>()).url ?? '', 'sheet_url', 0, 300)
  if (url) {
    if (!isSheetUrl(url)) throw new Invalid('sheet_url')
    // نجرب قبل ما نحفظ، وهاي المحاولة هي اللي ترتب الشيت أول مرة
    const result = await postToSheet(url, secret, [])
    if (result !== 'ok') return c.json({ code: result }, 502)
  }
  const statements = [saveSetting(db, 'sheet', { url })]
  // رابط جديد ممكن يكون شيت جديد، فنرسل كل الطلبات من البداية
  if (url !== sheet_url) statements.push(db.prepare(`UPDATE watch_orders SET sheet_rev = 0`))
  await db.batch(statements)
  c.executionCtx.waitUntil(syncSheet(db, url, secret))
  return c.json({ ok: true })
})

admin.post('/content', async (c) => {
  const db = c.env.DB
  const form = await c.req.raw.formData()
  const image = await readImage(form)
  const old = c.get('settings').content.hero_image
  const next = content(JSON.parse(String(form.get('data'))))
  // الصورة يا تبقى نفسها، يا ترجع للأصلية، يا تجي وية هذا الطلب
  next.hero_image = image?.id ?? (next.hero_image && old)
  const statements = [saveSetting(db, 'content', next)]
  if (image) statements.push(saveImage(db, image))
  if (old && old !== next.hero_image) statements.push(db.prepare(`DELETE FROM watch_images WHERE id = ?`).bind(old))
  await db.batch(statements)
  return c.json({ hero_image: next.hero_image })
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

type Image = { id: string; mime: string; data: ArrayBuffer }

async function readImage(form: FormData): Promise<Image | null> {
  const file = form.get('image') as unknown as File | string | null
  if (!file || typeof file === 'string') return null
  const data = await file.arrayBuffer()
  const mime = isImage(new Uint8Array(data))
  if (!mime || data.byteLength > MAX_IMAGE) throw new Invalid('image')
  return { id: crypto.randomUUID(), mime, data }
}

/** النموذج: data = الحقول JSON، وimage = الصورة بعد ما صغرها المتصفح (اختيارية بالتعديل). */
async function readProduct(req: Request) {
  const form = await req.formData()
  const data = JSON.parse(String(form.get('data'))) as Body
  const features = String(data.features ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n')
  return {
    image: await readImage(form),
    name: text(data.name, 'name', 2, 60),
    color: text(data.color ?? '', 'color_name', 0, 30),
    tagline: text(data.tagline ?? '', 'tagline', 0, 120),
    features: text(features, 'features', 0, 600),
    price: int(data.price, 'price', 250, 100_000_000), // 25 بدل 25000 غلطة شائعة
    active: data.is_active === false ? 0 : 1,
    position: int(data.position ?? 0, 'position', 0, 999),
    stock: int(data.stock ?? 0, 'stock', -100_000, 100_000), // بالإضافة: الكمية. بالتعديل: زيادة أو نقصان
  }
}

const saveImage = (db: D1Database, image: Image) =>
  db.prepare(`INSERT INTO watch_images (id, mime, data) VALUES (?, ?, ?)`).bind(image.id, image.mime, image.data)

admin.post('/products', async (c) => {
  const p = await readProduct(c.req.raw)
  if (!p.image) throw new Invalid('image')
  if (p.stock < 0) throw new Invalid('stock')
  const slug = `watch-${crypto.randomUUID().slice(0, 8)}`
  await c.env.DB.batch([
    saveImage(c.env.DB, p.image),
    c.env.DB.prepare(
      `INSERT INTO watch_products (slug, name, color, tagline, features, price, is_active, position, stock, image_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(slug, p.name, p.color, p.tagline, p.features, p.price, p.active, p.position, p.stock, p.image.id),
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
      `UPDATE watch_products SET name = ?, color = ?, tagline = ?, features = ?, price = ?, is_active = ?, position = ?,
         stock = stock + ?, image_id = coalesce(?, image_id) WHERE id = ?`,
    ).bind(p.name, p.color, p.tagline, p.features, p.price, p.active, p.position, p.stock, p.image?.id ?? null, id),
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
export async function stockGuard(db: D1Database, productId: number, run: () => Promise<unknown>) {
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
  const status = Object.hasOwn(STATUSES, c.req.query('status') ?? '') ? c.req.query('status')! : ''
  const q = (c.req.query('q') ?? '').trim().slice(0, 60)
  // 0770 بالبحث، و964770 بالقاعدة
  const digits = q.replace(/\D/g, '').replace(/^(00964|964|0)/, '')
  const before = Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER
  const [orders, counts] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT id, status, product_name, unit_price, quantity, total, name, phone, province, address,
         purchase_capi, confirmed_capi, cancelled_capi, created_at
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
  if (typeof status !== 'string' || !Object.hasOwn(STATUSES, status)) throw new Invalid('status')
  const v = { ...order, ...body } as Body
  const quantity = int(v.quantity, 'quantity', 1, 100)
  const res = await stockGuard(db, order.product_id, () =>
    db.prepare(
      `UPDATE watch_orders SET status = ?1, total = total + (?2 - quantity) * unit_price, quantity = ?2,
         name = ?3, phone = ?4, province = ?5, address = ?6 WHERE id = ?7`,
    ).bind(
      status, quantity, text(v.name, 'name', 2, 80), phone(v.phone), province(v.province),
      text(v.address, 'address', 3, 200), id,
    ).run(),
  )
  const { meta, secret, sheet_url } = c.get('settings')
  c.executionCtx.waitUntil(Promise.allSettled([sendDue(db, meta), syncSheet(db, sheet_url, secret)]))
  return res
})
