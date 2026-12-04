-- Per-owner WhatsApp for captive portal guest support (wa.me digits, e.g. 2376XXXXXXXX).
ALTER TABLE "Owner" ADD COLUMN "portalSupportWhatsApp" TEXT;