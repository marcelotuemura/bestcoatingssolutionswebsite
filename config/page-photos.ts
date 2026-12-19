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
  serviceArea: p(
    'bcs-card-formula-masked-shop',
    'Formula hull partly masked in the shop',
    'Casco de una Formula parcialmente enmascarado en el taller',
  ),
} as const satisfies Record<string, PagePhoto>;

export function pagePhotoUrl(photo: PagePhoto, ext: 'avif' | 'webp' = 'webp') {
  return `/images/home/${photo.name}.${ext}`;
}
