-- Phase 0 (lead) authorization fixes — local Postgres validation.
-- Requires all media migrations through 20261218120000_media_authz_service_context_fix.sql
-- and the test_helpers schema created by scripts/test-supabase-phase5-local-pg.ts.

-- A plain login role used to change session_user (SET SESSION AUTHORIZATION).
do $$ begin
  create role phase0_probe nologin;
exception when duplicate_object then null;
end $$;
grant execute on function public.media_is_service_context() to phase0_probe;

do $$
declare
  editor1 uuid := '77777777-7777-7777-7777-777777777701';
  viewer1 uuid := '77777777-7777-7777-7777-777777777702';
  ok boolean;
  reg public.media_assets;
begin
  insert into auth.users (id, email) values
    (editor1, 'phase0editor@example.test'),
    (viewer1, 'phase0viewer@example.test')
  on conflict (id) do nothing;
  insert into public.media_users (id, email, display_name, is_active) values
    (editor1, 'phase0editor@example.test', 'Phase0 Editor', true),
    (viewer1, 'phase0viewer@example.test', 'Phase0 Viewer', true)
  on conflict (id) do update set is_active = true, archived_at = null;
  insert into public.media_user_roles (user_id, role, assigned_by) values
    (editor1, 'editor', editor1),
    (viewer1, 'viewer', editor1)
  on conflict (user_id, role) do update set revoked_at = null;

  -- ── C2-1: superuser maintenance session with no JWT is service context ──
  perform test_helpers.set_auth(null);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
  if not public.media_is_service_context() then
    raise exception 'FAIL: postgres maintenance session should be service context';
  end if;
  raise notice 'PASS: phase0_superuser_maintenance_is_service';

  -- ── C2-2: postgres session acting as `authenticated` with no sub is NOT ──
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  if public.media_is_service_context() then
    raise exception 'FAIL: authenticated claim without sub must not be service context';
  end if;
  perform set_config('request.jwt.claim.role', 'anon', true);
  if public.media_is_service_context() then
    raise exception 'FAIL: anon claim must not be service context';
  end if;
  perform set_config('request.jwt.claim.role', '', true);
  raise notice 'PASS: phase0_anon_or_authenticated_claim_not_service';

  -- ── C2-3: modern PostgREST JSON claims with service_role are honoured ────
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  if not public.media_is_service_context() then
    raise exception 'FAIL: request.jwt.claims service_role should be service context';
  end if;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  if public.media_is_service_context() then
    raise exception 'FAIL: request.jwt.claims anon must not be service context';
  end if;
  perform set_config('request.jwt.claims', 'not-json', true);
  if public.media_is_service_context() then
    raise exception 'FAIL: malformed claims must not be service context';
  end if;
  perform set_config('request.jwt.claims', '', true);
  raise notice 'PASS: phase0_jwt_claims_json_handled';

  -- ── H2-1: editor can register a gallery asset without service impersonation
  perform test_helpers.set_auth(editor1);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select * into reg from public.media_gallery_register_asset(
    'bcs-default', 'phase0_asset_1', 'p0.jpg', 'p0.jpg', 'image/jpeg', 'image',
    'phase0checksum000001', 1234, 'local-vault',
    'workspaces/bcs-default/originals/phase0checksum000001_p0.jpg'
  );
  if current_setting('request.jwt.claim.role', true) <> 'authenticated' then
    reset role;
    raise exception 'FAIL: register_asset must not change request.jwt.claim.role';
  end if;
  reset role;
  if reg.external_id is distinct from 'phase0_asset_1' or reg.created_by is distinct from editor1 then
    raise exception 'FAIL: editor register_asset returned wrong row';
  end if;
  raise notice 'PASS: phase0_editor_register_asset_no_impersonation';

  -- ── H2-2: derivative registration works for the editor too ───────────────
  set local role authenticated;
  perform public.media_gallery_register_derivative(
    'phase0_asset_1', 'thumbnail', 400, 'local-vault',
    'workspaces/bcs-default/derivatives/phase0_400.webp', 'image/webp', 100, null
  );
  if current_setting('request.jwt.claim.role', true) <> 'authenticated' then
    reset role;
    raise exception 'FAIL: register_derivative must not change request.jwt.claim.role';
  end if;
  reset role;
  raise notice 'PASS: phase0_editor_register_derivative_no_impersonation';

  -- ── H2-3: viewer cannot register an asset ────────────────────────────────
  perform test_helpers.set_auth(viewer1);
  set local role authenticated;
  begin
    perform public.media_gallery_register_asset(
      'bcs-default', 'phase0_asset_viewer', 'v.jpg', 'v.jpg', 'image/jpeg', 'image',
      'phase0checksum000002', 1234, 'local-vault',
      'workspaces/bcs-default/originals/phase0checksum000002_v.jpg'
    );
    reset role;
    raise exception 'FAIL: viewer register_asset should be denied';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  reset role;
  raise notice 'PASS: phase0_viewer_register_asset_denied';

  -- ── H2-4: the new flag does not let an editor INSERT assets directly ─────
  perform test_helpers.set_auth(editor1);
  set local role authenticated;
  begin
    insert into public.media_assets (
      external_id, workspace_id, filename, original_filename, file_type, media_kind,
      checksum, file_size_bytes, storage_bucket, storage_object_key, source_system
    ) values (
      'phase0_direct', 'bcs-default', 'd.jpg', 'd.jpg', 'image/jpeg', 'image',
      'phase0checksum000003', 1, 'local-vault',
      'workspaces/bcs-default/originals/d.jpg', 'manual'
    );
    reset role;
    raise exception 'FAIL: editor direct insert into media_assets should be denied';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  reset role;
  raise notice 'PASS: phase0_editor_direct_asset_insert_denied';

  -- ── H2-5: external_id from another workspace is refused, not returned ────
  perform test_helpers.set_auth(null);
  perform set_config('request.jwt.claim.role', '', true);
  insert into public.media_assets (
    external_id, workspace_id, filename, original_filename, file_type, media_kind,
    checksum, file_size_bytes, storage_bucket, storage_object_key, source_system
  ) values (
    'phase0_other_ws', 'other-workspace', 'o.jpg', 'o.jpg', 'image/jpeg', 'image',
    'phase0checksum000004', 1, 'local-vault',
    'workspaces/other-workspace/originals/o.jpg', 'manual'
  ) on conflict (external_id) do nothing;

  perform test_helpers.set_auth(editor1);
  set local role authenticated;
  begin
    perform public.media_gallery_register_asset(
      'bcs-default', 'phase0_other_ws', 'x.jpg', 'x.jpg', 'image/jpeg', 'image',
      'phase0checksum000005', 1, 'local-vault',
      'workspaces/bcs-default/originals/phase0checksum000005_x.jpg'
    );
    reset role;
    raise exception 'FAIL: cross-workspace external_id collision should be refused';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  reset role;
  raise notice 'PASS: phase0_cross_workspace_external_id_refused';

  perform test_helpers.set_auth(null);
end $$;

-- ── C2-4: a non-postgres session with no JWT is NOT service context ───────
-- (The bug: inside SECURITY DEFINER, current_user is always the owner.)
set session authorization phase0_probe;
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claim.role', '', false);
do $$
begin
  if public.media_is_service_context() then
    raise exception 'FAIL: non-postgres session without JWT must not be service context';
  end if;
  raise notice 'PASS: phase0_non_postgres_session_not_service';
end $$;
reset session authorization;

do $$ begin raise notice 'PASS: all_phase0_authz_fix_assertions'; end $$;
