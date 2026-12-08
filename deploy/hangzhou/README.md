# 杭州发布与存储

业务主机目标地址通过 `HANGZHOU_SSH_TARGET`（GitHub Environment Secret 或本机环境变量）注入，不在公开仓库硬编码公网 IP。`paperbanana-hk` 仅是既有 Compose 项目名，不能据此去香港发布。日常代码更新通过下方杭州发布分支自动发布；SSH 清单入口保留作受保护的人工维护/恢复手段。两者都不依赖服务器 Git checkout，不恢复已停用的香港 GitHub Actions。

## 发布

1. 在独立工作树完成测试和构建，把候选镜像预先载入杭州。镜像引用必须是本机不可变 `sha256:<64 hex>` 或已存在的仓库 digest。Core/Benchmark 镜像必须带 `/app/build-provenance.json`，其中 `codeSha` 与清单一致。
2. 读取五个现有容器的 `.Image`，写入清单 `expected_images`。`core`、`gateway`、`cn-gateway`、`benchmark`、`plot` 五项都必须提供，以阻止覆盖其他会话刚发布的版本。
3. 使用 `./deploy/hangzhou/release.sh manifest.json` 预检；复核后执行同一命令加 `--apply`。只更新清单指定服务；共享 gateway.env 的有效值变化时也重建新域名网关。保留其他变量、渠道线路、密钥、数据库和 OpenAcad；只有清单显式列出的服务会更新。
4. 查看双入口 `/ready`、历史图片和公开评测详情；记录源码 SHA、镜像 ID、测试和回执。每次发布在 `/var/backups/hangzhou-<id>` 保存原文件和恢复映射。健康检查失败自动恢复配置和镜像；恢复失败保留维护状态。

清单结构（值需现场填写，不可直接执行）：

```json
{
  "version": 1,
  "id": "reviewed-release-YYYYMMDD",
  "expected_images": {
    "core": "sha256:<current image>",
    "gateway": "sha256:<current image>",
    "cn-gateway": "sha256:<current image>",
    "benchmark": "sha256:<current image>",
    "plot": "sha256:<current image>"
  },
  "services": {
    "core": {
      "image": "sha256:<candidate image>",
      "env": {"PAPERBANANA_CODE_SHA": "<40-character source commit>"}
    }
  }
}
```

发布使用原项目锁 `/run/lock/paperbanana-hk-production.lock` 和共享维护文件；检查活动任务、未完成上传及 Benchmark 执行器关闭状态。`--keep-maintenance` 仅用于需要额外数据验收的迁移；清单 ID 必须与已有维护标记相同，验收完成由该次运维操作解除标记。若存在并发写入或其他维护所有者，停止而不覆盖。

任务准入配置可在用户授权后通过清单的 `core.env` 调整：`PAPERBANANA_MAX_ACTIVE_JOBS`、`PAPERBANANA_MAX_JOBS_PER_OWNER`、`PAPERBANANA_MAX_JOBS_PER_IP` 分别允许整数串 1–8、1–2、1–40；`PAPERBANANA_MAX_PENDING_JOBS` 允许 0–32。IP 上限应覆盖同一网络的多个账号，不把它当账号额度。仅改变这些配置时保持当前镜像；候选并发和单实例不随之改变。生产最新策略与生效记录见 [2026-10-21 登录和账号并发](../../docs/operations/2026-10-21-login-account-concurrency.md)；此前全局两槽记录保留作历史回执。

人工清单命令本身不发布静态 Web/OpenAcad，也不升级数据库或执行 schema 迁移。自动发布接收器调用同一清单机制并原子切换国内 Web；OpenAcad 由其独立仓库的杭州流程维护。旧香港工作流保持停用。

## 杭州 OSS

- 业务：`paperbanana-prod-hz-20261018`；评测：`paperbanana-bench-hz-20261018`；备份：`paperbanana-backup-hz-20261018`。
- 服务端 HTTPS 内网 `https://oss-cn-hangzhou-internal.aliyuncs.com`；浏览器签名 HTTPS 公网 `https://oss-cn-hangzhou.aliyuncs.com`。Core 两套 OSS 配置分别设置 `internal`；两套网关的业务桶/公网域名同步。
- 新桶保留源桶私有 ACL、阻止公共访问、存储冗余、版本控制、加密、生命周期和 CORS；对象键、内容与元数据不变。现有 RAM 身份仅扩展到对应新桶，未改变动作和前缀边界。
- 只复制当前有效对象；源端历史版本及删除标记留香港，未恢复已删除对象。旧签名 URL 继续到原到期时间；历史任务响应按对象键生成杭州 URL，无需重写用户记录。
- `backup-mongo.sh` 使用现有备份身份和杭州内网端点，安装到 `/opt/paperbanana/operations/backup/backup-mongo.sh`，仍由原 timer/service 调度。验证备份归档与校验文件均上传并从 OSS 读回核对。
- 切换后香港副本逐渐落后，不能只改 env 回退；须维护停写并同步杭州新增/删除/更新对象，检查数据库和对象一致性再切回。香港旧桶暂不删除。

详细实际结果见 `docs/operations/2026-10-18-hangzhou-storage.md`。


## 分支自动发布

用户选择独立 `codex/hangzhou-production` 作为正式发布源，基线为已上线的 4.0；`main` 和其他开发分支不部署生产。推送/合并代码到该分支自动运行 `Deploy Hangzhou Production`，仅文档改动不发布。CI 全部通过后，Linux amd64 的 Core、两套 Gateway、Plot、关闭执行器的 Benchmark 和国内 Web 同批发布杭州。更新发布器自身必须由运维经现有管理 SSH 安装，发布包不能替换宿主脚本。

GitHub `hangzhou-production` 环境仅允许该分支。它保存受限 SSH Key、固定 known_hosts 与 `HANGZHOU_SSH_TARGET`，不包含模型 Key。SSH 通过强制命令接收 `status`、`deploy`，新版图研接收器还支持 `prepull`。该身份禁用 shell、端口转发与任意文件上传；短期 GitHub token 仅在 `/run` 临时 registry 凭据中用于拉取本仓库镜像，结束即删除。

接收器 `ci_receive.py` 与同目录的 `release.py` 需配套安装。两者共用解除维护门禁。图研发布或回滚后，门禁复核维护所有者、五个运行镜像、配置文件摘要、受保护环境变量、Web 软链、容器健康及两个 Gateway 的 `/ready`。OpenAcad 使用本项目的 Compose 配置、容器健康与 `/api/health`。即使内层回滚已经恢复旧镜像，外层也需重新通过全部检查才能解除维护。图研发布新 Web 版本前会自动携带紧邻上一版的自有 `/assets/*` 哈希文件（受 `own-assets.json` 与数量/体积上限约束，仅保留 1 个前序版本、绝不滚雪球），避免长开标签页在发版瞬间触发旧 chunk 404。

发布器验证 GitHub 仓库、当前运行、最新分支 SHA、压缩包 SHA256、固定镜像 digest、主机身份和发布前现网快照。拒绝软链接、路径穿越、配置文件及异常大包。活动任务阻止切换；失败恢复原镜像和静态目录。模型出口与 OSS 环境逐项核对，不改变数据卷、密钥、WireGuard 或 Squid。

GitHub Actions、实际镜像、线上版本与零模型验收结果见 [2026-10-18 自动发布验收](../../docs/operations/2026-10-18-hangzhou-auto-deploy.md)。无需模型调用；不保证 CI / 存储 / 网络本身在所有额度条件下永久免费，不启用额外付费资源。

### 发布提速与宿主升级

1. **并行验收。** 步骤 ① 在 workflow 合入杭州发布分支后立即生效。Web 和 Core 各运行四片，另有网关集成、构建与契约两项作业，同时构建四个镜像，最多并行 14 项。四组验收和镜像组全部成功后才能部署。Pages 使用最近一次成功的杭州 workflow 作为比较基线，手动触发、跳转站目录变化或无法可靠比较时重发。
2. **镜像传输。** Core 与 Benchmark 先用依赖清单生成生产依赖，再叠加工作区包与编译代码。Core 的参考资产独立成层。四个镜像通过测试后，可选的 `prepull` 与剩余验收并行。接收器用相同的仓库、运行、分支、工作流与不可变镜像白名单鉴权，在发布共享锁内检查磁盘空间、写入镜像缓存。预拉等锁上限 30 秒，整批导入限时 180 秒。正式部署在相同的锁内独立校验 OCI 配置、平台、Docker 运行设置和层标识。缺失或不匹配时走完整的固定摘要拉取和校验。旧接收器拒绝预拉时，正式部署仍走原流程。
3. **Web 与容器切换。** 图研状态新增 `referenceLibrary`。首次或原图集合变化时发全量包，接收器将 PNG 与校验清单写入同盘独立目录，原子切换 `/opt/tuyan-entry/shared/reference-library` 指向的版本。摘要匹配后仅省略图库根目录原图，预览与其余文件继续随包传输。接收器逐图校验 SHA-256，在候选 Web 内创建硬链接，遇到跨设备错误才复制。旧发布版本持有自己的文件，保留清理只选择受管 `releases/` 下的版本。镜像 ID、相关配置或期望环境发生变化时重建对应服务。两个网关启动后统一等待健康，解除维护前仍全量核对五个容器、两个就绪探针、配置与 Web 指针。新源码 SHA 会更新 Core 与 Benchmark 的镜像溯源及环境变量，这两个服务在正常跨提交发布时仍会重建。

宿主部分须单独授权安装。发布空窗内按现有运维程序核对锁、备份旧脚本并核验审查提交。先放置同目录依赖 `package_web.py`、`registry_import.py`、`release.py`，最后启用 `ci_receive.py`。沿用现有 `retention.py`、强制命令身份和 Nginx 配置。CI 端的 `ci_send.py` 随工作流使用。宿主升级前，CI 看到状态缺少 `referenceLibrary` 会携带全部 PNG，并保持原有 `sha` 与 `images` 两字段清单。升级后先核实全量发布建立图库，再通过下一次发布的缓存命中日志、上传字节数、重建清单及健康回执验收。耗时以 GitHub 作业和宿主回执实测为准。

### 镜像传输与失败状态

图研四个固定 digest 的 GHCR 镜像默认从杭州直拉，每个镜像下载限时 120 分钟。可选的宿主文件 `/opt/paperbanana/operations/hangzhou/registry-proxy.json` 内容为 `{"httpsProxy":"http://10.77.0.2:3128"}`。文件须为 root 所有的普通文件，组和其他用户无写权限。地址须为 WireGuard 网段 `10.77.0.0/24` 内的 IPv4 和显式端口，使用 HTTP CONNECT，凭据经 TLS 发送至 GHCR。配置缺失或无效时走直连。启用代理后，每个镜像的重连、回退和 Docker 导入共用 45 分钟；作业总时限为 210 分钟。

OpenAcad 的固定 digest worker 镜像仅从杭州直拉，下载限时 900 秒。

CI 每分钟报告临时文件字节数；代理下载还报告已落盘的 blob 数和距上次进展的秒数。连续 180 秒内临时文件增长不足 4 MiB 且没有新 blob 落盘时，发布器终止 Skopeo 进程组，清理缓存根目录下的 `oci-put-blob*` 普通文件，再经代理重连。连接重置、意外 EOF、HTTP 5xx 等传输错误会等待 15 秒再经代理重试。停滞与传输错误共用每个镜像 5 次代理尝试和 45 分钟时限，复用已落盘的 blob。次数或时间用尽即停止。清单不存在、仓库拒绝访问、摘要不匹配等永久错误立即停止。只有确认代理端口不可达或 CONNECT 被拒等代理故障才回退直连。

CI 接收器取消、退出或失去 SSH 父进程时，其复制进程组一并终止。硬中断遗留的临时文件在下次取得导入锁后清理。遇到 `registry import lock busy` 时，用 `sudo fuser -v /run/lock/hangzhou-registry-import.lock` 查占用进程，再用 `ps -o pid,ppid,pgid,comm -p <PID>` 核实是否有正在导入、执行保留清理或遗留的旧版 Skopeo。保留锁文件，确认持有者身份后再处理。保留清理持同一把锁，预览列出临时文件数和可释放的磁盘字节。符号链接、其他意外条目或无效 blob 仍会阻止清理。健康发布后的清理失败会在 CI 中报告异常类型和简短原因。

启用步骤（需单独运维授权）：

1. 在新加坡备份 Squid 的 3128 配置，给杭州来源 `10.77.0.5/32` 的 CONNECT/443 放行精确域名 `ghcr.io` 和 `pkg-containers.githubusercontent.com`，保留现有目标地址拒绝规则。用 `squid -k parse` 校验后重载 `squid`。
2. 在杭州发布空窗内取得发布与导入等四把锁，备份 `operations/hangzhou/` 中的 `registry_import.py`、`retention.py`、`ci_receive.py`，从已审查提交安装三份脚本并逐一比对 SHA256。以 root:root、0600 原子安装上述 JSON。
3. 释放锁后执行 `sudo ls -la /var/cache/hangzhou-ci-oci` 和 `sudo python3 /opt/paperbanana/operations/hangzhou/retention.py` 预览。回退时在相同锁下移除 JSON、恢复三份备份，再恢复新加坡 Squid 配置，校验并重载。

校验固定来源 digest、OCI 配置 blob SHA256、Linux amd64、Docker 实际运行配置与所有解压层摘要，返回宿主不可变 image ID。Docker containerd 后端的 image ID 可以是 manifest digest，因此不把它误认为配置 blob digest。公开回执同时记录来源 digest 和实际运行 image ID。

发布日志管道明确启用 Bash `pipefail`，SSH/接收器失败必须让 CI 失败；绿色状态还必须有服务器健康回执与对应公开 `version.json`，不能仅凭日志保存成功判定上线。

## 图研公开入口与旧域名

杭州托管 `tuyansci.cn` 的网页、账号和公开 MCP。杭州发布后的 Pages 步骤只发布 `deploy/legacy-redirect/site`，旧网页链接保留路径、查询串和 fragment 跳至新站。旧 API 的 MCP 客户端需更新服务器地址；浏览器跳转不能代替 MCP 迁移。

邮箱凭据和发信域名仍使用杭州现有配置。原香港邮件配置、诊断及整站 Pages 工作流保存在 `deploy/retired-workflows/`。杭州 CI 的受限密钥只执行 status/deploy；邮件配置由获准的杭州管理员处理，不能用旧香港密钥或旧环境覆盖杭州网关。

图研 Core 在 `sg-required` 模式下由杭州处理国内及已配置的直连主机，其余受控海外主机使用杭州直连新加坡的 WireGuard。退役香港模型出口时通过发布清单在同一事务内将 Core 的 `PAPERBANANA_HK_PROXY_URL` 和 `PAPERBANANA_PROVIDER_HK_HOSTS` 同时设为 JSON `null`，发布器会移除这两个变量。清单保留当前直接访问主机清单。GitHub、Google 登录使用单独的 3129 端口；新加坡监听配置及 systemd 单元位于 `deploy/regional-egress/`。本地 SSH 管理可经杭州进入新加坡，使用已固定的新加坡主机密钥。

## 国内静态资源传输

`nginx/` 保存当前杭州域名配置与模板：
- `tuyansci.cn.conf`：静态 JS / CSS / SVG 启用 gzip 与 `Vary: Accept-Encoding`（账号与任务 JSON 不压缩）；`server` 层声明通用安全头（`Strict-Transport-Security`、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`），不覆盖后端 `/api/*` 响应自身的动态 nonce CSP（如观猹小程序回调页）；5 个静态 `location`（`/`、`/assets/`、`/fonts/`、`/account/`、`/ecosystem-preview.html`）均显式声明含 `Content-Security-Policy` 在内的完整 5 项安全头，避免 Nginx 子块覆盖继承。
- `api.paperbanana.asia-edge.conf` / `tuyan-legacy-hk-relay.conf` 使用 `${HANGZHOU_ORIGIN_IP}` / `${LEGACY_HK_EDGE_IP}` 占位变量，安装前由运维经 `envsubst` 渲染。
- 宿主配置由运维单独备份、`nginx -t` 验证后 reload；CI 只切换静态 release 目录，不覆盖 Nginx。历史 `deploy/icp-domains-20261015/` 已移出公开仓库，切勿再用旧跨境配置覆盖现网。

## 发布产物保留（2026-11-01）

杭州共享发布器使用 `retention.py` 管理图研和 OpenAcad 的发布产物，只在健康发布回执写入后执行，不新建定时器或监控。宿主脚本由运维安装，业务 CI 包不能替换它们。

- 每个项目保留当前版本及其前两次成功版本、最近三次成功版本；另外保留所有容器（包括停止的容器）引用的镜像、Compose 工作目录和挂载来源，以及 24 小时内的新发布目录。
- 只删除有合法成功回执的过期 `ci-<run>-<attempt>-<sha>` 目录。未知、失败和旧手工发布目录不自动清理；不进入业务数据目录或备份目录。
- 镜像候选必须来自上述过期回执，全部标签属于指定的 Core/Gateway/Benchmark/Plot/OpenAcad 五个镜像仓库。精确标签逐个删除，禁止 `--force` 和全局 `prune`。删除失败时保留相关旧发布回执，供审查后重试。
- OCI 缓存保留受保护版本的 manifest/config/layer 及共享层，也保留 24 小时内未归档的 manifest。先原子更新 index，再移除不再引用的 blob；元数据、符号链接或路径校验失败即停止。
- 全流程共享 `hangzhou-release-retention.lock`；清理还取得既有镜像导入锁、CI 发布锁、手工发布锁。下载前可用空间不足 8 GiB 时拒绝发布，避免继续拉取/解包占满磁盘。
- 清理失败不会回滚已经健康的新版本。CI 输出明确的 `retention` 状态；执行记录保存在宿主 `operations/hangzhou/retention-receipts/`，异常写入发布日志。

只读清单：`sudo python3 /opt/paperbanana/operations/hangzhou/retention.py`。已授权维护时才加 `--apply`。升级宿主脚本需使用相同锁、确认无旧版发布器进程，并核对被替换脚本摘要。Docker 的 reclaimable 数字不等于可直接删除的容量。
