export type Env = {
  DB: D1Database
  ADMIN_PASSWORD?: string
  META_PIXEL_ID?: string
  META_ACCESS_TOKEN?: string
  META_TEST_EVENT_CODE?: string
  META_API_VERSION?: string
  IQD_PER_USD?: string
}

export type ProductRow = {
  id: number
  slug: string
  name: string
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
  gift_wrap: number
  gift_text: string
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
  created_at: number
}

/**
 * المخزون يتغير بالـ triggers فقط، بنفس العملية اللي تحفظ الطلب أو تعدله،
 * وشرط CHECK يلغي العملية كلها إذا الكمية راح تصير تحت الصفر.
 */
const SCHEMA = [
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
  // ساعتين للبداية، مخزونهم صفر حتى ما ينباع شي قبل ما تنكتب الكمية الحقيقية
  `INSERT INTO watch_products (slug, name, tagline, features, price, look, position)
    SELECT * FROM (
      SELECT 'tomi-steel', 'TOMI ستيل', 'رسمية، تنلبس وية القاط والدشداشة.',
        'سوار معدن' || char(10) || 'عقارب وأرقام خطية' || char(10) || 'عرض التاريخ', 35000, 'dress', 0
      UNION ALL
      SELECT 'casio-digital', 'كاسيو رقمية', 'خفيفة وعملية، للدوام ولكل يوم.',
        'شاشة رقمية' || char(10) || 'منبّه وساعة توقيت' || char(10) || 'إضاءة ليلية', 25000, 'digital', 1
    ) WHERE NOT EXISTS (SELECT 1 FROM watch_settings WHERE key = 'secret')`,
  `INSERT OR IGNORE INTO watch_settings (key, value) VALUES ('secret', lower(hex(randomblob(32))))`,
]

const readSecret = (db: D1Database) =>
  db.prepare(`SELECT value FROM watch_settings WHERE key = 'secret'`).first<string>('value')

async function init(db: D1Database): Promise<string> {
  const found = await readSecret(db).catch(() => null) // الجداول بعدها ما موجودة
  if (found) return found
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)))
  return (await readSecret(db))!
}

let ready: Promise<string> | undefined

/** يجهز الجداول أول تشغيل، ويرجع المفتاح السري اللي توقّع بيه جلسات الأدمن. */
export function setup(db: D1Database): Promise<string> {
  ready ??= init(db).catch((err) => {
    ready = undefined
    throw err
  })
  return ready
}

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
