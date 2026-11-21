-- Rollback for 20261121040000_capability_profiles.
-- Run manually (psql). Prisma does not run this file. Drops the override and audit history.

BEGIN;

DROP TABLE IF EXISTS "CapabilityAudit";
DROP TABLE IF EXISTS "CapabilityProfileOverride";
ALTER TABLE "Router" DROP COLUMN IF EXISTS "capabilitiesOverriddenAt";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261121040000_capability_profiles';

COMMIT;
