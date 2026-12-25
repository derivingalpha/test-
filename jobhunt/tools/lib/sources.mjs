// Where postings come from. Each source returns normalised rows:
// {title, company, url, applyUrl, location, countries, employment, pay, posted, yearsMin, text, ats, source}
// Only public, key-free APIs are used, at a polite pace, with a neutral User-Agent.

export const UA = 'remote-job-search/2.0';

export const stripHtml = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/<(br|\/p|\/li|\/div|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getJson(url, f = globalThis.fetch, tries = 3) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(45000) }); }
    catch (e) { if (i + 1 >= tries) throw e; await sleep(1500 * (i + 1)); continue; }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && i + 1 < tries) {
      const wait = Number(res.headers?.get?.('retry-after')) || Number(res.headers?.get?.('x-ratelimit-reset')) || 5 * (i + 1);
      await sleep(Math.min(wait, 60) * 1000);
      continue;
    }
    throw new Error(`${res.status} ${url}`);
  }
}

// Public posting URL for a board id, per applicant tracking system. null = no direct page known.
export function postingUrl(source, ext) {
  const i = String(ext).indexOf(':');
  const org = String(ext).slice(0, i);
  const id = String(ext).slice(i + 1);
  if (!id) return null;
  switch (source) {
    case 'manatal': return `https://www.careers-page.com/${org}/job/${id}`;
    case 'workable': return `https://apply.workable.com/${org}/j/${id}/`;
    case 'lever': return `https://jobs.lever.co/${org}/${id}`;
    case 'greenhouse': return `https://job-boards.greenhouse.io/${org}/jobs/${id}`;
    case 'ashby': return `https://jobs.ashbyhq.com/${org}/${id}`;
    case 'smartrecruiters': return `https://jobs.smartrecruiters.com/${org}/${id}`;
    case 'zohorecruit': return `https://${org}/jobs/Careers/${id}`;
    case 'keka': return `https://${org}.keka.com/careers/jobdetails/${id}`;
    case 'freshteam': return `https://${org}.freshteam.com/jobs/${id}`;
    case 'dover': return `https://app.dover.com/apply/${org}/${id}`;
    case 'breezy': return `https://${org}.breezy.hr/p/${id}`;
    case 'bamboohr': return `https://${org}.bamboohr.com/careers/${id}`;
    case 'teamtailor': return `https://${org}/jobs/${id}`;
    case 'recruitee': return `https://${org}.recruitee.com/#${id}`;
    case 'jazzhr': return `https://${org}.applytojob.com/apply/${id}`;
    case 'gem': return `https://jobs.gem.com/${org}/${id}`;
    case 'rippling': return `https://ats.rippling.com/${org}/jobs/${id}`;
    case 'recruiterflow': return `https://recruiterflow.com/${org}/jobs/${id}`;
    case 'linkedin': return `https://www.linkedin.com/jobs/view/${id}`;
    case 'himalayas': return id.startsWith('http') ? id : null;
    default: return null;
  }
}

// Systems whose forms a browser can fill without an account.
export const DIRECT = new Set(['manatal', 'workable', 'lever', 'greenhouse', 'ashby', 'zohorecruit', 'breezy', 'recruitee', 'teamtailor', 'bamboohr', 'jazzhr', 'freshteam', 'keka', 'dover', 'rippling', 'gem', 'recruiterflow', 'smartrecruiters']);

const money = (e = {}) => {
  if (!e.salary_min && !e.salary_max) return '';
  const n = (x) => (x >= 1000 ? `${Math.round(x / 1000)}k` : String(x));
  const r = [e.salary_min, e.salary_max].filter(Boolean).map(n);
  return `${e.salary_currency || ''} ${[...new Set(r)].join('–')}${e.salary_period ? `/${e.salary_period}` : ''}`.trim();
};

export function fromFreehire(j) {
  const ext = j.external_id || '';
  const direct = postingUrl(j.source, ext);
  const e = j.enrichment || {};
  return {
    title: j.title, company: j.company, url: direct || `https://freehire.me/jobs/${j.public_slug}`,
    location: j.location || '', countries: j.countries || [], worldwide: (j.regions || []).includes('global'),
    employment: (j.employment_type || e.employment_type || '').replace('_', ' '), pay: money(e), posted: j.posted_at,
    yearsMin: Number.isFinite(e.experience_years_min) ? e.experience_years_min : null, lang: e.posting_language || '',
    text: stripHtml(j.description).slice(0, 6000), ats: DIRECT.has(j.source) ? j.source : 'board', source: j.source, stale: j.reality?.class === 'stale',
  };
}

// All freehire calls share one clock: 270 a minute, under the guest limit of 300.
let nextSlot = 0;
async function slot() {
  const now = Date.now();
  nextSlot = Math.max(now, nextSlot) + 222;
  await sleep(nextSlot - 222 - now);
}

// One filtered slice of the freehire catalogue. Pages can come back short, so only the total ends the loop.
export async function freehire(params, f, { max = 10000 } = {}) {
  const out = [];
  for (let offset = 0; offset < max; offset += 100) {
    await slot();
    const q = new URLSearchParams({ ...params, limit: '100', offset: String(offset), description_format: 'text' });
    const d = await getJson(`https://freehire.me/api/v1/agent/jobs/search?${q}`, f);
    const bad = [...(d.meta?.ignored_params || []), ...(d.meta?.ignored_values || [])];
    if (bad.length && offset === 0) throw new Error(`freehire ignored: ${JSON.stringify(bad)}`);
    const rows = d.data || [];
    out.push(...rows.map(fromFreehire));
    if (offset + 100 >= (d.meta?.total ?? 0)) break;
  }
  return out;
}

export async function himalayas(params, f, { maxPages = 40 } = {}) {
  const out = [];
  for (let p = 0; p < maxPages; p++) {
    const q = new URLSearchParams({ ...params, page: String(p + 1) });
    const d = await getJson(`https://himalayas.app/jobs/api/search?${q}`, f, 2);
    const rows = d.jobs || [];
    out.push(...rows.map((j) => ({
      title: j.title, company: j.companyName, url: j.guid || j.applicationLink, location: (j.locationRestrictions || []).join(', ') || 'Worldwide',
      countries: (j.locationRestrictions || []).some((x) => /india/i.test(x.name || x)) ? ['in'] : [], worldwide: !(j.locationRestrictions || []).length,
      employment: j.employmentType || '', pay: j.minSalary ? `${j.currency || ''} ${j.minSalary}–${j.maxSalary || ''}`.trim() : '', posted: j.pubDate ? new Date(Number(j.pubDate) * (Number(j.pubDate) < 1e12 ? 1000 : 1)).toISOString() : null,
      yearsMin: null, text: stripHtml(j.description || j.excerpt).slice(0, 6000), ats: 'board', source: 'himalayas',
    })));
    if (rows.length < 20 || out.length >= (d.totalCount || 0)) break;
    await sleep(700);
  }
  return out;
}

export const BOARDS = {
  async greenhouse(token, f) {
    const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`, f);
    return (d.jobs || []).map((j) => ({ company: j.company_name || token, title: j.title, url: j.absolute_url, location: j.location?.name || '', posted: j.updated_at, text: stripHtml(j.content).slice(0, 6000), ats: 'greenhouse', source: `greenhouse:${token}` }));
  },
  async lever(co, f) {
    const d = await getJson(`https://api.lever.co/v0/postings/${co}?mode=json`, f);
    return (Array.isArray(d) ? d : []).map((j) => ({ company: co, title: j.text, url: j.hostedUrl, location: [j.categories?.location, j.workplaceType].filter(Boolean).join(' · '), countries: j.country ? [j.country.toLowerCase()] : [],
      employment: j.categories?.commitment || '', posted: j.createdAt ? new Date(j.createdAt).toISOString() : null, text: `${j.descriptionPlain || ''}\n${(j.lists || []).map((l) => `${l.text}\n${stripHtml(l.content)}`).join('\n')}`.slice(0, 6000), ats: 'lever', source: `lever:${co}` }));
  },
  async ashby(org, f) {
    const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${org}?includeCompensation=true`, f);
    return (d.jobs || []).map((j) => ({ company: org, title: j.title, url: j.jobUrl, location: [j.location, j.isRemote ? 'Remote' : ''].filter(Boolean).join(' · '), employment: j.employmentType || '',
      pay: j.compensation?.compensationTierSummary || '', posted: j.publishedAt, text: (j.descriptionPlain || '').slice(0, 6000), ats: 'ashby', source: `ashby:${org}` }));
  },
  async remotive(_, f) {
    const d = await getJson('https://remotive.com/api/remote-jobs', f);
    return (d.jobs || []).map((j) => ({ company: j.company_name, title: j.title, url: j.url, location: j.candidate_required_location, worldwide: /world/i.test(j.candidate_required_location), employment: j.job_type, pay: j.salary, posted: j.publication_date, text: stripHtml(j.description).slice(0, 6000), ats: 'board', source: 'remotive' }));
  },
  async jobicy(tag, f) {
    const d = await getJson(`https://jobicy.com/api/v2/remote-jobs?count=100${tag ? `&${tag}` : ''}`, f);
    return (d.jobs || []).map((j) => ({ company: j.companyName, title: j.jobTitle, url: j.url, location: j.jobGeo, worldwide: /anywhere/i.test(j.jobGeo || ''), employment: [].concat(j.jobType || []).join(', '), posted: j.pubDate, text: stripHtml(j.jobDescription || j.jobExcerpt).slice(0, 6000), ats: 'board', source: 'jobicy' }));
  },
  async remoteok(_, f) {
    const d = await getJson('https://remoteok.com/api', f);
    return (Array.isArray(d) ? d.slice(1) : []).map((j) => ({ company: j.company, title: j.position, url: j.url, location: j.location || 'Worldwide', worldwide: !j.location, posted: j.date, text: stripHtml(j.description).slice(0, 6000), ats: 'board', source: 'remoteok' }));
  },
  async workingnomads(_, f) {
    const d = await getJson('https://www.workingnomads.com/api/exposed_jobs/', f);
    return (Array.isArray(d) ? d : []).map((j) => ({ company: j.company_name, title: j.title, url: j.url, location: j.location, worldwide: /anywhere/i.test(j.location || ''), posted: j.pub_date, text: stripHtml(j.description).slice(0, 6000), ats: 'board', source: 'workingnomads' }));
  },
};
