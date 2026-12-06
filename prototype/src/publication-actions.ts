export const publicationLabels = {
  publish: 'Publicar en Internet',
  withdraw: 'Retirar publicación',
  restore: 'Volver a versión anterior',
} as const
export type PublicationAction = keyof typeof publicationLabels

export function publicationOptions({ canWithdraw, canRestore }: { canWithdraw: boolean; canRestore: boolean }): PublicationAction[] {
  return [...(canWithdraw ? ['withdraw' as const] : []), ...(canRestore ? ['restore' as const] : [])]
}
