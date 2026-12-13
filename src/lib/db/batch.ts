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
 *
 * The session is bound by MUTATING the builder (`query.session = session`),
 * so one builder object can only serve one batch at a time. Two batches
 * sharing the same builder — or the same builder passed twice to two
 * concurrent `runBatch` calls — used to overwrite each other's session mid-
 * flight, so statements could land on the wrong connection / transaction
 * with no error at all. `runBatch` now refuses that case outright (the
 * refused batch rolls back, nothing is half-written) instead of corrupting
 * a transaction silently. Sequential reuse of a builder is still fine: the
 * guard is released in `finally` after each statement. A batch is also
 * bounded: at most 1000 statements, and a deadline checked between
 * statements (per-statement timeouts already exist at the pool level,
 * 30s/35s in `src/lib/db/index.ts`).
 */
// Builders currently bound to a running batch. A builder's `session` is a
// single mutable slot, so concurrent use of one builder across batches is a
// transaction-corruption bug, not a supported pattern — see the file header.
const inFlightBuilders = new WeakSet<object>();

/** A batch that never ends is a connection held forever; refuse it up front. */
const MAX_BATCH_STATEMENTS = 1000;
/** Checked between statements; the pool's per-statement timeouts (30s/35s)
 *  still cap any single statement. */
const MAX_BATCH_MS = 60_000;

// oxlint-disable-next-line typescript/no-explicit-any -- D1 typed batch results `any[]`; callers still index into them.
export async function runBatch(
  pool: Pick<Pool, "connect">,
  queries: readonly unknown[],
  // oxlint-disable-next-line typescript/no-explicit-any -- one row array per statement, as D1 returned them.
): Promise<any[]> {
  if (queries.length > MAX_BATCH_STATEMENTS) {
    throw new Error(
      `db.batch: ${queries.length} statements exceeds the ${MAX_BATCH_STATEMENTS}-statement batch limit; split the batch`,
    );
  }
  const deadline = Date.now() + MAX_BATCH_MS;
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
      if (Date.now() > deadline) {
        throw new Error(
          `db.batch: batch exceeded the ${MAX_BATCH_MS}ms deadline; split the batch`,
        );
      }
      const previous = query.session;
      if (previous === undefined) {
        // Not a drizzle builder: nothing to map, run the text as given.
        const { sql: text, params } = query.toSQL();
        const result = await client.query(text, params);
        results.push(result.rows);
        continue;
      }
      if (inFlightBuilders.has(query as object)) {
        throw new Error(
          "db.batch: the same query builder is already running in another batch; " +
            "a builder's session slot is single-use per batch, so sharing it across " +
            "concurrent batches would run statements on the wrong connection. " +
            "Build a fresh query for the second batch, or await the first batch.",
        );
      }
      inFlightBuilders.add(query as object);
      query.session = session;
      try {
        results.push(await (query as unknown as Promise<unknown>));
      } finally {
        query.session = previous;
        inFlightBuilders.delete(query as object);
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
