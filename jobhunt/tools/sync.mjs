// Moves data between the app's database and a work folder.
//
//   node sync.mjs pull --work DIR --jobs FILE --settings FILE --answers FILE [--pool FILE]
//     Turns database exports (one JSON document per line) into state.json, profile.json,
//     prefs.json and bank.json.
//
//   node sync.mjs push --work DIR --out DIR
//     Turns results.jsonl and harvest.json into documents to load, plus batches.json, which lists
//     them in groups small enough for one database call each.
import fs from 'node:fs';
import path from 'node:path';
import { qKey } from './lib/answers.mjs';
import { roleKey, normUrl, isFocus, laneOf } from './lib/match.mjs';

const lines = (f) => (f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l)).filter((d) => d.id && d.data) : []);

export function pull({ jobs, settings, answers, pool = [] }) {
  const set = Object.fromEntries(settings.map((d) => [d.id, d.data]));
  const all = {};
  for (const { data } of answers) if (data.q && data.a) all[qKey(data.q)] = data.a;
  return {
    versions: Object.fromEntries(pool.map((d) => [`pool/${d.id}`, d.version])),
    state: { jobs: jobs.map((d) => ({ ...d.data, id: d.id, _v: d.version })) },
    profile: set.profile || null, prefs: set.preferences || {}, bank: { all, jobs: {} },
  };
}

const NEED = [['nation', /nationality/i], ['currentpay', /current|last (drawn|pay)|present ctc/i], ['pay', /pay|salary|rate|ctc|compensation/i], ['shifts', /night|shift|us hours|overlap/i], ['start', /start|notice|available from|availability date|date available|join/i], ['hours', /hours|availability|per week/i], ['equipment', /laptop|headset|internet|equipment|computer|power|phone running|device/i], ['dob', /birth|\bdob\b/i]];
export function needsOf(r) {
  const out = new Set();
  const b = r.blockers || [];
  if (b.some((x) => /captcha|bot|cloudflare/.test(x)) || /image check/.test(r.message || '')) out.add('captcha');
  if (b.includes('email_link')) return ['email'];
  if (b.some((x) => /login|account|email_code/.test(x))) out.add('account');
  for (const m of r.missing || []) {
    if (m.kind === 'hers') out.add('test');
    else if (m.kind === 'fact') out.add((NEED.find(([, re]) => re.test(m.need)) || ['other'])[0]);
    else out.add('other');
  }
  return [...out];
}

// The scorer writes about her; the app speaks to her.
const toYou = (t) => String(t || '').replace(/\bShe has\b/g, 'You have').replace(/\bshe has\b/g, 'you have').replace(/\bShe is\b/g, 'You are').replace(/\bShe\b/g, 'You').replace(/\bshe\b/g, 'you').replace(/\bHer\b/g, 'Your').replace(/\bher\b/g, 'your');

const clip = (t, n) => (t.length <= n ? t : `${t.slice(0, n).replace(/[\s,;]+\S*$/, '')}…`);

const STATUS = { lowpay: 'skipped', applied: 'applied', already: 'applied', unconfirmed: 'unconfirmed', fact: 'waiting', hers: 'ready', write: 'waiting', closed: null, error: null };
export function jobDoc(r, prev) {
  const status = STATUS[r.outcome];
  if (!status) return null;
  const needs = ['waiting', 'ready'].includes(status) ? (needsOf(r).length ? needsOf(r) : ['other']) : [];
  const asks = [...new Set((r.missing || []).map((m) => m.need))].slice(0, 6);
  const note = r.outcome === 'lowpay' ? 'Pays less than your minimum, so the assistant left it out.' : r.outcome === 'already' ? 'The site says you have already applied to this job.' : status === 'applied' ? `Sent. The site answered: “${r.confirmation}”`
    : status === 'unconfirmed' ? 'The form was sent, but the site never showed a confirmation. Check your email before applying again.'
      : (r.blockers || []).includes('email_link') ? `Almost done: ${r.company} emailed you a link. Click it to finish the application (check spam too).`
      : (r.blockers || []).includes('email_code') ? 'The site emails you a code after Submit, so this one has to be sent by you.'
        : (r.blockers || []).includes('unfinished') ? 'Mostly filled in, but this form has a few boxes the assistant can’t fill. Finish those and press Submit.'
        : needs.includes('captcha') ? 'The site asks for an “I’m not a robot” check, so this one has to be sent by you.'
          : `Waiting for: ${asks.join('; ') || 'a detail only you know'}`;
  const keep = prev ? (({ _v, id, ...x }) => x)(prev) : {};
  const d = {
    ...keep, title: r.title, company: r.company, url: r.url, applyUrl: r.formUrl || r.url, ats: r.ats, source: r.source || r.ats, location: r.location || '', employment: r.employment || '', pay: r.pay || '',
    posted: r.posted || '', fit: r.fit, category: r.category, level: r.level, why: toYou(r.why), gaps: toYou(r.gaps), status, needs, asks, nextStep: status === 'applied' ? '' : note,
    foundAt: prev?.foundAt || r.at, updatedAt: r.at, history: [...(prev?.history || []).slice(-20), { status, at: r.at, by: 'assistant', note }],
  };
  if (r.outcome === 'applied') Object.assign(d, { appliedAt: r.at, appliedBy: 'assistant', confirmation: r.confirmation });
  if (status === 'unconfirmed') d.appliedAt = r.at;
  return d;
}

export function packetOf(r) {
  const secret = /password|gender|race|ethnic|veteran|disab|^\W*(first|last|full|middle)? ?name\W*$|^\W*(e-?mail|phone|mobile|linkedin|city|state|country|zip|postal|\+\d+|clear)\b/i; // Private, or not worth repeating.
  const answers = (r.filled || []).filter((f) => f.type !== 'file' && f.type !== 'checkbox' && f.a && !secret.test(f.q)).map((f) => ({ q: String(f.q).slice(0, 300), a: String(f.a).slice(0, 3000) }));
  const cover = answers.find((f) => /cover ?letter/i.test(f.q));
  return { coverLetter: cover?.a || '', answers: answers.filter((f) => f !== cover).slice(0, 40) };
}

// The same advert often arrives from two sources. Keep one result per tracked job: the one that got furthest.
// Two adverts can lead to one form, so the form's own address is the best identity.
export const formKey = (r) => (r.formUrl ? normUrl(r.formUrl).replace(/\/(apply|application)\/?$/, '') : '');
const RANK = ['applied', 'already', 'unconfirmed', 'hers', 'fact', 'write'];
export function oneEach(results, idOf) {
  const best = new Map();
  const rank = (r) => (RANK.indexOf(r.outcome) + 1 || 99);
  for (const r of results) { const id = idOf(r), b = best.get(id); if (!b || rank(r) < rank(b)) best.set(id, r); }
  return [...best.values()];
}
export function poolDocs(matches, taken, limit = 200000) {
  const docs = [];
  let rows = []; let size = 0;
  const field = (m) => (laneOf(m) === 'other' ? 0 : isFocus(m) ? 2 : 1);
  // Her field first. Other office jobs are only there to browse, so weak ones are left out.
  for (const m of matches.map((m) => [field(m), m]).filter(([f, m]) => f || m.fit >= 60).sort(([f, a], [g, b]) => g - f || b.fit - a.fit).map(([, m]) => m)) {
    if (taken.has(m.id) || taken.has(normUrl(m.url)) || taken.has(roleKey(m.company, m.title))) continue;
    const row = [m.id, m.title.slice(0, 120), m.company.slice(0, 60), m.url, m.fit, m.category, m.level, (m.location || '').slice(0, 60), (m.pay || '').slice(0, 40), (m.posted || '').slice(0, 10), clip(toYou(m.why), 200), clip(toYou(m.gaps), 110), field(m)]; // Last: 2 Korean or interpreting, 1 other language work, 0 office jobs.
    const n = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (size + n > limit) { docs.push({ rows }); rows = []; size = 0; }
    rows.push(row); size += n;
  }
  if (rows.length) docs.push({ rows });
  return docs;
}

export function batchesOf(files, maxFiles = 50, maxBytes = 900000) {
  const out = []; let cur = []; let size = 0;
  for (const f of files) {
    if (cur.length && (cur.length >= maxFiles || size + f.bytes > maxBytes)) { out.push(cur); cur = []; size = 0; }
    cur.push(f); size += f.bytes;
  }
  if (cur.length) out.push(cur);
  return out;
}

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
if (process.argv[1]?.endsWith('sync.mjs')) {
  const work = arg('work');
  const file = (n) => path.join(work, n);
  if (process.argv[2] === 'pull') {
    const r = pull({ jobs: lines(arg('jobs')), settings: lines(arg('settings')), answers: lines(arg('answers')), pool: lines(arg('pool')) });
    if (!r.profile) throw new Error('No profile in the settings export. Read it again as the owner.');
    for (const k of ['state', 'profile', 'prefs', 'bank', 'versions']) fs.writeFileSync(file(`${k}.json`), JSON.stringify(r[k]));
    console.log(JSON.stringify({ jobs: r.state.jobs.length, answers: Object.keys(r.bank.all).length, prefs: Object.entries(r.prefs).filter(([, v]) => v).map(([k]) => k) }));
  } else if (process.argv[2] === 'push') {
    const out = path.resolve(arg('out')); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
    const state = JSON.parse(fs.readFileSync(file('state.json'), 'utf8')).jobs;
    const prev = new Map(state.map((j) => [j.id, j]));
    const byUrl = new Map(state.flatMap((j) => [j.applyUrl, j.url].filter(Boolean).map((u) => [normUrl(u), j])));
    const last = new Map();
    for (const l of fs.readFileSync(file('results.jsonl'), 'utf8').split('\n').filter(Boolean)) { const r = JSON.parse(l); if (!r.dry) last.set(r.id, r); }
    const { matches, scanned } = JSON.parse(fs.readFileSync(file('harvest.json'), 'utf8'));
    const files = []; const tally = {}; let n = 0; let open = 0;
    const put = (p, data, ifVersion) => { const fp = path.join(out, `${++n}.json`); const s = JSON.stringify(data); fs.writeFileSync(fp, s); files.push({ op: 'set', path: p, file_path: fp, ...(ifVersion ? { ifVersion } : {}), bytes: Buffer.byteLength(s) }); };
    const taken = new Set(state.flatMap((j) => [j.id, normUrl(j.url), normUrl(j.applyUrl || j.url), roleKey(j.company, j.title)]));
    const packs = {};
    const versions = fs.existsSync(file('versions.json')) ? JSON.parse(fs.readFileSync(file('versions.json'), 'utf8')) : {};
    const stamp = new Date().toISOString().slice(0, 16).replace(':', '');
    for (const r of oneEach([...last.values()], (r) => formKey(r) || (prev.get(r.id) || byUrl.get(normUrl(r.url)))?.id || r.id)) {
      const old = prev.get(r.id) || byUrl.get(normUrl(r.url)) || byUrl.get(formKey(r));
      const d = jobDoc(r, old);
      const field = laneOf(r) !== 'other';
      // An unsent job outside her field goes back to the browsing list instead of "Needs you".
      if (d && !old && !field && ['ready', 'waiting'].includes(d.status)) { tally.aside = (tally.aside || 0) + 1; continue; }
      if (d) d.lane = field ? 1 : 0;
      if (d && field && ['ready', 'waiting'].includes(d.status)) open++;
      tally[r.outcome] = (tally[r.outcome] || 0) + 1;
      taken.add(r.id); taken.add(normUrl(r.url));
      if (!d) continue;
      const id = old?.id || r.id;
      d.packet = `${stamp}-${Object.keys(packs).length >> 5}`;
      d.attempts = (old?.attempts || 0) + (r.prep ? 0 : 1);
      packs[id] = { doc: d.packet, body: packetOf(r) };
      put(`jobs/${id}`, d, old?._v);
    }
    // Her details and answers are kept apart from the tracker, in documents only an editor can open.
    const groups = {};
    for (const [id, p] of Object.entries(packs)) (groups[p.doc] ||= {})[id] = p.body;
    for (const [k, items] of Object.entries(groups)) put(`packets/${k}`, { items });
    const fresh = new Set();
    poolDocs(matches, taken).forEach((d, i) => { const p = `pool/${String(i).padStart(2, '0')}`; fresh.add(p); put(p, d, versions[p]); });
    const stale = Object.entries(versions).filter(([p]) => !fresh.has(p)).map(([p, v]) => ({ op: 'delete', path: p, ifVersion: v }));
    fs.writeFileSync(path.join(out, 'deletes.json'), JSON.stringify(stale));
    const at = new Date().toISOString();
    put(`runs/${at.replace(/[:.]/g, '-')}`, { at, applied: tally.applied || 0, unconfirmed: tally.unconfirmed || 0, found: matches.filter((m) => laneOf(m) !== 'other').length, foundAll: matches.length, scanned: scanned || 0, needsYou: open, tally });
    const batches = batchesOf(files).map((b) => b.map(({ bytes, ...f }) => f));
    fs.writeFileSync(path.join(out, 'batches.json'), JSON.stringify(batches));
    console.log(JSON.stringify({ tally, documents: files.length, calls: batches.length, deletes: stale.length, poolDocs: files.filter((f) => f.path.startsWith('pool/')).length, bytes: files.reduce((a, f) => a + f.bytes, 0) }));
  }
}
