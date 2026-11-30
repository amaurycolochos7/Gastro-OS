# Bot de WhatsApp de GastroOS (whatsapp-web.js + Chromium del sistema).
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    TZ=America/Mexico_City \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    WWEBJS_DATA_PATH=/app/data/wwebjs_auth \
    HOST=0.0.0.0 \
    PORT=3002

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation dumb-init ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# El parche de whatsapp-web.js corre en el postinstall: tiene que estar antes del npm ci.
COPY package.json package-lock.json patch-wwebjs.cjs ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src

# La sesión de WhatsApp vive en un volumen: sobrevive a las actualizaciones y no hay que volver a escanear el QR.
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

EXPOSE 3002
HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --retries=4 \
  CMD node -e "fetch('http://127.0.0.1:3002/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# dumb-init reenvía las señales: al apagar, el bot cierra Chrome y se despide de WhatsApp.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "src/index.js"]
