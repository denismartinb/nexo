variable "nexo_public_site" {
  type = object({
    bucket = string
    origin = string
  })
  default = null

  validation {
    condition = var.nexo_public_site == null ? true : (
      can(regex("^nexo-public-sites-[a-z0-9-]{1,42}$", var.nexo_public_site.bucket)) &&
      can(regex("^https://[a-z0-9.-]+[.][a-z0-9-]+$", var.nexo_public_site.origin))
    )
    error_message = "Usa un bucket dedicado nexo-public-sites-* y un origen HTTPS independiente."
  }
}

locals {
  public_site_env = var.nexo_public_site == null ? {} : {
    NEXO_ENABLE_PUBLIC_RELEASE = "true"
    NEXO_PUBLIC_BUCKET         = var.nexo_public_site.bucket
    NEXO_PUBLIC_ORIGIN         = var.nexo_public_site.origin
  }
}
