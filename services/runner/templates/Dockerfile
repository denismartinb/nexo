# syntax=docker/dockerfile:1
FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS project-tools

ARG NPM_REGISTRY=https://registry.npmjs.org/
ENV npm_config_registry=${NPM_REGISTRY} npm_config_ignore_scripts=true npm_config_replace_registry_host=always

RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation pandoc python3 python3-openpyxl \
  && rm -rf /var/lib/apt/lists/*

COPY verification/ /opt/nexo/project-verification/
WORKDIR /opt/nexo/project-verification
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci --no-audit --no-fund

COPY web/ /opt/nexo/templates/web/
WORKDIR /opt/nexo/templates/web
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci --no-audit --no-fund

COPY static/ /opt/nexo/templates/static/
WORKDIR /work
USER node
