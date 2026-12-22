/**
 * Phase 3 marketing / division placeholder media.
 * Clearly temporary — never present as BCS project photography.
 */
export const marketingPlaceholders = {
  marineHero: {
    src: '/images/marine/hero-formula-330cbr-stern.webp',
    temporary: false as const,
    note: 'Authentic BCS Formula marine project photography — see config/marine-photography.ts.',
  },
  aviationHero: {
    src: '/images/home/art-aviation-hangar.webp',
    temporary: true as const,
    note: 'Labeled illustration, not BCS work — replace with real aircraft photos when available.',
  },
  serviceHero: {
    src: '/brand/marine-silhouette.svg',
    temporary: true as const,
    note: 'Service page atmosphere — replace with approved photography.',
  },
  projectSlot: {
    temporary: true as const,
    note: 'Project image slot — awaiting owner-approved assets.',
  },
} as const;
