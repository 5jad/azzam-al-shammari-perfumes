import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** ستايل موحد لـ input وselect وtextarea. حجم 16px حتى iOS ما يسوي zoom. */
export const control =
  'w-full rounded-sm border border-input bg-white px-4 text-base leading-8 text-foreground placeholder:text-muted-foreground aria-invalid:border-destructive'

export const Input = ({ className, ...props }: ComponentProps<'input'>) => (
  <input className={cn(control, 'h-13', className)} {...props} />
)

type FieldProps = { id: string; label: string; error?: string; hint?: ReactNode; children: ReactNode }

export function Field({ id, label, error, hint, children }: FieldProps) {
  return (
    <div>
      <label htmlFor={id} className="mb-2 block font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-2 text-sm font-medium text-destructive">
          {error}
        </p>
      ) : (
        hint && <p className="mt-2 text-sm text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}
