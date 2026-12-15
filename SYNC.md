# SYNC.md — 跨端协调真相

本仓库的用户客户端只保留 `web` 与 `miniprogram`；后端与 Worker 由独立 AI 会话 / 开发者维护（`paperbanana-api` / `auth-gateway` / `plot-worker` / `ecosystem-worker` / `benchmark-worker`）。
各会话互不可见——**本文件是唯一的跨端协调真相。**

## 协议（所有会话 / agent 必须遵守）

1. **开工前**：读下方「条目」里未完成的项，补齐你负责那一端欠的待办（不将所有历史未勾项自动当成本轮任务）。
2. **当你改了"会影响其他端"的东西时**（见下「要记什么」），必须在「条目」最上方**新增一条**，写清变更 / 契约 / 各端待办 checkbox；完成本端后把自己那一格打勾 `[x]`。
3. 只记**跨端契约级**变更；**纯单端 UI / 样式 / 文案 / 本地 bugfix 不用记**（git log 已经有）。

### 要记什么（= 会影响其他端，必须记）
- `createJob` 等请求/响应的字段增减或语义变化
- 新增 / 修改 action（如 `prepareReferenceUpload`、`modelCapability`）
- 共享 model 列表、provider、环境变量要求
- 任务记录（`paperbanana_jobs` / `publicJob`）字段变化
- `auth-gateway` 转发 / 鉴权规则变化

### 不用记
- 单端的 UI、样式、文案、纯本地 bugfix

---

## 条目（最新在上）

## 2026-12-15 · 期刊规则库官方复核与口径差异收敛（v14）

- [x] Shared。新选择使用 `2026-12-15.v14`，保留 60 项和 v1–v13 原版回放。仅更新 10 个复核通过的来源日期。Nature、PLOS ONE 与 AMI 共 7 条原冲突规则按适用范围改为要求、建议或人工判断。AMI 本轮返回 403，沿用 2026-10-13 的证据。仅 HSSC 的 `snVisualAi` 继承关系保留 `conflict`，仍按本刊较窄的 AI 例外执行。共享标签改为“官方口径差异”。
- [x] Core。Nature 正文终稿的 300 dpi 下限仅用于原始科研位图，Extended Data 图件最高 170 mm，栏宽预设仅作建议。AMI 位图按 300 dpi 检查。PLOS ONE 单文件上限 10 MB，10 MB 至 10 MiB（含两端）仍待人工确认。
- [x] 知识包。已同步引擎指纹、离线快照与技能运行时。
- [x] Web。同步“官方口径差异”文案与对应测试。

## 2026-12-14 · 托管模型池以 GPT-6.3 Astra 替换 GPT-6.2 Astra（v5 价目表）

- [x] Shared / Core / Gateway. `plus-20261214-v5` 在 Max、Ultra 开放 `zenmux:openai/gpt-6.3-astra`，保留 29 个启用型号，费率与任务上限不变。6.2 标记为 `retired`，`replacedBy` 指向 6.3。v3/v4 仍可按原 ID 执行，历史操作按原价目表结算。v5 与模拟模式的目录隐藏 6.2。
- [x] Web. 选择器按网关可用性展示，保留 v4 过渡期可用的 6.2，离线回退列表排除退役型号。

## 2026-12-14 · 期刊规则库体系化扩容（v13，60 项）

- [x] Shared / Core。新选择使用 `2026-12-14.v13`，继承 v12 的 18 本，新增 22 本期刊、7 组会议规范、9 项出版集团基线和 4 项科研场景模板。v1–v12 按原版本回放，保留原始核验日期和 AI 判定。分组用 `kind`，未核实条款及继承边界见 `status`、`inheritance`、`requirement` 和来源备注。工作预设不作为强制门槛。
- [x] Core。区分图形摘要最小像素与精确尺寸，分列组合图与二值线稿分辨率。正文、图形摘要、TOC 与封面适用范围独立。人工核对项不作自动达标判定。无新增 action、网关转发或数据库迁移。
- [x] Web。名称和别名可直接打开规则，确认采用后才更新任务。书架按类型和学科筛选，新增项使用文字装帧。完整规则延迟加载，封面授权与审校记录留在源数据。
- [x] 小程序。同步 60 项轻量名称映射，不打包完整目录，独立发布仍暂停。
- [x] 知识包与巡检。同步离线快照、引擎指纹与技能运行时。运行 `node scripts/check-journal-sources.mjs --offline` 检查一致性、来源、日期与别名，`--online` 单独探活。入口可达性不代表已确认全部条款。本批为本地变更。

## 2026-12-14 · 期刊规则 v12 与图件处理契约（Batch 2，本地实现）

- [x] Shared。新选择使用 `2026-12-14.v12`，沿用各条来源与核验日期。v1–v11 按保存版本回放。归档通过 `policySchemaVersion` 选择 AI 政策语义，规则可用 `excludeStages` 排除阶段。`model-v1` 和 `smart-v2` 共用准入。轻量入口为 `@paperbanana/api/journal-constants`、`/journal-specs` 和 `/publication-palettes`。
- [x] Shared / Core。仅当前阶段适用规则参与准入。`resolveJournalSpecs(snapshot, format, {checkMode})` 按相同用途补出缺少的制作阶段视觉规格并标记 `productionTarget`，v12 提示中以 `targetSpecs` 提供排版参考。初投与修改稿不会因此新增生成阻断。
- [x] Core / Gateway / MCP。预检支持 `checkMode: 'stage' | 'production-target'`（默认 `stage`），可返回 `resolvedSpecs`、每维度来源及检查项的 `advisoryInCurrentStage`。按期刊实际阈值检查字号、字体、线宽、分辨率和面板字母，保留手工判断项。制作目标检查保留原任务阶段与操作政策。
- [x] Core / Gateway / MCP。`exportFigure` 及 `tuyan.export_figure` 可传 `journalSelection` 或 `journalId`。直接 PNG 输入导出 PNG / TIFF 可选 `preserveNativePixels`，保留原像素尺寸并按排版宽度写密度。位图输出附 `pixelFacts`，重采样写入 `degradations`。选刊时 PNG / TIFF / SVG 返回最终字节的 `journalReport`。旧 `journalFigureExport` 沿用 40 MiB 检查上限、任务快照与原响应，共享图库映射和读后删除复核。
- [x] Core / Plot Worker。图件 `figureData.options` 可传 `fontFamily`、`minFontPt`、`minLineWidthPt`，显式设置优先，字体再取 `projectFontFamily`，其余按期刊补齐。Worker 新增白名单 `font_family`、`min_font_pt`（4–36）和 `min_line_width_pt`（0.1–10），分辨率支持 100–1200 dpi，仍限制边长 8192 px、总像素 2400 万。Arial / Helvetica / Times New Roman 使用 Liberation 替代，保留中文回退。
- [x] Workspace / Knowledge。任务可保存顶级 `journalSelection`，显式 `null` 表示清除。兼容旧草稿分模式选择，三方合并按整份选择处理，不改已执行输入。项目宽度 10–1000 mm，十种色板共用标准 ID，`okabe-ito` 读作 `okabe_ito`。知识包选择 Schema 补齐 `contentSource` 与 `figureTypeId`，已重建离线快照、引擎指纹及运行时。
- [x] Web（Batch 3）。任务级期刊选择兼容旧草稿，精修原图按来源确认性质。任务继承项目默认值，提交传递 `projectFontFamily`。统一版面宽度与色板，预检按冻结版本检查，试检设置可带入导出，画布修复后原地复检。PNG 原图导出 PNG / TIFF 可保留原像素并下载检查报告。
- [x] 小程序（Batch 3）。记录与详情只读展示期刊名，优先使用历史档案名称，按选择 ID 回退。仅缓存名称，完整检查与导出保留在 Web。独立发布仍暂停。

## 2026-12-14 · 期刊图件导出、渲染与预检（本地实现）

- [x] Core。SVG 和 PDF 默认等比适配并保留源图的 `preserveAspectRatio`。指定的宽高与源图画幅不同时，居中留边并写入 `degradations`。预检和内联检查共用两个并发槽，满载时在读取任务、图库或对象前返回 429。自动修复跳过锁定图层，白底须覆盖完整画布，面板字母按序列识别。
- [x] Shared / Core。PNG 生图与精修仅向图像模型传递精简期刊要求，万相按最终提示计算计划预算。规划、评审和存档仍使用完整规则。生成结果、期刊导出和已知任务预检根据服务端任务类型判断 `policy[].blocking`。来源未知时保留分操作的禁令、状态和来源，仅对生成与生成式精修均禁止的操作规则标记阻断。原始科研图像等既有准入限制不变。
- [x] Core / Gateway / Web / 小程序。沿用现有请求和鉴权。仅在 `userJobs` 列表中，若嵌套的 `generationContext.journalProfile` 与顶层 `journalProfile` 完全相同，省略嵌套副本。保留顶层完整规则、来源、选择和图件报告，旧记录仅有的或不同的嵌套快照照常返回。`getJob` 和存储记录不变，客户端无需迁移。

## 2026-12-14 · 模型目录周更（本地实现）

- [x] Shared / Core / Gateway。新增 10 个文本或多模态文本型号、4 个 Nano Banana 3 生图渠道，移除 19 个已下线型号。静态目录共 993 条，985 条可选，退役记录 211 条。旧预设保留原 ID，新绑定和调用在请求发出前返回 `MODEL_UNAVAILABLE`、`requestState: "not_sent"` 和「原型号已不可用，请重新选择」。TokenDance 新预设默认图像型号为 `seedream-5.0-pro`，同步更新发现基线。
- [x] Shared。4 个 OpenAI 别名于 2027-01-14 到期，建议同渠道 `gpt-6-luna`。补齐 4 个方舟型号的公开规格。两端目录、卡片来源和思考参数已生成。渠道执行验证使用拦截传输，未验证账户权限与真实推理。
- [x] Core。Nano Banana 3 支持 1K、2K、4K、8K。Gemini 使用 v1beta，Runware 仅在自动比例发送 resolution，显式比例发送宽高。fal 精修独立走 edit，Replicate 使用官方模型路径且只开放 10 种固定比例和跟随原图。
- [x] Shared。前端验收修正两处审计数据：Together 本周 3 条退役记录的来源改回人类可读公告页 `https://docs.together.ai/docs/deprecations`；Gemini Nano Banana 3 总上下文由「不适用」改为「未公布」。已重新生成四端审计数据与回放快照。
- [x] Web / 小程序。校准目录与历史回放测试，核验开发方、规格、到期标记、旧预设及四个图像渠道的尺寸选项。完成两端测试、构建、小程序包体检查以及桌面和手机截图验收。

## 2026-12-11 · 套餐积分优化输入

- [x] Shared / Gateway。登录后向 `POST /api/plus/optimize` 发送 JSON，并设置 `X-Workspace-Account` 为当前账号 ID。请求为 `{key, mode?, mainModel?, target, inputs, materialFiles?}`。操作编号 `key` 为 3–160 个英文字母、数字或 `._:-` 字符。模式可选 `fast | balanced | extreme`，默认 fast。省略 mainModel 时采用当前套餐该模式的文本型号。服务端从会籍确定套餐。
- [x] Shared。target 为 `methodContent | caption | negativePrompt | editInstruction`。inputs 必含字符串 methodContent（≤12000）、caption（≤1000）、negativePrompt（≤1000），可带 editInstruction（≤2000），长度按 JS 字符串计。优化修改指令或图注时对应字段必填，优化方法时允许只传附件。优化负面提示时，前三个文本字段至少一项非空或有附件。materialFiles 为最多 10 个 `{id}`，沿用已上传材料的账号归属校验。
- [x] Core / Gateway。Core 的 health 返回 `plusOptimizePrepared:true` 与当前 plusManagedContractVersion 后，网关才会发送托管 `optimizeInputs`。主模型路由、密钥、plusPreset、plusBilling、单次调用预算均由服务端组装。预算使用现有 v4 费率；百炼按 token 用量、ZenMux 按美元回执结算并释放剩余预留。本地模拟预留并结算 1 积分。
- [x] Gateway。成功响应为 `{target, optimizedText, materialWarnings:string[], actualCredits, membership, simulation}`。失败响应为 `{code,error}`。积分不足为 HTTP 409 / PLUS_INSUFFICIENT_CREDITS，材料读取失败为 MATERIAL_READ_ERROR。网络中断或回执待核对时保留原 key，通过 `GET /api/plus/jobs/:key` 查询 operation 与 job；同一 key、相同输入可重取已完成结果，结果缓存有效期 7 天。相同 key 配不同输入返回 HTTP 409 / PLUS_IDEMPOTENCY_CONFLICT。
- [x] Core。按账号与 operationKey 建立独立优化预算，固定一个付费步骤。内部 `getPlusOperation` 查询返回当前状态、持久化 plusUsage 与仍有效的成功结果。材料读取中和回执不完整时保留预留；已确认未发送可全额释放，已有有效回执但输出校验失败时仅结算实际用量。
- [x] Web. 在积分模式接入方法与修改指令优化，保留操作编号以处理断线查询，并按返回的 membership 更新余额。

## 2026-12-11 · 百炼图片异步任务恢复（本地实现）

- [x] Core。Qwen Image 3.0 和 Wan 2.7 Image（含 Pro）在工作流中单次提交异步任务。Plus 将供应商任务 ID 绑定到当前步骤的调用预留后保存恢复点。恢复时仅查询已绑定任务，成功回执在下载前持久化。缺少有效绑定或费用证据时保留原预留。
- [x] Gateway / Web / 小程序。沿用现有型号协议、调用记录和任务恢复接口。独立 Core 调用继续使用同步接口。

## 2026-12-11 · Plus v4 调用预算与工作区任务完成状态（本地实现）

- [x] Gateway / Core 预算契约。Gateway 示例配置指向 `plus-20261211-v4.json`。单次输入上限为 131072 字节，Runware 按型号和尺寸预留，海外任务报价覆盖最大可选尺寸（生成两次、编辑一次），按供应商美元回执结算。自选 Qwen4 Max 配国内绘图的快速 PNG 预留 210 积分，快速 SVG 沿用 120。v3 文件继续支持历史任务。
- [x] Shared / Gateway。工作区 v1 的 `task.done?: boolean` 经 `PUT /api/workspace` 保存、GET 读回。显式 `false` 保留，旧任务可省略此字段，非布尔值返回 400。
- [x] Web（本地验证）。任务标题栏、侧栏菜单可标记 / 取消「已搞定」，取消时省略 `done` 字段；多端合并时 `done: false` 与缺省等价。未分组的已完成任务收进侧栏默认折叠的「已搞定」分组，项目图件留在原项目内并保留编号。
- [x] 小程序。可继续提交省略 `done` 的旧版快照，本轮无需改动。

## 2026-12-11 · 管理员月度托管试点（本地实现）

- [x] Gateway。可选 `PLUS_ADMIN_PILOT_PLAN=plus|pro|max|ultra` 仅在启用 Plus、仅限管理员且关闭购买时生效。权益按 UTC 自然月授予，账本和 Core 任务核对按环境、试点档位隔离。托管执行须有至少一个可用文本模型和一个可用图像模型。正常支付继续使用 Watcha。
- [x] Gateway。费率文件 `apps/auth-gateway/billing/plus-20261211-v3.json` 覆盖 29 个模型（百炼 Qwen3.8 Flash / Qwen4 Max 缓存命中单价按 2026-12-11 北京官方价 ¥0.10 / ¥0.50 百万 token；快速 SVG 自选 Qwen4 Max 设 120 积分预留避免大输入触发预算拦停）；海外图像按尺寸预留、按供应商实收美元回执以 ¥7.00/USD 结算。
- [x] Deploy。杭州发布清单仅允许 Gateway 设置四个试点档位，传 `null` 可移除该配置。
- [x] Web（本地验证）。托管入口与提交不再读取构建期 `VITE_PLUS_PREPARATION_UI`，只按实时目录开放：`enabled` 与 `newTasksEnabled` 为 true，且 `executionMode='simulation'`，或 `executionMode='managed'` 并且 `paidExecutionEnabled=true`；否则提示托管任务暂未开放，`/catalog` 的 403 / 404 显示网关原因。会员未生效且 `newPurchasesEnabled` 不为 true 时，提交前调用一次 `POST /membership/check`（空 body，档位由网关决定）；仍未生效则在上传和报价前拦下。核对后的档位同步到绘图设置和输入框。预设或所选模型 `available=false` 时，报价前提示改选，绘图设置将该型号置灰。试点状态（任务开放、`paymentConfigured=false`、`newPurchasesEnabled` 不为 true）下，订阅页可直接核对本月权益。只有 `newPurchasesEnabled=true`、`paymentConfigured=true` 且方案 `sellable` 时才显示购买链接。

## 2026-12-09 · Phase 4 期刊预检与色盲审计、论文项目契约、认证可执行 MCP 工具（本地实现）

- [x] Shared。SDK `@paperbanana/api/figure-preflight` 提供 `preflightFigureRequest(apiBase,payload,{signal?,accountId?})`；`@paperbanana/api/colorblind` 导出五种视图、线性 RGB 的 SVG 矩阵、模拟与 OKLab 色差。工作区 v1 可选 `projects: PaperProject[]`、`task.projectId`，支持期刊、色板、字体、幅宽和 `figureOrder`。最多 100 个项目；排序引用在用任务，彻底删除时同步清除引用。空项目集合省略，旧快照序列化格式保持兼容。
- [x] Core。动作 `preflightFigure` 复用 `exportFigure` 的三种内联来源与任务/图库归属鉴权；可选 `journalSelection` 或 `journalId` 及阶段、用途、内容、栅格类型和幅宽。无期刊时默认 85 mm，通用字号与线宽参考值为 6 pt、0.25 pt。响应含 `checks, policy, notice, typography, strokes, embeddedRasterMinDpi, panelLabels, hasWhiteBackground, colorblind, fixes`。期刊状态沿用 checked / unmet / uncheckable / pending。可编辑来源可传 `autoFix: {scaleMinFontPt?, minStrokePt?, whiteBackground?}`，返回修复副本、`appliedFixes` 和重新测量的 `afterSummary`。位图不推断字号；色板审计仅覆盖抽样颜色。
- [x] Gateway。Web 预检沿用登录或签名游客 Cookie、`X-Tuyan-Figure-Export: 1`、20 MiB 上限与 no-store。独立 `POST /mcp/tools` 接收 Bearer，JSON 上限 2 MiB。凭据由注入的 `verifyMcpCredential(token,request)` 或 `MCP_TOOLS_API_KEYS`（JSON 数组，字段 `id, sha256, tier, scopes?, rateLimitPerMinute?`）核验；无配置返回 503，凭据无效返回 401，每主体默认每分钟 30 次，scopes 如配置则按完整工具名或 `*` 授权。匿名 `/mcp` 继续提供公开知识。认证工具另有 `tuyan.validate_svg / compile_dsl / compile_topology / render_plot / preflight_figure / export_figure`（共用 `tuyan.` 前缀），经内部网关身份断言调用。绘图接收有来源和单位的结构化数据；预检/导出只接收内联图件。全部工具无需付费模型。
- [x] Web（本地验证，Phase 4）。结果栏（PNG / SVG）和任务画布在「出版级导出」旁提供按需加载的「投稿预检」，期刊默认取任务或所属项目的规则，否则为通用出版规范；幅宽可选 85、175 或自定义 10–1000 mm。选了期刊时幅宽写入 `journalSelection.widthMm`，不同时传 `journalId`。报告列出关键指标、色觉审计（易混淆颜色对用 `simulateHex` 显示模拟色和 ΔE）、规范检查与 `notice`。可编辑来源勾选修复项后先以 `autoFix` 预览前后对比：画布须点「应用到画布」才写入，并记为一步撤销；已保存的 SVG 结果只下载修复副本；PNG 不发送 `autoFix`。导出类修复转到出版级导出，预选 TIFF 300 DPI 或矢量 PDF 及幅宽。预览图和画布可切换五种色觉模拟，滤镜只作用于显示元素。侧栏「论文项目」按 `figureOrder` 显示 Fig. N；新图件继承期刊、出版色板（Viridis 无对应矢量色板，不继承）和幅宽。任务菜单可移入、移出项目和调整顺序；删除项目需确认，图件保留为未分组任务。同步按字段三方合并，删除优先；无项目工作区的指纹不变；游客导入时重映射 ID。首屏模块改为直接引用 `packages/api/src/jobs.js` 和 `client.js`，不再经包入口，以便色觉模型留在按需分块中；workspace 首屏 JS 为 769.45 kB（gzip 259.24 kB），在 780 kB / 260 kB 上限内。

## 2026-12-10 · 五档订阅托管契约 v3（本地实现）

- [x] Shared / Gateway。订阅目录返回 Free、Plus、Pro、Max、Ultra 的 `plans`、`tierOrder`、按付费档位分组的 `presets` 和带 `minTier / enabled / available` 的 `modelPool`。Plus 及以上按会员周期授予积分，并发上限依次为 1、2、3、5。Pro / Max / Ultra 的 `sellable` 为 false。会员核对可指定 `planId`，支付适配器用 `access(userId, {planId})` 核对权益，旧周期和未带档位的授权沿用 Plus。
- [x] Shared / Core。统一模型池包含 5 个国内模型、12 个 ZenMux 文本模型和 12 个 Runware 图像模型。省略 `enabledModels` 时仅启用 `DOMESTIC_PLUS_MODEL_KEYS`。新任务使用 `tuyan-sub-20261210-v3`；已保存的 v1 / v2 任务可按原模型恢复。海外模型先按审核费率预留人民币费用上界，按 `usd_receipt` 的整数 nano-USD 与预留时的汇率逐次向上取整到微元。缺失回执继续占用预留。Runware 恢复仅轮询原 UUID。
- [x] Web（本地验证，公开入口仍关闭）。订阅页按 `tierOrder` 展示五档的价格、积分、并发与主要模型；仅 `sellable` 档位显示购买，核对时提交 `planId`；Pro / Max / Ultra 显示「即将开放」，已持有时显示当前方案。积分条、退款估算、流水与模拟任务按会员 `planId` 计算。托管模式保留三档预设，可按厂商分组改选文本与绘图模型；档位不足或不可用的型号置灰。尺寸取自所选型号的 `generateSizes / editSizes`；比例读取方舟或百炼型号卡，Runware 使用 7 种标准比例加自动；仅生成型号不能修改原图，遮罩只对 `supportsMask` 开放。报价与提交携带 `tier` 和规范化的 `mainModel / imageModel`，确认框显示档位、模型和最大预留。普通账号不请求订阅目录，托管代码按需加载。限制：自选模型只存在本机，不在共享同步白名单内。
- [ ] 小程序。恢复订阅入口时使用相同目录、预设、可用性和操作限制；海外托管模型不加入公开 BYOK 选择器。

## 2026-12-09 · 海外模型后端通道（本地实现）

- [x] Shared / Core。新增 ZenMux 12 款文本与 Runware 12 款图像的内部模型契约、执行器、美元费用回执，以及 Pro / Max / Ultra 默认预设与未开售档位规格（默认生图 `openai:gpt-image@2.6-flare` / 极致 `openai:gpt-image@2.6-sunburst`，支持多厂自选模型池；`claude-fable-5.2` 与 `gpt-6.2-astra` 为 `max` 及以上档位）。ZenMux 使用新加坡出口，Runware 按任务 UUID 恢复查询。
- [x] Gateway。托管配置支持可选的 `PLUS_ZENMUX_API_KEY`、`PLUS_RUNWARE_API_KEY`。当前 Plus 模型池沿用百炼和方舟，Pro / Max / Ultra 暂未接入计费开售。
- [x] Web / 小程序。本次内部模型契约不进入公开 BYOK 目录，两端本轮无需改动。

## 2026-12-09 · Phase 2 智能矢量路由、任务事件与图层接口（本地实现）

- [x] Gateway / Shared。拆层与 SVG Patch 可选传 `credentialSource: {libraryRevision, main?: {libraryModelId, connectionId, accessProvider, modelId}, falConnectionId?: string}`。引用账号模型库须有登录会话和受信任的前端 Origin。网关从当前账号及指定版本重建路由，版本或随请求提交的主路由不一致返回 409。Patch、`text-extract` 和 `diagram-vectorize` 读取 `main`；`ai-rgba-layers` 仅读取启用的账号 fal 连接。账号 BYOK 仅在网关到 Core 的本次请求内解密注入，浏览器连接沿用请求密钥，TokenDance 由 Core 按网关认证的账号解析。凭据引用止于网关，响应使用 `Cache-Control: no-store`。
- [x] Web（本地验证）。主模型连接保存在账号时，拆层与 Patch 提交 `mainRoute` 和 `credentialSource: {libraryRevision, main}`，不带 `apiKeys`；AI 透明分层取第一个启用且有密钥的 fal 连接，浏览器连接仍传 `apiKeys.fal`，账号连接只传 `credentialSource.falConnectionId`。409 时显示服务端原因（`ACCOUNT_CHANGED` 转为账号已变化），提供「刷新模型配置」和「前往模型配置」，由用户手动再次提交，不自动重发。浏览器密钥和 TokenDance 仅传路由的请求保持不变。
- [x] Shared / Core。创建任务可传 `generationPath: 'smart-v2'` 和 `vectorEngine: 'auto' | 'plot' | 'elk' | 'graphviz' | 'mermaid' | 'tikz' | 'smiles' | 'recraft' | 'llm-svg'`。原有 `model-v1` 和省略路径的请求沿用原流程。数据图、显式 plot、CSV/TSV/XLSX 材料进入 plot-worker；原表样本与统计摘要按材料 ID 和工作表区分，只覆盖已读行，标准差采用样本标准差。组合图使用 2–12 个独立矢量面板。自动选择优先识别直接提交的 DSL；已适配 Recraft 矢量型号、拓扑和化学图型可分别选用原生矢量、ELK 和 SMILES，其余矢量图由主模型绘制。SVG 带 `data-tuyan-layer`，顺序、坐标系与绘制层叠关系保留。
- [x] Core / Shared。结果候选和任务首个成功候选可返回只读 `vectorEngineUsed`、`sourceCode: {language,content,filename?}` 和已有的 `layeredDocument`。源码语言为 `python | dot | mermaid | tikz | smiles | elk-json`。纯模型 SVG、Recraft 和拼装图可仅有引擎标识。DOT / SMILES 离线编译；Mermaid 支持常用流程、消息顺序、状态转移和实体关系语句；TikZ 预览支持显式坐标节点和有向连线。未支持的语法返回错误。
- [x] Core / Gateway / Shared。`GET /api/jobs/:jobId/stream` 经网关转发至 `GET /internal/jobs/:jobId/stream`，主体断言沿用 getJob 的账号、签名游客或管理员。SSE 响应使用 `Cache-Control: no-store, no-transform`。事件的 `data` 均为完整 publicJob JSON，顺序为 `snapshot` → 零个或多个 `update` / `stage` → 终态 `done`。现行成功状态为 `succeeded`，同时识别 `completed / failed / cancelled`。跨进程兜底检查间隔为 1500 ms，15 s 无负载心跳为 SSE 注释。SDK `subscribeJobStream(apiBase,jobId,{onSnapshot,onUpdate,onStage?,onDone,onError,signal,accountId})` 支持 Cookie 和账号绑定，异常断开会 reject，调用方可恢复原轮询。TokenDance 任务调用可复用最近 15 s 的健康非空目录；主动刷新重新查询，空目录、异常和协议不匹配继续阻止调用。
- [x] Core / Gateway / Shared。`POST /paperbanana-api` 新增 `decomposeImageLayers`。SDK 位于 `@paperbanana/api/figure-layering`。来源三选一：`pngBase64`（解码后最多 10 MiB）、`jobId + candidateId` 或账号的 `resultId`。沿用导出入口的 `X-Tuyan-Figure-Export: 1`、鉴权后 20 MiB 请求体限制和 `Cache-Control: no-store`。`text-extract` 由视觉主模型读取文字，再以 CPU 修补底图；`diagram-vectorize` 识别拓扑并重建四种语义图层，两者使用请求的 BYOK 主模型路由。`ai-rgba-layers` 使用用户的 `apiKeys.fal`，参数 `num_layers` 为 2–8，默认 4，缺少密钥返回 `businessCode: FAL_CREDENTIAL_REQUIRED`。成功响应为 `{code:0,mode,layeredDocument,degradations,warnings}`。模型供应商按用户凭据计费。
- [x] Core / Gateway / Shared。同入口新增 `patchSvgElements`，传 `svg`（≤5 MiB）、1–32 个唯一且不重叠的 `targetIds`、1–4000 字的 `instruction` 和 BYOK 主模型。通过 `data-tuyan-id` 选择，模型仅收到目标子树、画布范围和定义摘要。替换片段校验通过后按原文位置写回，返回 `{code:0,svg,patchedIds,summary}`。SDK 导出同名函数和带 Request 后缀的别名。
- [x] Ecosystem。单 Uvicorn 进程以 `ECOSYSTEM_WORKER_MAX_CONCURRENCY` 控制 1–4 个并发槽位（默认 2），`ECOSYSTEM_WORKER_QUEUE_TIMEOUT_SECONDS` 为 0–30 s（默认 2.0），等待超时返回 HTTP 429 / `worker_busy`。`/health.concurrency` 报告生效上限。容器预建只读字体索引，每请求隔离 Matplotlib 可写目录；Semiotic SVG 附带语义图层。
- [x] Web（本地验证，Phase 3B）。矢量路径新建 SVG 提交 `generationPath: 'smart-v2'` 与 `vectorEngine`（默认 `auto`）；PNG、SVG 修改和无材料数据图在 `auto` 下保留 `model-v1`。指定引擎但缺少 CSV/TSV/XLSX、选 Recraft 但未配 Recraft 型号时，提交前提示，不发送。走 plot 时出版样式写入 `figureData.options`。版本记录 `vectorEngineUsed`、`sourceCode` 和 `jobCandidateId`；结果工具栏、执行详情和渠道记录显示引擎，可复制或下载源码。当前任务的活动执行改用 SSE，断开、非 SSE 响应或提前结束时立即回到 5 s 轮询；每个执行最多重连 3 次、间隔 30 s；切换任务或账号、卸载时中止。PNG 结果的「图层编辑」提供四种方式：直接进画布（背景位图层，不发请求）、抽离文字、流程图转矢量、AI 透明分层（2–8 层，缺少可用 fal 连接时引导到模型配置）。画布内位图层可原位拆分。选区 1–32 个对象可做 AI Patch，结果通过 SVG 安全解析后记为一步撤销；失败或取消时画布不变。拆层与 Patch 可使用本浏览器保存的密钥、账号保存的密钥（经 `credentialSource` 由网关解析）或 TokenDance 连接。限制：`vectorEngine`、`figureStyle` 和版本源码等字段仅保存在本机，不在共享同步白名单内；材料型代码图的色板、网格和数值标签以模型提示传入，DPI、幅宽和透明度可直接生效。

## 2026-12-09 · Phase 1B 矢量绘图和出版格式导出（本地实现）

- [x] Shared。新增 `@paperbanana/api/figure-export` 的 `exportFigureRequest(apiBase, payload, {signal?, accountId?})` 和 `ExportFigureRequest`、`ExportFigureResponse`、`LayeredFigureDocument`。每次选择一个来源：`source: {kind:'svg', svg}`、`{kind:'png', pngBase64}`、`{kind:'layered', layeredDocument}`，或顶层 `jobId + candidateId` / `resultId`。兼容直接传顶层 `svg`、`pngBase64`、`layeredDocument`。图层按 zIndex 合成，保留位置、可见性、透明度、旋转和语义角色；raster 图层传 PNG。
- [x] Core。`POST /paperbanana-api`、`action: "exportFigure"` 接受 `format: pdf | eps | png | tiff | pptx | svg`，返回 `{code:0, file:{filename,mimeType,base64}, widthMm, heightMm, degradations:string[]}`。可选 `widthMm / heightMm`，只传一边时按原图比例推导；默认 85 mm 宽（毫米画布沿用文档宽度）、300 DPI，可选 600 DPI。PNG 可设 `background: white | transparent`，TIFF 固定白底 8-bit RGB / LZW。PDF 嵌入 Noto 字体；PPTX 的 `slideLayout` 为 `fit | 16:9 | 4:3`，矢量标记与文本可编辑，位图作为独立图片。EPS 透明度按白底处理。局部位图、效果和箭头近似在 `degradations` 中说明。
- [x] Gateway。导出需要登录会话或未过期的签名游客 Cookie；任务复用 getJob 的用户、游客与管理员传输断言。图库与旧工作区的 resultId 只读当前账号。SDK 设置 `X-Tuyan-Figure-Export: 1`，Gateway 鉴权后为该 action 开放 20 MiB JSON；Core 同时校验内部传输；其他 action 沿用原限制。响应为 `Cache-Control: no-store`。分层文档上限 15 MiB / 256 层，栅格画布上限 8192 px 单边 / 24 MP，并发满返回 429。
- [x] Plot Worker / Figure Taxonomy。Worker 接受 `dpi / width_mm / height_mm / transparent / export_formats`，仍返回 `image_base64`，可从同一画布附加 `svg_base64 / pdf_base64 / eps_base64`。SVG 用 `data-tuyan-layer` 标记面板、坐标轴、数据、图例与标注。确定性绘图从 `figureData.options` 读取色板、标题、网格、数值、透明度、DPI、物理宽度与适用图型的方向、误差棒和显著性标注。柱图支持 `bar.v1` 分组、`bar.v2` 堆叠和 `bar.v4` 误差区间。自由 Python 绘图每个候选全程最多两次纯文本快修，正式评审轮次独立计算。
- [x] Web（本地验证，Phase 3B）。「出版级导出」对话框按需加载，支持 PDF / EPS / PPTX / TIFF / PNG / SVG；幅宽可选 85 mm、175 mm 或自定义 10–500 mm。PNG / TIFF 可选 300 或 600 DPI，PNG 可选白底或透明，PPTX 可选适配、16:9 或 4:3。结果版本依次按 `resultId`、`jobId + candidateId`、内联字节确定来源；任务画布和他山独立画布以 `layeredDocument` 导出。下载后列出 `degradations`。渠道记录中，除生产历史外，PNG 候选均可转换为白底 LZW TIFF。版本化离线图型目录仍把柱图变体标为 `unavailable`，本轮后端已验证的变体是 `bar.v1 / bar.v2 / bar.v4`。

## 2026-12-09 · 工作区读取、结果直链与缩略图（Phase 1A）

- [x] Core / Gateway。已登录账号可用 `GET /api/workspace/results/:id?delivery=url` 获取 `{delivery:"url",format,url,thumbUrl?,expiresAt,size}`。原图保留 PNG 或 SVG，签名有效期最多 300 秒，并受图片到期时间限制。`expiresAt` 为 ISO 时间，`size` 为原图字节数。没有 OSS 签名能力时返回 `{delivery:"inline",format,base64,size?}`。默认调用保留原有 `{resultId,format,base64}`。所有权、账号切换校验、删除可见性和 `Cache-Control: no-store` 继续生效。
- [x] Shared / Core。任务和历史的结果图、阶段图保留原图 `url`，可选 `thumbUrl` 为单独签名的限宽 640px WebP。SVG 保留矢量原图。`OSS_IMAGE_PROCESS_ENABLED=false` 可关闭缩略图，默认开启。共享 API 增加轻量 `journal-figure-content` 入口；健康读取缓存 3 秒，`fresh:true` 可强制刷新。
- [x] Gateway。公开 `modelRegistry` 按渠道缓存 30 秒的 JSON / gzip 表示，支持弱 ETag 与 `If-None-Match` 命中返回 304；主动刷新使对应渠道和汇总缓存失效。请求内复用会话查询，未变化的执行轮询跳过写入，工作区版本命中只读 revision，历史执行标识按页批量读取。
- [x] Core / Gateway。图片查询与物理清理解耦。启动时幂等建立账号历史游标、执行、删除标记、待清理材料、历史图片核对和旧工作区图片清理索引。
- [x] Web。已合入并验收直链 / inline 回退、缩略图回退、品牌图 WebP 压缩、首屏 JS 瘦身（750 kB / gzip 250 kB）与健康/鉴权请求去重。

## 2026-12-09 · 订阅档位与 Plus 多渠道模型契约（本地实现）

- [x] Shared。订阅目录按 Free、Plus、Pro、Max、Ultra 排序。Plus 沿用每月 39 元、2000 积分，后三档规划中。Plus 文本池仅包含百炼 `qwen4-max` 与 `qwen3.8-flash`（不含豆包大语言模型）；图像池包含方舟 `doubao-seedream-5-5-261028`（默认）、百炼 `qwen-image-3.0-pro` 与 `wan2.7-image-pro`。请求可选 `mainModel` 和 `imageModel`，报价以规范化的 `provider:modelId` 绑定模型。
- [x] Gateway。周期的 `planId` 使用档位名，历史会员周期按 `plus` 读取。目录返回 `plans`、`tierOrder`、`modelPool`。托管模式按启用模型检查 `PLUS_BAILIAN_API_KEY` 和 `PLUS_ARK_API_KEY`。定价文件可用 `enabledModels` 限制模型，并须覆盖默认预设。`modelTaskCaps` 以 SVG 的文本模型键或 PNG 的 `文本模型键|图片模型键` 覆盖对应的 `taskCaps[path]`，二者均按模式和操作给出单候选、单轮预留。未审核模板保持关闭。
- [x] Core。托管能力版本 2，按选定路由限制出站模型、密钥、分辨率和用量。按预留时的费率核对各渠道回执，缺少账单依据时保留预留。
- [x] Web（本地验证，公开入口仍关闭）。模型选择与五档展示见 2026-12-10 条目。托管模式的绘图设置按所选图片模型的 provider 读取画幅：Seedream 读方舟，Qwen / Wan 读百炼，不再固定查百炼。
- [ ] 小程序。接入模型选择和多档订阅展示。

## 2026-12-08 · 每周型号目录（未发布）

- [x] Shared / Core / Gateway。增加 9 个文本及多模态生文身份、两款百炼 Vidu i2.5 和两款 Kling V4。百炼 MiniMax M4 始终开启思考。Vidu 只传自定义像素尺寸或省略，普通 Kling 支持 2K/4K/8K，长图走网页设计场景并只传 1K/2K 分辨率。
- [x] Shared。硅基流动 `tencent/Hy4-preview` 移入退役表，旧预设保留原 ID。更新百炼 Qwen4-35B-A3B 规格及千帆 GLM-5.1/5.2 的同渠道替代 GLM-5.4。
- [x] Web / 小程序。验收型号卡、尺寸控件、下线提示与小程序包体。蚂蚁百灵 Ling-3.2-air 改用官方 "1M" 上下文写法，消除误报的规格不一致提示。百炼两款 Kling V4 开发方统一为 Kling AI。目录卡片标题遇到下线徽标时整体换行，不再在连字符处断开。

## 2026-12-08 · 杭州发布分片、镜像预拉与参考原图共享（已上线，杭州基线 `3a38c3e6`）

- [x] CI。步骤 ① 随 workflow 进入杭州发布分支立即生效；日常 PR 的 `ci.yml` 也同步采用相同四片分片策略并保留 `node` 聚合门禁。Web 与 Core 各四片，发布仍须通过全部分片、集成、构建契约与四个镜像门禁。手动发布、跳转站变化或无法确认基线时重发 Pages。
- [x] CI / 宿主协议。步骤 ②③ 已实现。可选 `prepull` 只写镜像缓存。图研 `status.referenceLibrary` 公布已校验的原图清单摘要与数量。缺少该字段时，上传原有两字段全量包。发布与回滚按实际变动重建服务，继续验收全部五个容器及两个网关。
- [x] 运维。已获单独授权并在四锁保护下备份旧脚本后原子安装 `package_web.py`、`registry_import.py`、`release.py`、`ci_receive.py`（逐字节核对 `origin/main` `953fc0bc` 摘要），只读 `status` 与 `retention.py` 预览通过；已完成实测发布（杭州基线 `3a38c3e6`，run `48078959694`）：四片测试、按改动重启与全服务验收通过并建立共享参考图库，后续摘要命中即启用硬链接去重（本次可选 `prepull` 因 core 代理拉取 180s 超时未命中缓存，正式 `deploy` 正常拉取完成）。

## 2026-12-08 · Plot Worker 并发限流与历史列表游标分页/轻投影（已上线，杭州基线 `53e21a70`）

- [x] Plot Worker：新增可选环境变量 `PLOT_WORKER_MAX_CONCURRENCY`（默认 `2`，范围 `1..8`）与 `PLOT_WORKER_QUEUE_TIMEOUT_SECONDS`（默认 `1.0`，范围 `0..30`）；满载或排队超时返回 HTTP 503 与 `Retry-After: 1`，`/health` 保持 200。
- [x] Core / Gateway：`userJobs` 与工作区历史接口新增可选 `(createdAt, _id)` 不透明游标 `cursor`（畸形游标返回 400）、响应附带 `nextCursor` 与 `hasMore`，并采用轻量列表投影（保留缩略图、阶段计数/阶段图与最近 10 条日志，完整记录走 `getJob`）；原有 `limit`/`offset` 行为完全兼容。
- [x] Shared (`packages/types`)：区分活跃提交端 `ActiveClientPlatform`（`web | miniprogram`）与历史可读端 `HistoricalClientPlatform`（保留 `PaperBananaClientPlatform` 兼容导出）；Core/Gateway 统一脱敏规则并校验 `sync-model-catalog.mjs --check` 无漂移。
- [x] Web（批次 7，随后续 Web 发布生效）：工作区历史同步与结果水合首页仍请求 `?offset=0`，之后优先按 `nextCursor` 以 `?cursor=` 翻页且不附带 `offset`；重复或不前进的游标、`hasMore: true` 但 `nextCursor: null` 及畸形游标视为分页异常（历史同步报 422，水合安全停止）。服务端未返回 `nextCursor` 时保留 `offset`/`nextOffset` 兼容回退。
- [x] 小程序：向后兼容现有 `limit`/`offset` 与列表字段，暂无需改动；后续按需切换 `cursor` 翻页。

## 2026-12-08 · Web 模型目录与思考配置压缩（已上线，杭州基线 `53e21a70`）

- [x] Web / Shared：模型目录和思考配置采用无损表编码。思考配置按渠道和型号索引，保留字段顺序、独立对象和原有首条匹配规则。

## 2026-12-08 · 任务读取所有权前置（已上线，杭州基线 `53e21a70`）

- [x] Gateway 只从会话和签名游客 Cookie 生成 `getJob` 主体断言。账号沿用 `x-paperbanana-auth-user-id`，游客使用 `x-paperbanana-guest-owner`，管理员代查另需管理员传输凭据和匹配的管理员 ID。
- [x] Core 在工作流对账、结果投影和 OSS 签名前核对所有者，缺少主体的 HTTP 请求返回 403。客户端接口沿用现有契约。

## 2026-12-08 · 杭州发布器移除香港镜像下载隧道（已安装宿主，杭州基线 `3a38c3e6`）

- [x] 杭州共享发布器仅直连下载 OpenAcad 的固定摘要 worker 镜像，下载限时 900 秒。图研的四个镜像继续使用既有的新加坡代理和直连策略。

## 2026-12-07 · 每周型号目录（已上线，杭州基线 `5816c373`）

- [x] Shared / Core：13 个退役身份、渠道级停服日期与替代，15 个可用接口身份及两份绘图尺寸契约。目录版本沿用 v43。
- [x] Web / Gateway / 小程序：同步目录、卡片及尺寸投影；旧预设不自动替换。不涉及部署、计费或真实推理。

## 2026-11-30 · 杭州发布镜像传输与 OCI 缓存清理（未安装）

- [x] 杭州发布器：图研可通过宿主 `registry-proxy.json` 选择新加坡 GHCR 下载通道。代理失败按镜像回退直连；导入和保留清理共用锁处理 Skopeo 临时文件。清理回执新增 `cache.removeTempCount`，CI 清理失败时新增 `retention.message`。
- [ ] 运维：单独获准后安装宿主脚本、配置 Squid 的杭州来源及两个精确域名，并在杭州预览保留清单。详见[杭州运维说明](deploy/hangzhou/README.md#镜像传输与失败状态)。

## 2026-11-30 · Kling Image 4.0 开放 8K 与精修清晰度显示（已上线，杭州基线 `5816c373`）

- [x] Shared / Core / Gateway。Runware 普通 Kling 的生成和参考图精修采用官方八比例 8K 像素表；TokenDance 普通 Kling 文生图提交 `settings.resolution=8k`。长图仍为 1K/2K。两个渠道均为 BYOK，图研不计积分；Runware 记录渠道回传的美元成本。
- [x] Web / 小程序。型号目录和清晰度选择器同步适用档位。显式清晰度 `auto` 在选择器与摘要中显示「自动」。Precise Edit 沿用源图尺寸，Web 的「沿用模型默认」继续使用独立空值。

## 2026-11-30 · 25 个新型号开放与绘图尺寸契约（已上线，杭州基线 `5816c373`）

- [x] Shared / Core。18 个文本型号和 7 个绘图型号按渠道和精确 API ID 开放。百炼 Kimi、Xing、Vidu 使用北京业务空间。Runware 两个 GPT 使用流式 Chat Completions。TokenDance 五个文本和三个绘图型号由 135 项目录快照及八份可重放详情页核对。
- [x] Core / Gateway。TokenDance 两条 Kling 异步接口分别提交与查询。Vidu 按官方分辨率、比例提交。Runware Precise Edit 只接受带源图的精修，继承原图尺寸。渠道调用失败沿用原任务处理。
- [x] Web / 小程序。同步输入、角色、尺寸和精修选项。撤回本草案的通用适配待核卡片。保存的下线型号继续提示“原型号已不可用，请重新选择”。

## 2026-11-30 · 模型下线与 Anthropic 最大输出（已上线，杭州基线 `5816c373`）

- [x] Shared / Core：11 个精确渠道型号移入退役表。13 个型号补登停服日期，5 个图片型号的已有日期接入下线公告。仅日期的公告在当日 UTC 00:00（北京时间 08:00）截止，千帆仍于北京时间 12 月 4 日零点截止。Gemini 2.5 Flash / Pro 按创始人决定于 12 月 1 日下线。
- [x] Gateway / Web / 小程序：旧预设保留原渠道和 ID，到期显示“原型号已不可用，请重新选择”。Anthropic 直连 7 张卡补为 128K、2 张卡补为 64K。MiniMax 直连三个 M2 / M2.1 型号因中外区共用身份、国内证据不足而保留。目录版本沿用 v43。

## 2026-11-25 · 图研杭州域名和香港机器退役准备

- [x] Web、账号与本地预览使用 `tuyansci.cn`。观猹 TokenDance 支持新站默认回调，保留第三方登记的 app_url 与 X-App-URL。
- [x] 杭州发布器支持成对移除 Core 的香港模型出口，保留杭州直连清单与新加坡出口。图研镜像使用杭州直拉；Google、GitHub 支持新加坡专用身份出口。未更改小程序或其他项目。
- [ ] 旧 API 入口停用前核对仍保存旧 URL 的客户端；旧 www 跳转与发信域名分别保留。

## 2026-11-24 · 百度千帆退役型号复核（已上线，杭州基线 `5816c373`）

- [x] Shared / Core：千帆 10 月 29 日退役的 8 个 ERNIE 型号和 11 月 23 日退役的 5 个 OCR、视觉及绘图型号已从目录移入退役表。原视觉默认型号 `ernie-5.0` 退役后，新配置须显式选择视觉型号。
- [x] Gateway / Web / 小程序：保留已保存的精确型号，并显示“原型号已不可用，请重新选择”。千帆 `deepseek-v4-flash-0731` 可选至北京时间 2026-12-04 零点，卡片显示“将下线 2026-12-04”。公告推荐 `deepseek-v4.1-flash-1017`，须由用户改选。

## 2026-11-24 · 过期型号复核（已上线，杭州基线 `5816c373`）

- [x] Shared / Core：依 11 月 24 日证据将 51 个精确渠道/型号移入退役表。方舟 `doubao-seed-2-0-pro-260215` 的截止时间改为 2027-01-22 14:00 UTC+8。TokenHub 原绘图默认型号已退役，新配置需显式选择。四个未核实的 TokenHub 身份沿用原记录。
- [x] Gateway / Web / 小程序：目录和公告同步，已保存引用保留原身份并提示改选。方舟第十批及 TokenHub Seedream Lite 的合并和部署须在北京时间 2026-11-24 14:00 以后。

## 2026-11-24 · 模型目录、转发公告与模型卡（已上线，杭州基线 `5816c373`）

- [x] Shared / Core：沿用 v43，移除 MiniMax 直连 M2.5、M2.7 及各自的 highspeed 型号。新增智谱 GLM-5.3-FlashX-Legal（文本和图片输入）与 fal GPT Image 2.6 Flare / Sunburst 文生图。两条 fal 路由复用已核实的尺寸限制，输出 PNG；智谱鉴权及模型权限失败返回中文提示。
- [x] Web / 小程序：展示现有规格、最大输出与带日期的下线标记。Gemini 2.5 Pro / Flash 的可选字段 `routingNotice` 含 `text` 与 `sourceUrl`，说明 12 月 1 日后的 Google 转发与计费；保留调用 ID。Gemini 3.1 Flash-Lite 通过现有截止机制登记 2027-05-07。
- [x] Gateway / 已保存配置：保留四个 MiniMax 原身份和厂商分组，提示重新选择；新增绑定与执行沿用 MODEL_UNAVAILABLE。其余渠道的同名型号保持原状态。

## 2026-11-24 · 公开科研 MCP 和 Skill 安装入口迁至 tuyansci.cn

- [x] 杭州入口 / Gateway：公开 MCP 使用 `https://tuyansci.cn/mcp`，旧 API 域名继续提供兼容。两个入口已验证握手、工具列表、知识清单和同一工作流调用；知识版本维持 1.2.1。
- [x] Web / Skill：接入口令、安装指南、Codex / OpenClaw / Hermes 示例和独立仓库分发模板改用新域名。Skill 索引为 `https://tuyansci.cn/.well-known/skills/index.json`。
- [ ] 既有第三方客户端：将已保存的 MCP 地址更新后重新连接。小程序、Core 和私有运营 MCP 无接口调整。

---

## 历史条目归档

2026-06 至 2026-11-18 的历史跨端条目已归档至 [docs/archive/sync/2026-06-to-11.md](docs/archive/sync/2026-06-to-11.md)。
