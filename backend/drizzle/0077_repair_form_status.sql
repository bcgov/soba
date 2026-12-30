-- A form's status follows deleted_at: active until the form is deleted, then deleted.
UPDATE "soba"."form"
SET "status" = 'active', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE "deleted_at" IS NULL AND "status" <> 'active';--> statement-breakpoint
UPDATE "soba"."form"
SET "status" = 'deleted', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE "deleted_at" IS NOT NULL AND "status" <> 'deleted';
