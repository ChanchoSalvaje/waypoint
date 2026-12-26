const {test}=require('node:test');
const assert=require('node:assert/strict');
const {plan,reviewDay}=require('../public/relationships');
const {contact}=require('../public/search-support');
const today='2026-05-15';
const app={id:'a',stage:'Applied',pursue:true};
const event={id:'a',checked:today,day:'2026-05-02',mid:'123456abcdef'};
const run=(events=[],jobs=[app],links=[],at=today)=>plan(jobs,{events,links},at,j=>contact(j,at));
const code=(kind,x={})=>({...event,kind,...x});
test('dates roll forward, explicitly planned check wins a tie',()=>{
 assert.equal(reviewDay(event.day),'2026-05-18');
 const rows=run([code('sent'),code('planned',{id:'b',review:'2026-05-18'})],[app,{...app,id:'b'}]);
 assert.deepEqual(rows.map(r=>r.id),['b','a']);
 assert.equal(rows[1].group,'upcoming');
 assert.equal(run([code('sent')],[app],[],'2026-05-18')[0].group,'review');
});
test('confirmed interview preserves preparation, suppresses duplicate reply',()=>{
 const x=run([code('confirmed',{review:'2026-05-19'})],[{...app,stage:'Interview',suggestedUpdate:'[2026-05-13] TYPE: interview'}])[0];
 assert.equal(x.section,'prep');assert.equal(x.group,'prep');
});
test('prior answer, completed form, hard bounce, alternate channel and pause stay distinct',()=>{
 for(const k of ['answered','paused','alternate','completed','blocked','decision','waiting'])
  assert.equal(run([code(k)])[0].group,'hold');
 assert.equal(run([code('bounce')])[0].label,'Delivery failed');
 assert.equal(run([code('request')])[0].group,'request');
});
test('respect no-contact instructions, Closed and unrelated records',()=>{
 assert.equal(run([code('sent')],[{...app,stage:'Closed'}]).length,0);
 assert.equal(run([code('sent')],[app],[{id:'a',state:'blocked'}])[0].group,'hold');
 assert.equal(run([code('sent',{id:'other'})]).length,0);
 assert.equal(run([code('sent')],[{...app,nextAction:'Do not contact the department.'}])[0].group,'hold');
});
test('only a dated referral or linked introduction is warm',()=>{
 const role={...app,stage:'Saved',contactResearch:'Contact path · 2026-05-13 · Referral'};
 assert.equal(run([],[role])[0].group,'warm');
 assert.equal(run([],[{...role,contactResearch:'Contact path · 2026-05-13 · Likely manager'}])[0].group,'route');
 assert.equal(run([],[{...role,contactResearch:'Contact path · 2026-04-01 · Referral'}]).length,0);
 assert.equal(run([],[app],[{id:'a',state:'intro',touched:'2026-05-10'}])[0].group,'warm');
 assert.equal(run([],[app],[{id:'a',state:'conversation',touched:'2026-05-10',due:'2026-05-14'}])[0].group,'review');
});
test('do not infer silence, outreach, or relevance from age, drafts and old contacts',()=>{
 assert.equal(run([],[{...app,outreach:'draft',nextActionDate:'2025-01-01'}],[{id:'a',state:'contacted',touched:'2025-11-01'}]).length,0);
 assert.equal(run([code('sent')],[app],[],'2026-06-20')[0].group,'hold');
 assert.equal(run([],[{...app,suggestedUpdate:'[2026-05-13] TYPE: auto-confirmation'}]).length,0);
});
test('newer proposed reply calls for review only, stale request does not prompt',()=>{
 const x=run([code('sent',{checked:'2026-05-09'})],[{...app,suggestedUpdate:'[2026-05-11] TYPE: needs-action'}])[0];
 assert.equal(x.label,'Newer update');assert.equal(x.section,'brief');
 assert.equal(run([code('request')],[app],[],'2026-06-01')[0].group,'hold');
});
test('ambiguous, malformed, overlapping and unavailable inputs fail closed',()=>{
 assert.equal(run([code('sent'),code('request')])[0].group,'hold');
 assert.equal(run([code('sent')],[app,app]).length,1);
 assert.equal(plan([app],null,today,contact),null);
 assert.equal(run([code('sent',{day:'2026-02-30'})])[0].group,'hold');
 assert.equal(run([code('sent',{mid:'https://example.invalid'})])[0].url,'');
});
test('relationship transport drops private text and isolates access failure',async()=>{
 const api=require('../netlify/functions/jobs');
 const store=require('../netlify/functions/lib/supabase-store');
 const old={...store},before=global.fetch;
 try{
  store.enabled=()=>true;store.config=()=>({url:'https://fixture.invalid',key:'fixture'});
  global.fetch=async()=>({ok:false});assert.equal(await api.relationships(),null);
  global.fetch=async()=>({ok:true,json:async()=>({events:[{...code('answered'),body:'PRIVATE'}],links:[]})});
  assert.ok(!JSON.stringify(await api.relationships()).includes('PRIVATE'));
 }finally{Object.assign(store,old);global.fetch=before;}
});
