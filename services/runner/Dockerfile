# syntax=docker/dockerfile:1
ARG RUNNER_BASE=mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS dependencies
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /opt/nexo/services/runner
COPY services/runner/package.json services/runner/package-lock.json ./
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci --omit=dev --registry="$NPM_REGISTRY" --replace-registry-host=always

FROM ${RUNNER_BASE}
USER root
WORKDIR /opt/nexo
COPY --from=dependencies /opt/nexo/services/runner/node_modules services/runner/node_modules
COPY services/runner/ services/runner/
COPY services/claude-worker/runner-user-id.mjs services/claude-worker/runner-user-id.mjs
COPY services/projects/runner.ts services/projects/runner.ts
COPY services/projects/screenshot.mjs services/projects/screenshot.d.mts services/projects/app-manifest.mjs services/projects/app-manifest.d.mts services/projects/
COPY packages/contracts/src/mission-events.ts packages/contracts/src/mission-events.ts
COPY packages/contracts/src/mission-display.ts packages/contracts/src/outputs.ts packages/contracts/src/ficha.ts packages/contracts/src/
COPY packages/contracts/src/routine-displays.ts packages/contracts/src/router.ts packages/contracts/src/dates.ts packages/contracts/src/metrics.ts packages/contracts/src/
RUN ln -s /opt/nexo/services/runner/node_modules packages/contracts/node_modules
COPY apps/web/src/deliverable-contract.ts apps/web/src/deliverable-contract.ts
COPY services/api/monitor.ts services/api/monitor.ts
COPY services/api/outbound-policy.ts services/api/outbound-policy.ts
COPY services/api/artifacts/editing-schema.ts services/api/artifacts/editing-schema.ts
RUN ln -s /opt/nexo/services/runner/node_modules services/api/node_modules
RUN mkdir -p /work && chown node:node /work
WORKDIR /work
USER node
RUN node /opt/nexo/services/runner/check-project-bootstrap.ts
ENTRYPOINT ["node", "/opt/nexo/services/runner/main.ts"]
