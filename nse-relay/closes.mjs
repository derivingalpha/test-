#!/usr/bin/env node
/**
 * Official index closes for the HSL IT tracker, as a cross-check of Yahoo Finance's daily bars — run on GitHub's
 * runners (FRED and NSE refuse the tracker's host). Output kept on the `official-closes` branch as closes.json,
 * merged run after run:
 *   - US indices: FRED (the index owners' daily closes: SP500, DJIA, NASDAQCOM, NASDAQ100, VIXCLS), else
 *     Nasdaq's own data for COMP and NDX, Cboe's VIX history file, and Stooq (an independent vendor) as the second
 *     opinion for the S&P 500 and the Dow;
 *   - NSE: Nifty 50, Nifty IT, Nifty Bank end-of-day closes (NSE's historical index data).
 * Keyed by the Yahoo symbol the tracker uses, dates as the exchange's own trading date (YYYY-MM-DD).
 *
 *   node closes.mjs --prev prev.json --out closes.json [--days 800]
 * Node 18+, no dependencies.
 */
import fs from 'fs';

const args = process.argv.slice(2);
const arg = (k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args[i + 1] ?? '') : d; };
const OUT = arg('out', 'closes.json');
const PREV = arg('prev', OUT);
const DAYS = Number(arg('days', '800'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const iso = d => d.toISOString().slice(0, 10);
async function get(url, headers = {}, ms = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: ctl.signal, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}

// each index: its sources in order (the first that answers wins); FRED (the index owners' closes) refuses some cloud
// runners, so Cboe's and Nasdaq's own index pages follow
const US = [
  ['^GSPC', 'S&P 500', [['fred', 'SP500'], ['stooq', '^spx']]],
  ['^DJI', 'Dow Jones Industrial Average', [['fred', 'DJIA'], ['stooq', '^dji']]],
  ['^IXIC', 'Nasdaq Composite', [['fred', 'NASDAQCOM'], ['nasdaq', 'COMP'], ['stooq', '^ndq']]],
  ['^NDX', 'Nasdaq-100', [['fred', 'NASDAQ100'], ['nasdaq', 'NDX'], ['stooq', '^ndx']]],
  ['^VIX', 'CBOE VIX', [['fred', 'VIXCLS'], ['cboecsv', 'VIX']]],
];
const NSE = [['^NSEI', 'NIFTY 50'], ['^CNXIT', 'NIFTY IT'], ['^NSEBANK', 'NIFTY BANK']];

// (plain requests only: a source that refuses one is skipped, not worked around)
async function fred(id, from) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${from}`;
  const r = await get(url, {}, 12000);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const out = {};
  for (const line of (await r.text()).split(/\r?\n/).slice(1)) {
    const [d, v] = line.split(',');
    const x = Number(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && v && v !== '.' && Number.isFinite(x) && x > 0) out[d] = x;
  }
  if (!Object.keys(out).length) throw new Error('no values');
  return { closes: out, label: `FRED ${id}`, url: `https://fred.stlouisfed.org/series/${id}` };
}
// Nasdaq's own historical index data (its Composite and Nasdaq-100)
async function nasdaq(sym, from) {
  const url = `https://api.nasdaq.com/api/quote/${sym}/historical?assetclass=index&fromdate=${from}&limit=9999&todate=${iso(new Date())}`;
  const r = await get(url, { Accept: 'application/json' }, 20000);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const out = {};
  for (const x of j?.data?.tradesTable?.rows || []) {
    const m = String(x.date || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); const v = Number(String(x.close || '').replace(/[$,]/g, ''));
    if (m && v > 0) out[`${m[3]}-${m[1]}-${m[2]}`] = v;
  }
  if (!Object.keys(out).length) throw new Error('no values');
  return { closes: out, label: `Nasdaq ${sym}`, url: `https://www.nasdaq.com/market-activity/index/${sym.toLowerCase()}/historical` };
}
// Cboe's own VIX history file
async function cboecsv(sym, from) {
  const url = `https://cdn.cboe.com/api/global/us_indices/daily_prices/${sym}_History.csv`;
  const r = await get(url, {}, 20000);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const out = {};
  for (const line of (await r.text()).split(/\r?\n/).slice(1)) {
    const p = line.split(','); const m = (p[0] || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); const v = Number(p[4]);
    if (m && v > 0) { const d = `${m[3]}-${m[1]}-${m[2]}`; if (d >= from) out[d] = v; }
  }
  if (!Object.keys(out).length) throw new Error('no values');
  return { closes: out, label: `Cboe ${sym} history`, url: 'https://www.cboe.com/tradable_products/vix/vix_historical_data/' };
}
// Stooq: an independent data vendor's daily closes (a second opinion where the index owner's file is out of reach)
async function stooq(sym, from) {
  const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(sym)}&d1=${from.replace(/-/g, '')}&d2=${iso(new Date()).replace(/-/g, '')}&i=d`;
  const r = await get(url, {}, 20000);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const out = {};
  for (const line of (await r.text()).split(/\r?\n/).slice(1)) {
    const p = line.split(','); const v = Number(p[4]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(p[0]) && v > 0) out[p[0]] = v;
  }
  if (!Object.keys(out).length) throw new Error('no values');
  return { closes: out, label: `Stooq ${sym}`, url: `https://stooq.com/q/d/?s=${encodeURIComponent(sym)}` };
}
const READ = { fred, nasdaq, cboecsv, stooq };

const MON = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
let nseCookie = '';
async function nseWarm() {
  const r = await get('https://www.nseindia.in/market-data/live-market-indices');
  nseCookie = (r.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).join('; ');
}
async function nse(name, from, to) {
  const out = {};
  const ddmmyyyy = d => `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
  // the API returns only the last ~70 sessions of the range asked: 60-day windows
  for (let a = new Date(from); a <= to; a = new Date(a.getTime() + 60 * 864e5)) {
    const b = new Date(Math.min(to.getTime(), a.getTime() + 59 * 864e5));
    const url = `https://www.nseindia.in/api/historicalOR/indicesHistory?indexType=${encodeURIComponent(name)}&from=${ddmmyyyy(a)}&to=${ddmmyyyy(b)}`;
    let j = null;
    for (let k = 0; k < 3 && !j; k++) {
      try {
        const r = await get(url, { Cookie: nseCookie, Referer: 'https://www.nseindia.in/' });
        const t = await r.text();
        if (!r.ok || t.trimStart().startsWith('<')) throw new Error(`HTTP ${r.status}`);
        j = JSON.parse(t);
      } catch (e) { if (k === 2) throw new Error(`${name}: ${e.message}`); await sleep(2000); await nseWarm(); }
    }
    for (const x of j?.data || []) {
      const m = String(x.EOD_TIMESTAMP || '').match(/^(\d{1,2})-([A-Z]{3})-(\d{4})$/i);
      const v = Number(x.EOD_CLOSE_INDEX_VAL);
      if (m && Number.isFinite(v) && v > 0) out[`${m[3]}-${MON[m[2].toUpperCase()]}-${m[1].padStart(2, '0')}`] = v;
    }
    await sleep(600);
  }
  if (!Object.keys(out).length) throw new Error(`${name}: no values`);
  return out;
}

const prev = (() => { try { return JSON.parse(fs.readFileSync(PREV, 'utf8')); } catch { return {}; } })();
const series = prev.series || {};
const errors = [];
const to = new Date(), from = new Date(Date.now() - DAYS * 864e5);
// after the first full read, a short window is enough (history is merged)
const since = y => (Object.keys(series[y]?.closes || {}).length > 200 ? new Date(Date.now() - 45 * 864e5) : from);
for (const [y, name, chain] of process.env.SKIP_US ? [] : US) {
  const tried = [];
  for (const [kind, id, mult] of chain) {
    try {
      const r = await READ[kind](id, iso(since(y)), mult);
      series[y] = { source: `${name} (${r.label})`, url: r.url, closes: { ...(series[y]?.closes || {}), ...r.closes } };
      console.log(`${y} ${r.label}: ${Object.keys(r.closes).length} closes, last ${Object.keys(r.closes).sort().pop()}`);
      tried.length = 0;
      break;
    } catch (e) { tried.push(`${kind} ${id}: ${e.name === 'AbortError' ? 'timed out' : e.message}`); }
    await sleep(400);
  }
  if (tried.length) errors.push(`${name}: ${tried.join('; ')}`);
}
try {
  await nseWarm();
  for (const [y, name] of NSE) {
    try {
      const c = await nse(name, since(y), to);
      series[y] = { source: `${name} (NSE end-of-day)`, url: 'https://www.nseindia.com/reports-indices-historical-index-data', closes: { ...(series[y]?.closes || {}), ...c } };
      console.log(`${y} ${name}: ${Object.keys(c).length} closes, last ${Object.keys(c).sort().pop()}`);
    } catch (e) { errors.push(`NSE ${e.message}`); }
  }
} catch (e) { errors.push(`NSE: ${e.message}`); }
// keep ~3 years
const cut = iso(new Date(Date.now() - 1100 * 864e5));
for (const s of Object.values(series)) for (const d of Object.keys(s.closes)) if (d < cut) delete s.closes[d];
fs.writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), errors, series }));
console.log(`closes.json: ${Object.keys(series).length} series${errors.length ? `; errors: ${errors.join(' | ')}` : ''}`);
if (!Object.keys(series).length) process.exit(1);
