import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react'

export function Glass<T extends ElementType = 'div'>({ as, className = '', ...props }: { as?: T; className?: string } & Omit<ComponentPropsWithoutRef<T>, 'as' | 'className'>) {
  const Component = as ?? 'div'
  return <Component {...props} className={`glass ${className}`} />
}
export function Lens({ children, active }: { children: ReactNode; active: boolean }) {
  return <span className={active ? 'lens' : undefined}>{children}</span>
}
