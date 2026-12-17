// Read a single private review on demand. The site-wide edge gate also applies.
const { timingSafeEqual, createHash } = require('node:crypto');
const store = require('./lib/supabase-store');

function response(statusCode, data) {
  return {statusCode, headers:{
    'Content-Type':'application/json; charset=utf-8',
    'Cache-Control':'private, no-store',
    'Netlify-CDN-Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff'
  }, body: JSON.stringify(data)};
}
const digest = s => createHash('sha256').update(s).digest();
function authorized(headers) {
  const {BASIC_AUTH_USER:user='waypoint', BASIC_AUTH_PASSWORD:password} = process.env;
  if (!password) return false;
  const header = headers?.authorization || headers?.Authorization || '';
  if (!header.startsWith('Basic ')) return false;
  return timingSafeEqual(digest(Buffer.from(header.slice(6),'base64')), digest(user+':'+password));
}
exports.handler = async event => {
  if (!authorized(event.headers)) return response(401,{error:'Sign in required.'});
  if (event.httpMethod !== 'GET') return response(405,{error:'Read only.'});
  const {id, pick=''} = event.queryStringParameters || {};
  if (!/^rec[a-zA-Z0-9]{14}$/.test(id||'') || (pick && !/^[A-Z][1-9][0-9]?$/.test(pick)))
    return response(400,{error:'Invalid selection.'});
  try {
    if (!store.enabled()) return response(503,{error:'Review unavailable.'});
    const {url,key} = store.config();
    const r = await fetch(url+'/rest/v1/rpc/waypoint_rehearsal',{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify({rid:id,pick}),signal:AbortSignal.timeout(9000)
    });
    if (r.ok) {
      const data=await r.json();
      if (!data) return response(200,{available:false});
      return response(200,{available:true,role:data.role,bank:data.bank,example:data.example,
        profile:data.profile,verified:data.verified});
    }
  } catch { /* Never forward private upstream diagnostics. */ }
  return response(503,{error:'Review unavailable.'});
};
