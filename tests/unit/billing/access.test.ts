import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
  redirect: () => {
    throw new Error('redirect');
  },
}));

import { billingAccessFor } from '@/lib/billing/access';
import {
  MEDIA_ROLES,
  actorRolesHavePermission,
  primaryRole,
  type MediaAccessRole,
} from '@/lib/media-intelligence/auth/roles';
import {
  accessDecisionEmail,
  accessRequestEmail,
} from '@/lib/billing/templates';
import type { BillingSettings } from '@/lib/billing/types';

function actor(roles: MediaAccessRole[]) {
  return {
    id: 'u1',
    role: primaryRole(roles),
    roles,
  } as unknown as Parameters<typeof billingAccessFor>[0];
}

describe('billing roles', () => {
  it('invoice staff is a role with no media permissions', () => {
    expect(MEDIA_ROLES).toContain('invoice_staff');
    expect(actorRolesHavePermission(['invoice_staff'], 'read')).toBe(false);
    expect(primaryRole(['invoice_staff'])).toBe('invoice_staff');
  });

  it('owner and administrator manage; invoice staff creates own only', () => {
    for (const r of ['owner', 'administrator'] as const) {
      const a = billingAccessFor(actor([r]));
      expect(a.canManage).toBe(true);
      expect(a.canEdit).toBe(true);
      expect(a.isStaffOnly).toBe(false);
    }
    const s = billingAccessFor(actor(['invoice_staff']));
    expect(s).toMatchObject({
      canManage: false,
      canEdit: true,
      isStaffOnly: true,
    });
  });

  it('editor, reviewer and viewer get no billing access', () => {
    for (const r of ['editor', 'reviewer', 'viewer'] as const) {
      const a = billingAccessFor(actor([r]));
      expect(a.canEdit).toBe(false);
      expect(a.canManage).toBe(false);
    }
  });
});

const settings = {
  company_name: 'Best Coatings Solutions',
  company_email: 'office@example.test',
  company_phone: '',
  company_address: '',
} as unknown as BillingSettings;

describe('access request emails', () => {
  it('request email has approve and deny links and escapes input', () => {
    const m = accessRequestEmail({
      settings,
      requesterName: 'Staff <A>',
      customerName: 'Bravo',
      customerCity: 'Miami',
      operation: 'create_invoice',
      note: '<script>x</script>',
      decideUrl: 'https://x.test/media/billing/access/decide?t=abc',
    });
    expect(m.subject).toBe('Access request: Bravo — create one invoice');
    expect(m.html).toContain('decide?t=abc&amp;a=approve');
    expect(m.html).toContain('decide?t=abc&amp;a=deny');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('Staff &lt;A&gt;');
    expect(m.text).toContain('a=approve');
  });

  it('decision email tells the requester the outcome', () => {
    const ok = accessDecisionEmail({
      settings,
      customerName: 'Bravo',
      operation: 'record_payment',
      approved: true,
      useUrl: 'https://x.test/media/billing',
    });
    expect(ok.subject).toBe('Access approved: Bravo');
    expect(ok.text).toContain('24 hours');
    const no = accessDecisionEmail({
      settings,
      customerName: 'Bravo',
      operation: 'record_payment',
      approved: false,
      useUrl: 'https://x.test/media/billing',
    });
    expect(no.subject).toBe('Access denied: Bravo');
    expect(no.html).not.toContain('Open billing');
  });
});
