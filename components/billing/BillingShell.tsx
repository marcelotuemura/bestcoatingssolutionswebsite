import Link from 'next/link';
import type { ReactNode } from 'react';
import { mediaLogoutAction } from '@/app/media/actions';
import { resolveMediaTrustedActor } from '@/lib/media-intelligence/auth/session';

/*
 * Billing is a working ledger: white paper, navy ink, one blue accent, thin
 * rules, tabular numbers. No gradients, no decorative icons.
 */

const tabs = [
  { href: '/media/billing', label: 'Overview', key: 'overview' },
  { href: '/media/billing/customers', label: 'Customers', key: 'customers' },
  { href: '/media/billing/estimates', label: 'Estimates', key: 'estimates' },
  {
    href: '/media/billing/work-orders',
    label: 'Work orders',
    key: 'work-orders',
  },
  { href: '/media/billing/invoices', label: 'Invoices', key: 'invoices' },
  { href: '/media/billing/supplies', label: 'Supplies', key: 'supplies' },
  { href: '/media/billing/settings', label: 'Settings', key: 'settings' },
] as const;

/** Catalog costs and settings are for the owner and administrators. */
const MANAGER_TABS = new Set<string>(['supplies', 'settings']);

export type BillingTab = (typeof tabs)[number]['key'];

export async function BillingShell({
  active,
  title,
  actions,
  children,
  notice,
}: {
  readonly active: BillingTab;
  readonly title: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly notice?: ReactNode;
}) {
  const session = await resolveMediaTrustedActor();
  const roles = session.ok ? session.actor.roles : [];
  const manager = roles.includes('owner') || roles.includes('administrator');
  const visibleTabs = tabs.filter((t) => manager || !MANAGER_TABS.has(t.key));
  return (
    <div className="billing min-h-screen bg-[#f4f6f8] text-[#0a1a2f] [font-variant-numeric:tabular-nums] [color-scheme:light] [&_table]:[font-size:inherit] [&_table]:[color:inherit]">
      <header className="border-b border-[#d7dde4] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 pt-4 sm:px-6">
          <div className="flex items-baseline gap-3">
            <Link
              href="/media"
              className="text-xs font-semibold tracking-[0.18em] text-[#0a1a2f] uppercase hover:text-[#0066cc]"
            >
              Best Coatings Solutions
            </Link>
            <span className="text-xs text-[#5b6675]">Billing</span>
          </div>
          <form action={mediaLogoutAction}>
            <button
              type="submit"
              className="text-xs text-[#5b6675] underline-offset-2 hover:text-[#0a1a2f] hover:underline"
            >
              Log out
            </button>
          </form>
        </div>
        <nav
          aria-label="Billing"
          className="mx-auto mt-3 flex max-w-6xl gap-1 overflow-x-auto px-4 sm:px-6"
        >
          {visibleTabs.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              aria-current={t.key === active ? 'page' : undefined}
              className={
                t.key === active
                  ? 'border-b-2 border-[#0a1a2f] px-3 pt-1 pb-2 text-sm font-semibold whitespace-nowrap'
                  : 'border-b-2 border-transparent px-3 pt-1 pb-2 text-sm whitespace-nowrap text-[#5b6675] hover:text-[#0a1a2f]'
              }
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {actions ? (
            <div className="flex flex-wrap gap-2">{actions}</div>
          ) : null}
        </div>
        {notice}
        {children}
      </main>
    </div>
  );
}

export function Panel({
  title,
  children,
  aside,
}: {
  readonly title?: string;
  readonly children: ReactNode;
  readonly aside?: ReactNode;
}) {
  return (
    <section className="mb-5 border border-[#d7dde4] bg-white">
      {title ? (
        <div className="flex items-center justify-between border-b border-[#e3e7ec] px-4 py-2.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {aside}
        </div>
      ) : null}
      <div className="p-4">{children}</div>
    </section>
  );
}

const STATUS_STYLE: Record<string, string> = {
  draft: 'text-[#5b6675] border-[#cbd3dc]',
  sent: 'text-[#0066cc] border-[#0066cc]',
  accepted: 'text-[#1f6f3f] border-[#1f6f3f]',
  paid: 'text-[#1f6f3f] border-[#1f6f3f]',
  partially_paid: 'text-[#8a5a00] border-[#c48a1c]',
  declined: 'text-[#a12a2a] border-[#a12a2a]',
  void: 'text-[#5b6675] border-[#cbd3dc] line-through',
  open: 'text-[#0066cc] border-[#0066cc]',
  scheduled: 'text-[#0066cc] border-[#0066cc]',
  in_progress: 'text-[#8a5a00] border-[#c48a1c]',
  completed: 'text-[#1f6f3f] border-[#1f6f3f]',
  invoiced: 'text-[#5b6675] border-[#cbd3dc]',
  cancelled: 'text-[#5b6675] border-[#cbd3dc] line-through',
  overdue: 'text-[#a12a2a] border-[#a12a2a]',
};

export function StatusTag({ status }: { readonly status: string }) {
  return (
    <span
      data-testid="status"
      className={`inline-block border px-1.5 py-px text-[11px] font-semibold tracking-wide uppercase ${STATUS_STYLE[status] ?? 'border-[#cbd3dc]'}`}
    >
      {status.replace('_', ' ')}
    </span>
  );
}

export const btn =
  'inline-flex items-center border border-[#0a1a2f] bg-[#0a1a2f] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#163254] disabled:opacity-50';
export const btnQuiet =
  'inline-flex items-center border border-[#cbd3dc] bg-white px-3 py-1.5 text-sm font-medium text-[#0a1a2f] hover:border-[#0a1a2f] disabled:opacity-50';
export const btnDanger =
  'inline-flex items-center border border-[#a12a2a] bg-white px-3 py-1.5 text-sm font-medium text-[#a12a2a] hover:bg-[#fbeeee] disabled:opacity-50';
export const input =
  'w-full border border-[#cbd3dc] bg-white px-2 py-1.5 text-sm text-[#0a1a2f] focus:border-[#0066cc] focus:outline-none';
export const label = 'mb-1 block text-xs font-medium text-[#5b6675]';
export const th =
  'border-b border-[#d7dde4] px-3 py-2 text-left text-[11px] font-semibold tracking-wide text-[#5b6675] uppercase';
export const td = 'border-b border-[#eef1f4] px-3 py-2 text-sm';

export function Flash({
  ok,
  error,
}: {
  readonly ok?: string;
  readonly error?: string;
}) {
  if (!ok && !error) return null;
  return (
    <p
      role={error ? 'alert' : 'status'}
      data-testid={error ? 'flash-error' : 'flash-ok'}
      className={
        error
          ? 'mb-4 border-l-4 border-[#a12a2a] bg-white px-3 py-2 text-sm text-[#a12a2a]'
          : 'mb-4 border-l-4 border-[#1f6f3f] bg-white px-3 py-2 text-sm text-[#1f6f3f]'
      }
    >
      {error ?? ok}
    </p>
  );
}

export function DbMissing() {
  return (
    <Panel>
      <p className="text-sm">
        Billing needs the database connection. Set{' '}
        <code>MEDIA_PUBLICATION_DATABASE_URL</code> (or{' '}
        <code>SUPABASE_DB_URL</code>) for this environment and apply the billing
        migrations.
      </p>
    </Panel>
  );
}
