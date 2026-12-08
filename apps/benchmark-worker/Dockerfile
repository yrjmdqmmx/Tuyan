# syntax=docker/dockerfile:1.19
ARG PAPERBANANA_CODE_SHA=unreleased
FROM node:24-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/benchmark-worker/package.json apps/benchmark-worker/package.json
COPY apps/paperbanana-api/package.json apps/paperbanana-api/package.json
COPY packages/benchmark-core/package.json packages/benchmark-core/package.json
RUN pnpm install --filter @paperbanana/benchmark-worker... --filter @paperbanana/paperbanana-api... --frozen-lockfile

RUN pnpm --filter @paperbanana/benchmark-worker deploy --prod --legacy /opt/benchmark-worker

COPY apps/benchmark-worker apps/benchmark-worker
COPY apps/paperbanana-api/tsconfig.json apps/paperbanana-api/tsconfig.json
COPY apps/paperbanana-api/src apps/paperbanana-api/src
COPY apps/paperbanana-api/runtime apps/paperbanana-api/runtime
COPY packages/benchmark-core packages/benchmark-core
COPY packages/api/src packages/api/src
COPY packages/types/src packages/types/src
COPY packages/figure-taxonomy/src packages/figure-taxonomy/src
RUN pnpm --filter @paperbanana/paperbanana-api build
RUN pnpm --filter @paperbanana/benchmark-worker build
# Overlay the real workspace package at the location selected by pnpm.
RUN package_path=$(realpath --relative-to=/opt/benchmark-worker /opt/benchmark-worker/node_modules/@paperbanana/benchmark-core) && \
    mkdir -p "/opt/app-files/$package_path" && \
    find packages/benchmark-core -mindepth 1 -maxdepth 1 ! -name node_modules \
    -exec cp -a -t "/opt/app-files/$package_path" {} +
RUN cp apps/paperbanana-api/dist/image-runtime.mjs apps/benchmark-worker/dist/image-runtime.mjs
ARG PAPERBANANA_CODE_SHA
RUN printf '%s' "$PAPERBANANA_CODE_SHA" | grep -Eq '^[0-9a-f]{40}$' && printf '{"codeSha":"%s"}\n' "$PAPERBANANA_CODE_SHA" > /opt/app-files/build-provenance.json && chmod 0444 /opt/app-files/build-provenance.json

FROM node:24-bookworm-slim AS runtime

ARG PAPERBANANA_BENCH_CJK_FONT_VERSION=1:20220127+repack1-1
ARG PAPERBANANA_BENCH_DEBIAN_MIRROR=https://deb.debian.org/debian
ARG PAPERBANANA_BENCH_DEBIAN_SECURITY_MIRROR=https://deb.debian.org/debian-security
ENV NODE_ENV=production
WORKDIR /app
COPY apps/benchmark-worker/scripts/install-runtime-fonts.sh /tmp/install-runtime-fonts.sh
RUN sh /tmp/install-runtime-fonts.sh && rm /tmp/install-runtime-fonts.sh
COPY --from=build --chown=node:node /opt/benchmark-worker/ ./
COPY --from=build --chown=node:node /opt/app-files/ ./
COPY --from=build --chown=node:node /workspace/apps/benchmark-worker/dist/ ./dist/
RUN fc-match 'Noto Sans CJK SC' | grep -q 'NotoSansCJK' && node dist/calibration-snapshot.mjs
USER node
CMD ["node", "dist/worker.mjs"]
