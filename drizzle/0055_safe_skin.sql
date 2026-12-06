CREATE TABLE "fingerprint_library" (
	"userId" text PRIMARY KEY NOT NULL,
	"serviceLibraryId" integer NOT NULL,
	"tracks" integer DEFAULT 0 NOT NULL,
	"day" date DEFAULT now() NOT NULL,
	"tracksToday" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fingerprint_library_serviceLibraryId_unique" UNIQUE("serviceLibraryId")
);
--> statement-breakpoint
ALTER TABLE "fingerprint_library" ADD CONSTRAINT "fingerprint_library_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;