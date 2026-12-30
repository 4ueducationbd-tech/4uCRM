# Multi-stage Dockerfile for 4U Education (React + Vite frontend + Express server.ts)
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json bun.lock* package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .

# Pass public Vite build-time env vars (never bake private secrets into images)
ARG VITE_FIREBASE_APPCHECK_SITE_KEY=""
ARG VITE_RECAPTCHA_SITE_KEY=""
ARG VITE_EMGS_PORTAL_URL=""
ENV VITE_FIREBASE_APPCHECK_SITE_KEY=$VITE_FIREBASE_APPCHECK_SITE_KEY
ENV VITE_RECAPTCHA_SITE_KEY=$VITE_RECAPTCHA_SITE_KEY
ENV VITE_EMGS_PORTAL_URL=$VITE_EMGS_PORTAL_URL

RUN npm run build

# Production runtime image
FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/src/types ./src/types
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

EXPOSE 8080

# Node 22 runs TypeScript strip-types natively; use tsx if needed by your package.json
CMD ["node", "--experimental-strip-types", "server.ts"]
