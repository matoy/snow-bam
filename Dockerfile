# syntax=docker/dockerfile:1.7

FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
RUN npm ci

FROM deps AS build
ARG APP_VERSION=""
ARG APP_GIT_SHA="local"
ARG APP_BUILD_DATE=""
COPY . .
RUN npm run build
RUN node -e 'const fs=require("fs");const d=process.env.APP_BUILD_DATE?new Date(process.env.APP_BUILD_DATE):new Date();const p=n=>String(n).padStart(2,"0");const calver=`${d.getUTCFullYear()}.${p(d.getUTCMonth()+1)}.${p(d.getUTCDate())}.${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;const info={version:(process.env.APP_VERSION||"").trim()||calver,gitSha:(process.env.APP_GIT_SHA||"").trim()||"local",buildDate:d.toISOString()};fs.writeFileSync("/app/build-info.json",JSON.stringify(info,null,2)+"\n");'

FROM node:26-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
RUN npm ci --omit=dev && npm cache clean --force \
  && mkdir -p /app/apps/api/node_modules /app/packages/shared/node_modules

FROM node:26-alpine AS runtime
ARG APP_VERSION=""
ARG APP_GIT_SHA="local"
ARG APP_BUILD_DATE=""
LABEL org.opencontainers.image.title="Snow-BAM" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${APP_GIT_SHA}" \
      org.opencontainers.image.created="${APP_BUILD_DATE}"
ENV NODE_ENV=production
ENV PORT=8080
ENV APP_VERSION="${APP_VERSION}"
ENV APP_GIT_SHA="${APP_GIT_SHA}"
ENV APP_BUILD_DATE="${APP_BUILD_DATE}"
WORKDIR /app

# Patch Alpine base packages and strip unused package managers from the runtime image
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn* \
            /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Copy production dependencies and built artifacts only
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=prod-deps --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/build-info.json ./build-info.json
COPY --from=build --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["node", "apps/api/dist/server.js"]
