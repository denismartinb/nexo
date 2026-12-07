variable "nexo_workspace_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_workspace_image == null || can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/(nexo|nexo-agente)/nexo-workspace@sha256:[a-f0-9]{64}$", var.nexo_workspace_image))
    error_message = "El workspace requiere el digest de su imagen privada de Nexo."
  }
}

variable "nexo_workspace_cluster" {
  type    = object({ name = string, endpoint = string })
  default = null
  validation {
    condition = var.nexo_workspace_image == null || try(
      can(regex("^[a-z][a-z0-9-]{0,39}$", var.nexo_workspace_cluster.name)) &&
    can(regex("^[a-z0-9-]+[.]${var.region}[.]gke[.]goog$", var.nexo_workspace_cluster.endpoint)), false)
    error_message = "Para workspace indica el clúster existente y su endpoint DNS."
  }
}

variable "nexo_workspace_namespace" {
  type    = string
  default = "nexo-agente-workspace"
  validation {
    condition     = can(regex("^nexo-agente-[a-z0-9]([a-z0-9-]{0,49}[a-z0-9])?$", var.nexo_workspace_namespace))
    error_message = "Workspace debe usar un namespace aislado nexo-agente-*."
  }
}

variable "nexo_project_delivery" {
  type    = bool
  default = false
}

resource "google_project_iam_member" "workspace_connect" {
  for_each = local.workspace_callers
  project  = local.project
  role     = "roles/container.clusterViewer"
  member   = each.value
  condition {
    title      = "nexo_workspace_cluster_only"
    expression = "resource.type == 'container.googleapis.com/Cluster' && resource.name.endsWith('/locations/${var.region}/clusters/${var.nexo_workspace_cluster.name}')"
  }
}

resource "google_storage_bucket_iam_member" "workspace_outputs" {
  for_each = {
    for pair in setproduct(keys(local.workspace_callers), ["objectUser"]) :
    join("-", pair) => { member = local.workspace_callers[pair[0]], role = pair[1] }
  }
  bucket = local.workspace_bucket
  role   = "roles/storage.${each.value.role}"
  member = each.value.member
  condition {
    title      = "nexo_workspace_artifacts_only"
    expression = "resource.name.startsWith('projects/_/buckets/${local.workspace_bucket}/objects/workspaces/') || resource.name.startsWith('projects/_/buckets/${local.workspace_bucket}/objects/sites/')"
  }
}

resource "google_storage_bucket_iam_member" "workspace_cleanup_list" {
  for_each = var.nexo_workspace_image == null ? {} : {
    api = google_service_account.nexo["api"].member
  }
  bucket = local.workspace_bucket
  role   = "roles/storage.objectViewer"
  member = each.value
  condition {
    title      = "nexo_workspace_cleanup_list"
    expression = "resource.name == 'projects/_/buckets/${local.workspace_bucket}'"
  }
}

locals {
  workspace_bucket = "nexo-artifacts-${var.project}"
  workspace_callers = var.nexo_workspace_image == null ? {} : {
    api       = google_service_account.nexo["api"].member
    callbacks = google_service_account.callbacks.member
  }
  workspace_env = var.nexo_workspace_image == null ? {} : {
    NEXO_WORKSPACE_IMAGE     = var.nexo_workspace_image
    NEXO_WORKSPACE_ENDPOINT  = var.nexo_workspace_cluster.endpoint
    NEXO_WORKSPACE_NAMESPACE = var.nexo_workspace_namespace
    NEXO_WORKSPACE_BUCKET    = local.workspace_bucket
    NEXO_PROJECT_DELIVERY    = tostring(var.nexo_project_delivery)
  }
}
