import { DEFAULTS, type Content } from '../shared/content'

export type Env = {
  DB: D1Database
  ASSETS: Fetcher
  ADMIN_PASSWORD?: string
  META_PIXEL_ID?: string
  META_ACCESS_TOKEN?: string
  META_TEST_EVENT_CODE?: string
}

export type ProductRow = {
  id: number
  slug: string
  name: string
  color: string
  tagline: string
  features: string
  price: number
  image_id: string | null
  look: string
  stock: number
  is_active: number
  position: number
}

export type OrderRow = {
  id: number
  ref: string
  status: string
  product_id: number
  product_slug: string
  product_name: string
  unit_price: number
  quantity: number
  total: number
  name: string
  phone: string
  province: string
  address: string
  source_url: string
  client_ip: string
  user_agent: string
  fbp: string
  fbc: string
  purchase_capi: string
  confirmed_capi: string
  cancelled_capi: string
  created_at: number
}

/**
 * المخزون يتغير بالـ triggers فقط، بنفس العملية اللي تحفظ الطلب أو تعدله،
 * وشرط CHECK يلغي العملية كلها إذا الكمية راح تصير تحت الصفر.
 */
const V1 = [
  `CREATE TABLE IF NOT EXISTS watch_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS watch_products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    features TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL CHECK (price > 0),
    image_id TEXT,
    look TEXT NOT NULL DEFAULT '',
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS watch_images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS watch_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ref TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'new',
    product_id INTEGER NOT NULL REFERENCES watch_products(id),
    product_slug TEXT NOT NULL,
    product_name TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    total INTEGER NOT NULL,
    gift_wrap INTEGER NOT NULL,
    gift_text TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    province TEXT NOT NULL,
    address TEXT NOT NULL,
    source_url TEXT NOT NULL,
    client_ip TEXT NOT NULL,
    user_agent TEXT NOT NULL,
    fbp TEXT NOT NULL,
    fbc TEXT NOT NULL,
    purchase_capi TEXT NOT NULL DEFAULT 'pending',
    confirmed_capi TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE INDEX IF NOT EXISTS watch_orders_status ON watch_orders (status, id)`,
  `CREATE TABLE IF NOT EXISTS watch_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_time INTEGER NOT NULL DEFAULT (unixepoch()),
    tries INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS watch_limits (key TEXT PRIMARY KEY, hour INTEGER NOT NULL, count INTEGER NOT NULL)`,
  `CREATE TRIGGER IF NOT EXISTS watch_order_created AFTER INSERT ON watch_orders BEGIN
    UPDATE watch_products SET stock = stock - NEW.quantity WHERE id = NEW.product_id;
    INSERT INTO watch_outbox (order_id, name, event_id) VALUES (NEW.id, 'Purchase', NEW.ref);
  END`,
  `CREATE TRIGGER IF NOT EXISTS watch_order_stock AFTER UPDATE OF status, quantity ON watch_orders BEGIN
    UPDATE watch_products SET stock = stock
      + CASE OLD.status WHEN 'cancelled' THEN 0 ELSE OLD.quantity END
      - CASE NEW.status WHEN 'cancelled' THEN 0 ELSE NEW.quantity END
    WHERE id = NEW.product_id;
  END`,
  `CREATE TRIGGER IF NOT EXISTS watch_order_confirmed AFTER UPDATE OF status ON watch_orders
    WHEN NEW.status = 'confirmed' AND NEW.confirmed_capi = '' BEGIN
    INSERT INTO watch_outbox (order_id, name, event_id) VALUES (NEW.id, 'OrderConfirmed', NEW.ref || '-confirmed');
    UPDATE watch_orders SET confirmed_capi = 'pending' WHERE id = NEW.id;
  END`,
  `INSERT OR IGNORE INTO watch_settings (key, value) VALUES ('secret', lower(hex(randomblob(32))))`,
]

// الساعات صارت ساعة وحدة بألوان: كل لون صف، إله صورته وسعره ومخزونه
const V2 = [
  `ALTER TABLE watch_products ADD COLUMN color TEXT NOT NULL DEFAULT ''`,
  // الساعتين التجريبيتين من النسخة الأولى، إذا ما انلمسوا
  `DELETE FROM watch_products WHERE slug IN ('tomi-steel', 'casio-digital') AND image_id IS NULL AND stock = 0
    AND NOT EXISTS (SELECT 1 FROM watch_orders WHERE product_id = watch_products.id)`,
  // المخزون صفر حتى ما ينباع شي قبل ما تنكتب الكمية الحقيقية
  `INSERT INTO watch_products (slug, name, color, tagline, features, price, look, position)
    SELECT column1, 'ساعة ستيل رجالية', column2, 'رسمية، تنلبس وية القاط والدشداشة.',
      'سوار ستيل' || char(10) || 'عقارب وأرقام ذهبية' || char(10) || 'عرض التاريخ', 35000, column3, column4
    FROM (VALUES ('silver', 'فضي', 'dress', 0), ('black', 'أسود', 'black', 1))
    WHERE NOT EXISTS (SELECT 1 FROM watch_products)`,
]

// الحالات صارت ثلاثة بس، والطلبات تنرسل لـ Google Sheets. rev يزيد وية كل تعديل، وsheet_rev آخر نسخة وصلت للشيت
const V3 = [
  `UPDATE watch_orders SET status = 'confirmed' WHERE status IN ('shipped', 'delivered')`,
  `ALTER TABLE watch_orders ADD COLUMN rev INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE watch_orders ADD COLUMN sheet_rev INTEGER NOT NULL DEFAULT 0`,
  `CREATE INDEX watch_orders_sheet ON watch_orders (id) WHERE sheet_rev <> rev`,
  `CREATE TRIGGER watch_order_rev AFTER UPDATE OF status, quantity, total, name, phone, province, address ON watch_orders BEGIN
    UPDATE watch_orders SET rev = rev + 1 WHERE id = NEW.id;
  END`,
]

// إلغاء الطلب حدث لميتا، مرة وحدة لكل طلب
const V4 = [
  `ALTER TABLE watch_orders ADD COLUMN cancelled_capi TEXT NOT NULL DEFAULT ''`,
  `CREATE TRIGGER watch_order_cancelled AFTER UPDATE OF status ON watch_orders
    WHEN NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND NEW.cancelled_capi = '' BEGIN
    INSERT INTO watch_outbox (order_id, name, event_id) VALUES (NEW.id, 'OrderCancelled', NEW.ref || '-cancelled');
    UPDATE watch_orders SET cancelled_capi = 'pending' WHERE id = NEW.id;
  END`,
]

/** لا تعدل خطوة انتشرت. أي تغيير جديد ينضاف خطوة بالآخر. */
const MIGRATIONS = [V1, V2, V3, V4]

async function version(db: D1Database): Promise<number> {
  try {
    const { results } = await db.prepare(`SELECT key, value FROM watch_settings WHERE key IN ('secret', 'version')`).all<Setting>()
    const found = results.find((r) => r.key === 'version')
    return found ? Number(found.value) : results.length // النسخة الأولى كانت بدون رقم
  } catch (err) {
    if (String(err).includes('no such table')) return 0
    throw err
  }
}

async function migrate(db: D1Database) {
  for (let v = await version(db); v < MIGRATIONS.length; v++) {
    try {
      await db.batch([
        ...MIGRATIONS[v].map((sql) => db.prepare(sql)),
        db.prepare(`INSERT OR REPLACE INTO watch_settings (key, value) VALUES ('version', ?)`).bind(String(v + 1)),
      ])
    } catch (err) {
      if ((await version(db)) <= v) throw err // وإلا فنسخة ثانية من الـ Worker سبقتنا بنفس الخطوة
    }
  }
}

let ready: Promise<void> | undefined

/** يجهز الجداول أول تشغيل. */
export function setup(db: D1Database): Promise<void> {
  ready ??= migrate(db).catch((err) => {
    ready = undefined
    throw err
  })
  return ready
}

type Setting = { key: string; value: string }
export type Account = { username: string; hash: string }
export type MetaConfig = { pixel_id: string; token: string; test_code: string; iqd_per_usd: number }
export type Settings = { secret: string; account: Account | null; content: Content; meta: MetaConfig; sheet_url: string }

export const settingsQuery = (db: D1Database) => db.prepare(`SELECT key, value FROM watch_settings`)

/** المحفوظ من الأدمن أول، وبعده متغيرات Cloudflare، وبعدها الافتراضي. */
export function parseSettings(env: Env, rows: Setting[]): Settings {
  const raw = new Map(rows.map((r) => [r.key, r.value]))
  const json = (key: string) => JSON.parse(raw.get(key) ?? 'null')
  const meta = json('meta') as Partial<MetaConfig> | null
  return {
    secret: raw.get('secret')!,
    account: json('account'),
    content: { ...DEFAULTS, ...json('content') },
    meta: {
      pixel_id: meta?.pixel_id || env.META_PIXEL_ID?.trim() || '',
      token: meta?.token || env.META_ACCESS_TOKEN?.trim() || '',
      test_code: meta?.test_code || env.META_TEST_EVENT_CODE?.trim() || '',
      iqd_per_usd: meta?.iqd_per_usd || 1310,
    },
    sheet_url: json('sheet')?.url ?? '',
  }
}

export async function readSettings(env: Env): Promise<Settings> {
  return parseSettings(env, (await settingsQuery(env.DB).all<Setting>()).results)
}

export const saveSetting = (db: D1Database, key: string, value: object) =>
  db.prepare(`INSERT OR REPLACE INTO watch_settings (key, value) VALUES (?, ?)`).bind(key, JSON.stringify(value))

/** يرجع True إذا المفتاح بعده ضمن الحد لهاي الساعة. */
export async function allow(db: D1Database, key: string, max: number): Promise<boolean> {
  const hour = Math.floor(Date.now() / 3_600_000)
  const count = await db
    .prepare(
      `INSERT INTO watch_limits (key, hour, count) VALUES (?1, ?2, 1)
       ON CONFLICT (key) DO UPDATE SET count = iif(hour = ?2, count + 1, 1), hour = ?2 RETURNING count`,
    )
    .bind(key, hour)
    .first<number>('count')
  return count! <= max
}
