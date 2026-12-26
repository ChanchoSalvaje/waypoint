const {test}=require('node:test');
const assert=require('node:assert/strict');
const {assemble}=require('../netlify/functions/lib/backup-export');
const {unseal,sealPaged,unsealPaged}=require('../scripts/backup/archive.cjs');
const {restoreSQL}=require('../scripts/backup/restore.cjs');
const policy=require('../config/backup-policy.json');
const key=require('node:crypto').randomBytes(32).toString('hex');
const name='public.waypoint_records';
const table='public.waypoint_tables';
const controls=['claims','control','history','assessments','needs','meter','story_review'];
const id=i=>'rec'+String(i).padStart(14,'0');
function capture(n=250){
 const data={[table]:policy.requiredTables.map(table_key=>({table_key})),
  [name]:Array.from({length:n},(_,i)=>({id:id(i),table_key:'signals',fields:{detail:'Testing '+i}}))};
 const privateData=Object.fromEntries(controls.map(k=>['waypoint_evidence.'+k,[{i:1}]]));
 const schema=Object.keys({...data,...privateData}).map(name=>({name,create:'-- synthetic fixture'}));
 const header={version:1,functions:[],databaseBytes:5000000,capturedAt:new Date().toISOString(),
    pages:Object.fromEntries(Object.entries(data).map(([k,v])=>[k,[{idx:0,stamp:'b'.repeat(64),total:v.length}]])),
    versions:data[name].map((r,i)=>[r.id,'1','(1,'+i+')']),recordFile:453,
    privateView:'select 1',privateData,schema};
 const reads=[];
 const read=async(k,i,wanted)=>{
  if(!k)return structuredClone(header);
  if(!wanted)return structuredClone({stamp:header.pages[k][i].stamp,rows:data[k]});
  reads.push(...wanted);
  return {recordFile:header.recordFile,delta:wanted.map(v=>{
   const idx=header.versions.findIndex(row=>row[0]===v);
   return [...header.versions[idx],data[name][idx]];
  })};
 };
 return {data,header,read,reads};
}
test('standalone encrypted copy with all evidence and only one mutable record reread',async()=>{
 const a=capture(), b=capture();
 const first=await assemble(a.read);
 b.data[name][41].fields.detail='new';
 b.header.versions[41][1]='42';
 const next=await assemble(b.read,first);
 assert.deepEqual(b.reads,[id(41)]);
 const {archive}=await sealPaged(next,key);
 for(const {snapshot} of [unseal(archive,key),await unsealPaged(archive,key)]){
   assert.deepEqual(snapshot.data,{...b.data,...b.header.privateData});
   assert.match(restoreSQL(snapshot),/waypoint_evidence\.usable/);
   assert.match(restoreSQL(snapshot),/waypoint_rehearsal\(text,text\)/);
 }
});
test('replacement, deletion and reordered records preserve inventory order',async()=>{
 const a=await assemble(capture().read),b=capture();
 b.header.versions.shift(); b.data[name].shift();
 b.header.versions.push([id(252),'21','(4,2)']);
 b.data[name].push({id:id(252),table_key:'signals',fields:{}});
 assert.deepEqual((await assemble(b.read,a)).data[name],b.data[name]);
 assert.deepEqual(b.reads,[id(252)]);
});
test('concurrent changes, incomplete reads and missing private data abort',async()=>{
 const a=await assemble(capture().read);
 for(const mode of ['changed','partial','rewrite','error']){
  const b=capture(); b.header.versions[42][1]='43';
  await assert.rejects(assemble(async(...args)=>{
   const reply=await b.read(...args);
   if(reply.delta){
    if(mode==='changed')reply.delta[0][1]='44';
    if(mode==='partial')reply.delta=[];
    if(mode==='rewrite')reply.recordFile++;
    if(mode==='error')throw Error('connection closed');
   }return reply;
  },a));
 }
 const x=capture();delete x.header.privateData['waypoint_evidence.claims'];
 await assert.rejects(assemble(x.read,a));
 const y=capture();y.header.privateData['waypoint_evidence.control']=[];
 await assert.rejects(sealPaged(await assemble(y.read,a),key));
});
test('inventory file change requires whole pages, interrupted export cannot use mismatched cache',async()=>{
 const first=await assemble(capture().read);
 const b=capture();b.header.recordFile++;
 b.header.pages[name][0].stamp='c'.repeat(64);
 b.data[name][4].fields.detail='new';
 assert.equal((await assemble(b.read,first)).data[name][4].fields.detail,'new');
 const x=capture();x.header.versions[0][0]='broken';
 await assert.rejects(assemble(x.read,first));
});
