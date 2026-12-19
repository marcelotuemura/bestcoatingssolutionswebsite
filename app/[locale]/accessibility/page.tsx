import { RoutePlaceholder } from '@/components/layout/RoutePlaceholder';
import { getDictionary } from '@/i18n/get-dictionary';
import { isLocale, type Locale } from '@/i18n/config';
import { buildPageMetadata } from '@/lib/seo/page-metadata';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

/** Placeholder until real content is approved: own canonical, not indexed. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: raw } = await params;
  if (!isLocale(raw)) {
    return {};
  }
  const dictionary = await getDictionary(raw);
  return buildPageMetadata({
    locale: raw,
    path: '/accessibility',
    title: dictionary.nav.accessibility,
    description: dictionary.meta.description,
    noindex: true,
  });
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) {
    notFound();
  }
  const locale = raw as Locale;
  const dictionary = await getDictionary(locale);
  return (
    <RoutePlaceholder
      locale={locale}
      dictionary={dictionary}
      routeKey="accessibility"
    />
  );
}
