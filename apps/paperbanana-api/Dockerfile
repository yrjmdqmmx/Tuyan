# syntax=docker/dockerfile:1.19
ARG PAPERBANANA_CODE_SHA=unreleased
FROM node:24-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/paperbanana-api/package.json apps/paperbanana-api/package.json
COPY packages/benchmark-core/package.json packages/benchmark-core/package.json
RUN pnpm install --filter @paperbanana/paperbanana-api... --frozen-lockfile

RUN pnpm --filter @paperbanana/paperbanana-api deploy --prod --legacy /opt/paperbanana-api

COPY apps/paperbanana-api/tsconfig.json apps/paperbanana-api/tsconfig.json
COPY apps/paperbanana-api/src apps/paperbanana-api/src
COPY apps/paperbanana-api/runtime apps/paperbanana-api/runtime
COPY packages/benchmark-core packages/benchmark-core
COPY packages/api/src packages/api/src
COPY packages/types/src packages/types/src
COPY packages/figure-taxonomy/src packages/figure-taxonomy/src
RUN pnpm --filter @paperbanana/paperbanana-api build
# Overlay the real workspace package at the location selected by pnpm.
RUN package_path=$(realpath --relative-to=/opt/paperbanana-api /opt/paperbanana-api/node_modules/@paperbanana/benchmark-core) && \
    mkdir -p "/opt/app-files/$package_path" && \
    find packages/benchmark-core -mindepth 1 -maxdepth 1 ! -name node_modules \
    -exec cp -a -t "/opt/app-files/$package_path" {} +
ARG PAPERBANANA_CODE_SHA
RUN printf '%s' "$PAPERBANANA_CODE_SHA" | grep -Eq '^[0-9a-f]{40}$' && printf '{"codeSha":"%s"}\n' "$PAPERBANANA_CODE_SHA" > /opt/app-files/build-provenance.json && chmod 0444 /opt/app-files/build-provenance.json

FROM node:24-bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-impress libreoffice-writer fontconfig fonts-liberation2 fonts-noto-core && grep -Eiq 'SIL OPEN FONT LICENSE|SIL-1.1|OFL-1.1' /usr/share/doc/fonts-liberation2/copyright && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node --exclude=**/*.[tT][iI][fF] /opt/paperbanana-api/ ./
COPY --chown=node:node --exclude=**/*.[tT][iI][fF] apps/paperbanana-api/assets/ ./assets/
COPY --from=build --chown=node:node --exclude=**/*.[tT][iI][fF] /opt/app-files/ ./
COPY --from=build --chown=node:node --exclude=**/*.[tT][iI][fF] /workspace/apps/paperbanana-api/dist/ ./dist/
RUN node assets/figure-export-smoke.cjs
RUN node assets/svg-review/smoke.cjs
RUN node assets/material-reader/smoke.mjs
RUN node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
for (const [engine, content] of [['graphviz', 'digraph { a -> b }'], ['smiles', 'CCO'], ['mermaid','flowchart LR\n A --> B']]) {
  const options = {generationPath:'smart-v2',figureTypeId:'workflow'};
  const worker = new Worker('./assets/vector-dsl-worker.cjs', { workerData: { engine, content, options, tuyanDslWorker:true },
    execArgv: [], resourceLimits: { maxOldGenerationSizeMb:160, stackSizeMb:4 } });
  const [result] = await once(worker, 'message');
  assert.match(result.svg, /<svg\b/);
  if (engine==='mermaid') {
    assert.equal(result.layoutEvidence.measurement, 'injected');
    assert.equal(result.layoutEvidence.candidateCount, 8);
  }
}
NODE
RUN node -e 'const sharp=require("sharp");const input=Buffer.from("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQuFr1q/+BiOh/AAA=","base64");const magic=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);sharp(input).png().toBuffer().then((output)=>{if(!output.subarray(0,8).equals(magic))process.exit(1)}).catch(()=>process.exit(1))'
USER node
EXPOSE 3000
CMD ["node", "dist/server.cjs"]
