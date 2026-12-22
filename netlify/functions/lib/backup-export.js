// Reuse rows only from an authenticated, re-verified archive and only when
// their ordered keys and database row versions still match this capture.
async function assemble(read, previous) {
  const snapshot = await read('', 0);
  if (!snapshot?.pages || !Array.isArray(snapshot.schema) || !snapshot.schema.length ||
      Object.keys(snapshot.pages).length !== snapshot.schema.length) throw Error('Invalid inventory');
  snapshot.data = {};
  // Read mutable records before the append-only ledger and static history.
  const ordered=[...snapshot.schema].sort((a,b)=>Number(b.name==='public.waypoint_records')-Number(a.name==='public.waypoint_records'));
  for (const {name} of ordered) {
    if (!/^(public\.waypoint_|waypoint_migration\.)[a-z_]+$/.test(name) ||
        !Array.isArray(snapshot.pages[name]) || Object.hasOwn(snapshot.data,name)) throw Error('Invalid table');
    const rows = snapshot.data[name] = [];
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
  return snapshot;
}

// Count actual response bytes before decompression, including failed reads.
// The fixed origin and service key come exclusively from production config.
const https = require('node:https');
const {gunzipSync} = require('node:zlib');
function reader({url,key},signal,charge,request=https.request) {
  return (part,segment)=>new Promise((resolve,reject)=>{
    const req=request(url+'/rest/v1/rpc/waypoint_backup_export',{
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
    req.end(JSON.stringify({part,segment}));
  });
}
module.exports={assemble,reader};
