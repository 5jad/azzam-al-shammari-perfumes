import type { Env, OrderRow } from './db'

const MAX_TRIES = 7

type Browser = Pick<OrderRow, 'client_ip' | 'user_agent' | 'fbp' | 'fbc'>
type Outcome = 'sent' | 'retry' | 'rejected'

export const pixelId = (env: Env) => env.META_PIXEL_ID?.trim() ?? ''
export const enabled = (env: Env) => !!(pixelId(env) && env.META_ACCESS_TOKEN)

async function sha256(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

const toUsd = (env: Env, iqd: number) => Math.round((iqd / (Number(env.IQD_PER_USD) || 1310)) * 100) / 100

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

export function productData(env: Env, slug: string, unitPrice: number, quantity = 1, total = unitPrice * quantity) {
  return {
    currency: 'USD',
    value: toUsd(env, total),
    content_type: 'product',
    content_ids: [slug],
    contents: [{ id: slug, quantity, item_price: toUsd(env, unitPrice) }],
  }
}

export const orderData = (env: Env, o: OrderRow) => productData(env, o.product_slug, o.unit_price, o.quantity, o.total)

async function send(env: Env, event: object): Promise<Outcome> {
  let res: Response
  try {
    res = await fetch(`https://graph.facebook.com/${env.META_API_VERSION || 'v26.0'}/${pixelId(env)}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // التوكن بالـ body مو بالرابط، حتى ما يطلع باللوگات
      body: JSON.stringify({
        data: [event],
        access_token: env.META_ACCESS_TOKEN,
        ...(env.META_TEST_EVENT_CODE && { test_event_code: env.META_TEST_EVENT_CODE }),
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
  env: Env, name: string, event_id: string, source_url: string, browser: Browser, product: { slug: string; price: number },
) {
  return send(env, {
    event_name: name,
    event_time: Math.floor(Date.now() / 1000),
    event_id,
    action_source: 'website',
    event_source_url: source_url,
    user_data: browserData(browser),
    custom_data: productData(env, product.slug, product.price),
  })
}

type Job = OrderRow & { job: number; event: string; event_id: string; event_time: number; tries: number }

/** يرسل أحداث الطلبات اللي حان وقتها. الفاشل ينعاد بعد دقيقة، دقيقتين، أربعة... */
export async function sendDue(env: Env): Promise<void> {
  const now = Math.floor(Date.now() / 1000)
  const { results } = await env.DB.prepare(
    `SELECT o.*, x.id AS job, x.name AS event, x.event_id, x.event_time, x.tries
     FROM watch_outbox x JOIN watch_orders o ON o.id = x.order_id WHERE x.next_at <= ? ORDER BY x.id LIMIT 15`,
  ).bind(now).all<Job>()

  await Promise.all(results.map(async (job) => {
    // نحجز الحدث أول، حتى الـ cron والطلب ما يرسلونه سوية
    const claim = await env.DB.prepare(
      `UPDATE watch_outbox SET tries = tries + 1, next_at = ? WHERE id = ? AND tries = ? RETURNING id`,
    ).bind(now + 60 * 2 ** job.tries, job.job, job.tries).first()
    if (!claim) return

    let state = 'skipped'
    if (enabled(env)) {
      const outcome = await send(env, {
        event_name: job.event,
        event_time: job.event_time,
        event_id: job.event_id,
        action_source: 'website',
        event_source_url: job.source_url,
        user_data: { ...(await customerData(job)), ...browserData(job) },
        custom_data: { ...orderData(env, job), order_id: String(job.id) },
      })
      if (outcome === 'retry' && job.tries + 1 < MAX_TRIES) return
      state = outcome === 'sent' ? 'sent' : 'failed'
    }
    const column = job.event === 'Purchase' ? 'purchase_capi' : 'confirmed_capi'
    await env.DB.batch([
      env.DB.prepare(`UPDATE watch_orders SET ${column} = ? WHERE id = ?`).bind(state, job.id),
      env.DB.prepare(`DELETE FROM watch_outbox WHERE id = ?`).bind(job.job),
    ])
  }))
}
