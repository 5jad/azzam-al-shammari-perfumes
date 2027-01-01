import { FIELDS as CONTENT, type Content } from '@shared/content'
import type { Status } from '@shared/statuses'

export type AdminSettings = {
  content: Content
  meta: { pixel_id: string; test_code: string; iqd_per_usd: number; has_token: boolean }
  sheet: { url: string; key: string; pending: number }
  username: string
}

export type AdminProduct = {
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
  has_orders: number
}

export type AdminOrder = {
  id: number
  status: Status
  product_name: string
  unit_price: number
  quantity: number
  total: number
  name: string
  phone: string
  province: string
  address: string
  purchase_capi: string
  confirmed_capi: string
  cancelled_capi: string
  created_at: number
}

const FIELDS: Record<string, string> = {
  name: 'الاسم قصير أو طويل زيادة.',
  tagline: 'الوصف القصير أطول من 120 حرف.',
  features: 'التفاصيل أطول من 600 حرف.',
  price: 'اكتب السعر كامل بالدينار، مثل 25000.',
  stock: 'اكتب الكمية رقم صحيح.',
  position: 'اكتب الترتيب رقم من 0 إلى 999.',
  image: 'ارفع صورة واضحة للساعة.',
  color_name: 'اسم اللون أطول من 30 حرف.',
  pixel_id: 'رقم البكسل أرقام بس.',
  token: 'التوكن طويل زيادة. تأكد نسخته صحيح.',
  sheet_url: 'الرابط مو صحيح. لازم يبدي بـ script.google.com وينتهي بـ /exec.',
  iqd_per_usd: 'اكتب سعر الصرف رقم، مثل 1310.',
  username: 'اليوزر من 3 إلى 40: حروف إنكليزية وأرقام و _ بس.',
  password: 'الرمز الجديد لازم 8 أحرف أو أكثر.',
  phone: 'رقم الموبايل غير صحيح.',
  address: 'اكتب العنوان.',
  quantity: 'اكتب العدد رقم من 1 إلى 100.',
}

export class ApiError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function message(code: string, body: { field?: string; left?: number }) {
  if (code === 'invalid') {
    const label = CONTENT.find((f) => f.key === body.field)?.label
    return FIELDS[body.field ?? ''] ?? (label ? `راجع حقل "${label}"، بيه شي ناقص أو مو صحيح.` : 'أكو معلومة مو صحيحة. راجع الحقول.')
  }
  if (code === 'not_enough') return `الكمية ما تكفي، المتوفر ${body.left} بس.`
  if (code === 'has_orders') return 'هاي الساعة عليها طلبات فما تنحذف. شيل علامة "تظهر بالموقع" بدل الحذف.'
  if (code === 'wrong') return 'اليوزر أو الرمز غلط.'
  if (code === 'sheet_access') return 'كوكل ما سمح بالدخول. سوّي النشر من جديد، واختار Anyone بخانة Who has access.'
  if (code === 'sheet_key') return 'الكود اللي بالشيت قديم. انسخه من هنا مرة ثانية، وسوّي New deployment.'
  if (code === 'sheet_permission') return 'كوكل ينتظر موافقتك. بـ Apps Script اختار setup من القائمة فوق، اضغط Run، وأشّر على كل الصلاحيات ووافق. بعدها اضغط اربط الشيت.'
  if (code === 'sheet_error') return 'الشيت ما رد. تأكد الكود ملصوق كامل ومنشور، وجرّب مرة ثانية.'
  if (code === 'too_many') return 'محاولات هواية. جرّب بعد ساعة.'
  if (code === 'login') return 'انتهت الجلسة. سجّل دخول مرة ثانية.'
  return 'صار خلل بالسيرفر. جرّب بعد دقيقة.'
}

/** body: ‏FormData للساعات، وobject للباقي. */
export async function api<T = unknown>(path: string, method = 'GET', body?: object): Promise<T> {
  const form = body instanceof FormData
  let res: Response
  try {
    res = await fetch(`/api/admin/${path}`, {
      method,
      headers: body && !form ? { 'Content-Type': 'application/json' } : {},
      body: form ? body : body && JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    })
  } catch {
    throw new ApiError('network', 'ما اتصلنا بالسيرفر. شيّك النت وجرّب مرة ثانية.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.code ?? 'error', message(data.code, data))
  return data
}

const ARABIC = '٠١٢٣٤٥٦٧٨٩'
/** يقبل 25,000 والأرقام العربية. الفارغ = صفر. */
export function toNumber(value: string) {
  const clean = value.replace(/[٠-٩]/g, (d) => String(ARABIC.indexOf(d))).replace(/[\s,،\u200e\u200f]/g, '').replace('−', '-')
  return clean === '' ? 0 : Number(clean)
}

/** يصغر الصورة بالمتصفح ويشيل بياناتها المخفية (مثل موقع التصوير) قبل الرفع. */
export async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  for (const side of [1400, 1100, 800]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const encode = (type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.82))
    let blob = await encode('image/webp')
    if (blob?.type !== 'image/webp') blob = await encode('image/jpeg') // Safari ما يكتب WebP
    if (blob && blob.size < 850_000) return blob
  }
  throw new Error('too big')
}
