import { useCallback, useEffect, useRef, useState } from 'react'
import { OrderForm } from '@/components/OrderForm'
import { Accordion } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import {
  applyTheme, fetchStore, fullName, initialContent, initialStore, instagramLink, pickInitial, price, productImage, render, whatsappLink, type Product, type Store,
} from '@/lib/store'
import { initPixel, trackBrowse } from '@/lib/tracking'
import { cn } from '@/lib/utils'
import type { Content } from '@shared/content'

const container = 'mx-auto max-w-6xl px-6'
const h2 = 'text-[2rem] leading-[1.45] lg:text-[2.75rem] lg:leading-[1.4]'

/** نوصل للقسم، والـ focus يلحق الشاشة حتى قارئ الشاشة والكيبورد يكملون من هناك. */
function goTo(id: 'choose' | 'order') {
  const section = document.getElementById(id)
  section?.scrollIntoView()
  section?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
}

export default function App() {
  const [products, setProducts] = useState<Product[] | null>(initialStore?.products ?? null)
  const [content, setContent] = useState(initialContent)
  const [failed, setFailed] = useState(false)
  const [productId, setProductId] = useState(() => pickInitial(initialStore?.products ?? [])?.id ?? '')
  const [showBar, setShowBar] = useState(false)
  const heroCta = useRef<HTMLDivElement>(null)
  const chooseRef = useRef<HTMLElement>(null)
  const orderRef = useRef<HTMLElement>(null)

  const show = useCallback((store: Store) => {
    initPixel(store.pixel_id)
    applyTheme(store.content.color)
    setContent(store.content)
    setProducts(store.products)
    setFailed(false)
    // نحافظ على اختيار الزبون إذا اللون بعده معروض
    setProductId((id) => (store.products.some((p) => p.id === id) ? id : (pickInitial(store.products)?.id ?? '')))
  }, [])
  const load = useCallback(() => {
    fetchStore().then(show, () => setFailed(true))
  }, [show])
  useEffect(() => {
    if (initialStore) initPixel(initialStore.pixel_id)
    else load()
  }, [load])

  const product = products?.find((p) => p.id === productId)
  const canOrder = !!products?.some((p) => p.available)
  const prices = products?.filter((p) => p.available).map((p) => p.price) ?? []
  const contact = (text: string) => whatsappLink(content, text) ?? instagramLink(content)

  // الشريط السفلي يطلع بعد ما يعبر قسم الساعة، ويختفي بقسم الطلب
  useEffect(() => {
    const visible = new Map<Element, boolean>()
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => visible.set(e.target, e.isIntersecting))
      setShowBar(![...visible.values()].some(Boolean))
    })
    for (const ref of [heroCta, chooseRef, orderRef]) io.observe(ref.current!)
    return () => io.disconnect()
  }, [])
  const barOpen = showBar && !!product?.available

  return (
    <>
      <a href="#choose" className="fixed start-4 top-4 z-20 -translate-y-24 bg-white px-5 py-3 font-semibold focus:translate-y-0">
        روح لاختيار الساعة
      </a>

      <header className="absolute inset-x-0 top-0 z-10 bg-linear-to-b from-hero via-hero/80 to-transparent pb-8 text-primary-foreground">
        <div className={cn(container, 'flex h-20 items-center justify-between gap-4')}>
          <span className="font-display text-xl font-semibold lg:text-2xl">{content.shop_name}</span>
          <a href={contact('مرحبا، عندي سؤال عن الساعات')} className="flex h-11 min-w-11 shrink-0 items-center rounded-sm border border-primary-foreground/60 bg-hero px-5 text-sm font-medium hover:bg-primary-foreground hover:text-primary">
            {content.contact_button}
          </a>
        </div>
      </header>

      <main>
        <div className="relative overflow-hidden bg-hero text-primary-foreground">
          <HeroImage id={content.hero_image} />
          <div className={cn(container, 'relative -mt-12 pb-14 lg:mt-0 lg:flex lg:min-h-[min(46rem,100svh)] lg:items-center lg:py-28')}>
            <div className="lg:w-[44%]">
              <h1 className="text-[clamp(2.75rem,12vw,5rem)] leading-[1.3] break-words">{content.hero_title}</h1>
              <p className="mt-3 max-w-[32ch] text-lg leading-9 whitespace-pre-line lg:mt-5 lg:text-xl lg:leading-10">
                {content.hero_text}
                {prices.length > 0 && <span className="block">السعر {Math.min(...prices) < Math.max(...prices) && 'من '}{price(Math.min(...prices))}</span>}
              </p>
              <div ref={heroCta} className="mt-7 lg:mt-10">
                <Button variant="light" size="lg" className="w-full sm:w-auto sm:px-14" onClick={() => goTo('choose')}>
                  {content.hero_button}
                </Button>
              </div>
            </div>
          </div>
        </div>

        {content.perks.length > 0 && (
          <dl className={cn(container, 'flex flex-wrap gap-x-6 gap-y-8 py-12 lg:py-14')}>
            {content.perks.map(([title, text], i) => (
              <div key={i} className="min-w-[8.5rem] flex-1 border-s border-brass ps-4">
                <dt className="text-sm text-muted-foreground">{title}</dt>
                <dd className="mt-1 leading-7 font-semibold">{text}</dd>
              </div>
            ))}
          </dl>
        )}

        <section ref={chooseRef} id="choose" className={cn(container, 'pt-8 pb-20 lg:pt-16 lg:pb-32')}>
          <h2 tabIndex={-1} className={cn(h2, 'w-fit')}>{content.choose_title}</h2>
          {product && <Chooser products={products!} product={product} content={content} onChoose={setProductId} />}
          {!products && !failed && <div aria-hidden className="mt-8 aspect-[8/9] max-w-xl bg-secondary" />}
          {failed && !products && (
            <div role="alert" className="mt-8">
              <p className="text-lg leading-9">الساعات ما تحملت لأن النت ضعيف.</p>
              <Button variant="outline" className="mt-4" onClick={load}>حمّلها مرة ثانية</Button>
            </div>
          )}
        </section>

        <section ref={orderRef} id="order" className="bg-secondary">
          <div className={cn(container, 'py-20 lg:py-28')}>
            <h2 tabIndex={-1} className={cn(h2, 'w-fit')}>{content.form_title}</h2>
            {products && !canOrder ? (
              <div className="mt-8 border-s border-brass ps-6">
                <p className="text-lg leading-9 whitespace-pre-line">{content.no_stock}</p>
                <Button asChild variant="outline" className="mt-4"><a href={contact('مرحبا، شوكت تتوفر الساعات؟')}>{content.contact_button}</a></Button>
              </div>
            ) : (
              <>
                <p className="mt-2 text-lg leading-9 whitespace-pre-line text-muted-foreground">{content.form_text}</p>
                {product && <OrderForm product={product} content={content} canChange={products!.length > 1} onChange={() => goTo('choose')} onStale={load} />}
              </>
            )}
          </div>
        </section>

        {content.faq.length > 0 && (
          <section className={cn(container, 'grid gap-8 py-20 lg:grid-cols-[1fr_1.7fr] lg:gap-16 lg:py-28')}>
            <h2 className={h2}>{content.faq_title}</h2>
            <Accordion items={content.faq} />
          </section>
        )}
      </main>

      <footer className="bg-hero pb-28 text-primary-foreground lg:pb-0">
        <div className={cn(container, 'grid gap-8 py-14 lg:grid-cols-2 lg:items-end')}>
          <div>
            <p className="font-display text-2xl font-semibold">{content.shop_name}</p>
            <p className="mt-3 leading-8">{content.address}</p>
            <a href={instagramLink(content)} dir="ltr" className="inline-flex h-11 items-center underline underline-offset-4">@{content.instagram}</a>
          </div>
          <p className="max-w-[60ch] text-sm leading-7 whitespace-pre-line text-primary-foreground/85">{content.footer_text}</p>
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
        <span className="min-w-0 leading-6">
          <span className="block truncate text-sm text-muted-foreground">{product && fullName(product)}</span>
          <strong className="font-semibold">{product && price(product.price)}</strong>
        </span>
        <Button className="shrink-0" onClick={() => goTo('order')}>{content.order_button}</Button>
      </aside>
    </>
  )
}

function HeroImage({ id }: { id: string }) {
  const className = 'hero-image reveal h-[52svh] max-h-[34rem] w-full object-cover lg:absolute lg:inset-y-0 lg:left-0 lg:h-full lg:max-h-none lg:w-[58%]'
  if (id) return <img src={`/media/${id}`} alt="" fetchPriority="high" className={className} />
  return (
    <picture>
      <source media="(min-width: 64rem)" srcSet={render('herowide-dress')} />
      <img src={render('hero-dress')} alt="ساعة رجالية داخل علبة خضراء مفتوحة" width={1200} height={1200} fetchPriority="high" className={className} />
    </picture>
  )
}

type ChooserProps = { products: Product[]; product: Product; content: Content; onChoose: (id: string) => void }

function Chooser({ products, product, content, onChoose }: ChooserProps) {
  const ref = useRef<HTMLDivElement>(null)
  // ViewContent لكل لون يشوفه الزبون فعلاً
  useEffect(() => {
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && trackBrowse('ViewContent', product), { threshold: 0.3 })
    io.observe(ref.current!)
    return () => io.disconnect()
  }, [product])

  return (
    <div ref={ref} className="mt-8 grid gap-10 lg:mt-12 lg:grid-cols-[1.1fr_1fr] lg:items-start lg:gap-16">
      <figure>
        {/* كل الصور محملة وحدة فوك الثانية، فتبديل اللون ما ينتظر النت */}
        <div className="relative aspect-[8/9] overflow-hidden bg-secondary">
          {products.map((p) => (
            <img
              key={p.id}
              src={productImage(p)}
              alt={p.id === product.id ? fullName(p) : ''}
              aria-hidden={p.id !== product.id}
              className={cn('absolute inset-0 size-full object-cover transition-opacity duration-500', p.id !== product.id && 'opacity-0')}
            />
          ))}
        </div>
        {!product.image && <figcaption className="mt-3 text-sm text-muted-foreground">صورة توضيحية مرسومة بالكمبيوتر، مو تصوير المنتج</figcaption>}
      </figure>

      <div>
        <h3 className="text-[1.75rem] leading-normal break-words lg:text-4xl lg:leading-normal">{product.name}</h3>
        <p className="mt-1 text-2xl font-semibold">{price(product.price)}</p>
        {product.tagline && <p className="mt-3 text-lg leading-9 text-muted-foreground">{product.tagline}</p>}

        {products.length > 1 && (
          <fieldset className="mt-7">
            <legend className="mb-3 font-medium">{content.color_label}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2">
              {products.map((p) => (
                <label
                  key={p.id}
                  className="flex cursor-pointer items-center gap-3 rounded-sm border border-input p-2 has-checked:border-primary has-checked:bg-secondary has-checked:ring-1 has-checked:ring-primary has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
                >
                  <input type="radio" name="color" className="sr-only" checked={p.id === product.id} onChange={() => onChoose(p.id)} />
                  <img src={productImage(p)} alt="" className="h-16 w-14 shrink-0 object-cover" />
                  <span className="min-w-0 leading-6">
                    <span className="block font-semibold break-words">{p.color || p.name}</span>
                    {!p.available && <span className="text-sm text-muted-foreground">نفدت</span>}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {product.features.length > 0 && (
          <ul className="mt-7 divide-y divide-border border-y border-border">
            {product.features.map((f, i) => <li key={i} className="py-3 break-words">{f}</li>)}
          </ul>
        )}
        <Button size="lg" className="mt-8 w-full disabled:bg-secondary disabled:text-foreground disabled:opacity-100" disabled={!product.available} onClick={() => goTo('order')}>
          {product.available ? content.order_button : content.sold_out}
        </Button>
      </div>
    </div>
  )
}
