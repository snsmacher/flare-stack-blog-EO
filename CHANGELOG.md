# 更新记录

本文件只记录本仓库自己的版本线，从 1.0.0 起算。移植上游改动时，条目里会注明对应上游哪个版本。

版本号语义化：`MAJOR` 表示数据层或运行时换了（需要迁移/重新配置），`MINOR` 表示加功能，`PATCH` 表示修 bug 与内部整理。

## [1.7.1] - 2026-12-26

### 修复

- **超过约 6 MB 的文件上传失败**：EdgeOne 云函数的请求体上限为 6 MB，而应用此前允许上传 10 MB 图片与 8 MB 站点素材。两者的上传上限改为 5 MB 并在发送前提示；从链接导入的图片由服务端下载、不经过请求体，仍限 10 MB，超限提示与本地上传分开。

### 变更

- **导入 Markdown 时图片最多 3 张并发上传**，此前逐张上传。某张本地图片失败后不再发起新的上传。
- **`/assets/` 长缓存**：新增 `edgeone.json`，为带哈希文件名的构建产物设置 `Cache-Control: public, max-age=31536000, immutable`。
- **删除 `PATCH.md`**：一次性补丁说明，内容保留在 git 历史与 1.5.0 前后的 CHANGELOG 中；代码注释中指向它的引用一并移除。

### 说明

- 无数据库迁移，无新增依赖。

---

## [1.7.0] - 2026-12-21

移植上游 v3.16.1、v3.17.0。本次上游没有触及 `src/lib/db`、`migrations`、`src/lib/env`、`src/lib/queue`，表现层按 README「跟进上游」规则直接采用；`media.service.ts` 中与对象存储相关的调用（`Storage.putObject`）逐处保留为 EO 实现。

### 新增

- **导入 Markdown**（移植上游 v3.17.0）：后台文章列表可选择一个 `.md` 文件，或一个包含文章及其图片的文件夹，导入为草稿并在编辑器中打开。本地图片与内嵌图片存入媒体库，远程图片下载后存入媒体库，存不进的保留原地址并在提示中列出；没有一级标题时使用 front matter 中的标题；非 UTF-8 文件会被拒绝并说明原因。

### 修复

- **按实际格式保存图片**（移植上游 v3.16.1）：上传格式标注有误的图片（如内容为 JPEG、扩展名为 `.png`）不再被拒绝，而是按字节判定的真实类型改名、改类型后保存，存储键、响应类型与 Media 记录三者一致；上传、替换、从链接导入图片失败时，提示中说明具体原因。
- **从链接导入图片限流**（移植上游 v3.17.0）：文件超过 10 MB 即停止下载并提示，不再先下载完整个文件。
- **后台首帧占位**（移植上游 v3.17.0）：文章、媒体、友链、API Key 等页面的骨架屏与手机顶栏主操作按钮从第一帧起就按真实尺寸绘制，减少加载时的跳动。

### 说明

- 无数据库迁移，无新增依赖。
- 未移植上游的 `scripts/agent-worktree.ts`（针对 D1 迁移的开发辅助脚本）、`.agents/`、`docs/agents/` 与 CI 中固定 Bun 版本的改动；本仓库不使用。
- 上游新增的三份集成测试（`media.integration`、`media.upload.integration`、`posts.markdown.integration`）未引入，本仓库已移除集成测试。

---

## [1.6.0] - 2026-12-15

移植上游 v3.14.0、v3.15.0、v3.16.0。表现层按 README「跟进上游」规则直接采用；`src/lib/db`、`migrations` 按 PostgreSQL 重写；EO 特有的实现（进程内通知保护、尽力而为的边缘缓存清除、从 GitHub Release 下发 Agent Skill、无 Cloudflare Images）在合并中逐处保留。

### 新增

- **历史版本差异视图与 20 版本保留**（移植上游 v3.14.0）：文章历史页可在「内容 / 差异」间切换，正文逐行对比，标题、摘要、链接、发布日期、分类、标签、封面的变化单独列出；编辑器新增「查看修改」，对比当前草稿与已发布版本；每篇文章保留最近 20 个历史版本。**这替换了原先「每类快照保留 2 份、256 KB 上限」的策略**（见 ADR 0039）；已被引用的历史版本的图片可连同这些版本一起删除。
- **从链接导入图片**（移植上游 v3.15.0）：媒体库与图片选择窗口支持粘贴图片链接直接导入。
- **页脚附注**（移植上游 v3.16.0）：「设置 → 站点 → 页脚附注」可配置至多 5 条页脚文字，支持链接、图标与 `{year}` / `{author}` 占位符；原版权行成为默认附注，不再带 "All Rights Reserved"。
- **动态的图片与视频混排**（移植上游 v3.16.0）：一条动态内图片与视频按任意顺序排列，至多 50 个附件、其中至多 9 个视频；接口字段 `images` 与 `video` 合并为有序的 `attachments`。
- 下拉选择框支持方向键、Home / End 与首字母跳转；将页面图片拖入编辑器不再被当作文件上传；社交链接自定义图标覆盖问题修复（上游 v3.16.0）。

### 数据库迁移

- `migrations/0004_moment_videos.sql`：新增 `moment_videos` 表（对应上游 D1 迁移 0034），已有动态的视频迁移至其图片之后。只新增数据，不删除或改写已有数据。**本项目没有自动迁移执行器，上线前需手动执行该 SQL。**

### 变更

- `package.json` 新增依赖 `diff`（差异视图用）。
- 移除本仓库自行实现的 `REVISION_RETENTION`（每类 2 份 / 256 KB）及其测试，由上游的 20 版本统一保留策略替代。
- 移除无调用方的 `createPostRevision` 死代码。

---

## [1.5.2] - 2026-12-13

### 修复

- **`stale-while-revalidate` 从 1 小时缩到 1 分钟**：1.5.0 把公开页 TTL 缩到 15 分钟，但 SWR 仍是 3600 秒，两者叠加后「改完文章多久可见」的最坏情况是 15 分钟 + 1 小时。生产实测印证了这一点——2026-12-13 请求首页拿到 `Age: 1075`、`EO-Cache-Status: Cache Hit`，也就是 TTL 过期 175 秒后仍在供给旧 HTML。缩到 60 秒后最坏情况变成「TTL + 一次回源」，代价只是过期后第一次访问要等回源而不是秒回

### 说明

- 顺带确认了 EdgeOne Makers 上**没有可用的边缘清除通道**：`teo.CreatePurgeTask` 对 Makers 域名返回 `InvalidParameter.DomainNotFound`，因为博客域名 CNAME 到 `pages.dnsoe5.com`（Makers 边缘），不在 EdgeOne CDN 的站点库里。控制台「清除缓存」页面能选中站点是 UI 串了产品线，提交时后端必然拒绝。所以 TTL + 短 SWR 是当前唯一可行策略
- `constants.ts` 的注释同步更新，写清这两个数字是怎么定下来的

## [1.5.1] - 2026-12-13

### 修复

- **部署文档把环境变量分成两类，但 EdgeOne 只有一个入口**：1.5.0 的文档按「构建变量 / 运行时变量两个控制台入口」来写，实际控制台只有「项目设置 → 环境管理 → 环境变量」一处，不区分构建期和运行期。`docs/deployment.md`、`.env.example`、`README.md` 与 `PATCH.md` 统一改为：变量只填一遍，**是否进产物由 `vite.config.ts` 的烘焙名单决定，不由控制台分类决定**。代码无需改动——1.5.0 的烘焙名单本来就已经把密钥排除在外了

## [1.5.0] - 2026-12-13

### 变更

- **GB-s 账单调教（二）**：「动态是否存在」「分类列表」「标签列表」三个每页必读的公开查询挂进 Blob 缓存（7 天 TTL，分别由动态变更、分类变更/文章发布、标签变更/文章发布失效）——公开壳每页再省 3 次 DB 直查，强一致键（热度计数器、缓存代际门）仍走 Blob 强读

### 安全与可靠性修复（见 PATCH.md）

- **密钥不再烘焙进 SSR 包**：`vite.config.ts` 只烘焙公开配置，`DATABASE_URL`、`BETTER_AUTH_SECRET` 等密钥改为请求期从 `process.env` 读，构建期即使读到也不进产物。**应用后必须立即轮换全部密钥**，旧值已经进过往构建产物。注意 EdgeOne 控制台只有一个环境变量入口，不区分构建变量与运行时变量——变量照常填一遍即可，是否进产物由烘焙名单决定
- **边缘缓存清除不再静默成功**：EdgeOne 上没有 Workers 的 `purgeCache` 可调，清除失败现在会大声报错（内容变更仍尽力而为、不因此报 500；无清除通道是预期状态，记 `warn` 而不是 `error`，以免每次发布都污染错误通道；后台手动清缓存会直接报错而不是假成功）。公开页 `s-maxage` 从 1 小时缩到 15 分钟，TTL 成为旧页面浮出来的唯一上限
- **`db.batch()` 并发竞态**：同一 builder 跨批次并发使用现在直接拒绝并回滚，不再悄悄写错事务；批次上限 1000 条、60 秒总时限
- **限流桶不再整表清空**：桶满时按 LRU 只淘汰最久未用的桶，不再给洪水攻击一个全局重置按钮；取不到 IP 的请求单独收紧到 5 次/分钟。LRU 只能延缓、不能根治：持续不断的新 key 仍能挤掉正常用户的桶，仍是进程内限流
- **API Key 默认 90 天过期、可自定义过期**：插件级按 Key 限流打开，每 Key 每小时 600 次。已存在的 Key 不受影响（过期时间与限流设置存在 Key 行里），要生效需新建 Key 并吊销旧 Key

## [1.4.2] - 2026-11-29

缓存 TTL 只有一分钟，而博客的访问间隔大多超过一分钟：命中率看着不低，回源却几乎发生在每一次访问上，每一次回源都要跑一遍云函数、算一遍 GB-s。同时列表页每次都要从广州把整份正文快照拉到新加坡，只为算出「读几分钟」。

### 变更

- **公开页面的边缘缓存从 60 秒放宽到 1 小时**（`Cache-Control` 的 `s-maxage`，`stale-while-revalidate` 从 30 分钟放宽到 24 小时）。注释里原来写着「EdgeOne 没有 Cache-Tag 主动刷新，所以只能靠短 TTL 让新文章自己浮出来」——这个前提是错的，EdgeOne 支持按 URL、按目录、按 Cache-Tag 主动清缓存，短 TTL 并不是唯一手段。按博客的访问密度，一小时窗口把云函数调用量压下一个数量级，而发布后仍然会自动可见；要立刻可见就调一次 `CreatePurgeTask`
- **阅读时长在发布时固化进公开快照**（`PublicPostSnapshot.readTimeMinutes`）。此前列表的每一张卡片都要把正文 JSON 解析一遍才算得出分钟数，而这正是列表不能不带正文的唯一原因
- **公开列表查询不再返回正文**：`publicSnapshotForList` 在 SQL 里用 `jsonb - 'contentJson'` 把正文从快照里减掉，作用于首页、分页列表、置顶、按 id 批量取、sitemap 五条路径。旧快照没有 `readTimeMinutes`，它们的阅读时长只能从正文算，所以投影对它们原样返回——`jsonb_exists` 一次判断，不需要回填历史数据
- 缓存策略与快照映射各补了一组断言（`workers-cache-policy.test.ts`、新增 `public-snapshot.test.ts`）

### 说明

- 正文仍在快照里，文章详情页照旧读整份快照
- 旧文章改一次发布就会带上 `readTimeMinutes`，之后就自动瘦身；没再发过的旧文章行为与之前一致

## [1.4.1] - 2026-11-28

数据库和函数不在同一地域，一条新连接要付三个往返才轮到第一条语句。默认的「不保活 + 30 秒回收」让稀疏流量下大部分请求都在重连，而这笔等待还全额计入 GB-s。

### 变更

- **连接池保活**：`min` 之前没有设置（pg-pool 默认 0），`idleTimeoutMillis` 是 30s——博客这种流量，安静一分钟池子就空了，下一个请求要重新走 TCP 握手 → PostgreSQL 启动 → 认证三步，才发出第一条语句，跨境一次约 200ms。现在默认保两条热连接，新增 `PG_POOL_MIN` 可调（夹在 `PG_POOL_MAX` 以内，填 `0` 退回旧行为），空闲回收放宽到 5 分钟。`poolSize` 与 `poolMin` 的夹取逻辑补了单测，避免再出现「环境变量写错被 pg-pool 静默当成默认值」
- **测试里 `findBy*` 的等待上限**：Testing Library 默认 1s，量的是「机器没在同时干别的」。这套 234 个文件的套件按 24 线程并发，其中几个文件首次转换 Mermaid / KaTeX / sonner 就要几秒，于是 `toast`、`category-select`、`content-renderer` 三个文件在满载时随机变红、单独跑全绿，push 前的门禁因此不可信。加全局 `asyncUtilTimeout: 5s`（`src/tests/setup-testing-library.ts`）——它是活性检查，不是性能断言，真正卡死的用例照样会失败

## [1.4.0] - 2026-11-28

1.3.0 之后的两条工作线并成一个发行版：一轮审计修复（收回不会报错但会静默出问题的地方），加上 AI 摘要、后台搜索的 pg_trgm 加速与 KV 自适应后端。

### 新增

- **AI 摘要**：编辑器信息区一键生成文章摘要（≤500 字符），结果填入摘要框供人工审改后再保存——不用再手动把全文丢给 AI。Provider 走 OpenAI 兼容协议，默认接 EO AI 网关（ai-gateway.edgeone.link/v1），模型与 API 密钥在后台「设置 → AI」填写；密钥仅服务端读取，admin 快照脱敏。生成不自动落库，人在回路
- 后台新增「设置 → AI」页（网关地址 / 模型 / 密钥，独立修订 CAS）
- `contentPlainText`：TipTap 文档纯文本提取（AI 摘要与分享文案共用）

### 变更

- **后台搜索 pg_trgm 加速**：新增 pg_trgm 扩展与 posts/moments/comments/media/user 文本的 GIN trigram 索引（迁移 0003）；后台搜索查询从 `strpos(lower(…))` 换成可吃索引的 `ILIKE '%…%'`（通配符已转义，语义不变）。公开搜索仍是进程内索引（ADR 0037）
- **KV 后端自适应**：控制台把 KV 命名空间绑定到云函数项目后，运行时探测到 `EO_KV` 全局变量就把「最终一致即可」的缓存键交给原生 KV；强一致键（热度计数器、缓存代际门）永远留在 Blob。没绑定则整层回退，行为不变。注意：EO 官方文档仍写 KV 仅边缘函数可用，实际以运行时探测为准

### 修复

- **`db.batch()` 的字段映射**：批处理曾把语句文本直接交给驱动，结果按列名返回（`save_token`），而调用方读的是 drizzle 的字段名（`saveToken`）——发布、下架、带图的草稿保存、改标签、改动态图片都拿到 `undefined`，表现为「写进去了但接口说没写」：标签与动态返回 `EDIT_CONFLICT`，发布返回缺 `saveToken` 的结果。现在语句走一个绑定到同一连接的 drizzle session，事务与映射都保住。`src/lib/db/batch.ts` 拆出来单独可测，`batch.test.ts` 覆盖映射、事务边界、回滚与坏连接处置
- **后台评论列表的 `json_extract`**：这是 SQLite 的函数，PostgreSQL 没有，评论管理一打开就报 `42883`。改用 `->>'title'`（同仓库其它四处本来就是这么写的）
- **「重建搜索索引」会把函数撑爆**：重建走的是「一次把全站文章的快照读回内存、再一次性写库」，每篇快照都含整份正文 JSON，文章到四位数时云函数的 1 GB 必然不够（这是后台那个按钮一点就炸的路径）。现在按 `post_id` 游标分页，每页 100 篇算完立刻落库，移出索引的孤儿行与版本号最后一次性提交——重建期间各实例照旧用内存里已有的索引，不会看到半成品
- **文章详情的正文被写进 HTML 两次**：loader 返回整个 Post（含 `contentJson`），组件又读 dehydrate 后的查询缓存，同一份正文在 `__TSR__` 里出现两遍，长文页面等于白传一份。`head` 真正需要的只有标题/摘要/日期/标签/封面，加上「要不要加载数学与代码样式」两个布尔，现在只传这些
- **渲染正文时深拷贝整篇文档**：`withUniqueHeadingIds` 用 `structuredClone` 复制整棵 TipTap 树，只为给标题写 id——每次渲染文章页都做一次全量深拷贝。改成只复制标题所在的路径，其余节点原样复用
- **迁移账目对不上**：`0001_moments.sql` 是手写的，既没进 `_journal.json` 也没有对应快照，于是 `bun run db:generate` 会认为「动态」这套表还不存在，把同一份 DDL 再生成一遍（新库照跑、老库直接报错）。补上 journal 条目与 `0001_snapshot.json`，`db:generate` 现在报告无差异
- **`content-renderer.test.ts` 在慢机器上必然超时**：`beforeAll` 里那次首导入写死了 60s，压过了配置里的 240s；它要拉 Mermaid、KaTeX 与编辑器 node view，冷缓存下光转换就 36s，于是测试一进门就红。去掉显式值，改用全局 `hookTimeout`（与 `seo.test.ts` 同一处理）
- **直链视频的网页解析**：`HTMLRewriter` 是 Cloudflare 的全局，Node 运行时不存在，任何 HTML 地址都抛 `ReferenceError` 并被 catch 成「不可达」，表现为「有的地址永远识别不了、有的又能」。改为读出 `<head>` 文本后用正则取 `<meta>` 与 `<title>`；`readUpTo` 换成 `readHeadText`，仍然只下到 `<body>`
- **主题预览页可被公开缓存**：`_public` 布局对所有页面一律返回 `CACHE_CONTROL.html`，而带预览参数的渲染只有该管理员的会话才认——别人访问同一地址可能拿到草稿样式。带 `themePreview` 时现在返回 `private`
- **`/stats.js` 会把上游错误缓存一小时**：上游 502/404 时照样写 `max-age=3600`，且没有 try/catch，超时直接 500。现在失败返回空脚本加 `no-store`，正常分支补上 `s-maxage`
- **`/api/send` 上游超时变 500**：埋点是 fire-and-forget，现在失败返回 204；同时限定转发的 HTTP 方法（`new Request` 遇到 CONNECT/TRACE 会抛）
- **限流桶可被无限撑大**：鉴权路径把 `pathname` 拼进桶名，任何 `/api/auth/<随机串>` 都会新开一个桶，一小时窗口内的唯一 key 数就是内存上界。现在只有已知路径各占一桶、其余共用一个，桶总数超过两万直接清空
- **图片的边缘缓存比设计短 24 倍**：取图路由用的是 `CACHE_CONTROL.public`（1 小时），应为 `media`（1 天）

### 变更

- **环境变量烘焙补齐**：`TURNSTILE_SECRET_KEY`、`UPDATE_CHECK_REPO`、`LOCALE`、`ENVIRONMENT` 之前只在 `serverEnv` 里通过 `{...process.env}` 读，而 Vite 的 `define` 替换不了对象展开——它们在构建期根本没有被烘焙，只能指望运行时补丁。补进 `envGetters` 后，构建期字面量与请求期懒读两条路都通
- **Turnstile 缺密钥不再无声**：密钥读不到时两条校验路径都是 fail-open，等于静默关闭人机验证。第一次遇到时现在打一条 warning
- **连接池加固**：`PG_POOL_MAX` 的非法值不再被 pg-pool 静默当成 10（现在夹在 1–10），并补 `statement_timeout` 30s、`query_timeout` 35s、`maxLifetimeSeconds` 1800——D1 每条语句有平台级超时，PostgreSQL 没有，一条等锁的语句会一直占着连接，池子占满后整个实例都在等连接
- **`patch-eo-handler.mjs` 的 pg-pool 补丁加断言**：替换前先确认 `esm_exports<N>` 真的导出 `default`，否则直接失败退出。原先「替换成功」也可能是 `class X extends undefined`，要等容器加载 `handler.js` 才全站 500
- **新增迁移 `0002_posts_public_published_at`**：公开列表与 sitemap 都按 `public_snapshot_json->>'publishedAt'` 排序，排序键在 JSON 里、用不上任何索引，每次翻页都要把匹配到的整批行排序。补一条同方向的表达式索引（`WHERE public_snapshot_json IS NOT NULL`）。**部署时会跑这条迁移，先建索引再上代码**
- `AGENTS.md` 的目录地图修正：缓存策略在 `src/features/cache/`，不在 `src/lib/cache/`；同时写清手写迁移必须同步 `meta/`

## [1.3.0] - 2026-11-15

### 新增

- **四套主题**（移植上游 v3.13.0/v3.13.1）：「经典」（原样式）、「名片」、「沉浸」、「侧栏」，各有自己的页面骨架、导航与卡片样式；后台选择后所有公开页面即时换用，默认仍是「经典」。主题预览：改动保存前即可在预览栏看到效果
- **后台新增「个性化」页面**：主题、主色（色相）、封面图与焦点位置（可拖动）、头像、品牌标识、标语集中一处，旁边是公开页面的实时预览；站点图标上传一份即用（本仓库不接 Cloudflare Images：原图按固定路径各存一份、不做按需缩放，`resized` 恒为 false）
- **导航菜单分组**：一个导航链接下可挂一组子链接（最多 6 个），四套主题各自以菜单形式展开
- **后台界面全面重设计**：侧边导航（概览｜内容｜互动｜站点）+ 命令面板；「概览」集中待处理事项（就地回复）与每日访问趋势（Umami）；文章列表更紧凑、带访问量与评论数；编辑器有独立工作区、悬浮工具栏、大纲与停靠的文章信息；评论改为收件箱；媒体库改照片墙 + 详情面板，支持按文件名搜索与按时间/大小排序；分类与标签合并为「分类标签」页；Agent Skill 与 API Key 移入「访问」组；文章历史版本左右两栏打开、显示字数
- **更新提示重做**：按补丁/小版本/大版本分级提示，每个版本带一句话摘要，可选「不再提醒此版本」；检查读取仓库根的 `upgrades.json`（本文件现随本仓库维护），不再需要 `GITHUB_TOKEN`（可从环境变量删除）
- **首屏性能**：构建分包归组 + 表现层懒加载（上游实测脚本 580→290KB，首屏时间约减半）
- 管理员自己发表评论不再被要求人机验证；Agent 可通过 API 修改站点设置（切主题、调整导航）

### 变更

- 内存全面收紧（云函数只有 1 GB）：
  - 搜索索引去掉第三份全文拷贝（原 `haystack` 拼接串），每篇约省 1/3；跨字段拼合本就匹配不到，逐字段判定语义不变
  - 索引装载从全表一次拉回改为按 `post_id` 分页（200/页），重建时的瞬态峰值少掉一整份原始结果集
  - Better Auth 实例从每请求 / 每个 auth 路由重建改为进程单例（`db` 与 `env` 本就是进程单例）——每个请求省掉一次毫秒级的实例构建与随之产生的整块垃圾
  - 限流桶清扫从「达到 1 万个才扫」改为 5 分钟节律兜底，IP 洪峰下内存有界

### 修复

- umami 自托管实例现在可以用 API Key 读自己的 API（上游 v3.13.1）
- 文章正文超过一行宽度的长单词/长链接不再撑破版面；文章目录键盘操作焦点修复（上游 v3.13.0）
- 测试环境：theme-provider（现 colour-scheme-provider）、moment-admin 在 Node 24 下因内置 `localStorage` 访问器压住 jsdom 实现而失败，改用内存桩；seo.test 的路由图静态导入放宽 hook 超时

### 说明

- 无数据库迁移：「个性化」的新字段全部存于站点配置 JSON；旧配置（`theme.fuwari` 的背景/头像/色相）自动迁移到共享字段，保存时写回兼容副本，回滚旧版本不丢数据
- 上游砍掉了账户体系相关页面，**本仓库保留全部登录方式**（GitHub OAuth + 邮箱验证码登录，验证码即"免密码"）
- 旧的静态站点图标文件（favicon.ico 等）仍随站点发布；在「个性化」上传新图标后即改用上传版

## [1.2.0] - 2026-11-15

### 新增

- **「动态」**（移植上游 v3.11.0–v3.12.1）：`/moments` 发布无标题短内容（一段最多 1000 字，加最多 50 张图片或一个视频），发出即公开、可改可删；时间线按新到旧每页 20 条，图片九宫格超 9 张显示 +N；每条动态有独立页面，可被评论（审核、静音、通知与文章评论一致），删除动态连带评论。Admin 直接在动态页发布：图片上传/媒体库选择/网址导入、粘贴截图、拖拽排序、未发出内容暂存浏览器、编辑冲突提示
- 导航栏在有动态后出现「动态」入口；首页侧边栏显示「最近动态」卡片（最新 3 条）
- 动态订阅源：`moments.rss.xml` / `moments.atom.xml` / `moments.feed.json`，并进 sitemap
- 分享按钮：文章正文末尾与动态卡片底部，支持系统原生分享，不支持时复制链接（上游 v3.12.0）
- 媒体库显示动态对图片的引用（「3 篇 · 2 条动态」），新增 Admin 接口 `GET /api/admin/media/{key}/moments`
- **需要先对生产库执行 `migrations/0001_moments.sql`**（新增 moments / moment_images 两张表；comments 多态化：post_id 放开非空、新增 moment_id 外键、加「只挂一个目标」CHECK）——部署前必跑，否则动态与评论区不可用

### 变更

- 内存全面收紧（云函数只有 1 GB）：
  - 搜索索引去掉第三份全文拷贝（原 `haystack` 拼接串），每篇约省 1/3；跨字段拼合本就匹配不到，逐字段判定语义不变
  - 索引装载从全表一次拉回改为按 `post_id` 分页（200/页），重建时的瞬态峰值少掉一整份原始结果集
  - Better Auth 实例从每请求 / 每个 auth 路由重建改为进程单例（`db` 与 `env` 本就是进程单例）——每个请求省掉一次毫秒级的实例构建与随之产生的整块垃圾
  - 限流桶清扫从「达到 1 万个才扫」改为 5 分钟节律兜底，IP 洪峰下内存有界

### 修复

- umami 自托管实例现在可以用 API Key 读自己的 API（上游 v3.13.1；`UMAMI_SRC` 非 `*.umami.is` 时 API key 直接打实例本身）
- 管理员自己发评论不再被要求人机验证（上游 v3.13.0）
- 文章正文超过一行宽度的长单词/长链接不再撑破版面；文章目录键盘操作时 Esc 关闭后焦点回到按钮、条目焦点框不再被裁掉（上游 v3.13.0）
- 测试环境：theme-provider 与 moment-admin 在 Node 24 下因内置 `localStorage` 访问器压住 jsdom 实现而失败，改用内存桩；seo.test 的路由图静态导入放宽 hook 超时

## [1.1.2] - 2026-11-14

### 新增

- Agent Skill 自有发行：后台「Agent Skill」页的下载 zip 与 `npx skills add` 安装命令改指本仓库（`snsmacher/flare-stack-blog-EO`）的版本 tag，不再借用上游仓库的发布物；Release 工作流随发版打包上传 `flare-stack-blog-skills-vX.Y.Z.zip`；OpenAPI 文档与 SKILL.md 里的 WAF 拦截说明改为平台中立表述（本站已不在 Cloudflare 上）

### 变更

- 内存全面收紧（云函数只有 1 GB）：
  - 搜索索引去掉第三份全文拷贝（原 `haystack` 拼接串），每篇约省 1/3；跨字段拼合本就匹配不到，逐字段判定语义不变
  - 索引装载从全表一次拉回改为按 `post_id` 分页（200/页），重建时的瞬态峰值少掉一整份原始结果集
  - Better Auth 实例从每请求 / 每个 auth 路由重建改为进程单例（`db` 与 `env` 本就是进程单例）——每个请求省掉一次毫秒级的实例构建与随之产生的整块垃圾
  - 限流桶清扫从「达到 1 万个才扫」改为 5 分钟节律兜底，IP 洪峰下内存有界

## [1.1.1] - 2026-11-14

### 变更

- 修订快照滚动保留（`docs/tasks/revision-retention.md`）：`post_revisions` 每篇文章每类 reason 只留最近 2 条，且单篇单类累计超过 256 KB 后继续从最旧的删，永远至少保留 1 条——publish 的最新一条是「未发布改动」的对比基线。auto 的上限从 30 收紧到 2；裁剪挂在三个写入点（自动快照、发布、恢复备份）插入之后，单条 DELETE 自算保留集，没有「先查再删」的并发窗口，恢复备份的裁剪与其备份插入同事务。删修订随之 cascade 清掉 `post_revision_media` 关联行，媒体文件本体不受影响

### 新增

- `scripts/trim-revisions-once.mjs`：存量修订一次性清理脚本。默认只读摸底（库总量、post_revisions 体积、按 reason 的条数与快照大小、将被删的条数），加 `--yes` 才执行删除。注意删除后空间由 autovacuum 回收，`pg_database_size` 不会立刻下降，验收看 `pg_total_relation_size('post_revisions')`

## [1.1.0] - 2026-11-14

### 新增

- GitHub Actions 自动发版（`.github/workflows/release.yml`）：推 `main` 时若 `package.json` 的版本还没有对应 tag，自动打 `vX.Y.Z` 并按本文件创建 Release；只改代码不动版本号不会重复发版
- `scripts/release-notes.mjs`：从本文件截取某一版作为发行说明，缺条目或条目为空时直接失败，不会发出空白 Release
- `docs/deployment.md` 部署指南：数据库两条连接串、建表、Makers 项目配置、环境变量与烘焙、GitHub OAuth、域名、上线自检、回滚、排查手册
- `AGENTS.md` 重写为项目指令入口（ZCode 只读 `AGENTS.md` 与 `~/.zcode/AGENTS.md`，不读 `CLAUDE.md`）：命令表、目录地图、常见改动入口、硬性约束、本机环境的坑
- `env.QUEUE` 进程内替身（`src/lib/env/queue.ts`）：EdgeOne 没有 Queues，此前所有 `QUEUE.send` 直接 TypeError——游客评论、友链提交/审核在主操作落库后报 500，邮箱验证码登录整体不可用。现在 `send` 即本地分发到邮件/Webhook 消费者（无持久化无重试，容器重启即丢），评论/友链/OTP 五个调用点再加 try/catch 兜底

### 变更

- `bun run build` 现在自带 EdgeOne 产物补丁，`build:eo` 保留为别名。此前只有 `build:eo` 会跑 `patch-eo-handler.mjs`，控制台若填的是 `build`，`handler.js` 就少了 env 注入与 pg-pool 修复
- 限流键的取 IP 来源改为 `EO-Connecting-IP` → `cf-connecting-ip` → `X-Forwarded-For` 最后一跳：此前只读 Cloudflare 专有头，EdgeOne 上取不到，全站匿名访客共享同一个 `"unknown"` 桶（登录接口全站 5 次/分钟即拒）
- `/stats.js` 与 `/api/send` 反代改为响应头白名单并加 10 秒超时：此前整体透传上游头，undici 透明解压后 `content-encoding` 与明文体错配会让统计脚本解码失败；`/api/send` 也不再把访客 Cookie、API Key 等转发给 umami，`UMAMI_SRC` 带子路径时不再被丢掉
- 发布/删除/下架/置顶后的搜索索引与缓存失效改为尽力而为（失败记日志），不再让已成功的主操作报 500
- `DATABASE_URL` 缺失不再兜底任何硬编码连接串（该串含生产库凭据且已随仓库泄露，密码应轮换）：运行时启动直接报错，`resolveDatabaseUrl` 同步删掉「指向 Neon 就换国内库」的静默替换
- `TURNSTILE_SECRET_KEY` 补进构建期烘焙名单；`.env.example` 补上 `UMAMI_API_KEY`、`VITE_TURNSTILE_SITE_KEY`、Turnstile 两个 key
- `patch-eo-handler.mjs` 的 pg-pool 补丁从「告警但继续构建」改为 FATAL 中止：缺了它产物全站 500，静默放行等于带病上线
- Release 工作流把「生成发行说明」挪到「打 tag」之前：CHANGELOG 缺条目时不再留下一个指向未发布提交的 tag

### 修复

- `UPDATE_CHECK_REPO` / `GITHUB_TOKEN` 之前没进构建期烘焙名单，在 EdgeOne 控制台配了也可能读不到（容器启动时 `process.env` 为空），维护页只会报检查失败
- `/diag?k=` 的键名清单补上这两个变量，方便排查
- PG 错误映射补齐：唯一键冲突（SQLSTATE 23505）、NOT NULL（23502）、外键（23503）此前按 SQLite 文案匹配、永不命中——并发建稿/改名/发布撞 slug 或重名时一律 500，而不是约定的 409 或自动重试
- `post_revision_media` 重新接线：PG 基线丢了上游 D1 触发器，该表永远没有新行，「仅被历史版本引用」的媒体会被 `deleteMediaIfUnused` 当成未引用删掉，恢复旧版本后正文全是死链；改由 `insertPostRevision` 与 `restorePostSnapshot` 在写路径登记正文图片与封面
- 搜索写入事务化：文档写入与版本号 bump 合进同一事务，全量重建原子化——此前重建失败会留下空表/残表加旧版本号的组合，新实例把空索引缓存住，全站搜索返回 0 结果
- 搜索引擎并发重载的覆盖竞态：慢的旧版本加载完成后会把新索引覆盖回旧值（能自愈，但会瞬时服务旧索引）
- `search.utils.ts` 的 `snippetContext` 自定义选项此前从未被读取，命中路径一直用模块常量
- 令牌桶对时钟回拨（NTP 校准、容器迁移）不再扣币；`cost > capacity` 死路径不再返回负的 `retryAfterMs`
- 站点文档响应删掉硬编码的 `CDN-Cache-Control`（值固定为 HTML 档，与各文档实际 `Cache-Control` 漂移；EdgeOne 不读它）
- `theme-provider` 测试在 Node 24 下因内置 `localStorage` 访问器压住 jsdom 实现而失败，改用内存桩
- 回复通知不再发给已删除评论的作者，也不发给被静音的用户：此前回复一条已删除的评论仍会给其作者发「有人回复了你」，被静音用户同样照收不误
- `auth:generate-schema` 的 better-auth 适配器从 sqlite 方言改为 pg：此前谁跑一次就会把 `auth.table.ts` 重写回 sqliteTable

### 移除

- `/diag` 诊断路由删除：访问令牌硬编码在公开源码里，等于人人可看（环境变量有无/长度、数据库 host、错误原文、触发缓存失效）；环境变量排查改看构建日志的 `[bake-probe]` 行
- 数据库连接串的硬编码兜底与 Neon 静默替换逻辑（`src/lib/db/connection-target.ts`）

## [1.0.0] - 2026-11-08

独立发行线的起点，对应上游 `3.10.0`。相对上游：运行时与数据层整体替换，中文搜索重写，并清掉只对 Cloudflare 有意义的产物。

### 新增

- 部署到腾讯云 EdgeOne Makers：`ssr-node` 云函数 + `@edgeone/tanstack-start` 适配器，推 `main` 自动构建
- PostgreSQL 17 数据层：`pg` + `drizzle-orm/pg`，`db.batch()` 以 BEGIN/COMMIT 复刻 D1 的批处理语义
- EdgeOne Blob 之上的 KV 语义（带 TTL 信封）与媒体存储，替代 Workers KV / R2
- 搜索重写为进程内索引 + 子串匹配（`src/features/search/engine.ts`），并补 ADR 0037
- umami 接入：`/stats.js` 与 `/api/send` 反代，文章热度由 umami 派生
- 发布超时后的状态重同步：云函数超时但服务端已发布时，前端重拉 `saveToken`/`publishedAt`，按成功处理
- `/diag?k=` 诊断路由：只报环境变量有没有值、长度、URL host，用于排查烘焙漏项

### 变更

- 缓存头改为 `Cache-Control: s-maxage`：EdgeOne 不认 `CDN-Cache-Control`，也没有 Cache-Tag 清除
- 环境变量改为构建期烘焙进 SSR 包；`serverEnv` 同时合并 `process.env`，兼容容器启动时 `process.env` 为空的情况
- 更新检查改为可选：`UPDATE_CHECK_REPO` 不填即关闭，不再默认去比对上游 release
- 站点图标改为栅格版（ICO 内嵌 16/32/48 + 高清 PNG）加矢量描摹版
- `typecheck` / `check` 改用 `node` 调 tsc，绕开 bun shell 在 Windows 上无法执行无扩展名脚本的问题

### 修复

- 中文搜索 500：`to_tsquery` 不接受空格分隔的多词查询
- 后台概览与文章列表在 PG 下 500：`unixepoch()`、`sum(bool)`、`IS NOT` 等 SQLite 方言残留
- 媒体删除失败：外键与删除顺序
- 版本恢复写入了不存在的 `id` 列，改为事务内只更新版本字段
- 构建期 `data/` 忽略规则误伤 `src/features/*/data`
- `src/routes/diag.ts` 的类型断言在 `cf workers types` 下报 `TS2352`

### 移除

- Cloudflare 专有基建：Durable Object 限流（`src/lib/do/rate-limiter.ts`）、`post-publisher.ts`；`handleQueueBatch` 保留但无调用方
- 46 个 `*.integration.test.ts` 与 miniflare / vitest 集成配置、`tests/` 基建
- `migrations-sqlite/`、`.github/`、`docs/deployment.md`、`CONTRIBUTING.md`、`DEPLOY.md`、上游截图
- 依赖 `@cloudflare/vite-plugin`、`@cloudflare/vitest-plugin`、`release-it`、`fallow`、`@types/better-sqlite3`
- 一次性迁移脚本与两个 `.cf-bak` 备份文件；仓库跟踪文件 2205 → 2061
