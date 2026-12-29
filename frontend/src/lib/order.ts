import { DEMO_STOCK } from './demo'
import { isDemo, shop } from './store'
import { pixel, trackingFields, uuid } from './tracking'

export type OrderFields = {
  product_id: string
  quantity: number
  expected_total: number
  gift_wrap: boolean
  gift_text: string
  name: string
  phone: string
  province: string
  address: string
}
export type OrderResult = { number: number; total: number }

const DIGITS = '٠١٢٣٤٥٦٧٨٩'

export function validPhone(value: string) {
  const digits = value.replace(/[٠-٩]/g, (d) => String(DIGITS.indexOf(d))).replace(/\D/g, '')
  return /^7[3-9]\d{8}$/.test(digits.replace(/^(00964|964)?0?/, ''))
}

export const orderTotal = (unitPrice: number, quantity: number) => unitPrice * quantity + shop.deliveryFee

export class OrderError extends Error {
  /** المنتجات تغيرت بالسيرفر، فلازم نحدثها بالصفحة. */
  stale = false
}

const CONFLICTS: Record<string, string> = {
  sold_out: 'هاي الساعة نفدت هسه. اختار ساعة ثانية، أو راسلنا بالإنستغرام.',
  not_enough: 'العدد اللي طلبته مو متوفر حالياً. قلل العدد ودوس مرة ثانية.',
  price_changed: 'السعر تغير قبل شوية. راجع المجموع الجديد ودوس مرة ثانية.',
}

function conflict(code: string) {
  const error = new OrderError(CONFLICTS[code] ?? 'الطلب ما انحفظ. حدّث الصفحة وجرّب مرة ثانية.')
  error.stale = true
  return error
}

// نفس البيانات = نفس الـ ref، فإعادة المحاولة بعد انقطاع النت ما تسوي طلب ثاني.
let last = { body: '', ref: '' }

export async function submitOrder(fields: OrderFields): Promise<OrderResult> {
  if (isDemo) {
    if (fields.quantity > DEMO_STOCK) throw conflict('not_enough')
    return { number: 1024, total: fields.expected_total }
  }

  const body = JSON.stringify(fields)
  if (last.body !== body) last = { body, ref: uuid() }

  let res: Response
  try {
    res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, ...trackingFields(), ref: last.ref }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new OrderError('الطلب ما وصل لأن النت ضعيف. دوس على الزر مرة ثانية، وما راح يتكرر الطلب.')
  }
  if (res.status === 409) throw conflict((await res.json()).code)
  if (res.status === 422) throw new OrderError('أكو معلومة مو صحيحة. راجع رقم الموبايل والعنوان ودوس مرة ثانية.')
  if (res.status === 429) throw new OrderError('وصلتنا طلبات هواية من نفس الشبكة. جرّب بعد ساعة أو راسلنا بالإنستغرام.')
  if (!res.ok) throw new OrderError('الطلب ما انحفظ. جرّب بعد دقيقة أو راسلنا بالإنستغرام.')

  const order = await res.json()
  pixel('Purchase', order.pixel, order.event_id)
  last = { body: '', ref: '' }
  return order
}
