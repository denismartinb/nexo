variable "project" { type = string }
variable "region" { type = string }
variable "domain" { type = string }
variable "owner_emails" {
  type = set(string)
  validation {
    condition     = length(var.owner_emails) > 0 && alltrue([for email in var.owner_emails : can(regex("^[^,@ ]+@[^,@ ]+[.][^,@ ]+$", email))])
    error_message = "Configura al menos un correo válido para IAP."
  }
}

output "domain" { value = var.domain }
