const M=window.Waypoint,$=id=>document.getElementById(id);
let employerData=null,contactEvidence=null,contactPlan=null;
let backupStatus={state:'unavailable'};
let jobs=[],ops=null,signals=[],posts=null,selected=null,detailTab='brief',closing=null,preview=false,opsError='',signalsError='',postsError='',lastRefresh=0;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const short=(s,n=210)=>String(s||'').replace(/\s+/g,' ').slice(0,n)+(String(s||'').length>n?'…':'');
const link=(url,label,cls='')=>{const safe=M.safeUrl(url);return safe?`<a class="${cls}" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`:'';};
// Linkify original text, then escape each non-link segment; never reinterpret escaped entities.
function prose(value){const s=String(value||''),re=/https?:\/\/[^\s<>"']+/g;let out='',last=0;for(const m of s.matchAll(re)){out+=esc(s.slice(last,m.index));const u=m[0].replace(/[),.;]+$/,'');out+=link(u,u)+esc(m[0].slice(u.length));last=m.index+m[0].length;}return '<div class="prose">'+(out+esc(s.slice(last))).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')+'</div>';}
function notify(message){$('toast').textContent=message;$('toast').hidden=false;setTimeout(()=>$('toast').hidden=true,6500);}
async function get(path){const r=await fetch(path,{cache:'no-store'});let d;try{d=await r.json();}catch{throw new Error('Could not read the server response.');}if(!r.ok||d.error){const error=new Error(d.error||`Request failed (${r.status}).`);error.code=d.code;throw error;}return d;}
async function readFeeds(){
 const results=[];
 let blocked=null;
 // Read one feed at a time. A monthly block affects every feed, so stop rather
 // than issuing more calls that are guaranteed to fail.
 for(const path of ['/.netlify/functions/jobs?active=true&relationships=1','/.netlify/functions/operations','/.netlify/functions/signals','/.netlify/functions/new-posts']){
  if(blocked){results.push({status:'rejected',reason:blocked});continue;}
  try{results.push({status:'fulfilled',value:await get(path)});}
  catch(reason){results.push({status:'rejected',reason});if(reason.code==='AIRTABLE_MONTHLY_LIMIT')blocked=reason;}
 }
 return results;
}
async function load(){
 if ($('refresh').disabled) return;
 if(document.body.dataset.view==='results'&&lastRefresh)loadReport();
 $('refresh').disabled=true;$('load-error').hidden=true;$('data-status').textContent='Refreshing…';
 const results=await readFeeds();
 employerData=null;contactEvidence=null;
 backupStatus=await fetch('/.netlify/functions/backup-status',{cache:'no-store'}).then(r=>r.json()).catch(()=>({state:'unavailable'}));
 if(results[0].status==='fulfilled'){const d=results[0].value;jobs=d.jobs||[];feedStamp=Date.parse(d.asOf)||Date.now();preview=!!d.preview;employerData=preview?null:d.employerReviews;contactEvidence=preview?null:d.relationships;$('data-status').textContent=`Pipeline read ${new Date(d.asOf||Date.now()).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Phoenix'})} Tucson time`;$('notice').hidden=!preview;$('notice').textContent='Review preview: a captured tracker snapshot. Changes are disabled here.';}
 else{$('load-error').hidden=false;$('load-error').textContent=results[0].reason.message+' Previously loaded data, if any, may be stale.';$('data-status').textContent=results[0].reason.code==='AIRTABLE_MONTHLY_LIMIT'?'Tracker blocked · monthly API allowance exhausted':'Pipeline refresh failed';}
 if(results[1].status==='fulfilled'){ops=results[1].value;opsError='';}else{ops=null;opsError=results[1].reason.message;}
 if(results[2].status==='fulfilled'){signals=results[2].value.signals||[];signalsError='';}else{signals=[];signalsError=results[2].reason.message;}
 if(results[3].status==='fulfilled' && Array.isArray(results[3].value.posts)){
  posts=results[3].value.posts;postsError='';
 }else{postsError=results[3].reason?.message||'Recent discoveries could not be read.';}
 lastRefresh=Date.now();
 $('today-date').textContent=new Date().toLocaleDateString('en-US',{timeZone:'America/Phoenix',weekday:'long',month:'long',day:'numeric'});
 render();restorePosition();$('refresh').disabled=false;
}
function fitBadge(item) {
 const score=item.fit;
 if (!Number.isInteger(score) || score<1 || score>5) return '<span class="fit-score unrated">Fit unscored</span>';
 const basis={JD:'Job description',Title:'Title only'}[item.fitBasis] || 'Basis unrecorded';
 return `<span class="fit-score level-${score}"><b>Fit ${score}/5</b><span>${basis}</span></span>`;
}
const S=window.SearchSupport;
const contactPath=j=>S.contact(j,M.localDate());
const move=j=>S.priority(j,M.localDate());
function screened(j){return move(j).choice==='Pass'&&!j.pursue&&!j.suggestedUpdate;}
function contactDate(day){
 return day?new Date(day+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'America/Phoenix'}):'';
}
function connectionNote(j){
 const r=contactPlan?.find(x=>x.id===j.id);
 if(!r)return '';
 const badge= r.date? ' · '+contactDate(r.date):'';
 return `<section class="rel-evidence"><strong>${esc(r.label+badge)}</strong><p>${esc(r.why)}</p>
  ${r.checked?'<small>Reviewed '+esc(contactDate(r.checked))+' · Check for newer replies</small>':''}
  ${r.url?link(r.url,'Source message · '+contactDate(r.day),'quiet'):''}</section>`;
}
function renderConnections(active,priority){
 const host=$('relationships');
 if(!host)return;
 host.hidden=false;
 contactPlan=window.Relationships?.plan(active,contactEvidence,M.localDate(),contactPath)||null;
 const byId=new Map(active.map(j=>[j.id,j]));
 // Keep the meeting itself in the existing priority panel.
 const rows=(contactPlan||[]).filter(r=>r.group!=='prep'||r.id!==priority?.id);
 const main=rows.filter(r=>!['hold','route','prep'].includes(r.group)).slice(0,3);
 const more=rows.filter(r=>!main.includes(r));
 const count=rows.filter(r=>['request','review','warm'].includes(r.group)).length;
 $('rel-count').textContent=contactPlan?(count?count+' to review':'No urgent flags'):'';
 function card(r){
  const j=byId.get(r.id);
  const when=r.date?contactDate(r.date):r.label;
  return `<button type="button" class="rel-row rel-${esc(r.group)}" data-review="${esc(j.id)}" data-section="${esc(r.section)}">
    <span class="rel-date">${esc(when)}</span><span class="rel-copy"><strong>${esc(j.company)}</strong>
    <span>${esc(short(j.role,88))}</span><small>${r.date?esc(r.label)+' · ':''}${esc(r.why)}</small></span>
    <span aria-hidden="true">→</span></button>`;
 }
 $('rel-list').innerHTML=main.map(card).join('')||'<p class="section-note">'+(contactPlan?
  'No current request or scheduled check-in identified. Review pending proposals separately.':
  'Relationship history unavailable. Check your correspondence before following up.')+'</p>';
 $('rel-more').textContent='Other conversations and contact research ('+more.length+')';
 $('rel-other').hidden=!more.length;
 $('rel-extra').innerHTML=more.map(card).join('');
}
function employerCheck(j){
 return window.EmployerReview?.assess(j,employerData)||{state:'unavailable'};
}
function employerBody({row,state,due}){
 if(!row)return '<p class="info-box">'+({unavailable:'Employer research is unavailable. Refresh to retry.',invalid:'This review needs verification. Do not rely on it yet.',missing:'This specific role has no employer review yet. Funding, team turnover and benefits remain open questions.'}[state])+'</p>';
 return `<div class="outlook"><small class="${state==='due'?'due':''}">${state==='due'?'Recheck before using · Historical review':'Reviewed'} ${esc(row.checked)}${state==='due'?'':' · Recheck by '+esc(due)}</small>
 <h3>${esc(row.headline)}</h3><p>${esc(row.business)}</p>
 <p><b>Leadership and restructuring</b> ${esc(row.change)}</p>
 <p><b>Working there</b> ${esc(row.people)}</p>
 <p><b>This role</b> ${esc(row.team)}</p>
 <div class="ask"><b>Ask in conversation</b><p>${esc(row.ask)}</p></div>
 <div class="proof">${row.sources.map(s=>link(s.url,s.label)).join('')}</div></div>`;
}
function renderEmployers(active,priority){
 const host=$('employer-list');if(!host)return;
 const items=active.map(j=>({j,review:employerCheck(j)}));
 const covered=items.filter(x=>x.review.row).sort((a,b)=>Number(b.j.id===priority?.id)-Number(a.j.id===priority?.id)||M.rank(b.j)-M.rank(a.j));
 const due=covered.filter(x=>x.review.state==='due').length;
 const invalid=items.filter(x=>x.review.state==='invalid').length;
 host.innerHTML=!Array.isArray(employerData)?employerBody({state:'unavailable'}):
 `<p class="coverage">${covered.length-due} current · ${due+invalid} to recheck · ${items.length-covered.length-invalid} unreviewed. Missing evidence leaves the question open. Fit is scored separately.</p>
 <div class="outlook-grid">${covered.map(({j,review})=>`<article><div class="company">${esc(j.company)} ${fitBadge(j)}</div><h2>${esc(j.role)}</h2>
 ${employerBody(review)}<button class="quiet" data-open-opportunity="${esc(j.id)}" data-section="employer">Open role →</button></article>`).join('')}</div>`;
}
function render(){const active=jobs.filter(j=>M.opportunityMatches(j,'active')&&!screened(j)),decide=active.filter(j=>M.opportunityMatches(j,'decide')),research=active.filter(j=>M.opportunityMatches(j,'ready')),replies=active.filter(j=>M.opportunityMatches(j,'replies')),applied=active.filter(j=>M.opportunityMatches(j,'applied'));
 $('stats').innerHTML=[[decide.length,'awaiting a decision'],[research.length,'decision briefs ready'],[replies.length,'roles with reply updates'],[applied.length,'applications in motion']].map(([n,s])=>`<div class="stat"><b>${n}</b><span>${s}</span></div>`).join('');
 const priority = M.shortlist(applied).find(job => M.urgent(job) || M.isAdvancedStage(job.stage));
 const prep = priority && (M.isInterviewStage(priority.stage)||/TYPE:\s*interview/i.test(priority.suggestedUpdate||'')) && (priority.prep?.likely||priority.prep?.questions);
 $('priority-action').innerHTML = priority ? `<article class="priority-panel"><div class="priority-copy"><div class="priority-meta"><small>${prep?'Interview preparation':'Application follow-up'}</small>${fitBadge(priority)}</div><h2>${esc(priority.company)}</h2><b>${esc(priority.role)}</b><p>${esc(short(priority.decisionBrief||priority.nextAction||priority.fitRead,245))}</p><button class="quiet" data-review="${esc(priority.id)}" data-section="${prep?'prep':'brief'}">${prep?'Open interview prep':'Review next step'} →</button>${prep&&!preview&&window.InterviewCoach?` <button type="button" data-practice="${esc(priority.id)}" class="practice-start">Practice interview</button>`:''}${employerCheck(priority).row?` <button class="quiet" data-review="${esc(priority.id)}" data-section="employer">Employer outlook</button>`:''}</div><img class="priority-art" src="/catalina-sunset.webp" alt="" width="1400" height="467"></article>` : '';
 renderEmployers(active,priority);
 renderConnections(active,priority);
 renderPicks(decide);
 const follow=active.filter(j=>j.id!==priority?.id && (j.suggestedUpdate||j.nextAction)).sort((a,b)=>M.rank(b)-M.rank(a));
 $('follow-count').textContent='('+follow.length+')';
 $('followups').innerHTML=follow.map(j=>`<div class="followup"><button data-review="${esc(j.id)}"><strong>${esc(j.company)}</strong><p>${esc(j.nextAction||j.role)}</p></button></div>`).join('')||'<p>No other follow-ups recorded.</p>';
 const sweep=ops?.runs?.find(run=>run.Workflow==='intake-research-replies' && run['Finished At']);
 const finish=M.date(sweep?.['Finished At']);
 const overdue=finish && Date.now()-finish.getTime()>7200000;
 $('sweep-health').textContent=finish?`Last intake sweep · ${tucsonDate(finish,true)} Tucson · ${sweep.Status}${overdue?' · Overdue':''}`:'Intake sweep status unavailable';
 renderNewPosts();renderOpportunities();renderSignals();renderSystem();if(selected)renderDetail();
}
function decisionButtons(job, lead) {
 const disabled=preview?'disabled':'';
 if(job && job.stage!=='Closed') {
  return `<button class="primary-btn" data-pursue="${esc(job.id)}" aria-pressed="${!!job.pursue}" ${disabled}>${job.pursue?'Pursuing ✓':'Pursue'}</button><button class="quiet" data-close="${esc(job.id)}" ${disabled}>Close</button>`;
 }
 if(!lead?.leadRecordId || !['New','Ignored'].includes(lead.state)) return '';
 const button=(value,label,style)=>`<button class="${style}" data-lead-id="${esc(lead.leadRecordId)}" data-decision="${value}" ${disabled}>${label}</button>`;
 if(lead.decision==='Close') return button('','Undo close','quiet');
 return button(lead.decision==='Pursue'?'':'Pursue',lead.decision==='Pursue'?'Pursuing ✓':'Pursue','primary-btn')+button('Close','Close','quiet');
}
function renderPicks(saved) {
 const today=M.localDate();
 let picks;
 for(const run of ops?.briefs||[]) {
  const finished=M.date(run['Finished At']);
  if(!finished||M.localDate(finished)!==today) continue;
  try {
   const review=JSON.parse(run.Details).daily_review;
   if(review?.date===today && Array.isArray(review.picks)){picks=review.picks;break;}
  } catch { continue; }
 }
 const tracked=new Map(saved.filter(job=>move(job).choice!=='Pass').map(job=>[job.id,job]));
 const leads=new Map((posts||[]).filter(p=>p.kind==='lead' && p.state==='New' && p.decision!=='Close').map(p=>[p.sourceKey,p]));
 const choices=picks===undefined ? M.opportunityRows(saved.filter(j=>!j.pursue && move(j).choice!=='Pass' && M.research(j)==='Ready' && j.recommendation!=='Low priority'),{view:'decide',query:'',sort:'priority'}).slice(0,2).map(job=>({key:job.id,why:short(job.decisionBrief||job.fitRead,260)})) : picks;
 const rows=choices.filter(p=>p && (tracked.has(p.key)||leads.has(p.key))).slice(0,2);
 $('today-cards').innerHTML=rows.map(p=>{
  const job=tracked.get(p.key),item=job||leads.get(p.key);
  const secondary=job?`<button class="quiet" data-review="${esc(job.id)}">Review brief →</button>`:link(item.applyUrl||item.sourceUrl,'Read posting','quiet');
  return `<article class="pick"><div class="pick-top"><div class="pick-company">${esc(item.company)}<span>${esc(job?.recommendation||item.status)}</span></div>${fitBadge(item)}</div><h3>${esc(item.role)}</h3><p>${esc(p.why)}</p>${p.question?'<p class="pick-question"><strong>Weigh up</strong> '+esc(p.question)+'</p>':''}<div class="post-links">${decisionButtons(job,item)}${secondary}</div></article>`;
 }).join('')||(postsError?'<p class="error">Recent leads could not refresh. Use Refresh to retry.</p>':'<p class="empty">No current picks ready for a decision.</p>');
}
const Q=window.WaypointQueue;
const controls=['lens','opportunity-sort','move-filter','contact-filter','period','post-window'];
const storageKey='waypoint.queue.v1';
function readPrefs(){
 try{return JSON.parse(localStorage.getItem(storageKey))||{};}catch{return {};}
}
const prefs=readPrefs();
let queueStage=Object.hasOwn(Q.stages,prefs.stage)?prefs.stage:'active';
let since=Number(prefs.visit)||0,visited=false,restored=false,feedStamp=0;
for(const id of controls){
 const el=$(id);
 if([...el.options].some(o=>o.value===prefs[id]))el.value=prefs[id];
}
function savePrefs(){
 if(preview)return;
 try{
  const next={stage:queueStage,visit:Math.max(readPrefs().visit||0,visited?feedStamp:0)};
  for(const id of controls)next[id]=$(id).value;
  localStorage.setItem(storageKey,JSON.stringify(next));
 }catch{}
}
function rememberPosition(){
 if(preview||document.body.dataset.view!=='opportunities'||!visited)return;
 try{
  sessionStorage.setItem(storageKey,JSON.stringify({stage:queueStage,y:scrollY,id:selected,tab:detailTab,history:$('post-history').checked}));
 }catch{}
}
function restorePosition(){
 if(!visited||restored||preview||document.body.dataset.view!=='opportunities')return;
 restored=true;
 let p;try{p=JSON.parse(sessionStorage.getItem(storageKey));}catch{}
 if(!p||p.stage!==queueStage)return;
 if(p.history&&queueStage==='inbox'){$('post-history').checked=true;renderOpportunities();}
 const match=[...$('opportunity-cards').querySelectorAll('[data-review]')].some(b=>b.dataset.review===p.id);
 if(match&&queueStage!=='inbox'&&['brief','qualifications','employer','contacts','prep','history'].includes(p.tab))review(p.id,p.tab,false);
 if(Number.isFinite(p.y))window.scrollTo(0,p.y);
}
function queueRow(r,repeated){
 const j=r.job,id=esc(j.id);
 const money=String(j.comp||'').match(/\$[\d,]+(?:\.\d+)?\s*(?:[–—-]|to)\s*\$[\d,]+(?:\.\d+)?/i);
 const pay=money?money[0]+' '+(/hour|\/hr/i.test(j.comp)?'hourly':''):short(j.comp,42);
 const meta=[pay||'Pay unverified',short(j.workMode,32)].filter(Boolean).join(' · ');
 const flag=r.deadline?'Deadline · '+contactDate(r.closing):r.link?.date?contactDate(r.link.date):
   r.urgent&&j.nextActionDate?'Review · '+contactDate(j.nextActionDate.slice(0,10)):M.freshness(j).label;
 const stage=M.canonicalStage(j.stage);
 const tone=r.interview?'interview':M.opportunityMatches(j,'applied')?'applied':r.action.choice==='Verify first'?'verify':'other';
 const section=$('lens').value==='stability'?'employer':r.section;
 const cue=$('lens').value==='stability'?(employerCheck(j).state==='current'?'Review evidence':'Recheck stability'):r.label;
 return `<article class="queue-row ${selected===j.id?'chosen':''}">
 <button class="queue-role" data-review="${id}" data-section="${$('lens').value==='stability'?'employer':'brief'}">
  <strong>${esc(j.company)}</strong><span>${esc(j.role)}</span><small>${esc(meta)}</small>
  ${repeated?'<small class="duplicate">Shared posting · check both records</small>':''}</button>
 <div class="queue-fit">${fitBadge(j)}</div>
 <div class="queue-stage"><span class="qt-${tone}">${esc(stage||'Check stage')}</span></div>
 <button class="queue-action" data-review="${id}" data-section="${esc(section)}"><b>${esc(cue)} →</b>
  <small class="${r.deadline?'due':''}">${esc(flag)}</small></button>
 <div class="queue-buttons">${decisionButtons(j)}</div></article>`;
}
function filterPanel(open){
 $('advanced').setAttribute('aria-expanded',String(open));
 $('more-filters').hidden=!open;
}
function renderOpportunities(){
 const now=new Date(), inbox=queueStage==='inbox',history=$('post-history').checked;
 const query=$('search').value.trim(),lens=$('lens').value;
 const items=Q.build(jobs,contactPlan,now);
 const pending=Q.inbox(posts||[],jobs).length;
 const tabs=$('queue-tabs');
 if(!tabs.childElementCount)tabs.innerHTML=Object.entries(Q.stages).map(([k,v])=>`<button type="button" data-stage="${k}">${v} <span></span></button>`).join('');
 for(const b of tabs.children){
  const k=b.dataset.stage;
  b.setAttribute('aria-pressed',String(queueStage===k));
  b.firstElementChild.textContent=k==='inbox'?(postsError||!posts?'–':pending):items.filter(r=>Q.inStage(r.job,k)).length;
 }
 for(const id of ['lens','opportunity-sort','advanced','opportunity-cards'])$(id).hidden=inbox;
 for(const id of ['post-window','archive','post-cards'])$(id).hidden=!inbox;
 $('search').placeholder=inbox?'Search leads…':'Search roles, companies or research…';
 $('opportunity-sort').disabled=lens==='hour';
 const n=Number(!!$('move-filter').value)+Number(!!$('contact-filter').value)+Number($('period').value!=='0');
 $('advanced').textContent='Filters'+(n?' · '+n:'');
 $('more-filters').hidden=inbox||$('advanced').getAttribute('aria-expanded')!=='true';
 $('clear-queue').hidden=!(query||(inbox?history||$('post-window').value!=='0':lens||n));
 const counter=$('opportunity-count');
 if(document.body.dataset.view==='opportunities'&&feedStamp&&!visited&&!preview){visited=true;savePrefs();}
 if(inbox){
  const cards=$('post-cards');
  const rows=Q.inbox(posts||[],jobs,Number($('post-window').value),history,now)
   .filter(p=>[p.company,p.role].join(' ').toLowerCase().includes(query.toLowerCase()));
  const byId=new Map(jobs.map(j=>[j.id,j])),repeated=M.repeatedRecords(rows);
  counter.textContent=!posts?'Inbox unavailable':quantity(rows.length,history?'discovery':'lead',history?'discoveries':'leads')+
    (history?' · Includes tracked, processed, screened-out and closed records. Recent history plus older pending leads.':' · Awaiting review before joining your active list.');
  cards.innerHTML=(postsError?'<p class="error">'+esc(postsError)+(posts?' Showing the last successful read.':'')+'</p>':'')+
   (rows.length?rows.map(p=>postCard(p,byId,repeated.has(p))).join(''):posts?'<p class="empty">No leads in this view.</p>':'');
  return;
 }
 const reviewed=new Set(items.filter(r=>lens==='stability'&&employerCheck(r.job).row).map(r=>r.job.id));
 const rows=Q.list(items,{stage:queueStage,lens,query,action:$('move-filter').value,route:$('contact-filter').value,
   period:Number($('period').value),since,sort:$('opportunity-sort').value,reviewed},now);
 const repeated=M.repeatedRecords(items.map(r=>r.job));
 if(selected&&document.body.dataset.view==='opportunities'&&!rows.some(r=>r.job.id===selected)&&!$('detail').hidden){selected=null;syncDetail();}
 const note={hour:'Up to three priorities in this list',fit:'Check the score basis before deciding',events:'Interviews and application deadlines within seven days',
  new:since?'First seen since '+tucsonDate(since,true):'First visit on this device. Your next visit will show newly seen roles.',
  stability:'Employer reviews or a recorded Strong rating. Verify team funding separately.',
  them:'Recorded waits, completed replies and hiring pauses',me:'Requests, preparation, reviews and deadlines'}[lens];
 counter.textContent=quantity(rows.length,'role')+(note?' · '+note:'')+(!contactPlan&&['them','me','hour'].includes(lens)?' · Relationship data unavailable':'');
 $('opportunity-cards').innerHTML=rows.length?
  '<div class="queue-head" aria-hidden="true"><span>Employer &amp; role</span><span>Fit</span><span>Stage</span><span>Next step</span><span>Decision</span></div>'+
  rows.map(r=>queueRow(r,repeated.has(r.job))).join(''):'<p class="empty">No roles match this view.</p>';
}
function renderNewPosts(){
 let mail='';
 for(const run of ops?.runs||[]){try{const q=JSON.parse(run.Details).queue_health;if(Number.isInteger(q?.alerts_queued)){mail=` · ${q.alerts_queued} alert emails queued at ${tucsonDate(q.checked_at,true)}`;break;}}catch{}}
 const pending=Q.inbox(posts||[],jobs).length;
 $('new-posts-summary').textContent=postsError?'Inbox could not refresh.':quantity(pending,'lead')+' awaiting review in Opportunities'+mail;
}
function resetFilters(){
 $('search').value='';$('post-history').checked=false;
 for(const id of controls)if(id!=='opportunity-sort')$(id).selectedIndex=0;
 filterPanel(false);
}
function switchList(k){
 if(!Object.hasOwn(Q.stages,k))return;
 queueStage=k;selected=null;resetFilters();syncDetail();renderOpportunities();savePrefs();window.scrollTo(0,0);
}
$('queue-tabs').addEventListener('click',e=>{const b=e.target.closest('[data-stage]');if(b)switchList(b.dataset.stage);});
$('advanced').onclick=()=>filterPanel($('more-filters').hidden);
$('clear-queue').onclick=()=>{resetFilters();renderOpportunities();savePrefs();};
for(const id of [...controls,'post-history'])$(id).addEventListener('change',()=>{renderOpportunities();savePrefs();window.scrollTo(0,0);});
$('search').addEventListener('input',()=>{renderOpportunities();window.scrollTo(0,0);});
window.addEventListener('pagehide',rememberPosition);
function quantity(n,one,many=one+'s'){return n+' '+(n===1?one:many);}
function tucsonDate(value,withTime=false){
 const d=M.date(value);
 return d?d.toLocaleString('en-US',{timeZone:'America/Phoenix',month:'short',day:'numeric',...(withTime?{hour:'numeric',minute:'2-digit'}:{})}):'';
}
function postCard(post,activeById,repeated){
 const active=activeById.get(post.id),status=active?.stage||(post.decision==='Close'?'Closed by you':post.state==='Processed'?'Processed':post.decision==='Pursue'?'Pursuing':post.status);
 const observed=post.firstSeenAt?(post.usesCreatedTime?'Logged ':'First seen ')+tucsonDate(post.firstSeenAt,true):'Logged '+post.dateFound;
 const employer=tucsonDate(post.employerAt);
 const source=link(post.applyUrl||post.sourceUrl,'View posting');
 return `<article class="job-card post-card"><div class="post-top"><div class="post-identity"><strong class="company">${esc(post.company||'Company unknown')}</strong><span class="tag ${status==='Needs verification'?'partial':''}">${esc(status)}</span></div>${fitBadge(active||post)}</div>
 <h3>${esc(post.role||'Role unknown')}</h3>${repeated?'<span class="tag partial">Same posting on another record</span>':''}<div class="meta"><span>${esc(observed)}</span>${post.location?'<span>'+esc(post.location)+'</span>':''}${employer?'<span>'+esc((post.employerDateKind||'Employer date')+' · '+employer)+'</span>':''}</div>
 ${post.nextStep?'<details class="post-check"><summary>What needs checking</summary><p>'+esc(post.nextStep)+'</p></details>':''}
 <div class="post-links">${decisionButtons(active,post)}${source}${active?.stage&&active.stage!=='Closed'?'<button class="quiet" data-open-opportunity="'+esc(post.id)+'">Review brief</button>':''}</div></article>`;
}
function renderSignals(){$('signal-cards').innerHTML=signalsError?`<p class="error">Signals could not refresh: ${esc(signalsError)}</p>`:signals.filter(s=>!['Dismissed','Closed','Archived'].includes(s.status)).map(s=>`<article class="signal-card"><div class="meta">${esc(s.company||'Company not recorded')} · ${esc(s.date||'Date not recorded')}</div><h3>${esc(s.signal||s.title||'Signal')}</h3><p>${esc(s.summary||'No summary recorded.')}</p>${link(s.sourceUrl,'Original source')}${s.angle?'<h4>Conversation angle</h4>'+prose(s.angle):''}${s.staged?'<details><summary>Outreach draft</summary>'+prose(s.staged)+'</details>':''}</article>`).join('')||'<p class="empty">No active signals recorded.</p>';}
function recoveryCard(){return `<section class="system-card"><h2>Recovery copies</h2><p class="${backupStatus?.state==='healthy'?'':'notice'}">${esc(({healthy:'Daily encrypted backup verified.',warning:'The latest backup attempt failed. The previous verified copy is preserved.',stale:'Backup overdue or not yet verified. Recovery needs attention.',not_activated:'Daily backups are awaiting activation.',unavailable:'Backup status could not be checked.'})[backupStatus?.state]||'Backup status is unavailable.')}</p>${backupStatus?.lastVerifiedAt?'<p>Newest verified copy: '+esc(new Date(backupStatus.lastVerifiedAt).toLocaleString('en-US',{timeZone:'America/Phoenix',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))+'.</p>':''}${backupStatus?.verifiedRows?`<p>Private evidence tables verified · ${Object.keys(backupStatus.verifiedRows).filter(n=>n.startsWith('waypoint_evidence.')).length} of 7</p>`:''}${backupStatus?.remainingTransferBytes!=null?`<p>Monthly transfer available · ${(backupStatus.remainingTransferBytes/1000000).toFixed(1)} MB</p>`:''}<p>A backup is overdue after 36 hours. Historical Airtable record comments remain in the Airtable archive.</p></section>`;}
function renderSystem(){if(!ops){$('system-content').innerHTML=`${recoveryCard()}<div class="error">System coverage could not refresh: ${esc(opsError||'No response')}. A pipeline read does not prove discovery or research ran.</div>`;return;}
 const sources=ops.sources||[],runs=ops.runs||[];
 const now=new Date(), coverage=M.sourceCoverage(sources,now);
 $('system-content').innerHTML=`${recoveryCard()}<section class="system-card"><h2>What is covered</h2><p class="${coverage.overdue||coverage.errors?'notice':''}">${coverage.fresh} of ${coverage.enabled} enabled employer boards read successfully within two hours. ${coverage.overdue} overdue or unverified · ${coverage.errors} with a reported error. These counts can overlap.</p><p class="${coverage.paused?'notice':''}"><b>${coverage.fresh} of ${coverage.registered} registered boards recently verified.</b> ${coverage.paused} paused, including ${coverage.pausedRateLimited} with a recorded HTTP 429. Paused boards are outside hourly direct collection; other discovery channels may still cover those employers.</p>${coverage.workdayAt100?'<p>'+coverage.workdayAt100+' enabled Workday boards returned 100 postings on their last successful read; the feed may represent only a partial listing window.</p>':''}<p>${esc(ops.coverage)}</p><p>A first scan establishes the baseline. New postings are compared against that baseline; the first-seen time is kept separate from employer dates.</p></section><section class="system-card"><h2>Employer sources</h2>${sources.map(s=>`<div class="system-row"><div>${link(s['Careers URL'],s.Company)}<small>${esc(s.Provider)} · ${s['Jobs Seen']??'—'} postings on last successful read</small>${s['Last Error']?'<small>'+esc(s['Last Error'])+'</small>':''}</div><span class="status"><span class="tag ${M.sourceHealth(s,now).kind}">${esc(M.sourceHealth(s,now).label)}</span><br>${s['Last Success']?'Read '+esc(new Date(s['Last Success']).toLocaleString('en-US',{timeZone:'America/Phoenix',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})):'Not yet verified'}<small>${s.Enabled?'Enabled':'Paused'}</small></span></div>`).join('')||'<p>No employer boards configured yet.</p>'}</section><section class="system-card"><h2>Recent runs</h2>${runs.slice(0,12).map(r=>`<div class="system-row"><div>${esc(r.Workflow)}<small>${esc(r['Started At']||'Time unknown')}</small><small>${esc(short(r.Details,280))}</small></div><span class="status">${esc(r.Status)}<small>${r['Items Read']??'—'} read · ${r['Items Written']??'—'} written</small></span></div>`).join('')||'<p>No run receipt yet. Coverage is unverified until a real run completes.</p>'}</section><section class="system-card"><h2>Hiring contacts</h2><p>Hunter: ${ops.hunterConfigured?'API key configured. Lookup requires enablement and a click.':'Website link available. API not connected.'} We identify the person before looking up an address. Deliverability does not prove that person owns the hiring decision.</p>${link('https://hunter.io/email-finder','Open Hunter')}</section>`;
}
const views={
 today:['Today’s review',''],
 opportunities:['Opportunities',''],
 signals:['Get there before the posting.','Business changes that may open a useful conversation.'],
 employers:['Would I want to stay here?','Compare the organization, the team and what to ask before committing the next five to seven years.'],
 results:['From application to interview','Recorded milestones for applications, including closed roles.'],
 system:['Know what is working.','Actual run receipts and source coverage, including the gaps.'],
};
let report=null, requestNumber=0;
function drawReport(){
 if(!report)return;
 const t=report.total, key=$('breakdown').value, rows=report.groups[key];
 const rate=r=>r.applications>=10?(100*r.interviews/r.applications).toFixed(1)+'%':'—';
 const labels={
   outreach:'Documented outreach can come before or after a milestone. Unverified includes missing history. A sent note does not prove delivery or impact.',
   family:'Title keywords assign one group in priority order, starting with AI and automation, then portfolio, transformation and delivery. The recorded search lane stays separate.',
   lane:'Search lanes reflect the classification stored on each opportunity.',
   fit:'Fit is the recorded score. Scores may have changed since the application.',
   source:'Sources group related provider labels. A general job board label cannot identify the original platform.',
   path:'Entry path describes how you entered the process. Missing paths stay unrecorded.'
 };
 const coverage=report.age?
   'Applied through '+report.cutoff+' · '+report.recent+' newer applications set aside.':
   report.recent+' applications are under 21 days old, including '+report.recentActive+' still active.';
 const intro=t.applications?
   '<strong>'+t.active+' of '+t.applications+' applications still active</strong>':'<strong>No applications match these dates</strong>';
 $('funnel').innerHTML=`
 <div class="metrics">${[[t.applications,'Applied'],[t.screenOrFurther,'Screen or later'],[t.interviews,'Interview or later'],[rate(t),'Interview rate'],[t.offers,'Offers']].map(([v,k])=>`<div><b>${v}</b>${k}</div>`).join('')}</div>
 <div class="result-context">${intro}<span>${esc(coverage)}</span></div>
 <p class="section-note">${esc(labels[key])} ${key==='outreach'?report.outreachKnown+' of '+t.applications+' have a documented contact attempt.':''}</p>
 ${rows.length?`<div class="report-scroll" tabindex="0" role="region" aria-label="Application comparisons"><table><thead><tr><th scope="col">Group</th><th>Applied</th><th>Active</th><th>Screen+</th><th>Interview+</th><th>Rate</th><th>Offers</th></tr></thead><tbody>${rows.map(r=>`<tr><th scope="row">${esc(r.key)}</th><td>${r.applications}</td><td>${r.active}</td><td>${r.screenOrFurther}</td><td><strong>${r.interviews}</strong></td><td>${rate(r)}</td><td>${r.offers}</td></tr>`).join('')}</tbody></table></div>`:''}
 <p class="section-note">${esc(report.begin||'All dates')} through ${esc(report.age?report.cutoff:report.today)} · ${report.undated} missing or invalid application dates across all periods.</p>
 <p class="inline-notice">Interview rate counts dated applications reaching interview or later. A screen alone is excluded. Rates are hidden below 10 applications. Results include closed roles and exclude proposed updates. These comparisons cannot establish cause.</p>`;
}
async function loadReport(){
 const token=++requestNumber;
 report=null;
 $('funnel').textContent='Checking application history…';
 try{
   const data=await get('/.netlify/functions/conversions?days='+$('cohort').value+'&age='+$('age').value);
   if(token!==requestNumber)return;
   report=data;drawReport();
 }catch{if(token===requestNumber)$('funnel').textContent='Could not verify application history. Refresh to try again.';}
}
$('age').addEventListener('change',loadReport);
$('cohort').addEventListener('change',loadReport);
$('breakdown').addEventListener('change',drawReport);
function showView(name){
 if(name==='results')loadReport();
 document.body.dataset.view=name;
 document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!=='view-'+name);
 document.querySelectorAll('[data-view]').forEach(el=>{
  const current=el.dataset.view===name;
  el.classList.toggle('active',current);
  if(current) el.setAttribute('aria-current','page');
  else el.removeAttribute('aria-current');
 });
 const hasDetail=name==='today'||name==='opportunities';
 $('detail').hidden=!hasDetail||!selected;
 $('stats').hidden=true;
 document.querySelector('.workspace').classList.toggle('full-width',!hasDetail||!selected);
 $('page-title').textContent=views[name][0];
 $('page-subtitle').textContent=views[name][1];
 $('page-subtitle').hidden=!views[name][1];
}
const narrow=matchMedia('(max-width: 900px)');
let listY=0;
function syncDetail(){
 const name=document.body.dataset.view;
 const open=!!selected&&['today','opportunities'].includes(name);
 const mobile=open&&narrow.matches;
 $('detail').hidden=!open;
 document.querySelector('.workspace').classList.toggle('full-width',!open);
 document.body.classList.toggle('mobile-detail',mobile);
 for(const el of document.querySelectorAll('.top,.primary,.intro,footer'))el.inert=mobile;
 if(mobile){$('detail').setAttribute('role','dialog');$('detail').setAttribute('aria-modal','true');}
 else{$('detail').removeAttribute('role');$('detail').removeAttribute('aria-modal');}
}
narrow.addEventListener('change',syncDetail);
function showHashView(){
 let name=location.hash.slice(1);
 const legacy=name==='new-posts';
 if(legacy){name='opportunities';history.replaceState(null,'','#opportunities');}
 if(!Object.hasOwn(views,name))name='today';
 const previous=document.body.dataset.view;
 if(name!==previous){
  if(previous==='opportunities'){listY=scrollY;rememberPosition();}
  selected=null;
  showView(name);
  if(name==='opportunities'){
   if(legacy){restored=true;switchList('inbox');}
   if(lastRefresh){renderOpportunities();restorePosition();}
   if(previous&&!legacy&&listY)window.scrollTo(0,listY);
  }else if(previous)window.scrollTo(0,0);
 }else if(legacy){restored=true;switchList('inbox');}
 syncDetail();
}
function roleAnchor(id){
 if(narrow.matches||document.body.dataset.view!=='opportunities')return ()=>{};
 const row=[...document.querySelectorAll('.queue-row')].find(el=>el.querySelector('[data-review]').dataset.review===id);
 if(!row)return ()=>{};
 const before=row.getBoundingClientRect().top;
 return ()=>{
  const top=document.querySelector('.queue-tools').getBoundingClientRect().bottom+8;
  const current=row.getBoundingClientRect();
  const goal=Math.max(top,Math.min(before,innerHeight-current.height-12));
  if(current.top<top||current.bottom>innerHeight||before>0&&before<innerHeight)window.scrollBy(0,current.top-goal);
 };
}
function review(id,section='brief',focus=true){
 if(!jobs.some(j=>j.id===id&&j.stage!=='Closed'))return;
 const restore=focus&&selected!==id?roleAnchor(id):null;
 selected=id;detailTab=section;syncDetail();renderDetail();restore?.();
 for(const el of document.querySelectorAll('.queue-row'))el.classList.toggle('chosen',el.querySelector('[data-review]').dataset.review===id);
 if(focus){
  $('detail').querySelector('[aria-selected="true"]')?.focus({preventScroll:true});
  if(!narrow.matches&&$('detail').getBoundingClientRect().top>innerHeight/2)$('detail').scrollIntoView({block:'nearest'});
 }
}
function dismiss(){
 const id=selected,restore=roleAnchor(id);selected=null;syncDetail();restore();
 document.querySelector('.queue-row.chosen')?.classList.remove('chosen');
 const target=[...document.querySelectorAll('.view:not([hidden]) [data-review]')].find(el=>el.dataset.review===id&&el.getClientRects().length);
 target?.focus({preventScroll:true});
}
document.addEventListener('keydown',e=>{
 if(!selected||$('detail').hidden||document.querySelector('dialog[open]'))return;
 if(e.key==='Escape')dismiss();
 const tab=e.target.closest('[data-detail-tab]');
 if(tab&&['ArrowLeft','ArrowRight'].includes(e.key)){
  const tabs=[...$('detail').querySelectorAll('[data-detail-tab]')];
  e.preventDefault();review(selected,tabs[(tabs.indexOf(tab)+(e.key==='ArrowLeft'?-1:1)+tabs.length)%tabs.length].dataset.detailTab);
 }
});
function renderProof(x){
 if(!x)return '';
 return `<div class="proof"><b>${esc(x.employer)} · ${esc(x.skill)}</b>
 <p>${esc(x.contribution)}</p><p>${esc(x.outcome)} ${esc(x.basis)}</p>
 <p><strong>Keep in mind</strong> · ${esc(x.boundary)}</p>
 <small>${esc(x.role)} · ${esc(x.period)} · Profile ${esc(x.source)}</small></div>`;
}
function renderReview(r){
 if(!r)return '<p class="inline-notice">No current evidence map for this role. Browse verified examples below.</p>';
 const a=r.review;
 const source=/^https:\/\//i.test(a.source)?link(a.source,'Employer posting','quiet'):'';
 return `<small>Interview assessment · ${esc(r.date)}</small>
 <h3>What to lead with</h3><p>${esc(a.case)}</p>
 <h3>What they may question</h3><p>${esc(a.objection)}</p>
 <div class="info-box"><b>Rehearse this</b><p>${esc(a.practice)}</p><b>Ask the team</b><p>${esc(a.ask)}</p></div>
 <h3>Requirements and evidence</h3>${r.needs.map(n=>`<details class="proof-row"><summary>${esc(n.need)}<br><small>${esc([n.priority,n.support,n.key].filter(Boolean).join(' · '))}</small></summary>
 ${renderProof(n.example)}<p>${esc(n.objection)}</p><strong>${esc(n.question)}</strong><p><small>${esc(n.locator)}</small></p></details>`).join('')}
 <p>${esc(a.terms)}</p><p><small>${esc(a.sourceNote)}</small></p>${source}`;
}
async function beginPractice(id,button,debrief=false){
 const job=jobs.find(j=>j.id===id);
 if(preview||!job||job.stage==='Closed'||!window.InterviewCoach)return;
 button.disabled=true;
 try{
  const d=await get('/.netlify/functions/rehearsal?id='+encodeURIComponent(id));
  if(!button.isConnected)return;
  if(!d.available||!window.InterviewCoach.rounds(d.role).length){
   notify('No current interview exercise. Verify the role and profile in Interview prep.');return;
  }
  window.InterviewCoach.launch(job,d.role,debrief);
 }catch{notify('Practice is unavailable. Please refresh the interview assessment.');}
 finally{button.disabled=false;}
}
async function loadRehearsal(id,host){
 if(!host||preview)return;
 const path='/.netlify/functions/rehearsal?id='+encodeURIComponent(id);
 const fallback='<p class="inline-notice">Evidence needs verification. Use the current profile before relying on older notes.</p>';
 try{
  const d=await get(path);
  if(!host.isConnected)return;
  if(!d.available){host.innerHTML=fallback;return;}
  const rounds=window.InterviewCoach?.rounds(d.role)||[];
  const controls=rounds.length?`<section class="practice-entry"><b>Interview coaching</b>
  <p>${rounds.length} topics · One question at a time. Practice aloud or type for feedback.</p>
  <button type="button" class="primary-btn" data-practice="${esc(id)}">Start mock interview</button>
  <button type="button" class="quiet" data-debrief="${esc(id)}">Interview debrief</button></section>`:'';
  host.innerHTML=controls+renderReview(d.role)+`<h3>Evidence bank</h3>
  <label>Choose an example<select aria-label="Evidence bank"><option value="">Browse verified examples</option>
  ${(d.bank||[]).map(x=>`<option value="${esc(x.key)}">${esc(x.key)} · ${esc(x.skill)}</option>`).join('')}</select></label>
  <div class="chosen-proof" aria-live="polite"></div>
  <p class="inline-notice">Private practice only · Profile ${esc(d.profile)} checked ${esc(d.verified)}. Confirm the current source before drafting.</p>`;
  const select=host.querySelector('select'),box=host.querySelector('.chosen-proof');
  select.onchange=async()=>{
   const k=select.value;
   box.textContent=k?'Loading example…':'';
   if(!k)return;
   try{
    const x=(await get(path+'&pick='+encodeURIComponent(k))).example;
    if(k===select.value)box.innerHTML=x?renderProof(x)+'<p>'+esc(x.transfer)+'</p><strong>'+esc(x.question)+'</strong>':fallback;
   }catch{if(k===select.value)box.innerHTML=fallback;}
  };
 }catch{host.innerHTML=fallback;}
}
function renderDetail(){const j=jobs.find(j=>j.id===selected);
 if(!j || j.stage==='Closed'){
   selected=null;syncDetail();
   $('detail').hidden=true;
   $('detail').innerHTML='';
   document.querySelector('.workspace').classList.add('full-width');
   return;
 }
 const basis=j.fitBasis==='JD'?'Full job description reviewed':j.fitBasis==='Title'?'Provisional title score':'Score basis not recorded';const tabs=['brief','qualifications','employer','contacts','prep','history'];let body='';
 if(detailTab==='brief')body=(j.researchStatus && j.researchStatus!==M.research(j)?'<p class="section-note">'+esc(j.researchStatus)+'</p>':'')+`${move(j).choice?'<div class="move"><b>'+esc(move(j).choice)+'</b> '+esc(move(j).detail||'')+'</div>':''}<h3>Decision brief</h3>${j.decisionBrief?prose(j.decisionBrief):'<div class="info-box">No new decision brief yet. Existing research below may have unresolved source or date checks.</div>'}${!j.decisionBrief&&j.fitRead?'<h3>Existing fit read</h3>'+prose(j.fitRead):''}${j.prep?.edge?'<h3>Role &amp; watch-outs</h3>'+prose(j.prep.edge):''}${j.prep?.background?'<details><summary>Company background</summary>'+prose(j.prep.background)+'</details>':''}<h3>Verification</h3><div class="info-box">${esc(basis)}<br>${j.lastVerifiedAt?'Employer content read: '+esc(j.lastVerifiedAt):'Employer content read: not recorded'}<br>${j.employerPostedAt?'Employer publication date: '+esc(j.employerPostedAt):'Employer publication date: unknown'}${j.closeDate?'<br>Application deadline: '+esc(j.closeDate):''}</div>${j.nextAction?'<h3>Next action</h3>'+prose(j.nextAction):''}${j.suggestedUpdate?'<h3>Employer reply · proposed update</h3>'+prose(j.suggestedUpdate):''}<div class="detail-links">${link(j.applyLink,'Open employer application','primary-btn')}${link(j.link,'Discovery source','quiet')}</div><p class="inline-notice">Opening the employer link does not submit an application.</p>`;
 if(detailTab==='qualifications')body=`<h3>Fit and requirements</h3><p>${esc(basis)}</p>${j.fitRead?prose(j.fitRead):'<p>Qualification evidence has not been recorded yet.</p>'}${j.prep?.edge?'<h3>Strengths and open questions</h3>'+prose(j.prep.edge):''}<h3>Research</h3><p>${esc(M.research(j))} · ${esc(j.lastVerifiedAt||'Verification date unavailable')}</p>${link(j.applyLink,'Check the employer posting','quiet')}`;
 if(detailTab==='employer')body=employerBody(employerCheck(j));
 if(detailTab==='prep')body=`<section id="rehearsal" aria-label="Career evidence">${preview?'':'Loading interview evidence…'}</section>${j.prep?.likely?'<h3>Earlier preparation</h3>'+prose(j.prep.likely):''}${j.prep?.questions?'<h3>Earlier questions</h3>'+prose(j.prep.questions):''}`;
 if(detailTab==='contacts')body=`<h3>${esc(contactPath(j).choice)}</h3><p class="inline-notice">Check prior replies and referrals before writing. Confirm the recipient and professional address separately.</p>${prose(j.contactResearch||j.contactReferral||'Contact research is queued. We will look for a named recruiter, a source-backed likely manager, and a genuine referral path. An executive title alone does not establish hiring responsibility.')}<div class="detail-links">${link('https://hunter.io/email-finder','Find a work email in Hunter','quiet')}</div><p class="inline-notice">Use a verified company domain and a named person. A guessed or accept-all address remains uncertain.</p>${ops?.hunterConfigured?'<form id="hunter-form" class="hunter-form"><label>Company domain<input name="domain" placeholder="company.com" required></label><label>First name<input name="firstName" required></label><label>Last name<input name="lastName" required></label><button class="quiet" type="submit">Look up in Hunter (uses account credits)</button></form><div id="hunter-result"></div>':''}<h3>Outreach package</h3>${j.outreach?prose(j.outreach):'<p class="inline-notice">A short personal note and tailored application materials can be prepared once the role and recipient are verified. Nothing is sent automatically.</p>'}`;
 if(detailTab==='history')body=`<h3>Next action</h3>${prose(j.nextAction||'No next action recorded.')}<h3>Activity &amp; source history</h3>${prose(j.notes||'No activity recorded.')}`;
 $('detail').innerHTML=`<div class="detail-head"><button class="panel-dismiss" aria-label="Close details" data-dismiss-detail>×</button><div class="company">${esc(j.company)}<span class="stage-label">${esc(j.stage)}</span>${fitBadge(j)}</div><h2>${esc(j.role)}</h2><div class="meta"><span>${esc(j.comp||'Compensation needs checking')}</span><span>${esc(j.workMode)}</span></div></div><div class="detail-tabs" role="tablist" aria-label="Opportunity sections">${tabs.map(t=>`<button role="tab" tabindex="${t===detailTab?0:-1}" aria-selected="${t===detailTab}" class="${t===detailTab?'active':''}" data-detail-tab="${t}">${{brief:'Overview',qualifications:'Qualifications',prep:'Interview prep',employer:'Employer',contacts:'Relationships',history:'History'}[t]}</button>`).join('')}</div><div class="detail-body">${connectionNote(j)}${body}</div><div class="detail-controls"><button class="primary-btn" data-pursue="${esc(j.id)}" ${preview?'disabled':''}>${j.pursue?'Pursuing ✓':'Pursue this role'}</button><button class="quiet" data-close="${esc(j.id)}" ${preview?'disabled':''}>Close</button>${link('/classic.html','Full tools','quiet')}</div>`;
 if(detailTab==='prep')loadRehearsal(j.id,$('rehearsal'));
}
const pendingLeads=new Set();
async function saveLeadDecision(id,decision){
 const lead=posts?.find(post=>post.leadRecordId===id);
 if(preview || !lead || pendingLeads.has(id))return;
 pendingLeads.add(id);
 try{
  const response=await fetch('/.netlify/functions/lead-decision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,decision,previous:lead.decision||''})});
  const result=await response.json();
  if(!response.ok || !result.ok)throw new Error(result.error||'Could not save the decision.');
  const current=posts?.find(post=>post.leadRecordId===id);
  if(current)current.decision=result.decision;
  render();
  notify(decision==='Pursue'?'Pursuing. Queued for research.':decision==='Close'?'Closed. Use Inbox → Discovery history to undo.':'Decision cleared.');
 }catch(error){notify(error.message);}finally{pendingLeads.delete(id);}
}
async function update(id,body){if(preview)return;document.body.classList.add('busy');try{const r=await fetch('/.netlify/functions/update-job',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,...body})});const d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'Update failed.');Object.assign(jobs.find(j=>j.id===id),d);render();notify(body.closeReason?'Closed. The record remains in your history.':'Saved to your tracker.');}catch(e){notify(e.message);}finally{document.body.classList.remove('busy');}}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.practice||b.dataset.debrief){beginPractice(b.dataset.practice||b.dataset.debrief,b,!!b.dataset.debrief);return;}if(b.dataset.leadId){saveLeadDecision(b.dataset.leadId,b.dataset.decision);return;}if(b.dataset.view){location.hash=b.dataset.view;return;}if(b.dataset.openOpportunity){location.hash='opportunities';showHashView();review(b.dataset.openOpportunity,b.dataset.section);}if(b.dataset.review)review(b.dataset.review,b.dataset.section);if(b.hasAttribute('data-dismiss-detail'))dismiss();if(b.dataset.detailTab)review(selected,b.dataset.detailTab);if(b.dataset.pursue){const j=jobs.find(j=>j.id===b.dataset.pursue);if(j)update(j.id,{pursue:!j.pursue});}if(b.dataset.close){closing=b.dataset.close;$('close-reason').value='';$('close-dialog').showModal();}});
document.addEventListener('submit',async e=>{if(e.target.id!=='hunter-form')return;e.preventDefault();const form=e.target,values=Object.fromEntries(new FormData(form));form.querySelector('button').disabled=true;try{const r=await fetch('/.netlify/functions/hunter-contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});const d=await r.json();if(!r.ok)throw new Error(d.error);$('hunter-result').innerHTML=prose(d.found?`${d.email}\nVerification: ${d.status}\nProvenance: ${d.provenance}\nChecked: ${d.checkedAt}\n${d.caution}\n${d.sources.map(s=>s.uri).join('\n')}`:'No address found.');}catch(err){$('hunter-result').textContent=err.message;}finally{form.querySelector('button').disabled=false;}});
$('close-form').addEventListener('submit',e=>{e.preventDefault();const reason=$('close-reason').value;if(reason){$('close-dialog').close();update(closing,{closeReason:reason});}});$('cancel-close').addEventListener('click',()=>$('close-dialog').close());$('refresh').addEventListener('click',load);
window.addEventListener('hashchange',showHashView);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)rememberPosition();else if(Date.now()-lastRefresh>300000) load();
});
showHashView();
load();
