-- Rollback for 20261121050000_radius_coa_wg.

BEGIN;

ALTER TABLE "Router"
  DROP COLUMN IF EXISTS "wireguardTunnelIp",
  DROP COLUMN IF EXISTS "wireguardPublicKey",
  DROP COLUMN IF EXISTS "radiusClientIp";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261121050000_radius_coa_wg';

COMMIT;