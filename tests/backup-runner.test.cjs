const {test}=require('node:test');const assert=require('node:assert/strict');
const {run,health}=require('../netlify/functions/lib/backup');
const policy=require('../config/backup-policy.json');
const instant=new Date('2026-11-23T10:40:00Z'),key='ab'.repeat(32);
function snapshot(){const data={'public.waypoint_tables':policy.requiredTables.map(table_key=>({table_key})),
 'public.waypoint_records':policy.requiredTables.map((table_key,i)=>({id:'rec'+String(i+1).padStart(14,'0'),table_key,fields:{notes:'Preserved history'}})),
 'public.waypoint_record_links':[],'public.waypoint_comments':[]};
 return {version:1,capturedAt:instant.toISOString(),databaseBytes:30*1024*1024,data,schema:Object.keys(data).map(name=>({name})),functions:[]};}
class Store{
 constructor(){this.rows=new Map();this.sequence=0;this.deleted=[];this.corrupt=false;}
 async set(name,data,options={}){const old=this.rows.get(name);if(options.onlyIfNew&&old||options.onlyIfMatch&&options.onlyIfMatch!==old?.etag)return {modified:false};const etag=String(++this.sequence);this.rows.set(name,{data:Buffer.from(data),metadata:options.metadata||{},etag});return {modified:true,etag};}
 async setJSON(name,value,options){return this.set(name,JSON.stringify(value),options);}
 async get(name,options={}){const row=this.rows.get(name);if(!row)return null;if(options.type==='json')return JSON.parse(row.data);let bytes=Buffer.from(row.data);if(this.corrupt&&name.startsWith('archives/'))bytes[bytes.length-1]^=1;return bytes;}
 async getWithMetadata(name,options){const row=this.rows.get(name);return row?{data:await this.get(name,options),etag:row.etag,metadata:row.metadata}:null;}
 async getMetadata(name){const row=this.rows.get(name);return row?{metadata:row.metadata,etag:row.etag}:null;}
 async *list({prefix}){yield {blobs:[...this.rows.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),directories:[]};}
 async delete(name){this.deleted.push(name);this.rows.delete(name);}
}
const options=store=>({store,readSnapshot:async()=>snapshot(),key,spendBlock:'netlify-auto-recharge-disabled',now:()=>instant});
test('daily backups verify uploaded decryption before pruning and enforce the two-attempt limit',async()=>{
 const store=new Store();const first=await run(options(store));assert.equal(first.verified,true);
 assert.equal((await store.get('latest.json',{type:'json'})).verified,true);
 assert.equal((await run(options(store))).verified,true);assert.match((await run(options(store))).skipped,/limit/);
 assert.equal([...store.rows.keys()].filter(k=>k.startsWith('archives/')).length,2);assert.equal(store.deleted.filter(k=>k.startsWith('archives/')).length,0);
});
test('corrupted readback cannot replace the last good recovery point or prune older copies',async()=>{
 const store=new Store();await run(options(store));const before=await store.get('latest.json',{type:'json'});
 store.corrupt=true;await assert.rejects(run(options(store)),/older recovery points/);
 assert.deepEqual(await store.get('latest.json',{type:'json'}),before);assert.equal(store.deleted.filter(k=>k.startsWith('archives/')).length,0);
});
test('backup cost attestation, measured overlap, and leases fail closed',async()=>{
 const store=new Store();await assert.rejects(run({...options(store),spendBlock:undefined}),/spending block/);
 await store.setJSON('lease.json',{until:+instant+10000});assert.match((await run(options(store))).skipped,/running/);
 await store.delete('lease.json');await store.set('archives/old.wpbk','old',{metadata:{bytes:policy.maximumManagedStorageBytes}});
 await assert.rejects(run(options(store)),/older recovery points/);assert.ok(store.rows.has('archives/old.wpbk'));
});
test('independent freshness checks detect a job that never ran, old backups, and recent failures',()=>{
 assert.equal(health(null,null,+instant).state,'stale');
 const latest={verified:true,capturedAt:instant.toISOString()};
 assert.equal(health(latest,null,+instant+35*3600000).state,'healthy');
 assert.equal(health(latest,null,+instant+37*3600000).state,'stale');
 assert.equal(health(latest,{state:'failed',startedAt:instant.toISOString()},+instant).state,'warning');
});

test('paged backup reuses only matching verified rows and each copy restores on its own',async()=>{
 const {assemble}=require('../netlify/functions/lib/backup-export');
 const {unseal}=require('../scripts/backup/archive.cjs');
 const source=snapshot(),store=new Store();
 const {data,...header}=source;
 header.pages=Object.fromEntries(Object.entries(data).map(([name,rows])=>[name,rows.length?[{idx:0,total:rows.length,stamp:'a'.repeat(64)}]:[]]));
 const reads=[];
 const read=async(name,i)=>{
  if(!name)return structuredClone(header);
  reads.push(name);
  return {stamp:header.pages[name][i].stamp,rows:structuredClone(data[name])};
 };
 const opts={...options(store),readSnapshot:({previous})=>assemble(read,previous)};
 await run(opts);
 assert.equal(reads.length,2);
 reads.length=0;
 data['public.waypoint_records'][0].fields.notes='Now updated — exact 😀'.repeat(5000);
 header.pages['public.waypoint_records'][0].stamp='b'.repeat(64);
 await run(opts);
 assert.deepEqual(reads,['public.waypoint_records']);
 const keys=[...store.rows.keys()].filter(n=>n.startsWith('archives/'));
 assert.deepEqual(unseal(store.rows.get(keys[1]).data,key).snapshot.data,data);
 assert.notDeepEqual(unseal(store.rows.get(keys[0]).data,key).snapshot.data,data);
});
test('a partial page or changed row version fails closed',async()=>{
 const {assemble}=require('../netlify/functions/lib/backup-export');
 const name='public.waypoint_records',stamp='a'.repeat(64);
 const meta={schema:[{name}],pages:{[name]:[{idx:0,total:1,stamp}]}};
 for(const bad of [{stamp,rows:[]},{stamp:'b'.repeat(64),rows:[{}]}])
   await assert.rejects(assemble(async part=>part?bad:meta),/changed/);
});
test('compressed and ordinary HTTP reads measure the transferred body and reject failed reads',async()=>{
 const {reader}=require('../netlify/functions/lib/backup-export');
 const {Readable}=require('node:stream');
 for(const gzip of [true,false]){
  const body=Buffer.from(JSON.stringify({ok:true})), bytes=gzip?require('node:zlib').gzipSync(body):body;
  let used=0,status=200;
  const read=reader({url:'https://example.invalid',key:'fixture'},null,n=>used+=n,(_url,_opts,cb)=>({
    on(){},end(){cb(Object.assign(Readable.from([bytes]),{statusCode:status,complete:true,headers:{'content-encoding':gzip?'gzip':undefined}}));}
  }));
  assert.deepEqual(await read('',0),{ok:true});
  assert.equal(used,bytes.length);
  status=500;await assert.rejects(read('',0),/Export failed/);
 }
});

test('an existing verified v1 page seeds a standalone v2 backup with accounted transfer',async()=>{
 const store=new Store(),source=snapshot();
 const {sealPaged,unseal}=require('../scripts/backup/archive.cjs');
 const {data,...header}=source;
 const stamp='e'.repeat(64);
 header.pages=Object.fromEntries(Object.entries(data).map(([name,rows])=>[name,rows.length?[{idx:0,total:rows.length,stamp}]:[]]));
 const {archive,sha256}=await sealPaged({...source,pages:header.pages},key,'WPBK0001');
 await store.set('archives/prior',archive,{metadata:{bytes:archive.length}});
 await store.setJSON('receipts/prior',{verified:true,paged:true,capturedAt:source.capturedAt,bytes:archive.length,sha256});
 const result=await run({...options(store),readSnapshot:({previous,charge})=>{
   charge(100);
   return require('../netlify/functions/lib/backup-export').assemble(async name=>{assert.equal(name,'');return header;},previous);
 }});
 const newest=[...store.rows.keys()].find(n=>n.endsWith('.wpbk')&&n.startsWith('archives/'));
 assert.deepEqual(unseal(store.rows.get(newest).data,key).snapshot.data,source.data);
 const status=health(await store.get('latest.json',{type:'json'}),await store.get('last-attempt.json',{type:'json'}),+instant);
 assert.equal(status.format,'WPBK0002');
 assert.equal(status.transferBytes,archive.length+100+result.bytes*2);
 assert.equal(status.remainingTransferBytes,policy.maximumMonthlyTransferBytes-status.transferBytes);
});
