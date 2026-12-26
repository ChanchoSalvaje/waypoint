// netlify/functions/jobs.js
// ---------------------------------------------------------------------------
// Slice 1 — READ ONLY. This serverless function is the Airtable proxy.
// It holds the Airtable token server-side (from the AIRTABLE_TOKEN env var),
// fetches every record from the Opportunities table, maps each one into the
// shape index.html already knows how to render, and returns them as JSON.
//
// The token is NEVER sent to the browser. The browser only ever sees the
// mapped job data below. No create/update/delete happens here.
// ---------------------------------------------------------------------------

const BASE_ID = "appUQQ4gnT7UuFOOm";
const { dataFetch: fetch, serverToken } = require('./lib/data-backend');
const TABLE_ID = "tblWZyC4j4z12roVq";
const { responseError } = require('./lib/airtable-error');

// Exact live field IDs (confirmed against the Airtable schema, not assumed).
// We read by field ID so a rename in Airtable can't silently break the app.
const FIELDS = {
  company:        "flduaK4UtRwoU9WLu", // Company
  role:           "fldAGmW3YgUsHNbWe", // Role
  stage:          "fldE1YGHZdjiPIkiR", // Stage (singleSelect)
  fit:            "fldybh7PiN0armOSP", // Fit Score (number, read-only)
  stability:      "fldXwQ8D4XK1U8mH9",
  excitement:     "fldOzdAtFpCpi2GVU", // Excitement (number, editable 1–5)
  comp:           "fld4neoTZvK52G9l4", // Comp Range
  workMode:       "fldYTT2ylx7e87wo9", // Work Mode (singleSelect)
  nextAction:     "fldQjbPglCq07XJJD", // Next Action
  nextActionDate: "fldN1P81pvY2xNl4C", // Next Action Date (date)
  link:           "fldpNcqFRnN7zMzzO", // Link — the posting URL (where the role was seen)
  applyLink:      "fldOs9Wbffy1YrABV", // Apply Link (url) — the direct employer/ATS apply URL
  source:         "fldVtN8Rdj3b1yDML", // Source (singleSelect)
  pursue:         "fldk41nshQmCXHanE", // Pursue (checkbox) — queues the job for enrichment
  fitRead:        "fldQEgL4DABbkFEK5", // Fit Read — the scorer's plain-language rationale
  lane:           "fldJ3EenjUf7rN34u", // Lane (singleSelect) — which lane's ruler scored this row
  dateFound:      "fldsfSFJUdiVr4VFZ", // Date Found (dateTime) — drives Today's sort + "new today"
  prepBackground: "fldkmdiZ6NgeFVEp2", // Company Background & History
  prepEdge:       "fldwwUC9CLZ9WHIYA", // Edge Facts
  prepQuestions:  "fldTCQjStup2JH3VP", // Questions to Ask
  prepLikely:     "fldBAnSfhJ1f68Nky", // Likely Questions & Prep
  notes:          "fldXN9uz1ZcIFtsKm", // Notes
  decisionBrief: "fldsjbfXUrp0joC8W",
  recommendation: "fld9ZDzHBmaOeb76I",
  researchStatus: "fld32khMe5iDpBXI8",
  fitBasis: "fldDMX1K0E72fg1w9",
  employerPostedAt: "flddbR82rBFLUNFyw",
  firstSeenAt: "fldGoCjcgaTFOwY8U",
  lastVerifiedAt: "fldCN0veVVeod9mbJ",
  contactResearch: "fldKDQs5jnPKuk0wi",
  suggestedUpdate: "fld8E64v21aJookkK",
  contactReferral: "fldAPyNaARJe2UQpH",
  closeDate: "fld3rOnvqrwKEq3xD",
  outreach: "fldccYfWeLxYIUf0n",
  jobKey: "fldWUKCVM1A3tT71E",
};

// Turn one Airtable record into the job shape index.html renders.
function mapRecord(record) {
  const f = record.fields || {};
  return {
    id:             record.id,
    company:        f[FIELDS.company] || "",
    role:           f[FIELDS.role] || "",
    stage:          f[FIELDS.stage] || "",
    fit:            f[FIELDS.fit] ?? null,
    stability:      f[FIELDS.stability] || "",
    excitement:     f[FIELDS.excitement] ?? null,
    comp:           f[FIELDS.comp] || "",
    workMode:       f[FIELDS.workMode] || "",
    nextAction:     f[FIELDS.nextAction] || "",
    nextActionDate: f[FIELDS.nextActionDate] || "",
    link:           f[FIELDS.link] || "",
    // Apply Link and Link are DIFFERENT things and must stay separate: applyLink is
    // the employer/ATS apply path the enrichment run resolves; link is wherever the
    // posting was first seen. Never fall one back to the other — a missing apply URL
    // is information (it means "needs verification"), not something to paper over.
    applyLink:      f[FIELDS.applyLink] || "",
    source:         f[FIELDS.source] || "",
    pursue:         !!f[FIELDS.pursue],   // checkbox → boolean (unchecked comes back undefined)
    fitRead:        f[FIELDS.fitRead] || "",
    lane:           f[FIELDS.lane] || "",
    // Date Found comes back as a full ISO timestamp at UTC midnight. We keep only
    // the "YYYY-MM-DD" part so the client compares calendar dates and never has to
    // reason about a timezone shift.
    dateFound:      (f[FIELDS.dateFound] || "").slice(0, 10),
    prep: {
      background: f[FIELDS.prepBackground] || "",
      edge:       f[FIELDS.prepEdge] || "",
      questions:  f[FIELDS.prepQuestions] || "",
      likely:     f[FIELDS.prepLikely] || "",
    },
    notes: f[FIELDS.notes] || "",
    ...Object.fromEntries(["recommendation", "decisionBrief", "researchStatus", "fitBasis", "employerPostedAt", "firstSeenAt", "lastVerifiedAt", "contactResearch", "suggestedUpdate", "contactReferral", "closeDate", "outreach", "jobKey"].map(key => [key, f[FIELDS[key]] || ""])),
  };
}

// Optional read-only projection. Never block the main queue on a contact outage.
async function relationships(){
  try {
    const store=require('./lib/supabase-store');
    if(!store.enabled())return null;
    const {url,key}=store.config();
    const response=await globalThis.fetch(url+'/rest/v1/rpc/waypoint_relationships',{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:'{}',
      redirect:'error',signal:AbortSignal.timeout(5000)
    });
    if(!response.ok)return null;
    const data=await response.json();
    if(!Array.isArray(data?.links)||!Array.isArray(data?.events))return null;
    const project=(rows,keys)=>rows.map(r=>Object.fromEntries(keys.map(k=>[k,r[k]])));
    return {links:project(data.links,['id','state','touched','due']),
      events:project(data.events,['id','kind','day','review','mid','checked'])};
  }catch{return null;}
}
exports.relationships=relationships;
async function employerReviews(){
  try {
    const store=require('./lib/supabase-store');
    if(!store.enabled())return null;
    const {url,key}=store.config();
    const r=await globalThis.fetch(url+'/rest/v1/rpc/waypoint_employer_reviews',{
      method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:'{}',
      redirect:'error',signal:AbortSignal.timeout(3500)
    });
    if(!r.ok)return null;
    const rows=await r.json();
    const {project}=require('../../public/employers');
    if(!Array.isArray(rows))return null;
    return rows.map(row=>project(row)||Object.fromEntries(['id','job','role','company'].map(k=>[k,typeof row?.[k]==='string'?row[k]:''])));
  }catch{return null;}
}
exports.employerReviews=employerReviews;
exports.handler = async function (event = {}) {
  const token = serverToken();

  // Fail loudly (but safely) if the token isn't set. Its one home is the
  // Netlify site's environment variables; `netlify dev` injects it locally
  // when the variable includes the "Local development" context.
  if (!token) {
    return json(500, {
      error:
        "AIRTABLE_TOKEN is not set. Add it in Netlify > Site configuration > Environment variables (include the Local development context), then restart `netlify dev`.",
    });
  }

  try {
    const evidence=event.queryStringParameters?.active==='true'&&event.queryStringParameters?.relationships==='1'
      ?relationships():undefined;
    const reviews=evidence?employerReviews():undefined;
    const records = [];
    let offset;

    // Airtable returns up to 100 records per page; loop until no more pages.
    do {
      const url = new URL(
        `https://api.airtable.com/v0/${BASE_ID}/${TABLE_ID}`
      );
      url.searchParams.set("pageSize", "100");
      if (event.queryStringParameters?.active === "true") url.searchParams.set("filterByFormula", "{Stage}!='Closed'");
      url.searchParams.set("returnFieldsByFieldId", "true"); // key fields by ID
      if (offset) url.searchParams.set("offset", offset);

      const resp = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!resp.ok) {
        const error = await responseError(resp);
        return json(resp.status, { error: error.message, code: error.code });
      }

      const page = await resp.json();
      records.push(...(page.records || []));
      offset = page.offset;
    } while (offset);

    return json(200, { jobs: records.map(mapRecord), relationships:await evidence, employerReviews:await reviews, asOf: new Date().toISOString() });
  } catch (err) {
    return json(500, { error: "Unexpected error fetching Airtable data.", detail: String(err) });
  }
};

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  };
}

exports.mapRecord = mapRecord;
