export function firestoreDatabaseId(env: Record<string, string | undefined> = process.env) {
  return env.NEXO_FIRESTORE_DATABASE || 'nexo'
}
