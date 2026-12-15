# 部署指南

本文仅说明将本代码库部署并上线所需的操作，不涉及功能介绍。功能与架构见 [README](../README.md)，修改代码前请先阅读 [AGENTS.md](../AGENTS.md)。

---

## 0. 需要准备好的东西

| 东西 | 说明 |
| --- | --- |
| Git 仓库 | 请 Fork 本仓库，后续 EO 将连接到您 Fork 的这个仓库 |
| EdgeOne 账号 | 使用 Makers（Pages/函数）那一套，不需要 EdgeOne 的 CDN 套餐 |
| PostgreSQL | 提供连接串即可；允许使用 pg_trgm |
| 域名 | 绑定至 EdgeOne 的自定义域名 |
| GitHub OAuth App | 唯一的登录方式，见 2.3 节 |

---

## 1. 数据库

### 1.1 两条连接串，请勿混用

| 变量 | 谁在用 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 运行中的应用 | 走连接池。云函数实例较多，PG 连接数是硬性上限，池化端点更为稳定 |
| `DATABASE_URL_DIRECT` | 迁移、`drizzle-kit` | 直连端点。事务级池化无法承载会话级状态，迁移必须使用它 |

仅获取到一条连接串时，`DATABASE_URL_DIRECT` 留空并回落至 `DATABASE_URL` 亦可正常工作。

**密码中的 `$ @ ! # :` 必须进行百分号编码**，否则 `@` 会被视为主机分隔符，导致「主机不存在」错误。示例：密码 `a$b@c` 应写作 `a%24b%40c`。

### 1.2 建表

```bash
DATABASE_URL_DIRECT='postgresql://...' bun run db:push
```

`migrations/0000_pg_baseline.sql` 为基线。**本项目没有自动迁移执行器**：线上部署时不会执行迁移，schema 变更通过 `db:generate` 生成 SQL，经人工审查后执行（或对数据库直接执行 `db:push`）。变更表结构前请先备份。

---

## 2. EdgeOne Makers 部署

以下按实际操作顺序排列：先绑定域名（CNAME 生效需要时间），再创建 OAuth 凭据，最后填环境变量——环境变量里的 `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `BETTER_AUTH_URL` 都依赖前两步的结果。

### 2.1 建项目

Makers 控制台 → 新建项目 → 导入 Git 仓库 → 选择本仓库的 `main` 分支。构建相关配置如下：

| 项 | 值 |
| --- | --- |
| 安装命令 | `bun install` |
| 构建命令 | `bun run build` |

`bun run build` 内部依次执行：i18n 编译 → 生成 oRPC 契约 → `vite build` → `node scripts/patch-eo-handler.mjs`。**最后一步不可省略**，它为 `.edgeone/cloud-functions/ssr-node/handler.js` 应用两个补丁：

1. 将 EdgeOne 调用时传入的 `context.env` 合并进 `process.env`。适配器仅转发 Request，不转发上下文；缺少该补丁时，运行时无法读取环境变量。
2. 修复 `pg-pool` 的 ESM 互操作：esbuild 打包后命名空间对象会被当作类继承，容器加载 `handler.js` 时直接抛出 `Class extends value #<Object> is not a constructor`，导致全站 500。

补丁是幂等的，重复执行只会输出「already present」。

### 2.2 域名

1. Makers 控制台 → 域名管理 → 添加自定义域名，获取需要 CNAME 指向的目标地址。
2. 在 DNS 服务商处添加 CNAME，等待生效后回到控制台点击验证，证书自动签发。域名是否完成 ICP 备案，只影响此处可选「中国大陆加速」与否；其余步骤一致。
3. **请勿进行「优选 IP」**：EdgeOne 会校验域名必须解析至其分配的节点，指向其他 IP 将直接报错（与 Cloudflare 的 1034 错误同类）。平台分配的解析结果即是最优路径，修改该配置不会带来收益。

### 2.3 GitHub OAuth

GitHub → Settings → Developer settings → OAuth Apps → New OAuth App：

| 字段 | 值 |
| --- | --- |
| Homepage URL | `https://<域名>` |
| Authorization callback URL | `https://<域名>/api/auth/callback/github` |

回调路径由 better-auth 的默认 `basePath`（`/api/auth`）决定，请勿自行修改。生成的 Client ID / Secret 留待下一步填入环境变量。

### 2.4 环境变量

点击环境变量，展开菜单，参照下表，填入环境变量，名称需保持一致，密钥请填写您自己的

**（A）密钥——构建期可见，但不会进入产物。** 这些变量不在 `bake-public-config-for-ssr` 的名单中，因此构建期即使被读取，也不会由 `define` 写成产物中的字面量。运行期由 `scripts/patch-eo-handler.mjs` 在首次调用时将 `context.env` 合并进 `process.env`，应用经 `src/lib/env/node-bindings.ts` 的懒 getter / `serverEnv` 在请求期读取。**轮换密钥后重新部署一次即可生效，无需为更换密钥重新构建。** 但请注意：应用本补丁**之前**的构建产物中仍烘焙着旧值，因此上线后必须立即轮换以下每一项——旧产物一旦外泄，旧密钥仍然有效。

| 变量 | 必填 | 用途与注意 |
| --- | --- | --- |
| `DATABASE_URL` | 是 | 运行时的 PG 连接串，密码需进行 URL 编码 |
| `DATABASE_URL_DIRECT` | 迁移时 | 直连端点，仅供 `drizzle-kit` 使用 |
| `BETTER_AUTH_SECRET` | 是 | 至少 32 字符。更换后所有登录会话失效 |
| `GITHUB_CLIENT_SECRET` | 是 | 见 2.3 节 |
| `UMAMI_API_KEY` / `UMAMI_USERNAME` / `UMAMI_PASSWORD` | 否 | Umami API 凭据；API Key 与账号密码不可同时配置 |
| `TURNSTILE_SECRET_KEY` | 否 | 评论等人机验证的服务端密钥，与 `VITE_TURNSTILE_SITE_KEY` 一同配置；均未填写时静默放行 |
| `GITHUB_TOKEN` | 否 | 更新检查走 GitHub API 时使用；未填写时以 HEAD 请求 release 页面并检查重定向 |

**（B）公开配置——构建期烘焙进产物。** 这些变量在 `bake-public-config-for-ssr` 的烘焙名单中，会被写成 SSR 包内的字面量，**修改后必须重新构建**，否则线上运行的仍是旧值。构建日志的 `[bake-probe]` 一行会列出已烘焙、缺失与永不烘焙的三组名单。

| 变量 | 必填 | 用途与注意 |
| --- | --- | --- |
| `BETTER_AUTH_URL` | 是 | 完整地址，带 `https://`，**不带尾斜杠**，如 `https://blog.example.com` |
| `DOMAIN` | 是 | 站点域名，不带协议，用于 cookie 与 canonical |
| `GITHUB_CLIENT_ID` | 是 | 见 2.3 节 |
| `VITE_UMAMI_WEBSITE_ID` | 否 | 前端埋点开关。未填写时页面中不包含统计脚本 |
| `UMAMI_SRC` | 否 | umami 站点根地址；`/stats.js` 与 `/api/send` 由其反代 |
| `UMAMI_WEBSITE_ID` | 否 | 服务端查询文章热度使用，取值与上者相同 |
| `UMAMI_API_KEY` | 否 | **[运行时，见（A）]** Umami Cloud 与 3.4.0 及以上的自托管 umami 均使用它（自托管的在 umami 的 Settings → API keys 中创建） |
| `UMAMI_USERNAME` / `UMAMI_PASSWORD` | 否 | **[运行时，见（A）]** 3.4.0 之前的自托管 umami 以账号密码换取 token；不可与 `UMAMI_API_KEY` 同时配置 |
| `TURNSTILE_SECRET_KEY` / `VITE_TURNSTILE_SITE_KEY` | 否 | `TURNSTILE_SECRET_KEY` 为**[运行时，见（A）]**；`VITE_TURNSTILE_SITE_KEY` 为前端站点密钥，构建期注入。两者须一同配置；均未填写时静默放行 |
| `PG_POOL_MAX` | 否 | 连接池上限，默认 5。实例较多时不建议调高 |
| `PG_POOL_MIN` | 否 | 保活的空闲连接数，默认 2，限制在 `PG_POOL_MAX` 以内，填 `0` 即不保活。**数据库与云函数不在同一地域时建议保留**：建立一条新连接需额外经历三个往返（TCP、PostgreSQL 启动、认证）才能执行第一条语句，而这段等待时间同样计入 GB-s |
| `UPDATE_CHECK_REPO` | 否 | `owner/repo`，后台维护页据此比对 release；未填写即关闭更新检查 |
| `EO_BLOB_PROJECT_ID` / `EO_BLOB_TOKEN` | 否 | **仅在 EdgeOne 之外**（本地 Node、脚本）需要；线上由平台自行鉴权 |

### 2.5 部署后验证

浏览器中确认：

1. 首页能显示文章列表 → 说明数据库连接正常。
2. 点击登录 → GitHub 授权 → 回到 `/admin`。**首个登录成功的账号自动成为管理员**（逻辑位于 `databaseHooks.user.create.before`），后续账号只能是普通用户。

### 2.6 首次上线后的收尾

- 在后台「设置」中填写站点名、描述、作者、社交链接——RSS、sitemap、Open Graph 均读取该配置。
- 发布一篇测试文章，确认详情页、RSS、`/sitemap.xml` 均已更新。
- `UPDATE_CHECK_REPO` 填写本仓库（`snsmacher/flare-stack-blog-EO`），维护页才能检查版本；未填写即视为未启用该功能。
