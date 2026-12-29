import { isDemo, type Product } from './store'

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void
  queue: unknown[]
  push: unknown
  loaded: boolean
  version: string
}
declare global {
  interface Window {
    fbq?: Fbq
    _fbq?: Fbq
  }
}

const PIXEL_ID = import.meta.env.VITE_META_PIXEL_ID as string | undefined

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const cookie = (name: string) =>
  document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? ''

// إذا البكسل محجوب (ad blocker) ماكو كوكي _fbc، فنبنيه من fbclid بنفس صيغة ميتا.
const fbclid = new URLSearchParams(location.search).get('fbclid')
const fallbackFbc = fbclid ? `fb.1.${Date.now()}.${fbclid}` : ''

export const trackingFields = () => ({
  source_url: location.href,
  fbp: cookie('_fbp'),
  fbc: cookie('_fbc') || fallbackFbc,
})

export function initPixel() {
  if (!PIXEL_ID || isDemo || window.fbq) return
  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args)
    else fbq.queue.push(args)
  } as Fbq
  fbq.queue = []
  fbq.push = fbq
  fbq.loaded = true
  fbq.version = '2.0'
  window.fbq = window._fbq = fbq
  const script = document.createElement('script')
  script.async = true
  script.src = 'https://connect.facebook.net/en_US/fbevents.js'
  document.head.append(script)
  fbq('init', PIXEL_ID)
  fbq('track', 'PageView')
}

export function pixel(name: string, data: object, eventID: string) {
  window.fbq?.('track', name, data, { eventID })
}

const sent = new Set<string>()

/** حدث تصفح: مرة وحدة لكل منتج، من البكسل والسيرفر بنفس event_id. */
export function trackBrowse(name: 'ViewContent' | 'InitiateCheckout', product: Product) {
  const key = `${name}:${product.id}`
  if (isDemo || sent.has(key)) return
  sent.add(key)
  const event_id = uuid()
  pixel(name, { content_type: 'product', content_ids: [product.id], content_name: product.name }, event_id)
  fetch('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ name, event_id, product_id: product.id, ...trackingFields() }),
  }).catch(() => {})
}
