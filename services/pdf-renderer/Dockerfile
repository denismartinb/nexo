FROM mcr.microsoft.com/playwright:v1.58.2-noble
WORKDIR /app/services/pdf-renderer
COPY services/pdf-renderer/package*.json ./
RUN npm ci --omit=dev
COPY packages/pdf/ /app/packages/pdf/
RUN npm ci --omit=dev --prefix /app/packages/pdf
COPY packages/contracts/ /app/packages/contracts/
COPY services/pdf-renderer/ ./
COPY apps/web/src/fonts/ /app/apps/web/src/fonts/
ENV NODE_ENV=production
USER pwuser
EXPOSE 8080
CMD ["node","server.ts"]
