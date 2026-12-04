CREATE TABLE "episode_track" (
	"id" text PRIMARY KEY NOT NULL,
	"episodeId" text NOT NULL,
	"position" integer NOT NULL,
	"artist" text,
	"title" text NOT NULL,
	"startSeconds" integer,
	"endSeconds" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "episode_track" ADD CONSTRAINT "episode_track_episodeId_episode_id_fk" FOREIGN KEY ("episodeId") REFERENCES "public"."episode"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "episode_track_episodeId_position_idx" ON "episode_track" USING btree ("episodeId","position");