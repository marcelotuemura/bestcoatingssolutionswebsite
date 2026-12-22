import { BrandLockup } from '@/components/layout/BrandLockup';
import { HeaderPrimaryCta } from '@/components/layout/HeaderPrimaryCta';
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher';
import { MobileNav } from '@/components/layout/MobileNav';
import { NavLink } from '@/components/layout/NavLink';
import { ButtonLink } from '@/components/ui/ButtonLink';
import { Container } from '@/components/ui/Container';
import { primaryNav, routes, type RouteKey } from '@/config/routes';
import { siteConfig } from '@/config/site';
import type { Dictionary } from '@/i18n/get-dictionary';
import type { Locale } from '@/i18n/config';
import { localePath } from '@/i18n/path';

export interface SiteHeaderProps {
  readonly locale: Locale;
  readonly dictionary: Dictionary;
}

function navLabel(dictionary: Dictionary, key: RouteKey): string {
  return dictionary.nav[key as keyof typeof dictionary.nav] ?? key;
}

export function SiteHeader({ locale, dictionary }: SiteHeaderProps) {
  return (
    <header
      className="border-border/40 bg-bg-primary/65 sticky top-0 z-40 border-b backdrop-blur-[6px]"
      data-testid="site-header"
    >
      <Container className="flex h-16 items-center justify-between gap-3">
        <BrandLockup locale={locale} label={dictionary.a11y.home} />

        <nav
          className="hidden items-center gap-0.5 lg:flex"
          aria-label={dictionary.a11y.mainNav}
          data-testid="primary-nav"
        >
          {primaryNav.map((key) => {
            const href = localePath(locale, routes[key].path);
            return (
              <NavLink key={key} href={href} exact={key === 'home'}>
                {navLabel(dictionary, key)}
              </NavLink>
            );
          })}
        </nav>

        <div className="flex items-center gap-1 sm:gap-2">
          {/* No room beside the full menu until xl. */}
          <a
            href={`tel:${siteConfig.contact.phoneE164}`}
            className="text-text-secondary hover:text-text-primary focus-visible:ring-focus-ring hidden min-h-11 items-center rounded-[var(--radius-control)] px-2 text-sm font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:outline-none md:inline-flex lg:hidden xl:inline-flex"
          >
            {siteConfig.contact.phone}
          </a>
          {/* Very narrow phones use the switcher in the footer. */}
          <div className="hidden min-[375px]:block">
            <LanguageSwitcher
              locale={locale}
              label={dictionary.a11y.language}
            />
          </div>
          {/* Hidden by a wrapper: the button's own display class beats `hidden`. */}
          <div className="hidden sm:block">
            <HeaderPrimaryCta locale={locale} dictionary={dictionary} />
          </div>
          {/* Staff tools: signed-out visitors get the login page. */}
          <ButtonLink
            href="/media/billing"
            prefetch={false}
            rel="nofollow"
            variant="staff"
            size="sm"
            aria-label={dictionary.cta.crewAccess}
            className="whitespace-nowrap"
            data-testid="header-crew-access"
          >
            {/* The full Spanish label never fits beside the menu. */}
            {locale === 'es' ? (
              dictionary.cta.crewAccessShort
            ) : (
              <>
                <span className="xl:hidden">
                  {dictionary.cta.crewAccessShort}
                </span>
                <span className="hidden xl:inline">
                  {dictionary.cta.crewAccess}
                </span>
              </>
            )}
          </ButtonLink>
          <MobileNav locale={locale} dictionary={dictionary} />
        </div>
      </Container>
    </header>
  );
}
