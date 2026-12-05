FROM mcr.microsoft.com/playwright:v1.57.0-noble
WORKDIR /opt/nexo
COPY --chown=pwuser:pwuser package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=pwuser:pwuser browser.mjs network.mjs server.mjs smoke.mjs ./
USER pwuser
CMD ["node", "server.mjs"]
