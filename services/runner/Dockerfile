# syntax=docker/dockerfile:1
ARG RUNNER_BASE=mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS dependencies
WORKDIR /opt/nexo/services/runner
COPY services/runner/package.json services/runner/package-lock.json ./
RUN npm ci --omit=dev

FROM ${RUNNER_BASE}
USER root
WORKDIR /opt/nexo
COPY --from=dependencies /opt/nexo/services/runner/node_modules services/runner/node_modules
COPY services/runner/ services/runner/
COPY services/api/monitor.ts services/api/monitor.ts
COPY services/claude-worker/runner-user-id.mjs services/claude-worker/runner-user-id.mjs
RUN mkdir -p /work && chown node:node /work
WORKDIR /work
USER node
ENTRYPOINT ["node", "/opt/nexo/services/runner/main.ts"]
