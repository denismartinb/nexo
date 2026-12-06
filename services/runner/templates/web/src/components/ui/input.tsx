import type { ComponentProps } from 'react'
import { cn } from './utils'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={cn('min-h-11 w-full rounded-md border border-border bg-background px-3', className)} {...props} />
}
