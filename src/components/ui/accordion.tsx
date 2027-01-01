import { Accordion as Primitive } from 'radix-ui'

export function Accordion({ items }: { items: [question: string, answer: string][] }) {
  return (
    <Primitive.Root type="single" collapsible className="divide-y divide-border border-y border-border">
      {items.map(([q, a], i) => (
        <Primitive.Item key={i} value={String(i)}>
          <Primitive.Header>
            <Primitive.Trigger className="group flex w-full items-center justify-between gap-4 py-6 text-start text-lg font-medium">
              {q}
              <svg viewBox="0 0 24 24" aria-hidden className="size-5 shrink-0 transition-transform group-data-[state=open]:rotate-180">
                <path d="m5 9 7 7 7-7" fill="none" stroke="currentColor" strokeWidth="1.75" />
              </svg>
            </Primitive.Trigger>
          </Primitive.Header>
          <Primitive.Content className="max-w-[60ch] pb-6 leading-8 text-muted-foreground">{a}</Primitive.Content>
        </Primitive.Item>
      ))}
    </Primitive.Root>
  )
}
