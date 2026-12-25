#!/usr/bin/env node
// Applies to many postings in one go.
//
//   node autopilot.mjs --work DIR [--max 200] [--minutes 45] [--conc 6] [--min-fit 55]
//                      [--ats manatal,workable] [--ids a,b] [--retry] [--dry] [--shots]
//
// Reads from DIR:  harvest.json (harvest.mjs), profile.json, prefs.json, cv.pdf, and optionally
//   state.json  {jobs: [...]}     what the tracker already holds (sync.mjs in)
//   bank.json   {all: {question: answer}, jobs: {jobId: {question: answer}}}
// Appends to DIR:  results.jsonl  one line per posting worked, with every answer given
// Writes to DIR:   questions.json questions still open, grouped, for the assistant to answer from her CV
//
// With --dry everything is filled in and nothing is sent.

import fs from 'node:fs';
import path from 'node:path';
import { launch, workPosting } from './apply.mjs';
import { qKey } from './lib/answers.mjs';
import { autoOk, companyKey, isAgency, normUrl, roleKey, laneOf } from './lib/match.mjs';
import { tooLow } from './lib/pay.mjs';

const DAY = 864e5;
// Systems that always stop automation with a CAPTCHA, a bot check, a login or a code sent to her email, plus plain job boards.
export const BY_HAND = new Set(['board', 'greenhouse', 'lever', 'workable', 'smartrecruiters', 'jazzhr', 'rippling', 'keka', 'zohorecruit', 'freshteam', 'workday', 'icims', 'taleo', 'successfactors']);
export const CAPS = { company: 3, agency: 5, days: 30 };

// What a stuck job is waiting for. Older entries only say it in words.
export function needsOfJob(j) {
  if (Array.isArray(j.needs) && j.needs.length) return j.needs;
  const t = String(j.nextStep || '').toLowerCase();
  const out = [['email', /link in (the|your) email|emailed you/], ['captcha', /captcha|robot|human|security check/], ['account', /account|sign in|log ?in|register|code/], ['test', /\btest|assessment|record|sample|video|voice/], ['currentpay', /current (pay|ctc|salary)/], ['pay', /rate|salary|pay\b|ctc/], ['hours', /hours/], ['start', /start date|notice|available from/], ['shifts', /night|shift/], ['equipment', /headset|laptop|equipment|internet/]].filter(([, re]) => re.test(t)).map(([k]) => k);
  return out.length ? out : ['other'];
}
const HAVE = { pay: (p) => p.rateUsd || p.salaryUsd || p.salaryInr, currentpay: (p) => p.currentCtc, start: (p) => p.availableFrom, hours: (p) => p.hoursPerWeek, shifts: (p) => p.nightShifts, equipment: (p) => p.equipment, dob: (p) => p.dob, nation: (p) => p.nationality };
export const unlocked = (j, prefs) => needsOfJob(j).every((n) => HAVE[n]?.(prefs));

// Systems whose forms can be filled in and read, but whose last step only she can do.
export const PREP = { greenhouse: 'email_code', lever: 'captcha', workable: 'captcha', jazzhr: 'captcha', rippling: 'captcha' };

// Chooses what to work on: highest fit first, never the same role twice, and a limit per
// company so no employer is flooded.
export function pickQueue({ matches, state = { jobs: [] }, results = [], prefs = {}, minFit = 55, max = 200, ats = null, ids = null, retry = false, prep = false, now = Date.now() }) {
  const doneRole = new Set();
  const doneUrl = new Set();
  const approved = [];
  const perCompany = new Map();
  const bump = (c) => perCompany.set(companyKey(c), (perCompany.get(companyKey(c)) || 0) + 1);
  const FINAL = new Set(['applied', 'unconfirmed', 'interview', 'offer', 'rejected', 'skipped', 'closed']); // Unconfirmed may have arrived, so it is never sent twice.
  for (const j of state.jobs || []) {
    if (['applied', 'unconfirmed', 'interview', 'offer', 'rejected'].includes(j.status) && (!j.appliedAt || now - new Date(j.appliedAt) < CAPS.days * DAY)) bump(j.company);
    if (j.status === 'approved') { approved.push({ ...j, approved: true }); continue; }
    // Refresh the answers she will paste, now that more of them are known.
    if (prep && ['ready', 'waiting'].includes(j.status) && PREP[j.ats] && laneOf(j) !== 'other') { approved.push({ ...j, url: j.applyUrl || j.url, approved: true }); continue; }
    // She has since saved the answer it was waiting for.
    if (['ready', 'waiting'].includes(j.status) && !BY_HAND.has(j.ats) && (j.attempts || 0) < 3 && unlocked(j, prefs) && laneOf(j) !== 'other' && !tooLow(j, prefs)) { approved.push({ ...j, url: j.applyUrl || j.url, approved: true }); continue; }
    if (FINAL.has(j.status) || (['ready', 'waiting'].includes(j.status) && !retry)) { doneRole.add(roleKey(j.company, j.title)); doneUrl.add(normUrl(j.applyUrl || j.url)); doneUrl.add(normUrl(j.url)); }
  }
  const again = new Set(['error', 'write', ...(retry ? ['fact', 'hers'] : [])]);
  const last = new Map();
  for (const r of results) last.set(r.id, r);
  for (const r of last.values()) {
    if (r.dry) continue;
    if (r.outcome === 'applied') bump(r.company);
    if (!again.has(r.outcome) || (r.outcome === 'error' && (r.tries || 1) >= 2)) { doneRole.add(roleKey(r.company, r.title)); doneUrl.add(normUrl(r.url)); }
  }
  const pool = [...approved.filter((j) => !prep || PREP[j.ats]), ...matches.filter((m) => (prep ? PREP[m.ats] : !BY_HAND.has(m.ats)) && autoOk(m, minFit) && !tooLow(m, prefs))].sort((a, b) => (b.approved ? 1 : 0) - (a.approved ? 1 : 0) || b.fit - a.fit);
  const queue = [];
  for (const m of pool) {
    if (ids ? !ids.includes(m.id) : false) continue;
    if (ats && !ats.includes(m.ats)) continue;
    if (doneRole.has(roleKey(m.company, m.title)) || doneUrl.has(normUrl(m.url))) continue;
    const cap = isAgency(m.company) ? CAPS.agency : CAPS.company;
    if (!m.approved && (perCompany.get(companyKey(m.company)) || 0) >= cap) continue;
    bump(m.company);
    doneRole.add(roleKey(m.company, m.title));
    queue.push(m);
    if (queue.length >= max) break;
  }
  // Spread one system's postings out instead of hitting it in a burst.
  const lanes = {};
  for (const m of queue) (lanes[m.ats] ||= []).push(m);
  const out = [];
  while (out.length < queue.length) for (const k of Object.keys(lanes)) if (lanes[k].length) out.push(lanes[k].shift());
  return out;
}

export function outcomeOf(r) {
  if (r.submitted) return 'applied';
  if (r.already) return 'already';
  if (!(r.filled || []).length && !(r.blockers || []).length && !(r.missing || []).length && !r.unconfirmed && !r.lost) return 'error'; // Nothing was filled: a sign-in page or an empty one.
  if ((r.blockers || []).includes('email_link')) return 'hers';
  const b = new Set(r.blockers);
  if (b.has('job_closed')) return 'closed';
  if (b.has('unreachable') || b.has('no_form_found')) return 'error';
  if (r.unconfirmed || r.lost) return 'unconfirmed'; // Submit was pressed; never press it twice.
  const kinds = new Set(r.missing.map((m) => m.kind));
  if (kinds.has('hers')) return 'hers';
  if (kinds.has('write')) return 'write';
  if (kinds.has('fact')) return 'fact';
  if (b.size) return 'hers';
  return 'error';
}

export async function autopilot({ work, max = 200, minutes = 45, conc = 6, minFit = 55, ats = null, ids = null, retry = false, dry = false, prep = false, shots = false, log = () => {} }) {
  const file = (n) => path.join(work, n);
  const read = (n, d) => (fs.existsSync(file(n)) ? JSON.parse(fs.readFileSync(file(n), 'utf8')) : d);
  const harvest = read('harvest.json', { matches: [] });
  const profile = read('profile.json');
  if (!profile?.email) throw new Error('profile.json is missing or has no email');
  const prefs = read('prefs.json', {});
  const bank = read('bank.json', { all: {}, jobs: {} });
  if (!fs.existsSync(file('cv.pdf'))) throw new Error('cv.pdf is missing');
  fs.mkdirSync(file('send'), { recursive: true });
  const resume = file(`send/${String(profile.name || 'My').replace(/[^\p{L}\p{N}]+/gu, '_')}_Resume.pdf`); // Employers see this name.
  fs.copyFileSync(file('cv.pdf'), resume);
  const results = fs.existsSync(file('results.jsonl')) ? fs.readFileSync(file('results.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const queue = pickQueue({ matches: harvest.matches, state: read('state.json', { jobs: [] }), results, prefs, minFit, max, ats, ids, retry, prep });
  const tries = {};
  for (const r of results) tries[r.id] = Math.max(tries[r.id] || 0, r.tries || 1);
  const stopAt = Date.now() + minutes * 60000;
  const tally = {};
  const total = queue.length;
  let n = 0;
  let browser = await launch();
  const work1 = async () => {
    while (queue.length && Date.now() < stopAt) {
      const m = queue.shift();
      const ctx = { profile, prefs, job: { id: m.id, title: m.title, company: m.company, category: m.category, location: m.location, level: m.level, pay: m.pay, employment: m.employment, ats: m.ats }, bank, files: { resume } };
      let r;
      try {
        if (!browser.isConnected()) browser = await launch();
        r = await Promise.race([
          workPosting(browser, m.applyUrl || m.url, ctx, { submit: !dry && !prep, deadline: Date.now() + 150000, shots: shots ? (fs.mkdirSync(file(`shots/${m.id}`), { recursive: true }), file(`shots/${m.id}`)) : null }),
          new Promise((_, j) => setTimeout(() => j(new Error('took longer than 4 minutes')), 240000)),
        ]);
      } catch (e) { r = { blockers: [], missing: [], failed: [], filled: [], lost: !dry && !prep && /longer than/.test(String(e)), message: String(e.message || e).split('\n')[0] }; }
      // Everything is filled in and ready for her last step.
      if (prep && !r.missing.length && !r.blockers.length && r.filled.length) r.blockers = [PREP[m.ats]];
      const outcome = dry && r.filled.length && r.formUrl && !r.blockers.length && !r.missing.length && !r.failed.some((f) => f.required) ? 'would_apply' : outcomeOf(r);
      const { text, ...meta } = m;
      const row = { ...meta, at: new Date().toISOString(), dry, ...(prep ? { prep: true } : {}), outcome, tries: (tries[m.id] || 0) + 1, formUrl: r.formUrl, confirmation: r.confirmation || '', replies: r.replies || [], message: r.message || '', blockers: r.blockers, missing: r.missing, failed: r.failed, filled: r.filled };
      if (dry) row.fields = (r.fields || []).map((f) => ({ l: f.label, t: f.type, r: f.required, o: (f.options || f.choices?.map((c) => c.label) || []).slice(0, 8) }));
      fs.appendFileSync(file('results.jsonl'), `${JSON.stringify(row)}\n`);
      results.push(row);
      tally[outcome] = (tally[outcome] || 0) + 1;
      n++;
      log(`${n}/${total} ${outcome.padEnd(11)} ${m.ats.padEnd(11)} ${m.title.slice(0, 48)} | ${m.company.slice(0, 24)} | ${(r.confirmation || r.message || r.blockers.join(',') || r.missing.map((x) => x.need).join('; ')).slice(0, 110)}`);
    }
  };
  await Promise.all(Array.from({ length: conc }, work1));
  await browser.close().catch(() => {});

  // Open questions the assistant can answer from her CV, most common first.
  const last = new Map();
  for (const r of results) last.set(r.id, r);
  const q = new Map();
  for (const r of last.values()) {
    if (r.outcome !== 'write') continue;
    for (const m of r.missing.filter((x) => x.kind === 'write')) {
      const k = qKey(m.label);
      if (!q.has(k)) q.set(k, { key: k, question: m.label, type: m.type, options: m.options, maxLength: m.maxLength, jobs: [] });
      q.get(k).jobs.push({ id: r.id, title: r.title, company: r.company, category: r.category });
    }
  }
  fs.writeFileSync(file('questions.json'), JSON.stringify([...q.values()].sort((a, b) => b.jobs.length - a.jobs.length), null, 1));
  return { worked: n, left: queue.length, tally, openQuestions: q.size };
}

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
if (process.argv[1]?.endsWith('autopilot.mjs')) {
  const list = (v) => (v ? String(v).split(',') : null);
  autopilot({ work: arg('work', '.'), max: Number(arg('max', 200)), minutes: Number(arg('minutes', 45)), conc: Number(arg('conc', 6)), minFit: Number(arg('min-fit', 55)), ats: list(arg('ats')), ids: list(arg('ids')), retry: !!arg('retry', false), dry: !!arg('dry', false), prep: !!arg('prep', false), shots: !!arg('shots', false), log: (m) => console.error(m) })
    .then((r) => { console.log(JSON.stringify(r)); process.exit(0); })
    .catch((e) => { console.error(e); process.exit(1); });
}
