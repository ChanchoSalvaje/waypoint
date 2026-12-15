const test=require('node:test'), assert=require('node:assert/strict');
const S=require('../public/search-support.js');
test('contact classification requires current evidence, not a deliverable mailbox',()=>{
 const route=contactResearch=>S.contact({contactResearch},'2026-05-28');
 assert.equal(route('VP, email valid').named,false);
 const note='Contact path · 2026-05-23 · Likely manager';
 assert.equal(route(note).choice,'Likely manager');
 assert.equal(route(note+'\nContact path · 2026-05-25 · No verified route').named,false);
 assert.equal(route(note.replace('05-23','04-10')).named,false);
 assert.equal(route(note.replace('05-23','06-28')).named,false);
});
test('priority cannot promote stale, closed-date or title-only leads',()=>{
 const t='2026-05-28', j={stage:'Saved',lastVerifiedAt:t,fit:4,fitBasis:'JD',recommendation:'Worth a look',decisionBrief:'Priority · '+t+' · Apply now · Evidence checked'};
 const act=x=>S.priority({...j,...x},t).choice;
 assert.equal(act({}),'Apply now');
 for(const x of [{fitBasis:'Title'},{lastVerifiedAt:'2026-04-01'},{closeDate:'2026-05-25'},{decisionBrief:j.decisionBrief.replace('Apply now','Network first')},{recommendation:'Verify first'}])assert.equal(act(x),'Verify first');
 assert.equal(act({stage:'Applied'}),'');
 assert.equal(j.fit,4);
 assert.equal(act({decisionBrief:j.decisionBrief.replace('Apply now','Network first'),contactResearch:'Contact path · '+t+' · Referral'}),'Network first');
});
const {summarize,handler}=require('../netlify/functions/conversions');
test('funnels retain closed interviews, separate screens, ignore unapproved proposals and suppress individual details',()=>{
 const d='2026-07-01',base={'Date Applied':d,Source:'Board',Stage:'Closed','Furthest Reached':'Interview'};
 const list=[base,{...base,Stage:'Applied','Furthest Reached':'Screen'},{Stage:'Saved','Suggested Update':'Interview'},{...base,Stage:'Offer',Source:null},{Stage:'Applied'}, {...base,'Date Applied':'2026-06-01'}];
 const x=summarize(list,d,30);
 assert.deepEqual(x.total,{applications:3,screenOrFurther:3,interviews:2,offers:1,active:2});
 assert.equal(x.groups.source[0].interviews,1);
 assert.equal(x.undated,1);
 assert.equal(summarize(list,d,0).total.applications,4);
 assert.equal(summarize([],d,0).total.applications,0);
 assert.equal(JSON.stringify(x).includes('Suggested Update'),false);
});
test('report rejects unsupported operations and invalid ranges',async()=>{
 assert.equal((await handler({httpMethod:'POST'})).statusCode,405);
 assert.equal((await handler({httpMethod:'GET',queryStringParameters:{days:'14'}})).statusCode,400);
});
