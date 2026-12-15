-- 动态的图片与视频合并为一个有序的附件列表（对应上游 D1 迁移 0034，ADR 0040）。
-- 视频单独成表，与 moment_images 并列；position 是附件在整个列表中的位置，
-- 因此两张表共用同一组 position 序列。已有动态的视频迁移到其图片之后
-- （已发布的数据库里一条动态不会同时有图片和视频）。moments.video 列保留：
-- 已没有代码读取它，但每次写入仍会把它设为列表的第一个视频，以便回退到
-- 上一版本后仍能显示该视频。下一个大版本删除该列。
CREATE TABLE "moment_videos" (
	"moment_id" integer NOT NULL,
	"position" integer NOT NULL,
	"video" jsonb NOT NULL,
	CONSTRAINT "moment_videos_moment_id_position_pk" PRIMARY KEY("moment_id","position"),
	CONSTRAINT "moment_videos_moment_id_moments_id_fk" FOREIGN KEY ("moment_id") REFERENCES "public"."moments"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
INSERT INTO "moment_videos" ("moment_id", "position", "video")
SELECT
	"moments"."id",
	(SELECT coalesce(max("moment_images"."position") + 1, 0) FROM "moment_images" WHERE "moment_images"."moment_id" = "moments"."id"),
	"moments"."video"
FROM "moments"
WHERE "moments"."video" IS NOT NULL;
