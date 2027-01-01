import { contrastOnWhite, FIELDS, type Content, type Field, type Pair } from '../shared/content'
import { provinces } from '../shared/provinces'

const PROVINCES = new Set(provinces.map((p) => p.id))

/** بيانات غلط من المتصفح: ترجع 422. */
export class Invalid extends Error {}

export type Body = Record<string, unknown>

export function text(value: unknown, field: string, min: number, max: number): string {
  const clean = typeof value === 'string' ? value.trim() : ''
  if (clean.length < min || clean.length > max) throw new Invalid(field)
  return clean
}

export function int(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Invalid(field)
  return value
}

export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) throw new Invalid('uuid')
  return value.toLowerCase()
}

export function phone(value: unknown): string {
  const digits = text(value, 'phone', 1, 30)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\D/g, '')
    .replace(/^(00964|964)?0?/, '')
  if (!/^7[3-9]\d{8}$/.test(digits)) throw new Invalid('phone')
  return `964${digits}`
}

export function province(value: unknown): string {
  if (typeof value !== 'string' || !PROVINCES.has(value)) throw new Invalid('province')
  return value
}

/** بيانات التتبع تتنظف وما ترفض: خلل بيها ما يستاهل يضيّع طلب. */
export function tracking(body: Body, req: Request) {
  const own = new URL(req.url)
  const cookie = (v: unknown) => (typeof v === 'string' && /^fb\.[\w.-]{1,480}$/.test(v) ? v : '')
  let source_url = `${own.origin}/`
  if (typeof body.source_url === 'string' && body.source_url.length <= 1000 && URL.canParse(body.source_url)) {
    if (new URL(body.source_url).host === own.host) source_url = body.source_url
  }
  return {
    source_url,
    fbp: cookie(body.fbp),
    fbc: cookie(body.fbc),
    client_ip: req.headers.get('CF-Connecting-IP') ?? '',
    user_agent: (req.headers.get('User-Agent') ?? '').slice(0, 500),
  }
}

/** مزود الـ IPv6 ينطي الزبون ملايين العناوين، فنحسبهم واحد. */
export function network(req: Request): string {
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
  return ip.includes(':') ? ip.split('::')[0].split(':').slice(0, 4).join(':') : ip
}

function pairs(value: unknown, field: string, max: number): Pair[] {
  if (!Array.isArray(value) || value.length > max) throw new Invalid(field)
  return value.map((row) => [text(row?.[0], field, 1, 120), text(row?.[1], field, 1, 600)])
}

function field(f: Field, value: unknown): unknown {
  switch (f.type) {
    case 'text':
    case 'long':
      return text(value, f.key, f.required ? 1 : 0, f.max)
    case 'number':
      return int(value, f.key, 0, f.max)
    case 'pairs':
      return pairs(value, f.key, f.max)
    case 'phone':
      return value === '' ? '' : phone(value)
    case 'instagram': {
      const user = text(value, f.key, 1, 200).replace(/^.*instagram\.com\//, '').replace(/^@/, '').replace(/[/?].*$/, '')
      if (!/^[\w.]{1,30}$/.test(user)) throw new Invalid(f.key)
      return user
    }
    case 'color':
      if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value) || contrastOnWhite(value) < 4.5) throw new Invalid(f.key)
      return value.toLowerCase()
    case 'image':
      return value === '' ? '' : uuid(value)
  }
}

export const content = (body: Body) => Object.fromEntries(FIELDS.map((f) => [f.key, field(f, body[f.key])])) as Content
