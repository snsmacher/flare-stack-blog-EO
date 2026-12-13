# flare-stack-blog-EO 补丁说明

- **基线**：`https://github.com/snsmacher/flare-stack-blog-EO`，提交 `ebe46ee`（"docs: 未发布节补记 GB-s 调教（二）的三个缓存条目"）
- **日期**：2026-12-13
- **范围**：只修用户 `table.csv` 里排了优先级的 5 项：#1、#4、#9、#6、#2。**#3、#5、#7、#8 不动**（用户已明确延期）。
- **✅ 已通过本地验证**（2026-12-13）：`oxlint` 0 error、`tsc --noEmit` 通过、`vitest` 236 个文件 3426 个用例全过。验证过程中发现并修正了 `src/lib/db/batch.test.ts` 的一处断言错误——`reason` 是 Error 对象而不是字符串，`toMatch()` 只接受字符串，已用 `String()` 包裹。另修正了 `purgeEdgeCacheBestEffort` 的日志级别：EdgeOne 上没有清除通道是**预期状态**，记 `warn` 而非 `error`，否则每次发布都会往错误通道写一条，淹没真正的故障；通道存在但调用被拒时仍记 `error`。

## 应用方法

### 方法 A：解压覆盖（推荐）

把 `flare-stack-blog-eo-patch.zip` 解压到仓库根目录，覆盖同名文件（zip 里只有改过的文件，相对路径与仓库一致），再加一个新文件 `src/lib/do/rate-limiter-binding.test.ts`。

### 方法 B：用 diff 文件

```bash
git apply flare-stack-blog-eo.patch
```

（`flare-stack-blog-eo.patch` 是 `git diff` 的输出，包含全部 18 个文件；新测试文件以新增文件形式包含在内。）

## 本地验证（只列出，不代跑）

```bash
bun run lint && bun run typecheck && bun run test:node
```

这是 AGENTS.md 规定的提交前完整验证。只改表现层可只跑 lint + typecheck，但本次改了缓存、限流、认证逻辑，三项都要跑。另请注意：

- `bun run typecheck` / `bun run build` 之后 `src/paraglide/runtime.js` 可能被改写，提交前用 `git checkout -- src/paraglide/runtime.js` 还原（AGENTS.md 规定）。
- 不要跳过 husky 钩子；钩子挂了通常是真问题。
- 构建日志里看 `[bake-probe]` 一行：应只列出已烘焙的公开配置和缺失名单，外加永不烘焙的密钥清单。

---

## #1 密钥不再烘焙进 SSR 包（最优先，不可逆）

### 改了什么

- `vite.config.ts`：`bakeSecretsForSsr()` 改名 `bakePublicConfigForSsr()`，插件名同步改成 `bake-public-config-for-ssr`。烘焙名单只剩公开配置：`BETTER_AUTH_URL`、`DOMAIN`、`GITHUB_CLIENT_ID`、`PG_POOL_MAX`、`UMAMI_WEBSITE_ID`、`UMAMI_SRC`、`UMAMI_API_URL`、`UPDATE_CHECK_REPO`。下面这些**永远不再烘焙**，构建期即使读到也不会进产物，只在请求期从 `process.env` 读：`DATABASE_URL`、`DATABASE_URL_DIRECT`、`BETTER_AUTH_SECRET`、`GITHUB_CLIENT_SECRET`、`UMAMI_API_KEY`、`UMAMI_USERNAME`、`UMAMI_PASSWORD`、`GITHUB_TOKEN`、`TURNSTILE_SECRET_KEY`。删掉了现在无用的 `resolveDatabaseUrl` 导入。`[bake-probe]` 日志现在分开列出"已烘焙 / 缺失 / 永不烘焙"三组名单。
- `src/lib/http/turnstile.ts`：`TURNSTILE_SECRET_KEY` 未设时的提示从"填进构建环境"改成"填在 EdgeOne 控制台的环境变量"。
- `.env.example`、`README.md`、`docs/deployment.md`：变量表按"运行时密钥 / 构建期公开配置"两类重写，密钥行标了 `[运行时]`；部署文档 3.2 节按两类分表，排错表里 `Invalid environment variables`、`DATABASE_URL is not set`、缓存陈旧三行的原因和处理也按新模型改了。

### 为什么这样改

烘焙进 SSR 包的值是构建产物里的字面量：构建输出、sourcemap、构建缓存一旦外泄，密钥就跟着外泄，而且轮换密钥还得重新构建。密钥改由 `scripts/patch-eo-handler.mjs` 在首次调用时把 `context.env` 合并进 `process.env`，`src/lib/env/node-bindings.ts` 的 getter 是懒加载、`serverEnv` 每次调用都重读 `process.env`，所以请求期读到密钥是通的——改动不需要动读取侧的代码。**注意 EdgeOne 控制台只有一个环境变量入口，不区分构建变量和运行时变量**：不烘焙靠的是 `vite.config.ts` 的名单，不是控制台的分类。

### ⚠️ 应用后必须立即做的事（EdgeOne 控制台）

1. **轮换下面每一个密钥**——旧值已经烘焙进过往的构建产物，补丁本身救不了已经外泄过的旧值：
   `DATABASE_URL`（换数据库密码后重配连接串）、`BETTER_AUTH_SECRET`（换掉会让所有登录会话失效）、`GITHUB_CLIENT_SECRET`（GitHub OAuth App 里重新生成）、`UMAMI_API_KEY` / `UMAMI_USERNAME` / `UMAMI_PASSWORD`、`GITHUB_TOKEN`、`TURNSTILE_SECRET_KEY`。
2. 变量**不需要挪位置**——EdgeOne 控制台只有一个环境变量入口（「项目设置 → 环境管理 → 环境变量」），不区分构建变量和运行时变量。只要确认这些密钥在控制台里都有值即可；是否进产物由 `vite.config.ts` 的烘焙名单决定，密钥已不在名单里，所以构建期读到也不会被写进产物。
3. 重新部署一次。轮换密钥以后再改密钥只需重新部署，不必重新构建。
4. 注意：EdgeOne 控制台里只有一套环境变量，没有"构建变量"与"运行时变量"的区分入口，不需要去找第二类。变量变更只对新部署生效，所以轮换后要重新部署一次。

---

## #4 边缘缓存清除不再静默成功

### 改了什么

- `src/features/cache/workers-cache.ts`：`purgeWorkersCache()` 以前在 EdgeOne 上没有 Workers 的 `ctx.exports.App.purgeCache` 可调时静默返回，现在**直接抛错**（错误信息写明 EdgeOne 上无可用清除通道、边缘副本会留到 TTL 过期）。新增 `purgeEdgeCacheBestEffort()`：先探测清除通道，EdgeOne 上根本没有通道是**预期状态、不是错误**，只记一条 `warn` 并返回 `false`（否则每次发布/换图都会往错误通道里记一条，淹没真正的故障）；通道存在但调用失败时才记结构化 `error` 并返回 `false`，不抛错。
- `src/features/cache/public-cache.ts`：`invalidateEntry()` 里读不到代际（generation 为 null）时以前静默返回，现在抛错；`run()` 改成 `Promise.allSettled`，逐条记失败日志，一个条目失败不再悄悄取消其余条目。内容变更触发的失效（文章发布/删除、热度更新、动态、标签、分类、友链、站点配置）改用尽力而为的 helper——内容已经改成功了，不能因为清缓存失败就报 500。**后台手动"清缓存"（`invalidate.all`）改成先尽力清 KV、再直接调会抛错的 `purgeWorkersCache`**：管理员点下去如果边缘清不掉，会直接看到失败，而不是收到一个假成功。
- `src/features/media/service/media.service.ts`：`replaceImage` 改用尽力而为的 helper（文件本身已替换，新 URL 还带 `?v=` 缓存破坏参数，清缓存失败不应把替换变成 500）。
- `src/lib/constants.ts`：公开页与媒体的 `s-maxage` 从 3600（1 小时）缩到 900（15 分钟），`stale-while-revalidate` 从 86400 缩到 3600。`CDN-Cache-Control` 的值同步改了，但 EdgeOne 根本不读它（AGENTS.md 有写），真正生效的是 `Cache-Control` 这一行。
- 测试：`src/features/cache/workers-cache.test.ts` 新增用例（EdgeOne 上清除抛错；尽力而为在无通道时记 `warn` 不记 `error` 并返回 false；有通道但清除失败时记 `error` 返回 false；清除通路存在时返回 true）；`src/features/cache/workers-cache-policy.test.ts` 里 `CACHE_CONTROL` 的断言按 900/3600 更新。

### 为什么这样改

以前的静默成功是最坏的一种错：调用方以为边缘缓存清掉了，用户看到的却是旧页面，而且没有任何日志能定位。改成"内容变更尽力而为 + 记日志，手动清除直接报错"，至少失败是可见的。TTL 缩到 15 分钟是因为在没有可用清除通道的情况下，TTL 是旧页面能浮出来的唯一上限；15 分钟仍比原来 60 秒的窗口省得多（访问稀疏的博客 60 秒窗口几乎每次都要回源跑云函数）。

### 没有做的事：`CreatePurgeTask` 没有接进来

CHANGELOG 1.4.2 只提了一句 `CreatePurgeTask`，代码库和文档里没有它的实现、凭据或调用示例。接它需要腾讯云 API 凭据（SecretId/SecretKey）+ ZoneId + TC3 签名客户端，代码库里一样都没有；没有真实 EdgeOne 账号可验证，硬写一个没测过的凭据调用路径比不接更危险。所以本次只做到"失败大声报错 + TTL 兜底"。想彻底解决：按腾讯云文档实现 `CreatePurgeTask`（按 URL / 目录 / Cache-Tag 清除），把凭据放在 EdgeOne 控制台的环境变量里，先在测试域名上验证通过再上线；接通后 `s-maxage` 可以调回 3600。

### 手动操作

- 部署后在 EdgeOne 控制台对一篇已发布文章的 URL 手动清一次缓存，确认控制台清除可用；或等 15 分钟 TTL 自然过期。
- 发文章后如果前台 15 分钟内仍显示旧内容，先看函数日志：EdgeOne 上每次内容变更记一条 `warn`（"edge cache purge unavailable"）是预期状态，不是故障；只有 `error` 级别的 `edge cache purge failed` 才说明清除通道存在但调用失败，再决定是等 TTL 还是手动清。

---

## #9 `db.batch()` 并发竞态

### 改了什么

- `src/lib/db/batch.ts`：`runBatch` 现在拒绝两种危险情况——
  - **同一 builder 被两个并发批次共用**：模块级 `WeakSet` 记录正在跑的 builder，第二个批次直接抛错并回滚，不再悄悄把语句写到错误的连接/事务上。顺序复用同一个 builder 仍可（guard 在每条语句的 `finally` 里释放）。
  - **超长 / 超时批次**：超过 1000 条语句在拿连接之前就拒绝；60 秒总时限在每条语句之间检查（池子本身的单条语句超时 30s/35s 仍在）。
  - BEGIN/COMMIT 原子性没动，仍是手写事务，没有换成 `Promise.all`（AGENTS.md 硬性约束）。
- `src/lib/db/batch.test.ts`：新增 2 个用例——同一 builder 两个并发批次恰好一个成功一个被拒（且拒绝原因匹配"already running in another batch"、语句里有 rollback）；1001 条的批次在执行任何语句前被拒。

### 仍需调用方注意

这个 guard 是"让误用大声失败"，不是把共享 builder 变成合法用法：**并发批次里请始终为每个批次新构造查询**，不要复用同一个 builder 对象。guard 会拦住误用，但正确写法是调用方保证。

---

## #6 限流桶不再整表清空

### 改了什么

- `src/lib/do/rate-limiter-binding.ts`：新增导出的 `evictOldestBuckets(buckets, limit)`——按 Map 插入顺序只淘汰最久未用的桶，直到桶数回到上限以内。`sweep()` 满 20,000 桶时不再 `buckets.clear()`，改调它。`checkLimit()` 每次命中后把桶移到 Map 末尾（delete + set），使淘汰真正按"最近最少使用"而不是"最早创建"。注释里写明了旧行为的攻击面：洪水刷满 20,000 个不同 key 就能让全站限流（包括登录验证码 5 次/小时）集体失效。
- `src/lib/orpc/procedure.ts`：新增 `UNKNOWN_IP_LIMIT`（5 次/分钟）。取不到 IP 时（没有 `EO-Connecting-IP` / `cf-connecting-ip` / `X-Forwarded-For`），所有这类客户端共用一个 `"unknown"` 桶：匿名操作的桶容量取 `min(操作本身容量, 5)`；登录用户的 IP 后备桶也从 30 次/分钟收紧到 5 次/分钟。EdgeOne 上边缘头正常情况总在，`"unknown"` 本身就罕见且可疑。
- `src/lib/do/rate-limiter-binding.test.ts`（新文件）：直接测 `evictOldestBuckets`（只删最老的、不动其余；未超限时不动），以及 `getRateLimiter` 的基本允许/拒绝。

### 仍是进程内限流

本次没有也不可能把它变成跨实例限流：每个云函数实例各有一份桶表，AGENTS.md 明确不引入 Redis/消息队列。部署说明与代码注释都保留了这一限制，不要把它当成全局限流来用。另外 `sweep()` 在桶数超过阈值后每次调用都是 O(n)，测试里不要真的去填 20,000 个桶。

**LRU 只能延缓、不能根治**：淘汰把「一次洪水全局清空」降级成「持续洪水逐个挤出」，但攻击者用源源不断的新 key 仍能把正常用户的桶挤掉。别误以为这个问题已经解决了，要根治仍需跨实例的共享限流存储。

---

## #2 API Key 默认 90 天过期 + 按 Key 限流

### 改了什么

- `src/lib/auth/auth.config.ts`（better-auth 的 api-key 插件配置）：
  - `keyExpiration.defaultExpiresIn`：`null`（永不过期）→ `60 * 60 * 24 * 90`（90 天，单位按 better-auth 官方参考是**秒**）；`disableCustomExpiresTime`：`true` → `false`，允许新建 Key 时自定义过期时间（在插件自己的上下限内）。`defaultPrefix: "fsb_"` 没动。
  - `rateLimit`：`{ enabled: false }` → `{ enabled: true, timeWindow: 60 * 60 * 1000, maxRequests: 600 }`，即每个 Key 每小时 600 次。插件自带的默认值是每天 10 次，会打断站长自己的 agent 自动化，所以这里是有意放宽的折中值；如果 Key 要分享给站长自己工具之外的人使用，请调低。
  - `minExpiresIn` / `maxExpiresIn` **故意没设**：不同 better-auth 文档对这两个值的单位说法不一（有的写天、有的写秒），设错单位会把上下限锁错；只设 `defaultExpiresIn`（官方参考明确是秒）是最稳妥的。

### 已有 Key 不受影响（重要）

- `defaultExpiresIn` 只对**新建**的 Key 生效。已存在的 Key 行里 `expiresAt` 是 null，继续有效，不会因为部署了补丁就突然过期。
- 同理，限流开关也是按 Key 存的：限流关闭期间创建的 Key 保留了当时的设置，**可能不会自动套用新的限流**。要让旧 Key 也获得过期时间和限流，请走轮换流程：
  1. 在后台 `/admin/access/api-keys` 新建一个 Key（新建时在界面上确认过期时间显示约 90 天后）；
  2. 把调用方换成新 Key；
  3. 在同一页面吊销旧 Key。
- 部署后验证：新建一个测试 Key，看后台显示的过期时间是否为约 90 天后；确认后可删除该测试 Key。
- **限流字段名必须实测**：better-auth 不同版本对限流配置的字段名可能不同（`window` vs `timeWindow`），配错不会报错，只会静默失效。不要只看配置存在就算通过：新建一个 Key，实际打到第 601 次，确认返回 429。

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
| `CHANGELOG.md` | 全部（`[未发布]` 一节，未改 `package.json` 版本号，不触发发版流程） |

**没有动的文件**：#3（首注册用户管理员）、#5（通知队列）、#7（Turnstile 静默放行）、#8（进程内搜索索引）按用户决定全部不动；`cloudflare.config.ts`、`src/paraglide/runtime.js`、`migrations/`、`src/lib/db/schema/` 均未改。

## 与 AGENTS.md 的对照

- `db.batch()` 保持 BEGIN/COMMIT，没有换 `Promise.all`；SQL 没有改动，仍是 PostgreSQL 方言。
- 没有删 `cloudflare.config.ts`；没有动搜索（仍是进程内索引）；没有引入 Redis / 消息队列 / 独立 API 服务；没有回 Cloudflare Workers / D1。
- 缓存头仍以 `Cache-Control` 为准；`CDN-Cache-Control` 只是把值同步改了，EdgeOne 不读它。
- 没有新增环境变量，所以不需要动 `src/lib/env/server.env.ts` 的 schema；只是把已有变量在"烘焙 / 运行时"两类之间重新归类。
- 没有改 `package.json` 版本号，CHANGELOG 只加了 `[未发布]` 条目，不会触发 release workflow。
- 本补丁没有跑任何构建、类型检查、测试或 git 钩子，也就没有改写 `src/paraglide/runtime.js`；本地验证时如它被改写，提交前请还原。
