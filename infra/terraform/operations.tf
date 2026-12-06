variable "alert_emails" {
  type = set(string)
  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "Configura al menos un correo de guardia."
  }
}

locals {
  monitoring_url = "https://console.cloud.google.com/monitoring"
  repository_url = "https://github.com/denismartinb/nexo"
  run_filter     = "resource.type = \"cloud_run_revision\" AND (resource.labels.service_name = \"nexo-agente\" OR resource.labels.service_name = \"nexo-agente-callbacks\")"
  model_logs     = "(resource.type=\"cloud_run_revision\") AND (resource.labels.service_name=\"nexo-agente\" OR resource.labels.service_name=\"nexo-agente-callbacks\") AND jsonPayload.event=\"anthropic_vertex.model_call\""
  ops_charts = {
    requests = { title = "Cloud Run · solicitudes", filter = "${local.run_filter} AND metric.type = \"run.googleapis.com/request_count\"", align = "ALIGN_RATE" }
    errors   = { title = "Cloud Run · respuestas 5xx", filter = "${local.run_filter} AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\"", align = "ALIGN_DELTA" }
    latency  = { title = "Cloud Run · latencia p95", filter = "${local.run_filter} AND metric.type = \"run.googleapis.com/request_latencies\"", align = "ALIGN_PERCENTILE_95" }
    queue    = { title = "Cloud Tasks · profundidad", filter = "resource.type = \"cloud_tasks_queue\" AND metric.type = \"cloudtasks.googleapis.com/queue/depth\" AND (resource.labels.queue_id = \"nexo-agente-missions\" OR resource.labels.queue_id = \"nexo-agente-automations\")", align = "ALIGN_MAX" }
  }
  ops_alerts = {
    errors = { metric = "errors", threshold = 10, duration = "300s", runbook = "cloud-run-5xx.md", severity = "ERROR" }
    queue  = { metric = "queue", threshold = 25, duration = "600s", runbook = "cloud-tasks-backlog.md", severity = "WARNING" }
  }
}

resource "google_monitoring_notification_channel" "on_call" {
  for_each     = var.alert_emails
  display_name = "Nexo Agente · Guardia ${var.environment}"
  type         = "email"
  labels       = { email_address = each.key }
  depends_on   = [google_project_service.api["monitoring.googleapis.com"]]
}

resource "google_monitoring_dashboard" "status" {
  dashboard_json = jsonencode({
    displayName = "Nexo Agente · Estado interno · ${var.environment}"
    gridLayout = {
      columns = 2
      widgets = concat(
        [{ title = "Operación de ${var.domain}", text = { format = "MARKDOWN", content = "[Incidentes](${local.monitoring_url}/alerting/incidents?project=${var.project}) · [Evaluaciones](${local.repository_url}/actions/workflows/nexo-evals.yml) · [Runbooks](${local.repository_url}/tree/main/docs/runbooks)" } }],
        [for key, chart in local.ops_charts : {
          title = chart.title
          xyChart = { dataSets = [{
            timeSeriesQuery = { timeSeriesFilter = { filter = chart.filter, aggregation = { alignmentPeriod = "60s", perSeriesAligner = chart.align } } }
            plotType        = "LINE"
          }] }
        }]
      )
    }
  })
  depends_on = [google_project_service.api["monitoring.googleapis.com"]]
}

resource "google_monitoring_alert_policy" "threshold" {
  for_each              = local.ops_alerts
  display_name          = "Nexo Agente · ${local.ops_charts[each.value.metric].title} · ${var.environment}"
  combiner              = "OR"
  severity              = each.value.severity
  notification_channels = [for channel in google_monitoring_notification_channel.on_call : channel.name]
  documentation {
    content   = "[Runbook](${local.repository_url}/blob/main/docs/runbooks/${each.value.runbook})"
    mime_type = "text/markdown"
  }
  conditions {
    display_name = local.ops_charts[each.value.metric].title
    condition_threshold {
      filter          = local.ops_charts[each.value.metric].filter
      comparison      = "COMPARISON_GT"
      threshold_value = each.value.threshold
      duration        = each.value.duration
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = local.ops_charts[each.value.metric].align
      }
    }
  }
}

resource "google_monitoring_alert_policy" "vertex" {
  display_name          = "Nexo Agente · Cuota Opus en Vertex · ${var.environment}"
  combiner              = "OR"
  severity              = "WARNING"
  notification_channels = [for channel in google_monitoring_notification_channel.on_call : channel.name]
  documentation {
    content   = "[Runbook](${local.repository_url}/blob/main/docs/runbooks/vertex-quota.md)"
    mime_type = "text/markdown"
  }
  conditions {
    display_name = "VertexQuotaError"
    condition_matched_log {
      filter = "${local.model_logs} AND jsonPayload.error_class=\"VertexQuotaError\""
    }
  }
  alert_strategy {
    auto_close = "1800s"
    notification_rate_limit { period = "900s" }
  }
}

resource "google_logging_project_bucket_config" "eval" {
  count          = var.environment == "dev" ? 1 : 0
  project        = var.project
  location       = var.region
  bucket_id      = "nexo-agente-model-usage"
  retention_days = 30
  depends_on     = [google_project_service.api["logging.googleapis.com"]]
}

resource "google_logging_project_sink" "eval" {
  count       = var.environment == "dev" ? 1 : 0
  name        = "nexo-agente-model-usage"
  destination = "logging.googleapis.com/${google_logging_project_bucket_config.eval[0].id}"
  filter      = local.model_logs
}

resource "google_logging_log_view" "eval" {
  count  = var.environment == "dev" ? 1 : 0
  bucket = google_logging_project_bucket_config.eval[0].id
  name   = "evaluation"
}

resource "google_logging_log_view_iam_member" "eval" {
  count    = var.environment == "dev" ? 1 : 0
  parent   = google_logging_log_view.eval[0].parent
  location = google_logging_log_view.eval[0].location
  bucket   = google_logging_log_view.eval[0].bucket
  name     = google_logging_log_view.eval[0].name
  role     = "roles/logging.viewAccessor"
  member   = google_service_account.github["eval"].member
}

resource "google_storage_bucket_object" "status" {
  name          = "ops/status.html"
  bucket        = module.sites.bucket
  content_type  = "text/html; charset=utf-8"
  cache_control = "private, no-cache"
  content = templatefile("${path.module}/status.html.tftpl", {
    environment = var.environment
    dashboard   = "${local.monitoring_url}/dashboards/custom/${basename(google_monitoring_dashboard.status.id)}?project=${var.project}"
    incidents   = "${local.monitoring_url}/alerting/incidents?project=${var.project}"
    evaluations = "${local.repository_url}/actions/workflows/nexo-evals.yml"
    runbooks    = "${local.repository_url}/tree/main/docs/runbooks"
  })
}

resource "google_storage_bucket_iam_member" "status" {
  for_each = setunion(var.owner_emails, var.alert_emails)
  bucket   = module.sites.bucket
  role     = "roles/storage.objectViewer"
  member   = "${endswith(each.key, ".gserviceaccount.com") ? "serviceAccount" : "user"}:${each.key}"
  condition {
    title      = "nexo_internal_status_only"
    expression = "resource.name == 'projects/_/buckets/${module.sites.bucket}/objects/${google_storage_bucket_object.status.name}'"
  }
}

output "internal_status_url" {
  value = "https://storage.cloud.google.com/${module.sites.bucket}/${google_storage_bucket_object.status.name}"
}
