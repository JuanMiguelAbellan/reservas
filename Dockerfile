FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npx next build

ENV NODE_ENV=production
# Migrations and the (idempotent) demo data run on every start, then the server. PORT is provided by the platform.
CMD ["sh", "-c", "node --import tsx scripts/migrate.ts && node --import tsx scripts/seed.ts && exec npx next start -p ${PORT:-3000} -H 0.0.0.0"]
