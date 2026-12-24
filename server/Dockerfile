FROM node:22-bookworm-slim

# The service order and invoice renderers require a working browser and its
# system libraries, not just a downloaded Chrome binary.
# Noto supplies the rupee sign and Indian scripts absent from Liberation.
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core fontconfig \
    && test -n "$(fc-list :charset=20b9 family)" \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production CHROME_BIN=/usr/bin/chromium
WORKDIR /app
COPY package.json package-lock.json ./
# Use the system Chromium above instead of downloading a second browser.
RUN npm pkg delete scripts.postinstall && npm ci --omit=dev
COPY . .

# Fail the image build if the installed browser cannot actually print a PDF.
RUN printf '<html><body>PDF smoke test</body></html>' > /tmp/pdf-smoke.html \
    && chromium --headless --no-sandbox --disable-dev-shm-usage \
       --disable-gpu --print-to-pdf=/tmp/pdf-smoke.pdf file:///tmp/pdf-smoke.html \
    && test -s /tmp/pdf-smoke.pdf \
    && rm -f /tmp/pdf-smoke.html /tmp/pdf-smoke.pdf

CMD ["node", "src/index.js"]
