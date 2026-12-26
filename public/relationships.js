(function(root,make){
 if(typeof module==='object')module.exports=make();
 else root.Relationships=make();
})(typeof self==='undefined'?this:self,function(){
 const dayMs=86400000;
 const valid=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&
  Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d);
 const add=(d,n)=>new Date(Date.parse(d)+n*dayMs).toISOString().slice(0,10);
 function reviewDay(d){
  const when=add(d,14), dow=new Date(when).getUTCDay();
  return add(when,dow===6?2:dow===0?1:0);
 }
 const kinds=new Set(['confirmed','completed','answered','paused','alternate','planned','sent','bounce','request','blocked','waiting','decision']);
 function assess(j,packet,today,route){
  if(!packet||!valid(today)||!j.id||!['Applied','Interview','Interviewing','Screen','Screening','Saved','Tailoring','Ready to apply','Offer'].includes(j.stage))return null;
  const links=packet.links.filter(x=>x.id===j.id);
  const matches=packet.events.filter(x=>x.id===j.id);
  const event=matches[0];
  function item(group,label,why,date='',section='contacts',src=null){
   const mid=src?.mid;
   return {id:j.id,group,label,why,date,section,day:src?.day||'',checked:src?.checked||'',
    url:/^[a-f0-9]{12,24}$/.test(mid||'')?'https://mail.google.com/mail/u/0/#all/'+mid:''};
  }
  if(links.some(x=>x.state==='blocked')||/\b(do not contact|no solicitation|no direct outreach)\b/i.test(j.nextAction||''))
   return item('hold','Contact restricted','Check the restriction before taking any action.');
  const uncertain=()=>item('hold','Check the record','Conflicting or incomplete evidence. Verify the latest conversation before deciding.','','history');
  if(matches.length>1)return uncertain();
  const proposal=String(j.suggestedUpdate||'').split(/(?=\[\d{4}-\d\d-\d\d)/).pop()||'';
  const type=proposal.match(/TYPE:\s*([a-z-]+)/i)?.[1]?.toLowerCase();
  const pdate=proposal.match(/^\[(\d{4}-\d\d-\d\d)/)?.[1];
  const newer=event&&valid(pdate)&&(pdate>event.checked||
    (pdate===event.checked&&['rejection','needs-action','interview'].includes(type)&&
     !proposal.includes(event.mid||'no-id')&&!['confirmed','answered','completed','blocked','decision','paused'].includes(event.kind)));
  if(newer&&['blocked','decision','bounce','paused','alternate'].includes(event.kind))return uncertain();
  if(newer)return item('review','Newer update','Review the proposed change and sent replies before acting.','','brief');
  if(event){
   const {kind,day,review,checked}=event;
   if(!kinds.has(kind)||!valid(day)||!valid(checked)||day>checked||checked>today||
      (review!=null&&(!valid(review)||review<day)))return uncertain();
   const ref=(group,label,why,date='',section='contacts')=>item(group,label,why,date,section,event);
   if(kind==='blocked'||kind==='decision')return ref('hold','Review before contact','A restriction or decision is recorded. No outreach suggested.','','brief');
   if(kind==='paused')return ref('hold','Hiring paused','Wait for the employer to reopen the role. No routine follow-up.');
   if(kind==='alternate')return ref('hold','Another channel used','Email failed and another route was tried. Check that conversation before reconnecting.');
   if(kind==='bounce')return ref('review','Delivery failed','Do not retry the same address. Review other verified routes first.');
   if(kind==='completed'||kind==='answered')return ref('hold',kind==='completed'?'Step completed':'Already answered','Wait for a new request. Check the history before repeating an earlier step.','','history');
   if(kind==='waiting')return ref('hold','Awaiting an update','Respect the employer’s timeline. Review the thread before deciding.',review||'');
   if(kind==='confirmed'){
    if(!review)return uncertain();
    return review>=today?ref('prep','Interview confirmed','Prepare for the meeting. The confirmation is handled.',review,'prep'):
     ref('hold','Check interview outcome','Confirm what happened before considering a thank-you.','','history');
   }
   if(kind==='request'&&today>add(review||checked,7))return ref('hold','Recheck the request','Review later messages before deciding whether a response is still useful.','','brief');
   if(kind==='request')return ref('request','Review a request','Check the latest message and your sent replies. Confirm what still needs an answer.',review||day,'brief');
   if(!['Applied','Saved','Tailoring','Ready to apply'].includes(j.stage))return uncertain();
   if(kind==='planned'&&!review)return uncertain();
   const when=review||reviewDay(day);
   if(today>add(when,7))return ref('hold','Recheck history','The review date has passed. Verify current status before revisiting this contact.',when);
   return ref(when<=today?'review':'upcoming',kind==='planned'?'Planned check-in':'Review prior outreach',
    kind==='planned'?'Keep your existing reminder. Check for a reply or restriction first.':
    'Check for a reply, delivery issue or change in hiring plans. Follow up only if you have something useful to add.',when);
  }
  if(type==='rejection'||type==='no-response'||/\b(rejected|not selected|not moving forward|position (?:on hold|postponed))\b/i.test(proposal))return item('hold','Review proposed outcome','Review the pending proposal before considering contact.','','brief');
  if(['interview','needs-action'].includes(type)&&valid(pdate)&&pdate<=today&&today<=add(pdate,7)&&
     !/no (reply|response|action)|already (answered|replied)|does not require/i.test(proposal))
   return item('review','Verify a proposed update','Check the thread and sent mail. The proposed change is unconfirmed.',pdate,'brief');
  if(links.length>1)return uncertain();
  const l=links[0];
  if(l&&valid(l.touched)&&l.touched<=today&&today<=add(l.touched,30)){
   if(l.state==='intro')return item('warm','Introduction recorded','Confirm the introduction and check for a prior exchange.',l.touched);
   if(l.state==='conversation'&&valid(l.due)&&l.due>l.touched&&today<=add(l.due,7))
    return item(l.due>today?'upcoming':'review','Existing conversation','Check your last exchange before taking the next step.',l.due);
   if(l.state==='contacted'||l.state==='conversation')return item('hold','Contact already recorded','Review prior correspondence first.',l.touched);
  }
  if(j.stage==='Saved'&&(j.pursue||route?.choice==='Referral')&&route?.named&&valid(route.date)&&route.date<=today&&today<=add(route.date,14)){
   if(route.choice==='Referral')return item('warm','Referral path','Confirm who can introduce you and check for an existing conversation.',route.date);
   if(['Recruiter','Confirmed manager','Posting contact','Likely manager'].includes(route.choice))
    return item('route',route.choice,'A research lead only. Verify the role, connection and contact details before writing.',route.date);
  }
  return null;
 }
 const order=['request','review','warm','upcoming','route','prep','hold'];
 function plan(jobs,packet,today,route){
  if(!Array.isArray(packet?.links)||!Array.isArray(packet?.events))return null;
  const seen=new Set(),out=[];
  for(const j of jobs){
   if(seen.has(j.id))continue;
   seen.add(j.id);
   const row=assess(j,packet,today,route(j));
   if(row)out.push(row);
  }
  return out.sort((a,b)=>order.indexOf(a.group)-order.indexOf(b.group)||a.date.localeCompare(b.date)||Number(b.label==='Planned check-in')-Number(a.label==='Planned check-in')||a.id.localeCompare(b.id));
 }
 return {plan,reviewDay};
});
