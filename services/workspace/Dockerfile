FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS dependencies
WORKDIR /opt/nexo
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci

FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
COPY --from=dependencies /opt/nexo/node_modules /opt/nexo/node_modules
COPY services/workspace/runner.mjs services/workspace/test-reporter.mjs /opt/nexo/
RUN mkdir /work && ln -s /workspace/inputs /work/inputs
WORKDIR /workspace
USER node
ENTRYPOINT ["node", "/opt/nexo/runner.mjs"]
