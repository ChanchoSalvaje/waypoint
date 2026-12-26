(function(root,build){
 if(typeof module==='object'&&module.exports)module.exports=build(require('./waypoint-model'),require('./search-support'));
 else root.WaypointQueue=build(root.Waypoint,root.SearchSupport);
})(globalThis,function(M,S){
 const stages={active:'All active',inbox:'Inbox',decide:'To decide',preparing:'Preparing',applied:'Applications',interviews:'Interviews'};
 function inbox(posts,jobs,period=0,history=false,now=new Date()){
   const items=M.postRows(posts,period,history,now);
   if(history)return items;
   const tracked=new Set(jobs.flatMap(j=>M.sourceKeys(j.jobKey)));
   return items.filter(p=>p.kind==='lead'&&p.state==='New'&&p.decision!=='Close'&&
     !M.sourceKeys(p.sourceKey).some(key=>tracked.has(key)));
 }
 const inStage=(j,k)=>k==='interviews'?M.isInterviewStage(j.stage):M.opportunityMatches(j,k);
 function context(job,link,today,now){
   const action=S.priority(job,today),applied=M.opportunityMatches(job,'applied');
   const waiting=link?.group==='hold'&&['Awaiting an update','Already answered','Step completed','Hiring paused'].includes(link.label);
   const needs=['request','review','warm'].includes(link?.group);
   const closing=String(job.closeDate||'').slice(0,10);
   const left=/^\d{4}-\d\d-\d\d$/.test(closing)?(Date.parse(closing)-Date.parse(today))/86400000:NaN;
   const deadline=!applied&&left>=0&&left<=7;
   const interview=M.isInterviewStage(job.stage),confirmed=link?.group==='prep';
   const urgent=!link&&M.urgent(job,now);
   const request=link?.group==='request'||(urgent&&M.urgent({...job,nextActionDate:null},now));
   const mine=needs||confirmed||urgent||deadline||(!applied&&!link&&job.stage!=='Saved');
   const label=link?.label || (urgent?'Review next step':interview?'Review interview':job.stage==='Offer'?'Review offer':
     job.stage==='Ready to apply'?'Review application':action.choice|| (applied?'Review status':'Prepare application'));
   const tier=request?9:confirmed?8:job.stage==='Offer'?7:deadline?6:needs||urgent?5:
     interview&&!link?4:mine?3:!applied&&!link?S.order(job,today):0;
   return {job,action,link,urgent,waiting,mine,interview,deadline,closing,label,tier,section:link?.section||(interview?'prep':'brief')};
 }
 function build(jobs,links,now=new Date()){
   const today=M.localDate(now),byId=new Map((links||[]).map(r=>[r.id,r]));
   return jobs.filter(j=>!['Closed','Rejected','Withdrawn'].includes(j.stage)).map(j=>context(j,byId.get(j.id),today,now))
    .filter(r=>r.action.choice!=='Pass'||r.job.pursue||r.job.suggestedUpdate);
 }
 function list(items,{stage='active',lens='',query='',action='',route='',since=0,sort='priority',period=0,reviewed=new Set()}={},now=new Date()){
   const test=r=>{
     const j=r.job;
     if(!inStage(j,stage)||action&&r.action.choice!==action)return false;
     if(route&&S.contact(j,M.localDate(now)).named!==(route==='named'))return false;
     switch(lens){
       case 'fit':return j.fit>=4;
       case 'new':return since>0&&Date.parse(j.firstSeenAt)>since&&Date.parse(j.firstSeenAt)<=now.getTime();
       case 'them':return r.waiting;
       case 'me':return r.mine;
       case 'events':return r.interview||r.deadline||r.link?.group==='prep';
       case 'stability':return reviewed.has(j.id)||j.stability==='Strong';
       case 'ready':case 'research':case 'replies':return M.opportunityMatches(j,lens);
       default:return true;
     }
   };
   const map=new Map(items.filter(test).map(r=>[r.job,r]));
   let jobs=M.opportunityRows([...map.keys()],{view:'active',query,sort},now);
   if(period)jobs=M.recentPosts(jobs,period,now);
   if(sort==='priority'||lens==='hour')jobs.sort((a,b)=>map.get(b).tier-map.get(a).tier);
   return (lens==='hour'?jobs.slice(0,3):jobs).map(j=>map.get(j));
 }
 return {stages,inbox,inStage,build,list};
});
