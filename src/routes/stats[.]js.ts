import { createFileRoute } from "@tanstack/react-router";
import { serverEnv } from "@/lib/env/server.env";

/**
 * The statistics script, served from our own origin so a visitor's browser only
 * ever talks to the site (`UMAMI_SRC` stays a server-side secret).
 *
 * A failure here must never reach the reader: this is a `<script>` tag on every
 * page, so an upstream timeout would either refetch on every view or paint a
 * 500 into the console. An empty script with `no-store` costs one request and
 * stays out of the edge cache.
 */
const FAILURE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "text/javascript; charset=utf-8",
} as const;

export const Route = createFileRoute("/stats.js")({
  server: {
    handlers: {
      GET: async ({ context }) => {
        const umamiSrc = serverEnv(context.env).UMAMI_SRC;
        if (!umamiSrc) {
          // Nothing to proxy: answer like a script that does nothing, and do
          // not let the edge keep the answer for a configuration we may fix.
          return new Response("", { status: 200, headers: FAILURE_HEADERS });
        }

        // 相对解析：UMAMI_SRC 带子路径（自托管在 /umami/ 下）时不会被丢掉。
        const base = umamiSrc.endsWith("/") ? umamiSrc : `${umamiSrc}/`;
        const scriptUrl = new URL("script.js", base).toString();

        let response: Response;
        try {
          response = await fetch(scriptUrl, {
            signal: AbortSignal.timeout(10_000),
          });
        } catch {
          // Upstream down or slow. An empty script is what the page needs;
          // caching it would outlive the outage.
          return new Response("", { status: 200, headers: FAILURE_HEADERS });
        }

        if (!response.ok) {
          return new Response("", { status: 200, headers: FAILURE_HEADERS });
        }

        // undici 透明解压后 headers 仍留着 content-encoding 与压缩后的
        // content-length，原样转发等于声明一个 gzip 的明文体——浏览器会当场
        // 解码失败。只透传 content-type，缓存头自己定。
        const headers = new Headers({
          "Cache-Control":
            "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
        });
        const contentType = response.headers.get("content-type");
        if (contentType) headers.set("Content-Type", contentType);
        return new Response(response.body, { status: 200, headers });
      },
    },
  },
});
