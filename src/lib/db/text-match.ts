import type { SQL, SQLWrapper } from "drizzle-orm";
import { sql } from "drizzle-orm";

/**
 * `column` contains `term`, ignoring the case of ASCII letters as ILIKE does
 * (and as the old `strpos(lower(…))` did; Chinese has no case to begin with).
 *
 * `ILIKE '%…%'` instead of `strpos` so a pg_trgm GIN index can serve it
 * (migrations/0002); `strpos` would stay a full scan forever. The term is a
 * bound parameter, so its `%`, `_` and backslash are escaped here — they
 * would otherwise act as wildcards. Length is unbounded, as `strpos` was.
 */
export function containsText(column: SQLWrapper, term: string): SQL<boolean> {
  return sql<boolean>`${column} ILIKE ${`%${escapeLikePattern(term)}%`}`;
}

/** LIKE/ILIKE 的通配符转义：反斜杠本身是默认转义符，也要转。 */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (character) => "\\" + character);
}

/**
 * `column` starts with `prefix`, ignoring the case of ASCII letters as LIKE
 * does, for a prefix of any length (see `containsText`).
 */
export function startsWithText(
  column: SQLWrapper,
  prefix: string,
): SQL<boolean> {
  const length = Array.from(prefix).length;
  return sql<boolean>`lower(substr(${column}, 1, ${length})) = lower(${prefix})`;
}
