const {test}=require('node:test');
const assert=require('node:assert/strict');
const {summarize,handler}=require('../netlify/functions/conversions');
const day='2026-03-31';
function row(date,stage,extra={}){
 return {'Date Applied':date,Stage:stage,Family:'Delivery',Lane:'Portfolio','Fit Score':4,Outreach:'Unverified',...extra};
}
test('preserve confirmed outcomes, active counts and ambiguous outreach',()=>{
 const rows=[row('2026-03-01','Closed',{'Furthest Reached':'Interview',Outreach:'Email documented'}),
 row('2026-03-14','Screen'),row('2026-03-18','Applied',{'Suggested Update':'Offer'}),
 row('2026-03-19','Interviewing'),row('2026-03-31','Offer')];
 const r=summarize(rows,day,0);
 assert.deepEqual(r.total,{applications:5,active:4,screenOrFurther:4,interviews:3,offers:1});
 assert.equal(r.outreachKnown,1);assert.equal(r.recent,4);
 for(const group of Object.values(r.groups))for(const k of Object.keys(r.total))
  assert.equal(group.reduce((n,i)=>n+i[k],0),r.total[k]);
 assert.equal(r.groups.outreach.find(x=>x.key==='Unverified').applications,4);
});
test('inclusive dates, exposure window and invalid dates stay distinct',()=>{
 const r=summarize([row('2026-03-01','Applied'),row('2026-03-02','Closed'),row('2026-03-10','Interview'),row('2026-03-11','Applied'),row('2026-04-01','Offer'),row('2026-02-29','Applied'),row('','Applied'),row('','Saved')],day,30,21);
 assert.equal(r.total.applications,2);assert.equal(r.total.interviews,1);
 assert.equal(r.undated,3);assert.equal(r.recentActive,1);assert.equal(r.cutoff,'2026-03-10');
 assert.equal(summarize([],day,90,21).groups.lane.length,0);
});
test('aggregate response excludes notes, proposals, contact details and identities',()=>{
 const r=summarize([row(day,'Applied',{Notes:'PRIVATE',Company:'PRIVATE',id:'PRIVATE','Suggested Update':'PRIVATE'})],day,0);
 assert.ok(!JSON.stringify(r).includes('PRIVATE'));
});
test('read only, fixed windows, unavailable projection fails closed',async()=>{
 assert.equal((await handler({httpMethod:'POST'})).statusCode,405);
 for(const queryStringParameters of [{days:7},{age:61}])
  assert.equal((await handler({httpMethod:'GET',queryStringParameters})).statusCode,400);
 const db=require('../netlify/functions/lib/supabase-store'),prev={...db},old=global.fetch;
 try{
  db.enabled=()=>true;db.config=()=>({url:'https://test.invalid',key:'test'});
  global.fetch=async()=>({ok:true,json:async()=>[{}]});
  assert.equal((await handler({httpMethod:'GET'})).statusCode,503);
  global.fetch=async()=>({ok:true,json:async()=>[row('2024-01-01','Screen')]});
  const response=await handler({httpMethod:'GET'});
  assert.equal(response.headers['Cache-Control'],'no-store');
  assert.equal(JSON.parse(response.body).total.screenOrFurther,1);
 }finally{Object.assign(db,prev);global.fetch=old;}
});
