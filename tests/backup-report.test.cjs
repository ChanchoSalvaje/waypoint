const {test}=require('node:test');
const assert=require('node:assert/strict');
const {observe,report,event}=require('../netlify/functions/lib/backup-report');
const run={id:'example',start:'2026-06-01T10:40:10Z',ticket:'private'};
const proof={verified:true,capturedAt:'2026-06-01T10:40:13Z',bytes:12345,remainingTransferBytes:12000,transferBytes:89000};
test('clean readback produces a minimal verification receipt, never identifiers from the archive',async()=>{
 let posted;
 const deps={config:()=>({url:'https://example.invalid',key:'service-test'}),
  fetch:async(url,options)=>{
   assert.equal(url,'https://example.invalid/rest/v1/waypoint_backup_events');
   posted=JSON.parse(options.body);
   return Response.json([posted]);
  }};
 let complete=false;
 const result=await observe(run,async()=>{complete=true;return {...proof,archive:'no',key:'no'};},async(...args)=>{
  assert.ok(complete);assert.equal(await report(...args,deps),true);
 });
 assert.equal(result.verified,true);
 assert.deepEqual(posted,{run_id:run.id,started_at:run.start,outcome:'verified',phase:'complete',
  archive_bytes:12345,captured_at:proof.capturedAt,transfer_bytes:89000,remaining_bytes:12000});
 assert.throws(()=>event(run,'verified','complete',{verified:true}),/verification/);
});
test('a failed readback, disabled launch and skipped job never report recovery',async()=>{
 const receipts=[],record=async(...args)=>receipts.push(event(...args));
 for(const phase of ['readback','unknown-private-detail']){
  await assert.rejects(observe(run,async()=>{throw Object.assign(Error('sensitive value'),{phase});},record));
 }
 await observe(run,async()=>({skipped:'daily limit'}),record);
 await observe(run,async()=>({dispatched:true}),record);
 await record(run,'disabled','configuration');
 assert.deepEqual(receipts.map(r=>[r.outcome,r.phase]),[['failed','readback'],['failed','worker'],['skipped','worker'],['failed','worker'],['disabled','configuration']]);
 assert.doesNotMatch(JSON.stringify(receipts),/sensitive|private/);
});
test('failure reporting cannot destroy a good backup or accept mismatched evidence',async()=>{
 const config=()=>({url:'https://example.invalid',key:'service-test'});
 for(const fetch of [async()=>Response.json([{}]),async()=>{throw Error('unreachable');}]){
  assert.equal(await report(run,'verified','complete',proof,{config,fetch}),false);
 }
 assert.equal(await observe(run,async()=>proof,async()=>false),proof);
});
