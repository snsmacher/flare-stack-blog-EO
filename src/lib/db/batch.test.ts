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
