# AGENTS.md

本文件是面向 AI 协作者与后续维护者的项目说明。修改代码前请先完整阅读本文件，其参考价值高于上游文档。

- **本文件是项目指令的唯一入口。** ZCode 只读两处：`~/.zcode/AGENTS.md`（跨项目偏好）和工作区根目录的这份 `AGENTS.md`；它不合并子目录、不展开 `@import`、也不会按任务类型自动选择规则文件。因此，新增约定请写入本文件，不要分散到其他位置。`CLAUDE.md` 仅包含一行指针，无需维护。
- 部署与环境变量见 [docs/deployment.md](./docs/deployment.md)；功能与架构全貌见 [README.md](./README.md)；改动历史见 [CHANGELOG.md](./CHANGELOG.md)。

## 项目是什么

Flare-Stack-Blog-EO（<https://blog.765528.xyz>）：TanStack Start SSR 单体博客 + 后台，运行于 EdgeOne Makers（`ssr-node` 云函数）+ PostgreSQL 17。版本号自本仓库的 `1.0.0` 起独立计算。

代码起点是 [du2333/flare-stack-blog](https://github.com/du2333/flare-stack-blog) 3.10.0，但与上游不存在共同提交历史，`git merge upstream` 必然失败，请勿尝试。上游代码仅作参考：表现层与代码组织方式仍可借鉴；`src/lib/db`、`migrations`、`src/lib/env`、`cloudflare.config.ts`、`src/lib/queue` 已与上游独立演进。

## 先读什么

1. `README.md` 的「架构」「目录地图」两节，可在五分钟内建立整体认知；
2. 本文件的「动这些地方之前先停一下」，其中记录了历史上出现过的问题；
3. `docs/deployment.md` 的环境变量与构建小节（烘焙机制需特别留意）；
4. `CHANGELOG.md` 最近两版，了解当前代码的来源；
5. `docs/adr/` 中与拟改动部分相关的篇章，编号递增且不复用。

## 硬性约束

| 约束 | 原因 |
| --- | --- |
| SQL 只写 PostgreSQL 方言 | 宿主是 PG 17。`instr`→`strpos`、`IS NOT`→`IS DISTINCT FROM`、`unixepoch()`→`now()`、`sum(bool)`→`count(*) filter (where …)`、忽略大小写用 `lower()` |
| `db.batch()` 保持 BEGIN/COMMIT | 它是手写的批处理事务，用于复刻 D1 的语义；改用 `Promise.all` 将失去原子性 |
| `cloudflare.config.ts` 不能删除 | 文件名与实际用途不一致：它是 `cf workers types` 生成 `Env` 类型的输入，删除后整个仓库的类型检查无法通过 |
| 缓存头只认 `Cache-Control` | EdgeOne 不读取 `CDN-Cache-Control`，也没有 Cache-Tag 清除能力；写入亦不生效 |
| 搜索不换回 `tsvector` / Orama | 中文查询在两者上均出现过故障；现采用进程内索引 + 子串匹配，见 ADR 0037 |
| 提交前还原 `src/paraglide/runtime.js` | 每次 `i18n:compile` 都会改写该文件，它属于构建产物，不应纳入提交 |
| 不跳过 husky 钩子 | 钩子失败通常对应真实问题（缓存头断言、类型漂移），并非噪音 |

## 命令

```bash
bun run dev          # 启动本地服务（3000）
bun run lint         # oxlint 全仓
bun run typecheck    # 生成 oRPC 契约 + cf workers types + tsc
bun run test:node    # 全部单元测试；不存在 bun run test（集成测试已移除）
bun run build        # 生产构建，产出 .edgeone/（含 EO 补丁）
bun run db:push      # schema 同步到库
bun run db:generate  # 生成迁移 SQL 到 migrations/
```

提交前的完整验证：`bun run lint && bun run typecheck && bun run test:node`。仅改动表现层时，可只运行 lint + typecheck。

## 目录地图

| 路径 | 是什么 |
| --- | --- |
| `src/routes/_public/` | 前台页面。路由文件即页面，共享布局在 `_public/route.tsx` |
| `src/routes/admin/` | 后台。导航在 `admin/route.tsx`，设置页在 `admin/settings/` |
| `src/routes/api*.ts`、`rss.xml.ts`、`sitemap.xml.ts`、`stats.js.ts` | 非页面路由：接口、订阅源、umami 反代 |
| `src/features/*` | 领域模块，一个功能一个目录：posts、comments、media、search、auth、config、version… |
| `src/lib/db/` | `pg` + drizzle(PG)。`db.batch()` 的手写事务也在这里 |
| `src/lib/env/` | `nodeEnv` 为进程内实现（模拟 Workers 绑定）；`serverEnv` 会合并 `process.env` |
| `src/features/cache/`、`src/lib/constants.ts` | 缓存策略与 TTL 常量 |
| `scripts/` | 构建期与运维脚本：EO 产物补丁、发版说明提取、i18n 校验 |
| `docs/adr/` | 架构决策记录 |
| `.github/workflows/release.yml` | 推送 `main` 自动打 tag + 发 Release |

## 常见改动的入口

| 想做的事 | 从哪下手 |
| --- | --- |
| 修改前台某个页面 | `src/routes/_public/` 对应的路由文件；组件与数据通常位于 `src/features/` 的同名目录 |
| 新增一个后台页面 | 在 `src/routes/admin/` 新建路由，再挂载到 `admin/route.tsx` 的导航 |
| 新增一个接口 | 优先使用 oRPC procedure；需要固定路径（供外部调用、需要 OpenAPI）时，才在 `src/routes/api.*.ts` 中新增 |
| 修改文章编辑器行为 | `src/features/posts/components/post-editor/`；自动保存与发布位于 `hooks/use-post-actions.tsx` |
| 修改缓存 TTL 或响应头 | `src/features/cache/`、`src/lib/constants.ts`；修改后核对同目录 `*.test.ts` 的断言 |
| 修改搜索排序 | `src/features/search/engine.ts`，文件头部记录了权重与设计取舍 |
| 新增环境变量 | 三处同步修改：`vite.config.ts` 的烘焙名单、`src/lib/env/server.env.ts` 的 schema、`.env.example` 与 README 的变量表；烘焙情况通过构建日志的 `[bake-probe]` 一行排查 |
| 修改发版流程 | `.github/workflows/release.yml` + `scripts/release-notes.mjs` |

## 动这些地方之前先停一下

| 位置 | 特殊之处 |
| --- | --- |
| `src/lib/db/` | `pg` + drizzle(PG)。`db.batch()` 是手写的 BEGIN/COMMIT，请勿改用 `Promise.all`；连接串解析在 `connection-target.ts` |
| `src/lib/db/**` 里的 SQL | 只使用 PostgreSQL 方言。`instr`→`strpos`、`IS NOT`→`IS DISTINCT FROM`、`unixepoch()`→`now()`、`sum(bool)`→`count(*) filter`、区分大小写用 `strpos(lower(..))` |
| `src/features/search/engine.ts` | 自建进程内索引，不是 `tsvector` 也不是 FTS5。索引按 `search_index_meta.version` 失效，修改排序前先阅读文件头部说明 |
| `src/lib/env/` | 构建期烘焙与运行时 `process.env` 合并两条链路同时生效；仅修改其一会出现「本地正常、线上取值为空」 |
| `cloudflare.config.ts` | 文件名与实际用途不一致：它是 `cf workers types` 生成 `Env` 类型的输入，删除后整个 `src/` 无法编译 |
| `scripts/patch-eo-handler.mjs` | 补丁目标是 `.edgeone/cloud-functions/ssr-node/handler.js`；适配器模板变更时它会显式报 FATAL，请勿静默跳过 |
| `src/lib/queue/` | EdgeOne 上不存在 Queues；`env.QUEUE` 是进程内实现（`src/lib/env/queue.ts`），`send` 即本地分发，无持久化与重试，不得当作真实队列使用 |
| `src/features/cache/`、`src/lib/constants.ts` | EdgeOne 只读取 `Cache-Control`，`CDN-Cache-Control` 写入不生效 |
| `migrations/` | `0000` 是 PG 基线，`0001`/`0002` 是增量。没有自动迁移执行器，线上部署时不会执行迁移。修改 `src/lib/db/schema/` 后需运行 `bun run db:generate`，并将生成的 SQL 与 `meta/` 一并提交；手写 SQL 时必须同步 `meta/_journal.json` 与快照，否则下次生成会重复输出同一份 DDL |

## 提交与发版

- pre-commit 运行 `oxlint` 全仓；pre-push 运行 `typecheck` + `build` + `test:node`。请勿跳过钩子。
- 推送 `main` 会直接触发 EdgeOne 构建并上线。
- 发版：修改 `package.json` 的 `version` → 在 `CHANGELOG.md` 开一节 `## [X.Y.Z] - 日期` → 推送 `main`。`.github/workflows/release.yml` 检测到该版本尚无 tag 时，将创建 `vX.Y.Z` 并按 CHANGELOG 创建 Release；CHANGELOG 缺少条目或对应章节为空会导致发版失败，该行为为有意设计。
- 架构层面的取舍写入 `docs/adr/`，编号递增且不复用。

## Windows 本机环境注意事项

- pre-push 中的 `bun run build` 会改写 `.edgeone/`，WorkBuddy 的批量删除保护可能将其拦截，表现为 `SAFE_DELETE_BULK_CONFIRM_REQUIRED`。解决办法是在干净的 Node 环境中推送：PowerShell 先执行 `$env:NODE_OPTIONS=''` 再 `git push`。该现象与代码无关，请勿因此修改构建脚本。
- `typecheck` / `build` 之后 `src/paraglide/runtime.js` 会被改写，提交前执行 `git checkout -- src/paraglide/runtime.js`。
- 部分用例需真实等待 3.5 秒（自动保存时序），与构建并行运行时容易出现超时抖动；单独重跑通常即可通过。

## 不做的事

- 不引入 Redis、消息队列、独立 API 服务：当前外部依赖只有数据库、对象存储、统计三项。
- 不回归 Cloudflare Workers / D1 运行时，也不再跟随上游合并。
- 不以「看起来更现代」为由重构目录；本仓库的价值在于可运行、可维护、可发版。
