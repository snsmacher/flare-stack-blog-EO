import { describe, expect, it, vi } from "vitest";
import {
  applyWorkersCachePurge,
  hasWorkersCachePurge,
  purgeEdgeCacheBestEffort,
  purgeWorkersCache,
} from "./workers-cache";

describe("hasWorkersCachePurge", () => {
  it("is false when local Workers Caching has no purge API", () => {
    expect(hasWorkersCachePurge({})).toBe(false);
  });

  it("is true when purge exists", () => {
    expect(
      hasWorkersCachePurge({ purge: async () => ({ success: true }) }),
    ).toBe(true);
  });
});

describe("purgeWorkersCache", () => {
  it("purges through the App entrypoint, not the caller", async () => {
    const purgeCache = vi.fn(async () => undefined);
    await purgeWorkersCache(
      { exports: { App: { purgeCache } } },
      { tags: ["posts", "post:hello"] },
    );
    expect(purgeCache).toHaveBeenCalledWith({
      tags: ["posts", "post:hello"],
    });
  });

  it("fails loudly when there is no Workers purge RPC (EdgeOne)", async () => {
    // On EdgeOne `ctx.exports` does not exist, and the old code silently
    // returned here while every caller believed the edge cache was cleared.
    await expect(
      purgeWorkersCache({}, { tags: ["posts"] }),
    ).rejects.toThrow("edge cache purge unavailable on EdgeOne");
    await expect(
      purgeWorkersCache({ exports: {} }, { purgeEverything: true }),
    ).rejects.toThrow("edge cache purge unavailable on EdgeOne");
  });
});

describe("purgeEdgeCacheBestEffort", () => {
  it("returns false and warns (not errors) when the purge is unavailable", async () => {
    // EdgeOne has no purge channel at all. That is an expected state, not a
    // failure: it must stay off the error channel (which would fire on every
    // publish) and go to warn instead.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await expect(
        purgeEdgeCacheBestEffort({}, { tags: ["posts"] }),
      ).resolves.toBe(false);
      expect(warn).toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it("still logs an error when the channel exists but the purge rejects", async () => {
    const purgeCache = vi.fn(async () => {
      throw new Error("upstream 500");
    });
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await expect(
        purgeEdgeCacheBestEffort(
          { exports: { App: { purgeCache } } },
          { tags: ["posts"] },
        ),
      ).resolves.toBe(false);
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("returns true when the purge goes through", async () => {
    const purgeCache = vi.fn(async () => undefined);
    await expect(
      purgeEdgeCacheBestEffort(
        { exports: { App: { purgeCache } } },
        { tags: ["posts"] },
      ),
    ).resolves.toBe(true);
    expect(purgeCache).toHaveBeenCalledWith({ tags: ["posts"] });
  });
});

describe("applyWorkersCachePurge", () => {
  it("does nothing when purge is unavailable", async () => {
    await expect(
      applyWorkersCachePurge({}, { tags: ["posts"] }),
    ).resolves.toBeUndefined();
  });

  it("purges tags on the given cache", async () => {
    const purge = vi.fn(async () => ({ success: true, errors: [] }));
    await applyWorkersCachePurge({ purge }, { tags: ["posts"] });
    expect(purge).toHaveBeenCalledWith({ tags: ["posts"] });
  });

  it("fails when the purge is rejected", async () => {
    const purge = vi.fn(async () => ({
      success: false,
      errors: [{ code: 1, message: "rate limited" }],
    }));
    await expect(
      applyWorkersCachePurge({ purge }, { purgeEverything: true }),
    ).rejects.toThrow("workers cache purge failed");
  });
});
