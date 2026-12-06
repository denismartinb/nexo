resource "google_storage_bucket" "agente_outputs" {
  name                        = "nexo-agente-artifacts-${local.project}"
  location                    = local.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  encryption {
    default_kms_key_name = google_kms_crypto_key.data.id
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_kms_crypto_key_iam_member.storage]
}

resource "google_storage_bucket_iam_member" "agente_outputs" {
  bucket = google_storage_bucket.agente_outputs.name
  role   = "roles/storage.objectUser"
  member = google_service_account.nexo["api"].member
}
