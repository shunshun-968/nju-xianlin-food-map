# 南京大学虚拟机迁移与运维记录

## 第一阶段 · 2026-11-30

核对基准为 `main` 的 `14e02d96cc38dbc0e1b2bf4ce694f6e1570e7315`。同步前工作区干净，`git fetch --prune origin` 和 `git merge --ff-only origin/main` 后两端一致。GitHub 的 Checks 和 Deploy Pages 在该提交均成功。Windows 实测 272 个测试通过、数据校验通过、生产构建成功。构建仍报告 Three.js chunk 超过 500 kB 的体积提示。线上 Pages 返回 HTTP 200，其入口脚本与本地构建 SHA-256 相同，Pages 路径下的 `/backend/health` 返回 404。[GitHub Actions](https://github.com/shunshun-968/nju-xianlin-food-map/actions) · [当前站点](https://shunshun-968.github.io/nju-xianlin-food-map/)

本轮包含本地代码审计、在堡垒机授权会话内的主机探测，以及 `/tmp` 内的临时下载和克隆。下一阶段须提交实际变更清单、影响、备份和回滚点，取得批准后才安装软件、修改系统或权限、写入数据库、迁移生产数据或切换入口。

## 当前架构与迁移范围

| 组件 | 已查实的实现和当前状态 | 校内部署处理 |
| --- | --- | --- |
| 前端 | React、TypeScript、Vite、SVG 校园图和按需加载的 Three.js 模型。Pages 工作流固定 `VITE_BASE_PATH=/nju-xianlin-food-map/` 和 `VITE_DATA_SOURCE=mock`，使用 `src/data/catalog.ts` 和独立的模型、窗口、菜品描述与 OSM 静态数据模块。目录校验为 7 场所、13 楼层、158 窗口。 | 保留 Pages。用同一提交在校内部署候选版本，使用根路径与同源 `/backend`。地图资产随 web 镜像发布。 |
| 后端 | `server/index.mjs` 使用 Node `http` 和 `pg`。仅 GET `/health`、`/api/catalog` 和 OPTIONS；经 Nginx 暴露为 `/backend/health`、`/backend/api/catalog`。目录使用读事务、RLS、ETag 和压缩。当前公开发布链路为静态 Pages，仓库没有部署 Node API 的工作流。 | 用 Compose 起只读候选服务，经 loopback 和批准的 HTTPS 入口验证。目录字段、顺序与浏览器验证一起验收。 |
| PostgreSQL | Compose 使用 `postgres:16-alpine` 和独立数据卷。仓库唯一 SQL 迁移是 `001_initial.sql`。账本 `public.foodmap_migrations` 记录文件名、SHA-256 和应用时间，迁移用 advisory lock。`app` 有 12 张表，含目录（`venues/floors/stalls/dishes`）、用户和身份（`users/auth_identities`）、评论、评分、媒体、举报、审计和维护状态。仓库文档记载 Supabase 未创建、未接入，本地未发现非模板 `.env`、业务备份或 `storage-data`。 | 按公开现状选择首次建库导入分支。库外另有独立生产实例时，根据实际位置、源主版本和备份重新选恢复分支。 |
| 图片与模型 | 跟踪的 `src/assets`、`public` 中共有 76 张栅格图或 SVG（19,827,690 字节），由 Vite 资源路径或静态路径引用。业务媒体另有 `app.media.storage_key`、状态、SHA-256、大小和实体外键。Nginx `/media/` 只读映射批准发布的目录，API 目前返回 `photoKey: null`，`VITE_MEDIA_BASE_URL` 当前没有前端消费者。 | 现有展示资源跟随 web 镜像。若查实有外部媒体库，另外核对对象清单和权限，并验证数据库 Key 到前端显示的链路。原始采集素材仅在核实授权和用途后纳入。 |
| 身份及外部服务 | 无现行登录、用户写 API、上传、投票、后台、SSO 或 AI 调用。`auth_identities` 是业务用户 UUID 与第三方身份的预留映射。OSM/地形来源用于离线更新，当前线上由本地静态资源交付，无运行时地图 Key。 | 首发保持只读。SSO、上传和 AI 分别履行学校申请及开发验收后再启用。 |

存储密码只放服务器私有配置。现有 Compose 使用 `POSTGRES_PASSWORD`、`API_DATABASE_PASSWORD`、`PUBLIC_ORIGIN`，API 内部使用 `PG*` 或 `DATABASE_URL`、`PORT`、`CORS_ORIGIN`。生产构建可公开 `VITE_BASE_PATH`、`VITE_DATA_SOURCE`、`VITE_API_URL`、`VITE_MEDIA_BASE_URL`。`VITE_READ_ONLY` 模板值不能充当数据库写保护。`foodmap_api` 仅具 `foodmap_reader` 成员权限，账户初始化脚本只在新卷执行，换密码需要同步轮换数据库角色密码。

`db:seed` 对空目录一次性插入源码目录，其中包含实地采集与示例的混合信息。四个窗口的 `stall.breakfast` 标记在种子和 API 中会丢失。当前源码目录的 `dishes` 共 0 条，实际售卖描述和特色菜单由其他前端模块提供。`data/demo-catalog.json` 应视为导出快照，种子实际读取源代码。首次发布之前比较 mock 与候选 API 的场所、关联、窗口编号、特色标记和菜单显示。需要的字段变更应通过新 SQL 迁移与 API 契约交付，保留原迁移哈希。

## 堡垒机会话交接

日常由用户在独立 Windows Terminal 或 PowerShell 窗口运行 OpenSSH，手动完成堡垒机和虚拟机两次认证。看到 `root@ubuntu2404` 后保留窗口，在 Codex 确认交接。本机 Windows OpenSSH 8.6p1 可直接连接 `blj1.nju.edu.cn:22`，DNS 和 TCP 已验证。学校新版通知要求从校园网访问。官方透明代理接受堡垒机密码加空格加动态口令，选择本次会话的 `root` 选项后再输虚拟机密码。大文件使用堡垒机网页「工作台 → 文件传输」。[堡垒机指南 §5.2、§6.1.1](https://security.nju.edu.cn/aqpx/20250620/i324411.html) · [校园网访问通知](https://security.nju.edu.cn/fxyj/20260921/i419024.html)

| 方案 | 实测与取舍 |
| --- | --- |
| Codex 集成终端 | 官方支持手工运行命令与读取当前聊天集成终端，当前工具也提供读取。工具启动的 PTY 可在本次调用用 `write_stdin` 续写。两者均未验证可直接接入现有独立终端，认证阶段使用独立窗口。[集成终端说明](https://learn.chatgpt.com/docs/integrated-terminal) |
| WSL + tmux | `wsl.exe` 存在，当前用户未发现已注册发行版，Windows PATH 未发现 tmux。安装与 WSL 校园网连通性留作需要跨聊天长期共享时再评估。 |
| Windows 原生控制台 | 用 Win32 `AttachConsole` 访问既有 `ssh.exe` 的控制台输入输出句柄，Windows Terminal 保留给用户。实测读取目标身份、发送探针和捕获输出，同一 SSH 进程继续使用。ConPTY 自建宿主通常要先创建管道再启动子进程，当前接管无需再开一个 PTY。[AttachConsole](https://learn.microsoft.com/en-us/windows/console/attachconsole) · [ConPTY 创建会话](https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session) |

使用 `Get-NetTCPConnection -State Established -RemoteAddress 210.28.129.22 -RemotePort 22` 查出已交接的 SSH 进程 ID。同一地址有多个会话时由用户明确对应的进程或仅打开本次专用的一条连接。PID 会在重连时改变。主机名和账号为当前验证对象，堡垒机更换 IP 后须先通过官方渠道核实，并更新辅助脚本和命令中的预期端点。

```powershell
python scripts/nju-ssh-console.py --pid <已交接的SSH进程ID> 'id -un && hostname -s && uname -m'
```

辅助脚本检查 `ssh.exe`、已建立的堡垒机 TCP 连接、空闲提示符，以及远端 UID 和主机名。短命令的退出状态与输出通过一次性标记和 Base64 返回，可跨终端折行读取。实测成功状态 0、业务退出状态 7 和超时状态 124。GNU `timeout` 到期先发 TERM，5 秒后可用 KILL 结束仍在运行的子进程。输出较长时使用短探针或脱敏摘要。终端使用期间保持用户侧空闲，正常结束后可继续手工操作。凭证由用户在脚本未附加的手工阶段输入。若失联或未见结束标记，先核对终端和目标状态。会话失效时由用户重新完成两次认证、交接新 PID。

## 虚拟机与下载探测

实测 Ubuntu 24.04.1 LTS、x86_64、内核 `6.8.0-51-generic`、4 核、7.7 GiB RAM、4 GiB swap、根盘 97 GB（可用 86 GB）。Git 2.43.0、Python 3.12.3 可用，缺 Docker、Node/npm、Nginx、psql。TCP 监听为 22、环回 DNS 53、环回 `node_exporter`（9100）和 `collectd_export`（9103），80/443/8080 未监听。当前已缓存的 APT 列表显示 342 个可更新包，升级模拟为 336 个升级、6 个暂缓、0 个移除。`unattended-upgrades` 活跃，无手工 hold 包和重启标记。此前报告的 375 是另一时点的样本。

| 路线 | 本轮验证或待验证 |
| --- | --- |
| GitHub 代码 | 虚拟机临时目录实际 `git clone --depth 1` 成功，约 80 MiB，提交与本地同一 SHA。后续重复下载遇到一次 Git TLS 中断；固定提交的依赖清单经重试下载成功。 |
| Ubuntu APT | 模拟安装 `docker.io` + `docker-compose-v2` 为 9 个新增包，模拟未移除和升级既有包。实际下载了 amd64 的 34 MiB `docker.io` 与 15 MiB `docker-compose-v2`，在临时目录清理。正式安装时须在刷新索引后重做模拟并复查服务影响。 |
| 校内镜像 | 南大镜像站 Docker CE Noble 的 `InRelease` 返回 200，作为 Ubuntu 包不可用时的备选。`repo.nju.edu.cn` 跳转到南大 e-Science 文档，无项目私服和推送权限证据。南大提供 GHCR 代理，`ghcr.nju.edu.cn/v2/` 返回 200。`docker.nju.edu.cn/v2/` 从 VM 返回 403，Docker Hub 官方端点从 VM 连接失败。[南大开源镜像说明](https://doc.nju.edu.cn/books/e1654) · [Docker Hub 源使用帮助](https://nju-mirror-help.njuer.org/dockerhub.html) |
| GHCR 与 npm | `ghcr.io/v2/` 返回 401（Registry 鉴权挑战），直接 GHCR 的测试取得镜像索引。通过南大 GHCR 代理取得 `oras:v1.3.0` 的 Linux/amd64 manifest，实际下载一个镜像层并通过 SHA-256 校验，中途有一次 502 后重试成功。VM 临时解包并校验 Node 22.16.0 后，使用提交固定的 `package.json` 与 `package-lock.json` 执行 `npm ci` 成功（npm 10.9.2）。已清理全部临时探测目录。Docker 守护进程完整拉取、解压和启动是安装后验收项。 |

## 部署路线与实施批准点

**默认路线是 GitHub Actions 构建 `linux/amd64` 的 web 和 api 镜像，校内主机拉取并部署指定摘要。** 先复用现有 Checks，通过后用专用发布 workflow 构建镜像、输出提交到镜像 SHA-256 的清单，并记录 Postgres 基础镜像摘要。首次验证公开 GHCR 或校内代理的 manifest 与 blob，私有镜像以单独批准的最小只读凭证测试直接 GHCR。仓库构建阶段继续用 Node 22 和 npm lockfile。Compose 发布配置将 `web`、`api`、`migrate` 指向同批版本的已有镜像，用 `--no-build` 执行。PostgreSQL 16 amd64 官方镜像摘要单独验证。上游 Docker Hub 不通时，使用已在可信构建环境验证并经过授权的 PostgreSQL 镜像 GHCR 副本，或同批 `docker save` 离线包。Docker CE 与 Docker Hub 是分别验证的软件源与镜像源。[GitHub Container Registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) · [Docker Ubuntu 安装文档](https://docs.docker.com/engine/install/ubuntu/)

| 代码交付方式 | 适用条件 |
| --- | --- |
| VM 直接 Git clone 并构建 | 已实测 clone。需验证所有基础镜像和 npm 下载，消耗 VM 的 CPU、磁盘和缓存。适合诊断和首次受控演练。 |
| 本地构建并上传 | 需可用的 Linux/amd64 Docker 构建环境。用标准 `docker save`、SHA-256、学校文件传输和 `docker load` 搬运，校验架构与摘要；也可传送 CI 生成的离线包。用于 registry 链路不通的恢复。 |
| Actions 构建并推送 GHCR | 可追踪、可重复回滚，服务器端只需运行时依赖。现有 CI 有 PostgreSQL、迁移两次、备份恢复、Compose、API 和静态资源验证。正式发布 workflow 和 VM 拉取应用镜像需在后续实现。 |

1. **系统准备。** 确认学校快照与恢复渠道、系统及监听服务基线、APT 源和索引时间、held 包、内核和安全更新、待重启状态。先用 Ubuntu 24.04 Noble 当前签名源模拟 Docker/Compose 安装。保留学校的监控、虚拟机代理、DNS 和 SSH，任何模拟出现移除、升级关键代理、内核或网络组件时，列出影响并安排维护窗口。安全补丁与业务上线分开分批，重启由用户批准，重启后复测堡垒机、管理代理、9100/9103 和 Web。若异常，先用学校恢复渠道或上一个内核回退。避免直接升级发行版、全量自动升级或默认启用自动重启。[Ubuntu 安全更新](https://ubuntu.com/server/docs/how-to/software/automatic-updates/)
2. **隔离演练。** 使用独立 Compose project、数据卷及服务器私有配置目录。仅宿主机 `127.0.0.1:8080` 或专用 loopback 端口发布 Web，DB 和 API 保留容器网，Web 容器代理 `/backend/`。使用专用只读 API 角色，备份和 DDL 另授权。经批准安装运行时后，验证实际 `docker pull`、固化摘要、执行 `docker compose config --quiet`、`nginx -t`，以及启动与重启恢复。现有 Compose 有 DB healthcheck 和服务重启策略；增加端到端健康检查，并验证 Nginx 在 API 容器替换后的 DNS 解析与重新连接。现有 GitHub Pages 继续对外服务。
3. **导入或迁移。** 按公开现状从仓库目录建库。先在隔离环境 `db:migrate`、一次性 demo seed，比较 API 和 mock。正式目录使用经审核的同源导入，保存输入 commit、行数、关键字段核验和导入后的备份。若发现独立旧服务，先用只读权限盘点部署平台、数据库位置、主版本、迁移账本、扩展、表行数、媒体对象/权限和 Auth。能直连则从 VM 用源数据库直连或 session pooler 经验证 TLS 导出；VM 无法直连时，在获准的电脑用加密备份中转，通过学校文件传输上传。使用与源数据库主版本一致的 `pg_dump` 和 `pg_restore`，在主版本不低于源数据库的目标上演练。恢复到全新空库，先 restore 再 migrate；Compose 当前自动迁移会把目标变为非空。`db:backup`、`db:restore`、`db:verify` 复用现有快照、SHA-256 和全表行数/内容校验。如 `pg_restore` 成功但重建账本或 ACL 失败，另建空库重试。按 [现有迁移文档](MIGRATION.md) 分别核对媒体和认证。图片保持 Key，按状态分别比对数量、总字节、SHA-256、缺失和孤立对象，验证 pending 未公开。确有生产写入时，在批准窗口冻结所有写入口再执行最终导出。
4. **入口与验收。** 优先使用同域 HTTPS 网站，由 VM 上获准的反向代理终止 TLS，或者由学校代理接入一个仅允许代理源的监听地址。校内原生地址不可供互联网访客使用。HTTPS Pages 若跨域接 API，浏览器必须能到达可信 HTTPS API，`PUBLIC_ORIGIN` 精确允许 Pages 的 Origin，部署时构建写入新的公开 API URL。验收 API 200/304/405、DB 健康检查、错误返回、CORS、静态资源及媒体 404、手机与校园网访问、所有食堂导航和特色字段。学校域名、TLS 和服务开放批准后，再经用户批准切换入口。保留旧 Pages/旧 API 和上一个镜像摘要。只读切换失败可指回旧入口；若未来新后端已有写入，先冻结、备份、核对增量再回切，避免双写和丢失提交。

学校需确认的事项包括 `.nju.edu.cn` 子域、校内 DNS 和证书签发续期，校园网或公网开放范围及 80/443/反向代理接入，备案或学校安全评审要求，以及生产备份的校内异地存储授权。未来若启用统一身份认证，申请对接资料、测试环境、回调地址、字段权限和数据留存规则。若启用外部 AI，申请网络出站、供应商及数据处理审批，明确可传字段、账单归属、配额与密钥管理。若要让 CI 触发校内更新，另取得学校批准的发布通道；默认 GitHub Actions 仅构建，VM 从出站通道拉取，经人工核准版本和堡垒机会话部署。[南大统一身份认证服务通知](https://itsc.nju.edu.cn/9c/f2/c21415a498930/pagem.htm)

## 长期运行与下一会话

- 优先逐步补齐共享发布流程：预检磁盘、registry、备份和配置 → 获取固定摘要 → 备份 → 具锁迁移 → 更新 web/api → 回路健康检查 → 写入发布记录。失败停止于可核对的步骤。回滚时应用回退到上一份摘要，数据库需要兼容性确认，破坏性迁移用单独演练过的恢复或前向修复。
- 初始化和日常更新共用 Compose/迁移脚本，通过服务器侧受限操作权限调用。生产凭证进入私有文件或获批 secret 管理。版本发布后交由受限账号运行，root 用于已批准的系统管理。日常备份可用 systemd timer，保存数据库、已批准图片和私有对象清单，实施加密异地备份和定期实恢复。诊断输出状态、镜像摘要、备份年龄、磁盘、证书和脱敏日志。
- 下一阶段以本文件与 [部署](DEPLOYMENT.md)、[迁移](MIGRATION.md)、[安全](SECURITY.md) 为入口。评审离线发布改动后，构建提交对应的正式候选包。先在独立持久卷验证目录导入，跟现有 Pages 对比场所、楼层、窗口和特色标记。生产入口获批后，再验收校园网、域名和 HTTPS。系统广泛更新、业务库写入和入口调整各自审批。若项目所有者另有仓库之外的生产实例，先核对其部署平台或入口，访问凭证通过私有渠道配置。

## Docker 安装和离线发布 · 2026-11-30

本次批准安装 Docker、Compose 和所需依赖，并演练离线发布。服务器现有 Docker 29.1.3、Compose 2.40.3，`docker` 和 `containerd` 已运行并设置开机启动。`dpkg --audit` 为空，SSH 及双 exporter 仍在监听。变更前基线和脱敏安装日志保存在服务器的 `/var/lib/nju-foodmap-ops/`。APT 首次命令达到终端超时，后续核对了软件包状态与两个服务。服务器通过 `public.ecr.aws/docker/library/nginx` 实际拉取过固定摘要的 amd64 镜像。

若服务器停止外网出站，构建环境可以继续下载基础镜像和 npm 依赖。用 GitHub Actions 的 **Build offline release** 工作流手动构建，或在可联网的 Docker 构建机上执行 `bash scripts/package-offline-release.sh <输出目录>`。两个入口使用现有 Dockerfile，构建目标为 `linux/amd64`，发布包包含 web、api、PostgreSQL 三张镜像、Compose 配置、初始化脚本、版本与摘要清单。GitHub 工作流须随发布代码进入仓库后才能运行。构建端应单独记录打包命令输出的外层 SHA-256，并通过学校堡垒机文件传输上传包。基础镜像可用 `NODE_BASE`、`NGINX_BASE`、`POSTGRES_BASE` 指定经过核验的兼容镜像引用与摘要。[Docker 镜像导出](https://docs.docker.com/reference/cli/docker/image/save/)

在服务器读取版本前，先按构建端记录核对整个 `.tar` 的 SHA-256。只解包小型文件，通过 `tar -xOf "$bundle" images.tar.gz | docker load` 流式导入镜像，其中 `bundle` 指向校验通过的发布包。用 `SHA256SUMS` 验证配置文件和镜像归档。`IMAGES` 记录镜像配置 SHA-256 和架构，配置摘要可以用 `docker image save` 导出的 `manifest.json` 复核。Docker 的镜像存储实现可能显示不同的 `.Id`。将 `RELEASE` 的版本填入 `FOODMAP_RELEASE`，按 [部署说明](DEPLOYMENT.md) 在服务器侧配置权限受限的 `.env`。现有生产实例应先保存数据库备份，再核查迁移与镜像回退方案。启动时使用同一个 Compose 项目名、数据卷和生产媒体目录。

```sh
set -o pipefail
tar -xOf "$bundle" images.tar.gz | docker load
docker compose -f compose.yml -f deploy/compose.offline.yml config --quiet
docker compose -f compose.yml -f deploy/compose.offline.yml up -d --no-build --pull never
```

目标机只需短暂存放一个压缩传输包。确认镜像和运行状态后，删除本次上传的归档及临时构建目录，回滚包保存在校内受控存储或构建端。保留生产镜像、发布记录、配置和备份，按标签清理明确过期的镜像。演练用的 Compose 项目、卷、容器和镜像单独删除。[Compose 离线启动参数](https://docs.docker.com/reference/cli/docker/compose/up/)

### 本次验收结果

- Windows 构建的 217.8 MiB 演练包通过堡垒机文件传输抵达服务器，外层 SHA-256 与本地一致，三张 `linux/amd64` 镜像的配置摘要导入前后一致。Compose 使用本地镜像和 `--no-build --pull never` 成功启动，数据库健康并应用 1 条结构迁移。
- 首页、带哈希的 gzip JavaScript、CSS、食堂 WebP、校园底图 JSON、`/backend/health`、`/backend/api/catalog` 均返回 200。目录接口的 ETag 条件请求返回 304，POST 返回 405，缺失静态资源返回 404。
- 初始库未导入目录种子。API 返回空场所、楼层和窗口，SQL 核对四张目录表都为 0 条。这次结果验证了空库迁移与读取，正式候选还需完成带数据的界面和目录对照。
- 演练网络 `Internal=true`，宿主机的 `127.0.0.1:18080` 未形成监听。HTTP 用服务器进入 Nginx 容器网络命名空间访问，健康和目录请求经过 Nginx 代理。正式候选须另外验收宿主机监听及学校网络入口。
- 演练项目完成验收后已删除容器、数据库卷、内部网络、演练镜像标签、上传包和临时目录。Windows 原始演练包留作可复查的构建产物。

## 2026-12-05 校内首发 · 855b070

- 本次生产镜像由 GitHub Actions 从 `855b07016ab2f30e8d2b1afe4711f72878ffd879` 构建。通过学校堡垒机上传发布包后，校验外层 SHA-256、配置文件和镜像配置摘要，离线加载到虚拟机。外层 SHA-256 为 `8fc413a2c0baa33663efeb0a607f1d04cf543daaec9377586a723a5d570d5d36`。[构建记录](https://github.com/shunshun-968/nju-xianlin-food-map/actions/runs/47509568997)
- 生产项目名为 `nju-foodmap`。配置根目录为 `/opt/nju-foodmap`，版本文件位于其 `releases/<完整提交号>` 下。Compose 依次使用 `compose.yml`、`deploy/compose.offline.yml` 和该版本的 `compose.campus.yml`。通过 `--env-file /opt/nju-foodmap/.env` 读取服务器本地配置，文件权限为 0600。Nginx 宿主监听为 `10.28.130.175:80`，由学校 BigIP 终止 TLS。API 和 PostgreSQL 端口只在容器网络内开放。Docker 已设为开机启动，Web、API、数据库的重启策略为 `unless-stopped`。
- 生产数据库从空库开始，应用 10 条迁移，再用本版本的仓库目录初始化 7 个场所、13 个楼层、156 个窗口。既有 Pages 入口保持运行。窗口实拍从 Web 镜像的静态文件提供，其他公开文件使用 `/opt/nju-foodmap/storage/public`，用户上传使用独立的 Docker 卷 `nju-foodmap_uploads`。
- 先在 `127.0.0.1:18080` 验收，再切换 BigIP 后端。校内客户端通过正式 HTTPS 域名验证首页、JS/CSS、窗口照片、健康和目录接口、ETag、公开评论、游客权限、CAS 跳转及学校登录页。容器内也已访问 CAS 验票端点。用户已用真实校园账号验证登录并返回地图，服务器确认建立了有效 `nju-cas` 会话。验收后将互动写入开关设为 `1`，再次验证游客写入返回 401。精确 CAS 回调路径为 `https://xlfm.nju.edu.cn/backend/auth/cas/callback`，实际发送的 `service` 附带每次登录生成的 `state`。应用退出结束本站会话。
- 初始数据库备份为 `/opt/nju-foodmap/backups/bootstrap-855b070.dump`。用镜像内的 PostgreSQL 16.16 工具创建并恢复到临时库，复核场所、楼层、窗口、迁移数量。临时库已删除。GitHub CI 的独立恢复步骤仍需采用与目标同主版本的备份客户端，当前失败信息涉及 PostgreSQL 16 不支持的 `transaction_timeout`。站点首发验收后已删除服务器上的 265 MiB 上传包，并停止两项 HTTP 探测服务。[CI 记录](https://github.com/shunshun-968/nju-xianlin-food-map/actions/runs/47496911335)

本次首次切换的回退入口为服务器上的 `/var/lib/nju-foodmap-ops/deploy-855b070.sh rollback`，由持有授权的堡垒机会话运行。它将应用 Web 重新绑定到本机 18080，若 80 空闲则恢复临时探测页。后续版本升级前应另行备份业务数据库和图片卷，并保留上一个发布镜像及版本目录。
