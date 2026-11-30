FROM node:24-slim

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
COPY apps/proxy/package.json apps/proxy/

RUN pnpm install --frozen-lockfile

COPY packages packages
COPY apps apps
COPY public public
COPY scripts scripts

RUN pnpm --filter @splitvoice/shared build && pnpm --filter @splitvoice/web build

EXPOSE 3000

CMD ["node", "scripts/docker-start.mjs"]
