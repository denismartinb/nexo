#!/usr/bin/env bash
set -euo pipefail

project=mov-dev19
region=europe-west1
bucket=nexo-agente-browser-mov-dev19
ring=nexo-agente-browser
web=nexo-agente-api@$project.iam.gserviceaccount.com
callbacks=nexo-agente-callbacks@$project.iam.gserviceaccount.com
callback_url=https://nexo-agente-callbacks-jq5zm7qymq-ew.a.run.app
gcp() { gcloud --quiet --project="$project" "$@"; }

if [[ "${1:-}" == --grant-connector-erase ]]; then
  secret_id=${2:-}
  if [[ $# != 2 || ! "$secret_id" =~ ^nexo-agente-conn-[0-9a-f]{16}-(gmail|google-calendar|google-drive|slack)$ ]]; then
    printf '%s\n' 'Indica exactamente un ID de contenedor OAuth F2.' >&2
    exit 2
  fi
  gcp secrets add-iam-policy-binding "$secret_id" \
    --member="serviceAccount:$web" --role="projects/$project/roles/nexoAgenteConnectorSecretDeleter"
  exit 0
fi
if [[ "${1:-}" != --apply-nexo-agente-f2 ]]; then
  printf '%s\n' 'No se hicieron cambios. Lee docs/F2-despliegue.md antes de aprovisionar F2 o asignar IAM.'
  exit 0
fi

# Prerrequisitos: identidades F5/operador e instalación npm de la API, sin cambios en servicios.
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
gcp iam service-accounts describe "$web" --format='value(email)' >/dev/null
gcp iam service-accounts describe "$callbacks" --format='value(email)' >/dev/null
for id in nexo-agente-browser-hmac nexo-agente-approvals-hmac nexo-agente-oauth-state nexo-agente-google-oauth-client-id nexo-agente-google-oauth-client-secret; do
  gcp secrets describe "$id" --format='value(name)' >/dev/null
done
node -e 'require(require.resolve("web-push",{paths:[process.argv[1]]}))' "$root/services/api"

gcp kms keyrings create "$ring" --location="$region"
gcp storage buckets create "gs://$bucket" --location="$region" --uniform-bucket-level-access --public-access-prevention
gcp storage buckets update "gs://$bucket" --lifecycle-file=<(printf '%s' '{"rule":[{"action":{"type":"Delete"},"condition":{"age":1,"matchesSuffix":[".jpg"]}}]}')

put_new_secret() {
  local id=$1
  gcp secrets create "$id" --replication-policy=automatic --data-file=- >/dev/null
}
grant() {
  gcp secrets add-iam-policy-binding "$1" --member="serviceAccount:$2" --role=roles/secretmanager.secretAccessor >/dev/null
}
for id in nexo-agente-browser-hmac nexo-agente-approvals-hmac nexo-agente-routine-webhook; do
  # Los contenedores de secretos HMAC pueden pertenecer a Terraform F5.
  if gcp secrets describe "$id" --format='value(name)' >/dev/null; then
    versions=$(gcp secrets versions list "$id" --limit=1 --format='value(name)')
    if [[ -z "$versions" ]]; then
      openssl rand -hex 32 | tr -d '\n' | gcp secrets versions add "$id" --data-file=- >/dev/null
    fi
  else
    if [[ "$id" != nexo-agente-routine-webhook ]]; then
      printf 'Falta el secreto F5 %s; aprovisiónalo primero con su propietario.\n' "$id" >&2
      exit 1
    fi
    openssl rand -hex 32 | tr -d '\n' | put_new_secret "$id"
  fi
done

# Genera ambas partes en el mismo proceso y no muestra ni guarda el material en disco.
node - "$root/services/api" <<'NODE' | {
const {generateVAPIDKeys} = require(require.resolve('web-push', {paths: [process.argv[2]]}))
const pair = generateVAPIDKeys()
process.stdout.write(pair.publicKey + '\n' + pair.privateKey + '\n')
NODE
  read -r public_key
  read -r private_key
  printf '%s' "$public_key" | put_new_secret nexo-agente-vapid-public
  printf '%s' "$private_key" | put_new_secret nexo-agente-vapid-private
}
for id in nexo-agente-vapid-public nexo-agente-vapid-private nexo-agente-routine-webhook; do
  grant "$id" "$web"
  grant "$id" "$callbacks"
done
# El titular ya aportó el cliente de Google; solo se concede acceso a versiones existentes.
for id in nexo-agente-oauth-state nexo-agente-google-oauth-client-id nexo-agente-google-oauth-client-secret; do
  grant "$id" "$web"
done
grant nexo-agente-google-oauth-client-id "$callbacks"
grant nexo-agente-google-oauth-client-secret "$callbacks"

# No sustituye ni pausa los jobs legados. El titular puede activarlo
# después de verificar que se desplegó la ruta y que su OIDC es aceptado.
gcp scheduler jobs create http nexo-agente-routines-sweep --location="$region" \
  --schedule='*/15 * * * *' --time-zone=Etc/UTC --http-method=POST \
  --uri="$callback_url/internal/routines/sweep" \
  --oidc-service-account-email="nexo-scheduler@$project.iam.gserviceaccount.com" \
  --oidc-token-audience="$callback_url"
