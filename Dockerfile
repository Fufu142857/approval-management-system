FROM node:24-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"

FROM deps AS production-deps
RUN pnpm install --frozen-lockfile --prod

FROM deps AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
# Compile only the migration and seed CLI. The runtime needs neither tsx nor the source tree.
RUN pnpm exec tsc scripts/database.ts --outDir bootstrap --target ES2022 \
    --module commonjs --moduleResolution node --esModuleInterop --skipLibCheck \
    && echo '{"type":"commonjs"}' > bootstrap/package.json

FROM node:24-bookworm-slim AS web
RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng fonts-dejavu-core ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 ATTACHMENT_STORAGE_DIR=/data/attachments
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/bootstrap ./bootstrap
COPY db/migrations ./db/migrations
COPY package.json ./
COPY scripts/container-start.sh ./scripts/
RUN mkdir -p /data/attachments .next/cache && chown -R node:node /data/attachments .next/cache
USER node
EXPOSE 3000
ENTRYPOINT ["sh", "scripts/container-start.sh"]
