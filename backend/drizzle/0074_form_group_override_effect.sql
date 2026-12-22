-- A form's override of a group now adds people to the group or removes them from it on that form,
-- rather than replacing the group's members. Overrides were only ever written by dev data, so the
-- existing ones are retired rather than converted.
UPDATE "soba"."form_group_override"
SET "status" = 'inactive', "updated_at" = now(), "updated_by" = 'SOBA System (migration)'
WHERE "status" = 'active';
--> statement-breakpoint
DELETE FROM "soba"."form_group_override_member";
--> statement-breakpoint
ALTER TABLE "soba"."form_group_override_member" ADD COLUMN "effect" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "soba"."form_group_override_member" ADD CONSTRAINT "form_group_override_member_effect_check" CHECK ("effect" IN ('add', 'remove'));
