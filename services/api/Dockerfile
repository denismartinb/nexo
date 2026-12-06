FROM node:24-bookworm-slim AS web
WORKDIR /app/apps/web
COPY packages/contracts/ /app/packages/contracts/
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app/services/api
ENV NODE_ENV=production
COPY --chown=node:node packages/contracts/ /app/packages/contracts/
COPY --chown=node:node services/api/package.json services/api/package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node services/api/*.ts ./
COPY --chown=node:node services/api/routes/ ./routes/
COPY --chown=node:node services/claude-worker/runner-user-id.mjs /app/services/claude-worker/runner-user-id.mjs
COPY --from=web /app/apps/web/dist/ ./web/
USER node
EXPOSE 8080
CMD ["node", "server.ts"]
