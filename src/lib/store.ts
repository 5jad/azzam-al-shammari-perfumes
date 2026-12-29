import store from '@store'
import { demoProducts } from './demo'

export const { shop, provinces } = store
export type Product = {
  id: string
  name: string
  tagline: string
  features: string[]
  price: number
  image: string
  look: string
  available: boolean
}

export const isDemo = import.meta.env.MODE === 'demo'
export const price = (iqd: number) => `${iqd.toLocaleString('en-US')} د.ع`
export const deliveryText = shop.deliveryFee === 0 ? 'التوصيل مجاني' : `التوصيل ${price(shop.deliveryFee)}`

/** بدون image نعرض render ثلاثي الأبعاد حسب look (شوف renders/). */
export const productImage = (p: Product) => p.image || render(`product-${p.look}`)
export const render = (name: string) => {
  const path = `/renders/${name}.webp`
  // نسخة المعاينة تحمل الصور داخل الملف نفسه
  return isDemo ? ((window as { __IMG?: Record<string, string> }).__IMG?.[path] ?? path) : path
}

export async function fetchStore(): Promise<{ pixel_id: string; products: Product[] }> {
  if (isDemo) return { pixel_id: '', products: demoProducts }
  const res = await fetch('/api/store')
  if (!res.ok) throw new Error(`store: ${res.status}`)
  return res.json()
}

/** ‎?p=casio-digital بالإعلان يفتح الصفحة على نفس الساعة، إذا بعدها متوفرة. */
export function pickInitial(products: Product[]) {
  const wanted = new URLSearchParams(location.search).get('p')
  const available = products.filter((p) => p.available)
  return available.find((p) => p.id === wanted) ?? available[0] ?? products[0]
}

export function whatsappLink(text: string) {
  return shop.whatsapp ? `https://wa.me/${shop.whatsapp}?text=${encodeURIComponent(text)}` : null
}
