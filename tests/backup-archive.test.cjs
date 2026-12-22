const {test}=require('node:test');const assert=require('node:assert/strict');
const {seal,unseal}=require('../scripts/backup/archive.cjs');
const policy=require('../config/backup-policy.json');
function snapshot(){
 const data={'public.waypoint_tables':policy.requiredTables.map(table_key=>({table_key})),
 'public.waypoint_records':policy.requiredTables.map((table_key,i)=>({id:'rec'+String(i+1).padStart(14,'0'),table_key,fields:{notes:'Existing full notes\nUnicode: café — preserved'}})),
 'public.waypoint_record_links':[],'public.waypoint_comments':[]};
 return {version:1,capturedAt:'2026-11-23T20:00:00Z',databaseBytes:30*1024*1024,data,schema:Object.keys(data).map(name=>({name})),functions:[]};
}
test('encrypted backups restore exact Unicode notes, original IDs, and counts without plaintext exposure',()=>{
 const source=snapshot(),key='ab'.repeat(32),first=seal(source,key),second=seal(source,key);
 assert.notDeepEqual(first.archive,second.archive);assert.ok(!first.archive.includes(Buffer.from('Existing full notes')));
 assert.deepEqual(unseal(first.archive,key).snapshot,source);assert.equal(first.manifest.counts.opportunities,1);
});
test('wrong keys, corrupted archives, broken links, and missing tables fail backup validation',()=>{
 const key='ab'.repeat(32),{archive}=seal(snapshot(),key);
 assert.throws(()=>unseal(archive,'cd'.repeat(32)));const corrupted=Buffer.from(archive);corrupted[38]^=1;assert.throws(()=>unseal(corrupted,key));
 let source=snapshot();source.data['public.waypoint_record_links'].push({record_id:source.data['public.waypoint_records'][0].id,target_id:'rec99999999999999'});assert.throws(()=>seal(source,key));
 source=snapshot();source.data['public.waypoint_tables'].pop();assert.throws(()=>seal(source,key));
});
test('restore SQL retains JSON null provenance values rather than converting them to SQL NULL',()=>{
 const {restoreSQL}=require('../scripts/backup/restore.cjs');
 const data={schema:[{name:'waypoint_migration.cell_values',create:'create table waypoint_migration.cell_values (export_id uuid,row_number integer,field_id text,value jsonb not null);',rls:true,constraints:[],indexes:[],triggers:[],policies:[]}],functions:[],data:{'waypoint_migration.cell_values':[{export_id:'00000000-0000-0000-0000-000000000001',row_number:1,field_id:'fld00000000000001',value:null}]}};
 const sql=restoreSQL(data);assert.match(sql,/r->'value'/);assert.match(sql,/jsonb_array_elements/);assert.ok(!sql.includes('from jsonb_populate_recordset(null::"waypoint_migration"."cell_values"'));
});

test('bounded verification agrees with the standard offline restore for multiple groups',async()=>{
 const {sealPaged,unsealPaged}=require('../scripts/backup/archive.cjs'),key='ab'.repeat(32);
 const source=snapshot();
 source.data['public.waypoint_audit']=Array.from({length:230},(_,i)=>({id:i,notes:'Exact 😀\nrow, ["]\r\n'.repeat(80)}));
 source.schema.push({name:'public.waypoint_audit'});
 const {archive}=await sealPaged(source,key);
 assert.deepEqual((await unsealPaged(archive,key)).snapshot,source);
 assert.deepEqual(unseal(archive,key).snapshot,source);
 archive[50]^=1;
 await assert.rejects(unsealPaged(archive,key));
});

test('both paged formats restore cleanly and version changes fail authentication',async()=>{
 const {sealPaged,unsealPaged}=require('../scripts/backup/archive.cjs'),key='ab'.repeat(32);
 const source=snapshot();
 for(const format of ['WPBK0001','WPBK0002']){
  const {archive}=await sealPaged(source,key,format);
  assert.equal(archive.subarray(0,8).toString(),format);
  assert.deepEqual(unseal(archive,key).snapshot,source);
  assert.deepEqual((await unsealPaged(archive,key)).snapshot,source);
  archive[7]=archive[7]===49?50:49;
  await assert.rejects(unsealPaged(archive,key));
 }
});
