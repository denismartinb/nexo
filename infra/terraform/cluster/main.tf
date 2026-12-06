terraform {
  required_version = "~> 1.13"

  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "2.38.0"
    }
  }
}

resource "kubernetes_namespace_v1" "nexo" {
  metadata {
    name   = "nexo-agente"
    labels = { app = "nexo" }
  }
}

resource "kubernetes_service_account_v1" "claude" {
  metadata {
    name      = "nexo-claude-runner"
    namespace = kubernetes_namespace_v1.nexo.metadata[0].name
    labels    = { app = "nexo" }
    annotations = {
      "iam.gke.io/gcp-service-account" = "nexo-agente-claude-runner@${var.project}.iam.gserviceaccount.com"
    }
  }
}

variable "project" { type = string }
variable "region" { type = string }
