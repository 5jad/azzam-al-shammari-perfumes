import { provinces } from '../shared/provinces'
import { STATUSES, type Status } from '../shared/statuses'
import type { OrderRow } from './db'

const BATCH = 100
const provinceName = new Map(provinces.map((p) => [p.id, p.name]))

/** رمز خاص بالشيت، مشتق من سر المتجر: ما ينحفظ، وما ينعرف منه السر. */
export async function sheetKey(secret: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${secret}:sheet`))
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40)
}

/** روابط Apps Script بس، حتى الـ Worker ما يرسل معلومات الزبائن لمكان ثاني. */
export const isSheetUrl = (url: string) => /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/.test(url)

export type SheetResult = 'ok' | 'sheet_access' | 'sheet_key' | 'sheet_permission' | 'sheet_error'

export async function postToSheet(url: string, secret: string, orders: OrderRow[]): Promise<SheetResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: await sheetKey(secret),
        orders: orders.map((o) => ({
          id: o.id,
          time: o.created_at * 1000,
          status: STATUSES[o.status as Status] ?? o.status,
          name: o.name,
          phone: o.phone.replace(/^964/, '0'),
          province: provinceName.get(o.province) ?? o.province,
          address: o.address,
          watch: o.product_name,
          quantity: o.quantity,
          total: o.total,
        })),
      }),
      signal: AbortSignal.timeout(25_000),
    })
    const body = await res.text()
    // إذا النشر مو "Anyone"، كوكل يرجع صفحة تسجيل دخول مو JSON
    if (!body.startsWith('{')) {
      console.error('sheet', res.status, body.slice(0, 200))
      return res.status >= 500 || res.status === 429 ? 'sheet_error' : 'sheet_access'
    }
    const { ok, error } = JSON.parse(body) as { ok?: boolean; error?: string }
    if (ok === true) return 'ok'
    console.error('sheet', error)
    // رسالة كوكل تجي بلغة الحساب، بس رابط الصلاحية ثابت
    if (error?.includes('googleapis.com/auth/')) return 'sheet_permission'
    return error === 'key' ? 'sheet_key' : 'sheet_error'
  } catch (err) {
    console.error('sheet', err)
    return 'sheet_error'
  }
}

export const PENDING = `sheet_rev <> rev`

/**
 * يرسل كل طلب تغير من آخر مرة. الفاشل يبقى مؤشر وينعاد بالـ cron، وإعادة الإرسال ما تكرر السطر.
 * نسجل رقم النسخة اللي انرسلت فعلاً، فإذا تغير الطلب بنص الإرسال ينرسل مرة ثانية.
 */
export async function syncSheet(db: D1Database, url: string, secret: string): Promise<void> {
  if (!url) return
  let retried = false
  for (let i = 0; i < 5; i++) {
    const { results } = await db.prepare(`SELECT * FROM watch_orders WHERE ${PENDING} ORDER BY id LIMIT ${BATCH}`)
      .all<OrderRow & { rev: number }>()
    if (!results.length) return
    if ((await postToSheet(url, secret, results)) !== 'ok') {
      // أغلب أعطال كوكل لحظية، فنجرب مرة ثانية فوراً وبعدها يكملها الـ cron
      if (retried) return
      retried = true
      await new Promise((done) => setTimeout(done, 2000))
      continue
    }
    await db.batch(results.map((o) => db.prepare(`UPDATE watch_orders SET sheet_rev = ? WHERE id = ?`).bind(o.rev, o.id)))
    if (results.length < BATCH) return
  }
}
