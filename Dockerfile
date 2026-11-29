# Imagem única da API e do worker. A API roda com o comando padrão, que aplica as migrações
# pendentes do banco antes de subir; o worker usa a mesma imagem com `node dist/worker`.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
# pg_dump, pg_restore e psql do Postgres 16 (o do servidor) para o backup diário do worker.
RUN apk add --no-cache postgresql16-client
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts ./
USER node
EXPOSE 3000
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/main"]
