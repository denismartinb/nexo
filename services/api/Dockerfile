FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY prototype/package.json prototype/package-lock.json ./
RUN npm ci
COPY prototype/ ./
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --chown=node:node services/api/package.json services/api/package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node services/api/*.ts ./
COPY --from=web /app/dist/ ./web/
USER node
EXPOSE 8080
CMD ["node", "server.ts"]
