import { inArray } from "drizzle-orm";
import * as PublicAssignmentRepo from "@/features/posts/data/public-assignments.data";
import { convertToPlainText } from "@/features/posts/utils/content";
import * as SearchRepo from "@/features/search/data/search.data";
import { getSearchIndex, matchSearchIndex } from "@/features/search/engine";
import {
  CONTENT_SLICE,
  SNIPPET_SLICE,
} from "@/features/search/search.constants";
import type {
  DeleteSearchDocInput,
  SearchQueryInput,
  UpsertSearchDocInput,
} from "@/features/search/search.schema";
import { queryTerms, tokenizeForSearch } from "@/features/search/tokenize";
import { buildSnippet } from "@/features/search/utils/search.utils";
import { PostsTable } from "@/lib/db/schema";
import type { PublicPostSnapshot } from "@/lib/db/schema/posts.table";

function toIndexedDocument(
  data: UpsertSearchDocInput,
): Parameters<typeof SearchRepo.upsertSearchDocument>[1] {
  const plain = convertToPlainText(data.contentJson ?? null);
  const indexed = [data.category?.trim(), plain].filter(Boolean).join("\n");
  const content =
    indexed.length > CONTENT_SLICE ? indexed.slice(0, CONTENT_SLICE) : indexed;
  const summary =
    data.summary && data.summary.trim().length > 0
      ? data.summary
      : content.slice(0, SNIPPET_SLICE);

  return {
    postId: data.id,
    slug: data.slug,
    title: data.title,
    summary,
    content,
    tags: data.tags ?? [],
    tokens: tokenizeForSearch(
      data.title,
      summary,
      content,
      data.category,
      ...(data.tags ?? []),
    ),
  };
}

export async function search(context: DbContext, data: SearchQueryInput) {
  const index = await getSearchIndex(context.db);
  const rows = matchSearchIndex(index, data.q, Math.min(data.limit, 25));
  const terms = [data.q.trim(), ...queryTerms(data.q)];

  return rows.map((row) => ({
    post: {
      id: row.postId,
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      tags: row.tags,
    },
    score: 0,
    matches: {
      title: buildSnippet({
        text: row.title,
        terms,
        fallbackTerm: data.q,
      }),
      summary: buildSnippet({
        text: row.summary,
        terms,
        fallbackTerm: data.q,
      }),
      contentSnippet: buildSnippet({
        text: row.content,
        terms,
        fallbackTerm: data.q,
      }),
    },
  }));
}

export async function upsert(
  context: { env: Env; db: DB },
  data: UpsertSearchDocInput,
) {
  await SearchRepo.upsertSearchDocument(context.db, toIndexedDocument(data));
  return { id: data.id };
}

export async function deleteIndex(
  context: { env: Env; db: DB },
  data: DeleteSearchDocInput,
) {
  await SearchRepo.deleteSearchDocument(context.db, data.id);
  return { id: data.id };
}

// Posts read per query, so the ids bound to one statement stay far below D1's
// limit of 100 bound values.
const REINDEX_CHUNK = 50;

// Posts rebuilt per page. A Post's snapshot carries its whole TipTap document,
// so this is what bounds the rebuild's peak memory: one page of snapshots plus
// the documents built from it, never the whole site's.
const REBUILD_PAGE = 100;

type IndexablePost = {
  id: number;
  publicSnapshotJson: PublicPostSnapshot | null;
};

/**
 * The documents of the given Posts. Title, summary and content come from the
 * Public Content Snapshot, the Category and Tags from the public assignments
 * (ADR 0033). A Post with nothing to index is left out.
 */
async function toDocuments(
  db: DB,
  posts: ReadonlyArray<IndexablePost>,
): Promise<Array<Parameters<typeof SearchRepo.upsertSearchDocument>[1]>> {
  if (posts.length === 0) return [];
  const assignments = await PublicAssignmentRepo.findPublicAssignments(
    db,
    posts.map((post) => post.id),
  );

  const documents = [];
  for (const post of posts) {
    const snapshot = post.publicSnapshotJson;
    if (!snapshot?.title || !snapshot.slug) continue;
    const assignment = assignments.get(post.id);
    const tags = assignment?.tags.map((tag) => tag.name) ?? [];
    const categoryName = assignment?.category?.name ?? null;

    documents.push(
      toIndexedDocument({
        id: post.id,
        slug: snapshot.slug,
        title: snapshot.title,
        summary: snapshot.summary,
        contentJson: snapshot.contentJson,
        tags,
        category: categoryName,
      }),
    );
  }
  return documents;
}

/** The documents of the given Posts, for the incremental paths. */
async function buildDocuments(db: DB, postIds: Array<number>) {
  if (postIds.length === 0) return [];
  const posts = await db
    .select({
      id: PostsTable.id,
      publicSnapshotJson: PostsTable.publicSnapshotJson,
    })
    .from(PostsTable)
    .where(inArray(PostsTable.id, postIds));
  return toDocuments(db, posts);
}

/**
 * Rebuilds the index from every Published Post, one page at a time. The pages
 * are written as they are built and the version moves once at the end, so a
 * rebuild never holds more than one page of snapshots at a time — reading the
 * whole site at once is what used to take the function out of memory long
 * before the index was written.
 */
export async function rebuildIndex(context: DbContext) {
  const { db } = context;
  const start = Date.now();

  let indexed = 0;
  let afterPostId = 0;
  for (;;) {
    const page = await SearchRepo.readPublishablePostPage(
      db,
      afterPostId,
      REBUILD_PAGE,
    );
    if (page.length === 0) break;
    afterPostId = page[page.length - 1]!.id;
    const documents = await toDocuments(db, page);
    await SearchRepo.writeSearchDocumentPage(db, documents);
    indexed += documents.length;
  }
  // Removals and the version bump come last, and together: until this runs,
  // every instance keeps serving the index it already has in memory.
  await SearchRepo.pruneSearchDocuments(db);

  const duration = Date.now() - start;
  console.log(`[search] Indexed ${indexed} posts in ${duration}ms`);

  return { indexed, duration };
}

/**
 * Brings the documents of the given Posts up to date with what the public site
 * shows now. A Category or Tag that is renamed or deleted changes the public
 * label of the Published Posts in its Public Usage without republishing them,
 * so the search index follows here. A Post that is not published, or has
 * nothing to index, leaves the index. The cost is bounded by the number of
 * Posts and the indexed content length per Post, and the writes are batched.
 */
export async function reindexPosts(
  context: { env: Env; db: DB },
  postIds: Array<number>,
) {
  const ids = [...new Set(postIds)];
  const documents = [];
  const removedPostIds = [];
  for (let i = 0; i < ids.length; i += REINDEX_CHUNK) {
    const chunk = ids.slice(i, i + REINDEX_CHUNK);
    const built = await buildDocuments(context.db, chunk);
    const indexed = new Set(built.map((document) => document.postId));
    documents.push(...built);
    removedPostIds.push(...chunk.filter((id) => !indexed.has(id)));
  }
  await SearchRepo.applySearchDocuments(context.db, {
    documents,
    removedPostIds,
  });
  return { reindexed: documents.length };
}

export async function getIndexVersion(context: DbContext) {
  return { version: await SearchRepo.readSearchIndexVersion(context.db) };
}
