FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY . .
RUN npm ci --no-fund --no-audit && npm prune --omit=dev --ignore-scripts && npm run postinstall
FROM node:24.24.0-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/game-runtime ./game-runtime
COPY --from=build /app/package.json /app/LICENSE ./
USER node
ENTRYPOINT ["node","dist/main.js"]
CMD ["--help"]
