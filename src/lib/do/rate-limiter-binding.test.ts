import { describe, expect, it } from "vitest";
import { evictOldestBuckets, getRateLimiter } from "./rate-limiter-binding";

describe("evictOldestBuckets", () => {
  it("drops only the oldest buckets, never the whole table", () => {
    const buckets = new Map<string, { tokens: number; lastRefill: number }>([
      ["a", { tokens: 1, lastRefill: 1 }],
      ["b", { tokens: 1, lastRefill: 2 }],
      ["c", { tokens: 1, lastRefill: 3 }],
      ["d", { tokens: 1, lastRefill: 4 }],
    ]);

    expect(evictOldestBuckets(buckets, 2)).toBe(2);
    expect([...buckets.keys()]).toEqual(["c", "d"]);
  });

  it("does nothing when already under the limit", () => {
    const buckets = new Map<string, unknown>([["a", {}]]);
    expect(evictOldestBuckets(buckets, 20_000)).toBe(0);
    expect(buckets.size).toBe(1);
  });
});

describe("getRateLimiter", () => {
  it("allows up to capacity, then refuses with a retry delay", async () => {
    const limiter = await getRateLimiter("test-basic");
    const options = { capacity: 2, interval: "1m" as const };

    expect(limiter.checkLimit(options).allowed).toBe(true);
    expect(limiter.checkLimit(options).allowed).toBe(true);
    const denied = limiter.checkLimit(options);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
  });
});
