import type { MetadataRoute } from 'next';
import { marineServices } from '@/config/marine-services';
import {
  aviationArt,
  pagePhotos,
  resourcePhoto,
  servicePhotos,
  type PagePhoto,
} from '@/config/page-photos';
import { getSitemapProjects } from '@/config/projects';
import { siteConfig } from '@/config/site';
import { sitemapRoutes } from '@/config/routes';
import { getSitemapResources } from '@/content/resources';
import { locales } from '@/i18n/config';

function localeEntries(
  pathSuffix: string,
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'],
  priority: number,
  lastModified?: string,
  photo?: PagePhoto,
): MetadataRoute.Sitemap {
  return locales.map((locale) => {
    const url = `${siteConfig.url}/${locale}${pathSuffix}`;
    const languages = Object.fromEntries(
      locales.map((alt) => [alt, `${siteConfig.url}/${alt}${pathSuffix}`]),
    ) as Record<string, string>;
    languages['x-default'] = `${siteConfig.url}/en${pathSuffix}`;

    return {
      url,
      ...(lastModified ? { lastModified } : {}),
      changeFrequency,
      priority,
      alternates: { languages },
      ...(photo
        ? { images: [`${siteConfig.url}/images/home/${photo.name}.webp`] }
        : {}),
    };
  });
}

/**
 * Dynamic sitemap: launch routes × locales, marine services, published
 * projects, and published resources. Excludes drafts, fixtures, thank-you.
 * `lastmod` is only sent where a real edit date is known (resources): search
 * engines stop trusting a sitemap that claims every page changed today.
 */
/** Treated BCS photo shown on each page, listed as a sitemap image. */
const routePhotos: Record<string, PagePhoto | undefined> = {
  '/services': pagePhotos.services,
  '/projects': pagePhotos.projects,
  '/about': pagePhotos.about,
  '/workmanship': pagePhotos.workmanship,
  '/service-area': pagePhotos.serviceArea,
  '/contact': pagePhotos.contact,
  '/schedule-visit': pagePhotos.scheduleVisit,
  '/estimate-request': pagePhotos.estimate,
  '/faq': pagePhotos.faq,
  '/resources': pagePhotos.resources,
  '/aviation': aviationArt,
};

export default function sitemap(): MetadataRoute.Sitemap {
  const baseEntries = sitemapRoutes.flatMap((route) => {
    const pathSuffix = route.path === '/' ? '' : route.path;
    return localeEntries(
      pathSuffix,
      route.changeFrequency,
      route.priority,
      undefined,
      routePhotos[route.path],
    );
  });

  const serviceEntries = marineServices.flatMap((service) =>
    localeEntries(
      `/services/${service.slug}`,
      'monthly',
      0.75,
      undefined,
      servicePhotos[service.slug],
    ),
  );

  const projectEntries = getSitemapProjects().flatMap((project) =>
    localeEntries(`/projects/${project.slug}`, 'monthly', 0.65),
  );

  const resourceEntries = getSitemapResources().flatMap((resource) =>
    localeEntries(
      `/resources/${resource.slug}`,
      'monthly',
      0.7,
      resource.updatedAt,
      resourcePhoto(resource.slug),
    ),
  );

  return [
    ...baseEntries,
    ...serviceEntries,
    ...projectEntries,
    ...resourceEntries,
  ];
}
