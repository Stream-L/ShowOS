FROM node:22-alpine AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/protocol ./packages/protocol
COPY apps/relay ./apps/relay
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @showos/protocol build && pnpm --filter @showos/relay build

FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=17850
WORKDIR /app
COPY --from=build /src/apps/relay/dist ./apps/relay/dist
COPY --from=build /src/apps/relay/package.json ./apps/relay/package.json
COPY --from=build /src/packages/protocol/dist ./node_modules/@showos/protocol/dist
COPY --from=build /src/packages/protocol/package.json ./node_modules/@showos/protocol/package.json
USER node
EXPOSE 17850
WORKDIR /app/apps/relay
CMD ["node", "dist/index.js"]
