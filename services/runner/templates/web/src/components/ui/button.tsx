import type { ComponentProps } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from './utils'

const variants = cva('inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 font-medium disabled:pointer-events-none disabled:opacity-50', {
  variants: { variant: { default: 'bg-primary text-primary-foreground', outline: 'border border-border bg-background' } },
  defaultVariants: { variant: 'default' },
})

export function Button({ className, variant, type = 'button', ...props }: ComponentProps<'button'> & VariantProps<typeof variants>) {
  return <button data-slot="button" className={cn(variants({ variant }), className)} type={type} {...props} />
}
