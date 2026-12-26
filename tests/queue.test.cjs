const test=require('node:test'),assert=require('node:assert/strict');
const Q=require('../public/queue');
const now=new Date('2026-05-20T19:00Z');
const j=(id,stage,extra={})=>({id,stage,company:'Example',role:'Role '+id,firstSeenAt:'2026-05-20T12:00Z',jobKey:id,...extra});
const jobs=[j('a','Interview'),j('b','Applied'),j('c','Saved',{fit:5}),j('d','Tailoring'),j('e','Closed'),j('f','Saved',{recommendation:'Low priority'}),j('g','Saved',{jobKey:'c',fit:3,firstSeenAt:'2026-05-04T19:00Z'})];
const items=Q.build(jobs,[{id:'a',group:'prep',label:'Interview confirmed',section:'prep'},{id:'b',group:'hold',label:'Awaiting an update'}],now);
const ids=options=>Q.list(items,options,now).map(r=>r.job.id);
const lead={state:'New',kind:'lead',id:'u',sourceKey:'u',firstSeenAt:'2026-05-20T12:00Z'};
const posts=[lead,{...lead,sourceKey:'c'},{...lead,state:'Ignored'},{...lead,state:'Processed'},{...lead,decision:'Close'},{...lead,kind:'opportunity'}];
test('inbox isolates pending leads across every period and keeps history explicit',()=>{
 for(const n of [0,1,7,30]){
  assert.deepEqual(Q.inbox(posts,jobs,n,false,now),[lead]);
  assert.equal(Q.inbox(posts,jobs,n,true,now).length,posts.length);
 }
});
test('pending lead remains accessible regardless of age and pursuit',()=>{
 const old={...lead,firstSeenAt:'2025-01-01T12:00Z',decision:'Pursue'};
 assert.deepEqual(Q.inbox([old],jobs),[old]);assert.equal(Q.inbox([old],jobs,7,false,now).length,0);
});
test('stages preserve repeated records, exclude closed and screened roles',()=>{
 assert.deepEqual(ids({stage:'decide'}).sort(),['c','g']);assert.equal(ids({}).length,5);
 assert.deepEqual(ids({stage:'interviews'}),['a']);assert.deepEqual(ids({stage:'applied'}),['a','b']);
 assert.deepEqual(ids({stage:'preparing'}),['d']);
});
test('priority, focus and filter intersections',()=>{
 assert.equal(ids({})[0],'a');assert.equal(ids({lens:'hour'}).length,3);
 assert.deepEqual(ids({lens:'fit'}),['c']);assert.deepEqual(ids({lens:'them'}),['b']);
 assert.deepEqual(ids({lens:'stability',reviewed:new Set(['a'])}),['a']);
 assert.deepEqual(ids({query:'role c',period:1,sort:'fit'}),['c']);
 assert.deepEqual(ids({lens:'me'}).sort(),['a','d']);
});
test('missing relationship evidence cannot turn silence into a wait',()=>{
 const a=Q.build([j('missing','Applied')],null,now);
 assert.equal(Q.list(a,{lens:'them'},now).length,0);
});
test('visit boundary excludes missing dates, future records and already seen jobs',()=>{
 assert.equal(ids({lens:'new'}).length,0);
 assert.equal(ids({lens:'new',since:Date.parse('2026-05-19')}).length,4);
 const a=Q.build([j('x','Saved',{firstSeenAt:null}),j('y','Saved',{firstSeenAt:'2027-01-02'})],null,now);
 assert.equal(Q.list(a,{lens:'new',since:1},now).length,0);
});
test('Phoenix deadlines are bounded, applied roles ignore closing dates',()=>{
 const a=Q.build(['2026-05-19','2026-05-20','2026-05-27','2026-05-28','2026-05-23'].map((closeDate,i)=>j('j'+i,i===4?'Applied':'Saved',{closeDate})),[],now);
 assert.deepEqual(Q.list(a,{lens:'events'},now).map(r=>r.job.id),['j1','j2']);
});
test('history and active stay separate when a raw lead has a tracked alias',()=>{
 const a={...lead,sourceKey:'alias | another'};
 assert.equal(Q.inbox([a],[j('alias','Saved')]).length,0);
 assert.equal(Q.inbox([a],[j('alias','Saved')],0,true).length,1);
});
test('confirmed meetings precede ordinary reminders while employer requests remain urgent',()=>{
 const rows=Q.build([j('meeting','Interview'),j('reminder','Saved',{nextActionDate:'2026-05-20'}),j('request','Applied')],[{id:'meeting',group:'prep',label:'Interview confirmed'},{id:'request',group:'request',label:'Review a request'}],now);
 assert.deepEqual(Q.list(rows,{lens:'hour'},now).map(r=>r.job.id),['request','meeting','reminder']);
});
