import type { MetaConfig, OrderRow } from './db'

const API = 'https://graph.facebook.com/v26.0'
const MAX_TRIES = 7

type Browser = Pick<OrderRow, 'client_ip' | 'user_agent' | 'fbp' | 'fbc'>
type Outcome = 'sent' | 'retry' | 'rejected'

export const enabled = (meta: MetaConfig) => !!(meta.pixel_id && meta.token)

async function sha256(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

// ميتا ما تدعم الدينار بحسابات الإعلانات، فنرسل القيمة بالدولار. السعر الرسمي
const IQD_PER_USD = 1310
const toUsd = (iqd: number) => Math.round((iqd / IQD_PER_USD) * 100) / 100

/** هاي الحقول ممنوع تتشفر حسب توثيق ميتا. */
function browserData(b: Browser) {
  const data = { client_ip_address: b.client_ip, client_user_agent: b.user_agent, fbp: b.fbp, fbc: b.fbc }
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v))
}

async function customerData(order: OrderRow) {
  const names = order.name.toLowerCase().split(/\s+/).map((n) => n.replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean)
  const phone = await sha256(order.phone)
  return {
    ph: [phone],
    external_id: [phone],
    st: [await sha256(order.province)],
    country: [await sha256('iq')],
    ...(names[0] && { fn: [await sha256(names[0])] }),
    ...(names[1] && { ln: [await sha256(names.at(-1)!)] }),
  }
}

export function productData(slug: string, unitPrice: number, quantity = 1, total = unitPrice * quantity) {
  return {
    currency: 'USD',
    value: toUsd(total),
    content_type: 'product',
    content_ids: [slug],
    contents: [{ id: slug, quantity, item_price: toUsd(unitPrice) }],
  }
}

export const orderData = (o: OrderRow) => productData(o.product_slug, o.unit_price, o.quantity, o.total)

async function send(meta: MetaConfig, event: object): Promise<Outcome> {
  let res: Response
  try {
    res = await fetch(`${API}/${meta.pixel_id}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // التوكن بالـ body مو بالرابط، حتى ما يطلع باللوگات
      body: JSON.stringify({
        data: [event],
        access_token: meta.token,
        ...(meta.test_code && { test_event_code: meta.test_code }),
      }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    return 'retry'
  }
  if (res.ok) return 'sent'
  console.error('CAPI', res.status, (await res.text()).slice(0, 500))
  return res.status === 429 || res.status >= 500 ? 'retry' : 'rejected'
}

/** أحداث التصفح: محاولة وحدة، لأن البكسل يرسل نفس الحدث من المتصفح. */
export function sendBrowse(
  meta: MetaConfig, name: string, event_id: string, source_url: string, browser: Browser, product: { slug: string; price: number },
) {
  return send(meta, {
    event_name: name,
    event_time: Math.floor(Date.now() / 1000),
    event_id,
    action_source: 'website',
    event_source_url: source_url,
    user_data: browserData(browser),
    custom_data: productData(product.slug, product.price),
  })
}

const COLUMNS: Record<string, string> = { Purchase: 'purchase_capi', OrderConfirmed: 'confirmed_capi', OrderCancelled: 'cancelled_capi' }

type Job = OrderRow & { job: number; event: string; event_id: string; event_time: number; tries: number }

/** يرسل أحداث الطلبات اللي حان وقتها. الفاشل ينعاد بعد دقيقة، دقيقتين، أربعة... */
export async function sendDue(db: D1Database, meta: MetaConfig): Promise<void> {
  const now = Math.floor(Date.now() / 1000)
  const { results } = await db.prepare(
    `SELECT o.*, x.id AS job, x.name AS event, x.event_id, x.event_time, x.tries
     FROM watch_outbox x JOIN watch_orders o ON o.id = x.order_id WHERE x.next_at <= ? ORDER BY x.id LIMIT 15`,
  ).bind(now).all<Job>()

  await Promise.all(results.map(async (job) => {
    // نحجز الحدث أول، حتى الـ cron والطلب ما يرسلونه سوية
    const claim = await db.prepare(
      `UPDATE watch_outbox SET tries = tries + 1, next_at = ? WHERE id = ? AND tries = ? RETURNING id`,
    ).bind(now + 60 * 2 ** job.tries, job.job, job.tries).first()
    if (!claim) return

    let state = 'skipped'
    if (enabled(meta)) {
      // الإلغاء بدون مبلغ، حتى ما ينحسب كقيمة بيع
      const { value, currency, ...items } = orderData(job)
      const money = job.event === 'OrderCancelled' ? {} : { value, currency }
      const outcome = await send(meta, {
        event_name: job.event,
        event_time: job.event_time,
        event_id: job.event_id,
        action_source: 'website',
        event_source_url: job.source_url,
        user_data: { ...(await customerData(job)), ...browserData(job) },
        custom_data: { ...items, ...money, order_id: String(job.id) },
      })
      if (outcome === 'retry' && job.tries + 1 < MAX_TRIES) return
      state = outcome === 'sent' ? 'sent' : 'failed'
    }
    await db.batch([
      db.prepare(`UPDATE watch_orders SET ${COLUMNS[job.event]} = ? WHERE id = ?`).bind(state, job.id),
      db.prepare(`DELETE FROM watch_outbox WHERE id = ?`).bind(job.job),
    ])
  }))
}
