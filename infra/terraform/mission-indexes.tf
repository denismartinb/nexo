resource "google_firestore_index" "agente_missions_due" {
  project     = local.project
  database    = google_firestore_database.nexo.name
  collection  = "agente_nexo_missions_v1"
  query_scope = "COLLECTION"

  fields {
    field_path = "state"
    order      = "ASCENDING"
  }
  fields {
    field_path = "nextRunAt"
    order      = "ASCENDING"
  }
}
