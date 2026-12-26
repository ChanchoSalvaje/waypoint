const test=require('node:test');
const assert=require('node:assert/strict');
const {rounds,assess,focus,clock}=require('../public/coaching.js');
const need={key:'B1',need:'Delivery',question:'How did you decide?',example:{skill:'Delivery'}};
const role={needs:[need],review:{},coaching:[{key:'B1',title:'Timing',q:'Release now?',checks:[['decision','Give a decision.']],follow:'Why?',probe:[['risk','Name a risk.']]}]};
test('verified scenario keeps follow-up separate',()=>{
 const r=rounds(role);assert.equal(r.length,1);assert.equal(r[0].follow,'Why?');assert.equal(r[0].q,'Release now?');
});
test('missing review or example withholds the exercise',()=>{
 for(const o of [null,{}, {...role,review:null},{...role,needs:[]}])assert.deepEqual(rounds(o),[]);
});
test('incompatible rubric falls back only to supported evidence',()=>{
 const r=rounds({...role,coaching:[{...role.coaching[0],checks:[['constructor','invalid']]}]});
 assert.equal(r[0].q,need.question);
 assert.equal(rounds({review:{},needs:[{question:'Unsupported'}]}).length,0);
});
test('separate recommendation, risk, measurement and ownership checks',()=>{
 const checks=['decision','risk','measure','owner'].map(x=>[x]);
 assert.deepEqual(assess('Sounds promising.',checks).hits,[false,false,false,false]);
 assert.deepEqual(assess('I’d limit the pilot. Compare error rates with the baseline and ask the process owner to approve it.',checks).hits,[true,true,true,true]);
 assert.equal(assess('Context first. I decided to pause.',checks).hits[0],false);
});
test('spoken mode and timing do not fabricate assessments',()=>{
 assert.deepEqual(assess(' ',role.coaching[0].checks),{words:0,warning:false,hits:[false]});
 assert.equal(clock(90),'1:30');assert.equal(clock(45),'0:45');
});
test('flag attribution risk only on a relevant exercise',()=>{
 const s='I built the dashboard.';
 assert.equal(assess(s,[['credit']]).warning,true);
 assert.equal(assess(s,[['result']]).warning,false);
 assert.equal(assess('The developers built the dashboard. The team estimated time saved.',[['credit'],['estimate']]).warning,false);
});
test('only optional skill codes persist and deletion works',()=>{
 const m=new Map(),store={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
 assert.equal(focus(store,'personal answer here'),'');assert.equal(m.size,0);
 assert.equal(focus(store,'risk'),'risk');assert.deepEqual([...m.values()],['risk']);
 assert.equal(focus(store,'__proto__'),'risk');assert.equal(focus(store,null),'');assert.equal(m.size,0);
});
test('practice has no recording, network, cookies or HTML injection path',()=>{
 const src=require('node:fs').readFileSync(require.resolve('../public/coaching.js'),'utf8');
 assert.doesNotMatch(src,/\bfetch\(|XMLHttpRequest|sendBeacon|innerHTML|navigator\.|document\.cookie|indexedDB|sessionStorage/);
});
