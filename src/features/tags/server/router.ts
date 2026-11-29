import { lazy } from "@orpc/server";
import { defineEntry } from "@/features/cache/public-cache";
import * as TagService from "@/features/tags/tags.service";
import { TagWithCountSchema } from "@/features/tags/tags.schema";
import { z } from "zod";
import { publicProcedure } from "@/lib/orpc/procedure";

// 标签列表同分类：缓存后公开壳每页省一次 DB 直查，文章发布一并失效。
const listEntry = defineEntry({
  name: "tags.list",
  namespace: "tags:list",
  key: () => ["tags", "list"],
  schema: z.array(TagWithCountSchema),
  ttl: "7d",
  invalidatedBy: ["tag.changed", "post.published", "post.deleted"],
  load: (context) => TagService.getPublicTags(context),
});

const list = publicProcedure
  .route({
    method: "GET",
    path: "/tags",
    summary: "List public tags",
    description:
      "The tags of published posts, most used first. postCount counts published posts only.",
    tags: ["Tags"],
  })
  .output(z.array(TagWithCountSchema))
  .handler(({ context }) => listEntry.get(context, {}));

export default {
  list,
  // Loaded on the first request under the prefix; public calls never load it.
  // Tagging a Post lives under /admin/posts, hence the broader prefix.
  admin: lazy(() => import("./admin-router"), { prefix: "/admin" }),
};
