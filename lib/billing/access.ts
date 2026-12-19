import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { requireMediaPageAccess } from '@/lib/media-intelligence/auth/page-guard';
import {
  resolveMediaTrustedActor,
  type MediaTrustedActor,
} from '@/lib/media-intelligence/auth/session';
import { mediaIntelligenceConfig } from '@/config/media-intelligence';

export type BillingAccess = {
  actor: MediaTrustedActor;
  /** Owner, administrator or invoice staff: create estimates and invoices. */
  canEdit: boolean;
  /** Owner/administrator: everything, incl. refunds, void, settings, approvals. */
  canManage: boolean;
  /** Invoice staff without a manager role: own documents only. */
  isStaffOnly: boolean;
};

/**
 * UI hints only — every write is re-checked by the database RPCs, which read
 * roles from media_user_roles, never from the client.
 */
export function billingAccessFor(actor: MediaTrustedActor): BillingAccess {
  const roles = actor.roles?.length ? actor.roles : [actor.role];
  const canManage = roles.includes('owner') || roles.includes('administrator');
  const isStaff = roles.includes('invoice_staff');
  const canEdit = canManage || isStaff;
  return { actor, canEdit, canManage, isStaffOnly: isStaff && !canManage };
}

export async function requireBillingPage(): Promise<BillingAccess> {
  await requireMediaPageAccess({ billingPage: true });
  const session = await resolveMediaTrustedActor();
  if (!session.ok) redirect(mediaIntelligenceConfig.loginPath);
  const access = billingAccessFor(session.actor);
  // Editor, reviewer and viewer have no billing access.
  if (!access.canEdit) notFound();
  return access;
}
