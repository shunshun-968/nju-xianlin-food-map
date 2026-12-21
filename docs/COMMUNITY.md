# 窗口资料与互动

## 依赖与数据边界

`app.stalls.id` 将窗口资料与地图模型、互动和收藏关联。`002_window_profiles.sql` 为窗口增加上线状态、早餐和额外服务面字段，并创建 `app.stall_profiles` 存储名称、展示编号、售卖内容、官方图片和资料核实状态。菜品仍使用 `app.dishes`。发布时保留原窗口 ID 和已存在的同名菜品 ID，移除的菜品转为不可用。改名和暂时下线保留收藏和既有评分关联。窗口详情的布局、样式、文案和组件均位于 React。后端的只读目录返回结构化字段，窗口卡片改版可以只调整前端。 [窗口资料组件](../src/components/community/WindowProfile.tsx) · [目录 API](../server/catalog.mjs)

只发布前端时，在离线 Compose 配置中设置 `FOODMAP_WEB_RELEASE` 指向新的 Web 镜像标签，`FOODMAP_API_RELEASE` 和 `FOODMAP_DB_RELEASE` 继续指向已有版本。使用原 Compose 项目、配置和数据卷，执行 `docker compose -f compose.yml -f deploy/compose.offline.yml up -d --no-deps --no-build --pull never web`。新增业务字段时再版本化调整 API 与数据库迁移。 [离线 Compose 配置](../deploy/compose.offline.yml)

`003_community.sql` 建立校园账号会话和互动权限。`004_direct_comments.sql` 将新评论和配图设为直接公开，并撤除审核队列和举报端点。历史未公开内容保持原可见性，作者可在「我的评论」编辑后公开或删除。点赞与收藏以用户和窗口为联合主键，PUT/DELETE 支持重试。收藏和自己的评论按本人查询。数据库 RLS、事务角色与应用接口共同约束访问。公开作者资料使用昵称和头像。CAS 返回的账号标识仅通过当前用户的 `/backend/auth/session` 返回，在本人个人主页展示。

`009_account_profiles.sql` 按注册顺序分配编号。CAS 与模拟登录的新用户采用「食光用户1」「食光用户2」等默认昵称。已有账号按创建时间补齐编号，保留自定义昵称，并将旧默认昵称「食光用户」更新为带编号的昵称。六种默认「食」字头像颜色按编号轮换，修改昵称后仍显示原颜色。

个人主页的「回复」按时间倒序展示其他用户回复给自己的公开内容。它包含原评论摘要，支持点赞，并可打开窗口中的对应回复。每次登录为浏览器建立独立的本站会话。同一南大账号可在多台设备使用同一份个人资料和收藏，退出只注销当前浏览器的本站会话。

新增管理员时，先由获准的校园账号通过 CAS 首次登录，再由数据库管理员通过私有连接核对 `provider='nju-cas'` 和实际校园账号映射，将对应的 `app.users.role` 改为 `admin`。撤销权限时恢复原角色。角色保存在数据库中，无需改动前端或部署。用户刷新页面即可更新入口显示，后台 API 每次请求都会按当前角色检查权限。管理员可从个人主页进入「管理后台」查看运营概览、编辑窗口资料（含已下线窗口）和巡检评论。新资料发布后，当前页面重新读取目录，其它已打开的页面在回到前台或至多约 30 秒后重新读取。内容相同时复用原目录对象。

`011_admin_panel.sql` 增加窗口多图和评论管理。编辑器可直接上传 JPEG、PNG 或 WebP，每个窗口最多发布 12 张官方图，单批合计不超过 8 MiB。图片在发布前保存在 API 私有卷，发布后首张作为封面，原有 `official/` 静态图片继续可用。评论可附带最多 4 张、合计不超过 8 MiB 的照片。官方图与评论图均校验实际格式和尺寸、拒绝动画，并转为 WebP。窗口的「用户图片」按已公开评论汇总照片，点击「查看原评论」可定位评论。管理员下架后，评论作者仍可在个人主页查看。永久删除同时清理子回复与配图。默认单账号每个上海自然日最多成功上传 10 张评论图，同时最多保留 100 张用户图片，短时间的上传和写入另有限流。正式运营备份同时覆盖数据库、私有图片卷和原有官方图片目录。

有图评论沿用 `POST /api/community/stalls/:stallId/comments`，以 multipart 表单提交 `body` 和重复的 `photos` 字段。纯文字继续用 JSON。公开评论读取结果包含 `images`，图片汇总包含 `commentId`，`GET /api/community/stalls/:stallId/comments/:commentId` 返回指定公开评论。部署此变更时需要配套更新 Web、API 和数据库迁移，反向代理须允许照片与 multipart 表单开销。

## 本地隔离运行

随仓库分发的窗口实拍保存在 `public/media/windows/`，由 Node API 通过 `/backend/media/windows/…` 提供，照片随 API 镜像打包。拉取仓库后按本节启动本地 API，迁移服务器时重建或更新 API 镜像。静态演示从站点自身的 `media/windows/` 读取同一批实拍。南门餐车的资料按全站昼夜切换实拍分组。

使用独立 PostgreSQL 16 以上的可丢弃数据库。先运行 `npm run db:migrate` 和 `npm run db:seed`。本地 Node API 使用专用数据库登录角色 `foodmap_api`，角色权限由 `database/access.sql` 授予。将本地 API 的 `HOST`、`PUBLIC_ORIGIN` 分别设为 `127.0.0.1`、`http://127.0.0.1:5173`。开发站点使用 `VITE_DATA_SOURCE=api`、`VITE_API_URL=/backend`、`VITE_BASE_PATH=/`。Vite 将 `/backend` 转发至本机 Node API，Compose 中则由 Nginx 转发。

隔离环境可设置 `FOODMAP_AUTH_MODE=mock`、`FOODMAP_ENV=isolated`、`FOODMAP_ENABLE_WRITES=1`，并为 `FOODMAP_SESSION_KEY` 生成一处仅供当前测试使用的随机值。模拟账号需同时满足隔离环境和 loopback 公开入口条件，`/backend/auth/login?mock=测试标识` 的标识使用 ASCII 字母、数字、连字符或下划线。测试分配管理员时只更新 `provider='isolated-mock'` 下的测试用户。

登录弹窗根据 `/backend/auth/session` 返回的模式显示对应按钮。默认模拟账号为 `visitor`。窗口链接附加 `#community` 可直接打开「评论与图片」。游客可写草稿和选照片，登录后回到同一窗口手动发表。回复、评论修改和昵称草稿留在当前标签页。窗口图文草稿按管理员账号和窗口保存在当前浏览器。桌面可将评论照片拖入添加区，手机点「添加照片」从系统相册选取。

`npm test` 包含 CAS 协议边界测试，`npm run test:db` 用 `FOODMAP_TEST_DATABASE=1` 在初始化了目录的隔离数据库验证权限、并发、直接发表和配图存储。数据库恢复演练用的既有综合测试会留下合成备份数据，每轮全量测试从新的隔离库启动。

## 校内 CAS 配置

正式域名 `https://xlfm.nju.edu.cn/` 通过校园网和学校 VPN 访问。学校已授权全体师生使用统一身份认证，并放行 `https://xlfm.nju.edu.cn/backend/auth/cas/callback?state=…`。应用使用配置的公开 HTTPS 地址生成 `service` 和 Secure、HttpOnly 会话 Cookie，适配 BigIP 在前端终止 TLS 的部署。回调先核对浏览器发起登录的短时状态，再用登录时完全相同的 `service` 值验票。注销仅结束仙林食光会话。学校统一身份认证维持自己的会话。

校内启用时，在 API 私有环境配置以下值，并设置随机的 `FOODMAP_SESSION_KEY`。`FOODMAP_ENABLE_WRITES=1` 开启评论、点赞、收藏及个人资料编辑。新版本需配套更新 Web、API 和数据库迁移。

```dotenv
PUBLIC_ORIGIN=https://xlfm.nju.edu.cn
FOODMAP_AUTH_MODE=cas
FOODMAP_CAS_LOGIN_URL=https://authserver.nju.edu.cn/authserver/login
FOODMAP_CAS_VALIDATE_URL=https://authserver.nju.edu.cn/authserver/p3/serviceValidate
```

API 主机需可访问校方校验端点。校内端到端验收用校园账号核对跳转、原窗口及草稿恢复、本人账号显示和本站退出。外层代理日志须对回调查询参数脱敏，项目 Nginx 对 `/backend/auth/` 关闭访问日志。 [HTTPS 对接记录](NJU-HTTPS.md)
