import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/field'
import script from '../../sheet/Code.gs?raw'
import { api, type AdminSettings } from './api'

type Props = { sheet: AdminSettings['sheet']; reload: () => Promise<void>; onError: (err: unknown) => string }

const STEPS = [
  'من حاسبة، افتح Google Sheet جديد بحساب صاحب المتجر.',
  'من القائمة: Extensions ثم Apps Script. امسح الكود الموجود، والصق الكود اللي نسخته، واحفظ.',
  'اختار setup من القائمة فوق واضغط Run. أشّر على كل الصلاحيات ووافق. إذا طلع تحذير: Advanced ثم Go to project.',
  'Deploy ثم New deployment. النوع Web app، وبخانة Who has access اختار Anyone.',
  'اضغط Deploy، وانسخ رابط الـ Web app، والصقه هنا واضغط اربط الشيت.',
]

export function SheetSetup({ sheet, reload, onError }: Props) {
  const [url, setUrl] = useState(sheet.url)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const code = script.replace('__KEY__', sheet.key).replace('__SITE__', location.origin)

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
    } catch {
      setError('المتصفح ما سمح بالنسخ. جرّب من متصفح ثاني.')
    }
  }

  async function save(value: string) {
    setBusy(true)
    setError('')
    setDone('')
    try {
      await api('sheet', 'POST', { url: value })
      await reload()
      setUrl(value)
      setDone(value ? 'اشتغل الربط. الطلبات دا توصل للشيت.' : 'وقف الربط. الشيت باقي مثل ما هو.')
    } catch (err) {
      setError(onError(err))
    }
    setBusy(false)
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    void save(url.trim())
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <h2 className="text-2xl">Google Sheets</h2>
      {sheet.url ? (
        <p className="leading-8">
          مربوط. {sheet.pending ? `${sheet.pending} طلب ينتظر الإرسال، وينعاد كل دقيقة.` : 'كل الطلبات واصلة للشيت.'}
        </p>
      ) : (
        <p className="leading-8">كل طلب جديد أو تعديل يروح للشيت وحده، بثلاث صفحات: الكل، مؤكد، ملغي.</p>
      )}
      <details open={!sheet.url}>
        <summary className="flex h-11 w-fit cursor-pointer items-center font-semibold underline underline-offset-4">خطوات الربط</summary>
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={copy}>{copied ? 'انتسخ الكود' : 'انسخ الكود'}</Button>
        <ol className="mt-4 list-decimal space-y-2 ps-5 leading-8">
          {STEPS.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <p className="mt-4 leading-8">
          <strong className="font-semibold">إذا الشيت مربوط من قبل وتريد تحدّث الكود:</strong> الصق الكود الجديد واحفظ. بعدها Deploy ثم Manage deployments، اضغط القلم، واختار New version ثم Deploy. وبالأخير اختار setup من القائمة فوق واضغط Run. الرابط يبقى نفسه.
        </p>
      </details>
      <Field id="sheet-url" label="رابط الـ Web app">
        <Input id="sheet-url" type="url" dir="ltr" required autoComplete="off" placeholder="https://script.google.com/macros/s/…/exec" value={url} onChange={(e) => setUrl(e.target.value)} />
      </Field>
      {error && <p role="alert" className="rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <Button disabled={busy}>{busy ? 'دا نجرب الربط…' : 'اربط الشيت'}</Button>
        {sheet.url && <button type="button" disabled={busy} className="h-11 font-semibold text-destructive underline underline-offset-4" onClick={() => save('')}>افصل الشيت</button>}
        <p role="status" className="font-medium">{done}</p>
      </div>
    </form>
  )
}
