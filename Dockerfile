# Builds every part of the app. Pick one with --target: api, fake-provider or web.
FROM node:24-slim AS build
WORKDIR /app
RUN npm install --global pnpm@10.28.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/fake-provider/package.json apps/fake-provider/
COPY apps/web/package.json apps/web/
COPY packages/client/package.json packages/client/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/validators/package.json packages/validators/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm rules:fetch && pnpm build

FROM node:24-slim AS server
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app .
RUN mkdir /secrets && chown node /secrets
ENV NODE_ENV=production SECRETS_DIR=/secrets
USER node

FROM server AS fake-provider
CMD ["node", "apps/fake-provider/dist/main.js"]

FROM nginx:1.29-alpine AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

FROM server AS api
CMD ["node", "apps/api/dist/main.js"]
