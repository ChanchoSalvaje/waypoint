-- Apply atomically. This table contains operational evidence only, never
-- credentials, tickets, object keys, raw errors, or record contents.
create table public.waypoint_backup_events (
  run_id uuid not null,
  started_at timestamptz not null check (isfinite(started_at)),
  outcome text not null check (outcome in ('started','verified','failed','disabled','skipped')),
  phase text not null check (phase in ('dispatch','configuration','worker','ledger','inventory',
    'prior','export','seal','limits','upload','readback','receipt','retention','complete','import')),
  captured_at timestamptz,
  archive_bytes integer,
  transfer_bytes bigint check (transfer_bytes>=0),
  remaining_bytes bigint check (remaining_bytes>=0),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(run_id,outcome),
  check (case when outcome='verified' then
    captured_at is not null and isfinite(captured_at) and captured_at>=started_at-interval '10 seconds'
    and captured_at<=recorded_at+interval '10 seconds'
    and archive_bytes is not null and archive_bytes between 37 and 26214400 and phase in ('complete','import')
    else captured_at is null and archive_bytes is null end)
);
create index waypoint_backup_events_by_start on public.waypoint_backup_events(started_at desc);
alter table public.waypoint_backup_events enable row level security;
revoke all on public.waypoint_backup_events from public, anon, authenticated, service_role;
grant select,insert on public.waypoint_backup_events to service_role;

-- Use a parameterized clock to test missed, late and stale copies without waiting.
create or replace function waypoint_health.backup_status(as_of timestamptz default now())
returns jsonb language sql stable security invoker set search_path='pg_catalog'
as $$
with local_time as (
 select as_of at time zone 'America/Phoenix' as az
), due as (
 select (((az - interval '4 hours')::date + time '03:40') at time zone 'America/Phoenix') as slot from local_time
), attempts as (
 select distinct on(run_id) * from public.waypoint_backup_events
 where recorded_at<=as_of
 order by run_id,(outcome<>'started') desc,recorded_at desc
), latest as (
 select * from attempts order by started_at desc,recorded_at desc limit 1
), good as (
 select * from attempts where outcome='verified' and captured_at<=as_of
 order by captured_at desc limit 1
), bad as (
 select * from attempts where outcome in ('failed','disabled','skipped')
 order by started_at desc limit 1
), facts as (
 select d.slot,l.started_at,l.outcome,l.phase,g.captured_at,g.archive_bytes,g.remaining_bytes,
   b.started_at as failure_at,b.phase as failure_phase,
   exists(select from attempts where outcome='verified' and phase<>'import' and started_at>=d.slot
     and started_at<d.slot+interval '20 minutes' and captured_at between d.slot and as_of) as slot_verified
 from due d left join latest l on true left join good g on true left join bad b on true
), assessed as (
 select *,case
   when started_at>as_of or (outcome='verified' and
      not exists(select from latest where latest.captured_at<=as_of)) then 'invalid'
   when outcome in ('failed','disabled','skipped') then outcome
   when outcome='started' and as_of-started_at>=interval '10 minutes' then 'unfinished'
   when failure_at is not null and (captured_at is null or failure_at>captured_at) then 'failed'
   when captured_at is not null and as_of-captured_at>interval '36 hours' then 'stale'
   when outcome='started' then 'running'
   when captured_at is null or captured_at<slot then 'missing'
   when not slot_verified then 'outside_window'
   else 'verified' end as state
 from facts
)
select jsonb_build_object('state',state,'alert',state not in ('verified','running'),
 'due_at',slot,'window_verified',slot_verified,'last_attempt_at',started_at,
 'last_attempt',outcome,'phase',phase,'last_verified_at',captured_at,
 'last_failure_at',failure_at,'last_failure_phase',failure_phase,
 'archive_bytes',archive_bytes,'remaining_bytes',remaining_bytes,
 'stale',coalesce(as_of-captured_at>interval '36 hours',true)) from assessed
$$;
revoke all on function waypoint_health.backup_status(timestamptz) from public, anon, authenticated, service_role;

-- Keep the original implementation and its access restrictions intact.
alter function waypoint_health.monitor(timestamptz) rename to monitor_pipeline;
create function waypoint_health.monitor(since_time timestamptz default (now()-interval '2 hours'))
returns jsonb language sql stable security invoker set search_path='pg_catalog'
as $$
  select waypoint_health.monitor_pipeline(since_time)
      || jsonb_build_object('backup',waypoint_health.backup_status())
$$;
revoke all on function waypoint_health.monitor(timestamptz) from public, anon, authenticated, service_role;
