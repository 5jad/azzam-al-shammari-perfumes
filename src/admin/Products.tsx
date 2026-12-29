import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { control, Field, Input } from '@/components/ui/field'
import { price, render } from '@/lib/store'
import { cn } from '@/lib/utils'
import { api, shrink, type AdminProduct } from './api'

type Props = { products: AdminProduct[]; reload: () => Promise<void>; onError: (err: unknown) => string }

const photo = (p: AdminProduct) => (p.image_id ? `/media/${p.image_id}` : render(`product-${p.look}`))

export function Products({ products, reload, onError }: Props) {
  const [editing, setEditing] = useState<AdminProduct | 'new' | null>(null)
  const [saved, setSaved] = useState('')

  if (editing) {
    return (
      <ProductForm
        product={editing === 'new' ? null : editing}
        nextPosition={Math.max(-1, ...products.map((p) => p.position)) + 1}
        onError={onError}
        onClose={() => setEditing(null)}
        onSaved={async (text) => {
          await reload()
          setSaved(text)
          setEditing(null)
        }}
      />
    )
  }

  const open = (target: AdminProduct | 'new') => {
    setSaved('')
    setEditing(target)
  }

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-2xl">الساعات</h2>
        <Button size="sm" onClick={() => open('new')}>أضف ساعة</Button>
      </div>
      <p role="status" className="mt-3 font-medium">{saved}</p>
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {products.map((p) => (
          <li key={p.id} className="flex items-center gap-4 py-4">
            <img src={photo(p)} alt="" className="h-24 w-[5.25rem] shrink-0 bg-secondary object-cover" />
            <div className="min-w-0 grow leading-7">
              <h3 className="text-lg break-words">{p.name}</h3>
              <p>{price(p.price)}</p>
              <p className={cn(p.stock === 0 && 'font-semibold text-destructive')}>{p.stock ? `المتوفر ${p.stock}` : 'نفدت'}</p>
              {!p.is_active && <p className="text-sm text-muted-foreground">مخفية عن الموقع</p>}
            </div>
            <Button size="sm" variant="outline" aria-label={`تعديل ${p.name}`} onClick={() => open(p)}>تعديل</Button>
          </li>
        ))}
      </ul>
      {products.length === 0 && <p className="mt-6 leading-8">ماكو ساعات بعد. أضف أول ساعة حتى تطلع بالموقع.</p>}
    </>
  )
}

type FormProps = {
  product: AdminProduct | null
  nextPosition: number
  onError: (err: unknown) => string
  onClose: () => void
  onSaved: (text: string) => Promise<void>
}

const ARABIC = '٠١٢٣٤٥٦٧٨٩'
/** يقبل 25,000 والأرقام العربية. الفارغ = صفر. */
function toNumber(value: string) {
  const clean = value.replace(/[٠-٩]/g, (d) => String(ARABIC.indexOf(d))).replace(/[\s,،\u200e\u200f]/g, '').replace('−', '-')
  return clean === '' ? 0 : Number(clean)
}

function ProductForm({ product, nextPosition, onError, onClose, onSaved }: FormProps) {
  const [v, setV] = useState({
    name: product?.name ?? '',
    tagline: product?.tagline ?? '',
    features: product?.features ?? '',
    price: product ? String(product.price) : '',
    stock: '',
    position: String(product?.position ?? nextPosition),
    is_active: product ? !!product.is_active : true,
  })
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [askDelete, setAskDelete] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
    window.scrollTo(0, 0)
  }, [])
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])

  const bind = (key: 'name' | 'tagline' | 'features' | 'price' | 'stock' | 'position') => ({
    id: key,
    value: v[key],
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((old) => ({ ...old, [key]: e.target.value })),
  })

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setError('')
    setBusy('دا نجهز الصورة…')
    try {
      const blob = await shrink(file)
      setImage({ blob, url: URL.createObjectURL(blob) })
    } catch {
      setError('ما كدرنا نقرا الصورة. جرّب صورة JPG أو PNG.')
    }
    setBusy('')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!product && !image) return setError('ارفع صورة الساعة.')
    const body = new FormData()
    body.set('data', JSON.stringify({ ...v, price: toNumber(v.price), stock: toNumber(v.stock), position: toNumber(v.position) }))
    if (image) body.set('image', image.blob)
    setBusy('دا نحفظ…')
    setError('')
    try {
      await api(product ? `products/${product.id}` : 'products', 'POST', body)
      await onSaved(`انحفظت "${v.name.trim()}".`)
    } catch (err) {
      setError(onError(err))
      setBusy('')
    }
  }

  async function remove() {
    setBusy('دا نحذف…')
    try {
      await api(`products/${product!.id}`, 'DELETE')
      await onSaved(`انحذفت "${product!.name}".`)
    } catch (err) {
      setError(onError(err))
      setBusy('')
    }
  }

  const src = image?.url ?? (product && photo(product))
  const adLink = product && `${location.origin}/?p=${product.slug}`

  return (
    <form onSubmit={submit} className="max-w-xl space-y-7">
      <h2 ref={heading} tabIndex={-1} className="text-2xl outline-none">{product ? `تعديل ${product.name}` : 'ساعة جديدة'}</h2>

      <div className="flex items-end gap-5">
        {src ? <img src={src} alt="صورة الساعة الحالية" className="h-40 w-36 bg-secondary object-cover" /> : <div className="h-40 w-36 bg-secondary" />}
        <div className="grow">
          <label className="inline-flex h-12 cursor-pointer items-center rounded-sm border border-primary px-5 font-semibold text-primary has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary">
            {src ? 'غيّر الصورة' : 'اختار صورة'}
            <input type="file" accept="image/*" className="sr-only" onChange={pick} />
          </label>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">أفضل شكل: طولية والساعة بالنص. نصغرها تلقائياً.</p>
        </div>
      </div>

      <Field id="name" label="اسم الساعة"><Input {...bind('name')} required minLength={2} maxLength={60} /></Field>
      <Field id="tagline" label="وصف قصير (اختياري)"><Input {...bind('tagline')} maxLength={120} /></Field>
      <Field id="features" label="التفاصيل (اختياري)" hint="كل تفصيلة بسطر.">
        <textarea {...bind('features')} rows={5} maxLength={600} className={cn(control, 'block py-3')} />
      </Field>
      <Field id="price" label="السعر بالدينار"><Input {...bind('price')} required inputMode="numeric" placeholder="25000" /></Field>
      {product ? (
        <Field id="stock" label={`زيد أو نقّص الكمية (المتوفر ${product.stock})`} hint="وصلتك 10 قطع؟ اكتب 10. بعت 2 بالمحل؟ اكتب ‎-2. إذا ما تغيرت خليه فارغ.">
          <Input {...bind('stock')} dir="ltr" className="text-right" placeholder="0" />
        </Field>
      ) : (
        <Field id="stock" label="الكمية المتوفرة" hint="الزبون ما يشوفها، بس ما يكدر يطلب أكثر منها.">
          <Input {...bind('stock')} required inputMode="numeric" />
        </Field>
      )}
      <Field id="position" label="الترتيب بالموقع" hint="الرقم الأصغر يطلع أول."><Input {...bind('position')} inputMode="numeric" /></Field>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
        <input type="checkbox" className="size-5 accent-primary" checked={v.is_active} onChange={(e) => setV((old) => ({ ...old, is_active: e.target.checked }))} />
        تظهر بالموقع
      </label>
      {adLink && <p className="text-sm leading-7">رابط الإعلان لهاي الساعة: <a href={adLink} dir="ltr" className="break-all underline">{adLink}</a></p>}

      {error && <p role="alert" className="rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-3 border-t border-border pt-6">
        <Button disabled={!!busy}>{busy || 'احفظ'}</Button>
        <Button type="button" variant="outline" disabled={!!busy} onClick={onClose}>رجوع بدون حفظ</Button>
        {product && !product.has_orders && (
          <button type="button" disabled={!!busy} onClick={() => (askDelete ? remove() : setAskDelete(true))} className="h-12 px-4 font-semibold text-destructive underline underline-offset-4">
            {askDelete ? 'متأكد؟ احذفها نهائياً' : 'احذف الساعة'}
          </button>
        )}
      </div>
    </form>
  )
}
