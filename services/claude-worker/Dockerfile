FROM mirror.gcr.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /opt/nexo
RUN apt-get update && apt-get install -y --no-install-recommends bsdutils ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && ./node_modules/.bin/claude --version
COPY server.mjs session.mjs model-result.mjs callers.mjs messages.mjs runner-user-id.mjs smoke.mjs ./
USER 1000:1000
CMD ["node", "server.mjs"]
