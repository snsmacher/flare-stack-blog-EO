-- 公开列表与 sitemap 的排序键在快照 JSON 里（public_snapshot_json->>'publishedAt'），
-- 没有这个表达式索引时，每次列表页与 sitemap 游标都要把匹配到的整批行排序。
-- 索引的 NULLS 顺序与查询的 ORDER BY id DESC 保持一致（id 为主键、不为空）。
CREATE INDEX "posts_public_published_at_idx" ON "posts" USING btree (("public_snapshot_json"->>'publishedAt') DESC,"id" DESC) WHERE "posts"."public_snapshot_json" is not null;
