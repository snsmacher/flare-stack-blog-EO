import {
  type SQL,
  and,
  desc,
  eq,
  inArray,
  max,
  notInArray,
  sql,
} from "drizzle-orm";
import {
  MediaTable,
  type PostRevisionReason,
  type PostRevisionSnapshot,
  PostRevisionMediaTable,
  PostRevisionsTable,
  newSaveToken,
  PostsTable,
  PostTagsTable,
} from "@/lib/db/schema";
import { POST_REVISIONS_KEPT } from "@/features/posts/posts.constants";
import { keyForWrite } from "@/lib/db/unique-keys";
import { extractAllImageKeys } from "@/features/posts/utils/content";
import { findPostById } from "./posts.data";

function normalizeTagIds(tagIds: Array<number>) {
  return [...new Set(tagIds)].sort((a, b) => a - b);
}

export async function listPostRevisions(db: DB, postId: number) {
  return await db.query.PostRevisionsTable.findMany({
    where: eq(PostRevisionsTable.postId, postId),
    orderBy: [desc(PostRevisionsTable.createdAt), desc(PostRevisionsTable.id)],
  });
}

export async function findPostRevisionById(
  db: DB,
  postId: number,
  revisionId: number,
) {
  return await db.query.PostRevisionsTable.findFirst({
    where: and(
      eq(PostRevisionsTable.postId, postId),
      eq(PostRevisionsTable.id, revisionId),
    ),
  });
}

/**
 * Deletes the revisions of `postId` past the newest POST_REVISIONS_KEPT, all
 * of them at once. It runs in the batch that takes a new revision, after the
 * insert. With `onlyIf`, it deletes nothing unless that condition holds:
 * restore and discard pass the guard of their conditional update. The Media
 * only the deleted revisions used goes with them through
 * `post_revision_media`.
 */
/**
 * The statement that trims a Post to its newest 20 Post Revisions
 * (ADR 0039), keeping every newer row. `executor` is the pool or the
 * transaction it runs on. `onlyIf` gates the delete on that SQL holding
 * (`and` drops it when undefined). Await the statement to run it, or put
 * it in a batch.
 */
export function trimPostRevisions(
  executor: Pick<DB, "delete" | "select">,
  postId: number,
  onlyIf?: SQL,
) {
  return executor
    .delete(PostRevisionsTable)
    .where(
      and(
        eq(PostRevisionsTable.postId, postId),
        notInArray(
          PostRevisionsTable.id,
          executor
            .select({ id: PostRevisionsTable.id })
            .from(PostRevisionsTable)
            .where(eq(PostRevisionsTable.postId, postId))
            .orderBy(
              desc(PostRevisionsTable.createdAt),
              desc(PostRevisionsTable.id),
            )
            .limit(POST_REVISIONS_KEPT),
        ),
        onlyIf,
      ),
    );
}

/** Takes a revision and trims the Post to its newest ones, in one batch. */
export async function insertPostRevision(
  db: DB,
  data: {
    postId: number;
    reason: PostRevisionReason;
    snapshotJson: PostRevisionSnapshot;
    snapshotHash: string;
    restoredFromRevisionId?: number | null;
  },
) {
  const [[revision]] = await db.batch([
    db
      .insert(PostRevisionsTable)
      .values({
        postId: data.postId,
        reason: data.reason,
        snapshotJson: data.snapshotJson,
        snapshotHash: data.snapshotHash,
        restoredFromRevisionId: data.restoredFromRevisionId ?? null,
      })
      .returning(),
    trimPostRevisions(db, data.postId),
  ]);

  await linkRevisionMedia(db, revision.id, data.snapshotJson);
  return revision;
}

/**
 * Records which Media a revision's snapshot uses — body images and Cover
 * alike — the job a D1 trigger used to do until the PostgreSQL baseline
 * migration lost it. Without these rows, a Media only an older revision still
 * shows counts as unreferenced and `deleteMediaIfUnused` removes it.
 */
async function linkRevisionMedia(
  db: Pick<DB, "select" | "insert">,
  revisionId: number,
  snapshot: PostRevisionSnapshot,
) {
  const keys = extractAllImageKeys(snapshot.contentJson);
  const bodyMediaIds =
    keys.length > 0
      ? (
          await db
            .select({ id: MediaTable.id })
            .from(MediaTable)
            .where(inArray(MediaTable.key, keys))
        ).map((row) => row.id)
      : [];
  const mediaIds = [
    ...new Set([
      ...bodyMediaIds,
      ...(snapshot.coverMediaId != null ? [snapshot.coverMediaId] : []),
    ]),
  ];
  if (mediaIds.length === 0) return;

  await db
    .insert(PostRevisionMediaTable)
    .values(mediaIds.map((mediaId) => ({ revisionId, mediaId })))
    .onConflictDoNothing();
}

export async function findLatestPostRevision(
  db: DB,
  postId: number,
  options: {
    reason?: PostRevisionReason;
  } = {},
) {
  return await db.query.PostRevisionsTable.findFirst({
    where: and(
      eq(PostRevisionsTable.postId, postId),
      options.reason
        ? eq(PostRevisionsTable.reason, options.reason)
        : undefined,
    ),
    orderBy: [desc(PostRevisionsTable.createdAt), desc(PostRevisionsTable.id)],
  });
}

/**
 * The latest publish revision of each Post, which holds the draft as it was
 * published. A Post that was never published through a revision has none.
 */
export async function findLatestPublishRevisions(
  db: DB,
  postIds: Array<number>,
) {
  if (postIds.length === 0) return [];
  return await db.query.PostRevisionsTable.findMany({
    where: inArray(
      PostRevisionsTable.id,
      db
        .select({ id: max(PostRevisionsTable.id) })
        .from(PostRevisionsTable)
        .where(
          and(
            eq(PostRevisionsTable.reason, "publish"),
            inArray(PostRevisionsTable.postId, postIds),
          ),
        )
        .groupBy(PostRevisionsTable.postId),
    ),
  });
}

/**
 * Writes `snapshot` into the draft after saving `backupRevision`, in one
 * batch that also trims the Post to its newest revisions. With `saveToken`,
 * nothing is written unless the Post still carries it: the update is
 * conditional, and the other statements apply only once it has replaced the
 * token. A Tag or Category deleted since the snapshot was taken is left out.
 * Returns null when no Post was written.
 */
export async function restorePostSnapshot(
  db: DB,
  data: {
    postId: number;
    snapshot: PostRevisionSnapshot;
    backupRevision: {
      reason: PostRevisionReason;
      snapshotJson: PostRevisionSnapshot;
      snapshotHash: string;
      restoredFromRevisionId?: number | null;
    };
    /** Replaces the Post's published fingerprint, when given. */
    publishedFingerprint?: string;
    saveToken?: string;
  },
) {
  const tagIds = normalizeTagIds(data.snapshot.tagIds);
  // Set here rather than by $onUpdate so the restore hands out its own token,
  // even if another write lands before the Post is read back.
  const saveToken = newSaveToken();
  const restored = sql`EXISTS (SELECT 1 FROM posts WHERE id = ${data.postId} AND save_token = ${saveToken})`;

  /**
   * One transaction, in this order: update the draft, keep the previous draft
   * as a Revision, replace its Tags. Every later statement is gated on
   * `restored`, so nothing is written when the update matched no row.
   *
   * The backup insert names its columns instead of going through
   * `insert().select()`: that helper lists `id` too and passes NULL, which
   * SQLite's INTEGER PRIMARY KEY turns into an autoincrement but PostgreSQL
   * rejects as a NOT NULL violation. Leaving the column out lets the sequence
   * fill it.
   */
  const restoredRow = await db.transaction(async (tx) => {
    const updated = await tx
      .update(PostsTable)
      .set({
        title: data.snapshot.title,
        summary: data.snapshot.summary,
        slug: data.snapshot.slug,
        slugKey: keyForWrite(
          PostsTable.slug,
          PostsTable.slugKey,
          data.snapshot.slug,
        ),
        publishedAt: data.snapshot.publishedAt
          ? new Date(data.snapshot.publishedAt)
          : null,
        contentJson: data.snapshot.contentJson,
        coverMediaId: data.snapshot.coverMediaId ?? null,
        categoryId:
          data.snapshot.categoryId === null
            ? null
            : sql`(SELECT id FROM categories WHERE id = ${data.snapshot.categoryId})`,
        draftFingerprint: null,
        ...(data.publishedFingerprint !== undefined && {
          publishedFingerprint: data.publishedFingerprint,
        }),
        saveToken,
      })
      .where(
        and(
          eq(PostsTable.id, data.postId),
          data.saveToken === undefined
            ? undefined
            : eq(PostsTable.saveToken, data.saveToken),
        ),
      )
      .returning({ id: PostsTable.id });

    if (updated.length === 0) return null;

    const backup = await tx.execute<{ id: number }>(sql`
      insert into post_revisions (post_id, reason, snapshot_json, snapshot_hash, restored_from_revision_id, created_at)
      select ${data.postId}, ${data.backupRevision.reason},
             ${JSON.stringify(data.backupRevision.snapshotJson)}::jsonb,
             ${data.backupRevision.snapshotHash},
             ${data.backupRevision.restoredFromRevisionId ?? null}::integer,
             now()
       where ${restored}
       returning id
    `);
    const backupRevisionId = backup.rows[0]?.id;
    if (backupRevisionId != null) {
      await linkRevisionMedia(tx, backupRevisionId, data.backupRevision.snapshotJson);
    }

    await tx
      .delete(PostTagsTable)
      .where(and(eq(PostTagsTable.postId, data.postId), restored));

    if (tagIds.length > 0) {
      await tx.execute(sql`
        insert into post_tags (post_id, tag_id)
        select ${data.postId}, id from tags
         where id in (${sql.join(
           tagIds.map((tagId) => sql`${tagId}`),
           sql`, `,
         )}) and ${restored}
      `);
    }

    // 事务最后裁到最近 20 个历史版本（ADR 0039），与上游一致。
    await trimPostRevisions(tx, data.postId, restored);

    return updated[0];
  });

  if (!restoredRow) return null;
  const post = await findPostById(db, data.postId);
  return post && { ...post, saveToken };
}

export async function deletePostRevisions(
  db: DB,
  postId: number,
  revisionIds: Array<number>,
) {
  if (revisionIds.length === 0) {
    return [];
  }

  return await db
    .delete(PostRevisionsTable)
    .where(
      and(
        eq(PostRevisionsTable.postId, postId),
        inArray(PostRevisionsTable.id, revisionIds),
      ),
    )
    .returning({
      id: PostRevisionsTable.id,
    });
}
