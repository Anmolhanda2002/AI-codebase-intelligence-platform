# CodeMind API (Express + workers)
FROM node:20-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json* ./
COPY packages/shared-types/package.json packages/shared-types/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @codemind/api --workspace @codemind/shared-types --include-workspace-root=false
COPY packages/shared-types packages/shared-types
COPY apps/api apps/api
RUN npm run build -w @codemind/shared-types && npm run build -w @codemind/api && npm prune --omit=dev --workspace @codemind/api

FROM node:20-alpine
ENV NODE_ENV=production
WORKDIR /repo
RUN apk add --no-cache curl
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages/shared-types ./packages/shared-types
COPY --from=build /repo/apps/api/dist ./apps/api/dist
COPY --from=build /repo/apps/api/package.json ./apps/api/
RUN mkdir -p /data && chown -R node /data
USER node
WORKDIR /repo/apps/api
ENV WORKSPACE_DIR=/data/workspaces STORAGE_LOCAL_DIR=/data/storage
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD curl -fsS http://localhost:4000/health/live || exit 1
CMD ["node", "dist/index.js"]
