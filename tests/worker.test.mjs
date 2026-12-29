// يشغّل الـ Worker الحقيقي بـ workerd وقاعدة D1 محلية، ويرد مكان ميتا.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'

const ORIGIN = 'https://shop.test'
const PASSWORD = 'correct horse battery'
const PRICE = 35000
const WEBP = new Uint8Array(300_000).fill(7)
WEBP.set(Buffer.from('RIFF0000WEBP'))

let mf, db, calls, metaStatus

const options = (bindings) => convertV4MiniflareOptions({
  modules: true,
  stripCfConnectingIp: false,
  scriptPath: '.wrangler/test/index.js',
  compatibilityDate: '2026-11-01',
  d1Databases: ['DB'],
  bindings,
  outboundService: async (req) => {
    calls.push({ url: req.url, body: await req.json() })
    return new Response('{}', { status: metaStatus })
  },
})
const KEYS = { ADMIN_PASSWORD: PASSWORD, META_PIXEL_ID: '123', META_ACCESS_TOKEN: 'secret-token' }

before(async () => {
  calls = []
  mf = new Miniflare(options(KEYS))
  db = await mf.getD1Database('DB')
})
after(() => mf.dispose())
beforeEach(async () => {
  metaStatus = 200
  await call('/api/store')
  await db.batch([
    db.prepare('DELETE FROM watch_outbox'), db.prepare('DELETE FROM watch_orders'), db.prepare('DELETE FROM watch_limits'),
    db.prepare(`DELETE FROM watch_products WHERE slug NOT IN ('tomi-steel', 'casio-digital')`),
    db.prepare(`UPDATE watch_products SET stock = 50, price = ${PRICE}, is_active = 1`),
  ])
  calls.length = 0
})

let ip = 0
const call = (path, { method = 'GET', json, body, headers = {}, on = mf } = {}) =>
  on.dispatchFetch(ORIGIN + path, {
    method,
    body: json ? JSON.stringify(json) : body,
    headers: { Origin: ORIGIN, 'CF-Connecting-IP': `10.0.${ip >> 8}.${ip++ & 255}`, ...headers },
  })
const payload = (over = {}) => ({
  ref: randomUUID(), product_id: 'tomi-steel', quantity: 1, expected_total: PRICE * (over.quantity ?? 1),
  gift_wrap: true, gift_text: 'ألف مبروك', name: 'علي حسن كريم', phone: '٠٧٧٠ ١٢٣ ٤٥٦٧', province: 'wasit',
  address: 'الكوت، الهورة', source_url: `${ORIGIN}/?fbclid=AbC`, fbp: 'fb.1.1.2', fbc: 'fb.1.1.AbC', ...over,
})
const buy = (over, headers) => call('/api/orders', { method: 'POST', json: payload(over), headers })
const stock = (slug = 'tomi-steel') => db.prepare('SELECT stock FROM watch_products WHERE slug = ?').bind(slug).first('stock')
const setStock = (n) => db.prepare(`UPDATE watch_products SET stock = ? WHERE slug = 'tomi-steel'`).bind(n).run()
const orders = async () => (await db.prepare('SELECT * FROM watch_orders ORDER BY id').all()).results
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  assert.fail('timeout')
}
let cookie
async function admin(path, opts = {}) {
  if (!cookie) {
    const res = await call('/api/admin/login', { method: 'POST', json: { password: PASSWORD } })
    cookie = res.headers.get('set-cookie').split(';')[0]
  }
  return call(`/api/admin/${path}`, { ...opts, headers: { Cookie: cookie, ...opts.headers } })
}
const form = (data, image) => {
  const f = new FormData()
  f.set('data', JSON.stringify({ name: 'ساعة جديدة', tagline: '', features: 'سطر\n\n سطرين ', price: 30000, stock: 4, position: 5, ...data }))
  if (image) f.set('image', new Blob([image]))
  // نحوله bytes حتى يمر من نسخة undici مال miniflare
  const raw = new globalThis.Response(f)
  return raw.arrayBuffer().then((body) => ({ method: 'POST', body, headers: { 'Content-Type': raw.headers.get('Content-Type') } }))
}

test('أول تشغيل: ساعتين بمخزون صفر، والتشغيل الثاني ما يكررهم', async () => {
  const fresh = new Miniflare(options({}))
  const results = await Promise.all([1, 2, 3].map(() => call('/api/store', { on: fresh }).then((r) => r.json())))
  for (const r of results) assert.deepEqual(r.products.map((p) => [p.id, p.available]), [['tomi-steel', false], ['casio-digital', false]])
  assert.equal((await call('/api/admin/products', { on: fresh })).status, 503)
  await fresh.dispose()
})

test('الكمية ما تطلع للزبون', async () => {
  await setStock(7)
  const body = await (await call('/api/store')).json()
  assert.deepEqual(Object.keys(body.products[0]).sort(), ['available', 'features', 'id', 'image', 'look', 'name', 'price', 'tagline'])
  assert.equal(body.products[0].available, true)
  assert.equal(body.pixel_id, '123')
  assert.ok(!JSON.stringify(body).includes('secret-token'))
})

test('الطلب ينحفظ وPurchase يطابق البكسل', async () => {
  const data = payload({ quantity: 2 })
  const res = await call('/api/orders', { method: 'POST', json: data, headers: { 'CF-Connecting-IP': '5.6.7.8', 'User-Agent': 'UA' } })
  const body = await res.json()
  assert.equal(res.status, 200)
  await until(async () => (await orders())[0].purchase_capi === 'sent')
  const [o] = await orders()
  assert.equal(o.phone, '9647701234567')
  assert.equal(o.total, PRICE * 2)
  assert.equal(calls.length, 1)
  assert.ok(!calls[0].url.includes('secret-token'))
  const event = calls[0].body.data[0]
  assert.equal(event.event_name, 'Purchase')
  assert.equal(event.event_id, data.ref)
  assert.equal(body.event_id, data.ref)
  assert.equal(event.custom_data.value, body.pixel.value)
  assert.equal(event.custom_data.value, 53.44)
  assert.equal(event.user_data.client_ip_address, '5.6.7.8')
  assert.equal(event.user_data.fbc, 'fb.1.1.AbC')
  assert.match(event.user_data.ph[0], /^[\da-f]{64}$/)
  assert.ok(!JSON.stringify(event).includes('9647701234567'))
})

test('ما يطلب أكثر من المتوفر', async () => {
  await setStock(3)
  assert.equal((await buy({ quantity: 2 })).status, 200)
  const res = await buy({ quantity: 2 })
  assert.deepEqual([res.status, await res.json()], [409, { code: 'not_enough' }])
  assert.equal(await stock(), 1)
  assert.equal((await buy()).status, 200)
  assert.deepEqual(await (await buy()).json(), { code: 'sold_out' })
  assert.equal((await orders()).length, 2)
})

test('8 زبائن بنفس اللحظة على 3 قطع: 3 بس ينجحون', async () => {
  await setStock(3)
  const codes = (await Promise.all(Array.from({ length: 8 }, () => buy()))).map((r) => r.status).sort()
  assert.deepEqual(codes, [200, 200, 200, 409, 409, 409, 409, 409])
  assert.equal(await stock(), 0)
})

test('نفس الـ ref بنفس اللحظة: طلب واحد وحدث واحد', async () => {
  await setStock(1)
  const ref = randomUUID()
  const bodies = await Promise.all((await Promise.all(Array.from({ length: 6 }, () => buy({ ref })))).map((r) => r.json()))
  assert.equal(new Set(bodies.map((b) => b.number)).size, 1)
  await until(async () => (await orders())[0].purchase_capi === 'sent')
  assert.equal((await orders()).length, 1)
  assert.equal(calls.length, 1)
})

test('السعر من السيرفر، والمخفية ما تنباع', async () => {
  assert.deepEqual(await (await buy({ expected_total: 1 })).json(), { code: 'price_changed' })
  await db.prepare('UPDATE watch_products SET is_active = 0').run()
  assert.deepEqual(await (await buy()).json(), { code: 'sold_out' })
  assert.equal((await orders()).length, 0)
})

test('البيانات الغلط تنرفض والتتبع الغلط ما يوقف الطلب', async () => {
  for (const bad of [{ phone: '0770123' }, { phone: '0111234567890' }, { province: 'x' }, { quantity: 0 }, { quantity: 6 },
    { quantity: '1' }, { name: ' ' }, { ref: 'x' }, { address: '' }]) {
    assert.equal((await buy({ expected_total: PRICE, ...bad })).status, 422, JSON.stringify(bad))
  }
  assert.equal((await call('/api/orders', { method: 'POST', body: '{' })).status, 422)
  assert.equal(await stock(), 50)
  assert.equal((await buy({ source_url: 'https://evil.com/', fbp: '<script>', fbc: 5 })).status, 200)
  const [o] = await orders()
  assert.deepEqual([o.source_url, o.fbp, o.fbc], [`${ORIGIN}/`, '', ''])
})

test('صيغ الموبايل العراقية', async () => {
  for (const phone of ['07701234567', '+964 770 123 4567', '009647701234567', '7701234567', '+96407701234567']) {
    assert.equal((await buy({ phone })).status, 200, phone)
  }
  assert.ok((await orders()).every((o) => o.phone === '9647701234567'))
})

test('ميتا عطلت: الطلب محفوظ، والـ cron يعيد الإرسال', async () => {
  metaStatus = 503
  assert.equal((await buy()).status, 200)
  await until(async () => (await db.prepare('SELECT tries FROM watch_outbox').first('tries')) === 1 && calls.length === 1)
  metaStatus = 200
  const worker = await mf.getWorker()
  await worker.scheduled({ cron: '*/5 * * * *' })
  assert.equal(calls.length, 1, 'بعده ما حان وقته')
  await db.prepare('UPDATE watch_outbox SET next_at = 0').run()
  await worker.scheduled({ cron: '*/5 * * * *' })
  assert.equal((await orders())[0].purchase_capi, 'sent')
  assert.equal(calls[0].body.data[0].event_id, calls[1].body.data[0].event_id)
  metaStatus = 400
  await buy()
  await until(async () => (await orders())[1].purchase_capi === 'failed')
})

test('أحداث التصفح', async () => {
  const event = { name: 'ViewContent', event_id: randomUUID(), product_id: 'tomi-steel', source_url: `${ORIGIN}/` }
  assert.equal((await call('/api/events', { method: 'POST', json: event })).status, 204)
  await until(() => calls.length === 1)
  assert.equal(calls[0].body.data[0].event_id, event.event_id)
  assert.equal((await call('/api/events', { method: 'POST', json: { ...event, name: 'Purchase' } })).status, 422)
})

test('حد الطلبات لكل IP', async () => {
  const codes = []
  for (let i = 0; i < 21; i++) codes.push((await buy({}, { 'CF-Connecting-IP': '9.9.9.9' })).status)
  assert.equal(codes[19], 200)
  assert.equal(codes[20], 429)
  assert.equal((await buy({}, { 'CF-Connecting-IP': '9.9.9.8' })).status, 200)
})

test('الأدمن مقفول بدون تسجيل دخول', async () => {
  for (const [path, method] of [['products', 'GET'], ['orders', 'GET'], ['products', 'POST'], ['orders/1', 'POST'], ['products/1', 'DELETE']]) {
    assert.equal((await call(`/api/admin/${path}`, { method })).status, 401, path)
  }
  const forged = `__Host-watch_admin=${Date.now() + 1e9}.${'0'.repeat(64)}`
  assert.equal((await call('/api/admin/orders', { headers: { Cookie: forged } })).status, 401)
  assert.equal((await admin('orders')).status, 200)
  assert.equal((await admin('products/1', { method: 'DELETE', headers: { Origin: 'https://evil.com' } })).status, 403)
  const headers = { 'CF-Connecting-IP': '8.8.8.8' }
  const codes = []
  for (let i = 0; i < 11; i++) codes.push((await call('/api/admin/login', { method: 'POST', json: { password: 'x' }, headers })).status)
  assert.deepEqual([codes[0], codes[9], codes[10]], [403, 403, 429])
})

test('الأدمن يضيف ساعة بصورة ويعدلها ويحذفها', async () => {
  assert.equal((await admin('products', await form({}))).status, 422)
  assert.equal((await admin('products', await form({}, Buffer.from('<svg onload=alert(1)>')))).status, 422)
  assert.equal((await admin('products', await form({ price: 25 }, WEBP))).status, 422)
  assert.equal((await admin('products', await form({}, WEBP))).status, 201)
  const item = (await (await call('/api/store')).json()).products.at(-1)
  assert.deepEqual(item.features, ['سطر', 'سطرين'])
  const img = await call(item.image)
  assert.equal(img.headers.get('content-type'), 'image/webp')
  assert.deepEqual(new Uint8Array(await img.arrayBuffer()), WEBP)

  const { id } = (await (await admin('products')).json()).at(-1)
  assert.equal((await admin(`products/${id}`, await form({ stock: 0 }, WEBP))).status, 200)
  assert.equal((await call(item.image)).status, 404, 'الصورة القديمة انحذفت')
  assert.equal((await admin(`products/${id}`, { method: 'DELETE' })).status, 200)
  assert.equal(await db.prepare('SELECT count(*) AS n FROM watch_images').first('n'), 0)
})

test('تعديل الساعة ما يمسح بيع صار والصفحة مفتوحة', async () => {
  await setStock(10)
  const { id } = (await (await admin('products')).json())[0]
  await buy({ quantity: 2 })
  assert.equal((await admin(`products/${id}`, await form({ name: 'TOMI', stock: 5, position: 0 }))).status, 200)
  assert.equal(await stock(), 13)
  const res = await admin(`products/${id}`, await form({ name: 'غيره', stock: -14 }))
  assert.deepEqual([res.status, await res.json()], [409, { code: 'not_enough', left: 13 }])
  assert.equal(await db.prepare('SELECT name FROM watch_products WHERE id = ?').bind(id).first('name'), 'TOMI')
  assert.equal((await admin(`products/${id}`, { method: 'DELETE' })).status, 409)
})

test('تعديل الطلب يحرك المخزون، والتأكيد يرسل حدث واحد', async () => {
  await setStock(5)
  const { number } = await (await buy({ quantity: 2 })).json()
  const edit = async (json) => (await admin(`orders/${number}`, { method: 'POST', json })).status
  assert.equal(await edit({ quantity: 4 }), 200)
  assert.equal(await stock(), 1)
  assert.equal((await orders())[0].total, PRICE * 4)
  assert.equal(await edit({ quantity: 6 }), 409)
  assert.equal(await stock(), 1)
  assert.equal(await edit({ status: 'cancelled' }), 200)
  assert.equal(await edit({ status: 'cancelled' }), 200)
  assert.equal(await stock(), 5)
  assert.equal(await edit({ status: 'confirmed', quantity: 1 }), 200)
  assert.equal(await edit({ status: 'new' }), 200)
  assert.equal(await edit({ status: 'confirmed', address: 'عنوان ثاني' }), 200)
  assert.equal(await stock(), 4)
  assert.equal(await edit({ status: 'x' }), 422)
  await until(async () => (await orders())[0].confirmed_capi === 'sent')
  const names = calls.map((c) => c.body.data[0].event_name).sort()
  assert.deepEqual(names, ['OrderConfirmed', 'Purchase'])
  assert.equal((await orders())[0].address, 'عنوان ثاني')
})

test('البحث بالطلبات', async () => {
  const { number } = await (await buy()).json()
  await buy({ name: 'زيد', phone: '07809998887' })
  const find = async (q) => (await (await admin(`orders?${new URLSearchParams(q)}`)).json()).orders.map((o) => o.name)
  assert.deepEqual(await find({ q: '0780999' }), ['زيد'])
  assert.deepEqual(await find({ q: 'زيد' }), ['زيد'])
  assert.deepEqual(await find({ q: String(number) }).then((r) => r.includes('علي حسن كريم')), true)
  assert.deepEqual(await find({ status: 'cancelled' }), [])
  assert.equal((await find({})).length, 2)
})
