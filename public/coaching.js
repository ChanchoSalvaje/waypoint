// Device-only practice. Store an optional coaching category, never the answer.
(function(root,build){
 if(typeof module==='object')module.exports=build();
 else root.InterviewCoach=build();
})(globalThis,function(){
 const cues={
  decision:['Lead with a decision',/\b(i would|i'd|i recommend|i decided|i chose|i wouldn.?t|yes|no|hold off|pause|limit|expand only|only expand|start small)\b/i],
  risk:['Name a concrete risk',/\b(errors?|miss(?:ed|es)?|risk|mistakes?|incomplete|mandatory|required|exposure|unsafe|exception[s]?|failure|incorrect|gaps?|defects?)\b/i],
  measure:['Describe the comparison',/\b(compare|baseline|sample|minutes?|rate|volume|rework|corrections?|measure|accuracy|before|handling time|cycle time|end.to.end|track)\b/i],
  owner:['Name the decision owner',/\b(owner|lead|sponsor|manager|director|sign.off|approv\w*|accountable|authority)\b/i],
  stop:['Define a stopping point',/\b(stop|pause|halt|suspend|reverse|roll back|rollback|shut down|withdraw)\b/i],
  own:['Explain your contribution',/\bi (?:personally |also )?(?:led|built|decided|designed|owned|proposed|made|asked|chose|defined|found|worked|helped|recommended|ran|raised|identified|escalated|created|wrote|managed|delayed|held|tested|coordinated)\b/i],
  credit:['Credit partners accurately',/\b(developers?|engineers?|engineering|development team|technical team)\b/i],
  review:['Explain the human review',/\b(approv\w*|correct\w*|revis\w*|edit\w*|check\w*|review\w*|sign.off)\b/i],
  estimate:['Distinguish estimates from results',/\b(estimated?|reported|self.reported|approximate|roughly|about)\b/i],
  alternative:['Consider a simpler option',/\b(rules?|search|reporting|query|simpler|existing tool|manual|filter|dashboard)\b/i],
  data:['Name the data requirements',/\b(data|source|permission|access|consent|privacy|sensitive|authori[sz]\w*)\b/i],
  pilot:['Explain the pilot',/\b(pilot\w*|trial|test\w*|small group|dry run)\b/i],
  result:['Close with the result',/\b(result\w*|outcome|launched|released|went live|delivered|met|reduced|improved|avoided|increased|saved|learned|on time|slack)\b/i],
  handoff:['Define the handoff',/\b(escalat\w*|procedures?|training|support|handoff|documentation|playbook|runbook|readiness)\b/i],
  boundary:['Be clear about your limits',/\b(would|wouldn't|did not|didn't|outside|specialist|defer|consult\w*|partner\w*|responsible for)\b/i],
  why:['Say what motivates you',/\b(enjoy|interested|appeal\w*|motivated|drawn|love|care about|energ\w*|excite\w*)\b/i],
  team:['Connect to the team',/\b(analysts?|operations|front.line|process owner|business partner\w*|users?|staff)\b/i],
  example:['Ground it in an example',/\b(example|when|at my|project|one time|recently|in my|we had|my team|i led|i built)\b/i]
 };
 const storageKey='waypoint.practice.focus.v1';
 const known=k=>typeof k==='string'&&Object.hasOwn(cues,k);
 function focus(storage,key){
  if(key===null)storage.removeItem(storageKey);
  else if(known(key))storage.setItem(storageKey,key);
  const value=storage.getItem(storageKey);
  return known(value)?value:'';
 }
 function rounds(role){
  if(!role?.review||!Array.isArray(role.needs))return [];
  const valid=list=>Array.isArray(list)&&list.length>0&&list.every(a=>Array.isArray(a)&&known(a[0])&&typeof a[1]==='string');
  const custom=role.coaching?.filter?.(r=>r&&typeof r.q==='string'&&r.q&&typeof r.follow==='string'&&r.follow&&
    valid(r.checks)&&valid(r.probe)&&(!r.key||role.needs.some(n=>n.key===r.key&&n.example)));
  if(custom?.length)return custom;
  return role.needs.filter(n=>n.example&&n.question&&n.key).slice(0,6).map(n=>({
   title:n.need,key:n.key,q:n.question,follow:'What changed because of your decision, and how did you know?',
   checks:[['example','Choose a specific situation involving this requirement.'],['own','Name your own decision and distinguish your work from the team’s.'],['result','End with a result you can defend.']],
   probe:[['result','Use a verified outcome or name what remains unknown.'],['measure','Explain how the outcome was checked and who reported it.']]
  }));
 }
 function assess(text,checks){
  const s=text.trim().replace(/[’‘]/g,"'"),words=s?s.split(/\s+/).length:0;
  const hits=checks.map(([k])=>known(k)&&cues[k][1].test(k==='decision'?s.split(/[.!?]/)[0]:s));
  const warning=checks.some(([k])=>k==='credit'||k==='estimate')&&
   /\bi (?:personally )?(built|created|developed|coded) (?:the |an? |our )?(?:\w+ ){0,2}dashboard\b|\b(?:cash savings|audited savings|telemetry proved|guaranteed savings)\b/i.test(s);
  return {words,hits,warning};
 }
 const clock=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
 function launch(job,role,debrief=false){
  const deck=rounds(role);
  if(!deck.length||document.getElementById('practice-dialog'))return;
  const modal=document.createElement('dialog');
  modal.id='practice-dialog'; modal.setAttribute('aria-labelledby','practice-title');
  document.body.append(modal);
  let index=0,probe=false,interval,start=0,seconds=0,previous=null,score=[],preference='',attempt=1;
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
  const button=(text,fn,main=false)=>{const b=el('button',text,main?'primary-btn':'quiet');b.type='button';b.onclick=fn;return b;};
  const stop=()=>{if(start)seconds=Math.floor((performance.now()-start)/1000);start=0;clearInterval(interval);};
  const actions=(...items)=>{const bar=el('div',null,'practice-actions');bar.append(...items);modal.append(bar);};
  const current=()=>deck[index], checks=()=>probe?current().probe:current().checks;
  function reset(title){
   stop();modal.replaceChildren();modal.scrollTop=0;
   const h=el('header'),heading=el('h2',title);heading.id='practice-title';heading.tabIndex=-1;
   h.append(el('span',job.company+' · '+job.role),button('End practice',()=>modal.close()));
   modal.append(h,heading);if(modal.open)heading.focus();
  }
  function loadFocus(){try{preference=focus(window.localStorage);}catch{preference='';}}
  function pick(i){index=i;probe=false;previous=null;attempt=1;score=[];ask();}
  function ask(){
   reset(probe?'Follow-up':'Question '+(index+1)+' of '+deck.length);
   seconds=0;
   const target=probe?45:90;
   const label=el('label','Practice topic'),select=el('select');
   select.setAttribute('aria-label','Practice topic');
   deck.forEach((r,i)=>select.add(new Option(r.title,String(i))));
   select.value=String(index);
   select.onchange=()=>pick(Number(select.value));
   label.append(select);modal.append(label);
   if(preference)modal.append(el('p','Your focus · '+cues[preference][0],'practice-hint'));
   modal.append(el('p',probe?current().follow:current().q,'practice-question'));
   const area=el('textarea'),count=el('small','0 words'),time=el('strong','0:00'),line=el('div',null,'practice-clock');
   area.setAttribute('aria-label','Your practice answer');area.autocomplete='off';area.spellcheck=false;
   area.placeholder='Type your answer, or practice aloud and leave this blank.';area.rows=5;area.maxLength=5000;
   const startButton=button('Start timer',()=>{
    start=performance.now();startButton.disabled=true;
    interval=setInterval(()=>{seconds=Math.floor((performance.now()-start)/1000);time.textContent=clock(seconds);time.classList.toggle('long',seconds>target);},250);
   });
   const finish=button('Self-check spoken answer',()=>{
    stop();const result=assess(area.value,checks());
    review(result,area.value.trim());
   },true);
   area.oninput=()=>{const n=assess(area.value,checks()).words;count.textContent=n+' words';finish.textContent=n?'Review my answer':'Self-check spoken answer';select.disabled=!!n;};
   line.append(startButton,time,el('small','Aim for '+target+' seconds'),count);
   modal.append(line,area,el('p','No audio recording. Answers stay on this page and clear on the next attempt or exit. Omit confidential details.','practice-fine'));
   actions(finish,button('Interview debrief',()=>{if(!area.value.trim()||window.confirm('Discard this answer and open your debrief?'))reflect();}));
  }
  function review(result,answer){
   reset('Review your answer');
   const r=current(),e=role.needs.find(n=>n.key&&n.key===r.key)?.example;
   const typed=result.words>0,target=probe?45:90;
   const stats=['Attempt '+attempt,typed?result.words+' words':'Spoken practice',seconds?clock(seconds):'Untimed'];
   if(previous)stats.push('Previous · '+previous);
   modal.append(el('p',stats.join('   ·   '),'practice-fine'));
   modal.append(el('strong',probe?r.follow:r.q));
   if(typed){
    const replay=el('details');replay.append(el('summary','Review your wording'),el('p',answer,'practice-replay'));modal.append(replay);
   }
   if(result.warning)modal.append(el('p','Check the claim against the evidence below. Give the builders credit and distinguish reported time from verified financial results.','practice-warning'));
   if(seconds>target||result.words>target*2.6)modal.append(el('p','Try a tighter version. Start with the decision, keep one example and cut background before cutting the result.','practice-hint'));
   modal.append(el('p',typed?'Language cues preselect possible matches. Uncheck anything you did not explain clearly.':'Check only what a listener could have heard in your answer.','practice-fine'));
   const items=checks(),card=el('div',null,'practice-checks'),advice=el('p',null,'practice-hint');
   advice.setAttribute('aria-live','polite');score=result.hits.slice();
   const update=()=>{
    const gap=score.indexOf(false);
    advice.textContent=gap<0?'Every point is checked. Try the follow-up without your notes.':'Try this next · '+items[gap][1];
    if(gap<0&&probe)advice.textContent='Every point is checked. Try a fresh topic or repeat this in fewer words.';
   };
   items.forEach(([k,tip],i)=>{
    const label=el('label'),box=el('input');box.type='checkbox';box.checked=score[i];
    box.onchange=()=>{score[i]=box.checked;update();};
    const text=el('span',cues[k][0]);text.append(el('small',tip));label.append(box,text);card.append(label);
   });
   update();modal.append(card,advice);
   if(e){
    const detail=el('details');detail.append(el('summary','Check the example · '+e.skill),el('p',e.contribution),
     el('p',[e.outcome,e.basis].filter(Boolean).join(' ')),el('small','Profile '+e.source));
    modal.append(el('p',e.boundary,'practice-fine'),detail);
   }else{
    const need=role.needs.find(n=>!n.key&&n.support==='undocumented');
    if(need&&items.some(([k])=>k==='boundary'))modal.append(el('p','Check before claiming · '+need.objection,'practice-warning'));
   }
   const retry=button('Try again',()=>{
    previous=score.filter(Boolean).length+'/'+score.length+' checked'+(seconds?' in '+clock(seconds):'');attempt++;ask();
   });
   const progress=button(!probe?'Ask the follow-up':index+1<deck.length?'Next question':'Finish round',()=>{
    if(!probe){probe=true;previous=null;attempt=1;score=[];ask();}
    else if(index+1<deck.length)pick(index+1);else reflect();
   },true);
   actions(progress,retry,button('Interview debrief',reflect));
  }
  function reflect(){
   reset('Interview debrief');
   modal.append(el('p','Think of the moment the interviewer asked you to go deeper. What would you change in your next answer?','practice-question'));
   const label=el('label','Focus for next time'),select=el('select');
   select.setAttribute('aria-label','Focus for next time');
   select.add(new Option('Choose a skill',''));
   for(const [key,[name]] of Object.entries(cues))select.add(new Option(name,key));
   const gap=checks()[score.indexOf(false)]?.[0];
   select.value=gap||preference;label.append(select);
   const note=el('p','Only the selected skill can be saved in this browser. It carries into other roles on this device. No interview details, employer or answers are saved.','practice-fine');
   const status=el('p',null,'practice-hint');status.setAttribute('role','status');
   const save=button('Remember focus',()=>change(select.value),true);
   const remove=button('Forget focus',()=>change(null));
   const practice=button('Practice this skill',()=>{preference=select.value;pick(match());});
   const match=()=>deck.findIndex(r=>[...r.checks,...r.probe].some(([k])=>k===select.value));
   function sync(){
    save.disabled=!select.value;practice.disabled=match()<0;remove.disabled=!preference;
    const i=match();
    status.textContent=i>=0?'Try the '+deck[i].title+' question.':'Choose one focus to carry forward.';
    if(select.value&&i<0)status.textContent='Keep this as a reminder during your next rehearsal.';
   }
   function change(v){
    try{preference=focus(window.localStorage,v);sync();status.textContent=v?'Focus saved on this device.':'Saved focus cleared.';}
    catch{status.textContent='Device storage unavailable. You can still practice here.';}
   }
   select.onchange=sync;sync();modal.append(label,note,status);actions(save,practice,remove,button('Back to practice',()=>pick(index)));
  }
  modal.addEventListener('close',()=>{stop();modal.replaceChildren();modal.remove();},{once:true});
  loadFocus();if(debrief)reflect();else ask();modal.showModal();modal.querySelector('h2').focus();
 }
 return {rounds,assess,focus,launch,clock};
});
