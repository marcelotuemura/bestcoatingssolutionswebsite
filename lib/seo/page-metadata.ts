import type { Locale } from '@/i18n/config';
import { localeOpenGraph } from '@/i18n/config';
import { siteConfig } from '@/config/site';
import type { Metadata } from 'next';
import type { PagePhoto } from '@/config/page-photos';

/** Social preview image: a 1200×630 JPEG cut from a treated BCS photo. */
export interface OgImage {
  readonly url: string;
  readonly alt: string;
}

/** Default share image (BCS work, no third-party photos). */
export const DEFAULT_OG_IMAGE = {
  name: 'bcs-hero-formula-stern',
  alt: {
    en: 'Formula stern after refinishing in the Best Coatings Solutions shop',
    es: 'Popa de una Formula después del acabado en el taller de Best Coatings Solutions',
  },
} as const;

export function ogImageFor(locale: Locale, photo?: PagePhoto): OgImage {
  return photo
    ? { url: `/og/${photo.name}.jpg`, alt: photo.alt[locale] }
    : {
        url: `/og/${DEFAULT_OG_IMAGE.name}.jpg`,
        alt: DEFAULT_OG_IMAGE.alt[locale],
      };
}

export interface PageMetadataInput {
  readonly locale: Locale;
  /** Path after locale, e.g. `/marine` or `/services/gelcoat-repair`. */
  readonly path: string;
  readonly title: string;
  readonly description: string;
  /** Treated photo used for Open Graph / Twitter; defaults to the site image. */
  readonly photo?: PagePhoto;
  /** Keep placeholder pages out of search results. */
  readonly noindex?: boolean;
}

/** Soft SEO length guidance used by unit audits (not hard runtime rejects). */
export const SEO_LENGTH = {
  titleMax: 60,
  descriptionMin: 70,
  descriptionMax: 160,
} as const;

/**
 * Unique per-page metadata with canonical, hreflang, Open Graph, and Twitter.
 */
export function buildPageMetadata({
  locale,
  path,
  title,
  description,
  photo,
  noindex = false,
}: PageMetadataInput): Metadata {
  const image = ogImageFor(locale, photo);
  const ogImages = [
    { url: image.url, width: 1200, height: 630, alt: image.alt },
  ];
  const normalized =
    path === '/' ? '' : path.startsWith('/') ? path : `/${path}`;
  const canonicalPath = `/${locale}${normalized}`;
  const absolute = `${siteConfig.url}${canonicalPath}`;

  return {
    title,
    description,
    alternates: {
      canonical: canonicalPath,
      languages: {
        en: `/en${normalized}`,
        es: `/es${normalized}`,
        'x-default': `/en${normalized}`,
      },
    },
    openGraph: {
      type: 'website',
      locale: localeOpenGraph[locale],
      url: absolute,
      siteName: siteConfig.name,
      title,
      description,
      images: ogImages,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image.url],
    },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}
