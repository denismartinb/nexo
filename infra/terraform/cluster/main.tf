terraform {
  required_version = "~> 1.13"

  backend "gcs" {
    bucket = "nexo-tfstate-mov-dev19"
    prefix = "phase0/cluster"
  }

  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "2.38.0"
    }
  }
}

variable "cluster_dns_endpoint" {
  type        = string
  description = "Endpoint DNS del clúster que devuelve el bootstrap."
}

provider "kubernetes" {
  host = "https://${var.cluster_dns_endpoint}"
}

resource "kubernetes_namespace_v1" "nexo" {
  metadata {
    name   = "nexo"
    labels = { app = "nexo" }
  }
}

resource "kubernetes_service_account_v1" "claude" {
  metadata {
    name      = "nexo-claude-runner"
    namespace = kubernetes_namespace_v1.nexo.metadata[0].name
    labels    = { app = "nexo" }
    annotations = {
      "iam.gke.io/gcp-service-account" = "nexo-claude-runner@mov-dev19.iam.gserviceaccount.com"
    }
  }
}
