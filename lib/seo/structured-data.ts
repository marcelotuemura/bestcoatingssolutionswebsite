import { businessHours } from '@/config/business-hours';
import { spokenLanguages } from '@/config/languages';
import { siteConfig } from '@/config/site';
import { listMarineServiceSummaries } from '@/content/marine-services';
import type { Locale } from '@/i18n/config';
import { getDictionarySync } from '@/i18n/get-dictionary';

/** Stable node id so Service markup can point at the business. */
export const BUSINESS_ID = `${siteConfig.url}/#business`;
export const WEBSITE_ID = `${siteConfig.url}/#website`;

/**
 * Business markup. `LocalBusiness` + `ProfessionalService` (a LocalBusiness
 * subtype) describe a service-area business; `HomeAndConstructionBusiness`
 * is meant for home builders and trades, so it is not used for boat work.
 * No street address (not published), no reviews or ratings (none approved),
 * no prices. Closed days are left out of the opening hours.
 */
export function localBusinessJsonLd(
  locale: Locale = 'en',
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': ['LocalBusiness', 'ProfessionalService'],
    '@id': BUSINESS_ID,
    name: siteConfig.name,
    alternateName: siteConfig.shortName,
    legalName: siteConfig.legalName,
    description: siteConfig.description,
    url: siteConfig.url,
    logo: `${siteConfig.url}/brand/bcs-logo-on-black.png`,
    image: `${siteConfig.url}/og/bcs-hero-formula-stern.jpg`,
    telephone: siteConfig.contact.phoneE164,
    email: siteConfig.contact.email,
    areaServed: [
      { '@type': 'City', name: 'Fort Lauderdale' },
      { '@type': 'AdministrativeArea', name: siteConfig.serviceArea.range },
    ],
    knowsLanguage: spokenLanguages.map((language) => language.code),
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Fort Lauderdale',
      addressRegion: 'FL',
      addressCountry: 'US',
    },
    openingHoursSpecification: businessHours.days
      .filter((day) => day.open && day.close)
      .map((day) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: day.schemaDays,
        opens: day.open,
        closes: day.close,
      })),
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: getDictionarySync(locale).nav.services,
      itemListElement: listMarineServiceSummaries(locale).map((service) => ({
        '@type': 'Offer',
        itemOffered: {
          '@type': 'Service',
          name: service.title,
          url: `${siteConfig.url}/${locale}/services/${service.slug}`,
        },
      })),
    },
  };
}

export function websiteJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    name: siteConfig.name,
    alternateName: siteConfig.shortName,
    publisher: { '@id': BUSINESS_ID },
    url: siteConfig.url,
    inLanguage: ['en', 'es'],
  };
}

export interface BreadcrumbItem {
  readonly name: string;
  readonly path: string;
}

/** BreadcrumbList JSON-LD from locale-aware path segments. */
export function breadcrumbJsonLd(
  locale: string,
  items: readonly BreadcrumbItem[],
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${siteConfig.url}/${locale}${item.path === '/' ? '' : item.path}`,
    })),
  };
}

export function serviceJsonLd(input: {
  readonly name: string;
  readonly description: string;
  readonly url: string;
  readonly areaServed: string;
  /** Absolute URL of the page's treated photo. */
  readonly image?: string;
  readonly inLanguage?: string;
}): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: input.name,
    serviceType: input.name,
    description: input.description,
    url: input.url,
    ...(input.image ? { image: input.image } : {}),
    ...(input.inLanguage ? { inLanguage: input.inLanguage } : {}),
    provider: {
      '@type': ['LocalBusiness', 'ProfessionalService'],
      '@id': BUSINESS_ID,
      name: siteConfig.name,
      url: siteConfig.url,
    },
    areaServed: input.areaServed,
  };
}

/**
 * FAQPage JSON-LD — only call when the same Q&A pairs are visibly rendered.
 */
export function faqPageJsonLd(
  items: readonly { readonly question: string; readonly answer: string }[],
): Record<string, unknown> | null {
  if (items.length === 0) {
    return null;
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

/**
 * Article JSON-LD for published educational resources.
 */
export function articleJsonLd(input: {
  readonly headline: string;
  readonly description: string;
  readonly url: string;
  readonly datePublished?: string;
  readonly dateModified?: string;
  readonly authorName: string;
  readonly inLanguage: string;
  /** Absolute URL of the share image. */
  readonly image?: string;
}): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: input.headline,
    description: input.description,
    url: input.url,
    mainEntityOfPage: input.url,
    isPartOf: { '@id': WEBSITE_ID },
    inLanguage: input.inLanguage,
    ...(input.image ? { image: [input.image] } : {}),
    author: {
      '@type': 'Organization',
      name: input.authorName,
      url: siteConfig.url,
    },
    publisher: {
      '@type': 'Organization',
      '@id': BUSINESS_ID,
      name: siteConfig.name,
      url: siteConfig.url,
      logo: `${siteConfig.url}/brand/bcs-logo-on-black.png`,
    },
    ...(input.datePublished ? { datePublished: input.datePublished } : {}),
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
  };
}

/**
 * Intentionally omitted without approved reviews:
 * Review and AggregateRating structured data must not be emitted.
 */
export function shouldOmitReviewStructuredData(): true {
  return true;
}
