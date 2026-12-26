const {sealPaged,unsealPaged,hash}=require('../../../scripts/backup/archive.cjs');
const policy=require('../../../config/backup-policy.json');
const {randomUUID}=require('node:crypto');
function health(latest,lastAttempt,now=Date.now()){
 const age=latest?.verified===true ? now-Date.parse(latest.capturedAt) : NaN;
 return {state:!Number.isFinite(age)||age<0||age>policy.staleAfterHours*3600000?'stale':lastAttempt?.state==='failed'?'warning':'healthy',
  lastVerifiedAt:latest?.verified===true?latest.capturedAt:null,lastAttemptAt:lastAttempt?.startedAt||null,
  lastAttemptState:lastAttempt?.state||null,phase:lastAttempt?.phase||null,
  format:latest?.format||(latest?.verified?'WPBK0001':null),
  transferBytes:lastAttempt?.transferBytes??null,remainingTransferBytes:lastAttempt?.remainingTransferBytes??null,
  bytes:latest?.bytes||null,verifiedRows:latest?.verifiedRows||null,staleAfterHours:policy.staleAfterHours};
}
async function listed(store,prefix){
 const rows=[];for await(const page of store.list({prefix,paginate:true})){rows.push(...page.blobs);if(rows.length>1000)throw Error('Backup inventory exceeds its operating cap.');}return rows;
}
async function run({store,readSnapshot,key,spendBlock,now=()=>new Date()}){
 if(spendBlock!=='netlify-auto-recharge-disabled')throw Error('A verified provider spending block is required.');
 if(!/^[a-f0-9]{64}$/.test(key||''))throw Error('A private recovery key is required.');
 const start=now(),day=start.toISOString().slice(0,10),startedAt=start.toISOString();
 const lease=await store.getWithMetadata('lease.json',{type:'json'});
 if(lease?.data?.until>+start)return {skipped:'Another backup is running.'};
 const leaseWrite=await store.setJSON('lease.json',{until:+start+policy.jobTimeoutMinutes*60000},lease?{onlyIfMatch:lease.etag}:{onlyIfNew:true});
 if(!leaseWrite.modified)return {skipped:'Another backup claimed the lease.'};
 let attempt;
 for(let slot=1;slot<=policy.maximumRunsPerDay;slot++){
  const name=`attempts/${day}/${slot}.json`;
  if((await store.setJSON(name,{startedAt,state:'started'},{onlyIfNew:true})).modified){attempt=name;break;}
 }
 if(!attempt){await store.delete('lease.json');return {skipped:'Daily backup attempt limit reached.'};}
 let transferBytes=0,phase='ledger',monthly=0;
 const charge=bytes=>{
  transferBytes+=bytes;
  if(monthly+transferBytes>policy.maximumMonthlyTransferBytes)throw Error('Monthly backup transfer cap reached.');
 };
 try{
  const attempts=await listed(store,'attempts/');
  for(const item of attempts.filter(x=>x.key.startsWith('attempts/'+day.slice(0,7)))){
   const receipt=await store.get(item.key,{type:'json'});
   if(item.key!==attempt)monthly+=receipt?.transferBytes??policy.maximumBackupBytes*3;
  }
  if(monthly>=policy.maximumMonthlyTransferBytes)throw Error('Monthly transfer cap reached.');
  phase='inventory';
  const inventory=await listed(store,'archives/');let managed=0;const prior=[];
  for(const item of inventory){
   const metadata=(await store.getMetadata(item.key))?.metadata;
   if(!Number.isFinite(metadata?.bytes)||metadata.bytes<0)throw Error('Backup storage measurement is unavailable.');
   managed+=metadata.bytes;const receipt=await store.get(item.key.replace('archives/','receipts/'),{type:'json'});
   if(receipt?.verified===true)prior.push({...receipt,key:item.key});
  }
  phase='prior';
  prior.sort((a,b)=>Date.parse(b.capturedAt)-Date.parse(a.capturedAt));
  let previous;
  if(prior[0]?.paged===true){
   const source=prior[0];
   charge(source.bytes);
   const bytes=await store.get(source.key,{type:'arrayBuffer'});
   if(!bytes||bytes.byteLength!==source.bytes||hash(Buffer.from(bytes))!==source.sha256)
    throw Error('Previous archive verification failed.');
   previous=(await unsealPaged(bytes,key)).snapshot;
  }
  phase='export';
  const before=transferBytes;
  let snapshot=await readSnapshot({previous,charge});
  previous=undefined;
  if(transferBytes===before)charge(Buffer.byteLength(JSON.stringify(snapshot)));
  phase='seal';
  const {archive,manifest,sha256}=await sealPaged(snapshot,key);
  const paged=!!snapshot.pages;
  snapshot=undefined;
  phase='limits';
  if(monthly+transferBytes+archive.length*2>policy.maximumMonthlyTransferBytes)throw Error('Monthly backup transfer cap reached.');
  if(+now()-start>policy.jobTimeoutMinutes*60000-30000)throw Error('Backup preparation exceeded its runtime cap.');
  if(managed+archive.length>policy.maximumManagedStorageBytes||archive.length*policy.minimumRetainedCopies>policy.maximumManagedStorageBytes)throw Error('Backup storage cap reached.');
  const id=start.toISOString().replaceAll(':','-')+'-'+randomUUID()+'.wpbk',object='archives/'+id;
  phase='upload';
  const uploaded=await store.set(object,archive,{onlyIfNew:true,metadata:{bytes:archive.length,sha256,capturedAt:manifest.capturedAt}});
  if(!uploaded.modified)throw Error('Backup destination conflict.');transferBytes+=archive.length;
  phase='readback';
  const readback=await store.get(object,{type:'arrayBuffer'});transferBytes+=archive.length;
  if(!readback||hash(Buffer.from(readback))!==sha256)throw Error('Uploaded archive checksum mismatch.');
  const restored=await unsealPaged(readback,key);
  phase='receipt';
  const verifiedRows=Object.fromEntries(Object.entries(restored.manifest.checksums).map(([table,v])=>[table,v.rows]));
  const receipt={verified:true,format:archive.subarray(0,8).toString(),paged,verifiedRows,capturedAt:restored.manifest.capturedAt,bytes:archive.length,sha256};
  if(!(await store.setJSON('receipts/'+id,receipt,{onlyIfNew:true})).modified)throw Error('Receipt conflict.');
  await store.setJSON('latest.json',receipt);
  phase='retention';
  // A new verified, uploaded, decrypted copy exists before any old copy is pruned.
  const all=[...prior,{...receipt,key:object}].sort((a,b)=>Date.parse(b.capturedAt)-Date.parse(a.capturedAt));
  for(const old of all.slice(policy.maximumRetainedCopies)){
   await store.delete(old.key);await store.delete(old.key.replace('archives/','receipts/'));
  }
  for(const item of attempts)if(item.key.slice(9,19)<new Date(+start-32*86400000).toISOString().slice(0,10))await store.delete(item.key);
  const completed={startedAt,state:'success',transferBytes,remainingTransferBytes:policy.maximumMonthlyTransferBytes-monthly-transferBytes,bytes:archive.length,verifiedAt:now().toISOString()};
  await store.setJSON(attempt,completed);await store.setJSON('last-attempt.json',completed);
  await store.delete('lease.json');return {verified:true,bytes:archive.length,capturedAt:receipt.capturedAt,evidenceTables:Object.keys(verifiedRows).filter(name=>name.startsWith('waypoint_evidence.')).length,transferBytes,remainingTransferBytes:completed.remainingTransferBytes};
 }catch(error){
  // Preserve the last verified recovery point and all older copies on failure.
  const failed={startedAt,state:'failed',phase,transferBytes:Math.max(transferBytes,policy.maximumBackupBytes*3)};
  try{await store.setJSON(attempt,failed);await store.setJSON('last-attempt.json',failed);}catch{}
  console.error('Backup stopped at',phase,transferBytes);
  throw Object.assign(Error('Backup did not complete; older recovery points were preserved.'),{phase});
 }
}
function configured(){return process.env.WAYPOINT_BACKUPS_ENABLED==='true';}
async function runtimeStore(signal,storeFactory){
 // Modern Netlify Functions provide the complete Blobs context automatically.
 return storeFactory({name:'waypoint-backups',consistency:'strong',fetch:(url,options)=>fetch(url,{...options,signal})});
}
module.exports={health,run,configured,runtimeStore};
