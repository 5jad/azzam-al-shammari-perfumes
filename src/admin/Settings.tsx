import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/field'
import { api, toNumber, type AdminSettings } from './api'
import { SheetSetup } from './SheetSetup'

type Props = { settings: AdminSettings; reload: () => Promise<void>; onError: (err: unknown) => string }

export function SettingsPage({ settings, reload, onError }: Props) {
  const { meta } = settings
  return (
    <div className="max-w-xl space-y-14">
      <SheetSetup sheet={settings.sheet} reload={reload} onError={onError} />
      <Section
        title="ربط ميتا"
        done="انحفظ الربط."
        onError={onError}
        save={async (data) => {
          await api('meta', 'POST', { ...data, iqd_per_usd: toNumber(String(data.iqd_per_usd)) })
          await reload()
        }}
      >
        <Field id="pixel_id" label="رقم البكسل (Pixel ID)"><Input id="pixel_id" name="pixel_id" inputMode="numeric" dir="ltr" className="text-right" defaultValue={meta.pixel_id} /></Field>
        <Field id="token" label="توكن Conversions API" hint={meta.has_token ? 'محفوظ. خليه فارغ إذا ما تريد تغيره.' : 'من Events Manager > Settings > Generate access token.'}>
          <Input id="token" name="token" type="password" autoComplete="off" dir="ltr" placeholder={meta.has_token ? '••••••••' : ''} />
        </Field>
        <Field id="test_code" label="كود Test Events" hint="للفحص فقط. فرّغه قبل ما تطلق الإعلان."><Input id="test_code" name="test_code" dir="ltr" className="text-right" defaultValue={meta.test_code} /></Field>
        <Field id="iqd_per_usd" label="سعر صرف الدولار" hint="كم دينار بالدولار الواحد. ميتا تستلم قيمة الطلب بالدولار."><Input id="iqd_per_usd" name="iqd_per_usd" inputMode="numeric" required defaultValue={meta.iqd_per_usd} /></Field>
      </Section>

      <Section
        title="حساب الدخول"
        done="تغير الحساب. باقي الأجهزة لازم تسجل دخول من جديد."
        onError={onError}
        save={async (data) => {
          await api('account', 'POST', data)
          await reload()
        }}
      >
        <Field id="username" label="اليوزر"><Input id="username" name="username" dir="ltr" className="text-right" autoComplete="username" autoCapitalize="none" required minLength={3} maxLength={40} defaultValue={settings.username} /></Field>
        <Field id="current" label="الرمز الحالي"><Input id="current" name="current" type="password" dir="ltr" autoComplete="current-password" required /></Field>
        <Field id="new-password" label="الرمز الجديد" hint="8 أحرف أو أكثر، وما يشبه اليوزر."><Input id="new-password" name="password" type="password" dir="ltr" autoComplete="new-password" required minLength={8} /></Field>
      </Section>
    </div>
  )
}

type SectionProps = {
  title: string
  done: string
  children: React.ReactNode
  onError: (err: unknown) => string
  save: (data: Record<string, FormDataEntryValue>) => Promise<void>
}

function Section({ title, done, children, onError, save }: SectionProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      await save(Object.fromEntries(new FormData(form)))
      form.querySelectorAll<HTMLInputElement>('[type=password]').forEach((el) => { el.value = '' })
      setSaved(true)
    } catch (err) {
      setError(onError(err))
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <h2 className="text-2xl">{title}</h2>
      {children}
      {error && <p role="alert" className="rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <Button disabled={busy}>{busy ? 'دا نحفظ…' : 'احفظ'}</Button>
        <p role="status" className="font-medium">{saved && done}</p>
      </div>
    </form>
  )
}
