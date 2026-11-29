import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { PublicPostSnapshot } from "@/lib/db/schema/posts.table";
import { mapSnapshotToPublicPost } from "./public-snapshot";

function paragraph(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function snapshot(
  overrides: Partial<PublicPostSnapshot> = {},
): PublicPostSnapshot {
  return {
    title: "A Post",
    summary: null,
    slug: "a-post",
    contentJson: paragraph("short"),
    tagIds: [],
    categoryId: null,
    publishedAt: "2026-01-01T00:00:00.000Z",
    cover: null,
    ...overrides,
  };
}

function row(publicSnapshotJson: PublicPostSnapshot | null) {
  return {
    id: 1,
    status: "published" as const,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    pinnedAt: null,
    publicSnapshotJson,
  };
}

describe("mapSnapshotToPublicPost", () => {
  it("takes the read time the snapshot settled at publish", () => {
    // List queries drop contentJson from snapshots that carry this field, so it
    // has to win over anything counted from what is left.
    const item = mapSnapshotToPublicPost(
      row(snapshot({ contentJson: null, readTimeMinutes: 7 })),
    );
    expect(item?.readTimeInMinutes).toBe(7);
  });

  it("counts the body when the snapshot predates the field", () => {
    // A long body: 800 CJK characters is two minutes at 400 a minute.
    const item = mapSnapshotToPublicPost(
      row(snapshot({ contentJson: paragraph("字".repeat(800)) })),
    );
    expect(item?.readTimeInMinutes).toBe(2);
  });

  it("prefers the settled field even when the body is still present", () => {
    const item = mapSnapshotToPublicPost(
      row(
        snapshot({
          contentJson: paragraph("字".repeat(800)),
          readTimeMinutes: 42,
        }),
      ),
    );
    expect(item?.readTimeInMinutes).toBe(42);
  });

  it("returns null while the Post has no snapshot", () => {
    expect(mapSnapshotToPublicPost(row(null))).toBeNull();
  });
});
