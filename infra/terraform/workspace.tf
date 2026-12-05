variable "nexo_workspace_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_workspace_image == null || can(regex("^europe-west1-docker[.]pkg[.]dev/mov-dev19/nexo/nexo-workspace@sha256:[a-f0-9]{64}$", var.nexo_workspace_image))
    error_message = "El workspace requiere el digest de su imagen privada de Nexo."
  }
}

variable "nexo_project_delivery" {
  type    = bool
  default = false
}

resource "google_project_iam_member" "workspace_connect" {
  count   = var.nexo_workspace_image == null ? 0 : 1
  project = local.project
  role    = "roles/container.clusterViewer"
  member  = google_service_account.nexo["api"].member
  condition {
    title      = "nexo_workspace_cluster_only"
    expression = "resource.type == 'container.googleapis.com/Cluster' && resource.name.endsWith('/locations/europe-west1/clusters/nexo-autopilot')"
  }
}

resource "google_storage_bucket_iam_member" "workspace_outputs" {
  count  = var.nexo_workspace_image == null ? 0 : 1
  bucket = google_storage_bucket.artifacts.name
  role   = "roles/storage.objectCreator"
  member = google_service_account.nexo["api"].member
  condition {
    title      = "nexo_workspace_artifacts_only"
    expression = "resource.name.startsWith('projects/_/buckets/${google_storage_bucket.artifacts.name}/objects/workspaces/')"
  }
}

locals {
  workspace_env = var.nexo_workspace_image == null ? {} : {
    NEXO_WORKSPACE_IMAGE    = var.nexo_workspace_image
    NEXO_WORKSPACE_ENDPOINT = google_container_cluster.autopilot.control_plane_endpoints_config[0].dns_endpoint_config[0].endpoint
    NEXO_WORKSPACE_BUCKET   = google_storage_bucket.artifacts.name
    NEXO_PROJECT_DELIVERY   = tostring(var.nexo_project_delivery)
  }
}
