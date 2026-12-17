<p align="center">
  <img src="apps/web/public/logo.svg" width="96" alt="图研 Tuyan Logo">
</p>

<h1 align="center">图研 Tuyan</h1>

<p align="center">
  面向科研人员与 AI Agent 的开源学术图示工作台<br>
  从论文、实验数据和参考图出发，绘制、评审并导出科研图示
</p>

<p align="center">
  <a href="https://tuyansci.cn/">在线工作台</a> ·
  <a href="https://tuyansci.cn/leaderboard/">Tuyan Benchmark</a> ·
  <a href="https://github.com/yrjmdqmmx/Tuyan-Skill">Agent Skill</a> ·
  <a href="https://github.com/yrjmdqmmx/Tuyan-MCP">匿名 MCP</a>
</p>

<p align="center">
  <a href="https://github.com/yrjmdqmmx/Tuyan/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/yrjmdqmmx/Tuyan/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Web" src="https://img.shields.io/badge/client-Web-245741">
  <img alt="Agent Skill" src="https://img.shields.io/badge/Agent-Skill-C98A14">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-anonymous_read--only-4C6B5A">
  <a href="LICENSE"><img alt="Apache License 2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
</p>

[在线工作台](https://tuyansci.cn/)支持图像创作和矢量绘图。可以把同一篇论文的任务放在一个项目里，在候选图之间比较，沿选中的版本继续修改，再按目标期刊的要求检查和导出。无需登录即可查看[使用教程](https://tuyansci.cn/?view=guide)与[科研图示评测](https://tuyansci.cn/leaderboard/)。

[![图研 Web 工作台中的论文项目、绘图模板与任务编辑器](docs/readme/workbench-2026-12-17.png)](https://tuyansci.cn/)

> 截图日期为 2026-12-17。工作台和期刊书架来自本地构建的 Web 界面，使用模拟账号和示例项目。Benchmark 排行榜和逐题对比截图来自线上公开页面。

## 功能特点

| 工作环节 | 可用功能 |
| --- | --- |
| 组织论文与任务 | 侧栏搜索项目、任务与草稿。按项目管理图件和期刊选择，标记已完成的任务，从历史记录恢复输入、候选图和版本。 |
| 准备材料 | 导入论文、图片、演示文稿或数据表，指定绘图要求、目标图注和约束。可从科研图型模板起步，也可对已有图件局部精修。 |
| 配置模型 | 支持自带密钥（BYOK），按任务选择主模型、视觉模型和绘图模型。模型目录按周维护，卡片列出渠道、输入输出能力、规格来源和下线提示。 |
| 多引擎矢量绘图 | 自动选择或指定绘图引擎。统计图可映射 CSV、TSV、XLSX 的数据列，拓扑图支持 ELK 和 Graphviz，分子结构可用 SMILES，也可直接生成 SVG。 |
| 比较与编辑 | 分别编译和预览多个候选，在多面板编辑器里组合图件。支持的 DSL 源码可修改后轻量重编译。PNG 与 SVG 共用分层画布，可选中、锁定、对齐和调整图层。 |
| 选刊与投稿预检 | 从书架按学科、类型或名称找规则，打开阅读器查看原文来源和适用阶段。按选刊检查尺寸、分辨率、字号、线宽等，并用色觉模拟复核颜色区分度。 |
| 出版导出 | 按目标尺寸输出 PNG，矢量图可导出保留路径和文字的真 SVG。检查导出报告中的缩放、字体和栅格化提示，嵌入的位图仍为位图。 |

**期刊规则库**的公开索引为 `2026-12-15.v14`，共 60 项，含 40 本期刊、7 组会议规范、9 组出版方基线和 4 个场景模板。预检区分当前投稿阶段和出版目标，标出需要人工核对的条款。最终要求以投稿方最新指南为准。

![期刊规则书架，展示 60 项规则的类型与学科筛选，以及已选中的 Cell](docs/readme/journal-bookshelf-2026-12-17.png)

## 工作流程

### Web

```mermaid
flowchart LR
  A[创建论文项目或任务] --> B[添加材料与绘图要求]
  B --> C[图像创作]
  B --> D[矢量绘图或数据映射]
  C --> E[比较候选与评审]
  D --> E
  E --> F[精修或组合多面板]
  F --> G[选刊预检与导出]
```

### Agent Skill + MCP

```mermaid
flowchart LR
  A[分类 create / refine / evaluate] --> B[读取 MCP 或离线知识]
  B --> C[生成本地 FigureSpec]
  C --> D[可选本地参考检索]
  D --> E[使用 Agent 自有生图或代码渲染能力]
  E --> F[定性 Critique 与精修]
  F --> G[保存可复现本地产物包]
```

Agent 工作流默认把 `figure-spec.json`、实际提示词、参考来源、各轮草图、Critique、最终 PNG/真 SVG 和带 SHA-256 的 `manifest.json` 保存到 `./tuyan-output/<timestamp>-<slug>/`。如果当前 Agent 没有生图能力，Skill 会完成 FigureSpec 后明确停止，不会伪造输出。

## Tuyan Benchmark 排行榜

截至 2026-12-17，[公开榜单](https://tuyansci.cn/leaderboard/)返回的题集为 `pb-scientific-figure-v2`。榜上有 **46 个合格模型**，固定 **9 题**，其中生成 6 题、编辑 3 题。十个维度等权，失败记 0。可搜索和筛选模型，按维度排序，或切换到帕累托视图。

[![科研图示评测综合排名与维度矩阵](docs/readme/benchmark-overview-2026-12-17.png)](https://tuyansci.cn/leaderboard/)

从[评估方法与完整题集](https://tuyansci.cn/leaderboard/methodology/)选一道题，可以并排比较不同模型的输出。点击模型名称进入证据页，查看逐题结果、尝试记录、维度得分和审核依据。编辑题另列修改前后的图像。

[![复杂科研方法流程题的模型输出对比](docs/readme/benchmark-case-method-flow-2026-12-17.png)](https://tuyansci.cn/leaderboard/cases/scientific-gen-01-method-flow)

### Scientific Benchmark v3 与 Arena 视图

仓库已实现生成、编辑、图像综合、矢量与代码四个榜单，支持分赛道排名、模型对比和证据查询。[v3 评测协议](apps/benchmark-worker/src/v3/README.md)设有 30 个题位，含 22 个公开题位和 8 个保留题位，另设固定复测衡量稳定性。

本次通过 `POST /paperbanana-api` 的 `benchmarkLeaderboard` 和 `benchmarkMethodology` 核对线上数据。显式指定 `suiteVersion: "v3"` 仍返回历史题集，尚无可核验的 v3 参评模型数和实测结果。读取榜单时请同时核对响应里的 `schemaVersion` 和题集标识。

## 安装 Agent Skill 与 MCP

[Tuyan-Skill](https://github.com/yrjmdqmmx/Tuyan-Skill) 在本地组织图型选择、期刊规则、数据图代码渲染和产物核验。[Tuyan-MCP](https://github.com/yrjmdqmmx/Tuyan-MCP) 通过匿名 Streamable HTTP 提供版本化公共知识。网络不可用时，Skill 可读取离线快照。主仓库保留服务端实现和同步副本。

### Codex

安装 Skill（先克隆独立 Skill 仓库，再复制到用户级 Skill 目录）：

```bash
git clone --depth 1 https://github.com/yrjmdqmmx/Tuyan-Skill.git
mkdir -p ~/.agents/skills
cp -R Tuyan-Skill/tuyan-scientific-figure ~/.agents/skills/tuyan-scientific-figure
```

安装 MCP（使用托管端点，不需要克隆 MCP 仓库）：

```bash
codex mcp add tuyan --url https://tuyansci.cn/mcp
codex mcp list
```

如需只在当前项目启用 Skill，把目标目录改成 `.agents/skills/tuyan-scientific-figure`。安装后新建一个 Codex 任务并调用：

```text
$tuyan-scientific-figure 请把这段论文方法整理成方法框架图
```

<details>
<summary>OpenClaw 标准接入方式</summary>

```bash
openclaw skills install ./Tuyan-Skill/tuyan-scientific-figure \
  --as tuyan-scientific-figure

openclaw mcp add tuyan \
  --url https://tuyansci.cn/mcp \
  --transport streamable-http \
  --include 'tuyan.get_workflow_bundle'

openclaw mcp probe tuyan --json
```

</details>

<details>
<summary>Hermes Agent 标准接入方式</summary>

```bash
hermes skills search https://tuyansci.cn --source well-known
hermes skills install \
  well-known:https://tuyansci.cn/.well-known/skills/tuyan-scientific-figure

hermes mcp add tuyan --url https://tuyansci.cn/mcp
hermes mcp test tuyan
```

</details>

OpenClaw 与 Hermes 命令遵循各自标准 Skill/MCP 接口，但首版未完成真实客户端端到端验收，因此本项目不宣称已经验证这两个客户端。

详细说明：[独立 Skill 仓库安装指南](https://github.com/yrjmdqmmx/Tuyan-Skill/blob/main/tuyan-scientific-figure/references/client-installation.md)。MCP 的独立运行源码与测试见 [Tuyan-MCP](https://github.com/yrjmdqmmx/Tuyan-MCP)。

## 隐私边界

```text
用户 Agent（本机）                       图研匿名 MCP
论文、图片、提示词、Provider Key         只公开模板、规则、Schema、版本信息
FigureSpec、候选图、评审、最终产物       不接收用户内容，不创建远程任务
```

公开端点 `/mcp` 的唯一工具 `tuyan.get_workflow_bundle` 只接受 `operation`、`visualCategory`、`outputFormat`、`locale` 和 `knowledgeMajor` 五个枚举字段。期刊索引通过只读资源 `tuyan://journals/index/v1` 查询。请勿向匿名服务提交论文、图片、提示词或密钥。编译、绘图、预检与导出不属于匿名工具的能力。

## 开源声明 / Open Source Statement

图研 Tuyan 基于开源项目 [PaperBanana](https://github.com/dwzhu-pku/PaperBanana) 持续开发。感谢上游作者与社区的工作；本项目采用 [Apache License 2.0](LICENSE) 发布，由本仓库维护者独立维护，不是上游官方发行版。第三方组件、模型和数据集仍适用各自许可条款；PaperBananaBench 上游当前未声明数据集许可证，Skill 只会在用户明确同意后下载固定版本到本机，图研不重新托管。

Tuyan is independently maintained on top of the open-source [PaperBanana](https://github.com/dwzhu-pku/PaperBanana) project. We appreciate the upstream authors and community, release this project under the [Apache License 2.0](LICENSE), and do not present it as an official upstream distribution. Third-party components, models, and datasets remain subject to their own terms.

## 仓库结构

```text
apps/
  web/                 React + Vite 工作台、分层画布与公开榜单
  auth-gateway/        登录网关、API 转发与匿名 MCP
  paperbanana-api/     任务、矢量编译、投稿预检和出版导出
  plot-worker/         统计图渲染 Worker
  ecosystem-worker/    他山科研生态渲染 Worker（独立于根 pnpm workspace）
  benchmark-worker/    Benchmark 执行 Worker
packages/
  tuyan-knowledge/     MCP 与 Skill 共享的模板、规则和 Schema
  figure-taxonomy/     科研图型分类、约束与参考图库契约
  api/                 Web API 客户端、请求与共享规则
  benchmark-core/      历史题集、v3 契约与评分逻辑
  business/            复用业务逻辑
  design-tokens/       设计变量
  types/               共享 TypeScript 类型
  ui-core/             共享 React UI
skills/
  tuyan-scientific-figure/  跨 Agent 科研图示 Skill 的主仓库副本
```

当前维护的用户客户端只有 Web。新任务的 `clientPlatform` 为 `web`。共享类型、API 和任务记录仍兼容 `miniprogram` 及旧版桌面、移动平台标识，保留历史任务来源，无需迁移数据。

## 本地开发

从最新 `origin/main` 创建分支，使用 Node.js 24 及以上版本和 pnpm 10.28.2。在仓库根目录执行以下命令。

```bash
pnpm install --frozen-lockfile
cp -n apps/web/.env.example apps/web/.env.local
pnpm --filter @paperbanana/web dev
```

打开 `http://localhost:5173`。开发服务器只启动 Web，登录和任务执行依赖网关、核心 API 与对应的 Worker。不要把密钥写入 `VITE_*` 变量或提交本地环境文件。

### 常用检查

```bash
pnpm run sync:check
pnpm run test:contracts
pnpm run test:knowledge
pnpm --filter @paperbanana/web check
pnpm --filter @paperbanana/web test
pnpm --filter @paperbanana/web build
pnpm --filter @paperbanana/auth-gateway test
pnpm --filter @paperbanana/paperbanana-api check
pnpm --filter @paperbanana/paperbanana-api test
pnpm --filter @paperbanana/paperbanana-api build
```

完整集成测试还需要 Docker、Python 绘图依赖、中文字体和 LibreOffice。各模块验证命令见 [CONTRIBUTING.md](CONTRIBUTING.md)，跨端契约见 [SYNC.md](SYNC.md)。

## CI 与部署

[CI 工作流](.github/workflows/ci.yml) 将 Web 和核心 API 测试分别拆为四个分片，并检查类型、生产构建、前端包体、共享生成物和历史平台兼容。集成测试使用临时 MongoDB，另有 Worker 镜像、离线运行与发布脚本测试。

功能分支通过 PR 合入 `main`。普通 CI 不发布生产服务。生产发布需单独授权，入口见[杭州部署说明](deploy/hangzhou/README.md)和[当前架构](docs/operations/current-architecture.md)。

## 贡献与安全

完整协作规范与本地验证清单见 [CONTRIBUTING.md](CONTRIBUTING.md)；如发现安全漏洞或隐私隐患，请勿公开提交 Issue，请参阅 [SECURITY.md](SECURITY.md) 私下报告。

1. 从仓库根目录运行 pnpm 命令，避免在子目录混用 npm 或 yarn。
2. Web 专属代码放在 `apps/web` 目录，共享逻辑放在 `packages/*`。
3. 修改后端、共享 API 字段、模型目录或环境变量前，先阅读并更新 [SYNC.md](SYNC.md)。
4. 不提交 `.env.local`、`node_modules/`、`dist/`、`build/` 或 `output/` 等本地生成文件。
5. 修改依赖后同步更新并检查 `pnpm-lock.yaml`。

## License

本项目代码采用 [Apache License 2.0](LICENSE)。
