// Preserve the daily schedule. Only the scheduler can issue a short-lived
// random ticket in private site storage for the longer-running copy.
import {getStore} from '@netlify/blobs';
import {randomUUID} from 'node:crypto';
import backup from './lib/backup.js';
export default async ()=>{
 if(!backup.configured())return new Response('Backups are not activated.');
 const signal=AbortSignal.timeout(15000);
 try {
  const password=process.env.BASIC_AUTH_PASSWORD;
  if(!password)throw Error();
  const store=await backup.runtimeStore(signal,getStore);
  const ticket=randomUUID();
  await store.setJSON('dispatch.json',{ticket,until:Date.now()+120000});
  const response=await fetch('https://waypoint-hq.netlify.app/.netlify/functions/backup-copy-background',{
    method:'POST',signal,redirect:'error',headers:{'Content-Type':'application/json',
    Authorization:'Basic '+Buffer.from((process.env.BASIC_AUTH_USER||'waypoint')+':'+password).toString('base64')},
    body:JSON.stringify({ticket})});
  if(response.status!==202)throw Error();
  return Response.json({dispatched:true});
 }catch{return new Response('Backup dispatch failed.',{status:500});}
};
