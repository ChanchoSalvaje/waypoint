// Durable backoff lives with the failed read, never in the successful snapshot.
const hour = 3600000;
function retryAt(header, now) {
  const value = String(header ?? '').trim();
  if (/^\d+$/.test(value)) return Math.min(8640000000000000, now + Number(value)*1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : 0;
}
function state(message) {
  const match = /\[wd:(\d+):(\d+):(\d+)\]/.exec(message);
  return match ? {strike:+match[1], board:+match[2], provider:+match[3]} :
    {strike:/HTTP 429/.test(message) ? 1 : 0, board:0, provider:0};
}
function backoff(error, previous, now) {
  const prior = state(previous);
  const strike = Math.min(6, prior.strike+1);
  const retry = retryAt(error.retryAfter,now);
  // Repeatedly throttled boards get fewer requests, not a weaker provider
  // cooldown. Existing deadlines and explicit Retry-After are lower bounds.
  const boardHours = strike >= 6 ? 72 : strike === 5 ? 48 : 2**strike;
  const board = Math.max(prior.board, retry, now + boardHours*hour);
  const provider = Math.max(prior.provider, retry, now + Math.min(6, 2**(strike-2))*hour);
  return error.message+' [wd:'+strike+':'+board+':'+provider+']';
}
// Only explicitly enrolled, still paused, never-baselined feeds are eligible.
// Each marker authorizes one attempt, and all trials share a six-hour gap.
function nextTrial(rows, S, now) {
  let last = 0;
  const waiting = [];
  for (const row of rows) {
    const f = row.fields;
    if (f[S.Provider] !== 'Workday') continue;
    const m = /\[wd-trial:(\d{13})\]/.exec(f[S['Pilot Notes']]);
    if (!m || now < +m[1]) continue;
    const attempt = Date.parse(f[S['Last Attempt']]);
    if (attempt >= +m[1]) last = Math.max(last,attempt);
    else if (f[S.Enabled] === false && !f[S['Last Success']] && !f[S['Known Job IDs']] &&
      /HTTP 429/.test(f[S['Last Error']]) && state(f[S['Last Error']]).board <= now &&
      now-attempt >= 6*hour) waiting.push(row);
  }
  return now-last >= 6*hour ? waiting.sort((a,b)=>a.id.localeCompare(b.id))[0] : undefined;
}
module.exports = { state, backoff, nextTrial, retryAt };

// A sitemap can be a moving window. Keep a bounded, most-recent-first memory
// of prior IDs, including nonmatches. The inbox key still guards older keepers.
function recentIds(current, previous=[], limit=95000) {
  const seen=new Set(current);
  const ids=[...seen];
  let size=JSON.stringify(ids).length;
  if(size>limit)throw Error('Board baseline exceeds storage limit; preserve previous snapshot.');
  for(const id of previous||[]){
    if(seen.has(id))continue;
    size+=JSON.stringify(id).length+1;
    if(size>limit)break;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}
// After a repeated rate limit, give recovering feeds additional breathing room.
// The provider and per-board cooldowns remain absolute lower bounds.
function recoveryGap(rows, S) {
  return rows.some(r=>state(r.fields[S['Last Error']]).strike>=2) ? 30000 : 8000;
}
module.exports.recentIds=recentIds;
module.exports.recoveryGap=recoveryGap;

// Persistently throttled tenants need an isolated recovery opportunity. Use
// only an ordinary scheduled cycle after both absolute deadlines and a
// verified provider quiet interval. If several qualify, choose the oldest
// attempt. A new rate limit still stops all subsequent Workday reads.
function requiresIsolation(row, S) {
  return row.fields[S.Provider]==='Workday' && row.fields[S.Enabled] === true &&
    state(row.fields[S['Last Error']]).strike >= 6;
}
function isolatedRecovery(rows, S, now) {
  const wd=rows.filter(r=>r.fields[S.Provider]==='Workday');
  const last=Math.max(0,...wd.map(r=>Date.parse(r.fields[S['Last Attempt']])||0));
  const provider=Math.max(0,...wd.map(r=>state(r.fields[S['Last Error']]).provider));
  if (!last || now-last<30*60000 || provider>now) return undefined;
  return wd.filter(r=>requiresIsolation(r,S) && state(r.fields[S['Last Error']]).board<=now)
    .sort((a,b)=>(a.fields[S['Last Attempt']]||'').localeCompare(b.fields[S['Last Attempt']]||'') ||
      a.id.localeCompare(b.id))[0];
}
function registryCoverage(rows, S) {
  const enabled=rows.filter(r=>r.fields[S.Enabled]===true);
  const paused=rows.filter(r=>r.fields[S.Enabled]!==true);
  const workday=rows.filter(r=>r.fields[S.Provider]==='Workday');
  return {registered:rows.length, enabled:enabled.length, paused:paused.length,
    pausedRateLimited:paused.filter(r=>/HTTP 429/.test(r.fields[S['Last Error']]||'')).length,
    workdayRegistered:workday.length, workdayEnabled:workday.filter(r=>r.fields[S.Enabled]===true).length};
}
module.exports.requiresIsolation=requiresIsolation;
module.exports.isolatedRecovery=isolatedRecovery;
module.exports.registryCoverage=registryCoverage;
