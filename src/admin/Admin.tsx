import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/field'
import { cn } from '@/lib/utils'
import { api, ApiError, type AdminProduct, type AdminSettings } from './api'
import { ContentEditor } from './Content'
import { Orders } from './Orders'
import { Products } from './Products'
import { SettingsPage } from './Settings'

const TABS = [['orders', 'الطلبات'], ['products', 'الساعات'], ['content', 'المحتوى'], ['settings', 'الإعدادات']] as const
type Tab = (typeof TABS)[number][0]
type Gate = 'loading' | 'login' | 'no_password' | 'error' | 'in'

export default function Admin() {
  const [gate, setGate] = useState<Gate>('loading')
  const [products, setProducts] = useState<AdminProduct[]>([])
  const [tab, setTab] = useState<Tab>('orders')
  const [settings, setSettings] = useState<AdminSettings | null>(null)

  /** أي خطأ من السيرفر يمر من هنا: انتهاء الجلسة يرجع لصفحة الدخول. */
  const onError = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.code === 'login') setGate('login')
    return err instanceof ApiError ? err.message : 'صار خلل. حدّث الصفحة وجرّب مرة ثانية.'
  }, [])

  const load = useCallback(
    () =>
      Promise.all([api<AdminProduct[]>('products'), api<AdminSettings>('settings')]).then(
        ([list, current]) => {
          setProducts(list)
          setSettings(current)
          document.title = `إدارة ${current.content.shop_name}`
          setGate('in')
        },
        (err) => {
          const code = err instanceof ApiError ? err.code : ''
          setGate(code === 'login' || code === 'no_password' ? code : 'error')
        },
      ),
    [],
  )
  useEffect(() => {
    document.title = 'إدارة المتجر'
    void load()
  }, [load])

  if (gate === 'loading') return <p className="p-8" role="status">دا نفتح لوحة الإدارة…</p>
  if (gate === 'login') return <Login onDone={load} />
  if (gate === 'no_password') {
    return (
      <Notice title="بعده حساب الأدمن ما مسوّى">
        من Cloudflare افتح مشروع الموقع، بعدها Settings ثم Variables and Secrets، وضيف Secret باسم{' '}
        <code dir="ltr">ADMIN_PASSWORD</code> من 10 أحرف أو أكثر. بعدها حدّث هاي الصفحة.
      </Notice>
    )
  }
  if (gate === 'error') return <Notice title="ما كدرنا نفتح اللوحة">شيّك النت وحدّث الصفحة.</Notice>

  const logout = async () => {
    await api('logout', 'POST').catch(() => {})
    setGate('login')
  }

  return (
    <>
      <header className="bg-hero text-primary-foreground">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-4">
          <h1 className="text-xl">إدارة المتجر</h1>
          <div className="flex gap-2 text-sm">
            <a href="/" className="flex h-11 items-center px-3 underline underline-offset-4">الموقع</a>
            <button type="button" onClick={logout} className="h-11 px-3 underline underline-offset-4">خروج</button>
          </div>
        </div>
        <nav aria-label="أقسام الإدارة" className="mx-auto flex max-w-4xl px-2 sm:px-5">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              className={cn('h-12 grow rounded-t-sm px-2 font-semibold sm:grow-0 sm:px-6', tab === id && 'bg-background text-foreground')}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-4xl px-5 pt-8 pb-24">
        {tab === 'orders' && <Orders onError={onError} onStock={load} />}
        {tab === 'products' && <Products products={products} reload={load} onError={onError} />}
        {tab === 'content' && <ContentEditor content={settings!.content} reload={load} onError={onError} />}
        {tab === 'settings' && <SettingsPage settings={settings!} reload={load} onError={onError} />}
      </main>
    </>
  )
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-lg px-6 py-24">
      <h1 className="text-3xl leading-normal">{title}</h1>
      <p className="mt-4 text-lg leading-9">{children}</p>
    </main>
  )
}

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('login', 'POST', { username, password })
      await onDone()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'صار خلل. جرّب مرة ثانية.')
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto max-w-sm px-6 py-24">
      <h1 className="text-3xl leading-normal">إدارة المتجر</h1>
      <form onSubmit={submit} className="mt-8 space-y-6">
        <Field id="username" label="اليوزر">
          <Input id="username" dir="ltr" autoComplete="username" autoCapitalize="none" autoCorrect="off" value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field id="password" label="الرمز" error={error}>
          <Input id="password" type="password" dir="ltr" autoComplete="current-password" required aria-invalid={!!error} aria-describedby={error ? 'password-error' : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button className="w-full" disabled={busy}>{busy ? 'دا ندخلك…' : 'دخول'}</Button>
      </form>
    </main>
  )
}
