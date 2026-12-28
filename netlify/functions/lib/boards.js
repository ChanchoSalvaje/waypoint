// Public job-board GET APIs and employer-published XML sitemaps only. No applications, scraping or credentials.
const coursera = require('./clinch-coursera');
const clean = value => String(value || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').trim();
const stamp = value => { if (value == null || value === '') return null; const d = new Date(value); return Number.isFinite(d.getTime()) ? d.toISOString() : null; };
function boardUrl(provider, board) {
  if (provider === 'Clinch') {
    if (board !== 'coursera') throw Error('Unsupported Clinch board identifier.');
    return coursera.endpoint;
  }
  if (provider === 'Workday') {
    const match = /^([a-z0-9-]+\.wd\d{1,3}):([a-zA-Z0-9_-]{1,100})$/.exec(board);
    if (!match) throw new Error('Invalid Workday board identifier.');
    return 'https://' + match[1] + '.myworkdayjobs.com/' + match[2] + '/siteMap.xml';
  }
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(board)) throw new Error('Invalid board identifier.');
  const slug = encodeURIComponent(board);
  if (provider === 'Greenhouse') return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`;
  if (provider === 'Lever') return `https://api.lever.co/v0/postings/${slug}?mode=json&limit=100&skip=0`;
  if (provider === 'Ashby') return `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`;
  if (provider === 'SmartRecruiters') return 'https://api.smartrecruiters.com/v1/companies/' + slug + '/postings?country=us&limit=100&offset=0';
  throw new Error('Unsupported job-board provider.');
}
function normalize(provider, board, payload) {
  const rows = provider === 'Lever' ? payload : payload.jobs;
  if (!Array.isArray(rows)) throw new Error('Provider did not return a valid job list.');
  return rows.filter(j => provider !== 'Ashby' || j.isListed !== false).map(j => {
    if (provider === 'Greenhouse') return { key: `gh:${j.id}`, id: String(j.id), title: j.title, location: j.location?.name || '', url: j.absolute_url, apply: j.absolute_url, text: clean(j.content), timestamp: stamp(j.updated_at), timestampKind: 'Employer updated (not publication)' };
    if (provider === 'Lever') return { key: `lever:${j.id}`, id: String(j.id), title: j.text, location: j.categories?.location || j.workplaceType || '', url: j.hostedUrl, apply: j.applyUrl || j.hostedUrl, text: clean([j.descriptionPlain || j.description, ...(j.lists || []).map(x => `${x.text}\n${x.content}`), j.additionalPlain || j.additional, j.salaryDescriptionPlain || j.salaryDescription].filter(Boolean).join('\n')), timestamp: stamp(j.createdAt), timestampKind: j.createdAt ? 'Employer created' : 'Not supplied' };
    return { key: `ashby:${j.id || j.jobUrl?.split('/').filter(Boolean).pop()}`, id: String(j.id || j.jobUrl?.split('/').filter(Boolean).pop() || ''), title: j.title, location: `${j.location || ''}${j.workplaceType ? ' · ' + j.workplaceType : ''}`, url: j.jobUrl, apply: j.applyUrl || j.jobUrl, text: [j.descriptionPlain || clean(j.descriptionHtml), j.compensation?.compensationTierSummary || ''].filter(Boolean).join('\n'), timestamp: stamp(j.publishedAt), timestampKind: 'Employer last published' };
  });
}
// These feeds can be windows into the board. Keep listing evidence separate
// from full descriptions, work-mode eligibility and original posting dates.
function workdayListings(board, xml) {
  const root = boardUrl('Workday', board).replace(/siteMap\.xml$/, 'job/');
  const links = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)];
  if (!/<urlset[ >]/.test(xml) || !/<\/urlset>\s*$/.test(xml) ||
      !links.length || links.length !== (xml.match(/<url>/g) || []).length) {
    throw new Error('Incomplete or empty Workday feed.');
  }
  const seen = new Set(), jobs = [];
  const label = part => decodeURIComponent(part).replace(/[-_]+/g, ' ').trim();
  const expected = new URL(root);
  let rejected = 0;
  for (const [,raw] of links) {
    try {
      // Workday sometimes emits a locale before the site and unescaped Unicode.
      // Validate the original path before URL normalization can erase traversal.
      const input = raw.replace(/&amp;/g, '&');
      if (!input.startsWith(expected.origin + '/') || /[?#\\\x00-\x1f\x7f]/.test(input))
        throw Error();
      const parts = input.slice(expected.origin.length + 1).split('/');
      if (/^[a-z]{2}-[A-Z]{2}$/.test(parts[0])) parts.shift();
      if (parts.shift() !== board.split(':')[1] || parts.shift() !== 'job' ||
          ![1,2].includes(parts.length)) throw Error();
      for (const part of parts) {
        const decoded = decodeURIComponent(part);
        if (!decoded.trim() || /^\.{1,2}$/.test(decoded) ||
            /[\/\\\x00-\x1f\x7f]|%[a-f\d]{2}/i.test(decoded)) throw Error();
      }
      const url = new URL(input).href;
      const slug = parts.pop(), split = slug.lastIndexOf('_'), id = slug.slice(split+1);
      if (split < 0 || !/^[a-zA-Z0-9.-]+$/.test(id)) throw Error();
      if (seen.has(id)) continue;
      seen.add(id);
      jobs.push({id, key:'wd:'+board.toLowerCase()+':'+id, title:label(slug.slice(0,split)) || id,
        location:label(parts[0] || ''), url, apply:url, text:'', timestamp:null, timestampKind:'Not supplied'});
    } catch {
      rejected++;
    }
  }
  if (!jobs.length) throw new Error('Invalid Workday listing URL or requisition.');
  if (rejected) jobs.rejectedListings = rejected;
  return jobs;
}
function usListings(board, data, offset) {
  if (data?.offset !== offset || !Number.isInteger(data.totalFound) || data.totalFound < 0 ||
      !Array.isArray(data.content)) throw new Error('Invalid SmartRecruiters page.');
  return data.content.map(j => {
    if (!/^[0-9]+$/.test(j.id || '') || !j.name || j.company?.identifier?.toLowerCase() !== board.toLowerCase()) {
      throw new Error('Invalid SmartRecruiters posting.');
    }
    const url = 'https://jobs.smartrecruiters.com/'+board+'/'+j.id;
    return {id:String(j.id), key:'sr:'+j.id, title:j.name, location:j.location?.fullLocation || '',
      url, apply:url, text:'', timestamp:stamp(j.releasedDate), timestampKind:j.releasedDate ? 'Employer last published' : 'Not supplied'};
  });
}
async function fetchBoard(provider, board, fetcher = fetch) {
  let url = boardUrl(provider, board), data, jobs = [], seen = new Set();
  if (provider === 'Clinch') return coursera.fetchCoursera(fetcher);
  const budget = AbortSignal.timeout(45000);
  for (let page = 0; page < 100; page++) {
    const response = await fetcher(url, { signal: AbortSignal.any([budget, AbortSignal.timeout(20000)]), redirect:'error', headers: { Accept: provider === 'Workday' ? 'application/xml' : 'application/json', 'User-Agent': 'Waypoint/2 (personal career research)' } });
    if (!response.ok) {
      const error = new Error(`Board returned HTTP ${response.status}.`);
      error.status = response.status;
      error.retryAfter = response.headers?.get?.('retry-after');
      throw error;
    }
    if (provider === 'Workday') return workdayListings(board, await response.text());
    data = await response.json();
    if (provider === 'SmartRecruiters') {
      const batch = usListings(board, data, jobs.length);
      for (const job of batch) {
        if (seen.has(job.id)) throw new Error('Repeated SmartRecruiters listing.');
        seen.add(job.id); jobs.push(job);
      }
      if (jobs.length === data.totalFound) return jobs;
      if (!batch.length || jobs.length > data.totalFound) throw new Error('Incomplete SmartRecruiters listing.');
      url = boardUrl(provider,board).replace('offset=0','offset='+jobs.length);
      continue;
    }
    const batch = normalize(provider, board, data);
    if (batch.some(j => !j.id || j.id === 'undefined' || j.id === 'null' || !j.title || !/^https:\/\//.test(j.url || ''))) throw new Error('Provider returned an invalid posting.');
    if (provider === 'Lever' && batch.length && batch.every(j => seen.has(j.id))) throw new Error('Board pagination repeated a page.');
    batch.forEach(j => seen.add(j.id)); jobs.push(...batch);
    if (provider === 'Greenhouse' && Number.isInteger(data.meta?.total) && data.meta.total !== jobs.length) throw new Error('Incomplete Greenhouse listing.');
    if (provider !== 'Lever' || batch.length < 100) return jobs;
    url = boardUrl(provider, board).replace('skip=0', `skip=${(page + 1) * 100}`);
  }
  throw new Error('Board pagination limit reached.');
}
// Broad candidate collection; qualification and final Fit belong to the research pass.
function candidate(title) {
  // Preserve the existing title families and exclusions. This is an
  // intentionally provisional title screen, not a Fit or eligibility decision.
  const original = String(title ?? '');
  if (/\b(intern|internship|counsel|attorney)\b/i.test(original)) return false;
  if (/\b(ai|artificial intelligence|transformation|pmo|portfolio|program manag(?:er|ement)|strategic initiatives|enterprise applications|business systems|digital services|operational excellence)\b/i.test(original)) return true;

  // Public ATS titles may use hyphens instead of spaces. Normalize the new
  // discovery families without changing the prior title screen.
  const normalized = original.replace(/[-‐‑‒–—]+/g, ' ').replace(/\s+/g, ' ').trim();
  const leadership = /\b(senior|sr|principal|manager|director|head|lead(?:er)?|supervisor|vp|vice president)\b/i;
  const adjacent = /\b(program planning|strategy execution|strategic planning|strategic product enablement|enterprise (?:product |technology |systems? |software |digital |applications? )?(?:implementation|delivery)|(?:process|continuous) improvement|operational effectiveness|organizational change|change manag(?:er|ement)|technology operations|business operations)\b/i;
  if (leadership.test(normalized) && adjacent.test(normalized)) return true;
  if (/\bproject management office\b/i.test(normalized)) return true;

  // Avoid admitting every generic project title across large feeds. A senior
  // delivery role or a relevant enterprise/business/technology context is
  // enough to warrant JD review; sector-specific qualifications come later.
  const project = /\bproject (?:manag(?:er|ement)|director|lead)\b/i;
  const relevantScope = /\b(enterprise|strategic|strategy|digital|technology|technical|it|information systems|implementation|healthcare|clinical|quality|business|process|improvement|operations|delivery)\b/i;
  const seniorScope = /\b(senior|sr|principal|director|head|supervisor|lead)\b/i;
  const unrelatedProject = /\b(construction|facilities|real estate|civil engineering)\b/i;
  return project.test(normalized) && (relevantScope.test(normalized) ||
    (seniorScope.test(normalized) && !unrelatedProject.test(normalized)));
}
function planCandidates(jobs, knownIds, inboxKeys) {
  if (knownIds == null) return []; // Honest baseline, no old jobs described as new.
  return jobs.filter(j => !knownIds.has(j.id) && !inboxKeys.has(j.key) && candidate(j.title));
}
module.exports = { fetchBoard, normalize, boardUrl, candidate, planCandidates };
