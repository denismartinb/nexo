resource "google_firestore_index" "agente_users" {
  for_each = {
    missions    = { collection = "agente_nexo_missions_v1", field = "createdAt" }
    threads     = { collection = "agente_nexo_threads_v1", field = "updatedAt" }
    automations = { collection = "agente_nexo_automations_v1", field = "createdAt" }
    executions  = { collection = "agente_nexo_automation_runs_v1", field = "at" }
  }
  project     = local.project
  database    = module.data.database
  collection  = each.value.collection
  query_scope = "COLLECTION"
  fields {
    field_path = "userId"
    order      = "ASCENDING"
  }
  fields {
    field_path = each.value.field
    order      = "DESCENDING"
  }
}

resource "google_firestore_index" "agente_user_email" {
  project     = local.project
  database    = module.data.database
  collection  = "agente_nexo_automation_runs_v1"
  query_scope = "COLLECTION"
  fields {
    field_path = "userId"
    order      = "ASCENDING"
  }
  fields {
    field_path = "delivery.state"
    order      = "ASCENDING"
  }
}

resource "google_firestore_index" "agente_monthly_usage" {
  project     = local.project
  database    = module.data.database
  collection  = "agente_nexo_usage_events_v1"
  query_scope = "COLLECTION"
  fields {
    field_path = "userId"
    order      = "ASCENDING"
  }
  fields {
    field_path = "day"
    order      = "ASCENDING"
  }
}
