DROP INDEX "addresses_user_id_idx";--> statement-breakpoint
DROP INDEX "addresses_one_default_per_user_uidx";--> statement-breakpoint
CREATE UNIQUE INDEX "addresses_user_id_uidx" ON "addresses" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "addresses" DROP COLUMN "is_default";