/**
 * كل نصوص الموقع وصوره الثابتة معرّفة هنا مرة وحدة: منها تنبني صفحة "محتوى الموقع"
 * بالأدمن، وعليها يفحص السيرفر، ومنها تقرا الواجهة. إضافة حقل هنا تكفي حتى يصير قابل للتعديل.
 */
export type Pair = [title: string, text: string]

type Base = { key: string; label: string; hint?: string }
export type Field = Base &
  (
    | { type: 'text' | 'long'; max: number; required?: boolean; value: string }
    | { type: 'phone' | 'instagram' | 'color' | 'image'; value: string }
    | { type: 'number'; max: number; value: number }
    | { type: 'pairs'; max: number; names: Pair; value: Pair[] }
  )

const text = <K extends string>(key: K, label: string, value: string, max = 80, more: { hint?: string; required?: boolean } = {}) =>
  ({ key, label, type: 'text', value, max, required: true, ...more }) as const
const long = <K extends string>(key: K, label: string, value: string, max = 300, more: { hint?: string; required?: boolean } = {}) =>
  ({ key, label, type: 'long', value, max, required: false, ...more }) as const

export const GROUPS = [
  {
    title: 'البنر',
    fields: [
      text('hero_title', 'العنوان الكبير', 'هدية تليق بيومه', 60),
      long('hero_text', 'النص تحت العنوان', 'ساعة رجالية بلونين، توصلك لباب البيت.', 200),
      text('hero_button', 'كلام الزر', 'اختار ساعتك', 30),
      { key: 'hero_image', label: 'صورة البنر', type: 'image', value: '', hint: 'الأفضل صورة مربعة، والساعة بالنص.' },
      { key: 'color', label: 'لون الموقع', type: 'color', value: '#17372d', hint: 'للبنر والأزرار. لازم يكون غامق حتى ينقرا الكلام الأبيض عليه.' },
    ],
  },
  {
    title: 'المميزات تحت البنر',
    fields: [
      {
        key: 'perks', label: 'المميزات', type: 'pairs', max: 6, names: ['العنوان', 'الكلام'],
        value: [['التوصيل', 'مجاني'], ['الدفع', 'عند الاستلام'], ['الضمان', 'سنة على المكينة']] as Pair[],
      },
    ],
  },
  {
    title: 'قسم اختيار الساعة',
    fields: [
      text('choose_title', 'العنوان', 'اختار ساعتك', 60),
      text('color_label', 'الكلام فوق الألوان', 'اللون', 30),
      text('order_button', 'زر الطلب', 'اطلبها هسه', 30),
      text('sold_out', 'كلام الزر إذا نفدت', 'نفدت حالياً', 30),
      long('no_stock', 'الكلام إذا كل الساعات نفدت', 'كل الساعات نفدت حالياً. راسلنا ونبلغك أول ما توصل.', 200),
    ],
  },
  {
    title: 'قسم الطلب',
    fields: [
      text('form_title', 'العنوان', 'كمّل طلبك', 60),
      long('form_text', 'النص تحت العنوان', 'ما تدفع شي هسه، الدفع من تستلم.', 200),
      text('submit_button', 'زر إرسال الطلب', 'أرسل الطلب', 30),
      {
        key: 'delivery_fee', label: 'أجرة التوصيل بالدينار', type: 'number', max: 1_000_000, value: 0,
        hint: 'صفر = مجاني. تنضاف على مجموع الطلب. إذا غيرتها، عدّل "التوصيل" بالمميزات هم.',
      },
      long('success_text', 'الكلام بعد الطلب', 'راح نتصل عليك حتى نأكد العنوان قبل ما نرسلها.', 300),
    ],
  },
  {
    title: 'الأسئلة',
    fields: [
      text('faq_title', 'العنوان', 'أسئلة قبل الطلب', 60),
      {
        key: 'faq', label: 'الأسئلة', type: 'pairs', max: 12, names: ['السؤال', 'الجواب'],
        value: [
          ['شوكت أدفع؟', 'من توصلك الساعة. ما نطلب أي مبلغ مقدماً.'],
          ['شنو يغطي الضمان؟', 'الضمان سنة على المكينة. إذا صار بيها خلل، راسلنا ورقم طلبك وياك.'],
          ['أكدر أشوفها بالمحل؟', 'إي، المحل بواسط، الهورة، المجمع الذهبي.'],
        ] as Pair[],
      },
    ],
  },
  {
    title: 'معلومات المحل',
    fields: [
      text('shop_name', 'اسم المحل', 'ساعات عزام الشمري', 60),
      text('address', 'العنوان', 'واسط، الهورة، المجمع الذهبي', 120, { required: false }),
      text('contact_button', 'زر التواصل فوق', 'راسلنا', 20),
      { key: 'whatsapp', label: 'رقم الواتساب', type: 'phone', value: '', hint: 'إذا فارغ، أزرار التواصل تروح للإنستغرام.' },
      { key: 'instagram', label: 'يوزر الإنستغرام', type: 'instagram', value: 'azam_sa3at' },
      long('footer_text', 'الكلام بآخر الصفحة', 'نستخدم معلوماتك لتوصيل الطلب. ونستخدم أدوات ميتا لقياس إعلاناتنا، ورقمك واسمك يتشفرون قبل ما ينرسلون إلها.', 500),
    ],
  },
  {
    title: 'الظهور بكوكل والمشاركة',
    fields: [
      text('page_title', 'عنوان الصفحة', 'ساعات عزام الشمري | ساعات رجالية', 90),
      long('page_description', 'وصف الصفحة', 'ساعات رجالية، والدفع عند الاستلام.', 200),
    ],
  },
] as const satisfies readonly { title: string; fields: readonly Field[] }[]

type AnyField = (typeof GROUPS)[number]['fields'][number]
type Widen<T> = T extends string ? string : T extends number ? number : Pair[]
export type Content = { [F in AnyField as F['key']]: Widen<F['value']> }

export const FIELDS: readonly Field[] = GROUPS.flatMap((g) => [...g.fields])
export const DEFAULTS = Object.fromEntries(FIELDS.map((f) => [f.key, f.value])) as Content

/** تباين اللون وية الأبيض حسب WCAG. أقل شي مقبول 4.5 */
export function contrastOnWhite(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
}
