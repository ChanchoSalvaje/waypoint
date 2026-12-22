const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../public/waypoint-model');
const S = require('../public/search-support');
const { summarize } = require('../netlify/functions/conversions');
const { combinePosts } = require('../netlify/functions/new-posts');
const today = '2026-06-17';
const now = new Date(today+'T12:00:00Z');

test('ready and research are complementary for saved records, including annotated statuses',()=>{
  for(const status of ['Ready','Ready — evidence checked','Complete',' ready: reviewed ','Complete - verified']){
    const j={stage:'Saved',researchStatus:status,decisionBrief:'Existing brief'};
    assert.equal(M.opportunityMatches(j,'ready'),true);
    assert.equal(M.opportunityMatches(j,'research'),false);
  }
  for(const status of ['Partial — source needed','Blocked','Not Ready','Ready to apply','Incomplete','']){
    const j={stage:'Saved',researchStatus:status,decisionBrief:'Existing brief'};
    assert.equal(M.opportunityMatches(j,'research'),true);
    assert.equal(M.opportunityMatches(j,'ready'),false);
  }
  assert.equal(M.opportunityMatches({stage:'Saved',researchStatus:'Ready',decisionBrief:'  '},'research'),true);
  assert.equal(M.opportunityMatches({stage:'Applied',researchStatus:'Ready',decisionBrief:'Done'},'ready'),false);
});

test('a role with multiple reply proposals counts once and closed roles stay out',()=>{
  const jobs = ['Applied','Closed','Saved'].map((stage,i)=>({id:String(i),stage,
    suggestedUpdate:i===2?'  ':'PROPOSE: screen\nPROPOSE: interview'}));
  assert.deepEqual(M.opportunityRows(jobs,{view:'replies',query:''}).map(x=>x.id),['0']);
});

test('stage aliases agree in list and dated results, including closed milestones',()=>{
  const rows=['Interview','Interviewing','Screening','Screen','Applied','Offer','Closed'].map(Stage=>
    ({Stage,'Date Applied':today,'Furthest Reached':Stage==='Closed'?'Interviewing':''}));
  const report=summarize(rows,today,0);
  assert.equal(report.total.active,rows.filter(r=>M.opportunityMatches({stage:r.Stage},'applied')).length);
  assert.deepEqual(report.total,{applications:7,active:6,screenOrFurther:6,interviews:4,offers:1});
  assert.equal(summarize([{Stage:'Interview'}],today,0).undated,1);
  assert.equal(M.opportunityMatches({stage:'Interview requested'},'applied'),false);
  for(const stage of ['Tailoring–in review','Tailoring - in review','Tailoring — in review']) {
    assert.equal(M.opportunityMatches({stage},'preparing'),true);
  }
});

test('cohort ranges are inclusive and every breakdown conserves totals',()=>{
  const dates=['2026-06-18',today,'2026-05-19','2026-05-18','2026-03-20','2026-03-19','2026-02-30'];
  const rows=dates.map((d,i)=>({'Date Applied':d,Stage:i%2?'Closed':'Interview',Source:i%3?'Direct':''}));
  for (const [period,n] of [[30,2],[90,4],[0,5]]) {
    const r=summarize(rows,today,period);
    assert.equal(r.total.applications,n);
    for(const group of Object.values(r.groups)) for(const key of Object.keys(r.total)) {
      assert.equal(group.reduce((sum,x)=>sum+x[key],0),r.total[key]);
    }
  }
});

test('date views retain tracked jobs, new leads and overrides, not completed screens',()=>{
  const posts=['New','Processed','Ignored'].map(state=>({id:state,kind:'lead',state,dateFound:today}));
  posts.push({id:'p',state:'Ignored',decision:'Pursue',kind:'lead',dateFound:today},
    {id:'s',stage:'Saved',kind:'opportunity',dateFound:today},
    {id:'done',state:'Processed',decision:'Pursue',kind:'lead',dateFound:today});
  assert.deepEqual(M.recentPosts(posts,1,now).filter(p=>M.inPostReview(p)).map(p=>p.id),['New','p','s']);
  assert.equal(M.postRows(posts,1,true,now).length,6);
  assert.equal(M.inPostReview(posts[5]),false);
  assert.equal(M.inPostReview({...posts[0],decision:'Pursue'}),true);
  assert.equal(M.inPostReview({...posts[3],decision:'Close'}),false);
  assert.equal(M.inPostReview(posts[4],'Closed'),false);
  assert.equal(M.postRows(posts,0,false,now).length,1);
  assert.equal(M.recentPosts([{firstSeenAt:'2026-06-17T06:59:59Z'},{firstSeenAt:'2026-06-17T07:00:00Z'}],1,now).length,1);
});

test('latest dated assessment wins even when prepended or separated by escaped line breaks',()=>{
  const path='Contact path · 2026-06-16 · No verified route\nContact path · 2026-06-15 · Recruiter';
  assert.equal(S.contact({contactResearch:path},today).named,false);
  assert.equal(S.contact({contactResearch:'Header\\nContact path · 2026-06-17 · Referral'},today).named,true);
  assert.equal(S.contact({contactResearch:'Contact path · 2026-06-17 · Unknown'},today).named,false);
  assert.equal(S.priority({stage:'Saved',decisionBrief:'Priority · 2026-06-17 · Pass · Ineligible\nPriority · 2026-06-14 · Verify first'},today).choice,'Pass');
  assert.equal(M.urgent({suggestedUpdate:'[2026-05-01] TYPE: interview\n[2026-06-16] TYPE: needs-action'},now),true);
  assert.equal(M.urgent({suggestedUpdate:'[2026-06-18] TYPE: interview'},now),false);
});

test('unique listing counts preserve both records, separate requisitions and protected decisions',()=>{
  const j={company:'Demo',role:'Director',stage:'Saved',jobKey:'12345678-0000-0000-0000-123456789abc'};
  const copy={...j,jobKey:'ats:demo:'+j.jobKey+' | source:20',pursue:true};
  const other={...j,jobKey:'ats:demo:21'};
  assert.equal(M.repeatedRecords([j,copy,other]).size,2);
  assert.equal(M.repeatedRecords([j,other]).size,0);
  assert.equal(M.repeatedRecords([j,{...copy,company:'Distinct'}]).size,0);
  assert.equal(combinePosts([{sourceKey:'ATS:DEMO:21'}],[{sourceKey:'ats:demo:21'}]).length,1);
});

test('board recency stays independent of errors and excludes paused or future reads',()=>{
  const board={Enabled:true,'Last Success':'2026-06-17T10:00:00Z','Last Error':'Partial'};
  assert.equal(M.freshSource(board,now),true);
  assert.equal(M.sourceHealth(board,now).kind,'partial');
  assert.equal(M.freshSource({...board,Enabled:false},now),false);
  for(const stamp of [null,'invalid','2026-06-17T09:59:59Z','2026-06-17T12:00:01Z']){
    assert.equal(M.freshSource({...board,'Last Success':stamp},now),false);
  }
});

test('visible categories, action and contact filters agree with the cards and pipeline summary',()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const controls=new Map();
  const get=id=>{
    if(!controls.has(id))controls.set(id,{value:'',innerHTML:'',textContent:'',addEventListener(){}});
    return controls.get(id);
  };
  const day=M.localDate();
  const jobs=['Saved','Saved','Saved','Saved','Applied','Interview','Interviewing','Closed','Tailoring'].map((stage,i)=>{
    const action=['Apply now','Network first','Verify first','Pass'][i];
    const named=i===1||i===5;
    return {id:'job'+i,company:'Example',role:'Role '+i,stage,fit:4,fitBasis:'JD',
      researchStatus:i<2?'Ready — checked':'Partial',recommendation:'Worth a look',
      decisionBrief:action?'Priority · '+day+' · '+action+' · reviewed':'',
      lastVerifiedAt:day,contactResearch:named?'Contact path · '+day+' · Referral':'',
      suggestedUpdate:i===5||i===7?'PROPOSE: test':'',named,action};
  });
  const context=vm.createContext({window:{Waypoint:M,SearchSupport:S,addEventListener(){}},
    document:{getElementById:get,addEventListener(){}},fixture:jobs});
  const src=fs.readFileSync(require.resolve('../public/focus.js'),'utf8');
  vm.runInContext(src.slice(0,src.lastIndexOf('showHashView();'))+'\njobs=fixture;',context);
  const stage=get('stage-filter'), move=get('move-filter'), route=get('contact-filter');
  stage.value='active';
  context.render();
  assert.deepEqual([...get('stats').innerHTML.matchAll(/<b>(\d+)<\/b>/g)].map(m=>+m[1]),[3,2,1,3]);
  const categories={active:[0,1,2,3,4,5,6,8],decide:[0,1,2,3],preparing:[8],applied:[4,5,6],
    ready:[0,1],research:[2,3,8],replies:[5]};
  for(const [category,indices] of Object.entries(categories)){
    stage.value=category;
    for(const action of ['','Apply now','Network first','Verify first','Pass']){
      move.value=action;
      for(const path of ['','named','missing']){
        route.value=path;
        const expected=indices.map(i=>jobs[i]).filter(j=>action?j.action===action:j.action!=='Pass')
          .filter(j=>!path||j.named===(path==='named')).map(j=>j.id);
        context.renderOpportunities();
        const cards=get('opportunity-cards').innerHTML;
        assert.deepEqual([...cards.matchAll(/data-pursue="(job\d+)"/g)].map(m=>m[1]).sort(),expected);
        assert.equal(parseInt(get('opportunity-count').textContent,10),expected.length);
      }
    }
  }
});
