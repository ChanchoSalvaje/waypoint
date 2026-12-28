const { schema, list, write, json } = require('./lib/airtable');
const { fetchBoard, planCandidates } = require('./lib/boards');
const pacing = require('./lib/workday-pacing');
const MAX_BOARDS = 75, READ_BATCH = 3;
const S = schema.sourceFields, L = schema.leadFields, R = schema.runFields;
function createHandler(deps = {}) {
 const readList = deps.list || list, save = deps.write || write, readBoard = deps.fetchBoard || fetchBoard;
 const clock = deps.clock || (() => new Date());
 async function verify(table, rows) {
   if (!rows.length) return;
   const actual = await readList(table, { filterByFormula: 'OR(' + rows.map(r => `RECORD_ID()='${r.id}'`).join(',') + ')' });
   for (const expected of rows) {
     const row = actual.find(r => r.id === expected.id);
     if (!row || Object.entries(expected.fields).some(([key,value]) => JSON.stringify(row.fields[key] ?? '') !== JSON.stringify(value))) throw new Error('Readback mismatch; reconcile before retrying.');
   }
 }
 return async event => {
  // This background URL also remains behind the unchanged site-wide password gate.
  let invocation; try { invocation = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Invalid invocation.' }); }
  if (!invocation.next_run || !Number.isFinite(Date.parse(invocation.next_run))) return json(405, { error: 'Scheduled invocation only.' });
  const now = clock().toISOString(), runKey = `employer-collector:${now.slice(0,13)}:00Z`;
  let receipt;
  try {
    const priorRuns = await readList(schema.runs, { filterByFormula: "{Workflow}='employer-collector'" });
    if (priorRuns.some(r => r.fields[R['Run Key']] === runKey || r.fields[R.Status] === 'Running')) return json(202, { skipped: true, reason: 'Existing slot or unresolved collector run.', runKey });
    receipt = (await save(schema.runs, [{ fields: { [R['Run Key']]: runKey, [R.Workflow]: 'employer-collector', [R['Started At']]: now, [R.Status]: 'Running' } }]))[0];
    const owners = await readList(schema.runs, { filterByFormula: `{Run Key}='${runKey}'` });
    if (owners.length !== 1 || owners[0].id !== receipt.id) throw new Error('Overlapping collector receipts; reconcile ownership before retrying.');
    const sources = await readList(schema.sources);
    const boards = sources.filter(r => r.fields[S.Enabled] === true);
    const registry = pacing.registryCoverage(sources,S);
    const inbox = await readList(schema.leads, { 'fields[]': [L['Source Key']] }), keys = new Set(inbox.map(r => r.fields[L['Source Key']]));
    let read = 0, written = 0, failures = [], baselines = 0, completed = 0;
    // Parallelize only the independent public reads. Serialize inbox checks,
    // verified writes and baseline advances to preserve deduplication.
    if (boards.length > MAX_BOARDS) throw new Error('Collector capacity exceeded (' + MAX_BOARDS + ' boards).');
    const deadline = Date.now() + 12 * 60 * 1000;
    // Prioritize overdue feeds so a slow board cannot starve the rest.
    boards.sort((a,b) => (a.fields[S['Last Attempt']] || '').localeCompare(b.fields[S['Last Attempt']] || ''));
    const wd = r => r.fields[S.Provider] === 'Workday';
    const other = boards.filter(r=>!wd(r)), workday = boards.filter(wd);
    const trial = pacing.nextTrial(sources,S,+clock());
    const batches = [];
    for (let i=0; i<other.length; i+=READ_BATCH) batches.push(other.slice(i,i+READ_BATCH));
    // Drain ordinary batches independently of provider-specific cooldowns.
    // Give a rate-limited tenant a quiet recovery window after other feeds.
    // Absolute provider and tenant deadlines still gate every request.
    const recovering = row => pacing.state(row.fields[S['Last Error']]).strike >= 2;
    // A single previous 429 is enough to prioritize unaffected boards.
    // Never infer that the provider-wide cooldown is tenant scoped.
    const strike = row => pacing.state(row.fields[S['Last Error']]).strike;
    workday.sort((a,b)=>strike(a)-strike(b));
    const isolated = pacing.isolatedRecovery(sources,S,+clock());
    if (isolated) batches.push([isolated]);
    const requiresIsolation = row => pacing.requiresIsolation(row,S);
    for (const row of workday) if(row!==isolated && !requiresIsolation(row)) batches.push([row]);
    if (trial) batches.push([trial]);
    const cooldown = r => pacing.state(r.fields[S['Last Error']]);
    let blockedUntil = Math.max(0,...sources.filter(wd).map(r=>cooldown(r).provider));
    let lastEnd = 0, clean = true, chronicAttempted = false;
    const gap=pacing.recoveryGap(workday,S);
    const policy = {version:5, isolatedRecovery:isolated ? isolated.id : null, gapMs:gap, limitedWindows:[], active:workday.length, attempted:0, deferred:0, chronicAttempts:0, trial:null};
    for(const row of workday.filter(r=>requiresIsolation(r)&&r!==isolated)) {
      clean = false; policy.deferred++;
      const until=Math.max(blockedUntil,cooldown(row).board);
      failures.push(row.fields[S.Company]+': Workday isolated recovery deferred'+(until>+clock()?' until '+new Date(until).toISOString():' pending 30-minute quiet interval'));
    }
    const wait = deps.sleep || (ms=>new Promise(resolve=>setTimeout(resolve,ms)));
    for (const batch of batches) {
      if (Date.now() > deadline) { failures.push("Runtime budget reached. Remaining boards were not checked."); break; }
      const first = batch[0], probing = first === trial;
      if (wd(first)) {
        const until = Math.max(blockedUntil,cooldown(first).board);
        if (probing && (!clean || chronicAttempted || !workday.length || until > +clock())) continue;
        // At most one strongly rate-limited tenant gets a recovery read per
        // scheduled cycle; do not combine it with a paused diagnostic trial.
        const chronic = !probing && strike(first)>=4;
        if (chronic && chronicAttempted) {
          clean = false; policy.deferred++;
          failures.push(first.fields[S.Company]+': Workday recovery deferred; another persistent throttle was addressed this cycle.');
          continue;
        }
        // When repeated throttling outlasts the standard quiet window, put
        // the recovery read last and give it three uninterrupted minutes.
        // A cooldown ending inside that wait must still be checked afterwards.
        const quiet = cooldown(first).strike >= 4 ? 180000 : recovering(first) ? 90000 : gap;
        const readyAt = lastEnd ? lastEnd + quiet : 0;
        const canWait = !probing && recovering(first) && until <= readyAt && blockedUntil <= +clock();
        if (until > +clock() && !canWait) {
          clean = false; policy.deferred++;
          failures.push(first.fields[S.Company]+': Workday cooldown until '+new Date(until).toISOString());
          continue;
        }
        const delay = readyAt - +clock();
        if (Date.now() + Math.max(0,delay) + 20000 > deadline) {
          failures.push('Workday runtime budget reached; remaining reads deferred.');
          break;
        }
        if (delay > 0) await wait(delay);
        if (until > +clock()) {
          clean = false; policy.deferred++;
          failures.push(first.fields[S.Company]+': Workday cooldown until '+new Date(until).toISOString());
          continue;
        }
        if (recovering(first)) policy.recoveryQuietMs = quiet;
        if (probing) policy.trial = {source:first.id, result:'pending'};
        else { policy.attempted++; if (chronic) { chronicAttempted = true; policy.chronicAttempts++; } }
      }
      const results = await Promise.allSettled(batch.map(async ({id,fields:f}) => {
        const attempt = {id, fields:{[S['Last Attempt']]:clock().toISOString()}};
        if (probing) attempt.expectedFields = Object.fromEntries(
          ['Enabled','Last Attempt','Last Error','Pilot Notes','Board','Provider'].map(k=>[S[k],f[S[k]]]));
        await save(schema.sources, [attempt], 'PATCH');
        return readBoard(f[S.Provider],f[S.Board]);
      }));
      for (const [index,result] of results.entries()) {
        const row = batch[index], f = row.fields;
        try {
          if (result.status === 'rejected') throw result.reason;
          const jobs = result.value;
          const skipped = wd(row) && jobs.rejectedListings;
          if (skipped && (probing || !f[S['Known Job IDs']]))
            throw Error('Incomplete Workday baseline: '+skipped+' rejected listings.');
          if (probing) {
            // A trial is diagnostic only. Leave the feed disabled and preserve all baselines.
            policy.trial = {source:row.id, result:'parsed', jobs:jobs.length};
            continue;
          }
          read += jobs.length;
          const prior = f[S['Known Job IDs']] ? JSON.parse(f[S['Known Job IDs']]) : null;
          if (prior != null && (!Array.isArray(prior) || prior.some(x => typeof x !== 'string'))) throw new Error('Invalid stored baseline.');
          const candidates = planCandidates(jobs, prior == null ? null : new Set(prior), keys);
          if (prior == null) baselines++;
          if (candidates.length > 50) throw new Error('More than 50 new matching postings; preserve baseline for review instead of flooding the queue.');
          const entries = candidates.map(j => ({ fields: { [L['Source Key']]: j.key, [L.Company]: f[S.Company], [L.Role]: j.title, [L.Location]: j.location, [L['Posting URL']]: j.url, [L['Apply URL']]: j.apply, [L['Posting Text']]: j.text.slice(0, 95000), [L['First Seen At']]: clock().toISOString(), ...(j.timestamp ? { [L['Employer Timestamp']]: j.timestamp } : {}), [L['Timestamp Kind']]: j.timestampKind, [L.State]: 'New', [L['Review Notes']]: 'Unseen since last successful board scan. Newly observed does not prove newly created. Awaiting qualification.' } }));
          if (entries.length) {
            const saved = await save(schema.leads, entries);
            if(saved.length !== entries.length || saved.some(r=>!r.id)) throw new Error('Incomplete candidate write response; reconcile before retrying.');
            await verify(schema.leads, saved.map((r,i)=>({id:r.id,fields:entries[i].fields})));
          }
          candidates.forEach(j => keys.add(j.key)); written += entries.length;
          // Keep all last-good fields unchanged on partial parsing. The verified
          // inbox keys prevent replays when a complete snapshot returns.
          if (skipped) throw Error('Partial Workday feed: '+skipped+' rejected listings; '+jobs.length+' valid.');
          const ids = jobs.map(j=>j.id);
          const snapshot = JSON.stringify(wd(row) ? pacing.recentIds(ids,prior) : ids);
          if(wd(row) && jobs.length===100) policy.limitedWindows.push(row.id);
          if (snapshot.length > 95000) throw new Error('Board baseline exceeds storage limit; split coverage before enabling.');
          const sourceUpdate = { id: row.id, fields: { [S['Last Success']]: clock().toISOString(), [S['Last Error']]: '', [S['Jobs Seen']]: jobs.length, [S['Known Job IDs']]: snapshot } };
          await save(schema.sources, [sourceUpdate], 'PATCH');
          await verify(schema.sources, [sourceUpdate]); completed++;
        } catch (err) {
          if (wd(row)) clean = false;
          let reason = err.message;
          if (wd(row) && (err.status === 429 || err.retryAfter)) {
            reason = pacing.backoff(err,f[S['Last Error']],+clock());
            blockedUntil = Math.max(blockedUntil,pacing.state(reason).provider);
          }
          if (probing) policy.trial.result = 'failed';
          failures.push(f[S.Company]+': '+reason);
          if (err.statusCode !== 409) {
            const update = {id:row.id,fields:{[S['Last Error']]:reason}};
            await save(schema.sources,[update],'PATCH');
            if (wd(row)) await verify(schema.sources,[update]);
          }
        } finally {
          if (wd(row)) lastEnd = +clock();
        }
      }
    }
    const finished = { id: receipt.id, fields: { [R['Finished At']]: clock().toISOString(), [R.Status]: failures.length ? 'Partial' : 'Success', [R['Items Read']]: read, [R['Items Written']]: written, [R.Details]: JSON.stringify({ boards: boards.length, completed, baselines, failures, registry, workday:policy, coordination: 'Read-before-write; not an atomic lock.', capacity: MAX_BOARDS, coverage: 'Direct employer feeds only. Workday sitemaps can be partial. SmartRecruiters covers US listings.' }) } };
    await save(schema.runs, [finished], 'PATCH'); await verify(schema.runs, [finished]);
    return json(200, { boards: boards.length, read, written, failures });
  } catch (err) {
    if (receipt) await save(schema.runs, [{ id: receipt.id, fields: { [R['Finished At']]: clock().toISOString(), [R.Status]: 'Failed', [R.Details]: err.message } }], 'PATCH').catch(() => {});
    return json(500, { error: err.message });
  }
 };
}
exports.createHandler = createHandler;
exports.handler = createHandler();
