# Security Policy / 安全策略

## Supported Versions / 支持范围

Only the active `main` branch and the current production deployment on `https://tuyansci.cn/` receive security updates. Retired Sealos / Sealaf, Hong Kong host, and legacy desktop/mobile client builds are no longer maintained.

仅当前活跃的 `main` 分支与 `https://tuyansci.cn/` 线上部署接收安全修复；已退役的 Sealos / Sealaf、旧香港主机及历史桌面/移动端安装包不再维护。

## Reporting a Vulnerability / 报告安全漏洞

**Please do not report security vulnerabilities through public GitHub Issues or Discussions.**

**请勿通过公开的 GitHub Issue 或 Discussion 披露安全漏洞。**

- **Email / 联系邮箱**：`zhaodingyi@yixingretail.cn`
- **GitHub Private Reporting**：如仓库已启用 GitHub Security Advisories，也可通过 *Security → Advisories → Report a vulnerability* 私下提交。

Please include:
1. Affected component (`apps/web`, `apps/auth-gateway`, `apps/paperbanana-api`, `apps/plot-worker`, `apps/ecosystem-worker`, `apps/benchmark-worker`, or MCP/Skill).
2. Clear reproduction steps or a minimal proof of concept (without impacting other users or invoking paid third-party model APIs).
3. Expected impact and any suggested remediation.

We aim to acknowledge reports within **72 hours** and coordinate remediation before public disclosure.

## Privacy & Secret Hygiene

- Never commit `.env` files, API keys, OAuth client secrets, session cookies, or private infrastructure addresses.
- User research content, images, prompts, and BYOK keys are never accepted by the public anonymous MCP endpoint (`https://tuyansci.cn/mcp`).
