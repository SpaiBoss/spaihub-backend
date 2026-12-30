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
      title: 'Netflix-style movies on your Wi‑Fi',
      subtitle:
        'Films & series on your hotspot — like Netflix, but on your shop Wi‑Fi. We set up a media server (Jellyfin) so many phones can watch without each one paying data.',
      ctaType: 'WHATSAPP',
      ctaValue,
      ctaMessage: 'Hello SpaiHub — I want movies & series on my hotspot Wi‑Fi.',
      isActive: true,
    },
    {
      id: 'a1000001-0001-4001-8001-000000000003',
      sortOrder: 2,
      title: 'Free-to-air sport & news',
      subtitle:
        'AFCON, qualifiers, CRTV Sport & local champs live — plus free news on dish TV. Great for hostels, salons & compounds; students catch the match on your screen.',
      ctaType: 'WHATSAPP',
      ctaValue,
      ctaMessage: 'Hello SpaiHub — I want free-to-air TV with sport at my place.',
      isActive: true,
    },
  ];
}