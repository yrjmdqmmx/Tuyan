# Contributing to Tuyan / 参与贡献

欢迎向图研 Tuyan 提交代码、文档改进、测试或问题反馈。

## 开发环境

- **Node.js**：`>= 24`（参见 `.nvmrc`）
- **包管理器**：`pnpm@10.28.2`（请在仓库根目录执行 `pnpm` 命令，勿在子包混用 `npm` / `yarn`）
- **Python（仅改动 Worker 或部署脚本时需要）**：Python `3.11+`

```bash
pnpm install
```

## 分支与 PR 流程

1. 从最新 `origin/main` 创建功能或修复分支，完成后提交 Pull Request 合回 `main`。
2. `main` 开启了分支保护与必过 CI 校验（禁止强推、直接推送或删除）；普通 CI 不触发生产发布。
3. `codex/hangzhou-production` 为杭州生产发布分支，请勿直接向该分支提交开发改动。
4. 改动后端、共享契约（API 字段、action、模型目录、环境变量、网关转发规则）时，必须同步在 [SYNC.md](SYNC.md) 顶部新增记录并运行同步校验脚本。

## 常用本地校验命令

按改动范围运行对应检查：

```bash
# 同步产物与生成物漂移校验（6 项）
pnpm run sync:check

# 仓库边界、客户端平台契约与公开仓库卫生检查
pnpm run test:contracts

# Web 客户端（类型检查 / 单测 / 构建含包体积门禁）
pnpm --filter @paperbanana/web check
pnpm --filter @paperbanana/web test
pnpm --filter @paperbanana/web build

# 微信小程序（类型检查 / 构建 / 单测）
pnpm --filter @paperbanana/miniprogram check
pnpm --filter @paperbanana/miniprogram build
node --test apps/miniprogram/tests/*.test.cjs

# 认证网关与核心 API
pnpm --filter @paperbanana/auth-gateway test
pnpm --filter @paperbanana/paperbanana-api test
pnpm --filter @paperbanana/paperbanana-api check
pnpm --filter @paperbanana/paperbanana-api build

# Worker 与杭州发布器测试
pnpm run test:plot-worker
pnpm run test:hangzhou
```

## 公开仓库红线

- 禁止提交任何 `.env`、密钥、Token、本机绝对路径（如 `/Users/...`）或生产主机敏感配置（CI 内置 `tests/public-repo-hygiene.test.mjs` 门禁）。
- 发现安全漏洞请遵循 [SECURITY.md](SECURITY.md) 私下报告。
