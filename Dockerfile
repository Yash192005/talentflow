FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci
COPY apps ./apps
COPY packages ./packages
ARG VITE_GITHUB_URL
ARG VITE_PORTFOLIO
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
RUN mkdir -p /var/lib/talentflow/resumes && chown -R node:node /var/lib/talentflow
USER node

FROM runtime AS api
HEALTHCHECK --interval=20s --timeout=4s --start-period=25s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/api/dist/server.js"]

FROM runtime AS worker
HEALTHCHECK --interval=30s --timeout=3s --start-period=45s CMD ["node", "-e", "const fs=require('node:fs');try{process.exit(Date.now()-fs.statSync('/tmp/talentflow-retention-ready').mtimeMs<120000?0:1)}catch{process.exit(1)}"]
CMD ["node", "apps/api/dist/retention-worker.js"]

FROM caddy:2-alpine AS frontend
COPY --from=build /app/apps/web/dist /srv
COPY deployment/Caddyfile /etc/caddy/Caddyfile
