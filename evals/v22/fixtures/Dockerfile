# Entorno de pruebas de P01. Despliegue: gcloud run deploy nexo-eval-fixtures --source evals/v22/fixtures --allow-unauthenticated
FROM mirror.gcr.io/library/node:24-bookworm-slim
WORKDIR /app
COPY server.mjs hotels.mjs ./
USER node
ENV PORT=8080
CMD ["node", "server.mjs"]
