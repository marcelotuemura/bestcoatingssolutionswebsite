import { businessHours } from '@/config/business-hours';
import { estimatePolicy } from '@/config/estimate-policy';
import { routes } from '@/config/routes';
import {
  getApprovedServiceAreaLocations,
  getApprovedServiceAreaNotes,
} from '@/config/service-area';
import { siteConfig } from '@/config/site';
import {
  getMarineServiceContent,
  listMarineServiceSummaries,
} from '@/content/marine-services';
import { getPublishedResources } from '@/content/resources';
import { getDictionarySync } from '@/i18n/get-dictionary';

/**
 * `/llms.txt`: a plain-text guide to the public site for AI assistants.
 * Built from the same approved content as the pages, so facts cannot drift.
 */
export function buildLlmsTxt(): string {
  const { pages, phase5, conversion } = getDictionarySync('en');
  const link = (title: string, path: string, note: string) =>
    `- [${title}](${siteConfig.url}/en${path}): ${note}`;

  const hours = businessHours.days
    .map((day) => {
      const label = conversion.contact[day.daysKey];
      return day.open && day.close
        ? `${label} ${day.open}–${day.close}`
        : `${label} closed`;
    })
    .join('; ');

  return [
    `# ${siteConfig.name}`,
    '',
    `> ${siteConfig.description}`,
    '',
    `- Legal name: ${siteConfig.legalName}`,
    `- Phone: ${siteConfig.contact.phone}`,
    `- Email: ${siteConfig.contact.email}`,
    `- Hours (${businessHours.timezoneLabel}): ${hours}`,
    `- Languages spoken: ${siteConfig.spokenLanguages.join(', ')}`,
    `- Estimates: ${estimatePolicy.publicNotice}`,
    ...getApprovedServiceAreaLocations().map((l) => `- ${l.summaryEn}`),
    ...getApprovedServiceAreaNotes().map((n) => `- ${n.summaryEn}`),
    `- Aviation scope: ${pages.aviation.scope}`,
    '',
    '## Marine services',
    '',
    ...listMarineServiceSummaries('en').map((s) =>
      link(
        s.title,
        `/services/${s.slug}`,
        getMarineServiceContent('en', s.slug).metaDescription,
      ),
    ),
    '',
    '## Main pages',
    '',
    link('Marine', routes.marine.path, pages.marine.metaDescription),
    link('Aviation', routes.aviation.path, pages.aviation.metaDescription),
    link(
      'Service area',
      routes.serviceArea.path,
      phase5.serviceArea.metaDescription,
    ),
    link('FAQ', routes.faq.path, phase5.faq.metaDescription),
    link(
      'Request an estimate',
      routes.estimateRequest.path,
      conversion.estimate.metaDescription,
    ),
    link('Contact', routes.contact.path, conversion.contact.metaDescription),
    '',
    '## Guides',
    '',
    ...getPublishedResources().map((r) =>
      link(r.copy.en.title, `/resources/${r.slug}`, r.copy.en.metaDescription),
    ),
    '',
    '## Optional',
    '',
    `- [Spanish version](${siteConfig.url}/es): the same site in Spanish.`,
    `- [Sitemap](${siteConfig.url}/sitemap.xml): every public page.`,
    '',
  ].join('\n');
}
