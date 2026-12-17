const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function fixture(enabled=true){
 const calls=[];
 const module={exports:{}};
 const store={enabled:()=>enabled, config:()=>({url:'https://example.invalid',key:'test-only'})};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../netlify/functions/rehearsal.js'),'utf8'),{
  exports:module.exports, Buffer, AbortSignal, process:{env:{BASIC_AUTH_PASSWORD:'test-only'}},
  require:n=>n==='./lib/supabase-store'?store:require(n),
  fetch:async(url,req)=>{
   calls.push([url,JSON.parse(req.body)]);
   return {ok:true,json:async()=>({role:null,bank:[],privateField:'hidden'})};
  }
 });
 const event={headers:{authorization:'Basic '+Buffer.from('waypoint:test-only').toString('base64')},
   httpMethod:'GET',queryStringParameters:{id:'rec00000000000000'}};
 return {calls, event, handler:module.exports.handler};
}
test('requires authentication before any lookup',async()=>{
 const {handler,event,calls}=fixture();
 assert.equal((await handler({...event,headers:{}})).statusCode,401);
 assert.equal((await handler({...event,headers:{authorization:'Basic YmFk'}})).statusCode,401);
 assert.equal(calls.length,0);
});
test('rejects mutations, malformed IDs, and arbitrary queries',async()=>{
 const {handler,event,calls}=fixture();
 assert.equal((await handler({...event,httpMethod:'POST'})).statusCode,405);
 for(const q of [{id:'bad'},{...event.queryStringParameters,pick:'a query'}]){
  assert.equal((await handler({...event,queryStringParameters:q})).statusCode,400);
 }
 assert.equal(calls.length,0);
});
test('never falls back to legacy data',async()=>{
 const {handler,event,calls}=fixture(false);
 assert.equal((await handler(event)).statusCode,503);
 assert.equal(calls.length,0);
});
test('limits output, sends only ID and key, prevents caching',async()=>{
 const {handler,event,calls}=fixture();
 event.queryStringParameters.pick='Z9';
 const r=await handler(event);
 assert.equal(r.statusCode,200);
 assert.match(r.headers['Cache-Control'],/no-store/);
 assert.doesNotMatch(r.body,/hidden|test-only/);
 assert.deepEqual(calls,[['https://example.invalid/rest/v1/rpc/waypoint_rehearsal',{rid:event.queryStringParameters.id,pick:'Z9'}]]);
});
test('escapes proof, requirements and objections',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../public/focus.js'),'utf8');
 const context={window:{},link:()=>''};
 vm.runInNewContext(js.slice(0,js.indexOf('const short='))+js.slice(js.indexOf('function renderProof('),js.indexOf('async function loadRehearsal(')),context);
 const x='<script>';
 const html=context.renderReview({review:{case:x},needs:[{need:x,example:{employer:x},objection:x}]});
 assert.doesNotMatch(html,/<script>/);
 assert.equal(html.match(/&lt;script&gt;/g).length,4);
});
