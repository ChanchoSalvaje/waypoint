// Aggregate only the fields required to compare dated application cohorts.
// Include closed applications, exclude proposed outcomes and unsubmitted leads.
const {schema,list,json}=require('./lib/airtable');
const {canonicalStage,opportunityMatches}=require('../../public/waypoint-model');
const F=['Date Applied','Stage','Source','Furthest Reached','Fit Score','Lane','Entry Path'];
const buckets=['source','fit','lane','path'];
function summarize(rows, today, period){
  const begin=period ? new Date(Date.parse(today)-(period-1)*86400000).toISOString().slice(0,10) : '';
  const groups=Object.fromEntries(buckets.map(k=>[k,new Map()]));
  const total={applications:0,screenOrFurther:0,interviews:0,offers:0,active:0};
  let undated=0;
  for(const r of rows){
    const date=String(r['Date Applied']||'').slice(0,10);
    const stage=canonicalStage(r.Stage);
    const open=opportunityMatches({stage},'applied');
    const reached=canonicalStage(r['Furthest Reached']);
    const valid=/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().startsWith(date);
    if(!valid||date>today){
      if(open||date||opportunityMatches({stage:reached},'applied'))undated++;
      continue;
    }
    if(date<begin)continue;
    const offer=stage==='Offer'||reached==='Offer';
    const interview=offer||stage==='Interviewing'||reached==='Interviewing';
    const screen=interview||stage==='Screening'||reached==='Screening';
    const values={source:r.Source,fit:r['Fit Score']?'Fit '+r['Fit Score']:null,lane:r.Lane,path:r['Entry Path']};
    const add=b=>{b.applications++;b.screenOrFurther+=+screen;b.interviews+=+interview;b.offers+=+offer;b.active+=+open;};
    add(total);
    for(const name of buckets){
      const key=String(values[name]||'').trim()||'Unrecorded', map=groups[name];
      if(!map.has(key))map.set(key,{key,applications:0,screenOrFurther:0,interviews:0,offers:0,active:0});
      add(map.get(key));
    }
  }
  return {today,begin,undated,total,groups:Object.fromEntries(buckets.map(k=>[k,[...groups[k].values()].sort((a,b)=>b.applications-a.applications)]))};
}
exports.summarize=summarize;
exports.handler=async(event={})=>{
  if(event.httpMethod!=='GET')return json(405,{error:'Read only'});
  const period=Number(event.queryStringParameters?.days??0);
  if(![0,30,90].includes(period))return json(400,{error:'Invalid period'});
  if(!require('./lib/supabase-store').enabled())return json(503,{error:'Reporting is unavailable.'});
  try{
    const rows=await list(schema.opportunities,{'fields[]':F});
    const keys=['fldS5AA2CeMvau7fR','fldE1YGHZdjiPIkiR','fldVtN8Rdj3b1yDML','fldDRNnFiitwkrhGw','fldybh7PiN0armOSP','fldJ3EenjUf7rN34u','fldSl7CkpG2vfTGcx'];
    const data=rows.map(r=>Object.fromEntries(F.map((name,i)=>[name,r.fields[keys[i]]??r.fields[name]])));
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Phoenix'}).format(new Date());
    return json(200,summarize(data,today,period));
  }catch{return json(503,{error:'Unable to verify application history. Please refresh.'});}
};
