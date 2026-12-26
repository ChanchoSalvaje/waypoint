const records='public.waypoint_records';
const evidence=['claims','control','history','assessments','needs','meter','story_review']
  .map(name=>'waypoint_evidence.'+name);

function stamp(row){
  if(!Array.isArray(row)||row.length!==3||!/^rec[A-Za-z0-9]{14}$/.test(row[0])||
     !/^\d+$/.test(row[1])||!/^\(\d+,\d+\)$/.test(row[2])) throw Error('Invalid tuple');
  return JSON.stringify(row);
}
function verifyOrder(snapshot){
  const rows=snapshot.data[records];
  if(!Array.isArray(snapshot.versions)||snapshot.versions.length!==rows.length||
     !Number.isSafeInteger(snapshot.recordFile)||snapshot.recordFile<=0||
     snapshot.versions.some((v,i)=>!stamp(v)||v[0]!==rows[i].id)) throw Error('Invalid record inventory');
}
async function sparse(read,snapshot,previous,rows){
  verifyOrder(previous);
  const cache=new Map(previous.versions.map((v,i)=>[stamp(v),previous.data[records][i]]));
  const needed=snapshot.versions.filter(v=>!cache.has(stamp(v)));
  for(let i=0;i<needed.length;i+=100){
    const batch=needed.slice(i,i+100);
    const part=await read(records,0,batch.map(v=>v[0]));
    if(part.recordFile!==snapshot.recordFile||part.delta?.length!==batch.length)
      throw Error('Snapshot changed during export');
    for(const [j,item] of part.delta.entries()){
      const sig=stamp(batch[j]);
      if(stamp(item.slice(0,3))!==sig||item[3]?.id!==batch[j][0])
        throw Error('Snapshot changed during export');
      cache.set(sig,item[3]);
    }
  }
  for(const v of snapshot.versions) rows.push(cache.get(stamp(v)));
}

// Reuse rows only from an authenticated, re-verified archive and only when
// their ordered keys and database row versions still match this capture.
async function assemble(read, previous) {
  const snapshot = await read('', 0);
  const extended=!!snapshot?.privateData;
  if(extended){
    if(!snapshot.privateView||!Array.isArray(snapshot.versions)||
       Object.keys(snapshot.privateData).length!==evidence.length)throw Error('Missing private inventory');
    for(const name of evidence){
      if(!Array.isArray(snapshot.privateData[name])||Object.hasOwn(snapshot.pages,name))
        throw Error('Incomplete private export');
      snapshot.pages[name]=[];
    }
  }
  if (!snapshot?.pages || !Array.isArray(snapshot.schema) || !snapshot.schema.length ||
      Object.keys(snapshot.pages).length !== snapshot.schema.length) throw Error('Invalid inventory');
  snapshot.data = {};
  // Read mutable records before the append-only ledger and static history.
  const ordered=[...snapshot.schema].sort((a,b)=>Number(b.name==='public.waypoint_records')-Number(a.name==='public.waypoint_records'));
  for (const {name} of ordered) {
    if(extended && evidence.includes(name)){
      snapshot.data[name]=snapshot.privateData[name];continue;
    }
    if (!/^(public\.waypoint_|waypoint_migration\.)[a-z_]+$/.test(name) ||
        !Array.isArray(snapshot.pages[name]) || Object.hasOwn(snapshot.data,name)) throw Error('Invalid table');
    const rows = snapshot.data[name] = [];
    if(extended && name===records && previous?.versions && previous.recordFile===snapshot.recordFile){
      if(snapshot.pages[name].reduce((n,p)=>n+p.total,0)!==snapshot.versions.length)
        throw Error('Incomplete version list');
      await sparse(read,snapshot,previous,rows);
      continue;
    }
    let offset = 0;
    for (const [idx, page] of snapshot.pages[name].entries()) {
      if (page.idx !== idx || !Number.isSafeInteger(page.total) || page.total <= 0 ||
          !/^[0-9a-f]{64}$/.test(page.stamp)) throw Error('Invalid page');
      const prior = previous?.pages?.[name]?.[idx];
      if (prior && prior.stamp === page.stamp && prior.total === page.total) {
        const cached = previous.data[name].slice(offset,offset+page.total);
        if (cached.length !== page.total) throw Error('Incomplete cached rows');
        rows.push(...cached);
      } else {
        const part = await read(name,idx);
        if (part?.stamp !== page.stamp || !Array.isArray(part.rows) || part.rows.length !== page.total)
          throw Error('Snapshot changed during export');
        rows.push(...part.rows);
      }
      offset += prior?.total || 0;
    }
  }
  if(extended){
    delete snapshot.privateData;
    verifyOrder(snapshot);
    if(evidence.some(name=>!snapshot.data[name]))throw Error('Missing private table');
  }
  return snapshot;
}

// Count actual response bytes before decompression, including failed reads.
// The fixed origin and service key come exclusively from production config.
const https = require('node:https');
const {gunzipSync} = require('node:zlib');
function reader({url,key},signal,charge,request=https.request) {
  return (part,segment,wanted)=>new Promise((resolve,reject)=>{
    const req=request(url+'/rest/v1/rpc/waypoint_backup_v2',{
      method:'POST',signal,headers:{apikey:key,'Content-Type':'application/json','Accept-Encoding':'gzip'}
    },res=>{
      const chunks=[];
      let received=0;
      res.on('error',reject);
      res.on('data',chunk=>{
        try {
          charge(chunk.length);
          received+=chunk.length;
          if (received>32*1024*1024) throw Error('Page too large');
          chunks.push(chunk);
        } catch(error) { res.destroy(error); reject(error); }
      });
      res.on('end',()=>{
        try {
          if (res.statusCode!==200 || !res.complete) throw Error('Export failed');
          const body=Buffer.concat(chunks);
          const decoded=res.headers['content-encoding']==='gzip' ?
            gunzipSync(body,{maxOutputLength:32*1024*1024}) : body;
          resolve(JSON.parse(decoded.toString()));
        } catch(error) { reject(error); }
      });
    });
    req.on('error',reject);
    req.end(JSON.stringify({part,segment,wanted}));
  });
}
module.exports={assemble,reader};
