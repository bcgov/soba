-- The fixed form_admin role is named to match its group, Form administrators.
UPDATE "soba"."role"
SET "name" = 'Form administrator', "updated_at" = now(), "updated_by" = 'SOBA System (seed)'
WHERE "code" = 'form_admin' AND "name" = 'Form admin';--> statement-breakpoint
-- Form, group and role names are unique within a workspace whatever their case, as the name checks
-- (ilike) treat them. Building an index fails if names already differ only in case.
DROP INDEX "soba"."form_workspace_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "form_workspace_name_uq" ON "soba"."form" USING btree ("workspace_id",lower("name")) WHERE "deleted_at" IS NULL;--> statement-breakpoint
DROP INDEX "soba"."workspace_group_workspace_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_group_workspace_name_uq" ON "soba"."workspace_group" USING btree ("workspace_id",lower("name")) WHERE "status" = 'active';--> statement-breakpoint
DROP INDEX "soba"."role_workspace_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "role_workspace_name_uq" ON "soba"."role" USING btree ("workspace_id",lower("name")) WHERE "status" = 'active';
