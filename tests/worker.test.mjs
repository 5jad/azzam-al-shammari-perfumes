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

let mf, db, calls, metaStatus, cookie, sheetReply

const options = (bindings) => convertV4MiniflareOptions({
  modules: true,
  stripCfConnectingIp: false,
  scriptPath: '.wrangler/test/index.js',
  compatibilityDate: '2026-11-01',
  d1Databases: ['DB'],
  bindings,
  serviceBindings: { ASSETS: () => new Response('<html><head><title>x</title><meta name="description" content=""></head><body></body></html>', { headers: { 'Content-Type': 'text/html', ETag: '"a"' } }) },
  outboundService: async (req) => {
    calls.push({ url: req.url, body: await req.json() })
    if (req.url.startsWith('https://script.google.com')) return sheetReply(calls.at(-1).body)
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
  sheetReply = () => new Response('{"ok":true}')
  await call('/api/store')
  await db.batch([
    db.prepare('DELETE FROM watch_outbox'), db.prepare('DELETE FROM watch_orders'), db.prepare('DELETE FROM watch_limits'),
    db.prepare(`DELETE FROM watch_settings WHERE key IN ('content', 'meta', 'account', 'sheet')`),
    db.prepare(`DELETE FROM watch_products WHERE slug NOT IN ('silver', 'black')`),
    db.prepare(`UPDATE watch_products SET stock = 50, price = ${PRICE}, is_active = 1, name = 'ساعة ستيل رجالية', color = iif(slug = 'black', 'أسود', 'فضي')`),
  ])
  calls.length = 0
  cookie = ''
})

let ip = 0
const call = (path, { method = 'GET', json, body, headers = {}, on = mf } = {}) =>
  on.dispatchFetch(ORIGIN + path, {
    method,
    body: json ? JSON.stringify(json) : body,
    headers: { Origin: ORIGIN, 'CF-Connecting-IP': `10.0.${ip >> 8}.${ip++ & 255}`, ...headers },
  })
const payload = (over = {}) => ({
  ref: randomUUID(), product_id: 'silver', quantity: 1, expected_total: PRICE * (over.quantity ?? 1),
  name: 'علي حسن كريم', phone: '٠٧٧٠ ١٢٣ ٤٥٦٧', province: 'wasit',
  address: 'الكوت، الهورة', source_url: `${ORIGIN}/?fbclid=AbC`, fbp: 'fb.1.1.2', fbc: 'fb.1.1.AbC', ...over,
})
const buy = (over, headers) => call('/api/orders', { method: 'POST', json: payload(over), headers })
const stock = (slug = 'silver') => db.prepare('SELECT stock FROM watch_products WHERE slug = ?').bind(slug).first('stock')
const setStock = (n) => db.prepare(`UPDATE watch_products SET stock = ? WHERE slug = 'silver'`).bind(n).run()
const orders = async () => (await db.prepare('SELECT * FROM watch_orders ORDER BY id').all()).results
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  assert.fail('timeout')
}
async function admin(path, opts = {}) {
  if (!cookie) {
    const res = await call('/api/admin/login', { method: 'POST', json: { password: PASSWORD } })
    cookie = res.headers.get('set-cookie').split(';')[0]
  }
  return call(`/api/admin/${path}`, { ...opts, headers: { Cookie: cookie, ...opts.headers } })
}
const form = (data, image) => {
  const f = new FormData()
  f.set('data', JSON.stringify({ name: 'ساعة جديدة', color: 'أزرق', tagline: '', features: 'سطر\n\n سطرين ', price: 30000, stock: 4, position: 5, ...data }))
  if (image) f.set('image', new Blob([image]))
  // نحوله bytes حتى يمر من نسخة undici مال miniflare
  const raw = new globalThis.Response(f)
  return raw.arrayBuffer().then((body) => ({ method: 'POST', body, headers: { 'Content-Type': raw.headers.get('Content-Type') } }))
}

test('أول تشغيل: ساعتين بمخزون صفر، والتشغيل الثاني ما يكررهم', async () => {
  const fresh = new Miniflare(options({}))
  const results = await Promise.all([1, 2, 3].map(() => call('/api/store', { on: fresh }).then((r) => r.json())))
  for (const r of results) assert.deepEqual(r.products.map((p) => [p.id, p.available]), [['silver', false], ['black', false]])
  assert.equal((await call('/api/admin/products', { on: fresh })).status, 503)
  await fresh.dispose()
})

test('الكمية ما تطلع للزبون', async () => {
  await setStock(7)
  const body = await (await call('/api/store')).json()
  assert.deepEqual(Object.keys(body.products[0]).sort(), ['available', 'color', 'features', 'id', 'image', 'look', 'name', 'price', 'tagline'])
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
  await worker.scheduled({ cron: '* * * * *' })
  assert.equal(calls.length, 1, 'بعده ما حان وقته')
  await db.prepare('UPDATE watch_outbox SET next_at = 0').run()
  await worker.scheduled({ cron: '* * * * *' })
  assert.equal((await orders())[0].purchase_capi, 'sent')
  assert.equal(calls[0].body.data[0].event_id, calls[1].body.data[0].event_id)
  metaStatus = 400
  await buy()
  await until(async () => (await orders())[1].purchase_capi === 'failed')
})

test('أحداث التصفح', async () => {
  const event = { name: 'ViewContent', event_id: randomUUID(), product_id: 'silver', source_url: `${ORIGIN}/` }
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
  for (const [path, method] of [['products', 'GET'], ['orders', 'GET'], ['products', 'POST'], ['orders/1', 'POST'], ['products/1', 'DELETE'], ['settings', 'GET'], ['content', 'POST'], ['meta', 'POST'], ['sheet', 'POST'], ['account', 'POST']]) {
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
  await until(async () => calls.length === 3)
  const names = calls.map((c) => c.body.data[0].event_name).sort()
  assert.deepEqual(names, ['OrderCancelled', 'OrderConfirmed', 'Purchase'])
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

test('الترقية من النسخة الأولى: الساعات التجريبية تتبدل، واللي بيها طلب يبقى', async () => {
  const old = new Miniflare(options(KEYS))
  const d = await old.getD1Database('DB')
  // نفس شكل القاعدة المنشورة قبل: مفتاح بدون رقم نسخة، وجدول بدون عمود اللون
  await d.batch([
    `CREATE TABLE watch_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `INSERT INTO watch_settings VALUES ('secret', 'abc')`,
    `CREATE TABLE watch_products (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '', features TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL CHECK (price > 0), image_id TEXT,
      look TEXT NOT NULL DEFAULT '', stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0), is_active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE watch_orders (id INTEGER PRIMARY KEY, product_id INTEGER, status TEXT, quantity INTEGER, total INTEGER, name TEXT, phone TEXT, province TEXT, address TEXT)`,
    `INSERT INTO watch_products (slug, name, price) VALUES ('tomi-steel', 'TOMI', 35000), ('casio-digital', 'كاسيو', 25000)`,
  ].map((s) => d.prepare(s)))
  const all = await Promise.all([1, 2, 3].map(() => call('/api/store', { on: old }).then((r) => r.json())))
  for (const s of all) assert.deepEqual(s.products.map((p) => `${p.id} ${p.color}`), ['silver فضي', 'black أسود'])
  assert.deepEqual((await d.prepare(`SELECT key, value FROM watch_settings ORDER BY key`).all()).results, [{ key: 'secret', value: 'abc' }, { key: 'version', value: '4' }])
  await old.dispose()
})

test('حساب الأدمن: تغيير اليوزر والرمز يطلّع الأجهزة القديمة', async () => {
  const change = (json) => admin('account', { method: 'POST', json })
  assert.equal((await change({ current: 'غلط', username: 'boss_1', password: 'new-pass-99' })).status, 403)
  assert.equal((await change({ current: PASSWORD, username: 'boss_1', password: 'short' })).status, 422)
  assert.equal((await change({ current: PASSWORD, username: 'Boss_1 ', password: 'new-pass-99' })).status, 200)
  assert.equal((await admin('orders')).status, 401, 'الجلسة القديمة انتهت')
  const login = async (username, password) => (await call('/api/admin/login', { method: 'POST', json: { username, password } })).status
  assert.equal(await login('BOSS_1', 'new-pass-99'), 200)
  assert.equal(await login('boss_1', 'new-pass-98'), 403)
  assert.equal(await login('other', 'new-pass-99'), 403)
  assert.equal(await login('', PASSWORD), 200, 'باب الطوارئ من Cloudflare')
  assert.ok(!(await db.prepare(`SELECT value FROM watch_settings WHERE key = 'account'`).first('value')).includes('new-pass'))
})

const save = async (content, image) => {
  const f = await form({}, image)
  const g = new FormData()
  g.set('data', JSON.stringify(content))
  if (image) g.set('image', new Blob([image]))
  const raw = new globalThis.Response(g)
  return admin('content', { ...f, body: await raw.arrayBuffer(), headers: { 'Content-Type': raw.headers.get('Content-Type') } })
}

test('تعديل المحتوى يطلع بالصفحة نفسها، بدون ثغرة HTML', async () => {
  const { content } = await (await admin('settings')).json()
  const next = { ...content, hero_title: 'عنوان </script><b>', page_title: 'صفحتي <x>', instagram: 'https://www.instagram.com/azam_sa3at/?hl=ar', perks: [['توصيل', 'سريع']] }
  assert.equal((await save(next, WEBP)).status, 200)
  const res = await call('/', { headers: { 'If-None-Match': '"a"' } })
  const html = await res.text()
  assert.equal(res.headers.get('etag'), null)
  assert.ok(html.includes('<title>صفحتي &lt;x&gt;</title>'))
  const json = html.match(/window\.__STORE__=(.*?)<\/script>/)[1]
  const store = JSON.parse(json)
  assert.equal(store.content.hero_title, next.hero_title)
  assert.equal(store.content.instagram, 'azam_sa3at')
  assert.deepEqual(store.content.perks, [['توصيل', 'سريع']])
  const image = `/media/${store.content.hero_image}`
  assert.equal((await call(image)).status, 200)
  assert.equal((await save({ ...store.content, hero_image: '' })).status, 200)
  assert.equal((await call(image)).status, 404, 'الصورة القديمة انحذفت')
  for (const bad of [{ hero_title: '' }, { color: '#ffffff' }, { color: 'red' }, { delivery_fee: -1 }, { faq: [['سؤال', '']] }, { perks: 'x' }]) {
    assert.equal((await save({ ...content, ...bad })).status, 422, JSON.stringify(bad))
  }
})

test('أجرة التوصيل من الأدمن تدخل بالمجموع', async () => {
  const { content } = await (await admin('settings')).json()
  assert.equal((await save({ ...content, delivery_fee: 5000 })).status, 200)
  assert.deepEqual(await (await buy()).json(), { code: 'price_changed' })
  assert.equal((await (await buy({ expected_total: PRICE + 5000 })).json()).total, PRICE + 5000)
  assert.equal((await orders())[0].product_name, 'ساعة ستيل رجالية، فضي')
})

test('ربط ميتا من الأدمن، والتوكن ما يرجع أبداً', async () => {
  const post = (json) => admin('meta', { method: 'POST', json })
  assert.equal((await post({ pixel_id: 'abc', iqd_per_usd: 1400 })).status, 422)
  assert.equal((await post({ pixel_id: '999', token: 'NEWTOKEN', test_code: 'TEST1', iqd_per_usd: 1400 })).status, 200)
  assert.equal((await post({ pixel_id: '999', token: '', test_code: 'TEST2', iqd_per_usd: 1400 })).status, 200)
  const body = await (await admin('settings')).text()
  assert.ok(!body.includes('NEWTOKEN') && body.includes('"has_token":true'))
  await buy()
  await until(() => calls.length === 1)
  assert.match(calls[0].url, /\/999\/events$/)
  assert.deepEqual([calls[0].body.access_token, calls[0].body.test_event_code, calls[0].body.data[0].custom_data.value], ['NEWTOKEN', 'TEST2', 25])
})

const SHEET = 'https://script.google.com/macros/s/AKfy-c_1/exec'
const sheetCalls = () => calls.filter((c) => c.url === SHEET && c.body.orders.length).map((c) => c.body.orders)
const connect = (url = SHEET) => admin('sheet', { method: 'POST', json: { url } })
const pending = async () => (await (await admin('settings')).json()).sheet.pending

test('الشيت: الطلبات القديمة والجديدة والتعديلات توصل', async () => {
  await buy({ name: 'طلب قديم' })
  assert.equal((await connect()).status, 200)
  await until(() => sheetCalls().length === 1)
  await until(async () => (await pending()) === 0)
  await buy()
  await until(() => sheetCalls().length === 2)
  const [, second] = await orders()
  assert.deepEqual(sheetCalls()[1], [{
    id: second.id, time: second.created_at * 1000, status: 'جديد', name: 'علي حسن كريم', phone: '07701234567',
    province: 'واسط', address: 'الكوت، الهورة', watch: 'ساعة ستيل رجالية، فضي', quantity: 1, total: PRICE,
  }])
  await until(async () => (await pending()) === 0)
  await admin(`orders/${second.id}`, { method: 'POST', json: { status: 'confirmed' } })
  await until(() => sheetCalls().length === 3)
  assert.deepEqual(sheetCalls()[2].map((o) => [o.id, o.status]), [[second.id, 'مؤكد']])
  assert.equal((await admin(`orders/${second.id}`, { method: 'POST', json: { status: 'shipped' } })).status, 422)
})

test('الشيت: العطل ما يضيع الطلب، والـ cron يعيده', async () => {
  await connect()
  sheetReply = () => new Response('<html>', { status: 500 })
  assert.equal((await buy()).status, 200)
  await until(() => sheetCalls().length === 1)
  assert.equal(await pending(), 1)
  sheetReply = () => new Response('{"ok":true}')
  await (await mf.getWorker()).scheduled({ cron: '* * * * *' })
  await until(async () => (await pending()) === 0)
})

test('الشيت: تعديل بنص الإرسال ينرسل مرة ثانية', async () => {
  await connect()
  let release
  sheetReply = () => new Promise((done) => { release = () => done(new Response('{"ok":true}')) })
  await buy()
  await until(() => release)
  sheetReply = () => new Response('<html>', { status: 500 })
  await admin(`orders/${(await orders())[0].id}`, { method: 'POST', json: { status: 'cancelled' } })
  release()
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(await pending(), 1)
})

test('الشيت: رابط غلط أو نشر ناقص ما ينحفظ', async () => {
  for (const url of ['https://evil.test/macros/s/x/exec', 'https://script.google.com.evil.test/macros/s/x/exec', `${SHEET}?x=1`, 'http://script.google.com/macros/s/x/exec']) {
    assert.equal((await connect(url)).status, 422, url)
  }
  for (const [body, code] of [['<html>login', 'sheet_access'], ['{"ok":false,"error":"key"}', 'sheet_key'], ['{"ok":false,"error":"Нямате https://www.googleapis.com/auth/script.scriptapp"}', 'sheet_permission'], ['{"ok":false,"error":"x"}', 'sheet_error']]) {
    sheetReply = () => new Response(body)
    assert.deepEqual(await (await connect()).json(), { code })
  }
  assert.equal((await (await admin('settings')).json()).sheet.url, '')
})

test('الشيت: العطل اللحظي ينعاد وحده بدون cron', async () => {
  await connect()
  sheetReply = () => {
    sheetReply = () => new Response('{"ok":true}')
    return new Response('<html>', { status: 500 })
  }
  await buy()
  await until(() => sheetCalls().length === 1)
  await new Promise((r) => setTimeout(r, 2100))
  await until(async () => (await pending()) === 0)
  assert.equal(sheetCalls().length, 2)
})

test('الشيت يغيّر الحالة بالموقع، والكمية وميتا يلحقون', async () => {
  await connect()
  const { sheet: { key } } = await (await admin('settings')).json()
  const change = async (changes, k = key) => {
    const res = await call('/api/sheet', { method: 'POST', json: { key: k, changes }, headers: { Origin: '' } })
    return res.status === 200 ? (await res.json()).results : res.status
  }
  await buy({ quantity: 2 })
  await until(async () => (await pending()) === 0)
  const sent = sheetCalls().length
  const [{ id }] = await orders()
  assert.equal(await change([{ id, status: 'مؤكد' }], 'x'), 403)
  assert.equal(await change([{ id, status: 'مؤكد' }], 'x'.repeat(40)), 403)
  assert.equal(await change([{ id, status: 'بالتوصيل' }]), 422)
  assert.deepEqual(await change([{ id, status: 'مؤكد' }, { id: 999999, status: 'مؤكد' }]), { [id]: 'ok', 999999: 'missing' })
  await until(() => calls.some((c) => c.body.data?.[0].event_name === 'OrderConfirmed'))
  assert.equal(await stock(), 48)
  assert.deepEqual(await change([{ id, status: 'ملغي' }]), { [id]: 'ok' })
  assert.deepEqual(await change([{ id, status: 'ملغي' }]), { [id]: 'ok' }) // إعادة نفس التغيير
  assert.equal(await stock(), 50)
  await setStock(1)
  assert.deepEqual(await change([{ id, status: 'مؤكد' }]), { [id]: 'not_enough' })
  assert.equal((await orders())[0].status, 'cancelled')
  assert.equal(await pending(), 0)
  assert.equal(sheetCalls().length, sent, 'ما نرجع للشيت تغيير جاي منه')
})

test('OrderCancelled: مرة وحدة، بدون مبلغ', async () => {
  await buy()
  const [{ id, ref }] = await orders()
  const set = (status) => admin(`orders/${id}`, { method: 'POST', json: { status } })
  const events = () => calls.flatMap((c) => c.body.data ?? [])
  await set('cancelled')
  await until(async () => (await orders())[0].cancelled_capi === 'sent')
  await set('confirmed')
  await set('cancelled')
  await until(async () => (await db.prepare('SELECT count(*) AS n FROM watch_outbox').first('n')) === 0)
  assert.deepEqual(events().map((e) => e.event_name).sort(), ['OrderCancelled', 'OrderConfirmed', 'Purchase'])
  const event = events().find((e) => e.event_name === 'OrderCancelled')
  assert.equal(event.event_id, `${ref}-cancelled`)
  assert.equal(event.custom_data.order_id, String(id))
  assert.ok(!('value' in event.custom_data) && !('currency' in event.custom_data))
  assert.equal(events().find((e) => e.event_name === 'OrderConfirmed').custom_data.currency, 'USD')
})

test('أحداث التصفح المسموحة بس', async () => {
  const event = (name) => call('/api/events', { method: 'POST', json: { name, event_id: randomUUID(), product_id: 'silver' } })
  assert.equal((await event('AddToCart')).status, 204)
  await until(() => calls.length === 1)
  assert.equal(calls[0].body.data[0].event_name, 'AddToCart')
  assert.equal((await event('Purchase')).status, 422)
})
