# 当前架构与运行基线（杭州主生产 + 新加坡受控出口）

> **现行架构（2026-10-18 完成迁移与存储切换，持续维护至今）**：图研（`tuyansci.cn`）与 OpenAcad（`openacad.xyz`）的业务容器、MongoDB 副本集、私有 OSS 与每日备份均运行在**杭州**；海外受控模型请求经 WireGuard 隧道走**新加坡** Squid 代理出口，国内渠道与已配置直连主机走杭州直连。
>
> 2026-09-27 旧香港单机架构核查已完整归档至 [docs/archive/hk-single-host/2026-09-27-architecture-audit.md](../archive/hk-single-host/2026-09-27-architecture-audit.md)；香港旧主机与旧 GitHub Actions 已退役/冻结，禁止作为日常发布或写入目标。

## 现行拓扑

```mermaid
flowchart LR
  C[Web / 微信小程序 / Agent MCP] --> N[杭州 Nginx TLS tuyansci.cn]
  N --> G[Node 24 Auth Gateway 127.0.0.1:13006]
  G --> A[Node 24 Core paperbanana-api]
  G --> M[杭州 MongoDB 副本集]
  A --> M
  A --> O[杭州私有 OSS 内网端点]
  A --> P[隔离 Plot Worker / gVisor]
  A --> W[WireGuard → 新加坡受控出口 Squid]
  W --> V[获准的海外模型服务域名]
  A --> D[杭州直连的国内与获准直连服务]
  C --> U[杭州 OSS 公网签名上传 / 下载]
```

## 服务组件与边界

- **Web 静态入口**：杭州 Nginx 托管 `/opt/tuyan-entry/current`（由 `deploy/hangzhou/nginx/tuyansci.cn.conf` 维护，静态资源启用压缩并全 `location` 强制输出安全响应头，登录/任务 JSON 不压缩）。
- **Auth Gateway（`apps/auth-gateway`）**：负责 Better Auth 会话、用户/游客所有权、站长身份、Plus 积分账本、匿名科研 MCP（`/mcp`）与 API 转发。
- **Core API（`apps/paperbanana-api`）**：负责多阶段图研工作流、渠道与模型路由、加密恢复检查点与私有 OSS 读写；`PAPERBANANA_SINGLE_REPLICA=true`，发布前排空活动任务。
- **隔离 Worker**：
  - `apps/plot-worker`：只读根文件系统、非 root UID 10001、无外网出站、`spawn` 干净环境 + 纯字节管道通信 + `RLIMIT_*` 与墙钟超时强杀。
  - `apps/benchmark-worker`：生产默认 `PAPERBANANA_BENCH_ENABLED=false`，不执行在线评测。
  - `apps/ecosystem-worker`：他山科研生态独立渲染 Worker（Python + 嵌套 Node）。
- **存储与备份**：
  - 业务、评测、备份三个杭州私有 OSS 桶（服务端走 `oss-cn-hangzhou-internal.aliyuncs.com`，客户端直传/下载签名走 `oss-cn-hangzhou.aliyuncs.com`）。
  - 每日 MongoDB 备份上传至杭州备份桶并做回读校验，详见 [deploy/hangzhou/README.md](../../deploy/hangzhou/README.md) 与 [2026-10-18 存储验收](2026-10-18-hangzhou-storage.md)。

## 模型出口与安全铁律

- 精确出口分类以 [apps/paperbanana-api/src/provider-egress.ts](../../apps/paperbanana-api/src/provider-egress.ts) 与 [deploy/sg-egress/](../../deploy/sg-egress/README.md) 为准。
- **严禁因网络超时自动换线重发付费请求**；代理不可用或未在白名单的海外目标一律 fail-closed。
- 宿主机共享承载多项目，禁止执行全局 `docker system prune` 或全局防火墙替换。

## 发布入口与验收记录

- **日常发布入口**：仅通过 `codex/hangzhou-production` 分支触发 [.github/workflows/deploy-hangzhou.yml](../../.github/workflows/deploy-hangzhou.yml)，验收通过后推送固定 digest 镜像与 Web 包，并联动发布旧域名静态跳转页（`deploy/legacy-redirect/site`）。
- 运维细则、镜像传输与发布产物保留策略见 [deploy/hangzhou/README.md](../../deploy/hangzhou/README.md)。
- 历史迁移与自动发布验收回执：
  - [2026-10-18 杭州迁移记录](2026-10-18-hangzhou-migration.md)
  - [2026-10-18 杭州存储验收](2026-10-18-hangzhou-storage.md)
  - [2026-10-18 杭州自动发布验收](2026-10-18-hangzhou-auto-deploy.md)
  - [Sealos / Sealaf 退役归档索引](../archive/platform-retirement/README.md)
