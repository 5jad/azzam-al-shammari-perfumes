import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { control, Field, Input } from '@/components/ui/field'
import { render } from '@/lib/store'
import { cn } from '@/lib/utils'
import { contrastOnWhite, GROUPS, type Content, type Field as FieldDef, type Pair } from '@shared/content'
import { api, shrink, toNumber } from './api'

type Props = { content: Content; reload: () => Promise<void>; onError: (err: unknown) => string }
type Values = Record<string, string | number | Pair[]>

/** النموذج ينبني من shared/content.ts، فأي حقل ينضاف هناك يطلع هنا تلقائياً. */
export function ContentEditor({ content, reload, onError }: Props) {
  const [values, setValues] = useState<Values>(() => ({
    ...content,
    delivery_fee: String(content.delivery_fee),
    whatsapp: content.whatsapp.replace(/^964/, '0'),
  }))
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])
  // المتصفح ينبه إذا طلع وأكو تعديل ما انحفظ
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])

  const set = (key: string, value: string | Pair[]) => {
    setValues((v) => ({ ...v, [key]: value }))
    setDirty(true)
    setSaved(false)
  }

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setBusy('دا نجهز الصورة…')
    setError('')
    try {
      const blob = await shrink(file)
      setImage({ blob, url: URL.createObjectURL(blob) })
      setDirty(true)
      setSaved(false)
    } catch {
      setError('ما كدرنا نقرا الصورة. جرّب صورة JPG أو PNG.')
    }
    setBusy('')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const form = new FormData()
    form.set('data', JSON.stringify({ ...values, delivery_fee: toNumber(String(values.delivery_fee)) }))
    if (image) form.set('image', image.blob)
    setBusy('دا نحفظ…')
    setError('')
    try {
      const { hero_image } = await api<{ hero_image: string }>('content', 'POST', form)
      setValues((v) => ({ ...v, hero_image }))
      setImage(null)
      await reload()
      setDirty(false)
      setSaved(true)
    } catch (err) {
      setError(onError(err))
    }
    setBusy('')
  }

  function input(f: FieldDef) {
    const value = values[f.key]
    const common = { id: f.key, value: String(value), onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(f.key, e.target.value) }
    switch (f.type) {
      case 'text':
        return <Input {...common} required={f.required} maxLength={f.max} />
      case 'long':
        return <textarea {...common} required={f.required} maxLength={f.max} rows={3} className={cn(control, 'block py-3')} />
      case 'number':
        return <Input {...common} inputMode="numeric" />
      case 'phone':
        return <Input {...common} type="tel" dir="ltr" className="text-right" placeholder="07XX XXX XXXX" />
      case 'instagram':
        return <Input {...common} dir="ltr" className="text-right" required autoCapitalize="none" />
      case 'color': {
        const weak = contrastOnWhite(common.value) < 4.5
        return (
          <>
            <input {...common} type="color" aria-describedby={weak ? 'color-weak' : undefined} className="h-13 w-28 cursor-pointer rounded-sm border border-input bg-white p-1" />
            {weak && <p id="color-weak" role="alert" className="mt-2 text-sm font-medium text-destructive">هذا اللون فاتح، والكلام الأبيض ما ينقرا عليه. اختار أغمق.</p>}
          </>
        )
      }
      case 'image': {
        const src = image?.url ?? (value ? `/media/${value}` : render('hero-dress'))
        return (
          <div className="flex items-end gap-5">
            <img src={src} alt="صورة البنر الحالية" className="size-36 bg-secondary object-cover" />
            <div className="flex flex-col items-start gap-2">
              <input id={f.key} type="file" accept="image/*" className="w-full text-sm file:me-3 file:h-11 file:rounded-sm file:border file:border-solid file:border-primary file:bg-transparent file:px-4 file:font-semibold file:text-primary" onChange={pick} />
              {(image || value) && <button type="button" className="h-11 underline underline-offset-4" onClick={() => { setImage(null); set(f.key, '') }}>رجّع الصورة الأصلية</button>}
            </div>
          </div>
        )
      }
      case 'pairs':
        return <Pairs field={f} rows={value as Pair[]} onChange={(rows) => set(f.key, rows)} />
    }
  }

  return (
    <form onSubmit={submit} className="max-w-2xl">
      <h2 className="text-2xl">محتوى الموقع</h2>
      <p className="mt-2 leading-8 text-muted-foreground">أي تعديل يطلع بالموقع من تحفظه.</p>
      {GROUPS.map((group, i) => (
        <details key={group.title} open={i === 0} className="group mt-4 rounded-sm border border-border bg-white">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between px-5 font-display text-lg font-semibold [&::-webkit-details-marker]:hidden">
            {group.title}
            <svg viewBox="0 0 24 24" aria-hidden className="size-5 transition-transform group-open:rotate-180"><path d="m5 9 7 7 7-7" fill="none" stroke="currentColor" strokeWidth="1.75" /></svg>
          </summary>
          <div className="space-y-6 border-t border-border p-5">
            {(group.fields as readonly FieldDef[]).map((f) =>
              f.type === 'pairs' ? <div key={f.key}>{input(f)}</div> : <Field key={f.key} id={f.key} label={f.label} hint={f.hint}>{input(f)}</Field>,
            )}
          </div>
        </details>
      ))}
      <div className="sticky bottom-0 mt-6 border-t border-border bg-background py-4">
        {error && <p role="alert" className="mb-3 rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{error}</p>}
        <div className="flex flex-wrap items-center gap-4">
          {/* الحقول المطلوبة داخل قسم مسدود ما يكدر المتصفح يأشر عليها، فنفتح الأقسام أول */}
          <Button disabled={!!busy || !dirty} onClick={(e) => e.currentTarget.form!.querySelectorAll('details:has(:invalid)').forEach((d) => d.setAttribute('open', ''))}>
            {busy || 'احفظ التعديلات'}
          </Button>
          <p role="status" className="font-medium">{saved && <>انحفظت. <a href="/" className="underline underline-offset-4">شوف الموقع</a></>}</p>
        </div>
      </div>
    </form>
  )
}

type PairsProps = { field: Extract<FieldDef, { type: 'pairs' }>; rows: Pair[]; onChange: (rows: Pair[]) => void }

function Pairs({ field, rows, onChange }: PairsProps) {
  const edit = (i: number, side: 0 | 1, value: string) =>
    onChange(rows.map((row, n) => (n !== i ? row : side === 0 ? [value, row[1]] : [row[0], value])))
  const move = (i: number) => onChange(rows.with(i, rows[i - 1]).with(i - 1, rows[i]))
  return (
    <fieldset>
      <legend className="mb-3 font-medium">{field.label}</legend>
      <ol className="space-y-4">
        {rows.map((row, i) => (
          <li key={i} className="space-y-4 rounded-sm bg-secondary p-4">
            <Field id={`${field.key}-${i}-0`} label={`${field.names[0]} ${i + 1}`}>
              <Input id={`${field.key}-${i}-0`} required maxLength={120} value={row[0]} onChange={(e) => edit(i, 0, e.target.value)} />
            </Field>
            <Field id={`${field.key}-${i}-1`} label={field.names[1]}>
              <textarea id={`${field.key}-${i}-1`} required maxLength={600} rows={2} className={cn(control, 'block py-3')} value={row[1]} onChange={(e) => edit(i, 1, e.target.value)} />
            </Field>
            <div className="flex gap-5">
              {i > 0 && <button type="button" className="h-11 underline underline-offset-4" onClick={() => move(i)}>صعّد</button>}
              <button type="button" className="h-11 font-semibold text-destructive underline underline-offset-4" onClick={() => onChange(rows.filter((_, n) => n !== i))}>احذف</button>
            </div>
          </li>
        ))}
      </ol>
      {rows.length < field.max && <Button type="button" size="sm" variant="outline" className="mt-4" onClick={() => onChange([...rows, ['', '']])}>أضف</Button>}
    </fieldset>
  )
}
