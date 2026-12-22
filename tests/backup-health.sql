-- Isolated test in a transaction. A temporary clock and real SQL assertions.
-- Execute after the migration, always with rollback.
begin;
do $test$
declare
  base timestamptz:=date_trunc('day',now())+interval '30 days 10 hours 40 minutes';
  key uuid:=gen_random_uuid();
  state jsonb;
begin
  insert into public.waypoint_backup_events(run_id,started_at,recorded_at,outcome,phase,captured_at,archive_bytes)
  values(gen_random_uuid(),base-interval '24 hours',base-interval '23 hours 58 minutes','verified','complete',base-interval '24 hours',200);
  if waypoint_health.backup_status(base+interval '19 minutes')->>'state'<>'verified' then raise exception 'grace'; end if;
  if waypoint_health.backup_status(base+interval '20 minutes')->>'state'<>'missing' then raise exception 'missing'; end if;
  if waypoint_health.backup_status(base+interval '13 hours')->>'state'<>'stale' then raise exception 'stale'; end if;
  insert into public.waypoint_backup_events(run_id,started_at,recorded_at,outcome,phase)
  values(key,base,base,'started','dispatch');
  if waypoint_health.backup_status(base+interval '4 minutes')->>'state'<>'running' then raise exception 'running'; end if;
  if waypoint_health.backup_status(base+interval '11 minutes')->>'state'<>'unfinished' then raise exception 'unfinished'; end if;
  insert into public.waypoint_backup_events(run_id,started_at,recorded_at,outcome,phase)
  values(key,base,base+interval '1 minute','failed','readback');
  state=waypoint_health.backup_status(base+interval '2 minutes');
  if state->>'state'<>'failed' or state->>'alert'<>'true' or state->>'stale'<>'false' then raise exception 'fresh but failed'; end if;
  insert into public.waypoint_backup_events(run_id,started_at,recorded_at,outcome,phase,captured_at,archive_bytes)
  values(gen_random_uuid(),base+interval '40 minutes',base+interval '41 minutes','verified','complete',base+interval '40 minutes',300);
  state=waypoint_health.backup_status(base+interval '42 minutes');
  if state->>'state'<>'outside_window' or state->>'window_verified'<>'false' then raise exception 'manual'; end if;
  insert into public.waypoint_backup_events(run_id,started_at,recorded_at,outcome,phase,captured_at,archive_bytes)
  values(gen_random_uuid(),base+interval '24 hours',base+interval '24 hours 2 minutes','verified','complete',base+interval '24 hours',300);
  state=waypoint_health.backup_status(base+interval '25 hours');
  if state->>'state'<>'verified' or state->>'alert'<>'false' or state->>'last_failure_phase'<>'readback' then raise exception 'recovery'; end if;
  insert into public.waypoint_backup_events(run_id,started_at,recorded_at,outcome,phase)
  values(gen_random_uuid(),base+interval '26 hours',base+interval '26 hours','disabled','configuration'),
   (gen_random_uuid(),base+interval '27 hours',base+interval '27 hours','skipped','worker');
  if waypoint_health.backup_status(base+interval '26 hours')->>'state'<>'disabled' then raise exception 'disabled'; end if;
  if waypoint_health.backup_status(base+interval '27 hours')->>'state'<>'skipped' then raise exception 'skipped'; end if;
end;
$test$;
select 'all backup health scenarios passed' as result;
rollback;
