// Health reporting is separate from recovery storage. Never send the dispatch
// ticket, archive, object key, credentials, exception text or application data.
const {config}=require('./supabase-store');
const allowed=new Set(['ledger','inventory','prior','export','seal','limits','upload','readback','receipt','retention']);
function event(run,outcome,phase,proof){
 const row={run_id:run.id,started_at:run.start,outcome,phase};
 if(outcome==='verified'){
  if(proof?.verified!==true||!Number.isSafeInteger(proof.bytes)||proof.bytes<37||
     !Number.isFinite(Date.parse(proof.capturedAt)))throw Error('Missing verification evidence.');
  row.captured_at=proof.capturedAt;
  row.archive_bytes=proof.bytes;
  row.transfer_bytes=proof.transferBytes;
  if(proof.evidenceTables===7)row.evidence_tables=7;
  row.remaining_bytes=proof.remainingTransferBytes;
 }
 return row;
}
async function report(run,outcome,phase,proof,deps={}){
 try{
  const row=event(run,outcome,phase,proof);
  const {url,key}=(deps.config||config)();
  const response=await (deps.fetch||fetch)(url+'/rest/v1/waypoint_backup_events',{
   method:'POST',signal:AbortSignal.timeout(4500),redirect:'error',
   headers:{apikey:key,'Content-Type':'application/json',Prefer:'return=representation'},
   body:JSON.stringify(row)
  });
  if(!response.ok)throw Error();
  const rows=await response.json(),saved=rows?.[0];
  if(rows?.length!==1||saved.run_id!==run.id||saved.outcome!==outcome||saved.phase!==phase||
     Date.parse(saved.started_at)!==Date.parse(run.start)||
     (outcome==='verified'&&(saved.archive_bytes!==row.archive_bytes||(row.evidence_tables===7&&saved.evidence_tables!==7)||
      Date.parse(saved.captured_at)!==Date.parse(row.captured_at))))throw Error();
  return true;
 }catch{
  // The independent check also alarms on a missing or unfinished receipt.
  console.error('Backup health receipt unavailable.');
  return false;
 }
}
async function observe(run,copy,publish=report){
 let result;
 try{result=await copy();}
 catch(error){
  await publish(run,'failed',allowed.has(error?.phase)?error.phase:'worker');
  throw error;
 }
 if(result?.verified===true)await publish(run,'verified','complete',result);
 else await publish(run,result?.skipped?'skipped':'failed','worker');
 return result;
}
module.exports={event,report,observe};
