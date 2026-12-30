INSERT INTO "soba"."feature" ("code","name","description","version","status","availability","created_by","updated_by") VALUES
	('turnstile','Turnstile','Cloudflare Turnstile challenge before an anonymous submission is opened',NULL,'disabled','fixed','SOBA System (seed)','SOBA System (seed)')
ON CONFLICT DO NOTHING;--> statement-breakpoint
CREATE TABLE "soba"."turnstile_spent_token" (
	"id" varchar(64) PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE INDEX "turnstile_spent_token_expires_at_idx" ON "soba"."turnstile_spent_token" ("expires_at");
