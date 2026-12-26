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
const validName=name=>/^(public\.waypoint_|waypoint_migration\.)[a-z_]+$/.test(name)||
 /^waypoint_evidence\.(claims|control|history|assessments|needs|meter|story_review)$/.test(name);
function validateSnapshot(snapshot) {
 if(snapshot?.version!==1||!Array.isArray(snapshot.schema)||!snapshot.data||!Array.isArray(snapshot.functions))throw Error('Incomplete backup snapshot.');
 const names=Object.keys(snapshot.data),defined=snapshot.schema.map(t=>t.name);
 if(names.length!==defined.length||new Set(defined).size!==defined.length||names.some(n=>!defined.includes(n)||!Array.isArray(snapshot.data[n])))throw Error('Backup schema and data differ.');
 if(names.some(n=>!validName(n)))throw Error('Backup includes an unexpected schema.');
 if(!Number.isFinite(Date.parse(snapshot.capturedAt))||!Number.isFinite(snapshot.databaseBytes)||snapshot.databaseBytes<0||snapshot.databaseBytes>policy.maximumDatabaseBytes)throw Error('Invalid capture time or database cap exceeded.');
 const privateCount=names.filter(n=>n.startsWith('waypoint_evidence.')).length;
 if((snapshot.privateView||privateCount)&&(privateCount!==7||!snapshot.privateView||
    snapshot.data['waypoint_evidence.control']?.length!==1))
   throw Error('Incomplete private recovery data.');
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
async function sealPaged(snapshot,key,format='WPBK0002'){
 const manifest=validateSnapshot(snapshot);
 const {data,...header}=snapshot;
 // Newlines between JSON tokens preserve the original JSON layout. Each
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
 const zlib=require('node:zlib');
 const {BROTLI_PARAM_QUALITY,BROTLI_PARAM_LGWIN}=zlib.constants;
 // A larger history window can compress repeated audit fields across pages.
 const z=format==='WPBK0001'?zlib.createGzip({level:7}):zlib.createBrotliCompress({
  params:{[BROTLI_PARAM_QUALITY]:10,[BROTLI_PARAM_LGWIN]:24}
 });
 const output=require('node:stream/consumers').buffer(z);
 const {pipeline}=require('node:stream/promises');
 const [bytes]=await Promise.all([output,pipeline(require('node:stream').Readable.from(chunks()),z)]);
 return encrypt(bytes,manifest,key,format);
}
function encrypt(compressed,manifest,key,format='WPBK0001'){
 if(!['WPBK0001','WPBK0002'].includes(format))throw Error('Unknown backup format.');
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyBytes(key),iv);
 if(format==='WPBK0002')cipher.setAAD(Buffer.from(format));
 const data=Buffer.concat([cipher.update(compressed),cipher.final()]);
 const archive=Buffer.concat([Buffer.from(format),iv,cipher.getAuthTag(),data]);
 if(archive.length>policy.maximumBackupBytes)throw Error('Encrypted backup exceeds the per-copy cap.');
 return {archive,manifest,sha256:hash(archive)};
}
function authenticatedBytes(archive,key){
 archive=Buffer.from(archive);
 const format=archive.subarray(0,8).toString();
 if(archive.length<37||archive.length>policy.maximumBackupBytes||!['WPBK0001','WPBK0002'].includes(format))throw Error('Invalid encrypted backup.');
 const decipher=createDecipheriv('aes-256-gcm',keyBytes(key),archive.subarray(8,20));decipher.setAuthTag(archive.subarray(20,36));
 if(format==='WPBK0002')decipher.setAAD(Buffer.from(format));
 return {format,input:Buffer.concat([decipher.update(archive.subarray(36)),decipher.final()])};
}
function unseal(archive,key){
 const {format,input}=authenticatedBytes(archive,key);
 const decode=format==='WPBK0002'?require('node:zlib').brotliDecompressSync:gunzipSync;
 return verify(JSON.parse(decode(input,{maxOutputLength:256*1024*1024})));
}
async function unsealPaged(archive,key){
 const {format,input}=authenticatedBytes(archive,key);
 const zlib=require('node:zlib');
 const stream=format==='WPBK0002'?zlib.createBrotliDecompress():zlib.createGunzip();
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
    if(!validName(name)||Object.hasOwn(result.snapshot.data,name))throw Error('Invalid table name.');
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
