import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import robots, { AI_CRAWLERS, PRIVATE_PATHS } from '@/app/robots';
import sitemap from '@/app/sitemap';
import { marineServices } from '@/config/marine-services';
import { pagePhotos, servicePhotos } from '@/config/page-photos';
import { buildLlmsTxt } from '@/lib/seo/llms-txt';
import { buildPageMetadata, ogImageFor } from '@/lib/seo/page-metadata';
import {
  BUSINESS_ID,
  localBusinessJsonLd,
  serviceJsonLd,
} from '@/lib/seo/structured-data';

const og = (name: string) =>
  path.join(process.cwd(), 'public/og', `${name}.jpg`);

describe('Phase 4 SEO', () => {
  it('has a 1200×630 share image for every page photo and the default', () => {
    for (const p of [
      ...Object.values(servicePhotos),
      ...Object.values(pagePhotos),
    ]) {
      expect(existsSync(og(p.name)), p.name).toBe(true);
    }
    expect(ogImageFor('en').url).toBe('/og/bcs-hero-formula-stern.jpg');
    expect(existsSync(og('bcs-hero-formula-stern'))).toBe(true);
  });

  it('puts the page photo in Open Graph and Twitter, with localized alt and hreflang', () => {
    const meta = buildPageMetadata({
      locale: 'es',
      path: '/services/gelcoat-repair',
      title: 'Reparación de gelcoat',
      description: 'x'.repeat(80),
      photo: servicePhotos['gelcoat-repair'],
    });
    const images = meta.openGraph?.images as { url: string; alt: string }[];
    expect(images[0]?.url).toBe('/og/bcs-thumb-formula-gloss-detail.jpg');
    expect(images[0]?.alt).toBe(servicePhotos['gelcoat-repair'].alt.es);
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image' });
    expect(meta.alternates?.canonical).toBe('/es/services/gelcoat-repair');
    expect(meta.alternates?.languages).toMatchObject({
      en: '/en/services/gelcoat-repair',
      es: '/es/services/gelcoat-repair',
      'x-default': '/en/services/gelcoat-repair',
    });
    expect(meta.robots).toBeUndefined();
  });

  it('marks placeholder pages noindex and keeps them out of the sitemap', () => {
    const meta = buildPageMetadata({
      locale: 'en',
      path: '/before-after',
      title: 'Before & After',
      description: 'd',
      noindex: true,
    });
    expect(meta.robots).toMatchObject({ index: false });
    const urls = sitemap().map((e) => e.url);
    expect(urls.some((u) => u.endsWith('/before-after'))).toBe(false);
    expect(urls.some((u) => u.endsWith('/accessibility'))).toBe(false);
  });

  it('describes the business without a street address, reviews or ratings', () => {
    const ld = localBusinessJsonLd();
    expect(ld['@type']).toEqual(['LocalBusiness', 'ProfessionalService']);
    expect(ld['@id']).toBe(BUSINESS_ID);
    const address = ld.address as Record<string, string>;
    expect(address.streetAddress).toBeUndefined();
    expect(address.postalCode).toBeUndefined();
    const json = JSON.stringify(ld);
    expect(json).not.toMatch(/aggregateRating|"review"|ratingValue/i);
  });

  it('publishes the owner-confirmed hours: Monday to Friday, 8 to 4', () => {
    expect(localBusinessJsonLd().openingHoursSpecification).toEqual([
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
        opens: '08:00',
        closes: '16:00',
      },
    ]);
    expect(buildLlmsTxt()).toContain(
      'Monday – Friday 08:00–16:00; Saturday closed; Sunday closed',
    );
  });

  it('links each Service to the business and its photo', () => {
    const ld = serviceJsonLd({
      name: 'Gelcoat repair',
      description: 'd',
      url: 'https://example.test/en/services/gelcoat-repair',
      areaServed: 'South Florida',
      image: 'https://example.test/og/x.jpg',
      inLanguage: 'en',
    });
    expect((ld.provider as Record<string, unknown>)['@id']).toBe(BUSINESS_ID);
    expect(ld.image).toBe('https://example.test/og/x.jpg');
  });

  it('lists service pages with their image in the sitemap, in both languages', () => {
    const entries = sitemap();
    for (const s of marineServices) {
      for (const locale of ['en', 'es']) {
        const e = entries.find((x) =>
          x.url.endsWith(`/${locale}/services/${s.slug}`),
        );
        expect(e, s.slug).toBeDefined();
        expect(e?.images?.[0]).toContain(servicePhotos[s.slug].name);
        expect(e?.alternates?.languages).toHaveProperty('x-default');
      }
    }
  });

  it('keeps staff tools and private billing links out of robots for every group', () => {
    const rules = robots().rules as {
      userAgent: string | string[];
      allow: string;
      disallow: string[];
    }[];
    expect(rules).toHaveLength(2);
    for (const rule of rules) {
      expect(rule.allow).toBe('/');
      expect(rule.disallow).toEqual(PRIVATE_PATHS);
      expect(rule.disallow).toEqual(
        expect.arrayContaining(['/media', '/api', '/c/', '/portal']),
      );
    }
    expect(rules[1]?.userAgent).toEqual(AI_CRAWLERS);
    expect(AI_CRAWLERS).toEqual(
      expect.arrayContaining([
        'OAI-SearchBot',
        'Claude-SearchBot',
        'PerplexityBot',
        'Google-Extended',
      ]),
    );
  });

  it('only sends a sitemap date where a real edit date is known', () => {
    for (const entry of sitemap()) {
      if (entry.url.includes('/resources/')) {
        expect(entry.lastModified, entry.url).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      } else {
        expect(entry.lastModified, entry.url).toBeUndefined();
      }
    }
  });

  it('describes the business in llms.txt with public links only', () => {
    const text = buildLlmsTxt();
    expect(text.startsWith('# Best Coatings Solutions\n')).toBe(true);
    for (const s of marineServices) {
      expect(text).toContain(`/en/services/${s.slug})`);
    }
    expect(text).not.toMatch(/undefined|\/media|\/portal|\/c\//);
  });

  it('offers every marine service in the business markup, per language', () => {
    for (const locale of ['en', 'es'] as const) {
      const catalog = localBusinessJsonLd(locale).hasOfferCatalog as {
        itemListElement: { itemOffered: { url: string } }[];
      };
      expect(catalog.itemListElement).toHaveLength(marineServices.length);
      expect(catalog.itemListElement[0]?.itemOffered.url).toContain(
        `/${locale}/services/`,
      );
    }
  });
});
