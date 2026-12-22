const {createHash,randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const {gzipSync,gunzipSync}=require('node:zlib');
const policy=require('../../config/backup-policy.json');
const hash=value=>createHash('sha256').update(value).digest('hex');
const canonical=value=>JSON.stringify(value);
// Hash the same JSON representation as v1 without duplicating a whole table.
function* parts(rows) {
 let chunk='[';
 for(const [i,row] of rows.entries()){
  chunk+=(i?',':'')+canonical(row);
  if(chunk.length>=65536){yield chunk;chunk='';}
 }
 yield chunk+']';
}
function tableHash(rows){
 const digest=createHash('sha256');
 for(const chunk of parts(rows))digest.update(chunk);
 return digest.digest('hex');
}
function validateSnapshot(snapshot) {
 if(snapshot?.version!==1||!Array.isArray(snapshot.schema)||!snapshot.data||!Array.isArray(snapshot.functions))throw Error('Incomplete backup snapshot.');
 const names=Object.keys(snapshot.data),defined=snapshot.schema.map(t=>t.name);
 if(names.length!==defined.length||new Set(defined).size!==defined.length||names.some(n=>!defined.includes(n)||!Array.isArray(snapshot.data[n])))throw Error('Backup schema and data differ.');
 if(names.some(n=>!/^public\.waypoint_[a-z_]+$|^waypoint_migration\.[a-z_]+$/.test(n)))throw Error('Backup includes an unexpected schema.');
 if(!Number.isFinite(Date.parse(snapshot.capturedAt))||!Number.isFinite(snapshot.databaseBytes)||snapshot.databaseBytes<0||snapshot.databaseBytes>policy.maximumDatabaseBytes)throw Error('Invalid capture time or database cap exceeded.');
 const records=snapshot.data['public.waypoint_records'],tables=snapshot.data['public.waypoint_tables'];
 if(!Array.isArray(records)||!Array.isArray(tables))throw Error('Application data is missing.');
 const ids=new Map(records.map(r=>[r.id,r]));
 if(ids.size!==records.length||records.some(r=>!/^rec[A-Za-z0-9]{14}$/.test(r.id)))throw Error('Invalid or duplicate record identity.');
 const counts=Object.fromEntries(policy.requiredTables.map(name=>[name,0]));
 for(const table of tables)if(!Object.hasOwn(counts,table.table_key))throw Error('Unexpected application table.');
 if(policy.requiredTables.some(name=>!tables.some(t=>t.table_key===name)))throw Error('An application table is missing.');
 for(const row of records){if(!Object.hasOwn(counts,row.table_key))throw Error('Unmapped record table.');counts[row.table_key]++;}
 for(const link of snapshot.data['public.waypoint_record_links']||[])if(!ids.has(link.record_id)||!ids.has(link.target_id))throw Error('Orphaned linked record.');
 for(const comment of snapshot.data['public.waypoint_comments']||[])if(!ids.has(comment.record_id))throw Error('Orphaned record comment.');
 const checksums=Object.fromEntries(names.sort().map(name=>[name,{rows:snapshot.data[name].length,sha256:tableHash(snapshot.data[name])}]));
 return {version:1,capturedAt:snapshot.capturedAt,counts,checksums};
}
function keyBytes(key) {
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw Error('A separate 256-bit recovery key is required.');
 return Buffer.from(key,'hex');
}
function seal(snapshot,key){
 const manifest=validateSnapshot(snapshot),plain=Buffer.from(canonical({manifest,snapshot}));
 return encrypt(gzipSync(plain),manifest,key);
}
async function sealPaged(snapshot,key){
 const manifest=validateSnapshot(snapshot);
 const {data,...header}=snapshot;
 // Newlines between JSON tokens preserve the original v1 format. Each
 // group can be parsed independently, keeping verification memory bounded.
 function* chunks(){
  yield '{"manifest":'+canonical(manifest)+',"snapshot":'+canonical(header).slice(0,-1)+',"data":{\n';
  let first=true;
  for(const [name,rows] of Object.entries(data)){
   yield (first?'':',')+canonical(name)+':[\n';
   first=false;
   for(let i=0;i<rows.length;i+=100)
    yield (i?',':'')+canonical(rows.slice(i,i+100)).slice(1,-1)+'\n';
   yield ']\n';
  }
  yield '}}}';
 }
 const z=require('node:zlib').createGzip({level:7});
 const output=require('node:stream/consumers').buffer(z);
 const {pipeline}=require('node:stream/promises');
 const [bytes]=await Promise.all([output,pipeline(require('node:stream').Readable.from(chunks()),z)]);
 return encrypt(bytes,manifest,key);
}
function encrypt(compressed,manifest,key){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyBytes(key),iv);
 const data=Buffer.concat([cipher.update(compressed),cipher.final()]);
 const archive=Buffer.concat([Buffer.from('WPBK0001'),iv,cipher.getAuthTag(),data]);
 if(archive.length>policy.maximumBackupBytes)throw Error('Encrypted backup exceeds the per-copy cap.');
 return {archive,manifest,sha256:hash(archive)};
}
function authenticatedBytes(archive,key){
 archive=Buffer.from(archive);
 if(archive.length<37||archive.length>policy.maximumBackupBytes||archive.subarray(0,8).toString()!=='WPBK0001')throw Error('Invalid encrypted backup.');
 const decipher=createDecipheriv('aes-256-gcm',keyBytes(key),archive.subarray(8,20));decipher.setAuthTag(archive.subarray(20,36));
 return Buffer.concat([decipher.update(archive.subarray(36)),decipher.final()]);
}
function unseal(archive,key){
 return verify(JSON.parse(gunzipSync(authenticatedBytes(archive,key),{maxOutputLength:256*1024*1024})));
}
async function unsealPaged(archive,key){
 const input=authenticatedBytes(archive,key);
 const stream=require('node:zlib').createGunzip();
 stream.end(input);
 let result,rows,rest='',bytes=0;
 stream.setEncoding('utf8');
 for await(const chunk of stream){
  bytes+=Buffer.byteLength(chunk);
  if(bytes>256*1024*1024)throw Error('Archive exceeds restore limit.');
  const lines=(rest+chunk).split('\n');
  rest=lines.pop();
  for(const line of lines){
   if(!result){result=JSON.parse(line+'}}}');continue;}
   if(line===']'){rows=null;continue;}
   const body=line.replace(/^,/,'');
   if(!rows){
    if(!body.endsWith(':['))throw Error('Invalid table header.');
    const name=JSON.parse(body.slice(0,-2));
    if(!/^(public\.waypoint_|waypoint_migration\.)[a-z_]+$/.test(name)||Object.hasOwn(result.snapshot.data,name))throw Error('Invalid table name.');
    rows=result.snapshot.data[name]=[];
   }else rows.push(...JSON.parse('['+body+']'));
  }
 }
 if(!result||rows||rest!=='}}}')throw Error('Incomplete restore.');
 return verify(result);
}
function verify(result){
 const verified=validateSnapshot(result.snapshot);
 if(canonical(verified)!==canonical(result.manifest))throw Error('Backup manifest does not match restored data.');
 return result;
}
module.exports={seal,sealPaged,unseal,unsealPaged,validateSnapshot,hash};
