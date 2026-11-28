import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { runBatch } from "./batch";
import { resolveDatabaseUrl } from "./connection-target";
import * as schema from "./schema";

export type DB = ReturnType<typeof createDb>;

// One pool per process. Cloud Functions start one instance per container, so the
// pool stays small: Neon's pooled endpoint multiplexes the rest.
let instance: DB | null = null;

/**
 * `pg` reads the connection string with libpq semantics but rejects a few
 * parameters it does not model. `channel_binding` is one of them — Neon appends
 * it by default and node-postgres throws "invalid connection option" on it.
 */
function normalizeConnectionString(raw: string): string {
  return raw
    .replace(/([?&])channel_binding=[^&]*/g, "$1")
    .replace(/[?&]$/, "")
    .replace(/\?&/, "?");
}

/**
 * `PG_POOL_MAX`, clamped. `Number("five")` is `NaN`, and pg-pool reads a falsy
 * `max` as "use the default 10" — twice the documented ceiling, silently, on a
 * function whose whole budget is 1 GB. Reading it through this keeps a typo
 * from doubling the pool.
 */
function poolSize(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return 5;
  return Math.min(Math.floor(parsed), 10);
}

function createDb() {
  // DATABASE_URL 是唯一来源（见 ./connection-target.ts）：缺失就直接失败，
  // 而不是带着空配置继续启动、把第一个请求拖成莫名的连接错误。
  const raw = resolveDatabaseUrl(process.env.DATABASE_URL);
  if (!raw) {
    throw new Error(
      "DATABASE_URL is not set; fill it in the platform's build environment variables",
    );
  }

  const pool = new Pool({
    connectionString: normalizeConnectionString(raw),
    max: poolSize(process.env.PG_POOL_MAX),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // D1 timed every statement for us; PostgreSQL does not. Without a ceiling a
    // statement that waits on a lock holds its connection for as long as the
    // lock does, and five of those take the whole instance down with
    // "timeout exceeded when trying to connect". These apply per statement, so
    // a long multi-statement batch is still fine.
    statement_timeout: 30_000,
    query_timeout: 35_000,
    // Recycle connections on an interval too: a failover or a pooler restart
    // otherwise leaves this container reusing dead ones until it happens to hit
    // an idle timeout.
    maxLifetimeSeconds: 1_800,
  });

  // 空闲连接被服务端断开时 Pool 会发出 'error'；没有监听器的话 Node 把它当
  // 未捕获异常，直接击穿云函数容器。
  pool.on("error", (error) => {
    console.error(
      JSON.stringify({
        message: "pg pool idle client error",
        error: error.message,
      }),
    );
  });

  const db = drizzle(pool, { schema });

  // The D1-shaped batch the whole repo calls. See `./batch.ts`.
  const batch = (queries: readonly unknown[]) => runBatch(pool, queries);

  return Object.assign(db, { batch });
}

export function getDb(_env: Env): DB {
  if (!instance) instance = createDb();
  return instance;
}
