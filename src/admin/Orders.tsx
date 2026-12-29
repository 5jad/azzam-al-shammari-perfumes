import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { control, Field, Input } from '@/components/ui/field'
import { price, provinces } from '@/lib/store'
import { cn } from '@/lib/utils'
import { api, STATUSES, type AdminOrder, type Status } from './api'

type Props = { onError: (err: unknown) => string; onStock: () => void }
type Page = { orders: AdminOrder[]; more: boolean; counts: Partial<Record<Status, number>> }

const CAPI: Record<string, string> = { sent: 'انرسل', pending: 'ينتظر', failed: 'فشل', skipped: 'ميتا مو مفعّلة' }
const provinceName = (id: string) => provinces.find((p) => p.id === id)?.name ?? id
const local = (phone: string) => phone.replace(/^964/, '0')
const when = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Baghdad' })

export function Orders({ onError, onStock }: Props) {
  const [status, setStatus] = useState<Status | ''>('new')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState('')

  const fetchPage = useCallback(
    (before = '') => api<Page>(`orders?${new URLSearchParams({ status, q, before })}`),
    [status, q],
  )
  const load = useCallback(() => {
    let stale = false // نتيجة فلتر قديم ما تغطي الجديد
    fetchPage().then(
      (p) => {
        if (stale) return
        setPage(p)
        setError('')
      },
      (err) => !stale && setError(onError(err)),
    )
    return () => { stale = true }
  }, [fetchPage, onError])
  useEffect(load, [load])

  async function more() {
    try {
      const next = await fetchPage(String(page!.orders.at(-1)!.id))
      setPage((p) => ({ ...next, orders: [...p!.orders, ...next.orders] }))
    } catch (err) {
      setError(onError(err))
    }
  }

  const changed = () => {
    load()
    onStock()
  }
  const total = Object.values(page?.counts ?? {}).reduce((a, b) => a + b, 0)

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-2xl">الطلبات</h2>
        <Button size="sm" variant="outline" onClick={load}>تحديث</Button>
      </div>

      <div role="group" aria-label="حالة الطلب" className="mt-5 flex flex-wrap gap-2">
        {([...Object.entries(STATUSES), ['', 'الكل']] as [Status | '', string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={status === id}
            onClick={() => setStatus(id)}
            className={cn('h-11 rounded-sm border border-input px-4 text-sm font-medium', status === id && 'border-primary bg-primary text-primary-foreground')}
          >
            {label} {id ? (page?.counts[id] ?? 0) : total}
          </button>
        ))}
      </div>
      <form role="search" className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); setQ(search) }}>
        <Input type="search" aria-label="ابحث بالاسم أو الموبايل أو رقم الطلب" placeholder="اسم، موبايل، أو رقم الطلب" value={search} onChange={(e) => { setSearch(e.target.value); if (!e.target.value) setQ('') }} />
        <Button variant="outline" className="h-13">ابحث</Button>
      </form>

      {error && <p role="alert" className="mt-5 rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{error}</p>}
      <ul className="mt-6 space-y-4">
        {page?.orders.map((o) => <OrderCard key={`${o.id}-${o.status}-${o.quantity}`} order={o} onError={onError} onChanged={changed} />)}
      </ul>
      {page?.orders.length === 0 && <p className="mt-6 leading-8">ماكو طلبات هنا.</p>}
      {page?.more && <Button variant="outline" className="mt-6 w-full" onClick={more}>اعرض طلبات أقدم</Button>}
    </>
  )
}

// الخطوة الجاية الطبيعية لكل حالة
const NEXT: Partial<Record<Status, [Status, string]>> = {
  new: ['confirmed', 'أكد الطلب'],
  confirmed: ['shipped', 'طلع للتوصيل'],
  shipped: ['delivered', 'وصل للزبون'],
}

function OrderCard({ order: o, onError, onChanged }: { order: AdminOrder; onError: (err: unknown) => string; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  const [askCancel, setAskCancel] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const next = NEXT[o.status]
  const canCancel = o.status !== 'cancelled' && o.status !== 'delivered'

  async function save(change: object) {
    setBusy(true)
    setError('')
    try {
      await api(`orders/${o.id}`, 'POST', change)
      setEditing(false)
      onChanged()
    } catch (err) {
      setError(onError(err))
    }
    setBusy(false)
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    void save({ ...data, quantity: Number(data.quantity) })
  }

  return (
    <li className="rounded-sm border border-border bg-white p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg">طلب {o.id}: {o.name}</h3>
        <span className={cn('shrink-0 font-semibold', o.status === 'cancelled' && 'text-destructive')}>{STATUSES[o.status]}</span>
      </div>
      <p className="text-sm text-muted-foreground">{when.format(o.created_at * 1000)}</p>

      {editing ? (
        <form onSubmit={submit} className="mt-5 space-y-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id={`status-${o.id}`} label="الحالة">
              <select id={`status-${o.id}`} name="status" defaultValue={o.status} className={cn(control, 'select h-13 appearance-none')}>
                {Object.entries(STATUSES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </Field>
            <Field id={`quantity-${o.id}`} label="العدد"><Input id={`quantity-${o.id}`} name="quantity" type="number" min={1} max={100} required defaultValue={o.quantity} /></Field>
            <Field id={`name-${o.id}`} label="الاسم"><Input id={`name-${o.id}`} name="name" required maxLength={80} defaultValue={o.name} /></Field>
            <Field id={`phone-${o.id}`} label="الموبايل"><Input id={`phone-${o.id}`} name="phone" type="tel" dir="ltr" className="text-right" required defaultValue={local(o.phone)} /></Field>
            <Field id={`province-${o.id}`} label="المحافظة">
              <select id={`province-${o.id}`} name="province" defaultValue={o.province} className={cn(control, 'select h-13 appearance-none')}>
                {provinces.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field id={`address-${o.id}`} label="العنوان"><Input id={`address-${o.id}`} name="address" required maxLength={200} defaultValue={o.address} /></Field>
          </div>
          <Field id={`gift-${o.id}`} label="نص الكارت"><Input id={`gift-${o.id}`} name="gift_text" maxLength={90} defaultValue={o.gift_text} /></Field>
          <div className="flex gap-3">
            <Button size="sm" disabled={busy}>احفظ</Button>
            <Button size="sm" type="button" variant="outline" onClick={() => setEditing(false)}>رجوع</Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 leading-7">
            <dt className="text-muted-foreground">الساعة</dt>
            <dd>{o.product_name}، العدد {o.quantity}</dd>
            <dt className="text-muted-foreground">المجموع</dt>
            <dd className="font-semibold">{price(o.total)}</dd>
            <dt className="text-muted-foreground">الموبايل</dt>
            <dd>
              <a href={`tel:+${o.phone}`} dir="ltr" className="underline underline-offset-4">{local(o.phone)}</a>
              <a href={`https://wa.me/${o.phone}`} className="ms-4 underline underline-offset-4">واتساب</a>
            </dd>
            <dt className="text-muted-foreground">العنوان</dt>
            <dd className="break-words">{provinceName(o.province)}، {o.address}</dd>
            <dt className="text-muted-foreground">الهدية</dt>
            <dd className="break-words">{o.gift_wrap ? `تغليف${o.gift_text ? `، الكارت: ${o.gift_text}` : '، بدون كتابة'}` : 'بدون تغليف'}</dd>
            <dt className="text-muted-foreground">ميتا</dt>
            <dd>الشراء: {CAPI[o.purchase_capi]}{o.confirmed_capi && `، التأكيد: ${CAPI[o.confirmed_capi]}`}</dd>
          </dl>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            {next && <Button size="sm" disabled={busy} onClick={() => save({ status: next[0] })}>{next[1]}</Button>}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)}>تعديل</Button>
            {canCancel && (
              <button type="button" disabled={busy} onClick={() => (askCancel ? save({ status: 'cancelled' }) : setAskCancel(true))} className="h-11 px-2 text-sm font-semibold text-destructive underline underline-offset-4">
                {askCancel ? 'متأكد؟ ألغِ ورجّع الكمية' : 'ألغِ الطلب'}
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-4 rounded-sm bg-destructive/10 p-4 font-medium text-destructive">{error}</p>}
    </li>
  )
}
