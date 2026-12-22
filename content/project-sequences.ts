/**
 * Photo sequences for the Projects page: BCS shop photos in job order.
 * Captions state only what the photo shows. No owner, vessel name, price or
 * product claims. Written case studies stay in config/projects.ts and still
 * need owner and customer approval.
 */
import type { PagePhoto } from '@/config/page-photos';
import type { Locale } from '@/i18n/config';

type Text = Record<Locale, string>;

export interface ProjectSequenceStep {
  readonly label: Text;
  readonly photo: PagePhoto;
}

export interface ProjectSequence {
  readonly id: string;
  readonly title: Text;
  readonly steps: readonly ProjectSequenceStep[];
}

const step = (
  label: Text,
  name: string,
  alt: Text,
  width: number,
  height: number,
): ProjectSequenceStep => ({ label, photo: { name, alt, width, height } });

export const projectSequences: readonly ProjectSequence[] = [
  {
    id: 'navy-hull',
    title: {
      en: 'Navy hull with a red stripe',
      es: 'Casco azul marino con franja roja',
    },
    steps: [
      step(
        { en: 'Primed and masked', es: 'Imprimado y enmascarado' },
        'bcs-navy-1-primer',
        {
          en: 'Boat hull in gray primer, masked in the shop tent',
          es: 'Casco con imprimación gris, enmascarado en la carpa del taller',
        },
        1504,
        1128,
      ),
      step(
        { en: 'Navy paint on', es: 'Pintura azul marino aplicada' },
        'bcs-navy-2-painted',
        {
          en: 'The same hull after navy paint, still masked',
          es: 'El mismo casco con pintura azul marino, aún enmascarado',
        },
        1440,
        1080,
      ),
      step(
        { en: 'Gloss check in daylight', es: 'Revisión del brillo a la luz' },
        'bcs-navy-3-gloss',
        {
          en: 'Navy hull outdoors reflecting the yard before unmasking',
          es: 'Casco azul marino al aire libre reflejando el patio antes de desenmascarar',
        },
        1440,
        1080,
      ),
      step(
        { en: 'Finished', es: 'Terminado' },
        'bcs-navy-4-finished',
        {
          en: 'Finished navy hull with a red stripe on stands',
          es: 'Casco azul marino terminado, con franja roja, sobre soportes',
        },
        1600,
        1200,
      ),
    ],
  },
  {
    id: 'gold-hull',
    title: {
      en: 'White hull to metallic gold',
      es: 'De casco blanco a dorado metálico',
    },
    steps: [
      step(
        { en: 'Before', es: 'Antes' },
        'bcs-gold-1-before',
        {
          en: 'Open boat with a white hull before the color change',
          es: 'Lancha abierta con casco blanco antes del cambio de color',
        },
        1504,
        1128,
      ),
      step(
        { en: 'Masked and prepped', es: 'Enmascarado y preparado' },
        'bcs-gold-2-prep',
        {
          en: 'Hull wrapped and taped during surface preparation',
          es: 'Casco cubierto y encintado durante la preparación de la superficie',
        },
        1536,
        1152,
      ),
      step(
        { en: 'New color on', es: 'Color nuevo aplicado' },
        'bcs-gold-3-painted',
        {
          en: 'Fresh gold paint on the hull, still masked above',
          es: 'Pintura dorada recién aplicada en el casco, aún enmascarado arriba',
        },
        1376,
        1032,
      ),
      step(
        { en: 'Finished', es: 'Terminado' },
        'bcs-gold-4-finished',
        {
          en: 'The boat with its finished gold hull in the shop tent',
          es: 'La lancha con el casco dorado terminado en la carpa del taller',
        },
        1376,
        1032,
      ),
    ],
  },
];
