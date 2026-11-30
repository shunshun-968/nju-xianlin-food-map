# 窗口资料与互动

## 依赖与数据边界

`app.stalls.id` 将窗口资料与地图模型、互动和收藏关联。`002_window_profiles.sql` 为窗口增加上线状态、早餐和额外服务面字段，并创建 `app.stall_profiles` 存储名称、展示编号、售卖内容、官方图片和资料核实状态。菜品仍使用 `app.dishes`。发布时保留原窗口 ID 和已存在的同名菜品 ID，移除的菜品转为不可用。改名和暂时下线保留收藏和既有评分关联。窗口详情的布局、样式、文案和组件均位于 React。后端的只读目录返回结构化字段，窗口卡片改版可以只调整前端。 [窗口资料组件](../src/components/community/WindowProfile.tsx) · [目录 API](../server/catalog.mjs)

只发布前端时，在离线 Compose 配置中设置 `FOODMAP_WEB_RELEASE` 指向新的 Web 镜像标签，`FOODMAP_API_RELEASE` 和 `FOODMAP_DB_RELEASE` 继续指向已有版本。使用原 Compose 项目、配置和数据卷，执行 `docker compose -f compose.yml -f deploy/compose.offline.yml up -d --no-deps --no-build --pull never web`。新增业务字段时再版本化调整 API 与数据库迁移。 [离线 Compose 配置](../deploy/compose.offline.yml)

`003_community.sql` 建立校园账号会话和互动权限。`004_direct_comments.sql` 将新评论和配图设为直接公开，并撤除审核队列和举报端点。历史未公开内容保持原可见性，作者可在「我的评论」编辑后公开或删除。点赞与收藏以用户和窗口为联合主键，PUT/DELETE 支持重试。收藏和自己的评论按本人查询。数据库 RLS、事务角色与应用接口共同约束访问。网站公开昵称，不直接向浏览器返回校园账号或认证属性。

两位开发者在各自账号通过已获准的 CAS 首次登录后，由数据库管理员通过私有连接核对 `provider='nju-cas'` 和已确认的身份映射，仅将对应的 `app.users.role` 设为 `admin`。管理员可从账号面板的「窗口维护」选择窗口，包括已下线窗口。新资料发布后，当前页面重新读取目录，其它已打开的页面在回到前台或至多约 30 秒后重新读取。内容相同时复用原目录对象。

经过授权的官方图片由开发者用现有文件管理流程放到 `storage-data/public/official/`，在维护表单填 `official/文件名.webp` 等资源 Key。评论可附带最多 4 张、合计不超过 8 MiB 的 JPEG、PNG 或 WebP 照片。服务验证真实格式和尺寸、拒绝动画，将照片重编码为 WebP 后存入 API 私有卷，并在同一数据库事务中登记评论与配图。窗口的「用户图片」按已公开评论汇总照片，点击「查看原评论」按评论 ID 定位。删除评论时同时清理配图。默认单账号每个上海自然日最多成功上传 10 张，同时最多保留 100 张用户图片，短时间的上传和写入另有限流。正式运营备份要同时覆盖数据库、私有图片卷和官方图片目录。

有图评论沿用 `POST /api/community/stalls/:stallId/comments`，以 multipart 表单提交 `body` 和重复的 `photos` 字段。纯文字继续用 JSON。公开评论读取结果包含 `images`，图片汇总包含 `commentId`，`GET /api/community/stalls/:stallId/comments/:commentId` 返回指定公开评论。部署此变更时需要配套更新 Web、API 和数据库迁移，反向代理须允许照片与 multipart 表单开销。

## 本地隔离运行

使用独立 PostgreSQL 16 以上的可丢弃数据库。先运行 `npm run db:migrate` 和 `npm run db:seed`。本地 Node API 使用专用数据库登录角色 `foodmap_api`，角色权限由 `database/access.sql` 授予。将本地 API 的 `HOST`、`PUBLIC_ORIGIN` 分别设为 `127.0.0.1`、`http://127.0.0.1:5173`。开发站点使用 `VITE_DATA_SOURCE=api`、`VITE_API_URL=/backend`、`VITE_BASE_PATH=/`。Vite 将 `/backend` 转发至本机 Node API，Compose 中则由 Nginx 转发。

隔离环境可设置 `FOODMAP_AUTH_MODE=mock`、`FOODMAP_ENV=isolated`、`FOODMAP_ENABLE_WRITES=1`，并为 `FOODMAP_SESSION_KEY` 生成一处仅供当前测试使用的随机值。模拟账号需同时满足隔离环境和 loopback 公开入口条件，`/backend/auth/login?mock=测试标识` 的标识使用 ASCII 字母、数字、连字符或下划线。测试分配管理员时只更新 `provider='isolated-mock'` 下的测试用户。

在使用默认模拟账号 `visitor` 的本地验收站点上，可设置 `VITE_COMMUNITY_MOCK_LOGIN=1` 开启模拟登录界面，并将此账号的公开昵称设为「仙林体验员」。窗口链接附加 `#community` 可直接打开「评论与图片」。游客可写草稿和选照片，登录后回到同一窗口手动发表。桌面可将照片拖入添加区，手机点「添加照片」从系统相册选取。

`npm test` 包含 CAS 协议边界测试，`npm run test:db` 用 `FOODMAP_TEST_DATABASE=1` 在初始化了目录的隔离数据库验证权限、并发、直接发表和配图存储。数据库恢复演练用的既有综合测试会留下合成备份数据，每轮全量测试从新的隔离库启动。

## CAS 边界及上线条件

令牌由服务端使用信息中心批准的 HTTPS 校验端点验证。回调先核对浏览器发起登录的短时状态，再用登录时完全相同的 `service` 值验票。浏览器用 HttpOnly 会话 Cookie，正式 HTTPS 配置还会设置 Secure。游客可在原窗口输入评论草稿，原窗口链接和浏览器会话内的草稿在登录跳转后恢复。注销结束本站会话。服务端环境配置、反向代理、CAS 校验和公开目录应在独立预发布环境逐项验证。 [Apereo CAS 协议](https://apereo.github.io/cas/development/protocol/CAS-Protocol-Specification.html)

生产默认 `FOODMAP_AUTH_MODE=disabled`、`FOODMAP_ENABLE_WRITES=0`。校方需确认 CAS 的 `/login`、服务票据校验端点、可用的稳定用户标识、服务登记标记及校园账号范围。拟定回调路径为 `/backend/auth/cas/callback`，实际 `service` 同时包含 43 字符的随机 `state` 查询参数。需要信息中心确认允许该固定路径附带状态参数，并对登录与验票采用一致的精确匹配。如果平台只接受无查询的固定字符串，先与信息中心确认受支持的状态绑定方式。边缘代理访问日志须对回调 URL 查询参数脱敏，项目自带 Nginx 已关闭 `/backend/auth/` 的访问日志。

真实 CAS 联调需要可访问的 HTTPS 域名、可信证书、获准的校园内外访问范围、CAS 测试账号与 API 主机到校方校验端点的连通性。先完成 [接入验证](NJU-HTTPS.md)，据此提供可实际访问的站点和精确登记信息，再经审批开启互动写入。版本交付沿用离线镜像包，全量发布与生产卷变更另行确认。
