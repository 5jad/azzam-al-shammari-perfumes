import type { Product } from './store'

/** منتجات نسخة المعاينة فقط. المنتجات الحقيقية تجي من صفحة الأدمن. */
export const demoProducts: Product[] = [
  { id: 'tomi-steel', name: 'TOMI ستيل', tagline: 'رسمية، تنلبس وية القاط والدشداشة.', features: ['سوار معدن', 'عقارب وأرقام خطية', 'عرض التاريخ'], price: 35000, image: '', look: 'dress', available: true },
  { id: 'casio-digital', name: 'كاسيو رقمية', tagline: 'خفيفة وعملية، للدوام ولكل يوم.', features: ['شاشة رقمية', 'منبّه وساعة توقيت', 'إضاءة ليلية'], price: 25000, image: '', look: 'digital', available: true },
]
export const DEMO_STOCK = 3
