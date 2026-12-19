import { HomeRedesign } from '@/components/home/redesign/HomeRedesign';
import type { Dictionary } from '@/i18n/get-dictionary';
import type { Locale } from '@/i18n/config';

export interface HomePageProps {
  readonly locale: Locale;
  readonly dictionary: Dictionary;
}

/**
 * Phase 2 homepage redesign (owner-approved mockup, 2026-12-19).
 * Copy lives in content/home-redesign.ts; the dictionary is kept in the
 * signature so the page route and metadata stay unchanged.
 */
export function HomePage({ locale }: HomePageProps) {
  return <HomeRedesign locale={locale} />;
}
