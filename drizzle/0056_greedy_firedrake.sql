ALTER TABLE "episode_track" ADD COLUMN "tuneId" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "episode_track" ADD COLUMN "tuneIdTrack" integer;--> statement-breakpoint
ALTER TABLE "episode_track" ADD COLUMN "tuneIdSentAs" text;--> statement-breakpoint
ALTER TABLE "episode_track" ADD COLUMN "tuneIdError" text;