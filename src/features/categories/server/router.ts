import { lazy } from "@orpc/server";
import { defineEntry } from "@/features/cache/public-cache";
import { CategoryWithCountSchema } from "@/features/categories/categories.schema";
import * as CategoryService from "@/features/categories/categories.service";
import { z } from "zod";
import { publicProcedure } from "@/lib/orpc/procedure";

// 分类列表极少变化（改名/增删/文章发布才会动），缓存后公开壳每页省一次
// DB 直查。计数含已发布文章数，所以文章发布也要失效。
const listEntry = defineEntry({
  name: "categories.list",
  namespace: "categories:list",
  key: () => ["categories", "list"],
  schema: z.array(CategoryWithCountSchema),
  ttl: "7d",
  invalidatedBy: ["category.changed", "post.published", "post.deleted"],
  load: (context) => CategoryService.getPublicCategories(context),
});

const list = publicProcedure
  .route({
    method: "GET",
    path: "/categories",
    summary: "List public categories",
    description:
      "The categories of published posts, ordered by name. postCount counts published posts only.",
    tags: ["Categories"],
  })
  .output(z.array(CategoryWithCountSchema))
  .handler(({ context }) => listEntry.get(context, {}));

export default {
  list,
  // Loaded on the first request under the prefix; public calls never load it.
  admin: lazy(() => import("./admin-router"), { prefix: "/admin/categories" }),
};
