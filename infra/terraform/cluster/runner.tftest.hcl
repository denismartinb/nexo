mock_provider "kubernetes" {}

variables {
  project                             = "test-nexo"
  region                              = "europe-west1"
  api_service_account_unique_id       = "123456789012345678901"
  callbacks_service_account_unique_id = "123456789012345678902"
  nexo_runner_image                   = "europe-west1-docker.pkg.dev/test-nexo/nexo-agente/nexo-runner@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  nexo_runner_broker_tls_secret       = "broker-tls"
  nexo_runner_callbacks_url           = "https://nexo-agente-callbacks-123.europe-west1.run.app"
}

run "runner_policy_and_relay_disabled" {
  command = plan

  assert {
    condition = (
      toset(one(kubernetes_role_v1.runner_cleanup[0].rule).verbs) == toset(["get", "delete"]) &&
      toset(one(kubernetes_role_v1.runner_cleanup[0].rule).api_groups) == toset(["batch"]) &&
      toset(one(kubernetes_role_v1.runner_cleanup[0].rule).resources) == toset(["jobs"]) &&
      toset(one(kubernetes_role_v1.runner_callbacks[0].rule).verbs) == toset(["create", "get", "delete"]) &&
      kubernetes_role_binding_v1.runner_cleanup[0].role_ref[0].name == "nexo-agente-runner-cleanup" &&
      kubernetes_role_binding_v1.runner_callbacks[0].role_ref[0].name == "nexo-agente-runner-api" &&
      toset([for subject in kubernetes_role_binding_v1.runner_cleanup[0].subject : subject.name]) == toset([
        "nexo-agente-api@test-nexo.iam.gserviceaccount.com", "123456789012345678901"
      ]) &&
      toset([for subject in kubernetes_role_binding_v1.runner_callbacks[0].subject : subject.name]) == toset([
        "nexo-agente-callbacks@test-nexo.iam.gserviceaccount.com", "123456789012345678902"
      ])
    )
    error_message = "Solo callbacks crea Jobs; API solo puede consultar y borrar en el Runner."
  }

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

run "reserva_caliente_apagada_por_defecto" {
  command = plan

  assert {
    condition     = length(kubernetes_deployment_v1.runner_warm) == 0 && length(kubernetes_manifest.runner_warm_schedule) == 0
    error_message = "Sin nexo_runner_warm no hay reserva caliente."
  }
}

run "reserva_caliente_en_horario" {
  command = plan

  variables {
    nexo_runner_warm = {}
  }

  assert {
    condition = (
      tonumber(kubernetes_deployment_v1.runner_warm[0].spec[0].replicas) == 0 &&
      kubernetes_deployment_v1.runner_warm[0].spec[0].template[0].spec[0].runtime_class_name == "gvisor" &&
      kubernetes_deployment_v1.runner_warm[0].spec[0].template[0].spec[0].container[0].image == var.nexo_runner_image &&
      kubernetes_deployment_v1.runner_warm[0].spec[0].template[0].spec[0].container[0].resources[0].requests["cpu"] == "2" &&
      kubernetes_deployment_v1.runner_warm[0].spec[0].template[0].spec[0].container[0].resources[0].requests["memory"] == "4Gi" &&
      kubernetes_priority_class_v1.runner_warm[0].value < 0 &&
      kubernetes_priority_class_v1.runner_warm[0].preemption_policy == "Never"
    )
    error_message = "La reserva ocupa el hueco exacto de un Runner, con gVisor, su imagen y prioridad negativa."
  }

  assert {
    condition = (
      kubernetes_manifest.runner_warm_schedule["subir"].manifest.spec.schedule == "0 8 * * *" &&
      kubernetes_manifest.runner_warm_schedule["bajar"].manifest.spec.schedule == "0 23 * * *" &&
      kubernetes_manifest.runner_warm_schedule["subir"].manifest.spec.timeZone == "Europe/Madrid" &&
      kubernetes_manifest.runner_warm_schedule["bajar"].manifest.spec.jobTemplate.spec.template.spec.containers[0].env[0].value == "0"
    )
    error_message = "La reserva sube a las 8:00 y baja a las 23:00, hora de Madrid."
  }

  assert {
    condition = (
      toset(one(kubernetes_role_v1.runner_warm[0].rule).resource_names) == toset(["nexo-agente-runner-reserva"]) &&
      toset(one(kubernetes_role_v1.runner_warm[0].rule).verbs) == toset(["get", "patch"]) &&
      toset(one(kubernetes_role_v1.runner_warm[0].rule).resources) == toset(["deployments/scale"])
    )
    error_message = "El horario solo puede escalar la reserva."
  }
}
