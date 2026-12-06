variable "alert_emails" {
  type = set(string)
  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "Configura al menos un correo de guardia."
  }
}

variable "daily_cost_limit_usd" {
  type = number
  validation {
    condition     = var.daily_cost_limit_usd > 0
    error_message = "Configura un límite diario positivo en USD."
  }
}

locals {
  monitoring_url = "https://console.cloud.google.com/monitoring"
  repository_url = "https://github.com/denismartinb/nexo"
  run_logs       = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=~\"^nexo-agente(-callbacks)?$\""
  runner_logs    = "resource.type=\"k8s_container\" AND resource.labels.cluster_name=\"nexo-agente-autopilot\" AND resource.labels.namespace_name=\"nexo-agente\""
  model_logs     = "${local.run_logs} AND jsonPayload.event=\"anthropic_vertex.model_call\""
  mission_fields = "jsonPayload.missionId:* AND jsonPayload.uid:* AND jsonPayload.seq>=0"
  mission_logs   = "${local.run_logs} AND ${local.mission_fields}"
  terminal_logs  = "${local.mission_logs} AND (jsonPayload.event=\"mission.completed\" OR jsonPayload.event=\"mission.failed\")"
  queue_labels   = "monitored_resource=\"cloud_tasks_queue\",project_id=\"${var.project}\",location=\"${var.region}\",queue_id=~\"nexo-agente-(missions|automations)\""
  queue_depth    = "cloudtasks_googleapis_com:queue_depth{${local.queue_labels}}"
  queue_ok       = "cloudtasks_googleapis_com:queue_task_attempt_count{${local.queue_labels},response_code=\"ok\"}"
  metrics_ids    = { for key, metric in google_logging_metric.mission : key => "logging_googleapis_com:user_${metric.name}" }
  metrics_scope  = "project_id=\"${var.project}\",monitored_resource=\"cloud_run_revision\""
  ended          = "sum(increase(${local.metrics_ids.ended}{${local.metrics_scope}}[1h]))"
  failed         = "sum(increase(${local.metrics_ids.ended}{${local.metrics_scope},outcome=\"mission.failed\"}[1h]))"
  retried        = "sum(increase(${local.metrics_ids.retried}{${local.metrics_scope}}[1h]))"
  failure_rate   = "((${local.failed} or (0 * ${local.ended})) / ${local.ended})"
  retry_rate     = "((${local.retried} or (0 * ${local.ended})) / ${local.ended})"
  cost_24h       = "sum(increase(${local.metrics_ids.cost}_sum{${local.metrics_scope}}[24h]))"
  queue_pending  = "(max by (queue_id) (min_over_time(${local.queue_depth}[10m] offset 4m)) > 0)"
  queue_success  = "sum by (queue_id) (increase(${local.queue_ok}[10m] offset 4m))"
  queue_stuck    = "${local.queue_pending} and on (queue_id) ((${local.queue_success} or (0 * ${local.queue_pending})) == 0)"

  logging_metrics = {
    states = { event_filter = "${local.mission_logs} AND jsonPayload.event=\"mission.state_changed\" AND jsonPayload.state=~\"^(queued|running|waiting_user|paused|completed|failed|cancelled)$\"",
    field = null, unit = "1", labels = { state = "jsonPayload.state" } }
    ended = { event_filter = local.terminal_logs,
    field = null, unit = "1", labels = { outcome = "jsonPayload.event" } }
    retried = { event_filter = "${local.terminal_logs} AND jsonPayload.retryCount>0",
    field = null, unit = "1", labels = {} }
    duration = { event_filter = "${local.terminal_logs} AND jsonPayload.durationMs>=0",
    field = "durationMs", unit = "ms", labels = {} }
    cost = { event_filter = "${local.mission_logs} AND jsonPayload.event=\"usage.updated\" AND jsonPayload.costDeltaUsd>=0",
    field = "costDeltaUsd", unit = "{USD}", labels = {} }
    first_response = { event_filter = "${local.mission_logs} AND jsonPayload.event=\"mission.first_response\" AND jsonPayload.firstResponseMs>=0",
    field = "firstResponseMs", unit = "ms", labels = {} }
    attention_wait = { event_filter = "${local.mission_logs} AND jsonPayload.event=\"attention.resolved\" AND jsonPayload.waitMs>=0",
    field = "waitMs", unit = "ms", labels = {} }
  }

  charts = merge({
    states       = { title = "Misiones · entradas por estado / 1 h", query = "sum by (state) (increase(${local.metrics_ids.states}{${local.metrics_scope}}[1h]))" }
    cost         = { title = "Misiones · coste estimado USD / 24 h", query = local.cost_24h }
    failure_rate = { title = "Misiones · tasa de fallo / 1 h (%)", query = "100 * ${local.failure_rate}" }
    retry_rate   = { title = "Misiones · tasa de reintentos / 1 h (%)", query = "100 * ${local.retry_rate}" }
    queue        = { title = "Cloud Tasks · tareas pendientes", query = local.queue_depth }
    }, { for metric, title in {
      duration       = "Misiones · duración p95 (ms)"
      first_response = "Misiones · tiempo hasta primera respuesta p95 (ms)"
      attention_wait = "Atención · tiempo de espera p95 (ms)"
  } : metric => { title = title, query = "histogram_quantile(0.95, sum by (le) (rate(${local.metrics_ids[metric]}_bucket{${local.metrics_scope}}[1h])))" } })

  ops_alerts = {
    failure = { title = "Misiones · tasa de fallo superior al 10 %", query = "${local.failure_rate} > 0.10", duration = "300s", runbook = "mission-failure-rate.md", severity = "ERROR" }
    cost    = { title = "Misiones · límite diario de coste", query = "${local.cost_24h} > ${var.daily_cost_limit_usd}", duration = "0s", runbook = "daily-cost.md", severity = "WARNING" }
    queue   = { title = "Cloud Tasks · cola atascada", query = local.queue_stuck, duration = "60s", runbook = "cloud-tasks-backlog.md", severity = "WARNING" }
  }
}

resource "google_logging_metric" "mission" {
  for_each    = local.logging_metrics
  name        = "nexo_agente_mission_${each.key}"
  description = "Nexo Agente §13: ${each.key}"
  filter      = each.value.event_filter

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = each.value.field == null ? "INT64" : "DISTRIBUTION"
    unit        = each.value.unit
    dynamic "labels" {
      for_each = each.value.labels
      content {
        key        = labels.key
        value_type = "STRING"
      }
    }
  }

  label_extractors = { for key, field in each.value.labels : key => "EXTRACT(${field})" }
  value_extractor  = each.value.field == null ? null : "EXTRACT(jsonPayload.${each.value.field})"

  dynamic "bucket_options" {
    for_each = each.value.field == null ? [] : [each.key]
    content {
      exponential_buckets {
        num_finite_buckets = 30
        growth_factor      = 2
        scale              = bucket_options.value == "cost" ? 0.0001 : 10
      }
    }
  }

  depends_on = [google_project_service.api["logging.googleapis.com"]]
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
        [for chart in values(local.charts) : {
          title = chart.title
          xyChart = { dataSets = [{
            timeSeriesQuery = { prometheusQuery = chart.query }
            plotType        = "LINE"
          }] }
        }]
      )
    }
  })
  depends_on = [google_project_service.api["monitoring.googleapis.com"]]
}

resource "google_monitoring_alert_policy" "promql" {
  for_each              = local.ops_alerts
  display_name          = "Nexo Agente · ${each.value.title} · ${var.environment}"
  combiner              = "OR"
  severity              = each.value.severity
  notification_channels = [for channel in google_monitoring_notification_channel.on_call : channel.name]

  documentation {
    content   = "[Runbook](${local.repository_url}/blob/main/docs/runbooks/${each.value.runbook})"
    mime_type = "text/markdown"
  }

  conditions {
    display_name = each.value.title
    condition_prometheus_query_language {
      query               = each.value.query
      duration            = each.value.duration
      evaluation_interval = "60s"
    }
  }
}

resource "google_monitoring_alert_policy" "runner_heartbeat" {
  display_name          = "Nexo Agente · Runner sin latido · ${var.environment}"
  combiner              = "OR"
  severity              = "ERROR"
  notification_channels = [for channel in google_monitoring_notification_channel.on_call : channel.name]

  documentation {
    content   = "[Runbook](${local.repository_url}/blob/main/docs/runbooks/runner-heartbeat.md)"
    mime_type = "text/markdown"
  }

  conditions {
    display_name = "Latido de una misión activa vencido"
    condition_matched_log {
      filter = "(${local.run_logs} OR ${local.runner_logs}) AND ${local.mission_fields} AND jsonPayload.event=\"runner.heartbeat_stale\""
      label_extractors = {
        missionId = "EXTRACT(jsonPayload.missionId)"
      }
    }
  }

  alert_strategy {
    auto_close = "3600s"
    notification_rate_limit { period = "300s" }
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
