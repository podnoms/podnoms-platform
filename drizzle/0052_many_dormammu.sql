CREATE TABLE "conversation_member" (
	"conversationId" text NOT NULL,
	"userId" text NOT NULL,
	"lastReadAt" timestamp with time zone,
	"emailedAt" timestamp with time zone,
	"hiddenAt" timestamp with time zone,
	CONSTRAINT "conversation_member_conversationId_userId_pk" PRIMARY KEY("conversationId","userId")
);
--> statement-breakpoint
CREATE TABLE "conversation" (
	"id" text PRIMARY KEY NOT NULL,
	"pairKey" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastMessageAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "direct_message" (
	"id" text PRIMARY KEY NOT NULL,
	"conversationId" text NOT NULL,
	"senderId" text NOT NULL,
	"body" text NOT NULL,
	"gif" jsonb,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_block" (
	"blockerId" text NOT NULL,
	"blockedId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_block_blockerId_blockedId_pk" PRIMARY KEY("blockerId","blockedId")
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "messagesFrom" text DEFAULT 'everyone' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "appearOffline" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "inboxMessages" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "pushMessages" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "appPushMessages" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "emailMessages" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_member" ADD CONSTRAINT "conversation_member_conversationId_conversation_id_fk" FOREIGN KEY ("conversationId") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_member" ADD CONSTRAINT "conversation_member_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "direct_message" ADD CONSTRAINT "direct_message_conversationId_conversation_id_fk" FOREIGN KEY ("conversationId") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "direct_message" ADD CONSTRAINT "direct_message_senderId_user_id_fk" FOREIGN KEY ("senderId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_block" ADD CONSTRAINT "user_block_blockerId_user_id_fk" FOREIGN KEY ("blockerId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_block" ADD CONSTRAINT "user_block_blockedId_user_id_fk" FOREIGN KEY ("blockedId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_member_userId_idx" ON "conversation_member" USING btree ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_pairKey_idx" ON "conversation" USING btree ("pairKey");--> statement-breakpoint
CREATE INDEX "direct_message_conversationId_createdAt_idx" ON "direct_message" USING btree ("conversationId","createdAt");--> statement-breakpoint
CREATE INDEX "user_block_blockedId_idx" ON "user_block" USING btree ("blockedId");