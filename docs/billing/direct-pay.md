# 会员直付与对账

## 先决条件

默认保留 `PLUS_ADMIN_ONLY=true`、`PLUS_NEW_PURCHASES_ENABLED=false` 和 `PLUS_LIVE_COMMERCE_READY=false`。开发与 CI 使用临时生成的密钥、模拟回执和本地 MongoDB 副本集。通过这些测试不能证明商户签约、实际到账或线上退款已验收。

发布前分别核验企业支付宝、微信支付、四档权益、回调、退款、发票和条款。仅在全部通过并取得单独授权后开启公众销售。下列变量由私有环境注入。示例见 [plus.env.example](../../apps/auth-gateway/plus.env.example)。所有 `_B64` 字段均为完整 PEM 的单行 Base64，私钥使用 PKCS#8，公钥使用 SPKI，RSA 2048 位。

| 范围 | 配置与约束 |
| --- | --- |
| 支付宝 | `PLUS_ALIPAY_ENABLED`、`PLUS_ALIPAY_APP_ID`、`PLUS_ALIPAY_SELLER_ID`、`PLUS_ALIPAY_PRIVATE_KEY_B64`（应用私钥）、`PLUS_ALIPAY_PUBLIC_KEY_B64`（支付宝公钥）。`PLUS_PAYMENT_RETURN_URL` 固定为 `https://tuyansci.cn/?view=account&section=account`。 |
| 微信支付 | `PLUS_WECHATPAY_ENABLED`、`PLUS_WECHATPAY_MCH_ID`、`PLUS_WECHATPAY_APP_ID`、`PLUS_WECHATPAY_SERIAL`（商户 API 证书序列号）、`PLUS_WECHATPAY_PRIVATE_KEY_B64`、`PLUS_WECHATPAY_API_V3_KEY`（32 字节）。 |
| 微信验签 | 同时设置 `PLUS_WECHATPAY_PUBLIC_KEY_ID`（PUB_KEY_ID_ 前缀）和 `PLUS_WECHATPAY_PUBLIC_KEY_B64`，或设置 `PLUS_WECHATPAY_PLATFORM_CERT_B64`。两种验签方式可并存。证书到期前在私有环境更新。 |
| 微信 JSAPI | 默认 `PLUS_WECHATPAY_JSAPI_ENABLED=false`。待公众号认证、支付权限、同一 AppID 的 OpenID 绑定均通过后再开启。Native 扫码无需用户 OpenID。 |
| 执行 | Core 的 `PAPERBANANA_PLUS_PREPARED=true`。网关 `PLUS_ENABLED=true`、`PLUS_PAYMENT_ENVIRONMENT=live`、`PLUS_EXECUTION_MODE=managed`、`PLUS_MODEL_EXECUTION_ENABLED=true`，`PLUS_PRICING_FILE` 指向镜像内 `/app/apps/auth-gateway/billing/plus-20261225-v6.json`。保留 v5 路径会继续使用旧预设。核验 `PLUS_BAILIAN_API_KEY`、`PLUS_ARK_API_KEY`、`PLUS_ZENMUX_API_KEY`、`PLUS_RUNWARE_API_KEY`，按需启用 `PLUS_BACKGROUND_RECONCILIATION_ENABLED`。 |

先清点未结算的试点与旧渠道权益。直付使用独立的 `direct:live:v1` 账本，切换渠道不会迁移旧积分。发布清单用 JSON null 移除 `PLUS_ADMIN_PILOT_PLAN`。公开可见阶段要求清单同时声明上述执行开关、完整直付配置、`PLUS_LIVE_COMMERCE_READY=true`、`PLUS_ADMIN_ONLY=false` 和 `PLUS_NEW_PURCHASES_ENABLED=false`。技术校验允许一个完整渠道。正式售卖前须完成双渠道和全部四档验收，显式开启 `PLUS_NEW_TASKS_ENABLED` 和 `PLUS_NEW_PURCHASES_ENABLED`。暂停销售时仅关闭新购开关，保留验签、查单和存量服务。

## 订单与退款

- 访客可读 `GET /api/plus/catalog`。登录后带账号头提交 `POST /api/plus/orders`，字段为 planId、provider、tradeType、idempotencyKey、acceptedTermsVersion。以后端快照为准。每账号一次仅保留一个待支付订单，跨档或跨渠道冲突先查原单。15 分钟后先核对渠道状态。
- 通知地址固定为 `https://tuyansci.cn/api/plus/webhooks/alipay` 与 `https://tuyansci.cn/api/plus/webhooks/wechatpay`。验签后先写收件箱，事务内比对订单和金额，完成一次 30 天周期发放与记账。前端回跳不授予权益。用 `GET /api/plus/orders` 查看历史，`POST /api/plus/orders/:orderId/sync` 主动查单。开启后台核对后，超过一分钟的待付订单也会按创建时间自动查单，失败时退避并标记复核。签名、金额或交易号冲突需独立复核。
- 用户提交 `POST /api/plus/refund/request` 后暂停相应权益。按实付分乘剩余积分占比四舍五入到分，预留须先核对。试点、赠送或无实付凭证的周期禁止现金退款。退款请求本身不会转账。
- 另一名获授权的管理员向 `POST /api/plus/admin/refunds/approve` 提交 userId、orderId、evidenceId 预览。核实金额、渠道与授权后才可携原 approval、apply=true 及 confirmMoneyTransfer=true 发起真实退款。微信 processing 再次审批仅查原退款号。submitting 无确切回执时锁定，按原退款号人工核实，禁止重复出款。

## 只读检查与人工结算

原沙箱脚本继续拒绝生产环境。专用工具通过 `PLUS_OPS_MONGO_URI` 和 `PLUS_OPS_DB` 连接，检查使用只读角色，写权限和审计记录分开保管。命令标准错误输出审计事件，标准输出与审批输入只保存在受控位置。

```sh
node apps/auth-gateway/scripts/plus-ops-inspect.mjs --env=live --actor="$ACTOR"
node apps/auth-gateway/scripts/plus-ops-inspect.mjs --env=live --actor="$ACTOR" --confirm-namespace="$NS" --details
node apps/auth-gateway/scripts/plus-ops-settle.mjs --env=live --actor="$ACTOR" --confirm-namespace="$NS" --evidence-id="$EVIDENCE" --input="$PRIVATE_INPUT" --dry-run
```

检查覆盖普通、直付和 admin-pilot 命名空间。对照 pendingOperations、pendingCredits 与三类账本差异。管理员 API 为 `GET /api/plus/admin/review-queue` 与 `POST /api/plus/admin/reconcile`，操作人取自登录会话。

每个结算输入仅含一个 action 为 settle 的对象，明确 namespace、userId、key。必须有独立证据证明未计费才能填 confirmedUnbilled=true。已计费则提供 taskOutcome（completed 或 failed）和逐项已确认的 calls（evidence 为 provider_bill），按原价格快照计量。超时、任务缺失、暂停或等待时长均无法证明未计费。可恢复任务先通过 `POST /api/plus/jobs/:key/resume` 继续或 `/finalize` 结束，仍按实际用量核对。

默认只预览。逐笔审批并复核预览后，保留全部参数，将 `--dry-run` 换成 `--apply --approval="$APPROVAL"`。工具在同一事务内重验状态、账本和预览摘要，记录审计并复查余额、预留及发放。过期周期的未使用预留不转入新周期。完成后再次只读检查并保存审计结果。此工具不调用外部服务或发起现金退款。
