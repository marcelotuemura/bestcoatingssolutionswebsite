/**
 * Treated BCS photos for the inner pages (services, about, projects,
 * workmanship, service area). Same set and rules as the homepage:
 * files live in /public/images/home as AVIF + WebP, EXIF removed, boats and
 * work not altered. Only BCS's own work is used here; HCB Yachts photos stay
 * on the homepage, where they carry their credit.
 */
import type { MarineServiceSlug } from '@/config/marine-services';
import type { Locale } from '@/i18n/config';

export type PagePhoto = {
  /** File stem in /public/images/home (both .avif and .webp exist). */
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly alt: Record<Locale, string>;
};

const p = (
  name: string,
  en: string,
  es: string,
  width = 1600,
  height = 1200,
): PagePhoto => ({ name, width, height, alt: { en, es } });

export const servicePhotos: Record<MarineServiceSlug, PagePhoto> = {
  'gelcoat-repair': p(
    'bcs-thumb-formula-gloss-detail',
    'Blue gelcoat on a Formula bow after repair, reflecting the sky',
    'Gelcoat azul en la proa de una Formula después de la reparación',
    1080,
    1080,
  ),
  'fiberglass-repair': p(
    'bcs-thumb-hardtop-lamination',
    'New fiberglass laid into a hardtop repair',
    'Fibra de vidrio nueva laminada en la reparación de un hardtop',
    1200,
    1200,
  ),
  'paint-refinishing': p(
    'bcs-card-formula-sky-stern',
    'Formula stern with fresh blue graphics, outdoors',
    'Popa de una Formula con gráficos azules recién pintados',
  ),
  'hull-restoration': p(
    'bcs-card-formula-sky-hull',
    'Blue Formula hull back to an even shine in the yard',
    'Casco azul de una Formula con brillo parejo en el patio',
    1275,
    956,
  ),
  'yacht-cosmetic-repair': p(
    'bcs-card-hardtop-gloss',
    'Hardtop finished to a mirror gloss',
    'Hardtop terminado con brillo espejo',
  ),
  'structural-composite-repair': p(
    'bcs-card-hardtop-core',
    'Wet core removed from a hardtop panel before rebuilding',
    'Núcleo húmedo retirado de un panel de hardtop antes de reconstruirlo',
  ),
  'color-matching': p(
    'bcs-thumb-formula-masking-lines',
    'Tape lines on a Formula hull before stripe paint',
    'Líneas de cinta en el casco de una Formula antes de pintar las franjas',
    1200,
    1200,
  ),
  'insurance-repair': p(
    'bcs-story-1-damage',
    'Bowrider bow with impact damage before the repair',
    'Proa de una bowrider con daño por impacto antes de la reparación',
    1120,
    840,
  ),
};

export const pagePhotos = {
  services: p(
    'bcs-card-formula-stern',
    'Formula stern with blue graphics on stands in the yard',
    'Popa de una Formula con gráficos azules sobre soportes en el patio',
    1275,
    956,
  ),
  about: p(
    'bcs-card-formula-bow-stands',
    'Formula hull on stands in the BCS shop tent',
    'Casco de una Formula sobre soportes en la carpa del taller de BCS',
  ),
  projects: p(
    'bcs-card-formula-masked-quarter',
    'Formula hull masked for paint in the shop tent',
    'Casco de una Formula enmascarado para pintar en la carpa del taller',
  ),
  workmanship: p(
    'bcs-card-hardtop-fairing',
    'Hardtop repair faired and ready for finishing',
    'Reparación de hardtop alisada y lista para el acabado',
  ),
  contact: p(
    'bcs-gold-finished-bow',
    'Boat with a finished gold hull in the BCS shop tent',
    'Lancha con el casco dorado terminado en la carpa del taller de BCS',
    1376,
    1032,
  ),
  scheduleVisit: p(
    'bcs-card-formula-bow',
    'Blue Formula hull masked for paint on stands in the shop tent',
    'Casco azul de una Formula enmascarado para pintar sobre soportes en la carpa del taller',
    1920,
    1080,
  ),
  estimate: p(
    'bcs-navy-4-finished',
    'Finished navy hull with a red stripe on stands',
    'Casco azul marino terminado, con franja roja, sobre soportes',
  ),
  faq: p(
    'bcs-gold-masked-stern',
    'Boat masked for paint, seen from the stern',
    'Lancha enmascarada para pintar, vista desde la popa',
    1536,
    1152,
  ),
  resources: p(
    'bcs-navy-reflection',
    'Shop lights reflected in fresh navy paint on a hull',
    'Luces del taller reflejadas en la pintura azul marino recién aplicada de un casco',
    1440,
    1080,
  ),
  serviceArea: p(
    'bcs-card-formula-masked-shop',
    'Formula hull partly masked in the shop',
    'Casco de una Formula parcialmente enmascarado en el taller',
  ),
} as const satisfies Record<string, PagePhoto>;

const beforeColorChange = p(
  'bcs-gold-1-before',
  'Open boat with a white hull in the shop tent before repainting',
  'Lancha abierta con casco blanco en la carpa del taller antes de repintar',
  1504,
  1128,
);
const primedHull = p(
  'bcs-navy-1-primer',
  'Boat hull in gray primer, masked in the shop tent',
  'Casco con imprimación gris, enmascarado en la carpa del taller',
  1504,
  1128,
);

/** Lead photo for each guide in content/resources.ts. */
const resourcePhotos: Record<string, PagePhoto | undefined> = {
  'information-needed-marine-repair-estimate': beforeColorChange,
  'how-to-photograph-vessel-damage': servicePhotos['insurance-repair'],
  'cosmetic-versus-structural-fiberglass-damage':
    servicePhotos['structural-composite-repair'],
  'common-signs-of-gelcoat-damage': servicePhotos['gelcoat-repair'],
  'why-color-matching-may-require-inspection': servicePhotos['color-matching'],
  'preparing-for-vessel-inspection': pagePhotos.about,
  'questions-before-approving-marine-repair': primedHull,
  'understanding-written-marine-repair-scope': pagePhotos.workmanship,
};

export function resourcePhoto(slug: string): PagePhoto {
  return resourcePhotos[slug] ?? pagePhotos.resources;
}

/**
 * Aviation artwork: computer-drawn illustration of a generic jet, made for this
 * site. It is not a photo and not BCS work, so it always carries a visible
 * "Illustration" label. Replace with real aircraft photos when BCS has them.
 */
export const aviationArt = p(
  'art-aviation-hangar',
  'Illustration of a white and navy business jet in a hangar',
  'Ilustración de un jet ejecutivo blanco y azul marino en un hangar',
  1920,
  1200,
);

export function pagePhotoUrl(photo: PagePhoto, ext: 'avif' | 'webp' = 'webp') {
  return `/images/home/${photo.name}.${ext}`;
}
