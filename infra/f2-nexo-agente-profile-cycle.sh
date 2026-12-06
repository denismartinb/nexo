#!/usr/bin/env bash
# Permisos mínimos del ciclo borrar → nuevo perfil IAP. No despliega nada.
set -euo pipefail
if [[ "${1:-}" != '--apply-owner-profile-cycle' ]]; then
  echo 'Requiere una cuenta Owner en mov-dev19.'
  echo 'Uso: bash infra/f2-nexo-agente-profile-cycle.sh --apply-owner-profile-cycle'
  exit 2
fi
project=mov-dev19
region=europe-west1
ring=nexo-agente-browser
session_sa="nexo-agente-browser-session@${project}.iam.gserviceaccount.com"
web_sa="nexo-agente-api@${project}.iam.gserviceaccount.com"
creator_role=nexoAgenteBrowserKeyCreate
eraser_role=nexoAgenteBrowserProfileErase

# Conserva create; permite renovar únicamente con los permisos documentados.
gcloud iam roles update "$creator_role" --project="$project" --stage=GA \
  --permissions=cloudkms.cryptoKeys.create,cloudkms.cryptoKeys.get,cloudkms.cryptoKeyVersions.create,cloudkms.cryptoKeys.update

# Un rol de borrado; en cada recurso solo son efectivos los permisos de su API.
# No permite leer perfiles, escribirlos, descifrar, restaurar ni crear claves.
permissions=cloudkms.cryptoKeyVersions.list,cloudkms.cryptoKeyVersions.destroy,storage.objects.list,storage.objects.delete
if gcloud iam roles describe "$eraser_role" --project="$project" >/dev/null 2>&1; then
  gcloud iam roles update "$eraser_role" --project="$project" --permissions="$permissions" --stage=GA
else
  gcloud iam roles create "$eraser_role" --project="$project" \
    --title='Nexo agente: borrar perfiles de navegador' --permissions="$permissions" --stage=GA
fi
gcloud kms keyrings add-iam-policy-binding "$ring" --project="$project" --location="$region" \
  --member="serviceAccount:$web_sa" --role="projects/$project/roles/$eraser_role" --condition=None
gcloud storage buckets add-iam-policy-binding "gs://nexo-agente-browser-${project}" \
  --member="serviceAccount:$web_sa" --role="projects/$project/roles/$eraser_role" --condition=None
echo 'Permisos de perfil aplicados. No se han creado Jobs, sesiones ni claves de usuario.'
