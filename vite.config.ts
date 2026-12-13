import path from "node:path";
import { edgeoneTanStackStartAdapter } from "@edgeone/tanstack-start";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import packageJson from "./package.json";
import { routedFirstSegmentsPlugin } from "./scripts/vite-routed-segments.ts";
import { themeFixturePlugin } from "./scripts/vite-theme-fixture.ts";

// EdgeOne's Node cloud functions don't reliably receive console-set env vars
// in `process.env` at runtime (platform docs route them via context.env, but
// the generated bootstrap hands the TanStack handler an empty context).
// `scripts/patch-eo-handler.mjs` merges `context.env` into `process.env` on
// the first invocation, and `src/lib/env/node-bindings.ts` reads every value
// through lazy getters, so runtime variables are visible at request time
// without being baked into the bundle.
//
// Only NON-SENSITIVE config is baked here, into the SSR bundle only — the
// client bundle must never see these. Secrets must NEVER be added to this
// list: a baked value is a literal inside the SSR bundle, so anyone who gets
// the build output, a sourcemap, or a build cache gets the secret, and
// rotating it would require a rebuild. Secrets live only in the EdgeOne
// console's runtime variables (and in `.env.local` for local dev) and are
// read at request time; see `.env.example` and `docs/deployment.md`.
function bakePublicConfigForSsr(): Plugin {
  const names = [
    "BETTER_AUTH_URL",
    "DOMAIN",
    "GITHUB_CLIENT_ID",
    "PG_POOL_MAX",
    // Umami: the access-statistics script is proxied through /stats.js and
    // /api/send, which read UMAMI_SRC on the server. Without baking it the
    // proxy has nothing to forward to and the script 404s. These three are
    // identifiers / URLs, not credentials.
    "UMAMI_WEBSITE_ID",
    "UMAMI_SRC",
    "UMAMI_API_URL",
    // 更新检查同理：不烘焙就只剩下运行时 process.env 一条路，
    // 容器刚起来那次往往是空的，维护页会一直报检查失败。
    "UPDATE_CHECK_REPO",
  ];
  // Secrets: request-time reads only, never baked. If one is missing at
  // runtime the app fails loudly at startup (see
  // `src/lib/env/server.env.ts` / `src/lib/db/index.ts`) instead of
  // silently running with an empty value. After applying this change,
  // ROTATE every value below in the EdgeOne console and in the secret's
  // own provider: the old values have already been baked into past builds.
  const runtimeOnly = [
    "DATABASE_URL",
    "DATABASE_URL_DIRECT",
    "BETTER_AUTH_SECRET",
    "GITHUB_CLIENT_SECRET",
    "UMAMI_API_KEY",
    "UMAMI_USERNAME",
    "UMAMI_PASSWORD",
    "GITHUB_TOKEN",
    "TURNSTILE_SECRET_KEY",
  ];
  const define: Record<string, string> = {};
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined) {
      define[`process.env.${name}`] = JSON.stringify(value);
    }
  }
  console.log(
    `[bake-probe] baked present=[${names.filter((n) => process.env[n] !== undefined).join(",")}] baked missing=[${names.filter((n) => process.env[n] === undefined).join(",")}] runtime-only=[${runtimeOnly.join(",")}] (set in the EdgeOne console, never baked)`,
  );
  return {
    name: "bake-public-config-for-ssr",
    configEnvironment(name) {
      if (name === "ssr" && Object.keys(define).length > 0) {
        return { define };
      }
    },
  };
}

const config = defineConfig({
  // EdgeOne's preview serves assets from a different prefix than production;
  // the CLI passes it in and the built HTML must reference it.
  base: process.env.EDGEONE_PREVIEW_ASSET_PREFIX,
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    // Unique per build, so cached pages never outlive the assets they name.
    __BUILD_ID__: JSON.stringify(
      process.env.WORKERS_CI_BUILD_UUID || Date.now().toString(36),
    ),
  },
  // For `bun scripts/bundle-report.ts --sources`; never set in a deploy.
  build: { sourcemap: process.env.BUNDLE_SOURCEMAP === "1" },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              // Automatic splitting leaves a chunk for every small module that
              // two entries share. Gathering the small ones that the first load
              // reaches anyway (with their dependencies) cuts the file count
              // and compresses better as one file. (上游 3.13 首屏脚本减半的手段)
              groups: [
                {
                  name: "small",
                  minShareCount: 2,
                  maxModuleSize: 4 * 1024,
                  tags: ["$initial"],
                },
              ],
            },
          },
        },
      },
    },
  },
  resolve: {
    tsconfigPaths: true,
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [
    bakePublicConfigForSsr(),
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/paraglide",
      strategy: ["cookie", "preferredLanguage", "baseLocale"],
      cookieName: "LOCALE",
    }),
    routedFirstSegmentsPlugin(),
    themeFixturePlugin(),
    tailwindcss(),
    devtools(),
    tanstackStart(),
    edgeoneTanStackStartAdapter(),
    viteReact(),
  ],
});

export default config;
