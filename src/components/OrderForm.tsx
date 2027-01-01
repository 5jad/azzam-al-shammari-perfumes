import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { control, Field, Input } from '@/components/ui/field'
import { OrderError, submitOrder, validPhone, type OrderFields, type OrderResult } from '@/lib/order'
import { fullName, instagramLink, price, productImage, whatsappLink, type Product } from '@/lib/store'
import { trackBrowse } from '@/lib/tracking'
import { cn } from '@/lib/utils'
import type { Content } from '@shared/content'
import { provinces } from '@shared/provinces'

type Props = { product: Product; content: Content; canChange: boolean; onChange: () => void; onStale: () => void }
type Errors = Partial<Record<'name' | 'phone' | 'province' | 'address', string>>

export function OrderForm({ product, content, canChange, onChange, onStale }: Props) {
  const [fields, setFields] = useState<Omit<OrderFields, 'product_id' | 'expected_total'>>({
    quantity: 1, name: '', phone: '', province: '', address: '',
  })
  const [errors, setErrors] = useState<Errors>({})
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<OrderResult | null>(null)
  const total = product.price * fields.quantity + content.delivery_fee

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

  if (done) return <Success order={done} product={product} phone={fields.phone} content={content} />

  const invalid = (key: keyof Errors) => ({
    id: key,
    'aria-required': true,
    'aria-invalid': !!errors[key],
    'aria-describedby': errors[key] ? `${key}-error` : undefined,
  })
  const step = (by: number) => set('quantity', Math.min(5, Math.max(1, fields.quantity + by)))

  return (
    <div className="mt-10 grid gap-16 lg:mt-14 lg:grid-cols-[1.45fr_1fr] lg:items-start">
      <form noValidate onSubmit={submit} onFocus={() => trackBrowse('InitiateCheckout', product)}>
        <Group title="الساعة">
          <div className="flex items-center gap-4">
            <img src={productImage(product)} alt="" className="h-24 w-[5.25rem] shrink-0 object-cover" />
            <div className="min-w-0 grow leading-7">
              <p className="font-semibold break-words">{fullName(product)}</p>
              <p className="text-muted-foreground">{product.available ? price(product.price) : content.sold_out}</p>
            </div>
            {canChange && <button type="button" onClick={onChange} className="h-11 shrink-0 px-2 font-medium underline underline-offset-4">غيّر اللون</button>}
          </div>
          <div className="flex items-center justify-between">
            <span id="qty" className="font-medium">العدد</span>
            <div role="group" aria-labelledby="qty" className="flex items-center rounded-sm border border-input bg-background">
              <button type="button" aria-label="نقّص العدد" aria-disabled={fields.quantity <= 1} className="size-12 text-2xl aria-disabled:opacity-35" onClick={() => step(-1)}>−</button>
              <output className="w-8 text-center text-lg font-semibold">{fields.quantity}</output>
              <button type="button" aria-label="زيد العدد" aria-disabled={fields.quantity >= 5} className="size-12 text-2xl aria-disabled:opacity-35" onClick={() => step(1)}>+</button>
            </div>
          </div>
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
            <span className="leading-7">المجموع<span className="block text-sm text-muted-foreground">{content.delivery_fee ? `التوصيل ${price(content.delivery_fee)}` : 'التوصيل مجاني'}</span></span>
            <strong className="text-2xl font-semibold whitespace-nowrap" aria-live="polite">{price(total)}</strong>
          </div>
          {failure && <p role="alert" className="mb-4 rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{failure}</p>}
          <Button size="lg" className="w-full" disabled={busy || !product.available}>{busy ? 'دا نرسل طلبك…' : content.submit_button}</Button>
        </div>
      </form>

      <img src={productImage(product)} alt="" className="sticky top-10 hidden aspect-[8/9] w-full object-cover lg:block" />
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

type SuccessProps = { order: OrderResult; product: Product; phone: string; content: Content }

function Success({ order, product, phone, content }: SuccessProps) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'center' })
  }, [])
  const wa = whatsappLink(content, `مرحبا، طلبي رقم ${order.number} (${fullName(product)})`)
  return (
    <div className="mt-10 max-w-2xl border-s border-brass ps-6">
      <h3 ref={ref} tabIndex={-1} className="text-3xl leading-normal outline-none">وصلنا طلبك رقم {order.number}</h3>
      <p className="mt-4 text-lg leading-9">
        {fullName(product)}، والمجموع {price(order.total)}. رقمك: <bdi dir="ltr">{phone}</bdi>
      </p>
      <p className="mt-2 text-lg leading-9 whitespace-pre-line">{content.success_text}</p>
      <div className="mt-7 flex flex-wrap gap-3">
        {wa && <Button asChild><a href={wa}>أكد بالواتساب</a></Button>}
        <Button asChild variant="outline"><a href={instagramLink(content)}>راسلنا بالإنستغرام</a></Button>
      </div>
    </div>
  )
}
