-- The fixed form_admin role is named to match its group, Form administrators.
UPDATE "soba"."role"
SET "name" = 'Form administrator', "updated_at" = now(), "updated_by" = 'SOBA System (seed)'
WHERE "code" = 'form_admin' AND "name" = 'Form admin';--> statement-breakpoint
-- Form, group and role names are unique within a workspace whatever their case, as the name checks
-- (ilike) treat them. Building an index fails if names already differ only in case, so first each
-- duplicate is deleted: of the same name in a workspace, the oldest is kept and the rest go.

-- Forms: soft-deleted, as the app deletes them.
UPDATE "soba"."form" AS f
SET "status" = 'deleted', "deleted_at" = now(), "deleted_by" = 'SOBA System (migration)',
    "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE f."deleted_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "soba"."form" AS older
    WHERE older."workspace_id" = f."workspace_id"
      AND lower(older."name") = lower(f."name")
      AND older."deleted_at" IS NULL
      AND (older."created_at", older."id") < (f."created_at", f."id")
  );--> statement-breakpoint
DROP INDEX "soba"."form_workspace_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "form_workspace_name_uq" ON "soba"."form" USING btree ("workspace_id",lower("name")) WHERE "deleted_at" IS NULL;--> statement-breakpoint

-- Groups: made inactive, as the app deletes them. A workspace's system groups are made with it, so
-- they are its oldest and always kept.
UPDATE "soba"."workspace_group" AS g
SET "status" = 'inactive', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE g."status" = 'active'
  AND EXISTS (
    SELECT 1 FROM "soba"."workspace_group" AS older
    WHERE older."workspace_id" = g."workspace_id"
      AND lower(older."name") = lower(g."name")
      AND older."status" = 'active'
      AND (older."created_at", older."id") < (g."created_at", g."id")
  );--> statement-breakpoint
-- An inactive group's members and roles are inactive too, so it grants nothing.
UPDATE "soba"."workspace_group_membership"
SET "status" = 'inactive', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE "status" = 'active'
  AND "group_id" IN (SELECT "id" FROM "soba"."workspace_group" WHERE "status" = 'inactive');--> statement-breakpoint
UPDATE "soba"."workspace_group_role"
SET "status" = 'inactive', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE "status" = 'active'
  AND "group_id" IN (SELECT "id" FROM "soba"."workspace_group" WHERE "status" = 'inactive');--> statement-breakpoint
DROP INDEX "soba"."workspace_group_workspace_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_group_workspace_name_uq" ON "soba"."workspace_group" USING btree ("workspace_id",lower("name")) WHERE "status" = 'active';--> statement-breakpoint

-- Roles: made inactive, as the app deletes them. Fixed roles have no workspace, so are never matched.
UPDATE "soba"."role" AS r
SET "status" = 'inactive', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE r."status" = 'active'
  AND EXISTS (
    SELECT 1 FROM "soba"."role" AS older
    WHERE older."workspace_id" = r."workspace_id"
      AND lower(older."name") = lower(r."name")
      AND older."status" = 'active'
      AND (older."created_at", older."code") < (r."created_at", r."code")
  );--> statement-breakpoint
-- A group no longer carries an inactive role.
UPDATE "soba"."workspace_group_role"
SET "status" = 'inactive', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE "status" = 'active'
  AND "role_code" IN (SELECT "code" FROM "soba"."role" WHERE "status" = 'inactive');--> statement-breakpoint
DROP INDEX "soba"."role_workspace_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "role_workspace_name_uq" ON "soba"."role" USING btree ("workspace_id",lower("name")) WHERE "status" = 'active';
