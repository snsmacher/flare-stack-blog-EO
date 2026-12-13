import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { runBatch } from "./batch";
import { PostsTable } from "./schema";

/**
 * `runBatch` reimplements D1's `db.batch()` on top of node-postgres: one
 * transaction, one result array per statement, results mapped the way drizzle
 * maps any other query.
 *
 * The mapping is the part with no compile-time signal. Driving the statements
 * through `toSQL()` and the raw driver instead made every result come back with
 * the column names (`save_token`) while callers read the field names
 * (`saveToken`) — `post.saveToken` was silently `undefined` on every batch
 * write, which downstream looked like "the write did not happen" (publish
 * returned no token, tag updates answered EDIT_CONFLICT after writing). Only a
 * test against a real statement shows it, so this one drives a stub client that
 * answers the way node-postgres answers a drizzle-prepared query: rows as
 * arrays, positionally.
 */

function stubClient(answer: (sql: string) => unknown = () => []) {
  const statements: string[] = [];
  const client = {
    async query(input: unknown) {
      const sql =
        typeof input === "string"
          ? input
          : String((input as { text?: string } | null)?.text ?? "");
      statements.push(sql);
      return { rows: answer(sql) as unknown[] };
    },
    release: vi.fn(),
  };
  return { client, statements };
}

function stubPool(client: unknown) {
  return { connect: async () => client } as unknown as Pick<Pool, "connect">;
}

/**
 * Stand-in for a drizzle statement that rejects when awaited. Drizzle's
 * statements really are thenables (`session` + `toSQL` + `then`), which is why
 * the runner can await them without preparing anything itself.
 */
function failingStatement(error: Error) {
  return {
    session: {},
    toSQL: () => ({ sql: "boom", params: [] }),
    // oxlint-disable-next-line unicorn/no-thenable -- a drizzle statement is a thenable by design
    then: (_resolve: unknown, reject: (error: unknown) => void) =>
      Promise.reject(error).then(undefined, reject),
  };
}

describe("runBatch", () => {
  it("maps results to drizzle field names, not column names", async () => {
    // A drizzle-prepared statement answers with arrays, positionally: the row
    // the driver would hand back for `returning "save_token"`.
    const { client } = stubClient(() => [["tok-1"]]);
    const db = drizzle({} as never, { schema: {} });
    const update = db
      .update(PostsTable)
      .set({ title: "x" })
      .where(eq(PostsTable.id, 1))
      .returning({ saveToken: PostsTable.saveToken });

    const [[row]] = await runBatch(stubPool(client), [update]);

    expect(row.saveToken).toBe("tok-1");
    expect(row.save_token).toBeUndefined();
  });

  it("runs every statement inside one transaction and releases the client", async () => {
    const { client, statements } = stubClient(() => []);
    const db = drizzle({} as never, { schema: {} });
    const first = db.delete(PostsTable).where(eq(PostsTable.id, 1));
    const second = db.delete(PostsTable).where(eq(PostsTable.id, 2));

    await runBatch(stubPool(client), [first, second]);

    expect(statements[0]).toBe("begin");
    expect(statements.at(-1)).toBe("commit");
    expect(client.release).toHaveBeenCalledWith(undefined);
  });

  it("rolls back and rethrows when a statement fails", async () => {
    const { client, statements } = stubClient(() => []);
    const failure = new Error("unique violation");

    await expect(
      runBatch(stubPool(client), [failingStatement(failure)]),
    ).rejects.toThrow("unique violation");

    expect(statements).toContain("rollback");
    expect(statements.at(-1)).toBe("rollback");
    // A clean rollback leaves a usable connection: it goes back to the pool.
    expect(client.release).toHaveBeenCalledWith(undefined);
  });

  it("refuses the same builder in two concurrent batches instead of corrupting a transaction", async () => {
    // Deterministic overlap: park the first batch inside its statement, so the
    // second batch is guaranteed to try reusing the builder while it is still
    // held. Relying on Promise.allSettled alone made this flaky — when the
    // first batch finished its statement before the second one started, the
    // guard had nothing to catch and both batches succeeded.
    const statements: string[] = [];
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    let onStatementStart!: () => void;
    const statementStarted = new Promise<void>((resolve) => {
      onStatementStart = resolve;
    });
    let parked = false;

    const client = {
      async query(input: unknown) {
        const sql =
          typeof input === "string"
            ? input
            : String((input as { text?: string } | null)?.text ?? "");
        statements.push(sql);
        if (!/^(begin|commit|rollback)$/i.test(sql) && !parked) {
          parked = true;
          onStatementStart();
          await gate;
        }
        return { rows: [["tok-1"]] };
      },
      release: vi.fn(),
    };

    const db = drizzle({} as never, { schema: {} });
    const update = db
      .update(PostsTable)
      .set({ title: "x" })
      .where(eq(PostsTable.id, 1))
      .returning({ saveToken: PostsTable.saveToken });

    const pool = stubPool(client);
    const first = runBatch(pool, [update]);
    // Wait until the first batch is actually inside its statement: the builder
    // is held from that point on.
    await statementStarted;

    await expect(runBatch(pool, [update])).rejects.toThrow(
      /already running in another batch/,
    );

    openGate();
    await expect(first).resolves.toHaveLength(1);
    expect(statements).toContain("rollback");
    expect(statements).toContain("commit");
  });

  it("refuses an over-long batch before taking a connection", async () => {
    const { client, statements } = stubClient(() => []);
    const many = Array.from({ length: 1001 }, () => ({
      toSQL: () => ({ sql: "select 1", params: [] }),
    }));

    await expect(runBatch(stubPool(client), many)).rejects.toThrow(
      /1000-statement batch limit/,
    );
    expect(statements).toEqual([]);
  });

  it("destroys the connection when the rollback itself fails", async () => {
    const { client } = stubClient((sql) => {
      if (sql === "rollback") throw new Error("connection gone");
      return [];
    });
    const failure = new Error("statement failed");

    await expect(
      runBatch(stubPool(client), [failingStatement(failure)]),
    ).rejects.toThrow("statement failed");

    expect(client.release).toHaveBeenCalledWith(failure);
  });
});
