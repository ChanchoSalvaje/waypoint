const {test}=require('node:test'), assert=require('node:assert/strict');
const {createHandler}=require('../netlify/functions/collect-employer-jobs-background');
const {schema,request}=require('../netlify/functions/lib/airtable');
const M=require('../public/waypoint-model');
const S=schema.sourceFields,L=schema.leadFields,R=schema.runFields;
const job={id:'new',key:'gh:new',title:'Senior Program Manager',location:'Remote US',url:'https://example.com/job',apply:'https://example.com/job',text:'Synthetic JD',timestamp:null,timestampKind:'Not supplied'};
function fixture({baseline='[]',failure=false,lostCreate=false,badReadback=false,running=false,reader,sleep}={}) {
 let now=new Date('2026-11-16T01:10:00Z'),sequence=0,leadCreates=0;
 const rows={ [schema.sources]:[{id:'recSource',fields:{[S.Company]:'Fixture',[S.Provider]:'Greenhouse',[S.Board]:'fixture',[S.Enabled]:true,...(baseline===null?{}:{[S['Known Job IDs']]:baseline})}}], [schema.leads]:[], [schema.runs]:running?[{id:'recRunning',fields:{[R.Workflow]:'employer-collector',[R.Status]:'Running',[R['Run Key']]:'older'}}]:[] };
 const list=async(table,params={})=>{
  let data=rows[table];const filter=params.filterByFormula||'';
  const ids=[...filter.matchAll(/RECORD_ID\(\)='([^']+)'/g)].map(m=>m[1]);
  if(ids.length)data=data.filter(r=>ids.includes(r.id));
  const key=filter.match(/\{Run Key\}='([^']+)'/);if(key)data=data.filter(r=>r.fields[R['Run Key']]===key[1]);
  const result=structuredClone(data);if(badReadback&&table===schema.leads&&ids.length&&result[0])delete result[0].fields[L.Role];return result;
 };
 const write=async(table,items,method='POST')=>{
  const result=items.map(item=>{let row;if(method==='PATCH'){row=rows[table].find(r=>r.id===item.id);assert.ok(row);}else{row={id:'recFixture'+(++sequence),fields:{}};rows[table].push(row);if(table===schema.leads)leadCreates++;}Object.assign(row.fields,item.fields);return structuredClone(row);});
  if(lostCreate&&table===schema.leads&&method==='POST'){lostCreate=false;throw Error('Synthetic lost response after committed create');}return result;
 };
 const handler=createHandler({list,write,clock:()=>now,sleep,fetchBoard:reader || (async()=>{if(failure)throw Error('Synthetic provider failure');return [job];})});
 return {rows,handler,advance:()=>now=new Date(now.getTime()+3600000),leadCreates:()=>leadCreates};
}
const event={body:JSON.stringify({next_run:'2026-11-16T02:10:00Z'})};
test('missing or invalid links stay absent instead of opening undefined paths',()=>{for(const value of [undefined,null,'','  ','not a URL','javascript:alert(1)','//unverified.example'])assert.equal(M.safeUrl(value),'');assert.equal(M.safeUrl('/classic.html'),'https://waypoint-hq.netlify.app/classic.html');assert.equal(M.safeUrl('https://example.com/job'),'https://example.com/job');});
test('baseline scan verifies a real zero-new result and repeated hourly slot is a no-op',async()=>{const f=fixture({baseline:null});assert.equal((await f.handler(event)).statusCode,200);assert.equal(f.rows[schema.leads].length,0);assert.equal(f.rows[schema.runs][0].fields[R.Status],'Success');assert.equal(f.rows[schema.sources][0].fields[S['Known Job IDs']],'["new"]');assert.equal((await f.handler(event)).statusCode,202);assert.equal(f.rows[schema.runs].length,1);});
test('new candidate is read back before baseline advance and is not recreated next hour',async()=>{const f=fixture();await f.handler(event);assert.equal(f.leadCreates(),1);assert.equal(f.rows[schema.runs][0].fields[R['Items Written']],1);f.advance();await f.handler(event);assert.equal(f.leadCreates(),1);assert.equal(f.rows[schema.runs].length,2);});
test('provider failure preserves prior baseline and never stamps successful coverage',async()=>{const f=fixture({failure:true,baseline:'["prior"]'});await f.handler(event);const source=f.rows[schema.sources][0].fields;assert.equal(source[S['Known Job IDs']],'["prior"]');assert.equal(source[S['Last Success']],undefined);assert.match(source[S['Last Error']],/provider failure/);assert.equal(f.rows[schema.runs][0].fields[R.Status],'Partial');});
test('uncertain candidate create reconciles by source key on a later run without retrying create',async()=>{const f=fixture({lostCreate:true});await f.handler(event);assert.equal(f.leadCreates(),1);assert.equal(f.rows[schema.sources][0].fields[S['Known Job IDs']],'[]');assert.equal(f.rows[schema.runs][0].fields[R.Status],'Partial');f.advance();await f.handler(event);assert.equal(f.leadCreates(),1);assert.equal(f.rows[schema.sources][0].fields[S['Known Job IDs']],'["new"]');});
test('candidate readback mismatch does not advance the baseline or claim success',async()=>{const f=fixture({badReadback:true});await f.handler(event);assert.equal(f.rows[schema.sources][0].fields[S['Known Job IDs']],'[]');assert.equal(f.rows[schema.sources][0].fields[S['Last Success']],undefined);assert.equal(f.rows[schema.runs][0].fields[R.Status],'Partial');});
test('unresolved Running receipt blocks a second collector without additional writes',async()=>{const f=fixture({running:true});assert.equal((await f.handler(event)).statusCode,202);assert.equal(f.rows[schema.runs].length,1);assert.equal(f.leadCreates(),0);});
test('invalid invocation never creates a receipt',async()=>{const f=fixture();assert.equal((await f.handler({body:'{}'})).statusCode,405);assert.equal((await f.handler({body:'{"next_run":"invalid"}'})).statusCode,405);assert.equal(f.rows[schema.runs].length,0);});
test('Airtable POST 5xx is not automatically retried',async t=>{const previous=process.env.AIRTABLE_TOKEN;process.env.AIRTABLE_TOKEN='synthetic-fixture-only';t.after(()=>{if(previous===undefined)delete process.env.AIRTABLE_TOKEN;else process.env.AIRTABLE_TOKEN=previous;});let calls=0;await assert.rejects(request('fixture',{method:'POST'},async()=>{calls++;return{ok:false,status:503};}),/503/);assert.equal(calls,1);});
test('source freshness distinguishes failure, stale, future, paused and fresh reads',()=>{const now=new Date('2026-11-16T01:10:00Z'),base={Enabled:true};assert.equal(M.sourceHealth(base,now).label,'Not yet verified');assert.equal(M.sourceHealth({...base,'Last Success':'2026-11-15T22:00:00Z'},now).label,'Read overdue');assert.equal(M.sourceHealth({...base,'Last Success':'2026-11-16T01:00:00Z','Last Error':'failure'},now).label,'Latest read failed');assert.equal(M.sourceHealth({...base,'Last Success':'2026-11-16T02:00:00Z'},now).label,'Check source timestamp');assert.equal(M.sourceHealth({...base,'Last Success':'2026-11-16T00:00:00Z'},now).kind,'ready');assert.equal(M.sourceHealth({},now).label,'Paused');});

test('75 feeds baseline without flooding, then dedupe across simultaneous reads',async()=>{
  const f=fixture({baseline:null});
  const sources=f.rows[schema.sources];
  for(let i=1;i<75;i++) sources.push({id:'recTest'+i,fields:{...sources[0].fields}});
  sources.push({id:'recOff',fields:{[S.Enabled]:false}});
  await f.handler(event);
  assert.equal(f.leadCreates(),0);
  assert.equal(JSON.parse(f.rows[schema.runs][0].fields[R.Details]).completed,75);
  assert.equal(sources.filter(s=>s.fields[S['Last Success']]).length,75);
  for(const s of sources.slice(0,75)) s.fields[S['Known Job IDs']]='[]';
  f.advance(); await f.handler(event);
  assert.equal(f.leadCreates(),1);
  assert.equal(f.rows[schema.runs][1].fields[R.Status],'Success');
  f.advance(); await f.handler(event);
  assert.equal(f.leadCreates(),1);
});

test('capacity guard rejects more than 75 enabled sources before changing them', async()=>{
  const f=fixture(), sources=f.rows[schema.sources];
  for(let i=1;i<76;i++) sources.push({id:'recTest'+i,fields:{...sources[0].fields}});
  assert.equal((await f.handler(event)).statusCode,500);
  assert.match(f.rows[schema.runs][0].fields[R.Details],/capacity/);
  assert.ok(sources.every(s=>!s.fields[S['Last Attempt']]));
});

test('Workday accepts only the configured public feed and keeps the requisition stable',async()=>{
  const {fetchBoard,boardUrl}=require('../netlify/functions/lib/boards');
  const board='sample.wd12:Careers', root='https://sample.wd12.myworkdayjobs.com/Careers/';
  const read=xml=>fetchBoard('Workday',board,async(url,options)=>{
    assert.equal(url,root+'siteMap.xml');assert.equal(options.redirect,'error');
    return {ok:true,text:async()=>xml};
  });
  const xml=url=>'<urlset><url><loc>'+url+'</loc></url></urlset>';
  const [first]=await read(xml(root+'job/Remote-USA/Sr--Program-Manager_JR12-1'));
  const [again]=await read(xml(root+'job/Program-Manager_JR12-1'));
  assert.equal(first.key,again.key); assert.equal(first.location,'Remote USA');
  assert.equal(first.title,'Sr Program Manager');assert.equal(first.timestamp,null);
  assert.equal(again.location,'');
  assert.throws(()=>boardUrl('Workday','other.example:bad/../site'),/Invalid/);
  await assert.rejects(read(xml('https://example.org/job/Test_JR12')),/Invalid/);
  await assert.rejects(read('<html>busy</html>'),/Incomplete/);
  await assert.rejects(read('<urlset><url></url></urlset>'),/Incomplete/);
});

test('US SmartRecruiters listings paginate and reject missing pages',async()=>{
  const {fetchBoard}=require('../netlify/functions/lib/boards');
  const page=missing=>async url=>{
    const uri=new URL(url), offset=Number(uri.searchParams.get('offset'));
    assert.equal(uri.searchParams.get('country'),'us');
    return {ok:true,json:async()=>({offset,totalFound:2,content:offset&&missing?[]:[
      {name:'PMO Director',company:{identifier:'sample'},id:String(offset+1)}]})};
  };
  const jobs=await fetchBoard('SmartRecruiters','sample',page(false));
  assert.deepEqual(jobs.map(j=>j.key),['sr:1','sr:2']);
  await assert.rejects(fetchBoard('SmartRecruiters','sample',page(true)),/Incomplete/);
});

const pace = require('../netlify/functions/lib/workday-pacing');
test('Workday rate limit captures Retry-After and backs off across receipts',async()=>{
  const {fetchBoard}=require('../netlify/functions/lib/boards');
  const now=Date.parse('2026-11-16T01:10:00Z');
  const retry='Mon, 16 Nov 2026 09:10:00 GMT';
  await assert.rejects(fetchBoard('Workday','example.wd5:Careers',async()=>new Response('',{status:429,headers:{'Retry-After':retry}})),err=>{
    const state=pace.state(pace.backoff(err,'',now));
    assert.equal(state.provider,Date.parse(retry));
    assert.equal(state.board,Date.parse(retry));
    return err.status===429;
  });
  assert.equal(pace.retryAt('10800',now),now+10800000);
  const one=pace.backoff(Error('HTTP 429'),'',now);
  assert.equal(pace.state(one).board,now+7200000);
  assert.equal(pace.state(pace.backoff(Error('HTTP 429'),one,now)).board,now+14400000);
});
function pacedFixture(reader) {
  const waits=[];
  const f=fixture({reader,sleep:async ms=>waits.push(ms),baseline:null});
  const sources=f.rows[schema.sources];
  const board=(id,enabled)=>({id,fields:{[S.Company]:id,[S.Board]:id,[S.Provider]:'Workday',[S.Enabled]:enabled,
    ...(enabled?{[S['Known Job IDs']]:'["old"]'}:{[S['Last Error']]:'HTTP 429',[S['Last Attempt']]:'2026-11-15T12:00:00Z',
      [S['Pilot Notes']]:'[wd-trial:'+Date.parse('2026-11-16T01:00:00Z')+']'})}});
  sources.push(board('A',true),board('B',true),board('C',false),board('D',false));
  return {...f,sources,waits};
}
test('stop Workday on 429, preserve last good snapshot, defer, then recover without replay',async()=>{
  const calls=[];
  const f=pacedFixture(async(provider,id)=>{
    calls.push(id);
    if(id==='A' && calls.length===2) throw Object.assign(Error('HTTP 429'),{status:429,retryAfter:'5400'});
    return [job];
  });
  await f.handler(event);
  assert.deepEqual(calls,['fixture','A']);
  assert.equal(f.sources[1].fields[S['Known Job IDs']],'["old"]');
  assert.equal(f.rows[schema.runs][0].fields[R.Status],'Partial');
  f.advance(); await f.handler(event);
  assert.deepEqual(calls,['fixture','A','fixture']);
  f.advance(); await f.handler(event);
  assert.deepEqual(calls.slice(-4),['fixture','B','A','C']);
  assert.equal(f.sources[1].fields[S['Last Error']],'');
  assert.equal(f.leadCreates(),1);
  assert.deepEqual(f.waits,[8000,8000]);
  assert.equal(f.sources[3].fields[S.Enabled],false);
  assert.equal(f.sources[3].fields[S['Known Job IDs']],undefined);
  assert.equal(JSON.parse(f.rows[schema.runs][2].fields[R.Details]).workday.trial.result,'parsed');
  f.advance();await f.handler(event);
  assert.equal(calls.includes('D'),false);
  assert.equal(f.leadCreates(),1);
});
test('disabled sources without consent or with an earlier baseline are never probed',async()=>{
  const f=pacedFixture(async()=>[]);
  delete f.sources[3].fields[S['Pilot Notes']];
  f.sources[4].fields[S['Known Job IDs']]='["original"]';
  await f.handler(event);
  assert.equal(JSON.parse(f.rows[schema.runs][0].fields[R.Details]).workday.trial,null);
});
test('Workday rotating sitemap preserves older IDs and caps storage',()=>{
  assert.deepEqual(pace.recentIds(['B','C'],['A','B']),['B','C','A']);
  assert.deepEqual(pace.recentIds(['B'],['A','C'],9),['B','A']);
  assert.throws(()=>pace.recentIds(['long'],[],3),/limit/);
  assert.deepEqual(pace.recentIds(['new'],null),['new']);
});
test('repeat throttles slow recovery without relaxing Retry-After',()=>{
  const rows=[{fields:{[S['Last Error']]:'HTTP 429 [wd:4:123:456]'}}];
  assert.equal(pace.recoveryGap(rows,S),30000);
  assert.equal(pace.recoveryGap([],S),8000);
  const now=Date.now();
  assert.ok(pace.state(pace.backoff({message:'429',retryAfter:'172800'},'',now)).provider>=now+172800000);
});

const wdRoot='https://sample.wd12.myworkdayjobs.com/';
const wdRead=paths=>require('../netlify/functions/lib/boards').fetchBoard('Workday','sample.wd12:Careers',
  async()=>({ok:true,text:async()=>'<urlset>'+paths.map(path=>'<url><loc>'+wdRoot+path+'</loc></url>').join('')+'</urlset>'}));
test('localized and Unicode listings retain the configured site, stable key and canonical URL',async()=>{
  const jobs=await wdRead(['en-US/Careers/job/Montréal/AI-Program-Manager_J1','Careers/job/Remote/AI-Program-Manager_J1']);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].location,'Montréal');
  assert.equal(jobs[0].key,'wd:sample.wd12:careers:J1');
  assert.equal(jobs[0].url,wdRoot+'en-US/Careers/job/Montr%C3%A9al/AI-Program-Manager_J1');
});
test('invalid locations, other sites, traversal, malformed escapes and query links stay out',async()=>{
  const bad=['Other/job/PMO_1','Careers/job/../PMO_2','Careers/job/%2e%2e/PMO_3','Careers/job/%2F/PMO_4','Careers/job/%E0/PMO_5','Careers/job/PMO_6?x','Careers/job/PMO_7#x','Careers/job/PMO','Careers/job/%252f/PMO_9'];
  await assert.rejects(wdRead(bad),/Invalid/);
  const jobs=await wdRead([...bad,'Careers/job/PMO_OK']);
  assert.equal(jobs.rejectedListings,bad.length);
  assert.deepEqual(jobs.map(j=>j.id),['OK']);
});
test('partial Workday writes verified leads once, holds last good snapshot and recovers cleanly',async()=>{
  let paths=['Careers/job/AI-Program-Manager_42','Other/job/PMO_7'];
  const f=fixture({reader:()=>wdRead(paths),baseline:'["old"]'});
  const src=f.rows[schema.sources][0].fields;
  src[S.Provider]='Workday';
  for(let i=0;i<2;i++){
    await f.handler(event);
    assert.equal(f.leadCreates(),1);
    assert.equal(src[S['Known Job IDs']],'["old"]');
    assert.equal(src[S['Last Success']],undefined);
    assert.match(src[S['Last Error']],/1 rejected/);
    assert.equal(f.rows[schema.runs][i].fields[R.Status],'Partial');
    f.advance();
  }
  paths.pop();
  await f.handler(event);
  assert.equal(f.leadCreates(),1);
  assert.equal(src[S['Known Job IDs']],'["42","old"]');
  assert.equal(src[S['Last Error']],'');
  assert.ok(src[S['Last Success']]);
});
test('a partial first read cannot establish a baseline or manufacture new jobs',async()=>{
  const f=fixture({baseline:null,reader:()=>wdRead(['Careers/job/PMO_1','Other/job/PMO_2'])});
  const src=f.rows[schema.sources][0].fields;
  src[S.Provider]='Workday';
  await f.handler(event);
  assert.equal(f.leadCreates(),0);
  assert.equal(src[S['Known Job IDs']],undefined);
  assert.match(src[S['Last Error']],/Incomplete/);
});
test('repeatedly throttled board recovers last with a quiet window',async()=>{
  const calls=[];
  const f=pacedFixture(async(p,id)=>{calls.push(id);return [job]});
  f.sources[1].fields[S['Last Error']]='HTTP 429 [wd:4:1:1]';
  await f.handler(event);
  assert.ok(calls.indexOf('A')>calls.indexOf('B'));
  assert.equal(f.waits[0],180000);
});

test('persistent rate limits receive a longer quiet window and only one eligible read',async()=>{
  const calls=[];
  const f=pacedFixture(async(p,id)=>{calls.push(id);return [job]});
  f.sources[1].fields[S['Last Error']]='HTTP 429 [wd:5:1:1]';
  await f.handler(event);
  assert.deepEqual(calls.filter(id=>id==='A'),['A']);
  assert.ok(calls.indexOf('A')>calls.indexOf('B'));
  assert.equal(f.waits[0],180000);
  assert.equal(JSON.parse(f.rows[schema.runs][0].fields[R.Details]).workday.recoveryQuietMs,180000);
});
test('no early recovery if a timer returns before the board deadline',async()=>{
  const calls=[];
  const f=pacedFixture(async(p,id)=>{calls.push(id);return [job]});
  const until=Date.parse('2026-11-16T01:11:00Z');
  f.sources[1].fields[S['Last Error']]='HTTP 429 [wd:5:'+until+':1]';
  await f.handler(event);
  assert.equal(f.waits[0],180000);
  assert.ok(!calls.includes('A'));
  assert.equal(f.sources[1].fields[S['Known Job IDs']],'["old"]');
  assert.equal(f.sources[1].fields[S['Last Success']],undefined);
});
test('isolated recovery requires due board and provider deadlines and inter-run quiet',()=>{
 const now=Date.parse('2026-12-25T07:00:00Z'), row={id:'fixture-tenant',fields:{[S.Enabled]:true,[S.Provider]:'Workday',[S.Board]:'example.wd5:Careers',[S['Last Error']]:`HTTP 429 [wd:6:${now-1}:${now-1}]`,[S['Last Attempt']]:new Date(now-86400000).toISOString()}};
 const other={id:'other',fields:{[S.Provider]:'Workday',[S['Last Attempt']]:new Date(now-3600000).toISOString()}};
 assert.equal(pace.isolatedRecovery([row,other],S,now),row);
 other.fields[S['Last Attempt']]=new Date(now-60000).toISOString();
 assert.equal(pace.isolatedRecovery([row,other],S,now),undefined);
 other.fields[S['Last Attempt']]=new Date(now-3600000).toISOString();
 other.fields[S['Last Error']]=`HTTP 429 [wd:1:1:${now+1}]`;
 assert.equal(pace.isolatedRecovery([row,other],S,now),undefined);
});

test('broader title discovery retains prior families and admits contextually relevant adjacent roles',()=>{
  const {candidate}=require('../netlify/functions/lib/boards');
  for(const title of [
    'Senior Program Manager','Director of Portfolio Management','AI Enablement Lead',
    'Customer Access Program Planning Manager','Director, Strategy Execution',
    'Senior Strategic Product Enablement Manager','Enterprise Product Implementation Manager',
    'Enterprise Delivery Lead','Project Management Office Director','Senior Project Manager',
    'Quality Senior Project Manager, Performance Improvement','IT Project Manager','Project Management Supervisor',
    'Senior Project Manager - Clinical Quality','Project Manager, Enterprise Implementation',
    'Process Improvement Director','Continuous-Improvement Manager',
    'Director of Operational Effectiveness','Organizational Change Manager',
    'Technology Operations Director','Business Operations Lead',
    'Director, Strategic Planning','PROGRAM-PLANNING MANAGER'
  ]) assert.equal(candidate(title),true,title);
});

test('new title families do not automatically admit unrelated generic titles or bypass exclusions',()=>{
  const {candidate}=require('../netlify/functions/lib/boards');
  for(const title of [
    'Project Manager','Project Coordinator','Senior Construction Project Manager',
    'Project Manager - Facilities','Process Improvement Technician','Business Operations Associate',
    'Staff Software Engineer','Registered Nurse','Customer Success Specialist',
    'Program Planning Intern','Enterprise Implementation Attorney',
    'Project Management Internship','Legal Counsel - Program Management','','Managerial Assistant'
  ]) assert.equal(candidate(title),false,title);
});

test('broadened match is a raw lead only; preserved baselines and inbox keys still prevent replay',async()=>{
  const {planCandidates}=require('../netlify/functions/lib/boards');
  const makeJob=(id,title)=>({...job,id,key:'gh:'+id,title,url:'https://example.com/job/'+id,apply:'https://example.com/job/'+id});
  const known=makeJob('known','Director, Strategic Planning');
  const existing=makeJob('existing','Enterprise Delivery Lead');
  const fresh=makeJob('fresh','Quality Senior Project Manager, Performance Improvement');
  const weak=makeJob('weak','Project Coordinator');
  const jobs=[known,existing,fresh,weak];
  assert.deepEqual(planCandidates(jobs,null,new Set()),[]);
  assert.deepEqual(planCandidates(jobs,new Set(['known']),new Set([existing.key])).map(j=>j.id),['fresh']);
  const f=fixture({baseline:'["known"]',reader:async()=>jobs});
  f.rows[schema.leads].push({id:'recAlready',fields:{[L['Source Key']]:existing.key,[L.State]:'Ignored'}});
  await f.handler(event);
  assert.equal(f.leadCreates(),1);
  const lead=f.rows[schema.leads].find(r=>r.fields[L['Source Key']]===fresh.key).fields;
  assert.equal(lead[L.State],'New');
  assert.equal(lead[L.Role],fresh.title);
  assert.equal(f.rows[schema.leads].find(r=>r.id==='recAlready').fields[L.State],'Ignored');
  assert.deepEqual(JSON.parse(f.rows[schema.sources][0].fields[S['Known Job IDs']]),jobs.map(j=>j.id));
  f.advance();
  await f.handler(event);
  assert.equal(f.leadCreates(),1);
});

test('broad title expansion retains the existing per-board flood guard and last good baseline',async()=>{
  const jobs=Array.from({length:51},(_,i)=>({...job,id:'new'+i,key:'gh:new'+i,title:'Senior Project Manager'}));
  const f=fixture({baseline:'["prior"]',reader:async()=>jobs});
  await f.handler(event);
  assert.equal(f.leadCreates(),0);
  const src=f.rows[schema.sources][0].fields;
  assert.equal(src[S['Known Job IDs']],'["prior"]');
  assert.equal(src[S['Last Success']],undefined);
  assert.match(src[S['Last Error']],/More than 50 new matching postings/);
  assert.equal(f.rows[schema.runs][0].fields[R.Status],'Partial');
});

test('persistent tenant backoff grows while all previous and Retry-After deadlines are preserved',()=>{
  const now=Date.parse('2026-11-16T01:10:00Z'), hour=3600000;
  const strike4=`HTTP 429 [wd:4:${now-1}:${now-1}]`;
  const fifth=pace.backoff({message:'HTTP 429'},strike4,now);
  assert.deepEqual(pace.state(fifth),{strike:5,board:now+48*hour,provider:now+6*hour});
  const sixth=pace.backoff({message:'HTTP 429'},fifth,now+49*hour);
  assert.deepEqual(pace.state(sixth),{strike:6,board:now+121*hour,provider:now+55*hour});
  const prior=`HTTP 429 [wd:5:${now+120*hour}:${now+96*hour}]`;
  assert.deepEqual(pace.state(pace.backoff({message:'HTTP 429'},prior,now)),
    {strike:6,board:now+120*hour,provider:now+96*hour});
  assert.equal(pace.state(pace.backoff({message:'HTTP 429',retryAfter:'432000'},strike4,now)).provider,now+120*hour);
});
test('healthy Workday feeds run before even a first-strike recovery, with new 429 stopping later reads',async()=>{
  const calls=[], f=pacedFixture(async(p,id)=>{
    calls.push(id); if(id==='A')throw Object.assign(Error('HTTP 429'),{status:429});return [job];
  });
  f.sources[1].fields[S['Last Error']]='HTTP 429 [wd:1:1:1]';
  await f.handler(event);
  assert.deepEqual(calls,['fixture','B','A']);
  assert.ok(f.sources[2].fields[S['Last Success']]);
  assert.equal(f.sources[1].fields[S['Last Success']],undefined);
  assert.equal(f.sources[1].fields[S['Known Job IDs']],'["old"]');
  assert.equal(f.rows[schema.runs][0].fields[R.Status],'Partial');
});
test('a paused board cooldown remains a provider-wide lower bound for all enabled tenants',async()=>{
  const calls=[], f=pacedFixture(async(p,id)=>{calls.push(id);return [job]});
  const deadline=Date.parse('2026-11-16T03:00:00Z');
  f.sources[3].fields[S['Last Error']]=`HTTP 429 [wd:2:${deadline}:${deadline}]`;
  await f.handler(event);
  assert.deepEqual(calls,['fixture']);
  assert.equal(f.sources[1].fields[S['Last Success']],undefined);
  assert.equal(f.sources[2].fields[S['Last Success']],undefined);
  const detail=JSON.parse(f.rows[schema.runs][0].fields[R.Details]);
  assert.equal(detail.workday.deferred,2);
});
test('only one persistent recovery is attempted and no paused trial shares that cycle',async()=>{
  const calls=[], f=pacedFixture(async(p,id)=>{calls.push(id);return [job]});
  for(const i of [1,2])f.sources[i].fields[S['Last Error']]='HTTP 429 [wd:4:1:1]';
  await f.handler(event);
  assert.deepEqual(calls,['fixture','A']);
  assert.equal(f.sources[2].fields[S['Last Success']],undefined);
  assert.equal(f.sources[2].fields[S['Known Job IDs']],'["old"]');
  const detail=JSON.parse(f.rows[schema.runs][0].fields[R.Details]);
  assert.equal(detail.workday.chronicAttempts,1);
  assert.equal(detail.workday.trial,null);
  assert.equal(detail.workday.deferred,1);
  assert.equal(f.rows[schema.runs][0].fields[R.Status],'Partial');
});
test('generic isolated recovery selects one oldest due tenant; all shared deadlines still gate',()=>{
  const now=Date.parse('2026-11-16T01:10:00Z');
  const row=(id,elapsed,board=1,provider=1)=>({id,fields:{[S.Provider]:'Workday',[S.Enabled]:true,
    [S['Last Attempt']]:new Date(now-elapsed).toISOString(),[S['Last Error']]:`HTTP 429 [wd:6:${board}:${provider}]`}});
  const a=row('A',3600000), b=row('B',7200000), c=row('C',86400000,now+1);
  assert.equal(pace.isolatedRecovery([a,b,c],S,now),b);
  assert.equal(pace.isolatedRecovery([a,b,c,row('D',600000)],S,now),undefined);
  assert.equal(pace.isolatedRecovery([a,b,c,row('D',3600000,1,now+1)],S,now),undefined);
});
test('registry and UI count paused sources separately from fresh enabled feeds',async()=>{
  const f=pacedFixture(async()=>[job]);
  // A historical failed trial stays paused; an unattempted enrolled board
  // may only be evaluated under the existing trial rules.
  for(const row of f.sources.slice(3))delete row.fields[S['Pilot Notes']];
  await f.handler(event);
  const detail=JSON.parse(f.rows[schema.runs][0].fields[R.Details]);
  assert.deepEqual(detail.registry,{registered:5,enabled:3,paused:2,pausedRateLimited:2,workdayRegistered:4,workdayEnabled:2});
  const now=new Date('2026-11-16T01:10:00Z');
  const rows=[{Enabled:true,Provider:'Workday','Last Success':now.toISOString(),'Jobs Seen':100},
    {Enabled:true,'Last Success':'2026-11-15T20:00:00Z','Last Error':'timeout'},
    {Enabled:false,Provider:'Workday','Last Error':'HTTP 429','Last Success':now.toISOString()},
    {Enabled:false}];
  assert.deepEqual(M.sourceCoverage(rows,now),{registered:4,enabled:2,paused:2,fresh:1,overdue:1,errors:1,pausedRateLimited:1,workdayAt100:1});
  assert.ok(f.sources.slice(3).every(r=>r.fields[S.Enabled]===false && !r.fields[S['Last Success']]));
});
test('System view shows registered, enabled, overdue and paused coverage without implying complete employer coverage',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const code=fs.readFileSync(require.resolve('../public/focus.js'),'utf8');
 const block=code.slice(code.indexOf('function renderSystem(){'),code.indexOf('const views='));
 const now=new Date(), node={innerHTML:''};
 const sources=[{Company:'Example A',Enabled:true,Provider:'Workday','Last Success':now.toISOString(),'Jobs Seen':100},
   {Company:'Example B',Enabled:false,Provider:'Workday','Last Error':'HTTP 429'},{Company:'Example C',Enabled:true}];
 const esc=x=>String(x??'');
 vm.runInNewContext(block+'\nrenderSystem();',{M,ops:{sources,runs:[],coverage:'Synthetic coverage'},$:()=>node,esc,
   recoveryCard:()=>'',link:(_url,label)=>esc(label),short:x=>esc(x)});
 assert.match(node.innerHTML,/1 of 2 enabled employer boards read successfully/);
 assert.match(node.innerHTML,/1 of 3 registered boards recently verified/);
 assert.match(node.innerHTML,/1 paused, including 1 with a recorded HTTP 429/);
 assert.match(node.innerHTML,/partial listing window/);
 assert.match(node.innerHTML,/other discovery channels may still cover/);
});
