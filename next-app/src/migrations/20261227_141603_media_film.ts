import { MigrateUpArgs, MigrateDownArgs, sql } from "@payloadcms/db-postgres";

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_media_film_format" AS ENUM('staende', 'liggande');
  ALTER TABLE "media" ADD COLUMN "film" varchar;
  ALTER TABLE "media" ADD COLUMN "film_format" "enum_media_film_format";
  ALTER TABLE "media" ADD COLUMN "film_still_id" integer;
  ALTER TABLE "media" ADD CONSTRAINT "media_film_still_id_media_id_fk" FOREIGN KEY ("film_still_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "media_film_idx" ON "media" USING btree ("film");
  CREATE INDEX "media_film_still_idx" ON "media" USING btree ("film_still_id");`);
}

export async function down({
  db,
  payload,
  req,
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "media" DROP CONSTRAINT "media_film_still_id_media_id_fk";
  
  DROP INDEX "media_film_idx";
  DROP INDEX "media_film_still_idx";
  ALTER TABLE "media" DROP COLUMN "film";
  ALTER TABLE "media" DROP COLUMN "film_format";
  ALTER TABLE "media" DROP COLUMN "film_still_id";
  DROP TYPE "public"."enum_media_film_format";`);
}
