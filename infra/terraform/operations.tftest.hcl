mock_provider "google" {
  mock_data "google_project" {
    defaults = { number = "123456789012" }
  }
}

variables {
  environment          = "dev"
  project              = "test-nexo"
  region               = "europe-west1"
  domain               = "nexo.example.com"
  owner_emails         = ["owner@example.com"]
  alert_emails         = ["oncall@example.com"]
  daily_cost_limit_usd = 20
  nexo_api_image       = "europe-west1-docker.pkg.dev/test-nexo/nexo-agente/nexo-api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}

run "observability_contract" {
  command = plan

  assert {
    condition     = length(google_monitoring_alert_policy.promql) == 3 && google_monitoring_alert_policy.runner_heartbeat.combiner == "OR"
    error_message = "El panel debe acompañarse de exactamente las cuatro alertas de §13."
  }

  assert {
    condition     = endswith(local.ops_alerts.failure.query, " > 0.10") && endswith(local.ops_alerts.cost.query, " > 20")
    error_message = "Usa un umbral de fallo estricto de 10 % y el límite de coste del entorno."
  }

  assert {
    condition = alltrue([for metric in google_logging_metric.mission : alltrue([
      for field in ["missionId", "uid", "seq"] : strcontains(metric.filter, "jsonPayload.${field}")
    ])])
    error_message = "Cada métrica de misión debe exigir los campos de correlación."
  }
}

run "capture_retention" {
  command = plan

  module {
    source = "./modules/data"
  }

  variables {
    kms_key = "projects/test-nexo/locations/europe-west1/keyRings/nexo/cryptoKeys/data"
  }

  assert {
    condition = (
      google_storage_bucket.browser_captures.public_access_prevention == "enforced" &&
      one(one(google_storage_bucket.browser_captures.lifecycle_rule).action).type == "Delete" &&
      one(one(google_storage_bucket.browser_captures.lifecycle_rule).condition).age == 30 &&
      one(google_storage_bucket.browser_captures.soft_delete_policy).retention_duration_seconds == 0
    )
    error_message = "Las capturas deben ser privadas y caducar a los 30 días sin retención adicional."
  }

  assert {
    condition = anytrue([for rule in google_storage_bucket.artifacts.lifecycle_rule :
      one(rule.condition).with_state == "ARCHIVED" && one(rule.condition).days_since_noncurrent_time == 90
    ])
    error_message = "Las versiones no actuales deben caducar 90 días después del cambio de versión."
  }
}
