export const firestoreCollections = {
  missions: 'nexo_missions_v1',
  automations: 'nexo_automations_v1',
  automationRuns: 'nexo_automation_runs_v1',
  claudeFallback: 'nexo_claude_fallback_v1',
  threads: 'nexo_threads_v1',
  userMigrations: 'nexo_user_migrations_v1',
  userSettings: 'nexo_user_settings_v1',
  betaAdmissions: 'nexo_beta_admissions_v1',
  accountQuotas: 'nexo_account_quotas_v1',
  usageEvents: 'nexo_usage_events_v1',
  notificationProfiles: 'nexo_notification_profiles_v1',
  notificationOutbox: 'nexo_notification_outbox_v1',
  userConnections: 'nexo_user_connections_v1',
  userCredentials: 'nexo_user_credentials_v1',
  userFlags: 'nexo_user_flags_v1',
  githubInstallations: 'nexo_github_installations_v1',
  threadArtifacts: 'artifacts',
} as const

export type FirestoreCollection = keyof typeof firestoreCollections

export function firestoreCollectionName(name: FirestoreCollection, env: Record<string, string | undefined> = process.env) {
  return (env.NEXO_COLLECTION_PREFIX ?? '') + firestoreCollections[name]
}
