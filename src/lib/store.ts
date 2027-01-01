import { DEFAULTS, type Content } from '@shared/content'

/** كل لون من الساعة منتج مستقل: إله صورته وسعره ومخزونه. */
export type Product = {
  id: string
  name: string
  color: string
  tagline: string
  features: string[]
  price: number
  image: string
  look: string
  available: boolean
}
export type Store = { pixel_id: string; content: Content; products: Product[] }

declare global {
  interface Window {
    __STORE__?: Store // الـ Worker يحطها داخل الصفحة
  }
}

export const initialStore = window.__STORE__ ?? null
export const initialContent = initialStore?.content ?? DEFAULTS

export const price = (iqd: number) => `${iqd.toLocaleString('en-US')} د.ع`

/** بدون image نعرض render ثلاثي الأبعاد حسب look (شوف renders/). */
export const productImage = (p: Pick<Product, 'image' | 'look'>) => p.image || render(`product-${p.look}`)
export const render = (name: string) => `/renders/${name}.webp`
export const fullName = (p: Pick<Product, 'name' | 'color'>) => (p.color ? `${p.name}، ${p.color}` : p.name)

export async function fetchStore(): Promise<Store> {
  const res = await fetch('/api/store')
  if (!res.ok) throw new Error(`store: ${res.status}`)
  return res.json()
}

/** ‎?p=black بالإعلان يفتح الصفحة على نفس اللون، إذا بعده متوفر. */
export function pickInitial(products: Product[]) {
  const wanted = new URLSearchParams(location.search).get('p')
  const available = products.filter((p) => p.available)
  return available.find((p) => p.id === wanted) ?? available[0] ?? products[0]
}

export const instagramLink = (content: Content) => `https://www.instagram.com/${content.instagram}`
export const whatsappLink = (content: Content, text: string) =>
  content.whatsapp ? `https://wa.me/${content.whatsapp}?text=${encodeURIComponent(text)}` : null

export function applyTheme(color: string) {
  const { style } = document.documentElement
  style.setProperty('--color-hero', color)
  style.setProperty('--color-primary', color)
}
