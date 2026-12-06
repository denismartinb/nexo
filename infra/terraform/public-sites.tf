variable "nexo_provision_firebase_hosting" {
  type    = bool
  default = true
}

variable "nexo_enable_public_release" {
  type    = bool
  default = false
}

locals {
  firebase_site_id = "nexo-sites-${local.project}"
  public_site_env = !var.nexo_enable_public_release || !var.nexo_provision_firebase_hosting ? {} : {
    NEXO_ENABLE_PUBLIC_RELEASE = "true"
    NEXO_FIREBASE_SITE         = local.firebase_site_id
  }
}

resource "google_project_service" "firebase" {
  for_each = var.nexo_provision_firebase_hosting ? toset(["firebase.googleapis.com", "firebasehosting.googleapis.com"]) : toset([])

  project            = local.project
  service            = each.key
  disable_on_destroy = false
}

resource "google_firebase_project" "nexo" {
  count    = var.nexo_provision_firebase_hosting ? 1 : 0
  provider = google-beta
  project  = local.project

  depends_on = [google_project_service.firebase]
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_firebase_hosting_site" "nexo" {
  count    = var.nexo_provision_firebase_hosting ? 1 : 0
  provider = google-beta
  project  = google_firebase_project.nexo[0].project
  site_id  = local.firebase_site_id

  lifecycle {
    prevent_destroy = true
  }
}

removed {
  from = google_project_iam_custom_role.firebase_publisher
  lifecycle {
    destroy = false
  }
}

removed {
  from = google_project_iam_member.firebase_publisher
  lifecycle {
    destroy = false
  }
}
