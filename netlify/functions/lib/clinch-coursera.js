// Coursera's official Clinch public search page (no private API, search filters,
// applicant data, or credentialed requests). Keep the origin fixed.
const origin = 'https://careers.coursera.com';
const endpoint = origin + '/jobs/search';
const strip = value => value.replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&')
  .replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&nbsp;/g,' ')
  .replace(/&#(\d+);/g,(_,n)=>Number(n)<=0x10ffff?String.fromCodePoint(Number(n)):'')
  .replace(/\s+/g,' ').trim();
function parsePage(html, page) {
  // A login, challenge, malformed HTML or an unrelated "no results" message
  // must not become a successful empty baseline.
  if (!/class=["'][^"']*\bjob-search-results-form\b[^"']*["']/.test(html) ||
      !/data-jobs--search-target=["']jobsSearchResults["']/.test(html) ||
      !/<\/html>\s*$/i.test(html)) throw Error('Invalid Coursera public search response.');
  const region = html.match(/class=["'][^"']*\bjob-search-results-card-row\b[^"']*["'][^>]*>([\s\S]*?)<div\s+class=["'][^"']*\bbottom-pagination\b/);
  const counts = html.match(/class=["'][^"']*\btable-counts\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/);
  if (!region || !counts) throw Error('Incomplete Coursera results or count.');
  const count = strip(counts[1]);
  if (/^No results found[.!]?$/i.test(count)) {
    if (page !== 1 || strip(region[1]) || /href\s*=/.test(region[1])) throw Error('Unexpected empty Coursera page.');
    return {jobs:[],start:0,end:0,total:0};
  }
  const range = count.match(/(?:^|\s)([\d,]+)\s*[-–—]\s*([\d,]+)\s+of\s+([\d,]+)(?:\s|$)/i);
  if (!range) throw Error('Unrecognized Coursera result count; preserve baseline.');
  const [start,end,total] = range.slice(1).map(s=>Number(s.replace(/,/g,'')));
  if (![start,end,total].every(Number.isSafeInteger) || start<1 || end<start || end>total) throw Error('Invalid Coursera page range.');
  const jobs = [];
  // The public listing uses job title headings followed by the posting link.
  // Fail closed if the layout changes or a heading cannot be matched uniquely.
  const cards = [...region[1].matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3\b|$)/gi)];
  for (const card of cards) {
    const urls=new Set();
    for (const [,href] of (card[1]+card[2]).matchAll(/href=["']([^"']+)["']/gi)) {
      const u=new URL(href.replace(/&amp;/g,'&'),origin);
      if (u.origin===origin && /^\/jobs\/[a-z0-9][a-z0-9-]*$/i.test(u.pathname) && u.pathname!='/jobs/search') urls.add(u.pathname);
    }
    const title=strip(card[1]);
    if (!title || urls.size!==1) throw Error('Unrecognized Coursera job card.');
    const path=[...urls][0], id=path.slice('/jobs/'.length), url=origin+path;
    jobs.push({id,key:'clinch:coursera:'+id,title,location:'',url,apply:url,text:'',
      timestamp:null,timestampKind:'Not supplied'});
  }
  if (jobs.length!==end-start+1 || new Set(jobs.map(j=>j.id)).size!==jobs.length) throw Error('Incomplete or duplicate Coursera page.');
  return {jobs,start,end,total};
}
async function fetchCoursera(fetcher=fetch, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  const jobs=[], seen=new Set(), budget=AbortSignal.timeout(180000);
  let total;
  for (let page=1;page<=25;page++) {
    // Respect the employer's published five-second crawl delay.
    if(page>1) await wait(5000);
    const response=await fetcher(endpoint+(page===1?'':'?page='+page),{
      signal:AbortSignal.any([budget,AbortSignal.timeout(20000)]),redirect:'error',
      headers:{Accept:'text/html','User-Agent':'Waypoint/2 (personal career research)'}});
    if(!response.ok) throw Error('Board returned HTTP '+response.status+'.');
    const result=parsePage(await response.text(),page);
    if(total===undefined) total=result.total;
    if(result.total!==total || (total && result.start!==jobs.length+1)) throw Error('Coursera pagination changed or repeated.');
    for(const job of result.jobs){
      if(seen.has(job.id)) throw Error('Repeated Coursera listing.');
      seen.add(job.id);jobs.push(job);
    }
    if(jobs.length===total) return jobs;
    if(!result.jobs.length || jobs.length>total) throw Error('Incomplete Coursera pagination.');
  }
  throw Error('Coursera pagination limit reached.');
}
module.exports={endpoint,parsePage,fetchCoursera};
