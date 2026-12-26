const {test}=require('node:test');
const assert=require('node:assert/strict');
const {assess,project}=require('../public/employers');
const j={id:'id1',jobKey:'key',role:'role',company:'example'};
const row={...j,job:j.jobKey,checked:'2026-02-01',headline:'Check',business:'unknown',
  change:'unknown',people:'unknown',team:'unknown',ask:'Funding?',
  sources:[{label:'Record',url:'https://example.org',extra:'ignore'}]};
const state=(rows,at='2026-02-03T12:00Z')=>assess(j,rows,new Date(at)).state;
test('missing, failed and malformed are distinct',()=>{
 assert.equal(state([]),'missing');
 assert.equal(state(null),'unavailable');
 for(const checked of ['2026-02-30','2026-02-04','x'])assert.equal(state([{...row,checked}]),'invalid');
 assert.equal(state([row,row]),'invalid');
 assert.equal(state([{...row,ask:''}]),'invalid');
});
test('same company is insufficient',()=>{
 for(const k of ['job','role','company','id'])assert.equal(state([{...row,[k]:'different'}]),'missing');
});
test('Phoenix midnight and early recheck',()=>{
 assert.equal(state([row],'2026-03-03T06:59Z'),'current');
 assert.equal(state([row],'2026-03-03T07:00Z'),'due');
 assert.equal(state([{...row,recheck:true}]),'due');
});
test('restrict links and project expected fields only',()=>{
 for(const url of ['http://example.org','javascript:void(0)','https://a:b@example.org','bad'])
  assert.equal(project({...row,sources:[{label:'x',url}]}),null);
 assert.equal(project(row).sources[0].extra,undefined);
 assert.equal(project(row).jobKey,undefined);
});
test('optional research never blocks the pipeline or leaks raw receipt fields',async t=>{
 const {employerReviews}=require('../netlify/functions/jobs');
 const old=process.env;
 process.env={...old,WAYPOINT_DATA_BACKEND:'supabase',WAYPOINT_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',WAYPOINT_SUPABASE_SECRET_KEY:'sb_secret_fixture'};
 t.after(()=>{process.env=old;});
 const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')});
 assert.equal(await employerReviews(),null);
 mock.mock.mockImplementation(async()=>({ok:true,json:async()=>[{...row,notes:'omit'}]}));
 assert.deepEqual(await employerReviews(),[project(row)]);
 assert.ok(mock.mock.calls[1].arguments[0].endsWith('/rpc/waypoint_employer_reviews'));
});
