# SYNC.md — 跨端协调真相

本仓库的用户客户端只保留 `web`；后端与 Worker 由独立 AI 会话 / 开发者维护（`paperbanana-api` / `auth-gateway` / `plot-worker` / `ecosystem-worker` / `benchmark-worker`）。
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

## 2026-12-31 · 首版交付与托管任务进度

- [x] Core / Shared。新任务在入队快照中保存 `workflowRevision: 2`。已确认视觉能力的同渠道同型号主模型直接带图评审，快速和普通模式按明确图型优先匹配最多两张精确参考图，并与确定性编译器共用单次风格规划。旧任务按原快照恢复，预留上限、费率和核销规则保持不变。
- [x] Core / Web。需要评审的新生成任务可在 `candidateProgress[].draft` 提供 `version: 1`、`provisional`、文件 SHA-256、类型和文件引用。最终 `resultImages` 及评审记录保持原契约。同一文件转正，内容变化则保留首版与最终版。PNG 精修透传 `maxCriticRounds`，显式零轮直接交付。
- [x] Web / Gateway。复用已有任务归属校验与 SSE，断流恢复轮询，托管任务终态仍经原操作查询核销。工作区同步保留首版标志，版本切换由用户控制。

## 2026-12-31 · Global 管理员 Ultra 权益

- [x] Gateway。两站仅凭服务端 `ADMIN_USER_IDS` 赋予 Ultra，移出名单后按真实订阅解析。Global 开启 Creem 时，管理员托管使用独立的 `admin-pilot:<environment>:ultra` 自然月账本、本站费率与审核流程。既有操作按原账本查询，顾客钱包、门户和回调保持独立。国内模型范围不变。
- [x] Web。Global 依据目录中的 `canInspectAdmin` 与 `tier` 解锁设置。目录和账户均确认试点后才补领月额度，管理员不进入结账流程。

## 2026-12-31 · 会员默认绘图模型按费率选择

- [x] packages/api 与网关。国内 v8 的 Plus、Pro、Max 和 Global v7 的 Plus 在快速、均衡、极致模式默认使用 `bailian:qwen-image-3.5`。目录的 `imageModel` 返回当前 Plus 预设的裸型号。国内 v7 和 Global v3–v6 的对应预设仍为 Seedream 5.5。
- [x] Web 与 Core。工作区按目录显示并提交预设。Seedream 5.5、Wan 2.7 Image Pro 仍可手选，Global 高阶方案保留 GPT Image 2.6。显式选择、已签报价及操作重放保留原型号，费率文件和预设版本不变。

## 2026-12-31 · 国内管理员权益、矢量绘制进度与普通模式选型

- [x] Gateway。国内站仅按已验证会话的服务端管理员名单解析 Ultra 权益，供工作区配额、BYOK、导出及托管使用。直付开放时，管理员托管执行复用隔离的 Ultra 月度试点账本和操作编号，保留预留、核销、并发、暂停及对账约束。顾客订单和退款仍归直付账本，Global 继续按原会员与钱包校验。
- [x] Core / Shared。新 SVG 任务采用服务端提示版本 3，旧任务保留原调用标识。绘制前写入 `svg_rendering`，静态图标提示可降级，本地解析与渲染错误归为 `SVG_RENDER_FAILED`。TokenDance 对新版 SVG 请求设置进度和总时限，推理增量不进入成图，超时不重发。
- [x] Web。工作区识别管理员目录权益与历史 Ultra 的国内模型池，显示矢量绘制进度。普通模式按账号保存模型引用，旧选择仅在当前站点与模型库唯一匹配时恢复。

## 2026-12-31 · 会员托管模型池与费率

- [x] packages/api。国内 `plus-cn-20261231-v8.json` 启用 5 款文本、3 款绘图模型。新增 `bailian:deepseek-v4.1-flash`、`ark:kimi-k3-2-flash-261221`、`ark:doubao-seed-2-2-turbo-261215`，绘图改用 `bailian:qwen-image-3.5`。旧 `bailian:qwen-image-3.0-pro` 仅随历史费率开放和回放。三套预设及版本不变。
- [x] apps/auth-gateway。国内默认 v8，显式指定国内 v7 可继续报价。Global `plus-20261231-v7.json` 包含上述 8 款 Plus 模型、12 款 ZenMux 文本和 12 款 Runware 绘图模型，共 272 条路由。两站按 `PLUS_PRICING_FILE` 隔离，目录返回 `pricingVersion`，新费率的 Seedream UHD 上限为每张 520000 微元。
- [x] apps/paperbanana-api。托管方舟 Chat Completions 限定服务端路由及 POST，方舟与百炼 DeepSeek 共用推理和回答输出上限。方舟省略缓存用量时按零计，Qwen Image 3.5 拒绝 `negative_prompt`。
- [x] apps/web。订阅页按实时目录列出可选模型。国内工作区和套餐页支持国内 v7、v8 滚动切换，保留旧选择的原始型号。

## 2026-12-31 · 模型目录官方对账更新

- [x] Core / Shared。新增 12 个文本与多模态生文型号，包括六条渠道的 Kimi K3.2 Flash、Fireworks Nemotron、硅基流动 Hy、Novita Ling 和 Runware MiniMax、Amazon Ergo。原厂 Kimi 传内联图片并沿用默认采样。新增百炼、fal 和 Runware 共 5 个生图与编辑型号。百炼 Qwen Image 3.5 支持异步任务恢复，不传负向提示词。fal 的生成与编辑使用独立 ID，Runware 按各自的官方尺寸和参考图限制校验。
- [x] Web / Gateway。静态目录 1,021 项，可选 1,013 项。百灵 2 项、Novita 1 项、千帆 6 项转入停服记录，共 255 项。保留旧预设并提示重选。百炼 5 项和硅基流动 3 项分别增加 2027-01-01、2027-01-08 停服预告，预告总数仍为 70。沿用渠道可见范围、TokenDance 隔离规则及托管套餐配置。

## 2026-12-29 · 国内站图件下载标识

- [x] Shared / Gateway / Core。国内 `exportFigure` 和 `journalFigureExport` 的文件下载支持 `watermarkMode`。仅 PNG、JPEG、TIFF、SVG 及对应原图接受 `explicit`，Core 完成角标后回传同名模式，网关未收到确认则拒绝交付。`none` 或省略模式仍要求 `confirmedNoWatermark === true`，审计写入成功才返回，日志保留 186 天。两种模式均写入隐式标识，来源编号由服务端确定。国内 SVG 的 `review.deliveredSvgFileHash` 校验加标后的交付文件，`deliveredSvgHash` 仍对应版本源码与评审证据。
- [x] Web。国内结果快捷下载和图像出版导出默认带标识，原图沿用确认弹窗。Global 不发送国内标识参数，继续沿用原下载路径。

## 2026-12-28 · Global 订阅与账单门户

- [x] Shared / Gateway。Global 公开定价与 `/api/plus/catalog` 共用 `plus-global.mjs` 的五档美元月价（`priceUsd`）、额度和并发，返回 `creemCheckout`、`creemPortal`、`currency`、`billingCycle`，不下发国内支付能力。`/api/plus/account` 的 `membership` 提供 `planId`、`status`、`expiresAt`（秒）、`available`、`hasCreemCustomer` 和 `cancelAtPeriodEnd`。浏览不开户，余额暂不可读时为 `null`。
- [x] Gateway。登录与工作区校验后可 `POST /api/creem/portal` 取得 `portal_url`，暂停购买仍可管理已有账单。有效订阅禁止再次结账。验签后 `credits.granted` 接受 generation、空值或缺省桶名，须匹配同一环境的钱包与客户，仅去重记账通知。取消保留当期权益，过期事件不覆盖新周期。Core 审核及托管扣款契约保持不变。
- [x] Web / 部署模板。Global 套餐页接入结账、门户、积分余额刷新。回跳 `/?view=plus&billing=success` 只触发查询。Nginx 仅对回调路径新增地域跳转豁免，详见 [Global 配置](deploy/README-global.md)。国内站结账流程不变。

## 2026-12-28 · 国内版自有密钥与会员托管渠道分离

- [x] Shared / Gateway。国内版 BYOK 使用 `CN_BYOK_PROVIDERS` 的 16 条境内渠道，会员托管仍限百炼与方舟。网关校验显式路由、工作区解析结果和密钥渠道，百炼业务空间限北京，稀宇科技执行必须传 `providerRegions.minimax: 'cn'`，账号目录必须传 `region: 'cn'`。禁止自定义 API 与海外透明分层。
- [x] Core。国内网关对目录读取及原任务恢复标记 `domesticByok: true`。目录仅展示已适配的境内渠道，恢复时复核保存的路由。稀宇科技大陆请求使用 `api.minimaxi.com`。国内版方舟和观猹的已审核 API 主机固定直连，不依赖额外配置。国际版区域及共享模型目录不变。
- [x] Web。模型管理恢复境内渠道及已有连接，隐藏并保留其他地区的密钥和型号。观猹 TokenDance 复用独立渠道授权，不依赖观猹登录。同步套餐与隐私说明。

## 2026-12-28 · 模型目录周更新

- [x] Core / Shared。沿用 Chat Completions，新增百灵 `Ling-3.3-flash`、Fireworks `accounts/fireworks/models/hy4p1-flash`、TokenDance `hy4.1-flash` 与 `ling-3.2-flash`。四款均支持文本、图片输入和文本输出，仅 TokenDance 两款的渠道资料还列出视频输入。最大输出均未公布。百灵 3.3 不发送思考控制参数。
- [x] Web / Gateway。同步静态目录 1,013 项（可选 1,005 项），保留 70 条停服预告和 246 条历史移除记录。百灵 `Ling-3.0-flash` 改荐 `Ling-3.3-flash`，`Ling-3.0-flash-VL` 仍荐 `Ling-3.2-flash`，停服时间均为 2026-12-31 00:00（UTC+8）。本周无移除，保留原预设、渠道可见范围及 TokenDance 缺席隔离规则。

## 2026-12-27 · 订阅工作流权益 v1

- [x] Shared。独立入口 `@paperbanana/api/entitlements` 无外部依赖。推荐档为 Pro。Free、Plus、Pro 及以上分别支持 1/1、2/2、6/5 个候选与评审轮数。Pro、Max、Ultra 的工作流功能一致，托管模型仍按目录的 `minTier` 与原费率校验。
- [x] Gateway。两站 `GET /api/entitlements` 返回 `contractVersion`、`recommendedTier`、`tier` 和当前 `entitlements`。访客为 Free。工作区完整读取及保存返回当前档位与权益，未变化的轮询响应不变。`/api/plus/catalog`、`/plans` 返回全档权益表、`entitlementContractVersion`、推荐档和当前档位。`/account`、`/status`、`/summary` 返回会员及当前权益，沿用已有访问控制。
- [x] Gateway。有效付费周期内积分用尽仍保留 BYOK 权益，管理员身份不授予档位。新托管任务、BYOK 生成与精修、期刊预检、导出、拼版和工作区写入按档位校验。受限请求返回 HTTP 403、`businessCode: TIER_ENTITLEMENT_REQUIRED`、`feature`、`currentTier`、`requiredTier` 及 `requestState: not_sent`。原任务按快照结算，超限项目和任务保留，历史回填不占用新增权限。
- [x] Web。仅在工作区按需加载权益，未确认时按 Free 展示。接入升级引导、浏览器本地导出和图注核对、信息图模板及图标限制，保留旧稿并在降档后暂停应用受限配置。同步推荐方案、条款和定价说明。

## 2026-12-26 · Global 提示词审核与生成钱包

- [x] Gateway / Core。仅国际版允许开启 `CREEM_MODERATION_ENABLED` 或 `CREEM_CUSTOMER_CREDITS_ENABLED`。国际版 BYOK 和托管请求在接收任务前审核，Core 再审核衍生提示词。关闭审核、服务异常或证据缺失均停止生成。登录后可用 `POST /api/creem/moderation/check` 单独验证并取得 `moderation_id`。
- [x] Gateway。托管任务按报价从 Creem 的 generation 钱包扣一次，终态失败按原交易冲正。新增 `/api/creem/balance`、`/api/creem/checkout` 和验签回调 `/api/creem/webhook`。回调不增发积分。环境变量和公售开关见 [Global 配置](deploy/README-global.md)。
- [x] Web。英文服务条款明确禁止内容、自动审核与违规后果，隐私政策及退款规则同步。国内版条款和结算不变。

## 2026-12-25 · 国内站 Plus 账号访问范围

- [x] Gateway。在 `PLUS_ADMIN_ONLY=true` 下，可选 `PLUS_BETA_USER_IDS=` 按 Better Auth 用户 ID 开放本人 Plus 功能。默认留空，国际站和管理员赠送模式忽略该项。管理员身份、后台权限、购买开关与权益校验保持独立。
- [x] Gateway。国内站新增受保护的 `GET /api/plus/plans`（与 `/catalog` 同结构）、`/api/plus/status` 和 `/api/plus/summary`（与 `/account` 同结构）。沿用会话及 `X-Workspace-Account` 校验。公开目录仍可读。
- [x] Web。沿用 `/api/plus/catalog` 的 `canManage`、`canPurchase`、`canExecute` 和 `/api/plus/account`，不向客户端下发名单。Core 和 Worker 无需改动。

## 2026-12-25 · 中国大陆站订阅、渠道与原图下载

- [x] API / Gateway：国内版仅售 Plus、Pro、Max，单次 30 个自然日，按订单快照授予积分与并发。新托管任务限定百炼与方舟五个模型，显式指定的 `PLUS_PRICING_FILE` 须匹配 `plus-cn-20261225-v7`。历史订单和旧费率仍按原快照回放。
- [x] Gateway / Web：国内 BYOK 仅开放百炼中国内地与方舟，国内登录渠道为手机、邮箱、微信和 GitHub。仅国际版可开通 Creem 提示词审核，国内站误开时拒绝启动，防止提示词出境。保留国际版原有登录和模型配置，切换版本不清除已保存的连接。
- [x] Core / Gateway：国内生成 PNG、JPEG 和导出文件保留 AIGC 标识。`exportFigure` 支持已登录用户下载 `original`。位图导出及 `journalFigureExport` 下载要求 `confirmedNoWatermark: true`。网关核对身份，成功写入独立 `downloadAuditLogs` 后才返回文件。按创建时间保留 186 天，账号注销不清除。
- [x] Web：同步国内三份条款与订阅版本，原图、期刊和批量下载接入确认及审计。国际版继续独立构建英文条款。

## 2026-12-25 · Global 美元价目表与托管绘图审核

- [x] Web。仅 `VITE_SITE_EDITION=global` 构建发布 `/pricing.html` 和 `/billing-refund-policy.html`，可匿名访问。美元套餐与国内人民币目录隔离，未开启国际收款或发放权益。
- [x] Gateway。默认关闭审核。`CREEM_MODERATION_ENABLED=true` 要求 `CREEM_API_KEY`，可配置 HTTPS `CREEM_API_BASE_URL`（默认 `https://api.creem.io/v1`）及 `CREEM_MODERATION_TIMEOUT_MS`（100–30000，默认 8000）。托管绘图、精修及 SVG 局部编辑在预留积分前审核，拒绝或标记返回 400 `PROMPT_MODERATION_BLOCKED`，异常返回 503 `PROMPT_MODERATION_UNAVAILABLE`。通过后在操作中记录 `moderationId`、`moderationDecision`，扣费流水保留审核编号。
- [x] Core。沿用原托管执行契约，BYOK、文本优化和模拟执行不调用审核接口。

## 2026-12-25 · Global 站点与认证来源

- [x] Shared / Core。新增 `SITE_EDITION=cn|global` 与可选 HTTPS 来源 `PUBLIC_SITE_ORIGIN`，默认国内。Core 使用部署来源校验回调。模型供应商、密钥范围和计费契约不变。
- [x] Gateway。`GET /api/site` 只返回 `siteEdition`、`publicSiteOrigin` 和布尔型 `authMethods`。邮箱链接、默认 CORS、MCP 与支付回调使用配置来源。国际版仅提供邮箱及已配置的 Google、GitHub，关闭国内支付与新购，保留管理员试点。
- [x] Web。`VITE_SITE_EDITION=global` 或国际域名启用英文工作区，登录仍以各提供方状态为准。`build:global` 隔离静态页并检查构建产物。默认国内版保留中文及原有备案展示条件。

## 2026-12-25 · 科研图示 Skill v2 与只读知识 1.3.0

- [x] 共享知识新增 `tuyan://palettes/semantic/v1` 和 `tuyan://journals/style-cards/v1`，纳入资源哈希和离线快照。12 张风格卡按角色引用同一色板目录和许可来源。归档期刊规则不变。
- [x] 网关保留 `knowledgeMajor: 1`。`tuyan.get_workflow_bundle` 仍只接受 `operation`、`visualCategory`、`outputFormat`、`locale`、`knowledgeMajor`，拒绝附加字段。项目锁定、图注与正文核对仅在本地执行。
- [x] Web 发布清单包含 15 个文件和各自的 SHA-256。接入弹窗提供五种客户端命令，信息图新草稿可继承论文项目的分类色板。独立 Skill 和 MCP 导出由主仓库同步脚本生成。

## 2026-12-25 · 论文项目视觉配置与对象配色锁定

- [x] 共享契约沿用工作区版本 1。项目可选 `visualProfile`，图件可用 `customVisualProfile` 退出继承。按用途校验五类色板 ID、字号、线宽及最多 24 个名称唯一的对象绑定。保留旧色板与未传配置时的策略摘要。
- [x] Web 支持按期刊填充和可选批量同步。已删除及自定义图件跳过同步，已开始的任务保留输入快照。PNG、SVG 创建与精修请求可携带 `projectVisualProfile` 和 `projectFontFamily`。
- [x] 网关与 Core 校验可选配置，生成和精修上下文保留视觉锁定。绘图参数依次采用显式选项、项目设置和期刊默认值，绘图脚本可读取语义色板和对象绑定。
## 2026-12-25 · 托管订阅预设与 v6 价目表（未发布）

- [x] Shared / Web。Pro 的快速、均衡、极致依次使用 Gemini Helium、Claude Sonnet 5.6、Claude Opus 5.6。Max 和 Ultra 使用 Sonnet 5.6、Opus 5.6、Fable 5.2。Plus、图片模型、四档价格和积分不变。Web 沿用网关目录，离线选择器排除退役型号。
- [x] Gateway / Core。`plus-20261225-v6` 启用 29 个型号，保留原任务上限。旧报价与操作按绑定版本核对型号，v3–v5 保留原预设，Patch 支持 v4–v6。ZenMux 仅发送标准 Chat 字段，Helium 的输出下限为 2048，Claude 5.6 为 4096，沿用自适应思考默认值。
- [ ] 发布时将网关 `PLUS_PRICING_FILE` 切换到 `/app/apps/auth-gateway/billing/plus-20261225-v6.json`。切换前核实上游留存要求，实际回执及长推理输出仍待单独授权验证。

## 2026-12-25 · 直付退款、重新购买与托管模型结算

- [x] Gateway。退款审批遇到已验签的明确零出款拒绝时返回 `409 PLUS_REFUND_PROVIDER_REJECTED` 和受控的 `providerSubCode`、`providerSubMsg`，保留原退款号并要求重新预览。恢复 `submitting` 先查原单，`processing` 只查不付。直付周期退款确认、可用和预留积分均为零后允许重新购买。
- [x] Core / Gateway。首次推理被明确拒绝授权且没有其他用量或未决调用时，返回 `requestState=not_sent` 和完整的 `plusUsage.confirmedUnbilled` 证据。网关按原任务释放预留。先前回执按实结算，未决调用保留预留。
- [x] Gateway / Core。可选 `PLUS_BAILIAN_WORKSPACE_ID`、`PLUS_BAILIAN_REGION` 仅用于托管百炼。网关核对 `plusBailianWorkspacePrepared` 后传入内部 `plusBilling.bailianWorkspace`，文本、绘图和原任务查询保持同一工作空间。详见[直付与对账](docs/billing/direct-pay.md)。
- [x] Web。沿用现有已退款状态和购买入口，无需修改客户端或用户自备密钥路由。

## 2026-12-25 · 模型目录专项更新

- [x] Shared / Core。新增 7 个文本与视觉理解型号、7 个绘图型号。Claude 5.6 直连及 Runware Messages 仅开放思考强度，默认 medium。阶跃 DeepSeek V4.1 Flash 接入文本与图片。硅基流动 SenseNova 使用 images 数组，MOSS-Image 仅文生图。Ideogram 和 fal 按各自尺寸、参考图及编辑端点提交。
- [x] Web / Gateway。同步型号卡片、尺寸、思考选项与开发方。TokenHub deepseek-v4-flash-0731 保留历史预设并提示重新选择，hy4-flash 更名为 Hy4.1 Flash。新增硅基流动 6 条、蚂蚁百灵 2 条停服预告，更新 Claude Opus 4.5 替代建议。TokenDance seed-2.0-code 缺席期间暂停调用，保留历史记录。会员池与计费不变。

## 2026-12-24 · 可编辑科研信息图与离线图标

- [x] Shared / Core。24 × 24 科研图标由 16 个扩至 126 个，保留原 ID、占位符语法和单图 128 次展开上限。工作流只引用 ID，图形与许可来源单独存放。
- [x] Web。工作台与参考图库接入 AntV 信息图工作室，提供 6 类 12 套中文模板。两处编辑器共用 162 个离线图标。SVG 根属性 `data-tuyan-infographic` 保存 URI 编码的 v1 模板、配色与字段，沿用矢量精修、任务保存和期刊预检。无需新增网关接口。

## 2026-12-24 · 会员直付、积分预留与对账

- [x] Shared / Core。保留 v5 四档价格、积分及并发。准入拒绝回传 `operationKey` 与 `requestState: not_sent`，已受理或结果不明时保留预留。托管任务通过网关恢复或结束。全局并发可配置至 64，默认单账号 5、已认证 IP 40。
- [x] Gateway。开放访客读 `/api/plus/catalog`，返回 `capabilities` 和 `termsVersion`。新增订单、回调、管理员核对与退款审批。周期记录来源、实付分和发放积分。默认 `PLUS_ADMIN_ONLY=true`、`PLUS_NEW_PURCHASES_ENABLED=false`。直付开关 `PLUS_ALIPAY_ENABLED`、`PLUS_WECHATPAY_ENABLED` 及配套校验见[操作说明](docs/billing/direct-pay.md)。
- [x] Web。按服务端权限展示套餐与任务入口，用户确认 `acceptedTermsVersion` 后创建订单。订单、预留和流水分开，零实付周期无现金退款入口。

## 2026-12-24 · 图库筛选与任务状态读取

- [x] Shared / Core。论文参考按主图和子图索引中文检索词，领域与图型计数互相联动，保留零覆盖图型和原有分页字段。TokenDance 巡检仅隔离未收录且缺少协议声明的新条目。
- [x] SDK / Web。图库沿用扁平分页和每批最多 6 个 ID 的精确查询。任务流等待 45 秒无数据后回退查询，后台标签暂停轮询。无需网关或存储迁移。

## 2026-12-21 · 模型目录周更

- [x] Core / Shared。新增 28 个文本或多模态转文本型号和 9 个图像型号，更新 Ark、TokenHub、MiniMax、DeepSeek 的 5 张能力卡。同步输入输出、思考档位、图像尺寸和参考图请求。Gemini Helium 支持五档思考，Runware GLM 5.4 始终开启推理。
- [x] Gateway / Shared。34 个停用型号移入移除记录，静态目录 993 → 996，可选 985 → 988，移除记录 211 → 245。默认值和 Plus 托管池均不引用本批停用型号。TokenDance 的 seed-2.2-turbo 尚无协议声明，继续排除。
- [x] Web。同步目录、开发方和尺寸选项。未指定清晰度时，生成和编辑均从共享契约读取渠道默认值。fal Muse Image 2 的自动档使用等值整数比例。历史预设保留原 ID 并提示「原型号已不可用，请重新选择」。仅 Gemini 4 Argon 提示同渠道的 Gemini 4 Carbon，Together Beam 1.0 提示同渠道的 Inkling 2 Small，均由用户自行改选。

## 2026-12-17 · Web 成为唯一维护的用户客户端

- [x] Web。移除微信小程序源码、扫码入口、导航、搜索和路由。网站微信登录保持独立。
- [x] Shared / CI。移除专属依赖、包体预算和编译目标。模型目录、思考配置、参考图、工作流、卡片及 Agent 知识仍须通过 `pnpm run sync:check`。历史卡片测试用冻结展示数据复原旧审计，Web 仍从当前源码渲染。
- [x] Core / Gateway / Types。`ActiveClientPlatform` 仅为 `web`。`HistoricalClientPlatform` 与 `PaperBananaClientPlatform` 继续包含 `miniprogram` 和历史桌面、移动平台。保留原有 `clientPlatform` / `client_platform` 读写兼容、历史来源标签和旧版 API，不改写存量记录，无数据库迁移。

以下为当时的契约与验收记录。旧条目中小程序的同步、测试、接入和发布要求均已终止。

## 2026-12-16 · Benchmark v3 双赛道与独立盲审（本地）

- [x] Shared。身份为 `pb-scientific-figure-v3`、`triad-independent-blind-review-v3`、`schemaVersion=3`。30 个题位含 22 公开与 8 外置承诺，另有 4+2 固定复测只计稳定性。图像综合按生成 70% 与编辑 30% 加权，仅双能力参评。代码榜按 Python、ELK、原生 SVG、SVG Patch 各 25%。按题型启用评分轴。每项确定性红线或三审中至少两家确认同类同位置错误时，相关轴最多 4 分，该题有效分为零。单票进入复核队列。OpenAI 2.6 Flare / Sunburst 在尺寸目录映射到 `gpt2`，产品端维持未启用。
- [x] Worker。独立命令 `pnpm --filter @paperbanana/benchmark-worker v3 --<阶段> <外置目录>`。阶段为 `preflight`、`run`、`evaluate-l0`、`export-blind-packs`、`import-reviews`（追加各审稿文件）、`build-release`。凭据、题目正文、扰动种子、盲审映射及原始响应均留在公开仓库外。预检仅查目录，不证明推理可用。执行默认关闭。见 [离线运行说明](apps/benchmark-worker/src/v3/README.md)。
- [x] Core / Gateway。沿用 `benchmarkLeaderboard`、`benchmarkModelProfile`、`benchmarkMethodology`、`benchmarkCaseEvidence`，网关透传。可选 `suiteVersion: 'v3' | 'v2'`、`track: 'image_generation' | 'image_edit' | 'image_combined' | 'vector_code'`、`lane: '2K-standard' | '1K-economy'`、`includeRetired: boolean`。默认查 v3 生成主榜，代码榜响应 lane 为 `text-code`。优先读取 `TUYAN_V3_RELEASE_FILE` 指向的发布 JSON 及同级 `evidence/`，仅配置文件也可独立提供四个只读接口。可用 `TUYAN_V3_RELEASE_HASH` 固定哈希。配置旧库时，发布缺失或显式 v2 走历史接口，读取异常或校验失败直接报错。v2.5 原始哈希不变，目录已下线的型号标 `catalogLifecycle: 'retired'`，运营撤榜独立隐藏。
  - [x] Core OSS。未指定本地文件时复用杭州 Benchmark 桶，默认读取 `bench/scientific-v3/active/v3-release.json`（可选 `TUYAN_V3_RELEASE_OSS_KEY`）。每 60 秒按需复查，缺失缓存 30 秒。公开图校验 `bench/scientific-v3/evidence/<sha256>.png` 元数据后签发 15 分钟有效的 HTTPS URL，私有题不读取、不签名。
- [x] Web（Claude Opus 5.5）与小程序源码。按响应 `schemaVersion===3` 分流。榜单读 `release.models[]` 的 `profileId / family / exactModel / route / config / tierLane / lifecycle / overallRank / usableRate / usableMeanScore / effectiveScore / ci95 / differenceVsLeaderCI95 / repeatStability / cost / medianElapsedMs`。比例为 0–1，两项区间分别是本模型得分和本模型减榜首分差的 95% Bootstrap 区间（两元素数组），缺失成本及无可用样本均值显示未知。评审费用单列 `release.reviewProjectCostUsd`。区分 `rawSampleCount`（含复测）、`sampleCount`（主试次）、`visibleSampleCount`（公开主试次）。详情按 `profileId` 或 `modelId + provider` 并传同赛道与档位，读 `profile.cases / evidence` 全题位，私有项 `redacted: true`，公开图 `imageUrl` 为 OSS 签名 HTTPS URL、本地 PNG data URL 或 null。方法页读 `suite.cases / scoring / methodology.diagnostics`，私有题只展示承诺。证据页传 `caseId / cursor? / limit?`，读 `items / nextCursor / releaseHash`，跨版本、题号或筛选条件游标返回 409 后重置。退市默认隐藏，可按开关显示，撤榜始终隐藏。
  - 已实现（本地）。默认请求不带新字段，无 v3 发布时无缝渲染 v2.5；「v3 / v2.5 历史」切换以 `?suite=v2` 显式发 `suiteVersion: 'v2'`，维度页与 v2.5 题目页固定 v2，旧模型链接遇 v3 404 自动改查 v2。主榜采用 Arena 风格总览（四赛道 Top 5 卡片 + 分赛道独立的图像模型 / 矢量与代码总排名）、品牌 Logo、四赛道全榜、2K / 1K 档位、顶部「列表 | 帕累托」切换、厂商筛选与 2–4 模型并排对比；v3 公共 DOM 隐藏内部哈希与评审内部标识，使用可读 `provider/model` 详情链接；私有题只展示计分计数与方法承诺；游标 409 或 `releaseHash` 变化自动重置重载。v3 帕累托排除未知价格/耗时与零可用样本，v2.5 帕累托默认剔除 `catalogLifecycle: 'retired'` 并标“已归档”。在架模型的“试用”仅定位工作台目录，不触发生成。小程序无榜单引用，源码无需改动。
  - 共享客户端：`@paperbanana/api` 的 `benchmarkLeaderboardRequest / benchmarkMethodologyRequest / benchmarkCaseEvidenceRequest` 已补齐 `suiteVersion / track / lane / includeRetired` 可选透传（未传时不附带新字段，保持 v2.5 兼容）；`packages/api/src/jobs.test.js` 全绿。
  - 首屏包体：工作台 JS 747.54 kB（gzip 252.96 kB），CSS 112.50 kB（gzip 23.83 kB）；排行榜 JS 982.98 kB（gzip 286.49 kB，上限 287.00 kB），CSS 177.67 kB（gzip 36.13 kB，上限 39.70 kB）。证据、对比、帕累托与方法页按需加载。
  - 本地验证：Core test 1881 项（check + build）、Web test 1943 项（含 build 包体预算）、Worker test 219 项（check）、benchmark-core 71 项、小程序 check 与 222 项测试、sync 四项检查、部署脚本 103 项、仓库范围与客户端平台契约 9 项均通过。

## 2026-12-15 · 托管矢量绘图、出版色板与期刊规则合并（本地）

- [x] Shared / Gateway / Core。Patch 当前使用 `plus-20261214-v5`，兼容 `plus-20261211-v4` 滚动升级与历史回放，拒绝 v3 及更早版本。新报价和 Patch 在 v5 与模拟模式下均拒绝已退役的 6.2。Max / Ultra 可在报价或 Patch 顶层用 `mainModel` 选择 6.3，按原报价与原操作绑定的价目表结算。
- [x] Shared / Core / Worker。任务级选刊、版本派生和源码限额并存。显式统计图参数优先于项目字体和期刊建议。导出同时支持期刊报告、原生像素保留和显式拉伸，保留原生像素时不能要求拉伸。预检返回当前阶段和生产目标建议，并应用真实字体度量。
- [x] Knowledge / 小程序。知识快照同步 v14 与矢量规则。小程序保持源码同步，未恢复独立发布。
- [x] Web。合并工作区和编辑器时统一使用轻量色板导出，保留任务选刊、版本派生和源码字段。按网关目录显示可用型号，提交完整报价与原工作区，Patch 重查复用原 key（对预留前 `PLUS_MODEL_NOT_AVAILABLE` / `PLUS_UNSUPPORTED_MODEL` 拒绝则清理无效编号提示改选）。区分预检阶段建议与硬性错误，展示导出报告与降级提示；首屏 JS 748.38 kB（gzip 253.34 kB）。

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

## 2026-12-14 · 矢量绘图 P2 编译器、拼版、轻量重编译、表格直出与结构化 Patch

- [x] Shared。按需 `import('@paperbanana/api/figure-p2')`，导出 `composeFigurePanels`、`compileVectorDsl`、`renderMappedPlot`、`patchSvgElements`、`patchSvgElementsPlus` 及各自的 `Request` 后缀别名。参数为 `(apiBase, payload, {signal?, accountId?})`，托管入口必传账号。工作区仍为 schema 1，版本可选保存 `vectorEngineUsed`、`vectorInputSyntax: "mermaid"` 与只读 `sourceCode: {language, content, filename?}`。language 仅 `python | dot | mermaid | smiles | elk-json`，文件名须为单一文件名，content 最多 48 KiB UTF-8，工作区合计 2,000,000 字节。超限时客户端保留本地下载并省略同步源码。在线表格路径验证了 `bar.v1/v2/v4`，离线知识包不承诺执行。
- [x] Gateway。前四个同名 action 走 `POST /paperbanana-api`，带 `X-Tuyan-Figure-Export: 1`、会话或已签名游客身份，限制 20 MiB 并返回 `no-store`。账号请求建议带 `X-Workspace-Account`，身份不符返回 409。每身份每 60 秒拼版 10 次、重编译 12 次、列映射 6 次、无模型 Patch 30 次，超限 429 带 `Retry-After`。成功响应均含 `code: 0`。这些本地动作不接受模型路由或托管计费指令。
- [x] Core。smart-v2 结构图 `causal_dag | system_architecture | neural_architecture | dataflow | mechanism | workflow | state_transition` 的扩展 ELK 路径按方向生成 8 或 10 个候选，共用 6 秒求解预算、真实字体度量和 `figureStyle`，不增加模型请求。保留严格拓扑校验。因果环报 `CAUSAL_DAG_CYCLE`。阶段及结果的 `layoutEvidence` 含 `candidateCount, winningStrategy, score, passed, candidates, target, measurement, budgetMs`，未通过时需提示人工复核。
- [x] Core。拼版传 `{layout, panels, widthMm?, labelStyle?, independentScales?, sharedLegend?, replaceIndex?, replacement?, projectId?}`。版式 `1x2 | 2x1 | 2x2 | 2x3 | 1+2 | 2+1`，2 张起且不超过版式容量。宽 10–500 mm，默认 175。标号 `lower | upper | paren`，默认小写。坐标说明默认独立，默认不共享图例，仅标注，原始刻度和单位保持不变。每项传本人的 `resultId`（需登录）、`jobId + candidateId` 或内联 `svg` / `pngBase64`（静态 PNG、JPEG、WebP），替换位置从 0 起。返回 `{svg, composition, warnings, degradations}`，`composition.kind` 为 `vector | mixed | raster`，各面板记录位置及哈希，位图按实际印刷宽度给出 `effectiveDpi`，低于 300 时告警。
- [x] Core。重编译传 `{engine, content, figureStyle?, figureTypeId?}`，仅 `elk | elk-json | graphviz | dot | smiles` 和兼容输入 `mermaid`（走 ELK）。源码最多 48,000 字节、500 行，独立 Worker 6 秒、160 MiB。返回 `{svg, vectorEngineUsed, vectorInputSyntax?, sourceCode, layeredDocument?, layoutEvidence?, warnings}`。错误含 `businessCode` 及可定位的 `line`，SDK 读取 `error.details.line`。Python 和 TikZ 均拒绝执行，分别报 400 `PYTHON_RECOMPILE_UNAVAILABLE`、`TIKZ_UNAVAILABLE`。
- [x] Core。列映射传 `{table, mapping}` 或 `{materialFileId, sheet?, mapping}`，表格可为行对象数组或 `{headers | columns, rows}`。仅允许本人有效材料 CSV、TSV、JSON、XLSX。mapping 必填 `figureTypeId: bar | line | scatter | boxplot | violin | heatmap`、`xColumn, yColumn`，可选 `groupColumn, errorBars: none | sd | se | ci95, orientation, trendline, showR2, palette, widthMm, dpi, showGrid, showValues, transparent, title, subtitle, xLabel, yLabel`。服务端固定程序交绘图 Worker，校验同源哈希后返回 `{svg, pngBase64, vectorEngineUsed: "plot", summary, sourceCode, warnings}`。Python 源码只供复制下载。
- [x] Core / Gateway。Patch 传 `{svg, operations, targetIds?}` 直接执行零费结构化编辑。AI 模式传 `{svg, targetIds, instruction, previewPngBase64?, neighborSummaries?}` 并沿用 BYOK / TokenDance 凭据。预览为原始静态 PNG Base64，最多 2 MiB、每边 1024 px。邻域最多 64 个 `{id, bbox:{x,y,width,height}, tag?, text?}`。模型可返回 operations 或受控 replacements，校验选区、锁定和完整 SVG 预渲染后返回 `{mode, svg, patchedIds, appliedOps?, summary, warnings}`，`appliedOps` 是操作数。
- [x] Gateway / Core。托管 AI Patch 独立走 `POST /api/plus/patch`，账号会话、`X-Workspace-Account`、AI 参数和幂等 `key` 必填，可选 `mode, mainModel`，不传凭据或 operations。要求 Core `plusPatchPrepared`，按 v5 价目表（兼容 v4 过渡与历史回放）单步预留、按回执实结、确认未发送则释放，回执不明保留预留并用同一 key 查询，参数冲突 409。成功另带 `actualCredits, membership, simulation`。模拟模式返回 `mode: "simulation"`，无修改图。
- [x] 小程序。无新增 UI 或发布要求，旧任务和工作区快照继续兼容。
- [x] Web。四个工具与 SDK 按需加载。论文拼版支持跨任务替换、有效 DPI 提示与大图出版导出，表格列映射可零模型费直出或转 AI。ELK JSON、DOT、SMILES 重编译另存候选，Mermaid、Python 只读，源码按单条 48 KiB 与工作区 2 MB 限额同步，超限保留本机。展示布局证据与限流提示。快捷操作和 AI 精修先对比，校验版本与保护状态后可一步撤销，Plus 同编号重试并更新积分。

## 2026-12-14 · 矢量绘图 P1 字体度量、设计系统、逻辑身份与 Plus 矢量策略

- [x] Shared。请求可带 `figureStyle: { stylePreset, palette, widthMm, minFontPt, minStrokePt }`，各字段均可选。主题取 `journal | mechanism | architecture | grayscale`，色板取 `PUBLICATION_PALETTES` 的 ID。共享包 `figure-taxonomy` 导出 `resolveFigureStyle`、`figureStyleForRequest`、`FIGURE_STYLE_PRESETS`、`FIGURE_NODE_ROLES`、`FIGURE_ARROW_KINDS` 与静态科研符号注册表。类型包导出 `FigureStyle` 和 `FigureStyleToken`。Token 默认期刊主题、图研色板、85 mm、6 pt 与 0.25 pt。旧请求没有指定物理宽度时，排版仍遵守原像素下限。请显式传入所选栏宽，如 85、120 或 175 mm。
- [x] Core。预览、度量和导出共用七个锁定字体文件。支持字重 400、600、700、bold 和 Latin italic。PDF 的中文斜体及数学字体缺少的字形样式会在 `degradations` 标明。严格拓扑和扩展 ELK 按最终栏目或分面宽度排版，无法达到目标时返回可读性诊断。自动放大字号后新增的碰撞提示见 `afterSummary.textOverlapWarnings` 和检查项 `publication-text-overlap`。
- [x] Core。拓扑状态 `role` 与设计角色 `semanticRole` 分开，后者可选 `input | module | frozen | trainable | output | decision | container | database | stack`。边接受 `arrowKind: arrow | bidirectional | inhibition | reversible` 和布尔 `dashed`。保留原始 `sourceRef`、几何及关系审计。以 `data-tuyan-layer` 分开背景、形状、连接器、节点文字和注释。跨层按 `data-tuyan-node` 关联 `data-tuyan-part="shape|label"`，按 `data-tuyan-edge` 关联 `shaft|return|label`；连接器另带 `data-tuyan-from`、`data-tuyan-to`、`data-tuyan-arrow-kind`。可逆边有两条关联路径，保留本地 `defs/marker` 与端点引用。组合图按面板同步加前缀。
- [x] Core。LLM-SVG 上下文包含执行主题、逻辑身份和可用科研符号。空组如 `<g data-tuyan-icon-ref="dna" transform="translate(24 16) scale(2)"/>` 仅按白名单展开为静态矢量。SMILES 支持 `A > 上方条件 | 下方条件 > B > 条件 > C` 及多行反应，保留单分子、旧式单步和试剂结构。
- [x] Gateway / Core。仅新建 Plus 托管 SVG 可在报价、预留共用的 `workspace.request` 内选 `generationPath: "smart-v2"`，配 `vectorEngine: auto | plot | elk | smiles | llm-svg | graphviz`、`figureStyle` 和 `figureData.options`。统计图使用本人上传的 `materialFiles`，重复给出的色板及栏宽须一致。默认使用套餐预设。Max / Ultra 的报价顶层可选经网关校验的 Astra。服务端固化 `plusVectorStrategyVersion: 1` 和策略摘要，按 v5 价目表（兼容 v4 过渡与历史回放）核对原预算。提交沿用整份报价和工作区，修改参数须重新报价。禁止在 `workspace.request` 注入模型或路由，禁用 Recraft 和额外隐式纠错。历史托管任务沿用持久化的 `model-v1`、原提示协议和预算。
- [x] 小程序。本轮不改变默认请求和发布状态，旧任务保持兼容。
- [x] Web（本地验证）。按上述结构传递主题风格卡、公共色板和栏宽，展示可读性、新增文字碰撞及导出降级信息。编辑器通过派生索引按逻辑 ID 联动节点、标签、装饰和连接器，支持 4 侧锚点吸附正交连接、4 类科研语义箭头、多行/上下标/粗斜体富文本、跨画布复制粘贴与格式刷、实时印刷等效 pt 提示以及恢复草稿与里程碑版本分离，保留独立绘制层、双路径与本地 marker。Plus 仅对新建 SVG 启用六引擎白名单策略，报价和提交共用同一工作区快照，参数变化重新报价，恢复历史任务不补写策略。首屏 JS 766.07 kB（gzip 258.22 kB），18 个新模块均按需懒加载。

## 2026-12-14 · 矢量绘图 P0 契约与可信度修复

- [x] Shared。出版色板以 `@paperbanana/api/publication-palettes` 的 `PUBLICATION_PALETTES` 为准，figure-taxonomy 复用同一数组，每项为 `{id,label,name,colors}`。`normalizePublicationPaletteId` 和 `getPublicationPalette` 接受 `okabe-ito` / `okabe_ito` 等拼写，规范 ID 用下划线，未知值在 figure-taxonomy 返回 `null`，轻量 API 返回 `undefined`。工作区 schema 仍为 1。同一任务下新 SVG 候选的首版本可用 `parentId: null` 和 `derivedFromVersionId` 引用已有 PNG 或 SVG 版本，`origin` 记录拆层或生态画布等来源。后续版本沿用本格式 `parentId`，拒绝跨任务、悬空或循环派生。旧快照无需迁移。
- [x] Core。`smart-v2` 的显式引擎和非表格源码优先于表格附件。冲突在调用前返回 `VECTOR_ENGINE_CONFLICT`。TikZ 已停用，旧请求返回 `TIKZ_UNAVAILABLE` 和迁移提示。Mermaid 仅兼容基础流程、状态、实体关系和顺序语法，经 ELK 布局，交付 `vectorEngineUsed: 'elk'`、`vectorInputSyntax: 'mermaid'` 和原始 `sourceCode.language: 'mermaid'`。严格拓扑的 `elk-json` 保留节点形状、方向和关系，重新编译时重新布局。
- [x] Core / Plot Worker。材料统计图保留所选图型和 `figureData.options`，出版主题及物理尺寸进入自由绘图流程，返回的 Python 与实际执行源码一致。容量不足返回 `PLOT_WORKER_BUSY`，不交给模型改代码。通用 LLM-SVG 路径恢复箭头像素核对及数值评审。语义图层使用根 SVG 的直接子组 `<g data-tuyan-layer="…">`，图例归入 `annotations`。拆层内容去掉语义外壳，拼装面板同时隔离 XML ID 和对象 ID。Patch 支持本地 marker 和受限展示样式。
- [x] Core / Gateway。出版导出与预检的 SVG 原文件上限为 5 MiB（UTF-8）。编辑器无效果声明在严格验证前清理。宽高同时指定时居中等比适配，仅显式 `stretch: true` 可拉伸。请展示 `degradations` 中的拉伸、箭头、文本及 EPS 轮廓提示。`tuyan.compile_dsl` 保留 `graphviz`、`elk-json`、`smiles` 和兼容输入 `mermaid`，旧 `tikz` 请求返回 JSON-RPC `-32602`。
- [x] Web。主入口为 `auto / plot / elk / smiles / llm-svg`，高级保留 `graphviz / recraft`。旧 TikZ 草稿提示迁移，Mermaid 经 ELK 执行，分别保留并展示 `vectorInputSyntax`、`vectorEngineUsed` 与源码。编辑器和工作区共用出版色板，导出与预检继承画布幅宽并尊重显式覆盖，展示全部导出降级及繁忙、下线、冲突提示。补齐对象 ID 后校验 Web 2 MiB 上限，区分服务端出版 5 MiB 上限。统一校验写回版本、只读、锁定和数据几何保护，保留公式字号比例与跨层引用。PNG 拆层先存本机恢复草稿，再以 `parentId: null`、`derivedFromVersionId` 和 `origin` 保存为同任务新 SVG 候选，生态画布可另存为工作区新任务。
- [x] 小程序。保留原有调用与快照兼容，沿用现有入口，无新增交互或独立发布。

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
