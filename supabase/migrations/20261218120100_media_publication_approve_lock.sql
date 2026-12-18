-- Phase 0 (lead) — serialize publication approvals per (workspace, asset, target).
-- Two jobs for the same asset + target approved at the same moment both read
-- max(approval_version) and insert the same version, failing the unique
-- constraint. A transaction-scoped advisory lock taken before the lookup
-- makes the second approval reuse (or version after) the first one.
-- Body is otherwise identical to 20260725220001_media_phase6_publication_rpcs.sql.

create or replace function public.media_approve_publication(p_job_id uuid)
returns public.media_publication_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := public.media_publication_require_can_approve();
  job public.media_publication_jobs;
  prev text;
  asset_rev integer;
  approval public.media_publication_approvals;
  next_version integer;
begin
  select * into job from public.media_publication_jobs where id = p_job_id for update;
  if not found then
    raise exception 'publication job not found' using errcode = 'P0002';
  perform pg_advisory_xact_lock(
    hashtextextended(
      'media_publication_approval:' || job.workspace_id || ':' ||
      job.asset_external_id || ':' || job.target,
      0
    )
  );
  end if;
  if not public.media_publication_can_transition(job.status, 'approved') then
    raise exception 'invalid transition % → approved', job.status
      using errcode = '22023';
  end if;
  if public.media_publication_asset_privacy_blocked(job.asset_external_id) then
    raise exception 'privacy-blocked assets cannot be approved for publication'
      using errcode = '42501';
  end if;

  select a.revision into asset_rev
  from public.media_assets a
  where a.external_id = job.asset_external_id and a.archived_at is null;

  select * into approval
  from public.media_publication_approvals ap
  where ap.workspace_id = job.workspace_id
    and ap.asset_external_id = job.asset_external_id
    and ap.target = job.target
    and ap.revoked_at is null
    and (ap.expires_at is null or ap.expires_at > now())
    and ap.asset_revision = asset_rev
  order by ap.approval_version desc
  limit 1;

  if not found then
    select coalesce(max(approval_version), 0) + 1 into next_version
    from public.media_publication_approvals
    where workspace_id = job.workspace_id
      and asset_external_id = job.asset_external_id
      and target = job.target;

    perform public.media_set_mutation_flag('publication_mutation');
    insert into public.media_publication_approvals (
      workspace_id, asset_external_id, asset_revision, derivative_id,
      target, approval_version, approved_by, note
    ) values (
      job.workspace_id, job.asset_external_id, asset_rev, job.derivative_id,
      job.target, next_version, actor,
      'Phase 6 publication approval'
    )
    returning * into approval;
  end if;

  prev := job.status;
  perform public.media_set_mutation_flag('publication_mutation');
  update public.media_publication_jobs
  set
    status = 'approved',
    approval_id = approval.id::text,
    approval_version = approval.approval_version,
    asset_revision = asset_rev,
    reviewed_by = actor,
    updated_at = now()
  where id = job.id
  returning * into job;

  perform public.media_publication_append_event(
    job.id, actor, 'approved', prev, 'approved', job.target,
    jsonb_build_object('approval_id', approval.id)
  );
  perform public.media_audit_write(
    'publication_approved',
    'publication_job',
    job.id::text,
    true,
    jsonb_build_object('target', job.target, 'approval_id', approval.id)
  );
  return job;
end;
$$;

revoke all on function public.media_approve_publication(uuid) from public;
grant execute on function public.media_approve_publication(uuid) to authenticated;

