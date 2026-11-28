/**
 * KV on top of EdgeOne Blob.
 *
 * Blob is `set / get / delete / list(prefix)` over string keys — which is what
 * this app actually asks of KV, so the mapping is direct. Two things Blob does
 * not give us have to be covered here:
 *
 * 1. No TTL. `SetOptions` has no expiry field, so values written with a TTL are
 *    wrapped in a `{__kv, exp, v}` envelope and treated as absent once `exp`
 *    passes. Expiry is checked on read, best-effort deleted on read, and a cron
 *    sweep is still needed to reclaim storage for keys nobody reads again.
 * 2. Eventual reads by default. That is exactly right for a page cache, but the
 *    popularity counters are read-modify-write, so those keys read with
 *    `consistency: "strong"`. See `STRONG_READ_PREFIXES`.
 *
 * Outside Makers Functions `getStore()` cannot authenticate (it wants a project
 * id and token), so an in-process map takes over. That keeps `vite dev` and the
 * `srvx` runtime working without any EdgeOne credentials.
 */

import type { ConsistencyMode } from "@edgeone/pages-blob";
import { blobStore, KV_STORE } from "./blob";

/**
 * Keys whose reads must see the latest write.
 *
 * - `post-popularity:` holds a snapshot that is read, incremented and written
 *   back; a stale read there silently drops views.
 * - `ver:` gates every cached page render. A stale read serves content the
 *   editor just invalidated (up to the entry TTL), which is more visible than
 *   the few ms a strong read costs.
 *
 * If TTFB turns out to matter more than instant invalidation, drop `"ver:"`
 * from this list — nothing else changes.
 */
const STRONG_READ_PREFIXES = ["post-popularity:", "ver:"];

type Envelope = { __kv: 1; exp: number | null; v: string };

function consistencyFor(key: string): ConsistencyMode {
  return STRONG_READ_PREFIXES.some((prefix) => key.startsWith(prefix))
    ? "strong"
    : "eventual";
}

// ── fallback store (no EdgeOne runtime) ─────────────────────────────────────

type MemoryEntry = { value: string; expiresAt: number | null };
const memory = new Map<string, MemoryEntry>();
const SWEEP_THRESHOLD = 5_000;

function memorySweep(now: number) {
  if (memory.size < SWEEP_THRESHOLD) return;
  for (const [key, entry] of memory) {
    if (entry.expiresAt !== null && entry.expiresAt <= now) memory.delete(key);
  }
}

// ── Blob handle ─────────────────────────────────────────────────────────────

/**
 * `null` when there is no Pages project to bind to — the signal that we are
 * not on EdgeOne, so cache work falls back to the in-process map instead of
 * failing every request.
 */
function resolveStore() {
  return blobStore(KV_STORE);
}

// ── 原生 EdgeOne KV 绑定（控制台绑定，变量名 EO_KV）─────────────────────────
//
// 官方文档仍写着 KV 仅边缘函数可用，但控制台已允许把命名空间绑到云函数
// 项目。运行时是否真的把 `EO_KV` 注入 Node 运行时以实测为准：探到了就把
// 「最终一致即可」的键交给原生 KV；强一致键（STRONG_READ_PREFIXES）永远
// 留在 Blob——EO KV 只有最终一致（≤60 秒同步），ver: 门与热度计数器吃
// 不得旧读。没探到则整层回退 Blob，行为与从前一致。

type NativeKv = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
};

declare global {
  // 绑定注入的全局变量；本地开发或平台未注入时为 undefined。
  // eslint-disable-next-line no-var
  var EO_KV: NativeKv | undefined;
}

let probed = false;

function nativeKv(): NativeKv | null {
  const candidate = (globalThis as { EO_KV?: unknown }).EO_KV;
  if (
    candidate &&
    typeof candidate === "object" &&
    typeof (candidate as NativeKv).get === "function" &&
    typeof (candidate as NativeKv).put === "function" &&
    typeof (candidate as NativeKv).delete === "function"
  ) {
    return candidate as NativeKv;
  }
  return null;
}

function probeOnce() {
  if (probed) return;
  probed = true;
  console.log(
    JSON.stringify({
      message: "kv backend probe",
      native: nativeKv() !== null,
      blob: resolveStore() !== null,
    }),
  );
}

/**
 * 决定一个键落在哪个后端：强一致键留在 Blob；其余键在有原生绑定时交给
 * 原生 KV（边缘分布式读取），否则也走 Blob。get 与 put/delete 必须用同
 * 一路由，否则读写会分家。
 */
function routesToNative(key: string): boolean {
  probeOnce();
  return (
    !STRONG_READ_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
    nativeKv() !== null
  );
}

// ── envelope ────────────────────────────────────────────────────────────────

function encode(value: string, ttlSeconds?: number): string {
  if (typeof ttlSeconds !== "number" || !Number.isFinite(ttlSeconds)) {
    return value;
  }
  const envelope: Envelope = {
    __kv: 1,
    exp: Date.now() + ttlSeconds * 1000,
    v: value,
  };
  return JSON.stringify(envelope);
}

function decode(raw: string | null): { value: string | null; expired: boolean } {
  if (raw === null) return { value: null, expired: false };

  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      (parsed as Envelope).__kv === 1
    ) {
      const envelope = parsed as Envelope;
      if (envelope.exp !== null && envelope.exp <= Date.now()) {
        return { value: null, expired: true };
      }
      return { value: envelope.v, expired: false };
    }
  } catch {
    // Not JSON: a plain value written without a TTL.
  }

  return { value: raw, expired: false };
}

// ── KVNamespace-shaped surface ──────────────────────────────────────────────

/**
 * The subset of `KVNamespace` the app touches: `get`, `put`, `delete` (and
 * `list`, unused today but part of the shape). Call sites already `.catch()`
 * their failures, so a broken cache degrades to a cache miss, never a 500.
 */
export const kv = {
  async get(key: string, type?: "text" | "json"): Promise<unknown> {
    probeOnce();
    const now = Date.now();
    const toNative = routesToNative(key);
    const native = toNative ? nativeKv() : null;
    const store = toNative ? null : resolveStore();

    let raw: string | null;
    if (native) {
      raw = await native.get(key);
    } else if (store) {
      raw = await store.get(key, { consistency: consistencyFor(key) });
    } else {
      const entry = memory.get(key);
      if (!entry) return null;
      if (entry.expiresAt !== null && entry.expiresAt <= now) {
        memory.delete(key);
        return null;
      }
      raw = entry.value;
    }

    const { value, expired } = decode(raw);
    if (expired) {
      // Best effort: the read path should not wait on cleanup.
      const cleanup = native ? native.delete(key) : store?.delete(key);
      void cleanup?.catch(() => undefined);
    }
    if (value === null) return null;

    if (type === "json") {
      try {
        return JSON.parse(value);
      } catch (error) {
        console.error(
          JSON.stringify({
            message: "kv value is not valid json",
            key,
            error: String(error),
          }),
        );
        return null;
      }
    }

    return value;
  },

  async put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void> {
    probeOnce();
    const ttl = options?.expirationTtl;
    const body = encode(value, ttl);

    if (routesToNative(key)) {
      await nativeKv()!.put(key, body);
      return;
    }

    const store = resolveStore();
    if (store) {
      await store.set(key, body);
      return;
    }

    const now = Date.now();
    memorySweep(now);
    memory.set(key, {
      value: body,
      expiresAt: typeof ttl === "number" ? now + ttl * 1000 : null,
    });
  },

  async delete(key: string): Promise<void> {
    probeOnce();
    if (routesToNative(key)) {
      await nativeKv()!.delete(key);
      return;
    }
    const store = resolveStore();
    if (store) {
      await store.delete(key);
      return;
    }
    memory.delete(key);
  },

  async list(options?: { prefix?: string; limit?: number }) {
    const prefix = options?.prefix ?? "";
    const store = resolveStore();

    if (store) {
      const result = await store.list({
        prefix,
        limit: options?.limit,
        paginate: false,
        consistency: consistencyFor(prefix),
      });
      return {
        keys: result.blobs.map((blob) => ({ name: blob.key })),
        list_complete: result.cursor === undefined,
        cursor: result.cursor ?? "",
      };
    }

    const keys = [...memory.keys()]
      .filter((key) => key.startsWith(prefix))
      .slice(0, options?.limit ?? 1000)
      .map((name) => ({ name }));
    return { keys, list_complete: true, cursor: "" };
  },
};
