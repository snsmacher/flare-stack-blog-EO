import { NodePgSession } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Pool } from "pg";
import * as schema from "./schema";

/**
 * D1 ran `db.batch()` as one transaction over one connection and handed back
 * one result array per statement. node-postgres has no such method, so this
 * reimplements it: a single client, BEGIN/COMMIT, statements in order, and a
 * rollback that really undoes a failure midway — the callers rely on that.
 *
 * Statements run through a session bound to *this* client rather than through
 * `toSQL()` straight to the driver. Handing `pg` the text made results come
 * back with the column names (`save_token`), while every caller reads the
 * field names drizzle maps them to (`saveToken`) — so `post.saveToken` was
 * `undefined` on every batch write, and callers read that as "the write did
 * not happen". Going through the session keeps the transaction *and* the
 * mapping; the difference is invisible in types and in every unit test that
 * does not run against a real database, hence `batch.test.ts`.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- D1 typed batch results `any[]`; callers still index into them.
export async function runBatch(
  pool: Pick<Pool, "connect">,
  queries: readonly unknown[],
  // oxlint-disable-next-line typescript/no-explicit-any -- one row array per statement, as D1 returned them.
): Promise<any[]> {
  const client = await pool.connect();
  const session = new NodePgSession(
    client,
    // Same dialect the instance was built with: this app configures no custom
    // type parsers.
    new PgDialect(),
    // The parameter wants the relational config `drizzle()` derives from this
    // very namespace. Only core statements arrive here, and those never
    // consult it.
    schema as never,
  );
  // oxlint-disable-next-line typescript/no-explicit-any -- one row array per statement, as D1 returned them.
  const results: any[] = [];
  let brokenClient: Error | undefined;
  try {
    await client.query("begin");
    for (const query of queries as {
      session?: unknown;
      toSQL: () => { sql: string; params: unknown[] };
    }[]) {
      const previous = query.session;
      if (previous === undefined) {
        // Not a drizzle builder: nothing to map, run the text as given.
        const { sql: text, params } = query.toSQL();
        const result = await client.query(text, params);
        results.push(result.rows);
        continue;
      }
      query.session = session;
      try {
        results.push(await (query as unknown as Promise<unknown>));
      } finally {
        query.session = previous;
      }
    }
    await client.query("commit");
    return results;
  } catch (error) {
    // A rollback that itself fails means the connection is unusable: hand it
    // to the pool with an error so it is destroyed instead of recycled into a
    // session still sitting in an aborted transaction.
    const rolledBack = await client.query("rollback").then(
      () => true,
      () => false,
    );
    if (!rolledBack) {
      brokenClient = error instanceof Error ? error : new Error(String(error));
    }
    throw error;
  } finally {
    client.release(brokenClient);
  }
}
