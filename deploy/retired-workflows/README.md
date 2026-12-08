# Retired GitHub Actions Workflows

本目录归档已退役或一次性历史运维工作流，避免 `.github/workflows/` 暴露失效或误触发的手动入口（现行活跃工作流仅保留 8 份在 `.github/workflows/`）：

- 旧香港单机（`deploy-hk.yml`、邮件诊断/配置）与旧 Pages 部署（`deploy-pages.yml`）
- 新加坡出口旧香港对端安装工作流（`deploy-sg-egress.yml`）
- Benchmark V1 退役归档与历史操作员一次性工作流
- Scientific V2 历史分阶段导入、复审、补跑与探针工作流

保留这些 YAML 仅用于审计追溯与历史契约测试（`deploy/hk-single-host/tests/`、`deploy/sg-egress/tests/`、`packages/benchmark-core/tests/`），**严禁恢复到 `.github/workflows/` 或对冻结旧主机重新执行**。现行生产发布入口为 `.github/workflows/deploy-hangzhou.yml`。
