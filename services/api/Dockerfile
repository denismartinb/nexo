FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS web
WORKDIR /app
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build

FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /app
ENV NODE_ENV=production
COPY --chown=node:node services/api/package.json services/api/package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node services/api/*.ts ./
COPY --chown=node:node services/api/routes/ ./routes/
COPY --from=web /app/dist/ ./web/
USER node
EXPOSE 8080
CMD ["node", "server.ts"]
