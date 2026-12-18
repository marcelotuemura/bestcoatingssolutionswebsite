import 'server-only';
import { redirect } from 'next/navigation';
import { requireMediaPageAccess } from '@/lib/media-intelligence/auth/page-guard';
import {
  resolveMediaTrustedActor,
  type MediaTrustedActor,
} from '@/lib/media-intelligence/auth/session';
import { mediaIntelligenceConfig } from '@/config/media-intelligence';

export type BillingAccess = {
  actor: MediaTrustedActor;
  /** Editors and up: customers, craft, draft estimates/invoices, work orders. */
  canEdit: boolean;
  /** Owner/admin: send, payments, refunds, void, settings. */
  canManage: boolean;
};

/**
 * UI hints only — every write is re-checked by the database RPCs, which read
 * roles from media_user_roles, never from the client.
 */
export function billingAccessFor(actor: MediaTrustedActor): BillingAccess {
  const roles = actor.roles?.length ? actor.roles : [actor.role];
  const canManage = roles.includes('owner') || roles.includes('administrator');
  const canEdit = canManage || roles.includes('editor');
  return { actor, canEdit, canManage };
}

export async function requireBillingPage(): Promise<BillingAccess> {
  await requireMediaPageAccess();
  const session = await resolveMediaTrustedActor();
  if (!session.ok) redirect(mediaIntelligenceConfig.loginPath);
  return billingAccessFor(session.actor);
}
