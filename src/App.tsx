import { useCallback, useEffect, useRef, useState } from 'react'
import { OrderForm } from '@/components/OrderForm'
import { Accordion } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { deliveryText, fetchStore, pickInitial, price, productImage, render, shop, whatsappLink, type Product } from '@/lib/store'
import { initPixel, trackBrowse } from '@/lib/tracking'
import { cn } from '@/lib/utils'

const instagram = `https://www.instagram.com/${shop.instagram}`
const container = 'mx-auto max-w-6xl px-6'
const h2 = 'text-[2rem] leading-[1.45] lg:text-[2.75rem] lg:leading-[1.4]'

const promises = [
  ['التغليف والكارت', 'مجاناً وية كل ساعة'],
  ['التوصيل', shop.deliveryFee === 0 ? 'مجاني' : price(shop.deliveryFee)],
  ['الدفع', 'عند الاستلام'],
  ['الضمان', shop.warranty],
]

const steps = [
  ['تختار وتكتب', 'اختار الساعة، واكتب الكلام اللي تريده بالكارت.'],
  ['نتصل ونأكد', 'مكالمة قصيرة على رقمك قبل ما نرسل أي شي.'],
  ['توصل مغلّفة', `${deliveryText}${shop.deliveryDays ? ` خلال ${shop.deliveryDays}` : ''}، وتدفع من تستلم.`],
]

const faq = [
  { q: 'شوكت أدفع؟', a: 'من توصلك الساعة. ما نطلب أي مبلغ مقدماً.' },
  { q: 'التغليف والكارت بفلوس؟', a: 'لا، مجاناً. أشّر على تغليف الهدية بالطلب واكتب الكلام اللي تريده بالكارت.' },
  { q: 'شنو يغطي الضمان؟', a: `الضمان ${shop.warranty}. إذا صار بيها خلل، راسلنا ورقم طلبك وياك.` },
  { q: 'أكدر أشوفها بالمحل؟', a: `إي، المحل بـ${shop.address}.` },
]

export default function App() {
  const [products, setProducts] = useState<Product[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [initial, setInitial] = useState<Product>()
  const [productId, setProductId] = useState('')
  // الشريط السفلي يعرض آخر ساعة مرت كدام الزبون
  const [viewedId, setViewedId] = useState('')
  const [showBar, setShowBar] = useState(false)
  const heroCta = useRef<HTMLDivElement>(null)
  const orderRef = useRef<HTMLElement>(null)

  const load = useCallback(() => {
    fetchStore().then(
      ({ pixel_id, products: list }) => {
        initPixel(pixel_id) // قبل عرض الساعات، حتى ViewContent ما يسبقه
        const first = pickInitial(list)
        setProducts(list)
        setFailed(false)
        setInitial((old) => old ?? first)
        // نحافظ على اختيار الزبون إذا الساعة بعدها معروضة
        setProductId((id) => (list.some((p) => p.id === id) ? id : (first?.id ?? '')))
      },
      () => setFailed(true),
    )
  }, [])
  useEffect(load, [load])

  const product = products?.find((p) => p.id === productId)
  const viewed = products?.find((p) => p.id === viewedId && p.available) ?? product
  const canOrder = !!products?.some((p) => p.available)
  const prices = products?.filter((p) => p.available).map((p) => p.price) ?? []

  useEffect(() => {
    const visible = new Map<Element, boolean>()
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => visible.set(e.target, e.isIntersecting))
      setShowBar(![...visible.values()].some(Boolean))
    })
    io.observe(heroCta.current!)
    io.observe(orderRef.current!)
    return () => io.disconnect()
  }, [])

  const order = (id?: string) => {
    if (id) setProductId(id)
    orderRef.current?.scrollIntoView()
    // الـ focus يلحق الشاشة، حتى قارئ الشاشة والكيبورد يكملون من نموذج الطلب
    orderRef.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
  }

  const barOpen = showBar && !!viewed?.available

  return (
    <>
      <a href="#order" className="fixed start-4 top-4 z-20 -translate-y-24 bg-white px-5 py-3 font-semibold focus:translate-y-0">
        روح لنموذج الطلب
      </a>

        <header className="absolute inset-x-0 top-0 z-10 text-primary-foreground bg-linear-to-b from-hero via-hero/80 to-transparent pb-8">
          <div className={cn(container, 'flex h-20 items-center justify-between')}>
            <span className="font-display text-xl font-semibold lg:text-2xl">{shop.name}</span>
            <a href={whatsappLink('مرحبا، عندي سؤال عن الساعات') ?? instagram} className="flex h-11 min-w-11 items-center rounded-sm border border-primary-foreground/60 bg-hero px-5 text-sm font-medium hover:bg-primary-foreground hover:text-primary">
              راسلنا
            </a>
          </div>
        </header>

      <main>
      <div className="relative overflow-hidden bg-hero text-primary-foreground">
        {products || failed ? <HeroImage product={initial} /> : <div className="h-[52svh] max-h-[34rem] lg:hidden" />}
        <div className={cn(container, 'relative -mt-12 pb-14 lg:mt-0 lg:flex lg:min-h-[min(46rem,100svh)] lg:items-center lg:py-28')}>
          <div className="lg:w-[44%]">
            <h1 className="text-[clamp(2.75rem,12vw,5rem)] leading-[1.3]">هدية تليق بيومه</h1>
            <p className="mt-3 max-w-[32ch] text-lg leading-9 lg:mt-5 lg:text-xl lg:leading-10">
              ساعة رجالية بعلبتها، وكارت مكتوب بيه كلامك.
              <span className="block min-h-9">{prices.length > 0 && `الأسعار من ${price(Math.min(...prices))}`}</span>
            </p>
            <div ref={heroCta} className="mt-7 lg:mt-10">
              <Button variant="light" size="lg" className="w-full sm:w-auto sm:px-14" onClick={() => order()}>
                اطلب الهدية
              </Button>
            </div>
          </div>
        </div>
      </div>

        <dl className={cn(container, 'grid grid-cols-2 gap-x-6 gap-y-8 py-12 lg:grid-cols-4 lg:py-14')}>
          {promises.map(([title, text]) => (
            <div key={title} className="border-s border-brass ps-4">
              <dt className="text-sm text-muted-foreground">{title}</dt>
              <dd className="mt-1 leading-7 font-semibold">{text}</dd>
            </div>
          ))}
        </dl>

        <section className={cn(container, 'pt-8 pb-20 lg:pt-16 lg:pb-32')}>
          <h2 className={h2}>اختار ساعته</h2>
          <div className="mt-8 grid gap-16 lg:mt-12 lg:grid-cols-2 lg:gap-8">
            {products?.map((p) => (
              <ProductCard key={p.id} product={p} onView={setViewedId} onOrder={() => order(p.id)} />
            ))}
            {!products && !failed && [0, 1].map((i) => <div key={i} aria-hidden className="aspect-[8/9] bg-secondary" />)}
          </div>
          {failed && !products && (
            <div role="alert">
              <p className="text-lg leading-9">الساعات ما تحملت لأن النت ضعيف.</p>
              <Button variant="outline" className="mt-4" onClick={load}>حمّلها مرة ثانية</Button>
            </div>
          )}
          {products?.length === 0 && <NoStock />}
        </section>

        <section className="bg-secondary">
          <div className="grid lg:grid-cols-2">
            <img src={render('gift')} alt="علبة هدية خضراء بشريط ذهبي وجنبها كارت تهنئة" loading="lazy" width={1400} height={1200} className="aspect-[7/6] size-full object-cover lg:aspect-auto lg:min-h-[38rem]" />
            <div className="px-6 py-16 lg:max-w-xl lg:self-center lg:px-16 lg:py-24">
              <h2 className={h2}>علينا التغليف، وعليك الكلام</h2>
              <ol className="mt-9 space-y-8">
                {steps.map(([title, text], i) => (
                  <li key={title} className="grid grid-cols-[2.5rem_1fr] gap-x-4">
                    <span aria-hidden className="font-display text-4xl leading-none font-semibold text-brass-dark">{i + 1}</span>
                    <div>
                      <h3 className="text-xl leading-7">{title}</h3>
                      <p className="mt-1 leading-8 text-muted-foreground">{text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        <section ref={orderRef} id="order">
          <div className={cn(container, 'py-20 lg:py-32')}>
            <h2 tabIndex={-1} className={cn(h2, 'w-fit')}>اطلب ساعتك</h2>
            <p className="mt-2 text-lg leading-9 text-muted-foreground">ما تدفع شي هسه، الدفع من تستلم.</p>
            {products && product && <OrderForm products={products} product={product} onProduct={setProductId} onStale={load} />}
            {products && !canOrder && <NoStock />}
          </div>
        </section>

        <section className="border-t border-border">
          <div className={cn(container, 'grid gap-8 py-20 lg:grid-cols-[1fr_1.7fr] lg:gap-16 lg:py-28')}>
            <h2 className={h2}>أسئلة قبل الطلب</h2>
            <Accordion items={faq} />
          </div>
        </section>
      </main>

      <footer className="bg-hero pb-28 text-primary-foreground lg:pb-0">
        <div className={cn(container, 'grid gap-8 py-14 lg:grid-cols-2 lg:items-end')}>
          <div>
            <p className="font-display text-2xl font-semibold">{shop.name}</p>
            <p className="mt-3 leading-8">{shop.address}</p>
            <a href={instagram} dir="ltr" className="inline-flex h-11 items-center underline underline-offset-4">@{shop.instagram}</a>
          </div>
          <p className="max-w-[60ch] text-sm leading-7 text-primary-foreground/85">
            نستخدم معلوماتك لتوصيل الطلب. ونستخدم أدوات ميتا لقياس إعلاناتنا، ورقمك واسمك يتشفرون قبل ما ينرسلون إلها.
          </p>
        </div>
      </footer>

      <aside
        aria-label="طلب سريع"
        inert={!barOpen}
        className={cn(
          'fixed inset-x-0 bottom-0 z-10 flex items-center justify-between gap-4 border-t border-border bg-background px-6 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] transition-transform lg:hidden',
          !barOpen && 'translate-y-full',
        )}
      >
        <span className="leading-6">
          <span className="block text-sm text-muted-foreground">{viewed?.name}</span>
          <strong className="font-semibold">{viewed && price(viewed.price)}</strong>
        </span>
        <Button onClick={() => order(viewed?.id)}>اطلب الهدية</Button>
      </aside>
    </>
  )
}

function NoStock() {
  return (
    <div className="mt-8 border-s border-brass ps-6">
      <p className="text-lg leading-9">كل الساعات نفدت حالياً. راسلنا ونبلغك أول ما توصل.</p>
      <Button asChild variant="outline" className="mt-4"><a href={whatsappLink('مرحبا، شوكت تتوفر الساعات؟') ?? instagram}>راسلنا</a></Button>
    </div>
  )
}

function HeroImage({ product }: { product?: Product }) {
  const className = 'hero-image reveal h-[52svh] max-h-[34rem] w-full object-cover lg:absolute lg:inset-y-0 lg:left-0 lg:h-full lg:max-h-none lg:w-[58%]'
  const look = product?.look || 'dress'
  if (product?.image) return <img src={product.image} alt={product.name} fetchPriority="high" className={className} />
  return (
    <picture>
      <source media="(min-width: 64rem)" srcSet={render(`herowide-${look}`)} />
      <img src={render(`hero-${look}`)} alt="ساعة رجالية داخل علبة هدية خضراء مفتوحة، وجنبها كارت مكتوب عليه ألف مبروك يا عريسنا" width={1200} height={1200} fetchPriority="high" className={className} />
    </picture>
  )
}

type CardProps = { product: Product; onView: (id: string) => void; onOrder: () => void }

function ProductCard({ product, onView, onOrder }: CardProps) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        onView(product.id)
        trackBrowse('ViewContent', product)
      },
      { threshold: 0.5 },
    )
    io.observe(ref.current!)
    return () => io.disconnect()
  }, [product, onView])

  return (
    <article ref={ref} className="flex flex-col">
      <figure>
        <img src={productImage(product)} alt={product.name} loading="lazy" width={1200} height={1350} className="aspect-[8/9] w-full bg-secondary object-cover" />
        {!product.image && <figcaption className="mt-3 text-sm text-muted-foreground">صورة توضيحية مرسومة بالكمبيوتر، مو تصوير المنتج</figcaption>}
      </figure>
      <div className="mt-6 flex items-baseline justify-between gap-4">
        <h3 className="text-[1.75rem] leading-normal">{product.name}</h3>
        <p className="text-lg font-semibold whitespace-nowrap">{price(product.price)}</p>
      </div>
      <p className="mt-1 leading-8 text-muted-foreground">{product.tagline}</p>
      <div className="mt-5 mb-7">
        {product.features.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {product.features.map((f, i) => <li key={i} className="py-3 break-words">{f}</li>)}
          </ul>
        )}
      </div>
      <Button size="lg" className="mt-auto w-full disabled:bg-secondary disabled:text-foreground disabled:opacity-100" disabled={!product.available} onClick={onOrder}>
        {product.available ? `اطلب ${product.name}` : 'نفدت حالياً'}
      </Button>
    </article>
  )
}
