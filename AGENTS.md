# AGENTS.md

图研 Tuyan monorepo（Node `>= 24`、`pnpm@10.28.2`）。仓库为**公开仓库**，各模块常由多个独立会话并行开发。

## 新会话 30 秒冷启动（先核实时事实，再动手）

1. **核对代码基线**：检查 `git status -sb`、`git log -n 5 --oneline` 与 `origin/main` 差异；不要在落后主干的旧本地副本上直接开发。
2. **核对共享契约**：阅读 [SYNC.md](./SYNC.md) 顶部近期条目，确认跨端变更与未勾待办（不将所有历史未勾项自动当成本轮任务）。
3. **涉及线上状态时只读核查**：核对 `https://tuyansci.cn/version.json`、`/health`、`/ready`（注：公开 `version.json` 仅证明 Web revision，不等同于后端镜像或业务配置已全量验证）。

## 模块地图与现行入口

- **用户客户端（仅保留两端）**：
  - **Web**：`apps/web`（React + Vite）
  - **微信小程序**：`apps/miniprogram`（当前暂停独立发布，源码保持同步）
- **服务端与 Worker**：
  - `apps/auth-gateway`：登录、会话、权限与 API 转发
  - `apps/paperbanana-api`：核心业务（主入口 `runtime/handler.ts`，服务逻辑在 `src/`；`runtime/handler.ts` 体量已很大，**新增或重构逻辑优先拆入 `src/` 与 `packages/*`，避免继续堆大单文件**）
  - `apps/plot-worker`：隔离绘图执行器
  - `apps/benchmark-worker`：评测镜像（生产默认关闭执行器）
  - `apps/ecosystem-worker`：他山科研生态渲染 worker（Python + 嵌套 Node，有意独立于根 pnpm workspace）
- **共享包**：`packages/api`、`packages/types`、`packages/business`、`packages/design-tokens`、`packages/figure-taxonomy`、`packages/tuyan-knowledge`、`packages/ui-core`、`packages/benchmark-core`。
- **独立拆分仓库**：Agent 能力已拆至 `Tuyan-Skill` 与 `Tuyan-MCP`，主仓库继续保留生产部署所需源码与同步契约。
- **避坑提示**：`scripts/`、`.github/workflows/`、`docs/operations/` 含大量历史单次专项脚本与旧归档；**不要把旧日期文档当成现行入口**，以本文、[SYNC.md](./SYNC.md) 顶部和 [.github/workflows/ci.yml](./.github/workflows/ci.yml) 为准。

## 分支、PR 与多会话约定

- **`main` 是唯一开发基线**：从最新 `origin/main` 创建功能分支，完成后通过 PR 合并（保护规则：禁止强推与直接删除）。
- **`codex/hangzhou-production` 是杭州生产发布入口**：推送并过测后自动部署杭州；合入 `main` 只跑普通 CI，**不等于已上线**。发布需单独授权，获准后从已验收的 `main` 同步发布。
- **禁止向旧生产分支直接积累新功能**，也禁止用落后工作树覆盖新的 `main`。
- **保护多会话现场**：其他分支、未提交改动和历史工作树逐项核对后再迁入，禁止未经确认的批量 `reset`、`clean`、合并或删除。

## 跨端协调（[SYNC.md](./SYNC.md)）

- 改动**后端或共享契约**（API 字段、action、模型目录/能力卡、环境变量、任务记录结构、网关转发规则）时，**必须**在 [SYNC.md](./SYNC.md) 顶部新增条目并标明各端待办，本端完成后打勾，并运行同步校验脚本。
- 纯单端 UI / 样式 / 文案 / 本地 bugfix 无需写入 `SYNC.md`。

## 生产架构与退役边界

- **现行生产（杭州 + 新加坡出口）**：
  - 图研与 OpenAcad 业务、数据库、私有 OSS 与日常备份均在**杭州**；主入口 `tuyansci.cn` / `openacad.xyz` 直连杭州。
  - 国内渠道与已配置直连主机走杭州直连，受控海外模型经**新加坡**代理出口；**禁止因网络超时自动换线重发付费请求**。
  - 运维与发布细则见 [deploy/hangzhou/README.md](./deploy/hangzhou/README.md)（迁移/存储/自动发布验收记录见 `docs/operations/2026-10-18-hangzhou-*.md`）。
- **已退役 / 冻结架构（仅作追溯，禁止当作现行操作指引）**：
  - **Sealos / Sealaf** 已彻底退役，不得恢复其 SDK、环境变量、代理域名或工作流。
  - **香港旧主机（原 `paperbanana-hk`）** 仅保留冻结恢复副本与旧域名兼容转发，不得直接重启写入或沿用旧 HK / SG / Pages 发布工作流（历史核查见 [docs/operations/current-architecture.md](./docs/operations/current-architecture.md)）。
  - **微信小程序** 恢复发布前须先核实杭州 OSS 合法域名。
- **共享宿主边界**：宿主机还承载其他项目，禁止全局 Docker 清理、全局防火墙替换或未经核对调整整机资源。

## 本地验证清单（对齐 [.github/workflows/ci.yml](./.github/workflows/ci.yml)）

按改动范围运行对应检查，避免全量盲跑或漏跑契约检查：

- **仓库范围与文档边界**：
  ```bash
  node --test tests/repository-scope-contract.test.mjs tests/client-platform/*.test.mjs
  ```
- **模型目录 / 参考图 / 工作流 / Agent 知识生成物**：
  ```bash
  node scripts/sync-agent-knowledge.mjs --check
  node scripts/sync-model-catalog.mjs --check
  node scripts/sync-reference-upload.mjs --check
  node scripts/sync-workflow.mjs --check
  node --test scripts/pack-model-catalog.test.mjs
  ```
- **各子包单测与构建**：
  - Web：`pnpm --filter @paperbanana/web test && pnpm --filter @paperbanana/web build`
  - Gateway：`pnpm --filter @paperbanana/auth-gateway test`
  - Core：`pnpm --filter @paperbanana/paperbanana-api test && pnpm --filter @paperbanana/paperbanana-api check && pnpm --filter @paperbanana/paperbanana-api build`
  - 小程序：`pnpm --filter @paperbanana/miniprogram check && node --test apps/miniprogram/tests/*.test.cjs`

## 安全与高风险红线

- **公开仓库隐私**：严禁提交或打印 `.env`、密钥、Token、认证头、完整生产配置、本机私有路径、个人/后台账号名或未公开的商业/合规工单。
- **需单独明确授权的高风险操作**：任何生产部署、服务器/代理/宿主脚本变更、云资源或数据删除、真实支付/扣款、付费模型推理调用、发送真实短信。
- **汇报口径**：变更状态须分别说明 **已实现 / 已本地验证 / 已合并 `main` / 已部署生产**，不把本地测试或合入主干等同于已上线。
