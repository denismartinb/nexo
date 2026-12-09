FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS web
WORKDIR /app/apps/web
COPY packages/contracts/ /app/packages/contracts/
COPY packages/sheet/ /app/packages/sheet/
RUN npm --prefix /app/packages/sheet ci --omit=dev
RUN npm --prefix /app/packages/contracts ci
RUN npm --prefix /app/packages/contracts run build
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build

FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
RUN apt-get update && apt-get install -y --no-install-recommends fonts-liberation ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app/services/api
ENV NODE_ENV=production
COPY --chown=node:node packages/contracts/ /app/packages/contracts/
COPY --chown=node:node packages/sheet/ /app/packages/sheet/
RUN npm --prefix /app/packages/sheet ci --omit=dev
RUN npm --prefix /app/packages/contracts ci --omit=dev --ignore-scripts
COPY --from=web --chown=node:node /app/packages/contracts/dist/ /app/packages/contracts/dist/
COPY --chown=node:node packages/pdf/ /app/packages/pdf/
RUN npm ci --omit=dev --prefix /app/packages/pdf
COPY --chown=node:node services/api/package.json services/api/package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node services/api/ ./
COPY --chown=node:node services/claude-worker/runner-user-id.mjs /app/services/claude-worker/runner-user-id.mjs
COPY --chown=node:node services/projects/ /app/services/projects/
COPY --chown=node:node services/runner/ /app/services/runner/
COPY --chown=node:node evals/roles.json /app/evals/roles.json
COPY --chown=node:node apps/web/src/deliverable-contract.ts /app/apps/web/src/deliverable-contract.ts
RUN ln -s /app/services/api/node_modules /app/services/projects/node_modules \
 && ln -s /app/services/api/node_modules /app/services/runner/node_modules
COPY --from=web /app/apps/web/dist/ ./web/
USER node
EXPOSE 8080
CMD ["node", "server.ts"]
