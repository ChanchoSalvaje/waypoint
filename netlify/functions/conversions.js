// Aggregate only the fields required to compare dated application cohorts.
// Include closed applications, exclude proposed outcomes and unsubmitted leads.
const {json}=require('./lib/airtable');
const {canonicalStage,opportunityMatches}=require('../../public/waypoint-model');
const buckets=['source','fit','lane','path','family','outreach'];
function summarize(rows, today, period, age=0){
  const begin=period ? new Date(Date.parse(today)-(period-1)*86400000).toISOString().slice(0,10) : '';
  const groups=Object.fromEntries(buckets.map(k=>[k,new Map()]));
  const total={applications:0,screenOrFurther:0,interviews:0,offers:0,active:0};
  const cutoff=new Date(Date.parse(today)-21*86400000).toISOString().slice(0,10);
  let undated=0, recent=0, recentActive=0, outreachKnown=0;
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
    if(date>cutoff){recent++;recentActive+=+open;if(age===21)continue;}
    if(r.Outreach && r.Outreach!=='Unverified')outreachKnown++;
    const offer=stage==='Offer'||reached==='Offer';
    const interview=offer||stage==='Interviewing'||reached==='Interviewing';
    const screen=interview||stage==='Screening'||reached==='Screening';
    const values={source:r.Source,fit:r['Fit Score']?'Fit '+r['Fit Score']:null,lane:r.Lane,path:r['Entry Path'],family:r.Family,outreach:r.Outreach||'Unverified'};
    const add=b=>{b.applications++;b.screenOrFurther+=+screen;b.interviews+=+interview;b.offers+=+offer;b.active+=+open;};
    add(total);
    for(const name of buckets){
      const key=String(values[name]||'').trim()||'Unrecorded', map=groups[name];
      if(!map.has(key))map.set(key,{key,applications:0,screenOrFurther:0,interviews:0,offers:0,active:0});
      add(map.get(key));
    }
  }
  return {today,begin,undated,age,cutoff,recent,recentActive,outreachKnown,total,groups:Object.fromEntries(buckets.map(k=>[k,[...groups[k].values()].sort((a,b)=>b.applications-a.applications)]))};
}
exports.summarize=summarize;
exports.handler=async(event={})=>{
  if(event.httpMethod!=='GET')return json(405,{error:'Read only'});
  const period=Number(event.queryStringParameters?.days??0);
  const age=Number(event.queryStringParameters?.age??0);
  if(![0,30,90].includes(period)||![0,21].includes(age))return json(400,{error:'Invalid period'});
  if(!require('./lib/supabase-store').enabled())return json(503,{error:'Reporting is unavailable.'});
  try{
    // A private, read-only projection keeps narrative text and identifiers out of this report.
    const {url,key}=require('./lib/supabase-store').config();
    const response=await fetch(url+'/rest/v1/rpc/waypoint_conversion_rows',{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
      body:'{}',redirect:'error',signal:AbortSignal.timeout(15000)
    });
    if(!response.ok)throw Error('No data');
    const data=await response.json();
    if(!Array.isArray(data)||data.some(row=>!row||!Object.hasOwn(row,'Outreach')||!Object.hasOwn(row,'Date Applied')))throw Error('Incomplete report');
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Phoenix'}).format(new Date());
    return json(200,summarize(data,today,period,age));
  }catch{return json(503,{error:'Unable to verify application history. Please refresh.'});}
};
