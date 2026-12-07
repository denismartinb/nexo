FROM mcr.microsoft.com/playwright:v1.57.0-noble@sha256:3bed4b1a12f2338642f3d8cba28e291deef3c66bd4a964bbeb3e57bbff511dbd
WORKDIR /opt/nexo
COPY --chown=pwuser:pwuser package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=pwuser:pwuser browser.mjs network.mjs server.mjs smoke.mjs ./
COPY --chown=pwuser:pwuser authorization.mjs full-artifacts.mjs full-jobs.mjs full-server.mjs full-session.mjs ./
COPY --chown=pwuser:pwuser project-preview.mjs project-preview-cli.mjs project-preview-server.mjs ./
USER pwuser
CMD ["node", "server.mjs"]
