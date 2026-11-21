-- Rollback for 20261121030000_router_adapter_foundation.
-- Run manually (psql) only when rolling the foundation back. Prisma does not run this file.
--
-- WARNING: this drops the UsageRecord table and every adapter column. Rows in "RouterCommand" that
-- use the SET_LIMITS type must be removed first or the enum swap below fails on purpose.
-- Existing MikroTik data is untouched: none of the dropped columns existed before this migration.

BEGIN;

DROP TABLE IF EXISTS "UsageRecord";

ALTER TABLE "RouterCommand"
  DROP COLUMN IF EXISTS "expiresAt",
  DROP COLUMN IF EXISTS "result";

ALTER TABLE "Transaction"
  DROP COLUMN IF EXISTS "adapterType",
  DROP COLUMN IF EXISTS "enforcementMode",
  DROP COLUMN IF EXISTS "routerSessionId";

DROP INDEX IF EXISTS "Router_agentTokenRef_key";

ALTER TABLE "Router"
  DROP COLUMN IF EXISTS "adapterType",
  DROP COLUMN IF EXISTS "vendorProfile",
  DROP COLUMN IF EXISTS "capabilities",
  DROP COLUMN IF EXISTS "capabilitiesVerifiedAt",
  DROP COLUMN IF EXISTS "radiusSecretRef",
  DROP COLUMN IF EXISTS "agentTokenRef";

DROP TYPE IF EXISTS "UsageSource";
DROP TYPE IF EXISTS "EnforcementMode";

-- Postgres cannot drop one enum label, so swap the type.
ALTER TYPE "RouterCommandType" RENAME TO "RouterCommandType_old";
CREATE TYPE "RouterCommandType" AS ENUM ('GRANT_ACCESS', 'KICK_USER', 'UPDATE_ACCESS_POLICY', 'REBIND_MAC');
ALTER TABLE "RouterCommand"
  ALTER COLUMN "type" TYPE "RouterCommandType" USING ("type"::text::"RouterCommandType");
DROP TYPE "RouterCommandType_old";

-- Let `prisma migrate deploy` re-apply the migration later.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261121030000_router_adapter_foundation';

COMMIT;
