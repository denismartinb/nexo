resource "google_firestore_index" "agente_routine_reminders" {
  project     = local.project
  database    = local.live_database
  collection  = "agente_nexo_automation_runs_v1"
  query_scope = "COLLECTION"
  fields {
    field_path = "userId"
    order      = "ASCENDING"
  }
  fields {
    field_path = "ruleId"
    order      = "ASCENDING"
  }
  fields {
    field_path = "state"
    order      = "ASCENDING"
  }
  fields {
    field_path = "at"
    order      = "DESCENDING"
  }
}
