CREATE TABLE "soba"."engine_write_intent" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" uuid NOT NULL,
	"engine_code" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"engine_form_ref" text,
	"submission_id" uuid,
	"write_count" integer DEFAULT 1 NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sweep_attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "engine_write_intent_kind_check" CHECK ("kind" IN ('schema', 'submission'))
);
--> statement-breakpoint
ALTER TABLE "soba"."engine_write_intent" ADD CONSTRAINT "engine_write_intent_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "soba"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "engine_write_intent_kind_key_uq" ON "soba"."engine_write_intent" ("kind","key");
