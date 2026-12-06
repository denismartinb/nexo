#!/usr/bin/env bash
set -euo pipefail

if [[ "${1:-}" != --apply-owner-wif && "${1:-}" != --rotate-owner-jwks ]]; then
  printf '%s\n' 'No se hicieron cambios. Lee docs/F2-despliegue.md antes de aprovisionar o rotar WIF.'
  exit 0
fi

project=mov-dev19
pool=nexo-agente-browser
provider=nexo-autopilot
issuer=https://container.googleapis.com/v1/projects/mov-dev19/locations/europe-west1/clusters/nexo-autopilot
dns=https://gke-7351d5ae4ba94fa98411dade8b55f977dba5-70678129241.europe-west1.gke.goog
cluster_jwks=https://10.20.0.2:443/openid/v1/jwks
subject=system:serviceaccount:nexo-agente-browser:nexo-agente-browser-session
audience=nexo-agente-browser-sts
gcp() { gcloud --quiet --project="$project" "$@"; }

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
get_cluster() {
  gcp auth print-access-token | { read -r token; printf 'header = "Authorization: Bearer %s"\n' "$token"; } |
    curl --fail --silent --show-error --max-time 30 --config - "$dns$1"
}
get_cluster '/.well-known/openid-configuration' |
  jq -e --arg issuer "$issuer" --arg jwks "$cluster_jwks" '.issuer == $issuer and .jwks_uri == $jwks' >/dev/null
get_cluster '/openid/v1/jwks' > "$tmp/jwks.json"
jq -e '.keys | type == "array" and length > 0' "$tmp/jwks.json" >/dev/null

if [[ "$1" == --rotate-owner-jwks ]]; then
  gcp iam workload-identity-pools providers update-oidc "$provider" --location=global \
    --workload-identity-pool="$pool" --jwk-json-path="$tmp/jwks.json"
else
  gcp iam workload-identity-pools create "$pool" --location=global
  gcp iam workload-identity-pools providers create-oidc "$provider" --location=global \
    --workload-identity-pool="$pool" --issuer-uri="$issuer" --allowed-audiences="$audience" \
    --attribute-mapping=google.subject=assertion.sub --attribute-condition="assertion.sub=='$subject'" \
    --jwk-json-path="$tmp/jwks.json"
fi
