FROM node:24-bookworm-slim
WORKDIR /opt/nexo
RUN apt-get update && apt-get install -y --no-install-recommends bsdutils ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && ./node_modules/.bin/claude --version
COPY server.mjs session.mjs model-result.mjs callers.mjs messages.mjs runner-user-id.mjs smoke.mjs ./
USER 1000:1000
CMD ["node", "server.mjs"]
