mock_provider "kubernetes" {}

variables {
  project                       = "test-nexo"
  region                        = "europe-west1"
  api_service_account_unique_id = "123456789012345678901"
  nexo_runner_image             = "europe-west1-docker.pkg.dev/test-nexo/nexo-agente/nexo-runner@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  nexo_runner_broker_tls_secret = "broker-tls"
  nexo_runner_callbacks_url     = "https://nexo-agente-callbacks-123.europe-west1.run.app"
}

run "runner_policy_and_relay_disabled" {
  command = plan

  assert {
    condition = anytrue([
      for rule in kubernetes_network_policy_v1.runner_egress.spec[0].egress :
      anytrue([for destination in rule.to : try(destination.ip_block[0].cidr == "169.254.20.10/32", false)]) &&
      toset([for port in rule.ports : "${port.protocol}:${port.port}"]) == toset(["UDP:53", "TCP:53"])
    ])
    error_message = "NodeLocal DNS solo debe estar permitido por TCP/UDP en el puerto 53."
  }

  assert {
    condition = (
      anytrue([for rule in kubernetes_manifest.runner_job_policy[0].manifest.spec.validations :
        strcontains(rule.expression, "NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE' && e.value == '1'") &&
        strcontains(rule.expression, "NEXO_COLLECTION_PREFIX' && e.value.matches(") &&
        strcontains(rule.expression, "e.value != 'agente_'")
      ]) &&
      kubernetes_manifest.runner_job_policy_binding[0].manifest.spec.validationActions == ["Deny"]
    )
    error_message = "Scripted remoto requiere un flag explícito y un prefijo aislado bajo una política Deny."
  }

  assert {
    condition = (
      kubernetes_service_account_v1.runner_broker[0].metadata[0].annotations["iam.gke.io/gcp-service-account"] == "nexo-agente-api@test-nexo.iam.gserviceaccount.com" &&
      toset([for env in kubernetes_deployment_v1.runner_broker[0].spec[0].template[0].spec[0].container[0].env : env.name]) == toset(["GOOGLE_CLOUD_PROJECT", "NEXO_CALLBACKS_URL"]) &&
      length(kubernetes_deployment_v1.runner_broker[0].spec[0].template[0].spec[0].volume) == 1
    )
    error_message = "El broker conserva la KSA y no recibe configuración ni un volumen del relay por defecto."
  }
}

run "private_claude_relay" {
  command = plan

  variables {
    nexo_runner_claude_relay = {
      owner_uid = "accounts.google.com:123456789012345678901"
      url       = "https://claude.internal:8443"
      audience  = "test-audience"
      ca_secret = "claude-ca"
    }
  }

  assert {
    condition = alltrue([
      local.broker_relay_env.NEXO_CLAUDE_OWNER_UID == "accounts.google.com:123456789012345678901",
      local.broker_relay_env.NEXO_CLAUDE_RELAY_URL == "https://claude.internal:8443",
      local.broker_relay_env.NEXO_CLAUDE_RELAY_AUDIENCE == "test-audience",
      local.broker_relay_env.NODE_EXTRA_CA_CERTS == "/relay-ca/ca.crt",
      anytrue([for volume in kubernetes_deployment_v1.runner_broker[0].spec[0].template[0].spec[0].volume :
        volume.name == "relay-ca" && try(volume.secret[0].secret_name == "claude-ca" && volume.secret[0].items[0].key == "ca.crt", false)
      ]),
      anytrue([for mount in kubernetes_deployment_v1.runner_broker[0].spec[0].template[0].spec[0].container[0].volume_mount :
        mount.name == "relay-ca" && mount.mount_path == "/relay-ca" && mount.read_only
      ]),
    ])
    error_message = "El broker solo monta la CA configurada en modo lectura y pasa las variables requeridas por F1."
  }
}
