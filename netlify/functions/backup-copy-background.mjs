import {getStore} from '@netlify/blobs';
import backup from './lib/backup.js';
import exporter from './lib/backup-export.js';
import datastore from './lib/supabase-store.js';
import health from './lib/backup-report.js';
export default async request=>{
 if(!backup.configured()||request.method!=='POST')return;
 const signal=AbortSignal.timeout(270000);
 try{
  const store=await backup.runtimeStore(signal,getStore);
  const {ticket}=await request.json();
  const pending=await store.getWithMetadata('dispatch.json',{type:'json'});
  if(!ticket||!pending?.etag||ticket!==pending.data.ticket||!(pending.data.until>Date.now()))return;
  if(!(await store.setJSON('dispatch.json',{consumed:true},{onlyIfMatch:pending.etag})).modified)return;
  const result=await health.observe(pending.data.run,()=>backup.run({store,key:process.env.WAYPOINT_BACKUP_ENCRYPTION_KEY,
    spendBlock:process.env.WAYPOINT_BACKUP_SPEND_BLOCK,
    readSnapshot:({previous,charge})=>exporter.assemble(exporter.reader(datastore.config(),signal,charge),previous)}));
  console.info('Backup result',result);
 }catch{console.error('Backup did not verify. Check the protected recovery status.');}
};
