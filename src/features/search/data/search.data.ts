import { and, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { PostsTable } from "@/lib/db/schema/posts.table";
import {
  SearchDocumentsTable,
  SearchIndexMetaTable,
} from "@/lib/db/schema/search.table";

export type SearchDocumentRow = {
  postId: number;
  slug: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
};

/** A statement that writes one document over whatever the Post already has. */
function upsertDocumentStatement(
  db: DB,
  document: SearchDocumentRow & { tokens: string },
) {
  return db
    .insert(SearchDocumentsTable)
    .values({
      postId: document.postId,
      slug: document.slug,
      title: document.title,
      summary: document.summary,
      content: document.content,
      tags: document.tags,
      tokens: document.tokens,
    })
    .onConflictDoUpdate({
      target: SearchDocumentsTable.postId,
      set: {
        slug: document.slug,
        title: document.title,
        summary: document.summary,
        content: document.content,
        tags: document.tags,
        tokens: document.tokens,
      },
    });
}

export async function upsertSearchDocument(
  db: DB,
  document: SearchDocumentRow & { tokens: string },
) {
  // The document and the version move in one transaction: written apart, a
  // failure between them leaves every instance serving the old index until
  // some later bump — a freshly published Post would stay unsearchable.
  await db.batch([
    upsertDocumentStatement(db, document),
    bumpSearchIndexVersionStatement(db, newSearchIndexVersion()),
  ]);
}

/**
 * Removes the Post's document and moves the index version in the same
 * transaction. The version moves even when nothing was indexed — one extra
 * reload costs less than a half-applied delete would.
 */
export async function deleteSearchDocument(db: DB, postId: number) {
  await db.batch([
    db.delete(SearchDocumentsTable).where(eq(SearchDocumentsTable.postId, postId)),
    bumpSearchIndexVersionStatement(db, newSearchIndexVersion()),
  ]);
}

// Each upsert carries 7 bound values; this size bounds one statement's
// parameter count, not the batch's — `db.batch` runs all its statements in
// one transaction, however many there are.
const WRITE_BATCH = 25;

/**
 * Writes the given documents over those already indexed and removes the
 * documents of `removedPostIds`, in one transaction. The index version moves
 * once, and only when something was given.
 */
export async function applySearchDocuments(
  db: DB,
  changes: {
    documents: Array<SearchDocumentRow & { tokens: string }>;
    removedPostIds: Array<number>;
  },
) {
  const { documents, removedPostIds } = changes;
  if (documents.length === 0 && removedPostIds.length === 0) return;

  const statements: Array<unknown> = [];
  for (let i = 0; i < documents.length; i += WRITE_BATCH) {
    for (const document of documents.slice(i, i + WRITE_BATCH)) {
      statements.push(upsertDocumentStatement(db, document));
    }
  }
  for (let i = 0; i < removedPostIds.length; i += WRITE_BATCH) {
    statements.push(
      db.delete(SearchDocumentsTable).where(
        inArray(
          SearchDocumentsTable.postId,
          removedPostIds.slice(i, i + WRITE_BATCH),
        ),
      ),
    );
  }
  // Documents, removals and the version bump all commit together: a failure
  // midway rolls the whole set back instead of leaving instances serving a
  // stale index over half-updated rows.
  statements.push(
    bumpSearchIndexVersionStatement(db, newSearchIndexVersion()),
  );
  await db.batch(statements);
}

const INSERT_BATCH = 10;

/**
 * Upserts one page of documents without moving the index version. The whole
 * rebuild writes page by page and moves the version once, at the end
 * (`pruneSearchDocuments`): bumping per page would make every instance reload
 * the entire index once per page.
 */
export async function writeSearchDocumentPage(
  db: DB,
  documents: Array<SearchDocumentRow & { tokens: string }>,
) {
  if (documents.length === 0) return;
  const statements: Array<unknown> = [];
  for (let i = 0; i < documents.length; i += INSERT_BATCH) {
    for (const document of documents.slice(i, i + INSERT_BATCH)) {
      statements.push(upsertDocumentStatement(db, document));
    }
  }
  await db.batch(statements);
}

/**
 * Drops the documents of every Post that no longer has something to index and
 * moves the version, in one transaction. This is the second half of a rebuild:
 * the pages were refreshed already, so what is left is whatever the Post table
 * no longer backs — a Post deleted outright, or one whose Public Content
 * Snapshot went away. The predicate mirrors the one that selects Posts to index
 * (`readPublishablePostPage`), so the two cannot drift into deleting rows the
 * rebuild would have written.
 */
export async function pruneSearchDocuments(db: DB) {
  const orphaned = sql`not exists (
    select 1 from ${PostsTable}
    where ${PostsTable.id} = ${SearchDocumentsTable.postId}
      and ${PostsTable.publicSnapshotJson} is not null
      and btrim(coalesce(${PostsTable.publicSnapshotJson}->>'title', '')) <> ''
      and btrim(coalesce(${PostsTable.publicSnapshotJson}->>'slug', '')) <> ''
  )`;
  // The delete and the version bump commit together: an instance that reloads
  // between them must not cache the index from before the prune.
  await db.batch([
    db.delete(SearchDocumentsTable).where(orphaned),
    bumpSearchIndexVersionStatement(db, newSearchIndexVersion()),
  ]);
}

/**
 * One page of the Posts a rebuild indexes, in id order after `afterPostId`.
 * Only the id and the snapshot come back: a rebuild reads the snapshot of one
 * page at a time instead of every snapshot at once, which is what keeps it
 * inside the function's memory (the full set of snapshots is the largest thing
 * this feature ever touches).
 */
export async function readPublishablePostPage(
  db: DB,
  afterPostId: number,
  limit: number,
) {
  return db
    .select({
      id: PostsTable.id,
      publicSnapshotJson: PostsTable.publicSnapshotJson,
    })
    .from(PostsTable)
    .where(
      and(
        isNotNull(PostsTable.publicSnapshotJson),
        gt(PostsTable.id, afterPostId),
      ),
    )
    .orderBy(PostsTable.id)
    .limit(limit);
}

/**
 * One page of index documents, in post_id order after `afterPostId`. The
 * engine loads the index page by page instead of one full-table query, so a
 * rebuild never holds the whole raw result set and the growing index at the
 * same time (see `search/engine.ts`).
 */
export async function readSearchDocumentPage(
  db: DB,
  afterPostId: number,
  limit: number,
): Promise<SearchDocumentRow[]> {
  const rows = await db
    .select({
      postId: SearchDocumentsTable.postId,
      slug: SearchDocumentsTable.slug,
      title: SearchDocumentsTable.title,
      summary: SearchDocumentsTable.summary,
      content: SearchDocumentsTable.content,
      tags: SearchDocumentsTable.tags,
    })
    .from(SearchDocumentsTable)
    .where(gt(SearchDocumentsTable.postId, afterPostId))
    .orderBy(SearchDocumentsTable.postId)
    .limit(limit);

  return rows.map((row) => ({
    ...row,
    tags: Array.isArray(row.tags) ? row.tags : [],
  }));
}

export async function readSearchIndexVersion(db: DB) {
  const [row] = await db
    .select({ version: SearchIndexMetaTable.version })
    .from(SearchIndexMetaTable)
    .where(eq(SearchIndexMetaTable.id, 1))
    .limit(1);
  return row?.version ?? "0";
}

/** The meta upsert that moves the version, as one `db.batch` statement. */
function bumpSearchIndexVersionStatement(db: DB, version: string) {
  return db
    .insert(SearchIndexMetaTable)
    .values({ id: 1, version })
    .onConflictDoUpdate({
      target: SearchIndexMetaTable.id,
      set: { version },
    });
}

function newSearchIndexVersion() {
  // Unique, not just a timestamp: the version is what tells a running instance
  // its in-memory index is stale, so two writes inside the same millisecond
  // must still produce two different versions — otherwise the second one
  // leaves every instance serving the index from before the first.
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
