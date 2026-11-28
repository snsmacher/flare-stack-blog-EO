import type { JSONContent } from "@tiptap/react";
import { slugify } from "@/features/posts/utils/content";

export interface TableOfContentsItem {
  id: string;
  text: string;
  level: number;
}

export function clampHeadingLevel(level: unknown): 2 | 3 | 4 {
  const value = Number(level);
  if (!Number.isFinite(value) || value < 2) return 2;
  if (value > 4) return 4;
  return value as 2 | 3 | 4;
}

export function uniqueHeadingId(text: string, used: Set<string>) {
  const base = slugify(text) || "heading";
  let id = base;
  let n = 2;
  while (used.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  used.add(id);
  return id;
}

function getNodeText(node: JSONContent): string {
  if (node.text) return node.text;
  if (node.content) {
    return node.content.map(getNodeText).join("");
  }
  return "";
}

function walkHeadings(
  node: JSONContent | undefined | null,
  visit: (heading: JSONContent) => void,
) {
  if (!node) return;
  if (node.type === "heading") {
    visit(node);
  }
  node.content?.forEach((child) => walkHeadings(child, visit));
}

export function generateTableOfContents(
  content: JSONContent | undefined | null,
) {
  const used = new Set<string>();
  const headings: Array<TableOfContentsItem> = [];

  walkHeadings(content, (node) => {
    const text = getNodeText(node);
    if (!text) return;
    headings.push({
      id: uniqueHeadingId(text, used),
      text,
      level: clampHeadingLevel(node.attrs?.level),
    });
  });

  return headings;
}

/**
 * The document with a unique id on every heading, as a new tree.
 *
 * Only the nodes on the way to a heading are copied, and a heading is copied
 * when its attrs change: on a long Post most of the document — every paragraph
 * and its text nodes — is returned as the very same object. Cloning the whole
 * document instead cost a deep copy of every node on every render of the Post
 * page, and the Post body is the largest thing that page renders.
 */
export function withUniqueHeadingIds(doc: JSONContent): JSONContent {
  return withHeadingIds(doc, new Set<string>());
}

function withHeadingIds(node: JSONContent, used: Set<string>): JSONContent {
  let next: JSONContent = node;

  if (node.type === "heading") {
    const text = getNodeText(node);
    next = {
      ...node,
      attrs: {
        ...node.attrs,
        level: clampHeadingLevel(node.attrs?.level),
        id: text ? uniqueHeadingId(text, used) : undefined,
      },
    };
  }

  if (node.content?.length) {
    let content: Array<JSONContent> | null = null;
    for (let index = 0; index < node.content.length; index += 1) {
      const child = node.content[index]!;
      const mapped = withHeadingIds(child, used);
      if (mapped !== child) {
        content ??= node.content.slice();
        content[index] = mapped;
      }
    }
    if (content) next = { ...next, content };
  }

  return next;
}
