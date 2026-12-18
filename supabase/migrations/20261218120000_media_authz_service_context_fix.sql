-- Phase 0 (lead) — authorization corrections (additive; does not edit prior migrations)
--
-- C2  media_is_service_context(): inside a SECURITY DEFINER function
--     `current_user` is the function OWNER (postgres), so the old
--     `current_user in ('postgres', ...)` branch made every caller without a
--     JWT `sub` (e.g. the anon role) count as "service". Only `session_user`
--     reflects who actually connected. Also accept the modern PostgREST GUC
--     `request.jwt.claims` (JSON) in addition to the legacy
--     `request.jwt.claim.role`, so genuine service_role API calls keep working.
--
-- H2  Gallery RPCs no longer impersonate service_role with
--     set_config('request.jwt.claim.role', 'service_role'). Asset registration
--     uses a dedicated mutation flag that the media_assets trigger accepts only
--     for editors/admins/owners, and derivative registration needs no bypass at
--     all (the definer function already writes as the table owner).
--     Registration also refuses an external_id that belongs to another
--     workspace instead of returning that workspace's row.

-- ── C2 ─────────────────────────────────────────────────────────────────────
create or replace function public.media_is_service_context()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  legacy_role text := nullif(current_setting('request.jwt.claim.role', true), '');
  claims_raw text := nullif(current_setting('request.jwt.claims', true), '');
  claims_role text;
begin
  if legacy_role = 'service_role' then
    return true;
  end if;

  if claims_raw is not null then
    begin
      claims_role := claims_raw::jsonb ->> 'role';
    exception when others then
      -- Malformed claims: fail closed.
      return false;
    end;
    if claims_role = 'service_role' then
      return true;
    end if;
  end if;

  -- Local/superuser maintenance (seed scripts, migrations) when no end-user
  -- JWT is present at all. session_user is the role that actually connected;
  -- it is NOT changed by SECURITY DEFINER (current_user is).
  if auth.uid() is null
     and session_user in ('postgres', 'supabase_admin')
     and legacy_role is null
     and claims_raw is null
  then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.media_is_service_context() from public;

-- ── H2: new flag for gallery asset registration ────────────────────────────
create or replace function public.media_set_mutation_flag(p_flag text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_flag not in (
    'editor_metadata',
    'profile_display_name',
    'review_mutation',
    'user_admin_update',
    'role_admin_update',
    'publication_mutation',
    'gallery_mutation',
    'gallery_asset_register'
  ) then
    raise exception 'invalid mutation flag' using errcode = '22023';
  end if;
  perform set_config('media.mutation_flag', p_flag, true);
end;
$$;

revoke all on function public.media_set_mutation_flag(text) from public;

create or replace function public.media_enforce_assets_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  flag text := public.media_mutation_flag();
begin
  if public.media_is_service_context() or public.media_is_owner_or_admin() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  -- Editor metadata RPC: editors, admins, owners may write
  if tg_op = 'UPDATE' and flag = 'editor_metadata' then
    if public.media_has_role('editor'::public.media_role)
       or public.media_has_role('administrator'::public.media_role)
       or public.media_has_role('owner'::public.media_role) then
      return new;
    end if;
  end if;

  -- Review mutation: reviewers, admins, and owners may update review_status
  if tg_op = 'UPDATE' and flag = 'review_mutation' then
    if public.media_has_role('reviewer'::public.media_role)
       or public.media_has_role('administrator'::public.media_role)
       or public.media_has_role('owner'::public.media_role) then
      return new;
    end if;
  end if;

  -- Gallery upload registration RPC: editors may insert (or touch on conflict)
  if tg_op in ('INSERT', 'UPDATE') and flag = 'gallery_asset_register' then
    if public.media_has_role('editor'::public.media_role)
       or public.media_has_role('administrator'::public.media_role)
       or public.media_has_role('owner'::public.media_role) then
      return new;
    end if;
  end if;

  raise exception 'permission denied for media_assets' using errcode = '42501';
end;
$$;

revoke all on function public.media_enforce_assets_mutation() from public;

-- ── H2: register_asset without service_role impersonation ──────────────────
create or replace function public.media_gallery_register_asset(
  p_workspace_id text,
  p_external_id text,
  p_filename text,
  p_original_filename text,
  p_file_type text,
  p_media_kind text,
  p_checksum text,
  p_file_size_bytes bigint,
  p_storage_bucket text,
  p_storage_object_key text,
  p_width integer default null,
  p_height integer default null,
  p_orientation text default 'unknown',
  p_display_title text default null
)
returns public.media_assets
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.media_gallery_require_can_edit();
  workspace text := coalesce(nullif(trim(p_workspace_id), ''), 'bcs-default');
  row public.media_assets;
begin
  perform public.media_gallery_ensure_own_membership(workspace);
  perform public.media_gallery_require_member(workspace);

  if p_media_kind not in ('image', 'video') then
    raise exception 'unsupported media kind' using errcode = '22023';
  end if;
  if p_checksum is null or length(trim(p_checksum)) < 16 then
    raise exception 'checksum required' using errcode = '22023';
  end if;
  if p_storage_bucket is null
    or p_storage_bucket not in ('media-originals', 'local-vault')
  then
    raise exception 'invalid storage bucket for gallery original'
      using errcode = '22023';
  end if;
  if p_storage_object_key is null
    or p_storage_object_key ~ '^(/|[A-Za-z]:)'
    or p_storage_object_key ~* '(https?:|X-Amz-Signature|signedUrl)'
  then
    raise exception 'invalid storage object key' using errcode = '22023';
  end if;
  if p_storage_object_key !~ ('^workspaces/' || workspace || '/originals/') then
    raise exception 'storage object key must be workspace-scoped'
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.media_assets a
    where a.workspace_id = workspace
      and a.checksum = p_checksum
      and a.archived_at is null
  ) then
    raise exception 'exact duplicate checksum already present'
      using errcode = '23505';
  end if;

  -- Never hand back (or touch) another workspace's asset on id collision.
  if exists (
    select 1 from public.media_assets a
    where a.external_id = p_external_id
      and a.workspace_id is distinct from workspace
  ) then
    raise exception 'external id already used in another workspace'
      using errcode = '23505';
  end if;

  perform public.media_set_mutation_flag('gallery_asset_register');

  insert into public.media_assets (
    external_id, workspace_id, filename, original_filename, file_type, media_kind,
    checksum, file_size_bytes, storage_bucket, storage_object_key,
    width, height, orientation, display_title, source_system, created_by,
    review_status
  ) values (
    p_external_id, workspace, p_filename, p_original_filename, p_file_type, p_media_kind,
    p_checksum, p_file_size_bytes, p_storage_bucket, p_storage_object_key,
    p_width, p_height, coalesce(p_orientation, 'unknown'),
    coalesce(nullif(trim(p_display_title), ''), p_original_filename),
    'manual', actor, 'none'
  )
  on conflict (external_id) do update
    set updated_at = now()
    where public.media_assets.workspace_id = excluded.workspace_id
  returning * into row;

  if row.id is null then
    raise exception 'external id already used in another workspace'
      using errcode = '23505';
  end if;

  perform public.media_set_mutation_flag('gallery_mutation');
  perform public.media_gallery_append_event(
    workspace, actor, 'asset_uploaded', row.external_id, null,
    jsonb_build_object(
      'media_kind', p_media_kind,
      'bytes', p_file_size_bytes,
      'storage_bucket', p_storage_bucket
    )
  );
  perform public.media_audit_write(
    'gallery_asset_uploaded', 'media_asset', row.external_id, true,
    jsonb_build_object(
      'workspace_id', workspace,
      'storage_bucket', p_storage_bucket
    )
  );
  return row;
end;
$$;

revoke all on function public.media_gallery_register_asset(text, text, text, text, text, text, text, bigint, text, text, integer, integer, text, text) from public;
grant execute on function public.media_gallery_register_asset(text, text, text, text, text, text, text, bigint, text, text, integer, integer, text, text) to authenticated;

-- ── H2: register_derivative without service_role impersonation ─────────────
create or replace function public.media_gallery_register_derivative(
  p_asset_external_id text,
  p_kind text,
  p_size_px integer,
  p_storage_bucket text,
  p_object_key text,
  p_content_type text,
  p_bytes bigint default null,
  p_checksum text default null
)
returns public.media_asset_derivatives
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.media_gallery_require_can_edit();
  asset public.media_assets;
  der public.media_asset_derivatives;
begin
  select * into asset from public.media_assets where external_id = p_asset_external_id;
  if not found then
    raise exception 'asset not found' using errcode = 'P0002';
  end if;
  perform public.media_gallery_require_member(asset.workspace_id);
  if p_object_key like 'originals/%' then
    raise exception 'derivatives cannot use originals path' using errcode = '22023';
  end if;

  insert into public.media_asset_derivatives (
    asset_id, kind, size_px, storage_bucket, object_key, content_type, bytes, checksum
  ) values (
    asset.id, p_kind, p_size_px, p_storage_bucket, p_object_key, p_content_type, p_bytes, p_checksum
  )
  on conflict (asset_id, kind, size_px) do update
    set object_key = excluded.object_key,
        content_type = excluded.content_type,
        bytes = excluded.bytes,
        checksum = excluded.checksum
  returning * into der;
  return der;
end;
$$;

revoke all on function public.media_gallery_register_derivative(text, text, integer, text, text, text, bigint, text) from public;
grant execute on function public.media_gallery_register_derivative(text, text, integer, text, text, text, bigint, text) to authenticated;
