CREATE TABLE "track_id_run" (
	"id" text PRIMARY KEY NOT NULL,
	"episodeId" text NOT NULL,
	"requestedBy" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"tracks" jsonb,
	"error" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"startedAt" timestamp with time zone,
	"finishedAt" timestamp with time zone,
	"appliedAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "track_id_run" ADD CONSTRAINT "track_id_run_episodeId_episode_id_fk" FOREIGN KEY ("episodeId") REFERENCES "public"."episode"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_id_run" ADD CONSTRAINT "track_id_run_requestedBy_user_id_fk" FOREIGN KEY ("requestedBy") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "track_id_run_episodeId_createdAt_idx" ON "track_id_run" USING btree ("episodeId","createdAt");