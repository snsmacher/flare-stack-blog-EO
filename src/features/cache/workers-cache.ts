import type { WorkersCachePurgeTarget } from "./workers-cache-policy";

const TAGS_PER_PURGE = 100;

/**
 * `ctx.exports` is a Workers-only RPC handle: the app calls into its own
 * entrypoint to purge the CDN by Cache-Tag. Node has no such thing, so the
 * field is typed loosely.
 *
 * On EdgeOne there is no such RPC at all, and the old code silently did
 * nothing here — every caller believed the edge cache had been cleared while
 * the published page stayed stale until its TTL expired. The KV generation
 * bump in `public-cache.ts` invalidates the app's own cached entries, but it
 * does NOT clear the edge cache, so a silent no-op here is a lie the caller
 * cannot detect. `purgeWorkersCache` therefore throws when there is nothing
 * to purge through; callers that must not fail a completed mutation use
 * `purgeEdgeCacheBestEffort` instead, which logs the failure loudly.
 *
 * EdgeOne does offer a purge API (`CreatePurgeTask`, by URL / directory /
 * Cache-Tag) — see CHANGELOG 1.4.2 — but it is NOT wired up here: it needs
 * Tencent Cloud API credentials (SecretId/SecretKey) plus a ZoneId and a
 * TC3-signed client, none of which exist in this codebase, and wiring it
 * without a live EdgeOne account to verify against would ship an untested
 * credential path. Until that integration lands, the edge TTL in
 * `src/lib/constants.ts` (15 minutes) is the only thing that bounds how
 * stale a published page can look; see PATCH.md.
 */
export type WorkersCachePurgeContext = {
  exports?: unknown;
};

type CachePurgeRpc = {
  App?: {
    purgeCache?: (target: WorkersCachePurgeTarget) => Promise<void>;
  };
};

export function hasWorkersCachePurge(cache: { purge?: unknown }): cache is {
  purge: (options: CachePurgeOptions) => Promise<CachePurgeResult>;
} {
  return typeof cache.purge === "function";
}

async function assertPurge(result: CachePurgeResult) {
  if (result.success) return;
  throw new Error(
    JSON.stringify({
      message: "workers cache purge failed",
      errors: result.errors,
    }),
  );
}

export async function applyWorkersCachePurge(
  cache: { purge?: unknown } | undefined,
  target: WorkersCachePurgeTarget,
) {
  if (!cache || !hasWorkersCachePurge(cache)) return;

  if ("purgeEverything" in target) {
    await assertPurge(await cache.purge(target));
    return;
  }

  const tags = [...new Set(target.tags)];
  if (tags.length === 0) return;

  for (let i = 0; i < tags.length; i += TAGS_PER_PURGE) {
    await assertPurge(
      await cache.purge({ tags: tags.slice(i, i + TAGS_PER_PURGE) }),
    );
  }
}

export async function purgeWorkersCache(
  ctx: WorkersCachePurgeContext,
  target: WorkersCachePurgeTarget,
) {
  const rpc = ctx.exports as CachePurgeRpc | undefined;
  if (typeof rpc?.App?.purgeCache !== "function") {
    throw new Error(
      JSON.stringify({
        message: "edge cache purge unavailable on EdgeOne",
        detail:
          "no Workers ctx.exports.App.purgeCache on this runtime; EdgeOne CreatePurgeTask is not wired up yet (see PATCH.md). The edge copy stays cached until its TTL expires.",
        target,
      }),
    );
  }
  // Call it as a method, as before, so a purge implementation that reads
  // `this` keeps working.
  await rpc.App.purgeCache(target);
}

/**
 * Best-effort wrapper for content mutations (publish, delete, media
 * replace): a failed purge must never turn an already-successful mutation
 * into a 500 (see CHANGELOG 1.1.0), but it must not be silent either. Callers
 * that need a guarantee — the admin's manual cache-invalidate endpoint — call
 * `purgeWorkersCache` directly instead, so the admin sees the failure instead
 * of a false success.
 *
 * EdgeOne has no purge channel at all, so calling `purgeWorkersCache` there
 * fails 100% of the time. That is a known, expected state — not an error — so
 * it is logged at `warn` instead of `error`: an `error` on every publish or
 * media replace would flood the error channel (one entry per content mutation)
 * and bury the failures that actually need attention. Real purge errors — the
 * channel exists but the call rejected — stay at `error` below.
 */
export async function purgeEdgeCacheBestEffort(
  ctx: WorkersCachePurgeContext,
  target: WorkersCachePurgeTarget,
): Promise<boolean> {
  const rpc = ctx.exports as CachePurgeRpc | undefined;
  if (typeof rpc?.App?.purgeCache !== "function") {
    console.warn(
      JSON.stringify({
        message:
          "edge cache purge unavailable on this runtime (EdgeOne); the edge copy expires by TTL only — not an error, see PATCH.md",
        target,
      }),
    );
    return false;
  }
  try {
    await rpc.App.purgeCache(target);
    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        message:
          "edge cache purge failed (best-effort; content change already applied)",
        target,
        error: String(error),
      }),
    );
    return false;
  }
}
