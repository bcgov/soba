-- team_read and design_read gate nothing: a form's Permissions tab needs team_update, and forms,
-- designs and schemas are read with form_read. Both leave every role, fixed and workspace roles
-- alike, and then the catalog. A workspace role left with no permissions stays and grants nothing.
DELETE FROM "soba"."role_permission" WHERE "permission_code" IN ('team_read', 'design_read');--> statement-breakpoint
DELETE FROM "soba"."permission" WHERE "code" IN ('team_read', 'design_read');
