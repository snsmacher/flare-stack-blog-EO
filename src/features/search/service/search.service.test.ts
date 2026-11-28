import type { PublicPostSnapshot } from "@/lib/db/schema/posts.table";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  readPublishablePostPage: vi.fn(),
  writeSearchDocumentPage: vi.fn(),
  pruneSearchDocuments: vi.fn(),
  upsertSearchDocument: vi.fn(),
}));

vi.mock("@/features/search/data/search.data", () => repo);
vi.mock("@/features/posts/data/public-assignments.data", () => ({
  findPublicAssignments: async () => new Map(),
}));
vi.mock("@/features/search/engine", () => ({
  getSearchIndex: vi.fn(),
  matchSearchIndex: vi.fn(),
}));

const { rebuildIndex } = await import("./search.service");

function snapshot(id: number): PublicPostSnapshot {
  return {
    title: `Post ${id}`,
    summary: null,
    slug: `post-${id}`,
    // No body: the rebuild's memory is what the test is about, and the plain
    // text conversion is covered elsewhere.
    contentJson: null,
    tagIds: [],
    categoryId: null,
    publishedAt: "2026-01-01T00:00:00.000Z",
    cover: null,
  };
}

function page(from: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const id = from + index;
    return { id, publicSnapshotJson: snapshot(id) };
  });
}

/** Answers each read with the next page, then an empty one. */
function servePages(pages: Array<Array<unknown>>) {
  for (const served of pages) {
    repo.readPublishablePostPage.mockResolvedValueOnce(served);
  }
  repo.readPublishablePostPage.mockResolvedValue([]);
}

// The service hands the db straight to the repository, which is mocked here:
// nothing in this file touches a real connection.
const context = { db: {} } as DbContext;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("rebuildIndex", () => {
  /**
   * The rebuild used to read every Post's snapshot in one query and build the
   * whole index in memory before writing anything, which is what took the
   * cloud function out of memory once a site had a few thousand Posts. The
   * page size and the cursor are the fix, so they are what this asserts.
   */
  it("reads and writes one page at a time, pruning once at the end", async () => {
    servePages([page(1, 100), page(101, 50)]);

    const result = await rebuildIndex(context);

    expect(repo.readPublishablePostPage.mock.calls).toEqual([
      [context.db, 0, 100],
      [context.db, 100, 100],
      [context.db, 150, 100],
    ]);
    expect(repo.writeSearchDocumentPage).toHaveBeenCalledTimes(2);
    const firstWrite = repo.writeSearchDocumentPage.mock.calls[0] as [
      unknown,
      Array<{ postId: number }>,
    ];
    const secondWrite = repo.writeSearchDocumentPage.mock.calls[1] as [
      unknown,
      Array<{ postId: number }>,
    ];
    expect(firstWrite[0]).toBe(context.db);
    expect(firstWrite[1]).toHaveLength(100);
    expect(firstWrite[1][0]?.postId).toBe(1);
    expect(secondWrite[1]).toHaveLength(50);
    expect(secondWrite[1][0]?.postId).toBe(101);

    expect(repo.pruneSearchDocuments).toHaveBeenCalledTimes(1);
    // The prune is what moves the index version, so it has to come after every
    // page: an instance that reloads in between would cache a partial index.
    expect(repo.pruneSearchDocuments.mock.invocationCallOrder[0]!).toBeGreaterThan(
      repo.writeSearchDocumentPage.mock.invocationCallOrder[1]!,
    );
    expect(result.indexed).toBe(150);
  });

  it("still prunes when there is nothing to index", async () => {
    servePages([]);

    const result = await rebuildIndex(context);

    expect(repo.writeSearchDocumentPage).not.toHaveBeenCalled();
    expect(repo.pruneSearchDocuments).toHaveBeenCalledTimes(1);
    expect(result.indexed).toBe(0);
  });

  it("leaves out a Post whose snapshot has nothing to index", async () => {
    servePages([
      [
        { id: 1, publicSnapshotJson: snapshot(1) },
        { id: 2, publicSnapshotJson: null },
        { id: 3, publicSnapshotJson: { ...snapshot(3), title: "" } },
      ],
    ]);

    const result = await rebuildIndex(context);

    const [, written] = repo.writeSearchDocumentPage.mock.calls[0] as [
      unknown,
      Array<{ postId: number }>,
    ];
    expect(written.map((document) => document.postId)).toEqual([1]);
    expect(result.indexed).toBe(1);
  });
});
