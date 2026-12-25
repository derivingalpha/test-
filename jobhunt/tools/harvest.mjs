#!/usr/bin/env node
// Sweeps every configured source, keeps roles open to her that use her skills, removes
// duplicates across sites, and writes one JSON file.
//
//   node harvest.mjs --work DIR [--sources sources.json] [--boards extra-boards.json] [--min 45] [--quick] [--rescore]
//
// Writes DIR/harvest.json: {at, scanned, matches: [...], dropped: {reason: n}, errors: [...]}.
// A source that fails is listed in `errors`; the rest carry on.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assess, jobId, normUrl, roleKey } from './lib/match.mjs';
import { BOARDS, freehire, himalayas } from './lib/sources.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function collect({ sources, quick = false, fetchImpl = globalThis.fetch, log = () => {} }) {
  const raw = [];
  const errors = [];
  const counts = {};
  const run = async (name, fn) => {
    try { const rows = await fn(); raw.push(...rows); counts[name] = (counts[name] || 0) + rows.length; log(`${name}: ${rows.length}`); }
    catch (e) { errors.push({ source: name, error: String(e.message || e).slice(0, 160) }); log(`${name}: FAILED ${String(e.message || e).slice(0, 100)}`); }
  };
  const recent = quick ? { posted_within_days: '4' } : {};
  // freehire caps one query at 10,000 rows, so the catalogue is read in slices, one at a time.
  const slices = (sources.freehire || []).map((p) => ({ name: `freehire ${new URLSearchParams(p)}`, p }));
  const chain = Promise.all(Array.from({ length: 5 }, async () => { while (slices.length) { const s = slices.shift(); await run(s.name, () => freehire({ ...s.p, ...recent }, fetchImpl)); } }));
  const him = (async () => { for (const p of sources.himalayas || []) await run(`himalayas ${new URLSearchParams(p)}`, () => himalayas(p, fetchImpl, { maxPages: quick ? 5 : 25 })); })();
  const tasks = [];
  for (const kind of Object.keys(BOARDS)) for (const item of [].concat(sources[kind] === true ? [null] : sources[kind] || [])) tasks.push([kind, item]);
  const pool = Promise.all(Array.from({ length: 6 }, async () => { while (tasks.length) { const [k, i] = tasks.shift(); await run(i ? `${k}:${i}` : k, () => BOARDS[k](i, fetchImpl)); } }));
  await Promise.all([chain, him, pool]);
  return { raw, counts, errors };
}

// Scores raw rows and merges copies of the same role.
export function shortlist(raw, { min = 45 } = {}) {
  const dropped = {};
  const byRole = new Map();
  const seenUrl = new Set();
  let unique = 0;
  for (const j of raw) {
    if (!j.title || !j.url) continue;
    const nu = normUrl(j.url);
    if (seenUrl.has(nu)) continue;
    seenUrl.add(nu);
    unique++;
    if (j.lang && j.lang !== 'en' && j.lang !== 'ko' && j.lang !== 'hi') { dropped['posting not in English'] = (dropped['posting not in English'] || 0) + 1; continue; }
    const a = assess(j);
    if (!a.ok || a.fit < min) { const r = a.ok ? 'low fit' : a.reason.replace(/^needs \d+\+ years$/, 'needs 6+ years').replace(/^needs (?!6|work)[a-z]+$/, 'needs another language').replace(/^based in .*/, 'based in another country'); dropped[r] = (dropped[r] || 0) + 1; continue; }
    const row = { id: jobId(j.company || '', j.title, j.url), title: j.title.trim(), company: (j.company || '').trim(), url: j.url, ats: j.ats, source: j.source, location: (j.location || '').slice(0, 80), employment: j.employment || '', pay: j.pay || '',
      posted: j.posted || null, stale: !!j.stale, fit: a.fit, category: a.category, why: a.why, gaps: a.gaps, level: a.eligibility.level, years: a.years, text: j.text };
    const k = roleKey(row.company, row.title);
    const prev = byRole.get(k);
    // Same role on two sites: keep the copy with a form the assistant can fill.
    const rank = (r) => (r.ats === 'board' ? 0 : 100) + r.fit / 100;
    if (!prev || rank(row) > rank(prev)) byRole.set(k, row);
  }
  const matches = [...byRole.values()].sort((a, b) => b.fit - a.fit);
  return { scanned: unique, matches, dropped };
}

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };

if (process.argv[1]?.endsWith('harvest.mjs')) {
  const work = arg('work', '.');
  const sources = JSON.parse(fs.readFileSync(arg('sources', path.join(here, 'sources.json')), 'utf8'));
  const extra = arg('boards') && fs.existsSync(arg('boards')) ? JSON.parse(fs.readFileSync(arg('boards'), 'utf8')) : {};
  for (const k of ['greenhouse', 'lever', 'ashby']) sources[k] = [...new Set([...(sources[k] || []), ...(extra[k] || [])])].filter((t) => !(extra.dead || []).includes(`${k}:${t}`));
  fs.mkdirSync(work, { recursive: true });
  const rawFile = path.join(work, 'raw.json');
  let got;
  if (arg('rescore', false)) got = JSON.parse(fs.readFileSync(rawFile, 'utf8'));
  else {
    got = await collect({ sources, quick: !!arg('quick', false), log: (m) => process.stderr.write(`${m}\n`) });
    fs.writeFileSync(rawFile, JSON.stringify(got));
  }
  const r = { at: new Date().toISOString(), counts: got.counts, errors: got.errors, ...shortlist(got.raw, { min: Number(arg('min', 45)) }) };
  fs.writeFileSync(path.join(work, 'harvest.json'), JSON.stringify(r));
  const by = (k) => r.matches.reduce((o, m) => ((o[m[k]] = (o[m[k]] || 0) + 1), o), {});
  console.log(JSON.stringify({ scanned: r.scanned, matches: r.matches.length, direct: r.matches.filter((m) => m.ats !== 'board').length, companies: new Set(r.matches.map((m) => m.company)).size, category: by('category'), ats: by('ats'), dropped: r.dropped, errors: r.errors }, null, 1));
}
