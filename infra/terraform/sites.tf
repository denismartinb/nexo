module "sites" {
  source     = "./modules/sites"
  project    = var.project
  region     = var.region
  kms_key    = google_kms_crypto_key.data.id
  depends_on = [google_kms_crypto_key_iam_member.storage]
}

output "sites_bucket" { value = module.sites.bucket }
