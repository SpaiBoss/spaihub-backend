/**
 * Default SpaiHub platform strip catalog (English, Cameroon context).
 * Stable IDs so seeds are idempotent.
 */
export function getDefaultPlatformPromoCatalog(whatsappNumber = '237673015082') {
  const wa = String(whatsappNumber).replace(/\D/g, '');
  const ctaValue = wa.startsWith('237') ? wa : `237${wa.replace(/^0+/, '')}`;

  return [
    {
      id: 'a1000001-0001-4001-8001-000000000001',
      sortOrder: 0,
      title: 'Hotspot & MikroTik — on-site setup',
      subtitle:
        'For maquis, salons, lodges, and campus Wi‑Fi: MTN/Orange billing, vouchers, and captive portal. Douala, Yaoundé, Buea & nationwide.',
      ctaType: 'WHATSAPP',
      ctaValue,
      ctaMessage: 'Hello SpaiHub — I need hotspot engineering at my location.',
      isActive: true,
    },
    {
      id: 'a1000001-0001-4001-8001-000000000002',
      sortOrder: 1,
      title: 'Media lounge on your NAS',
      subtitle:
        'Jellyfin on your hardware — guests reach it safely over Wi‑Fi via MikroTik, not exposed on the open internet.',
      ctaType: 'WHATSAPP',
      ctaValue,
      ctaMessage: 'Hello SpaiHub — I want a NAS media lounge for my hotspot.',
      isActive: true,
    },
    {
      id: 'a1000001-0001-4001-8001-000000000003',
      sortOrder: 2,
      title: 'Legal free-TV for compounds',
      subtitle:
        'Free-to-air channels for estates, hostels, and shared housing — site survey and install by a technician.',
      ctaType: 'WHATSAPP',
      ctaValue,
      ctaMessage: 'Hello SpaiHub — I need compound FTA TV advice.',
      isActive: true,
    },
  ];
}