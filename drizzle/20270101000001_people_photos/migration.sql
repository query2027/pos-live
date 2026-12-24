CREATE TABLE "people_photos" (
	"id" text PRIMARY KEY,
	"owner_id" text NOT NULL,
	"profile_id" text,
	"tenant_id" integer,
	"photo_key" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "people_photos_one_person_check" CHECK (num_nonnulls("profile_id", "tenant_id") = 1)
);
--> statement-breakpoint
CREATE INDEX "people_photos_owner_idx" ON "people_photos" ("owner_id");--> statement-breakpoint
CREATE INDEX "people_photos_profile_idx" ON "people_photos" ("profile_id");--> statement-breakpoint
CREATE INDEX "people_photos_tenant_idx" ON "people_photos" ("tenant_id");--> statement-breakpoint
ALTER TABLE "people_photos" ADD CONSTRAINT "people_photos_owner_id_profiles_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "profiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "people_photos" ADD CONSTRAINT "people_photos_profile_id_profiles_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "people_photos" ADD CONSTRAINT "people_photos_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "people_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "people_photos" FROM anon, authenticated;
  END IF;
END $$;
