const {test}=require('node:test'), assert=require('node:assert/strict');
const {parsePage,fetchCoursera}=require('../netlify/functions/lib/clinch-coursera');
const {boardUrl}=require('../netlify/functions/lib/boards');
const html=(counts,cards='')=>`<html><form class="job-search-results-form"><div data-jobs--search-target="jobsSearchResults"><div class="row job-search-results-card-row">${cards}</div><div class='bottom-pagination'><div class="table-counts"><p>${counts}</p></div></div></div></form></html>`;
const card=(id,title='Senior Program Manager')=>`<div><h3>${title}</h3><a href="/jobs/${id}">Read more</a></div>`;
test('Coursera fixed employer origin and explicit empty result',()=>{
  assert.equal(boardUrl('Clinch','coursera'),'https://careers.coursera.com/jobs/search');
  assert.throws(()=>boardUrl('Clinch','other'),/Unsupported/);
  assert.deepEqual(parsePage(html('No results found'),1),{jobs:[],start:0,end:0,total:0});
  assert.throws(()=>parsePage('<html>No results found</html>',1),/Invalid/);
  assert.throws(()=>parsePage(html('No results found',card('a')),1),/Unexpected/);
});
test('Coursera page counts, canonical identity and pagination',async()=>{
  const calls=[], waits=[];
  const jobs=await fetchCoursera(async url=>{
    calls.push(url);
    return {ok:true,text:async()=>calls.length===1?html('Showing 1 - 2 of 3',card('one')+card('two')):html('Showing 3 - 3 of 3',card('three'))};
  },async ms=>waits.push(ms));
  assert.deepEqual(jobs.map(j=>j.key),['clinch:coursera:one','clinch:coursera:two','clinch:coursera:three']);
  assert.deepEqual(calls,['https://careers.coursera.com/jobs/search','https://careers.coursera.com/jobs/search?page=2']);
  assert.deepEqual(waits,[5000]);
});
test('Coursera refuses missing, foreign, inconsistent and repeated cards',async()=>{
  assert.throws(()=>parsePage(html('Showing 1 - 2 of 2',card('one')),1),/Incomplete/);
  assert.throws(()=>parsePage(html('Showing 1 - 1 of 1',card('one').replace('/jobs/one','https://example.com/jobs/one')),1),/Unrecognized/);
  await assert.rejects(fetchCoursera(async()=>({ok:true,text:async()=>html('Showing 1 - 1 of 2',card('one'))}),async()=>{}),/pagination/);
  await assert.rejects(fetchCoursera(async()=>({ok:false,status:429}),async()=>{}),/429/);
});
