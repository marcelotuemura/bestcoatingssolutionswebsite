/**
 * Homepage (Phase 2 redesign, owner-approved mockup 2026-12-19).
 * Layout follows the High Tech Yachts structure; brand stays BCS.
 * Copy is drawn from the site's own service, About and FAQ content —
 * no invented reviews, prices, addresses or claims.
 *
 * Photos marked owner 'hcb' are HCB Yachts photos: supporting slots only,
 * always credited, never shown as BCS work. See docs/photo-credits/HCB_YACHTS.md.
 */

/** 'art' = illustration made for this site: always labeled, never BCS work. */
export type PhotoOwner = 'bcs' | 'hcb' | 'art';

export interface HomePhoto {
  /** File stem in /public/images/home (both .avif and .webp exist). */
  readonly name: string;
  readonly alt: string;
  readonly owner: PhotoOwner;
}

export interface HomeServiceCard {
  readonly slug: string;
  readonly title: string;
  readonly body: string;
  readonly photo: HomePhoto;
}

export interface HomeStoryStep {
  readonly number: string;
  readonly title: string;
  readonly body: string;
  readonly photo: HomePhoto;
}

export interface HomeBoatType {
  readonly label: string;
  readonly photo: HomePhoto;
}

export interface HomeRedesignContent {
  readonly hero: {
    readonly eyebrow: string;
    readonly title: string;
    readonly lead: string;
    readonly primaryCta: string;
    readonly callCta: string;
    readonly photo: HomePhoto;
  };
  readonly intro: {
    readonly eyebrow: string;
    readonly title: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    readonly photo: HomePhoto;
  };
  readonly estimateBand: {
    readonly title: string;
    readonly body: string;
    readonly cta: string;
    readonly photo: HomePhoto;
  };
  readonly services: {
    readonly title: string;
    readonly readMore: string;
    readonly background: HomePhoto;
    readonly backgroundCredit: string;
    readonly cards: readonly HomeServiceCard[];
  };
  readonly story: {
    readonly eyebrow: string;
    readonly title: string;
    readonly lead: string;
    readonly steps: readonly HomeStoryStep[];
  };
  readonly finished: {
    readonly title: string;
    readonly body: string;
    readonly photo: HomePhoto;
  };
  readonly boats: {
    readonly title: string;
    readonly lead: string;
    readonly items: readonly HomeBoatType[];
  };
  readonly aviation: {
    readonly eyebrow: string;
    readonly title: string;
    readonly body: string;
    readonly limits: string;
    readonly cta: string;
    readonly photo: HomePhoto;
    readonly photoLabel: string;
  };
  readonly area: {
    readonly title: string;
    readonly lead: string;
    readonly towns: readonly string[];
    /** Town highlighted as the free-estimate area. */
    readonly home: string;
  };
  readonly hcbCredit: string;
}

const photo = (name: string, alt: string, owner: PhotoOwner = 'bcs') => ({
  name,
  alt,
  owner,
});

const towns = [
  'Jupiter',
  'Palm Beach',
  'Boca Raton',
  'Pompano Beach',
  'Fort Lauderdale',
  'Hollywood',
  'Aventura',
  'Miami',
] as const;

export const homeRedesignEn: HomeRedesignContent = {
  hero: {
    eyebrow: 'Marine refinishing · Fort Lauderdale',
    title: 'Gelcoat, fiberglass and paint work for boats in South Florida',
    lead: 'We repair and refinish hulls at your marina, yard or home, and in the shop when the job needs it.',
    primaryCta: 'Request an estimate',
    callCta: 'Call',
    photo: photo(
      'bcs-hero-formula-stern',
      'Formula stern after refinishing in the BCS shop',
    ),
  },
  intro: {
    eyebrow: 'What we do',
    title: 'Repairs that match the finish around them',
    paragraphs: [
      'Gelcoat takes sun, dock contact and age hard. We look at the damage first, prepare the surface, fix what sits underneath when needed, and match the surrounding finish before the final polish.',
      'Marcelo started refinishing in Japan, then worked in automotive and aviation finishing before bringing that discipline to boats in South Florida. We speak English, Spanish, Portuguese and Japanese.',
    ],
    cta: 'See our work',
    photo: photo(
      'bcs-hero-formula-low-hull',
      'Formula hull after paint, seen low from the side',
    ),
  },
  estimateBand: {
    title: 'Free estimates in the Fort Lauderdale area',
    body: "Send a few photos of the damage and where the boat is kept. We'll tell you what we see, what the repair involves and when we can start. We don't publish prices online because every hull is different.",
    cta: 'Send photos for an estimate',
    photo: photo(
      'bcs-card-formula-bow',
      'Formula bow masked for paint in the shop tent',
    ),
  },
  services: {
    title: 'Marine services',
    readMore: 'Read more',
    background: photo('hcb-mood-aerial-teal', '', 'hcb'),
    backgroundCredit: 'Background photo courtesy of HCB Yachts',
    cards: [
      {
        slug: 'gelcoat-repair',
        title: 'Gelcoat repair',
        body: 'Oxidation, stress cracks, chips and old repairs that no longer match.',
        photo: photo(
          'bcs-thumb-formula-gloss-detail',
          'Blue hull gloss after gelcoat work',
        ),
      },
      {
        slug: 'fiberglass-repair',
        title: 'Fiberglass repair',
        body: 'Soft spots, cracks and impact damage rebuilt in layers, then faired and finished.',
        photo: photo(
          'bcs-thumb-hardtop-lamination',
          'Fiberglass lamination on a hardtop',
        ),
      },
      {
        slug: 'paint-refinishing',
        title: 'Paint and refinishing',
        body: 'Planned, prepared and sprayed hull paint, stripes and accents.',
        photo: photo(
          'bcs-card-formula-sky-stern',
          'Formula stern with fresh blue graphics, outdoors',
        ),
      },
      {
        slug: 'hull-restoration',
        title: 'Hull restoration',
        body: 'Faded, chalky or uneven hulls corrected and brought back to an even shine.',
        photo: photo(
          'bcs-card-formula-sky-hull',
          'Blue Formula hull back to an even shine',
        ),
      },
      {
        slug: 'yacht-cosmetic-repair',
        title: 'Yacht cosmetic repair',
        body: 'Scuffs, dings and wear on larger boats, worked around a busy schedule.',
        photo: photo(
          'bcs-card-hardtop-gloss',
          'Hardtop finished to a mirror gloss',
        ),
      },
      {
        slug: 'color-matching',
        title: 'Color matching',
        body: 'Sampled, mixed and test-sprayed until the repair disappears into the hull.',
        photo: photo(
          'bcs-thumb-formula-masking-lines',
          'Tape lines on a Formula hull before stripe paint',
        ),
      },
    ],
  },
  story: {
    eyebrow: 'One repair, start to finish',
    title: 'A bowrider, from damage to delivery',
    lead: 'This is how most of our repairs go. One boat, four stages, photographed as the job went.',
    steps: [
      {
        number: '01',
        title: 'Damage',
        body: 'We look at how deep it goes before quoting.',
        photo: photo(
          'bcs-story-1-damage',
          'Bowrider hull damage before repair',
        ),
      },
      {
        number: '02',
        title: 'Fiberglass and fairing',
        body: 'Rebuilt in layers, then faired flat to the hull lines.',
        photo: photo(
          'bcs-story-2-fairing',
          'Fiberglass and fairing compound on the bowrider',
        ),
      },
      {
        number: '03',
        title: 'Masking',
        body: "Everything that isn't getting paint gets covered.",
        photo: photo('bcs-story-3-masking', 'Bowrider masked for paint'),
      },
      {
        number: '04',
        title: 'Finished',
        body: 'Color matched and polished. Checked before handover.',
        photo: photo('bcs-story-4-finished', 'Bowrider after the repair'),
      },
    ],
  },
  finished: {
    title: 'Axopar, ceramic coating',
    body: 'Compounded, polished and ceramic coated in the yard.',
    photo: photo('bcs-hero-axopar-gloss', 'Axopar hull after ceramic coating'),
  },
  boats: {
    title: 'Boats we work on',
    lead: 'Center consoles, express cruisers, bowriders and sport yachts. Outboard or inboard, on a trailer, a lift or in the water.',
    items: [
      {
        label: 'Center consoles',
        photo: photo(
          'hcb-wide-navy-outboards',
          'Center console with outboard engines',
          'hcb',
        ),
      },
      {
        label: 'Colored hulls',
        photo: photo(
          'hcb-wide-blue-running',
          'Boat with a blue hull running',
          'hcb',
        ),
      },
      {
        label: 'Dark gelcoat and paint',
        photo: photo(
          'hcb-wide-navy-dusk',
          'Boat with a dark hull at dusk',
          'hcb',
        ),
      },
    ],
  },
  aviation: {
    eyebrow: 'Aviation',
    title: 'Cosmetic refinishing for aircraft',
    body: 'Aviation finishing set the standard for how we mask, control materials and check our work. We take on carefully scoped cosmetic finish work on aircraft.',
    limits:
      "We are not an authorized aviation maintenance facility and don't book regulated maintenance.",
    cta: 'About aviation work',
    photo: photo(
      'art-aviation-finish',
      'Illustration of a white and navy business jet, close up',
      'art',
    ),
    photoLabel: 'Illustration',
  },
  area: {
    title: 'Where we work',
    lead: 'South Florida, from Jupiter southward. Free estimates in the Fort Lauderdale area; farther out by arrangement.',
    towns,
    home: 'Fort Lauderdale',
  },
  hcbCredit: 'Photo courtesy of HCB Yachts',
};

export const homeRedesignEs: HomeRedesignContent = {
  hero: {
    eyebrow: 'Acabados marinos · Fort Lauderdale',
    title:
      'Gelcoat, fibra de vidrio y pintura para embarcaciones en el sur de Florida',
    lead: 'Reparamos y renovamos cascos en su marina, astillero o casa, y en el taller cuando el trabajo lo requiere.',
    primaryCta: 'Solicitar un presupuesto',
    callCta: 'Llamar',
    photo: photo(
      'bcs-hero-formula-stern',
      'Popa de una Formula después del acabado en el taller de BCS',
    ),
  },
  intro: {
    eyebrow: 'Lo que hacemos',
    title: 'Reparaciones que igualan el acabado que las rodea',
    paragraphs: [
      'El gelcoat sufre con el sol, los golpes en el muelle y el paso del tiempo. Primero revisamos el daño, preparamos la superficie, reparamos lo que hay debajo cuando hace falta e igualamos el acabado alrededor antes del pulido final.',
      'Marcelo empezó en el acabado profesional en Japón y trabajó en acabados automotrices y de aviación antes de traer esa disciplina a las embarcaciones del sur de Florida. Hablamos inglés, español, portugués y japonés.',
    ],
    cta: 'Ver nuestro trabajo',
    photo: photo(
      'bcs-hero-formula-low-hull',
      'Casco de una Formula después de la pintura, visto de lado y desde abajo',
    ),
  },
  estimateBand: {
    title: 'Presupuestos gratis en la zona de Fort Lauderdale',
    body: 'Envíenos algunas fotos del daño y dónde está la embarcación. Le diremos lo que vemos, qué implica la reparación y cuándo podemos empezar. No publicamos precios en línea porque cada casco es distinto.',
    cta: 'Enviar fotos para un presupuesto',
    photo: photo(
      'bcs-card-formula-bow',
      'Proa de una Formula enmascarada para pintar en la carpa del taller',
    ),
  },
  services: {
    title: 'Servicios marinos',
    readMore: 'Más información',
    background: photo('hcb-mood-aerial-teal', '', 'hcb'),
    backgroundCredit: 'Foto de fondo cortesía de HCB Yachts',
    cards: [
      {
        slug: 'gelcoat-repair',
        title: 'Reparación de gelcoat',
        body: 'Oxidación, grietas, golpes y reparaciones antiguas que ya no combinan.',
        photo: photo(
          'bcs-thumb-formula-gloss-detail',
          'Brillo de un casco azul después del trabajo de gelcoat',
        ),
      },
      {
        slug: 'fiberglass-repair',
        title: 'Reparación de fibra de vidrio',
        body: 'Zonas blandas, grietas y daños por impacto reconstruidos por capas, luego nivelados y terminados.',
        photo: photo(
          'bcs-thumb-hardtop-lamination',
          'Laminado de fibra de vidrio en un hardtop',
        ),
      },
      {
        slug: 'paint-refinishing',
        title: 'Pintura y acabados',
        body: 'Pintura de casco, franjas y detalles: planificada, preparada y aplicada.',
        photo: photo(
          'bcs-card-formula-sky-stern',
          'Popa de una Formula con gráficos azules recién pintados',
        ),
      },
      {
        slug: 'hull-restoration',
        title: 'Restauración de casco',
        body: 'Cascos opacos, calcáreos o disparejos corregidos hasta recuperar un brillo uniforme.',
        photo: photo(
          'bcs-card-formula-sky-hull',
          'Casco azul de una Formula con brillo parejo',
        ),
      },
      {
        slug: 'yacht-cosmetic-repair',
        title: 'Reparación estética de yates',
        body: 'Rayones, golpes y desgaste en embarcaciones grandes, adaptándonos a su agenda.',
        photo: photo(
          'bcs-card-hardtop-gloss',
          'Hardtop terminado con brillo espejo',
        ),
      },
      {
        slug: 'color-matching',
        title: 'Igualación de color',
        body: 'Muestreado, mezclado y probado hasta que la reparación desaparece en el casco.',
        photo: photo(
          'bcs-thumb-formula-masking-lines',
          'Líneas de cinta en un casco Formula antes de pintar las franjas',
        ),
      },
    ],
  },
  story: {
    eyebrow: 'Una reparación, de principio a fin',
    title: 'Una bowrider, del daño a la entrega',
    lead: 'Así son la mayoría de nuestras reparaciones. Una embarcación, cuatro etapas, fotografiadas durante el trabajo.',
    steps: [
      {
        number: '01',
        title: 'Daño',
        body: 'Revisamos qué tan profundo llega antes de cotizar.',
        photo: photo(
          'bcs-story-1-damage',
          'Daño en el casco de la bowrider antes de la reparación',
        ),
      },
      {
        number: '02',
        title: 'Fibra de vidrio y nivelado',
        body: 'Reconstruido por capas y luego nivelado con las líneas del casco.',
        photo: photo(
          'bcs-story-2-fairing',
          'Fibra de vidrio y masilla en la bowrider',
        ),
      },
      {
        number: '03',
        title: 'Enmascarado',
        body: 'Todo lo que no lleva pintura se cubre.',
        photo: photo('bcs-story-3-masking', 'Bowrider enmascarada para pintar'),
      },
      {
        number: '04',
        title: 'Terminado',
        body: 'Color igualado y pulido. Revisado antes de la entrega.',
        photo: photo(
          'bcs-story-4-finished',
          'Bowrider después de la reparación',
        ),
      },
    ],
  },
  finished: {
    title: 'Axopar, recubrimiento cerámico',
    body: 'Pulida, abrillantada y con recubrimiento cerámico en el astillero.',
    photo: photo(
      'bcs-hero-axopar-gloss',
      'Casco de una Axopar después del recubrimiento cerámico',
    ),
  },
  boats: {
    title: 'Embarcaciones con las que trabajamos',
    lead: 'Center consoles, express cruisers, bowriders y yates deportivos. Fueraborda o intraborda, en remolque, en elevador o en el agua.',
    items: [
      {
        label: 'Center consoles',
        photo: photo(
          'hcb-wide-navy-outboards',
          'Center console con motores fueraborda',
          'hcb',
        ),
      },
      {
        label: 'Cascos de color',
        photo: photo(
          'hcb-wide-blue-running',
          'Embarcación con casco azul navegando',
          'hcb',
        ),
      },
      {
        label: 'Gelcoat y pintura oscuros',
        photo: photo(
          'hcb-wide-navy-dusk',
          'Embarcación con casco oscuro al atardecer',
          'hcb',
        ),
      },
    ],
  },
  aviation: {
    eyebrow: 'Aviación',
    title: 'Acabados estéticos para aeronaves',
    body: 'Los acabados de aviación marcaron cómo enmascaramos, controlamos los materiales y revisamos nuestro trabajo. Aceptamos trabajos de acabado estético en aeronaves con un alcance bien definido.',
    limits:
      'No somos un taller de mantenimiento aeronáutico autorizado y no agendamos mantenimiento regulado.',
    cta: 'Sobre el trabajo de aviación',
    photo: photo(
      'art-aviation-finish',
      'Ilustración de un jet ejecutivo blanco y azul marino, de cerca',
      'art',
    ),
    photoLabel: 'Ilustración',
  },
  area: {
    title: 'Dónde trabajamos',
    lead: 'Sur de Florida, desde Jupiter hacia el sur. Presupuestos gratis en la zona de Fort Lauderdale; más lejos, según acuerdo.',
    towns,
    home: 'Fort Lauderdale',
  },
  hcbCredit: 'Foto cortesía de HCB Yachts',
};

export function getHomeRedesignContent(
  locale: 'en' | 'es',
): HomeRedesignContent {
  return locale === 'es' ? homeRedesignEs : homeRedesignEn;
}
