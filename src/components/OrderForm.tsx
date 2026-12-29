import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { control, Field, Input } from '@/components/ui/field'
import { OrderError, orderTotal, submitOrder, validPhone, type OrderFields, type OrderResult } from '@/lib/order'
import { deliveryText, isDemo, price, productImage, provinces, shop, whatsappLink, type Product } from '@/lib/store'
import { trackBrowse } from '@/lib/tracking'
import { cn } from '@/lib/utils'

type Props = { products: Product[]; product: Product; onProduct: (id: string) => void; onStale: () => void }
type Errors = Partial<Record<'name' | 'phone' | 'province' | 'address', string>>

export function OrderForm({ products, product, onProduct, onStale }: Props) {
  const [fields, setFields] = useState<Omit<OrderFields, 'product_id' | 'expected_total'>>({
    quantity: 1, gift_wrap: true, gift_text: '', name: '', phone: '', province: '', address: '',
  })
  const [errors, setErrors] = useState<Errors>({})
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<OrderResult | null>(null)
  const total = orderTotal(product.price, fields.quantity)

  const choose = (id: string) => {
    setFailure('')
    onProduct(id)
  }
  const set = <K extends keyof typeof fields>(key: K, value: (typeof fields)[K]) => {
    setFields((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const found: Errors = {}
    if (fields.name.trim().length < 2) found.name = 'اكتب اسمك'
    if (!validPhone(fields.phone)) found.phone = 'اكتب رقم عراقي من 11 رقم يبدي بـ 07'
    if (!fields.province) found.province = 'اختار المحافظة'
    if (fields.address.trim().length < 3) found.address = 'اكتب المنطقة وأقرب نقطة دالة'
    setErrors(found)
    const first = Object.keys(found)[0]
    if (first) return document.getElementById(first)?.focus()

    setBusy(true)
    setFailure('')
    try {
      setDone(await submitOrder({ ...fields, product_id: product.id, expected_total: total }))
    } catch (err) {
      setFailure(err instanceof OrderError ? err.message : 'الطلب ما انحفظ. جرّب بعد دقيقة.')
      if (err instanceof OrderError && err.stale) onStale()
    } finally {
      setBusy(false)
    }
  }

  if (done) return <Success order={done} productName={product.name} phone={fields.phone} />

  const invalid = (key: keyof Errors) => ({
    id: key,
    'aria-required': true,
    'aria-invalid': !!errors[key],
    'aria-describedby': errors[key] ? `${key}-error` : undefined,
  })
  const step = (by: number) => set('quantity', Math.min(5, Math.max(1, fields.quantity + by)))
  const cardText = fields.gift_text || 'ألف مبروك يا عريسنا'

  return (
    <div className="mt-10 grid gap-16 lg:mt-14 lg:grid-cols-[1.45fr_1fr]">
      <form noValidate onSubmit={submit} onFocus={() => trackBrowse('InitiateCheckout', product)}>
        <Group title="الساعة">
          <div role="radiogroup" aria-label="الساعة" className="grid gap-3 sm:grid-cols-2">
            {products.map((p) => (
              <label
                key={p.id}
                className="flex cursor-pointer items-center gap-4 rounded-sm border border-input p-3 has-checked:border-primary has-checked:bg-secondary has-checked:ring-1 has-checked:ring-primary has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary has-disabled:cursor-not-allowed has-disabled:bg-secondary"
              >
                <img src={productImage(p)} alt="" loading="lazy" className="h-20 w-16 shrink-0 object-cover" />
                <span className="grow leading-7">
                  <span className="block font-semibold">{p.name}</span>
                  <span className="text-muted-foreground">{p.available ? price(p.price) : 'نفدت'}</span>
                </span>
                <input type="radio" name="product" className="me-1 size-5 accent-primary" checked={p.id === product.id} disabled={!p.available} onChange={() => choose(p.id)} />
              </label>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <span id="qty" className="font-medium">العدد</span>
            <div role="group" aria-labelledby="qty" className="flex items-center rounded-sm border border-input">
              <button type="button" aria-label="نقّص العدد" aria-disabled={fields.quantity <= 1} className="size-12 text-2xl aria-disabled:opacity-35" onClick={() => step(-1)}>−</button>
              <output className="w-8 text-center text-lg font-semibold">{fields.quantity}</output>
              <button type="button" aria-label="زيد العدد" aria-disabled={fields.quantity >= 5} className="size-12 text-2xl aria-disabled:opacity-35" onClick={() => step(1)}>+</button>
            </div>
          </div>
        </Group>

        <Group title="الهدية">
          <label className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
            <input type="checkbox" className="size-5 accent-primary" checked={fields.gift_wrap} onChange={(e) => set('gift_wrap', e.target.checked)} />
            غلّفها هدية وية كارت، مجاناً
          </label>
          {fields.gift_wrap && (
            <Field id="gift_text" label="الكلام اللي بالكارت (اختياري)">
              <textarea id="gift_text" rows={2} maxLength={90} placeholder="ألف مبروك يا عريسنا" className={cn(control, 'block resize-none py-3')} value={fields.gift_text} onChange={(e) => set('gift_text', e.target.value)} />
            </Field>
          )}
          {fields.gift_wrap && <GiftNote text={cardText} className="mx-auto w-56 lg:hidden" />}
        </Group>

        <Group title="التوصيل">
          <Field id="name" label="اسمك" error={errors.name}>
            <Input {...invalid('name')} autoComplete="name" maxLength={80} value={fields.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field id="phone" label="رقم الموبايل" error={errors.phone} hint="نتصل عليه حتى نأكد الطلب.">
            <Input {...invalid('phone')} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" maxLength={20} placeholder="07XX XXX XXXX" className="text-right" value={fields.phone} onChange={(e) => set('phone', e.target.value)} />
          </Field>
          <div className="grid gap-6 sm:grid-cols-[11rem_1fr] sm:gap-4">
            <Field id="province" label="المحافظة" error={errors.province}>
              <select {...invalid('province')} className={cn(control, 'select h-13 appearance-none')} value={fields.province} onChange={(e) => set('province', e.target.value)}>
                <option value="" disabled>اختار</option>
                {provinces.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field id="address" label="المنطقة وأقرب نقطة دالة" error={errors.address}>
              <Input {...invalid('address')} autoComplete="street-address" maxLength={200} value={fields.address} onChange={(e) => set('address', e.target.value)} />
            </Field>
          </div>
        </Group>

        <div className="border-t border-foreground pt-6">
          <div className="mb-6 flex items-center justify-between gap-4">
            <span className="leading-7">المجموع<span className="block text-sm text-muted-foreground">{deliveryText}</span></span>
            <strong className="text-2xl font-semibold whitespace-nowrap" aria-live="polite">{price(total)}</strong>
          </div>
          {failure && <p role="alert" className="mb-4 rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{failure}</p>}
          <Button size="lg" className="w-full" disabled={busy || !product.available}>{busy ? 'دا نرسل طلبك…' : 'أرسل الطلب'}</Button>
        </div>
      </form>

      <div aria-hidden className="relative hidden lg:block">
        <div className="sticky top-10 pb-10">
          <img src={productImage(product)} alt="" className="aspect-[8/9] w-full object-cover" />
          {fields.gift_wrap && <GiftNote text={cardText} className="absolute -start-8 bottom-0 w-60" />}
        </div>
      </div>
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="mb-12">
      <legend className="mb-5 w-full border-b border-border pb-3 font-display text-xl font-semibold">{title}</legend>
      <div className="space-y-6">{children}</div>
    </fieldset>
  )
}

function GiftNote({ text, className }: { text: string; className?: string }) {
  return (
    <div aria-hidden className={cn('gift-note p-2.5', className)}>
      <p className="grid min-h-28 place-items-center border border-brass px-4 py-3 text-center font-display text-lg leading-8 font-semibold break-words text-primary">
        <span className="max-w-full">{text}</span>
      </p>
    </div>
  )
}

function Success({ order, productName, phone }: { order: OrderResult; productName: string; phone: string }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'center' })
  }, [])
  const wa = whatsappLink(`مرحبا، طلبي رقم ${order.number} (${productName})`)
  return (
    <div className="mt-10 max-w-2xl border-s border-brass ps-6">
      <h3 ref={ref} tabIndex={-1} className="text-3xl leading-normal outline-none">وصلنا طلبك رقم {order.number}</h3>
      <p className="mt-4 text-lg leading-9">
        {productName}، والمجموع {price(order.total)}. راح نتصل على <bdi dir="ltr">{phone}</bdi> حتى نأكد العنوان قبل ما نرسلها.
      </p>
      {isDemo && <p className="mt-4 rounded-sm bg-secondary p-4 font-medium">هاي معاينة فقط: ما انرسل أي طلب.</p>}
      <div className="mt-7 flex flex-wrap gap-3">
        {wa && <Button asChild><a href={wa}>أكد بالواتساب</a></Button>}
        <Button asChild variant="outline"><a href={`https://www.instagram.com/${shop.instagram}`}>راسلنا بالإنستغرام</a></Button>
      </div>
    </div>
  )
}
