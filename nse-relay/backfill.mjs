#!/usr/bin/env node
/**
 * One-off backfill of NSE's per-symbol announcements list for a date range (the list nseindia.com shows under
 * Corporate Filings › Announcements), for the symbols in symbols.txt — the filings the tracker missed while its live
 * state was being lost. Read week by week, politely (one request at a time, 1.5 s apart, a fresh cookie if refused).
 *
 *   node backfill.mjs --from 2026-10-01 --to 2026-12-15 --out backfill.json
 * Node 18+, no dependencies. Rows keep NSE's field names (symbol, an_dt, sort_date, sm_name, desc, attchmntText,
 * attchmntFile), the shape the tracker's database build reads.
 */
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
const arg = (k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args[i + 1] ?? '') : d; };
const OUT = arg('out', 'backfill.json');
const FROM = arg('from'), TO = arg('to');
if (!/^\d{4}-\d{2}-\d{2}$/.test(FROM) || !/^\d{4}-\d{2}-\d{2}$/.test(TO)) { console.error('--from / --to YYYY-MM-DD'); process.exit(2); }
const DIR = path.dirname(new URL(import.meta.url).pathname);
const SYMBOLS = (arg('symbols') ? arg('symbols').split(',') : fs.readFileSync(path.join(DIR, 'symbols.txt'), 'utf8').split(/\s+/)).map(s => s.trim()).filter(Boolean);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const HOME = 'https://www.nseindia.com/companies-listing/corporate-filings-announcements';
const API = 'https://www.nseindia.com/api/corporate-announcements';
const sleep = ms => new Promise(r => setTimeout(r, ms));
// the whole exchange (headers and body) inside one timeout: a body that stalls must not hang the run
async function get(url, headers = {}, ms = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: ctl.signal, redirect: 'follow' });
    const body = await res.text();
    return { ok: res.ok, status: res.status, body, cookies: typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [] };
  } finally { clearTimeout(t); }
}
let cookie = '';
// diagnostics (--probe): how NSE answers one request — headers time, status, type, body size and time
if (args.includes('--probe')) {
  const t0 = Date.now();
  for (const u of ['https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml']) { try { const r = await get(u, { Accept: 'application/rss+xml, application/xml, text/xml, */*' }); console.log(`rss ${r.status} ${r.body.length}B ${Date.now() - t0}ms`); } catch (e) { console.log('rss', e.message); } }
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 30000);
  try {
    const h = await fetch(HOME, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' }, signal: ctl.signal, redirect: 'follow' });
    const ck = (h.headers.getSetCookie?.() || []).map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
    console.log(`home ${h.status} cookies=${ck.split(';').length} ${Date.now() - t0}ms`);
    const t1 = Date.now();
    const r = await fetch(`${API}?index=equities&symbol=${SYMBOLS[0]}&from_date=${dmyP(FROM)}&to_date=${dmyP(TO)}`, { headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9', Referer: HOME, Cookie: ck }, signal: ctl.signal, redirect: 'follow' });
    console.log(`api headers ${r.status} ${r.headers.get('content-type')} len=${r.headers.get('content-length')} enc=${r.headers.get('content-encoding')} te=${r.headers.get('transfer-encoding')} ${Date.now() - t1}ms`);
    const b = await r.text();
    console.log(`api body ${b.length}B ${Date.now() - t1}ms: ${b.slice(0, 160).replace(/\s+/g, ' ')}`);
  } catch (e) { console.log('probe error', e.message); } finally { clearTimeout(tm); }
  process.exit(0);
}
function dmyP(d) { return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`; }
async function warm() {
  const home = await get(HOME, { Accept: 'text/html,application/xhtml+xml' });
  cookie = home.cookies.map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
  console.log(`warm: HTTP ${home.status}, ${home.cookies.length} cookies`);
}
// month windows inside [FROM, TO]
const dmy = d => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
// 7-day windows, the span the live relay's hourly catch-up reads (longer spans go unanswered from GitHub's runners)
const DAYS = Number(arg('days', '7'));
const windows = [];
for (let a = FROM; a <= TO;) {
  const end = new Date(Date.parse(a) + (DAYS - 1) * 86400000).toISOString().slice(0, 10);
  const b = end < TO ? end : TO;
  windows.push([a, b]);
  a = new Date(Date.parse(b) + 86400000).toISOString().slice(0, 10);
}
await warm().catch(e => console.log(`warm failed: ${e?.message || e}`));
// resumable: windows already read in an earlier run (--prev) are kept and not asked again
const PREVF = arg('prev');
const prev = PREVF && fs.existsSync(PREVF) ? JSON.parse(fs.readFileSync(PREVF, 'utf8') || '{}') : {};
const done = new Set((prev.log || []).filter(l => l.n !== null).map(l => `${l.sym}|${l.from}|${l.to}`));
const rows = prev.rows || []; // only windows that answered are ever written
const log = (prev.log || []).filter(l => l.n !== null);
let strikes = 0;
console.log(`resuming: ${done.size} windows held, ${rows.length} rows`);
outer: for (const sym of SYMBOLS) {
  for (const [a, b] of windows) {
    if (done.has(`${sym}|${a}|${b}`)) continue;
    // NSE stops answering GitHub's runners for spells: after 4 windows in a row with no answer, stop and publish
    if (strikes >= 4) { console.log('NSE not answering: stopping, the next run resumes'); break outer; }
    let got = null, err = '';
    for (let attempt = 0; attempt < 2 && !got; attempt++) {
      try {
        const res = await get(`${API}?index=equities&symbol=${encodeURIComponent(sym)}&from_date=${dmy(a)}&to_date=${dmy(b)}`, { Referer: HOME, Accept: 'application/json, text/plain, */*', Cookie: cookie });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = JSON.parse(res.body);
        got = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
      } catch (e) { err = String(e?.message || e).slice(0, 80); await sleep(4000); await warm().catch(() => undefined); }
    }
    if (got) for (const r of got) rows.push({ symbol: sym, an_dt: r.an_dt || '', sort_date: r.sort_date || '', sm_name: r.sm_name || '', desc: r.desc || '', attchmntText: String(r.attchmntText || ''), attchmntFile: r.attchmntFile || '' });
    strikes = got ? 0 : strikes + 1;
    if (got) log.push({ sym, from: a, to: b, n: got.length, error: null });
    console.log(`${sym} ${a}..${b}: ${got ? got.length : 'failed ' + err}`);
    await sleep(1200);
  }
  // written after every symbol, so a run cut short still publishes what it read
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), from: FROM, to: TO, symbols: SYMBOLS.length, partial: true, rows, log }));
}
const want = SYMBOLS.length * windows.length, have = log.length, read = have - done.size;
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), from: FROM, to: TO, symbols: SYMBOLS.length, complete: have === want, windows: { want, have, read }, rows, log }));
console.log(JSON.stringify({ rows: rows.length, windows: `${have}/${want}`, readNow: read, complete: have === want }));
