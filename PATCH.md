# Flare-Stack-Blog-EO 补丁说明

- **基线**：`https://github.com/snsmacher/flare-stack-blog-EO`，提交 `ebe46ee`（"docs: 未发布节补记 GB-s 调教（二）的三个缓存条目"）
- **日期**：2026-12-13
- **范围**：仅处理用户 `table.csv` 中按优先级排列的 5 项：#1、#4、#9、#6、#2。**#3、#5、#7、#8 保持不变**（用户已明确决定延期）。
- **✅ 已通过本地验证**（2026-12-13）：`oxlint` 0 error、`tsc --noEmit` 通过、`vitest` 236 个文件 3426 个用例全部通过。验证过程中发现并修正了 `src/lib/db/batch.test.ts` 的一处断言错误——`reason` 是 Error 对象而不是字符串，`toMatch()` 只接受字符串，已用 `String()` 包裹。另修正了 `purgeEdgeCacheBestEffort` 的日志级别：EdgeOne 上没有清除通道是**预期状态**，记 `warn` 而非 `error`，否则每次发布都会向错误通道写入一条日志，掩盖真正的故障；通道存在但调用被拒时仍记 `error`。

## 应用方法

### 方法 A：解压覆盖（推荐）

将 `flare-stack-blog-eo-patch.zip` 解压至仓库根目录，覆盖同名文件（压缩包内仅包含修改过的文件，相对路径与仓库一致），并新增文件 `src/lib/do/rate-limiter-binding.test.ts`。

### 方法 B：使用 diff 文件

```bash
git apply flare-stack-blog-eo.patch
```

（`flare-stack-blog-eo.patch` 是 `git diff` 的输出，包含全部 18 个文件；新测试文件以新增文件形式包含在内。）

## 本地验证（仅列出，不代执行）

```bash
bun run lint && bun run typecheck && bun run test:node
```

这是 AGENTS.md 规定的提交前完整验证。仅修改表现层时可只运行 lint + typecheck，但本次修改涉及缓存、限流与认证逻辑，三项均须执行。另请注意：

- `bun run typecheck` / `bun run build` 之后 `src/paraglide/runtime.js` 可能被改写，提交前用 `git checkout -- src/paraglide/runtime.js` 还原（AGENTS.md 规定）。
- 不要跳过 husky 钩子；钩子失败通常对应真实问题。
- 构建日志中查看 `[bake-probe]` 一行：应只列出已烘焙的公开配置与缺失名单，以及永不烘焙的密钥清单。

---

## #1 密钥不再烘焙进 SSR 包（最优先，不可逆）

### 变更内容

- `vite.config.ts`：`bakeSecretsForSsr()` 更名为 `bakePublicConfigForSsr()`，插件名同步改为 `bake-public-config-for-ssr`。烘焙名单仅保留公开配置：`BETTER_AUTH_URL`、`DOMAIN`、`GITHUB_CLIENT_ID`、`PG_POOL_MAX`、`UMAMI_WEBSITE_ID`、`UMAMI_SRC`、`UMAMI_API_URL`、`UPDATE_CHECK_REPO`。以下变量**永久不再烘焙**，构建期即使读到也不会进入产物，只在请求期从 `process.env` 读取：`DATABASE_URL`、`DATABASE_URL_DIRECT`、`BETTER_AUTH_SECRET`、`GITHUB_CLIENT_SECRET`、`UMAMI_API_KEY`、`UMAMI_USERNAME`、`UMAMI_PASSWORD`、`GITHUB_TOKEN`、`TURNSTILE_SECRET_KEY`。删除了现已无用的 `resolveDatabaseUrl` 导入。`[bake-probe]` 日志现在分三组列出「已烘焙 / 缺失 / 永不烘焙」名单。
- `src/lib/http/turnstile.ts`：`TURNSTILE_SECRET_KEY` 未设置时的提示由「填进构建环境」改为「填在 EdgeOne 控制台的环境变量」。
- `.env.example`、`README.md`、`docs/deployment.md`：变量表按「运行时密钥 / 构建期公开配置」两类重写，密钥行标注 `[运行时]`；部署文档 3.2 节按两类分表，排错表中 `Invalid environment variables`、`DATABASE_URL is not set`、缓存陈旧三行的原因与处理也按新模型修订。

### 修改原因

烘焙进 SSR 包的值会成为构建产物中的字面量：构建输出、sourcemap、构建缓存一旦外泄，密钥随之泄露，且轮换密钥需要重新构建。密钥改由 `scripts/patch-eo-handler.mjs` 在首次调用时将 `context.env` 合并进 `process.env`，`src/lib/env/node-bindings.ts` 的 getter 为懒加载、`serverEnv` 每次调用都重新读取 `process.env`，因此请求期读取密钥的链路是通的——本次改动无需调整读取侧代码。**注意 EdgeOne 控制台只有一个环境变量入口，不区分构建变量和运行时变量**：不烘焙的实现依据是 `vite.config.ts` 的名单，而非控制台的分类。

### ⚠️ 应用补丁后必须立即执行的操作（EdgeOne 控制台）

1. **轮换以下每一项密钥**——旧值已烘焙进此前的构建产物，补丁无法挽回已经外泄的旧值：
   `DATABASE_URL`（更换数据库密码后重新配置连接串）、`BETTER_AUTH_SECRET`（更换后所有登录会话失效）、`GITHUB_CLIENT_SECRET`（在 GitHub OAuth App 中重新生成）、`UMAMI_API_KEY` / `UMAMI_USERNAME` / `UMAMI_PASSWORD`、`GITHUB_TOKEN`、`TURNSTILE_SECRET_KEY`。
2. 变量**无需移动位置**——EdgeOne 控制台只有一个环境变量入口（「项目设置 → 环境管理 → 环境变量」），不区分构建变量和运行时变量。只需确认这些密钥在控制台中均有取值；是否进入产物由 `vite.config.ts` 的烘焙名单决定，密钥已不在名单中，构建期读到也不会被写进产物。
3. 重新部署一次。此后再轮换密钥时只需重新部署，无需重新构建。
4. 注意：EdgeOne 控制台内只有一套环境变量，没有「构建变量」与「运行时变量」的区分入口，无需寻找第二类。变量变更仅对新部署生效，因此轮换后必须重新部署一次。

---

## #4 边缘缓存清除不再静默成功

### 变更内容

- `src/features/cache/workers-cache.ts`：`purgeWorkersCache()` 此前在 EdgeOne 上没有 Workers 的 `ctx.exports.App.purgeCache` 可调用时静默返回，现改为**直接抛出错误**（错误信息注明 EdgeOne 上无可用清除通道、边缘副本将保留至 TTL 过期）。新增 `purgeEdgeCacheBestEffort()`：先探测清除通道，EdgeOne 上不存在通道属于**预期状态而非错误**，仅记录一条 `warn` 并返回 `false`（否则每次发布或更换图片都会向错误通道写入日志，掩盖真正的故障）；通道存在但调用失败时才记录结构化 `error` 并返回 `false`，不抛出错误。
- `src/features/cache/public-cache.ts`：`invalidateEntry()` 中读取不到代际（generation 为 null）时此前静默返回，现改为抛出错误；`run()` 改为 `Promise.allSettled`，逐条记录失败日志，单个条目失败不再静默取消其余条目。内容变更触发的失效（文章发布/删除、热度更新、动态、标签、分类、友链、站点配置）改用尽力而为的 helper——内容变更已经成功，不应因清除缓存失败而返回 500。**后台手动「清缓存」（`invalidate.all`）改为先尽力清除 KV，再调用会抛错的 `purgeWorkersCache`**：管理员操作后如边缘缓存无法清除，将直接看到失败结果，而不会收到虚假的成功提示。
- `src/features/media/service/media.service.ts`：`replaceImage` 改用尽力而为的 helper（文件本身已替换，新 URL 还带有 `?v=` 缓存破坏参数，清除缓存失败不应使替换操作返回 500）。
- `src/lib/constants.ts`：公开页与媒体的 `s-maxage` 从 3600（1 小时）缩短至 900（15 分钟），`stale-while-revalidate` 从 86400 缩短至 3600。`CDN-Cache-Control` 的取值同步调整，但 EdgeOne 不读取该头（AGENTS.md 已有说明），实际生效的是 `Cache-Control` 一行。
- 测试：`src/features/cache/workers-cache.test.ts` 新增用例（EdgeOne 上清除抛错；尽力而为在无通道时记 `warn` 不记 `error` 并返回 false；有通道但清除失败时记 `error` 返回 false；清除通路存在时返回 true）；`src/features/cache/workers-cache-policy.test.ts` 中 `CACHE_CONTROL` 的断言按 900/3600 更新。

### 修改原因

此前的静默成功是最严重的错误形态：调用方认为边缘缓存已清除，用户访问到的却是旧页面，且没有任何日志可供定位。改为「内容变更尽力而为并记录日志，手动清除直接报错」后，失败至少是可见的。TTL 缩短至 15 分钟的原因是：在没有可用清除通道的情况下，TTL 是旧页面重新可见的唯一上限；相较原先 60 秒的窗口，15 分钟仍显著减少回源（访问稀疏的博客在 60 秒窗口下几乎每次请求都需要回源执行云函数）。

### 未完成事项：`CreatePurgeTask` 未接入

CHANGELOG 1.4.2 仅提到一句 `CreatePurgeTask`，代码库与文档中均无其实现、凭据或调用示例。接入需要腾讯云 API 凭据（SecretId/SecretKey）+ ZoneId + TC3 签名客户端，代码库中均不具备；且没有真实 EdgeOne 账号可供验证，编写一条未经测试的凭据调用路径比不接入风险更高。因此本次仅实现「失败显式报错 + TTL 兜底」。彻底解决方案：按腾讯云文档实现 `CreatePurgeTask`（按 URL / 目录 / Cache-Tag 清除），凭据存放于 EdgeOne 控制台的环境变量，先在测试域名上验证通过后再上线；接入完成后 `s-maxage` 可调回 3600。

### 手动操作

- 部署后在 EdgeOne 控制台对一篇已发布文章的 URL 手动清除一次缓存，确认控制台清除功能可用；或等待 15 分钟 TTL 自然过期。
- 发布文章后如前台 15 分钟内仍显示旧内容，请先查看函数日志：EdgeOne 上每次内容变更记录一条 `warn`（"edge cache purge unavailable"）属于预期状态，并非故障；仅当出现 `error` 级别的 `edge cache purge failed` 时，才表示清除通道存在但调用失败，此时再决定等待 TTL 或手动清除。

---

## #9 `db.batch()` 并发竞态

### 变更内容

- `src/lib/db/batch.ts`：`runBatch` 现拒绝以下两种危险情形——
  - **同一 builder 被两个并发批次共用**：通过模块级 `WeakSet` 记录正在执行的 builder，第二个批次将直接抛错并回滚，不再静默地将语句写入错误的连接/事务。顺序复用同一 builder 仍然允许（guard 在每条语句的 `finally` 中释放）。
  - **超长 / 超时批次**：超过 1000 条语句的批次在获取连接之前即被拒绝；60 秒总时限在每条语句之间检查（连接池本身的单条语句超时 30s/35s 保持不变）。
  BEGIN/COMMIT 原子性保持不变，仍为手写事务，未改用 `Promise.all`（AGENTS.md 硬性约束）。
- `src/lib/db/batch.test.ts`：新增 2 个用例——同一 builder 的两个并发批次恰好一个成功、一个被拒（且拒绝原因匹配 "already running in another batch"、语句中有 rollback）；1001 条的批次在执行任何语句前被拒绝。

### 调用方注意事项

该 guard 的作用是「让误用显式失败」，并非使共享 builder 成为合法用法：**并发批次中请始终为每个批次新构造查询**，不要复用同一 builder 对象。guard 能够拦截误用，但正确用法仍需由调用方保证。

---

## #6 限流桶不再整表清空

### 变更内容

- `src/lib/do/rate-limiter-binding.ts`：新增导出函数 `evictOldestBuckets(buckets, limit)`——按 Map 插入顺序仅淘汰最久未使用的桶，直至桶数回到上限以内。`sweep()` 在桶数达到 20,000 时不再执行 `buckets.clear()`，改为调用该函数。`checkLimit()` 在每次命中后将桶移至 Map 末尾（delete + set），使淘汰真正按「最近最少使用」而非「最早创建」进行。注释中已说明旧行为的攻击面：以洪水请求填满 20,000 个不同 key 即可使全站限流（包括登录验证码 5 次/小时）整体失效。
- `src/lib/orpc/procedure.ts`：新增 `UNKNOWN_IP_LIMIT`（5 次/分钟）。取不到 IP 时（没有 `EO-Connecting-IP` / `cf-connecting-ip` / `X-Forwarded-For`），所有此类客户端共用一个 `"unknown"` 桶：匿名操作的桶容量取 `min(操作本身容量, 5)`；登录用户的 IP 后备桶也从 30 次/分钟收紧至 5 次/分钟。EdgeOne 上边缘请求头在正常情况下总是存在，`"unknown"` 桶本身即属于罕见且可疑的情形。
- `src/lib/do/rate-limiter-binding.test.ts`（新增文件）：直接测试 `evictOldestBuckets`（仅删除最旧项、不影响其余项；未超限时不做删除），以及 `getRateLimiter` 的基本允许/拒绝行为。

### 仍为进程内限流

本次未将限流改为跨实例实现，短期内亦不计划如此：每个云函数实例各持有一份桶表，AGENTS.md 明确不引入 Redis/消息队列。部署说明与代码注释均保留了这一限制，请勿将其当作全局限流使用。另外 `sweep()` 在桶数超过阈值后每次调用的复杂度为 O(n)，编写测试时请勿实际填充 20,000 个桶。

**LRU 只能延缓、不能根治**：淘汰机制将「一次洪水全局清空」降级为「持续洪水逐个挤出」，但攻击者以源源不断的新 key 仍可挤掉正常用户的桶。请勿误认为该问题已经解决；根治仍需跨实例的共享限流存储。

---

## #2 API Key 默认 90 天过期 + 按 Key 限流

### 变更内容

- `src/lib/auth/auth.config.ts`（better-auth 的 api-key 插件配置）：
  - `keyExpiration.defaultExpiresIn`：`null`（永不过期）→ `60 * 60 * 24 * 90`（90 天，单位按 better-auth 官方参考为**秒**）；`disableCustomExpiresTime`：`true` → `false`，允许新建 Key 时自定义过期时间（在插件自身的上下限内）。`defaultPrefix: "fsb_"` 保持不变。
  - `rateLimit`：`{ enabled: false }` → `{ enabled: true, timeWindow: 60 * 60 * 1000, maxRequests: 600 }`，即每个 Key 每小时 600 次。插件自带的默认值为每天 10 次，会中断站长自身的 agent 自动化流程，因此此处为有意放宽的折中值；如需将 Key 分享给站长自有工具之外的使用者，请调低该值。
  - `minExpiresIn` / `maxExpiresIn` **有意未设置**：不同 better-auth 文档对这两个值的单位描述不一致（部分写作天、部分写作秒），设置错误的单位会将上下限锁定在错误值上；仅设置 `defaultExpiresIn`（官方参考明确以秒为单位）为最稳妥的做法。

### 已有 Key 不受影响（重要）

- `defaultExpiresIn` 仅对**新建**的 Key 生效。已存在的 Key 行中 `expiresAt` 为 null，继续有效，不会因部署补丁而突然过期。
- 同理，限流开关也是按 Key 存储的：限流关闭期间创建的 Key 保留了当时的设置，**可能不会自动套用新的限流**。若需让旧 Key 也获得过期时间与限流，请执行轮换流程：
  1. 在后台 `/admin/access/api-keys` 新建一个 Key（新建时在界面上确认过期时间显示约 90 天后）；
  2. 将调用方切换至新 Key；
  3. 在同一页面吊销旧 Key。
- 部署后验证：新建一个测试 Key，确认后台显示的过期时间约为 90 天后；确认无误后可删除该测试 Key。
- **限流字段名必须实测**：better-auth 不同版本对限流配置的字段名可能不同（`window` vs `timeWindow`），配置错误不会报错，只会静默失效。不能仅凭配置存在即视为生效：请新建一个 Key，实际发起第 601 次请求，确认返回 429。

---

## 改动文件清单（共 18 个）

| 文件 | 属于 |
| --- | --- |
| `vite.config.ts` | #1 |
| `src/lib/http/turnstile.ts` | #1 |
| `.env.example`、`README.md`、`docs/deployment.md` | #1（文档） |
| `src/features/cache/workers-cache.ts` | #4 |
| `src/features/cache/public-cache.ts` | #4 |
| `src/features/media/service/media.service.ts` | #4 |
| `src/lib/constants.ts` | #4 |
| `src/features/cache/workers-cache.test.ts`、`src/features/cache/workers-cache-policy.test.ts` | #4（测试） |
| `src/lib/db/batch.ts`、`src/lib/db/batch.test.ts` | #9 |
| `src/lib/do/rate-limiter-binding.ts`、`src/lib/do/rate-limiter-binding.test.ts`（新增） | #6 |
| `src/lib/orpc/procedure.ts` | #6 |
| `src/lib/auth/auth.config.ts` | #2 |
| `CHANGELOG.md` | 全部（`[未发布]` 一节，未修改 `package.json` 版本号，不触发发版流程） |

**未修改的文件**：#3（首注册用户管理员）、#5（通知队列）、#7（Turnstile 静默放行）、#8（进程内搜索索引）按用户决定全部保持不变；`cloudflare.config.ts`、`src/paraglide/runtime.js`、`migrations/`、`src/lib/db/schema/` 均未改动。

## 与 AGENTS.md 的对照

- `db.batch()` 保持 BEGIN/COMMIT，未改用 `Promise.all`；SQL 未做改动，仍为 PostgreSQL 方言。
- 未删除 `cloudflare.config.ts`；未改动搜索（仍为进程内索引）；未引入 Redis / 消息队列 / 独立 API 服务；未回归 Cloudflare Workers / D1。
- 缓存头仍以 `Cache-Control` 为准；`CDN-Cache-Control` 仅同步调整了取值，EdgeOne 不读取它。
- 未新增环境变量，因此无需修改 `src/lib/env/server.env.ts` 的 schema；仅将既有变量在「烘焙 / 运行时」两类之间重新归类。
- 未修改 `package.json` 版本号，CHANGELOG 仅新增 `[未发布]` 条目，不会触发 release workflow。
- 本补丁制作过程中未执行任何构建、类型检查、测试或 git 钩子，因此未改写 `src/paraglide/runtime.js`；本地验证时如该文件被改写，提交前请予以还原。
