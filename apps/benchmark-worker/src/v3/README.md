# Benchmark v3 本地执行

使用 Node 24 和已安装的 workspace。所有命令均从仓库根目录执行。将 `$RUN` 设为仓库外、仅当前账户可读写的绝对路径，每个目录只绑定一次题库、模型组合与预算。完整执行会向模型渠道发送对应题面和参考图，外置保密题也在其中。向三家评审分发的包同样包含题面，不能存入公开仓库。

## 准备

- `$RUN/plan.json` 使用 UTF-8 JSON。`models` 是非空的 `provider/modelId` 数组，保留型号自身包含的斜线。`budgetUsd` 是生成项目美元预算上限。`ceilingsUsd` 按预检返回的 `profileId` 配置每次请求（含思考和输出）的最大费用，须由操作者根据渠道价格和配置事先确认。熔断按已预留的最高额计算，无法约束供应商超出声明的计费。复测同样预留。可选 `batchSize` 默认为 6，范围 1–20。
- `TUYAN_V3_HOLDOUT_FILE` 指向 `V3Holdout[]`，每项含 `id`、独立随机十六进制 `salt`（至少 16 字节）与 `V3Content`。`TUYAN_V3_COMMITMENTS_FILE` 单独固定事先登记的八项 `{[id]: v3Commitment(row)}`。题号、语言、类型、定量标记由共享包锁定。`$RUN/perturbation.seed` 存放至少 16 个字符的独立随机种子。不得发布种子、题面和盐。离线测试只复用公开题模拟槽位。
- 渠道凭据通过大写渠道名对应的 `TUYAN_V3_<PROVIDER>_KEY_FILE` 或 `TUYAN_V3_<PROVIDER>_KEY` 提供。Google 使用受控环境注入的 `GEMINI_API_KEY`。不要把凭据放进计划、命令行参数或日志。
- Python 评测默认使用 `TUYAN_V3_PLOT_IMAGE` 指定的本地镜像，需要 Python、Matplotlib 和 NumPy。容器禁网、只读、限制资源并禁止拉取。macOS 可显式传 `TUYAN_V3_SANDBOX_PYTHON` 指向装有这两个库的专用解释器，使用 sandbox-exec。缺少隔离环境时停止评测。每个数据集使用独立子进程，执行首答，不注入样式或修复逻辑。
- 源图由 `pnpm --filter @paperbanana/benchmark-worker exec node --import tsx scripts/build-scientific-v3-edit.ts` 通过仓库字体离线生成。更新资产时同时核对共享包锁定的哈希。

## 阶段

按顺序运行 `pnpm --filter @paperbanana/benchmark-worker v3 --<阶段> "$RUN"`。阶段参数不含尖括号。

1. `preflight` 只查询模型目录，不发推理请求。`listed` 仅证明本次列出该精确型号，`unverified` 可能由缺凭据、未列出、分页或无列表接口引起。预检只需要计划中的 `models`。
2. `run` 需另获真实调用与预算授权，默认关闭，只有 `TUYAN_V3_ALLOW_PAID=yes` 才可执行。再次运行时仅首次提交新题或 GET 轮询原有任务号。`ledger.json` 的 `unknown` 永不自动重发，未决题阻止出榜。任务目录保存原始响应、首答、图元检测和图像，台账记录 usage、模型回执与耗时。异常中断后先核对执行进程及台账，禁止通过更换目录或清空台账绕过冻结。
3. `evaluate-l0` 离线复查首答与渲染。`export-blind-packs` 只执行一次。分别将 `packs/<reviewerId>` 下本家清单和对应图片交给指定评审。不得交叉提供其他批次的评审意见、台账或私有索引。
4. `import-reviews` 在目录参数之后追加三家全部回执文件，可分多批。每份包含 `reviewerId` 和 `items`。单项仅允许 `itemId / scores / rationale / findings`。所有启用轴按 0–10 评分，理由引用题面锚点。红线逐条填 `code / anchor / evidence`，证据描述该锚点的可见问题。无红线填空数组。私有映射、完整投票与复核队列留在运行目录。
5. `build-release` 前可在计划中补录核实的 `charges[jobId]`（`officialListPriceUsd / actualApiUsageUsd / netCashSpendUsd`），评审总费用另填 `reviewProjectCostUsd`。缺失数值保持 null。`lifecycles[profileId]` 支持 active、retired、withdrawn。重复构建使用同一份已绑定回执。发布读取端仅需 `public/v3-release.json` 和同级 `evidence`，通过只读 API 访问。禁止把整个运行目录映射为静态资源。

## 离线验证

`pnpm --filter @paperbanana/benchmark-worker test` 使用替身传输，覆盖异步轮询、未知冻结、预算、首答、三方盲审导入和发布重放。设置以上本地 Python 隔离环境之一时也会执行真实双数据绘图测试。无需渠道凭据、生产访问或任何付费请求。
