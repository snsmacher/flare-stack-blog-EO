<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./public/fsbeo-wordmark-dark.svg">
  <img src="./public/fsbeo-wordmark.svg" alt="FSB-EO" width="246" height="84">
</picture>

# Flare-Stack-Blog-EO

[Flare Stack Blog](https://github.com/du2333/flare-stack-blog) 的 **EdgeOne 运行时版本**<br>
基于 **腾讯云 EdgeOne Makers + PostgreSQL 17** 打造的全栈博客与 CMS 系统<br>
TanStack Start 服务端渲染

[![License](https://img.shields.io/github/license/snsmacher/flare-stack-blog-EO?style=flat-square)](https://github.com/snsmacher/flare-stack-blog-EO/blob/main/LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/snsmacher/flare-stack-blog-EO?style=flat-square)](https://github.com/snsmacher/flare-stack-blog-EO/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/snsmacher/flare-stack-blog-EO?style=flat-square)](https://github.com/snsmacher/flare-stack-blog-EO/network/members)
[![React](https://img.shields.io/badge/React-19-blue?logo=react&style=flat-square)](https://react.dev)
[![TanStack Start](https://img.shields.io/badge/TanStack%20Start-black?logo=tanstack&style=flat-square)](https://tanstack.com/start)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-38B2AC?logo=tailwind-css&style=flat-square)](https://tailwindcss.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&style=flat-square)](https://www.postgresql.org)

[在线站](https://blog.765528.xyz) · [部署指南](./docs/deployment.md) · [本地开发](#本地开发) · [跟进上游](#跟进上游) · [上游项目](https://github.com/du2333/flare-stack-blog)

</div>

---

Flare-Stack-Blog-EO 是一个独立发版的博客系统：领域模型、后台功能与 HTTP API 契约沿用上游 Flare Stack Blog，仅替换运行环境与数据存储——运行时由 Cloudflare Workers 迁移至 EdgeOne Makers（SSR 运行于 `ssr-node` 云函数），数据库由 D1 迁移至 PostgreSQL 17。前端采用 React 19 + TanStack Start，界面设计承袭 [Fuwari](https://github.com/saicaca/fuwari)，内置浅色 / 深色主题与中英双语支持。

> [!NOTE]
> 本仓库与上游不存在共同提交历史，不跟随上游合并，版本号自本仓库 `1.0.0` 起独立计算。本项目专为 EdgeOne Makers + PostgreSQL 运行时设计。

## 架构

```
                     ┌──────────────────────────────┐
  浏览器 ───────────▶│ EdgeOne 边缘缓存              │
                     └───────────────┬──────────────┘
                                     │ 未命中
                     ┌───────────────▼──────────────┐
                     │ ssr-node 云函数               │
                     │ TanStack Start + oRPC        │
                     │  ├ 页面 SSR                   │
                     │  ├ /api/*、/api.auth/*        │
                     │  └ 进程内搜索索引、限流、队列   │
                     └──┬────────────┬──────────┬───┘
                        │            │          │
          ┌─────────────▼──┐  ┌──────▼───────┐  │  ┌──────────────────┐
          │ PostgreSQL 17  │  │ EdgeOne Blob │  └─▶│ 自托管 umami      │
          │ 业务数据        │  │ 媒体 / KV    │     │ 统计、文章热度     │
          └────────────────┘  └──────────────┘     └──────────────────┘
```

核心外部依赖为上述三项；登录由 GitHub OAuth 提供，通知由 SMTP 与 Webhook 提供。

## 与上游的关系

| 层 | 上游 | 这里 |
| :--- | :--- | :--- |
| 运行时 | Cloudflare Workers | EdgeOne Makers，SSR 跑在 `ssr-node` 云函数 |
| 数据库 | D1（SQLite） | PostgreSQL 17，`pg` + Drizzle |
| KV | Workers KV | EdgeOne Blob 之上的 KV 语义（带 TTL 信封） |
| 文件存储 | R2 | EdgeOne Blob |
| 限流 | Durable Object | 进程内令牌桶（按真实访客 IP，单实例有效） |
| 缓存 | `CDN-Cache-Control` + Cache-Tag 清除 | `Cache-Control: s-maxage`，靠短 TTL 自然过期 |
| 搜索 | D1 FTS5 + 预分词列 | 进程内索引 + 子串匹配 |
| 队列 | Queues | 进程内实现，`send` 即本地分发 |

业务层（`src/features/**/components`、`src/routes/_public`、`messages/`）与上游保持基本一致，差异集中在与运行时直接相关的部分，见 [AGENTS.md](./AGENTS.md) 的目录地图。

## 功能特性

- 📝 **创作与内容管理**
  - **现代化富文本编辑器**：基于 TipTap 与 Shiki，支持代码语法高亮、数学公式、表格、图片上传与封面选择，正文以 JSON 存储。
  - **三段式发布流程**：草稿 → 发布 → 公开快照，读者访问的始终是已发布快照，编辑草稿不影响线上内容；`saveToken` 用于防范发布冲突，并支持一键恢复任意历史版本。
  - **历史版本**：每篇文章保留最近 20 个历史版本，发布、恢复历史版本或放弃修改时产生新版本，更早的版本自动清理；历史页支持「内容 / 差异」视图，可与当前草稿或上一版本逐行对比；编辑器可随时「查看修改」对比未发布的改动（对应上游 v3.14.0）。
  - **导入 Markdown**：在后台文章列表可选择一个 `.md` 文件，或一个包含文章及其图片的文件夹，导入为草稿并在编辑器中打开；本地与内嵌图片存入媒体库，远程图片下载后存入媒体库，存不进的保留原地址并在提示中列出（对应上游 v3.17.0）。
  - **站内全文搜索**：基于进程内索引与子串匹配，中文检索不依赖分词（输入「中行」即可命中「中国银行」）；检索范围涵盖标题、标签、摘要与正文。

- 💬 **互动与读者体验**
  - **评论系统**：通过 GitHub 登录发表，支持嵌套回复、作者审核与静音管理；删除评论保留占位以保证对话链接不断链，回复通知不会发送给已删除评论或被静音的用户。
  - **友情链接**：前台自助提交申请，后台完成审核与驳回，并联动邮件通知。
  - **页脚附注**：在「设置 → 站点 → 页脚附注」中可添加至多 5 条显示于每个页面页脚的文字（如 ICP 备案号、内容许可声明），每条可附链接与图标，支持 `{year}`、`{author}` 占位符（对应上游 v3.16.0）。
  - **动态**：在 `/moments` 发布无标题短内容，图片与视频可在同一条动态中按任意顺序混排（至多 50 个附件、其中至多 9 个视频），发出即公开；有独立的 RSS / Atom / JSON Feed。
  - **国际化多语言**：公开阅读界面与管理后台均完整支持中英文切换。
  - **订阅与索引**：RSS 2.0 / Atom / JSON Feed、`sitemap.xml`、`robots.txt`、web manifest，均基于发布快照生成。

- 🛠️ **系统与扩展能力**
  - **安全身份认证**：Better Auth 集成 GitHub OAuth 快捷登录，以及发送至邮箱的 6 位登录码（需在后台配置邮件发送）。
  - **通知推送**：支持邮件，以及 Telegram、Discord、飞书、钉钉、企业微信、Bark、ntfy 与带签名的通用 Webhook，详见 [Webhook 推送](./docs/webhook.md)。
  - **开放 API**：后台签发 API Key，oRPC 契约自动生成 OpenAPI 文档，可对接第三方自动化脚本以 Markdown 读写文章。
  - **访问分析与 SEO**：umami 统计反代与文章热度自动同步；提供 Canonical、Schema.org、RSS 等完整的 SEO 支持。
  - **站点设置与维护页**：标题、描述、导航、社交链接与主题色均可通过后台配置，并提供可选的版本更新检查。

## 技术栈

| 模块 | 选型 | 说明 |
| :--- | :--- | :--- |
| **托管与运行时** | EdgeOne Makers + Node 24 | 云函数托管与服务端渲染，推送 `main` 自动构建 |
| **数据库** | PostgreSQL 17 + Drizzle ORM | 关系型数据层；`db.batch()` 手写事务对齐 D1 语义 |
| **全栈框架** | TanStack Start + Router + Query | 文件路由、SSR、服务端数据预取与水合 |
| **前端** | React 19 + Tailwind CSS 4 | 现代化组件开发与主题样式系统 |
| **API** | oRPC | 端到端类型安全，OpenAPI 契约自动生成 |
| **身份认证** | Better Auth | GitHub OAuth 与邮箱登录码 |
| **富文本** | TipTap + Shiki | 可扩展的所见即所得编辑器与代码高亮引擎 |
| **国际化** | Paraglide | 中英双语，词条位于 `messages/` |

## 部署指南

EdgeOne Makers 直连 Git 仓库，推送 `main` 即触发构建并上线。从零搭建（创建数据库、建表、配置 OAuth App、绑定域名、验证）的完整步骤见 [图文部署指南](./docs/deployment.md)。

> [!IMPORTANT]
> 环境变量全部填写在 EdgeOne 控制台的「项目设置 → 环境管理 → 环境变量」——这是唯一入口，EdgeOne 不区分构建变量和运行时变量。变量是否进入构建产物由代码决定：公开配置位于 `vite.config.ts` 的烘焙名单中，构建期被写成产物字面量，修改后必须重新构建；密钥不在名单中，构建期可见但不会进入产物，仅在请求期经 `context.env → process.env` 读取，轮换后重新部署一次即可生效。完整清单见 `.env.example`，烘焙命中情况可查看构建日志中的 `[bake-probe]` 一行。

## 本地开发

环境要求：[Bun](https://bun.sh) >= 1.3，Node >= 24（见 `.node-version`）。

```bash
bun install
cp .env.example .env.local     # 按注释填写，至少 DATABASE_URL 与 BETTER_AUTH_*
bun dev                        # http://localhost:3000
```

> [!TIP]
> 本地环境中首个注册的用户自动成为管理员；未配置邮件服务时，登录码及其邮件内容将输出至终端控制台。

### 常用脚本

| 命令 | 说明 |
| :--- | :--- |
| `bun dev` | 启动本地开发服务（3000 端口） |
| `bun run lint` | oxlint 全仓库检查 |
| `bun run typecheck` | 生成 oRPC 契约与 Workers 类型后执行 tsc |
| `bun run test:node` | 全量单元测试（不连接数据库） |
| `bun run build` | 生产构建，产出 `.edgeone/` 产物 |
| `bun run db:push` / `db:generate` | schema 同步 / 生成迁移 SQL |
| `bun run db:studio` | Drizzle Studio 可视化数据库 |
| `bun run i18n:verify` | 校验中英词条键值完整性 |

提交前的完整验证链：`bun run lint && bun run typecheck && bun run test:node`。线上 schema 以 `migrations/` 为准；本项目没有自动迁移执行器，schema 变更需自行审查生成的 SQL 后执行；从其他 PostgreSQL 实例整库迁移请使用 `scripts/pg-clone.mjs`。

## 跟进上游

上游发布新版本时，可按需移植：

```bash
git remote add upstream https://github.com/du2333/flare-stack-blog.git
git fetch upstream --tags
git diff v3.10.0 v3.11.0 --stat
```

移植规则只有一条：改动落在表现层（`src/features/**/components`、`src/components`、`messages/`、`src/routes/_public`）时可直接采用；一旦涉及 `src/lib/db`、`migrations`、`cloudflare.config.ts`、`src/lib/queue`、`src/lib/env`，则不可直接采用——其中为 D1 方言与 Workers 绑定，需依照 PostgreSQL 重新实现。移植完成后在 [CHANGELOG](./CHANGELOG.md) 中记录一条对应关系。

## 版本与发布

版本号的唯一来源是 `package.json`，遵循语义化版本：更换运行时或数据层为 major 版本，新增功能为 minor 版本，修复缺陷为 patch 版本。推送 `main` 会同时触发两项流程：EdgeOne 自动构建上线；GitHub Actions 检测到该版本尚无对应 tag 时，将创建 `vX.Y.Z` tag，并把 CHANGELOG 对应章节原样作为 Release 正文——缺少条目或对应章节为空会导致发版失败，该行为为有意设计。

## 已知限制

- **单次上传上限 5 MB**：EdgeOne 云函数的请求体上限为 6 MB，本地上传的图片与站点素材限 5 MB；从链接导入的图片不经过请求体，仍限 10 MB。
- **队列由进程内实现**：邮件与 Webhook 在当前进程内直接分发，无持久化、无重试能力，容器重启后即丢失。
- **页面缓存粒度为 15 分钟**：EdgeOne 不读取 `CDN-Cache-Control`，也没有 Cache-Tag 清除能力，文章变更需等待 TTL（`s-maxage=900`）自然过期。
- **限流为进程内令牌桶**：多实例之间不共享计数，冷启动后各自独立计数。
- **没有 Cloudflare Image Resizing 的等价能力**：图片尺寸变体在上传阶段生成。
- **搜索索引驻留内存**：每个实例持有一份全文索引，正文按前 1 万字符计入，约 40 KB/篇（原文 + 小写副本），随文章总量线性增长，重建瞬间存在 2 倍内存峰值；文章数量达到数千篇时应迁移至 `pg_trgm`。

## 路线图

以下事项按实际需要推进，不构成发布承诺：

- **缓存主动失效**：在 Blob 中存储一个代际键，SSR 读取代际拼接缓存键，发版或改稿时递增
- **限流跨实例**：将进程内令牌桶的计数迁移至 PG
- **通知可靠派发**：为进程内队列补充持久化与重试能力
- **搜索迁移至 `pg_trgm`**：文章规模增长后切换，接口保持不变
- **图片变体**：按需裁剪，替代上传期预生成

## 致谢

- **[Flare Stack Blog](https://github.com/du2333/flare-stack-blog)**：本仓库的领域模型、后台功能与界面设计全部源自 [@du2333](https://github.com/du2333) 的优秀开源项目。
- **[Fuwari](https://github.com/saicaca/fuwari)**：清新简约的界面与动效设计灵感来源，来自 [@saicaca](https://github.com/saicaca)。

## 开源协议

本项目采用 [GPL-3.0](https://github.com/snsmacher/flare-stack-blog-EO/blob/main/LICENSE) 协议开源。原始版权归 du2333（[du2333/flare-stack-blog](https://github.com/du2333/flare-stack-blog)），本仓库的修改同样以 GPL-3.0 发布。
