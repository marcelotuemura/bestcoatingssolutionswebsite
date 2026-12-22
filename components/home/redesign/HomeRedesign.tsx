import Link from 'next/link';
import type { ReactNode } from 'react';
import { routes } from '@/config/routes';
import { siteConfig } from '@/config/site';
import type { Locale } from '@/i18n/config';
import { localePath } from '@/i18n/path';
import {
  getHomeRedesignContent,
  type HomePhoto,
} from '@/content/home-redesign';
import { cn } from '@/utils/cn';

/*
 * Phase 2 homepage — follows the owner-approved mockup (2026-12-19):
 * High Tech Yachts structure, BCS brand tokens, symmetric grids,
 * real BCS photos in lead slots, HCB Yachts photos credited in supporting slots.
 * Deliberately flat: no gradients, glow, glass or decorative motion.
 */

const wrap = 'mx-auto w-full max-w-[1180px] px-6';
const btn =
  'inline-block rounded-[2px] border px-6 py-3 text-[15px] font-semibold no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-electric-500';
const btnPrimary = `${btn} border-electric-500 bg-electric-500 text-white hover:border-electric-600 hover:bg-electric-600`;
const btnGhost = `${btn} border-white bg-transparent text-white hover:bg-white/10`;
const btnSmall = 'px-[18px] py-[9px] text-sm';
const eyebrow =
  'mb-3 text-xs font-bold tracking-[0.14em] text-electric-500 uppercase';
const h2 = 'font-display font-medium leading-[1.15] text-balance';

type Ratio = '16/9' | '4/3' | '1/1';
const ratioClass: Record<Ratio, string> = {
  '16/9': 'aspect-[16/9]',
  '4/3': 'aspect-[4/3]',
  '1/1': 'aspect-square',
};

function Photo({
  photo,
  sizes,
  priority = false,
  className,
}: {
  readonly photo: HomePhoto;
  readonly sizes: string;
  readonly priority?: boolean;
  readonly className?: string;
}) {
  const base = `/images/home/${photo.name}`;
  return (
    <picture>
      <source srcSet={`${base}.avif`} type="image/avif" sizes={sizes} />
      <source srcSet={`${base}.webp`} type="image/webp" sizes={sizes} />
      <img
        src={`${base}.webp`}
        alt={photo.alt}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        decoding="async"
        className={cn('block h-full w-full object-cover', className)}
      />
    </picture>
  );
}

function Frame({
  photo,
  ratio,
  sizes,
  credit,
  priority,
}: {
  readonly photo: HomePhoto;
  readonly ratio: Ratio;
  readonly sizes: string;
  readonly credit?: string;
  readonly priority?: boolean;
}) {
  return (
    <div
      className={cn('bg-navy-800 relative overflow-hidden', ratioClass[ratio])}
      data-photo-owner={photo.owner}
    >
      <Photo photo={photo} sizes={sizes} priority={priority} />
      {photo.owner !== 'bcs' && credit ? (
        <span className="bg-navy-950/75 text-silver-300 absolute right-0 bottom-0 px-2 py-0.5 text-[11px]">
          {credit}
        </span>
      ) : null}
    </div>
  );
}

function Section({
  className,
  children,
  testId,
  labelledBy,
}: {
  readonly className?: string;
  readonly children: ReactNode;
  readonly testId: string;
  readonly labelledBy?: string;
}) {
  return (
    <section
      className={className}
      data-testid={testId}
      aria-labelledby={labelledBy}
    >
      {children}
    </section>
  );
}

export function HomeRedesign({ locale }: { readonly locale: Locale }) {
  const c = getHomeRedesignContent(locale);
  const estimateHref = localePath(locale, routes.estimateRequest.path);
  const tel = `tel:${siteConfig.contact.phoneE164}`;

  return (
    <main id="main-content" className="text-graphite bg-white">
      {/* Hero: BCS finished work */}
      <Section
        testId="home-hero"
        labelledBy="home-hero-title"
        className="bg-navy-950 relative md:h-[min(78vh,720px)] md:min-h-[520px]"
      >
        <div className="aspect-[4/3] md:absolute md:inset-0 md:aspect-auto">
          <Photo
            photo={c.hero.photo}
            sizes="100vw"
            priority
            className="md:h-full"
          />
        </div>
        <div className="bg-navy-950 relative px-6 pt-7 pb-8 text-white md:absolute md:bottom-0 md:left-0 md:max-w-[640px] md:px-12 md:pt-10 md:pb-11">
          <p className={eyebrow + ' text-silver-300'}>{c.hero.eyebrow}</p>
          <h1
            id="home-hero-title"
            className="font-display mb-4 text-[34px] leading-[1.15] font-medium text-balance md:text-[46px]"
          >
            {c.hero.title}
          </h1>
          <p className="text-silver-300 mb-6 text-[17px]">{c.hero.lead}</p>
          <div className="flex flex-wrap gap-3">
            <Link className={btnPrimary} href={estimateHref}>
              {c.hero.primaryCta}
            </Link>
            <a className={btnGhost} href={tel}>
              {c.hero.callCta} {siteConfig.contact.phone}
            </a>
          </div>
        </div>
      </Section>

      {/* Intro: text + photo, equal columns */}
      <Section
        testId="home-intro"
        labelledBy="home-intro-title"
        className="bg-silver-100 py-16 md:py-24"
      >
        <div
          className={cn(
            wrap,
            'grid items-center gap-7 md:grid-cols-2 md:gap-14',
          )}
        >
          <div>
            <p className={eyebrow}>{c.intro.eyebrow}</p>
            <h2
              id="home-intro-title"
              className={cn(h2, 'mb-5 text-3xl md:text-[38px]')}
            >
              {c.intro.title}
            </h2>
            {c.intro.paragraphs.map((p) => (
              <p key={p.slice(0, 24)} className="mb-4 text-[#3a4656]">
                {p}
              </p>
            ))}
            <Link
              className={btnPrimary}
              href={localePath(locale, routes.projects.path)}
            >
              {c.intro.cta}
            </Link>
          </div>
          <Frame
            photo={c.intro.photo}
            ratio="16/9"
            sizes="(max-width: 768px) 100vw, 560px"
          />
        </div>
      </Section>

      {/* Dark estimate band */}
      <Section
        testId="home-estimate-band"
        className="bg-silver-100 pb-16 md:pb-24"
      >
        <div className={wrap}>
          <div className="bg-navy-900 grid items-center gap-7 rounded-[10px] p-7 text-white md:grid-cols-2 md:gap-12 md:p-11">
            <div>
              <h2 className={cn(h2, 'mb-3.5 text-[28px] md:text-[32px]')}>
                {c.estimateBand.title}
              </h2>
              <p className="text-silver-300 mb-6">{c.estimateBand.body}</p>
              <Link className={btnPrimary} href={estimateHref}>
                {c.estimateBand.cta}
              </Link>
            </div>
            <Frame
              photo={c.estimateBand.photo}
              ratio="16/9"
              sizes="(max-width: 768px) 100vw, 500px"
            />
          </div>
        </div>
      </Section>

      {/* Services over a credited background photo */}
      <Section
        testId="home-services"
        labelledBy="home-services-title"
        className="relative py-16 text-white md:py-24"
      >
        <div className="absolute inset-0" aria-hidden="true">
          <Photo photo={c.services.background} sizes="100vw" />
          <div className="bg-navy-950/80 absolute inset-0" />
        </div>
        <div className={cn(wrap, 'relative')}>
          <h2
            id="home-services-title"
            className={cn(h2, 'mb-12 text-center text-3xl md:text-[38px]')}
          >
            {c.services.title}
          </h2>
          <ul className="grid gap-6 md:grid-cols-3">
            {c.services.cards.map((card) => (
              <li
                key={card.slug}
                className="text-graphite flex flex-col bg-white"
              >
                <Frame
                  photo={card.photo}
                  ratio="4/3"
                  sizes="(max-width: 768px) 100vw, 380px"
                />
                <div className="flex flex-1 flex-col items-center gap-2.5 px-6 pt-6 pb-7 text-center">
                  <h3 className="text-[19px] font-bold">{card.title}</h3>
                  <p className="flex-1 text-[15px] text-[#4a5666]">
                    {card.body}
                  </p>
                  <Link
                    className={cn(btnPrimary, btnSmall)}
                    href={localePath(
                      locale,
                      `${routes.services.path}/${card.slug}`,
                    )}
                    aria-label={`${c.services.readMore}: ${card.title}`}
                  >
                    {c.services.readMore}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-silver-500 mt-4 text-right text-[11px]">
            {c.services.backgroundCredit}
          </p>
        </div>
      </Section>

      {/* Repair story */}
      <Section
        testId="home-repair-story"
        labelledBy="home-story-title"
        className="bg-white py-16 md:py-24"
      >
        <div className={wrap}>
          <div className="mb-10 grid items-end gap-6 md:grid-cols-2 md:gap-14">
            <div>
              <p className={eyebrow}>{c.story.eyebrow}</p>
              <h2
                id="home-story-title"
                className={cn(h2, 'text-3xl md:text-[38px]')}
              >
                {c.story.title}
              </h2>
            </div>
            <p className="text-[#4a5666]">{c.story.lead}</p>
          </div>
          <ol className="grid grid-cols-2 gap-5 md:grid-cols-4">
            {c.story.steps.map((s) => (
              <li key={s.number} data-testid={`story-step-${s.number}`}>
                <Frame
                  photo={s.photo}
                  ratio="4/3"
                  sizes="(max-width: 768px) 50vw, 280px"
                />
                <p
                  className="font-display text-electric-500 mt-4 mb-1 text-[22px]"
                  aria-hidden="true"
                >
                  {s.number}
                </p>
                <h3 className="mb-1.5 text-[19px] font-bold">{s.title}</h3>
                <p className="text-[15px] text-[#4a5666]">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </Section>

      {/* Finished work, full bleed */}
      <Section testId="home-finished" className="bg-navy-950 relative">
        <div className="aspect-[4/3] max-h-[620px] w-full md:aspect-[21/9]">
          <Photo photo={c.finished.photo} sizes="100vw" />
        </div>
        <div className="bg-navy-950 relative px-6 py-7 text-white md:absolute md:right-0 md:bottom-0 md:max-w-[460px] md:px-9">
          <h2 className={cn(h2, 'mb-2 text-[28px]')}>{c.finished.title}</h2>
          <p className="text-silver-300 text-[15px]">{c.finished.body}</p>
        </div>
      </Section>

      {/* Boats we work on (HCB photos, credited) */}
      <Section
        testId="home-boats"
        labelledBy="home-boats-title"
        className="bg-silver-100 py-16 md:py-24"
      >
        <div className={wrap}>
          <h2
            id="home-boats-title"
            className={cn(h2, 'mb-3 text-center text-3xl md:text-[38px]')}
          >
            {c.boats.title}
          </h2>
          <p className="mx-auto mb-11 max-w-[640px] text-center text-[#4a5666]">
            {c.boats.lead}
          </p>
          <ul className="grid gap-6 md:grid-cols-3">
            {c.boats.items.map((b) => (
              <li key={b.photo.name}>
                <Frame
                  photo={b.photo}
                  ratio="16/9"
                  sizes="(max-width: 768px) 100vw, 380px"
                  credit={c.hcbCredit}
                />
                <p className="mt-3 text-center font-semibold">{b.label}</p>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      {/* Aviation: smaller */}
      <Section
        testId="home-aviation"
        labelledBy="home-aviation-title"
        className="border-t border-[#e3e8ee] bg-white py-16 md:py-[72px]"
      >
        <div
          className={cn(
            wrap,
            'grid items-center gap-8 md:grid-cols-2 md:gap-14',
          )}
        >
          <div id="aviation">
            <p className={eyebrow}>{c.aviation.eyebrow}</p>
            <h2 id="home-aviation-title" className={cn(h2, 'mb-4 text-[30px]')}>
              {c.aviation.title}
            </h2>
            <p className="mb-3.5 text-[#4a5666]">{c.aviation.body}</p>
            <p className="mb-3.5 text-[#4a5666]">{c.aviation.limits}</p>
            <Link
              className={cn(btnPrimary, btnSmall)}
              href={localePath(locale, routes.aviation.path)}
            >
              {c.aviation.cta}
            </Link>
          </div>
          <Frame
            photo={c.aviation.photo}
            ratio="4/3"
            sizes="(max-width: 768px) 100vw, 560px"
            credit={c.aviation.photoLabel}
          />
        </div>
      </Section>

      {/* Service area */}
      <Section
        testId="home-area"
        labelledBy="home-area-title"
        className="bg-navy-900 py-16 text-center text-white md:py-20"
      >
        <div className={wrap}>
          <h2
            id="home-area-title"
            className={cn(h2, 'mb-3 text-[30px] md:text-[34px]')}
          >
            {c.area.title}
          </h2>
          <p className="text-silver-300 mx-auto mb-8 max-w-[620px]">
            {c.area.lead}
          </p>
          <ul className="border-navy-700 bg-navy-700 mx-auto grid max-w-[920px] grid-cols-2 gap-px border md:grid-cols-4">
            {c.area.towns.map((t) => (
              <li
                key={t}
                className={cn(
                  'px-2 py-3.5 font-medium',
                  t === c.area.home ? 'bg-navy-700 text-white' : 'bg-navy-900',
                )}
              >
                {t}
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </main>
  );
}
