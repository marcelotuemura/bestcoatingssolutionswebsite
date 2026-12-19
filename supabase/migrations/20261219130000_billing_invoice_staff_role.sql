-- New role for billing-only staff (owner decision, 2026-12-19).
-- Kept in its own migration: a new enum value cannot be used in the same
-- transaction that adds it. media_is_staff() does not list this role, so
-- invoice staff get no access to the media library, only to billing.
alter type public.media_role add value if not exists 'invoice_staff';
