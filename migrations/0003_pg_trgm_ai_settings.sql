-- pg_trgm：为后台搜索（ILIKE '%..%'）提供 GIN trigram 索引加速。公开搜索
-- 仍是进程内索引 + 子串匹配（ADR 0037），本迁移只为数据库侧查询铺路。
-- pg_trgm 是 Supabase 的内置可用扩展；CREATE EXTENSION 需要相应权限。
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "posts_title_trgm_idx" ON "posts" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "posts_summary_trgm_idx" ON "posts" USING gin ("summary" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "moments_text_trgm_idx" ON "moments" USING gin ("text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "comments_content_trgm_idx" ON "comments" USING gin ("content" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "media_file_name_trgm_idx" ON "media" USING gin ("file_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "user_name_trgm_idx" ON "user" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
-- AI 设置（摘要生成）节的独立修订列：CAS 用，对齐 site_revision /
-- notification_revision 的模式。CHECK 约束随之更新为三列。
ALTER TABLE "system_config" ADD COLUMN "ai_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "system_config" DROP CONSTRAINT "system_config_revisions";--> statement-breakpoint
ALTER TABLE "system_config" ADD CONSTRAINT "system_config_revisions" CHECK ("site_revision" >= 0 AND "notification_revision" >= 0 AND "ai_revision" >= 0);
