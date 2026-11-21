-- RADIUS CoA reachability + client IP allowlist + minimal WireGuard peer metadata
ALTER TABLE "Router"
  ADD COLUMN IF NOT EXISTS "radiusClientIp" TEXT,
  ADD COLUMN IF NOT EXISTS "wireguardPublicKey" TEXT,
  ADD COLUMN IF NOT EXISTS "wireguardTunnelIp" TEXT;