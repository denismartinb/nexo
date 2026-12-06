variable "nexo_provision_firebase_hosting" {
  type    = bool
  default = true
}

variable "nexo_public_project" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_public_project == null || can(regex("^[a-f0-9]{64}$", var.nexo_public_project))
    error_message = "Usa el identificador de un proyecto privado de Nexo."
  }
}

variable "nexo_enable_public_release" {
  type    = bool
  default = false
}

locals {
  firebase_site_id = "nexo-sites-${local.project}"
  public_site_env = !var.nexo_enable_public_release || !var.nexo_provision_firebase_hosting ? {} : {
    NEXO_ENABLE_PUBLIC_RELEASE = "true"
    NEXO_FIREBASE_SITE         = google_firebase_hosting_site.nexo[0].site_id
    NEXO_PUBLIC_PROJECT        = var.nexo_public_project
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

resource "google_project_iam_custom_role" "firebase_publisher" {
  count       = var.nexo_provision_firebase_hosting ? 1 : 0
  project     = local.project
  role_id     = "nexoFirebasePublisher"
  title       = "Publicador de Firebase Hosting de Nexo"
  permissions = ["firebasehosting.sites.get", "firebasehosting.sites.update"]
}

resource "google_project_iam_member" "firebase_publisher" {
  count   = var.nexo_provision_firebase_hosting ? 1 : 0
  project = local.project
  role    = google_project_iam_custom_role.firebase_publisher[0].name
  member  = google_service_account.nexo["api"].member
}
