import { describe, expect, it } from "vitest";
import { poolMin, poolSize } from "./index";

/**
 * Both options feed straight into `pg.Pool`, which is forgiving in a way that
 * hides mistakes: a falsy `max` silently becomes 10, a `min` above `max` is
 * quietly ignored, and `NaN` from a typo'd environment variable takes either
 * path. These assertions pin the clamping, not the happy path.
 */

describe("poolSize", () => {
  it("falls back to 5 when unset or unparseable", () => {
    expect(poolSize(undefined)).toBe(5);
    expect(poolSize("")).toBe(5);
    expect(poolSize("five")).toBe(5);
    expect(poolSize("0")).toBe(5);
    expect(poolSize("-3")).toBe(5);
  });

  it("never exceeds the documented ceiling of 10", () => {
    expect(poolSize("10")).toBe(10);
    expect(poolSize("20")).toBe(10);
    expect(poolSize("999")).toBe(10);
  });

  it("floors fractional values", () => {
    expect(poolSize("3.9")).toBe(3);
  });
});

describe("poolMin", () => {
  it("keeps two connections warm by default", () => {
    expect(poolMin(undefined, 5)).toBe(2);
    expect(poolMin("five", 5)).toBe(2);
    expect(poolMin("-1", 5)).toBe(2);
  });

  it("accepts 0 as an explicit opt-out", () => {
    expect(poolMin("0", 5)).toBe(0);
  });

  it("never returns more than max", () => {
    expect(poolMin("9", 5)).toBe(5);
    expect(poolMin(undefined, 1)).toBe(1);
    expect(poolMin("4", 3)).toBe(3);
  });

  it("floors fractional values", () => {
    expect(poolMin("2.8", 5)).toBe(2);
  });
});
