(function(root){
 'use strict';
 const fields=['id','job','company','role','checked','headline','business','change','people','team','ask'];
 const clean=(v,max)=>typeof v==='string' && v.trim() && v.length<=max;
 function project(row){
   if(!fields.every(k=>clean(row?.[k],k==='job'?1024:550)))return null;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(row.checked))return null;
   const d=Date.parse(row.checked);
   if(!Number.isFinite(d)||new Date(d).toISOString().slice(0,10)!==row.checked)return null;
   if(!Array.isArray(row.sources)||!row.sources.length||row.sources.length>6)return null;
   const sources=[];
   for(const s of row.sources){
     if(!clean(s?.label,120)||!clean(s.url,1500))return null;
     try{
       const u=new URL(s.url);
       if(u.protocol!=='https:'||u.username||u.password)return null;
       sources.push({label:s.label,url:u.href});
     }catch{return null;}
   }
   return {...Object.fromEntries(fields.map(k=>[k,row[k]])),sources,recheck:row.recheck===true};
 }
 function assess(j,data,now=new Date()){
   if(!Array.isArray(data))return {state:'unavailable'};
   const rows=data.filter(v=>v?.id===j.id&&v.job===j.jobKey&&v.company===j.company&&v.role===j.role);
   if(!rows.length)return {state:'missing'};
   const row=rows.length===1&&project(rows[0]);
   const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Phoenix'}).format(now);
   if(!row||row.checked>today)return {state:'invalid'};
   const due=new Date(Date.parse(row.checked)+30*86400000).toISOString().slice(0,10);
   return {row,due,state:row.recheck||today>=due?'due':'current'};
 }
 const api={project,assess};
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.EmployerReview=api;
})(globalThis);
