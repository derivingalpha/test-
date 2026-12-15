#!/usr/bin/env node
/**
 * Institutional flows relay — run on GitHub's runners (NSE and NSDL refuse the tracker's host), output kept on the
 * `nse-flows` branch as flows.json, history accumulated run after run.
 *
 *  1. NSE: FII/FPI and DII buy / sell / net in the cash market, provisional, per trading day (NSE's own
 *     "FII & DII trading activity" list, https://www.nseindia.com/reports/fii-dii).
 *  2. NSDL: fortnightly sector-wise FPI investment — the Information Technology sector's net equity investment per
 *     fortnight and its assets under custody, plus the all-sector total (the reports on fpi.nsdl.co.in; INR crore and
 *     USD million as NSDL prints them).
 *
 *  3. Yahoo: the next earnings date of the global IT peers (ACN, CTSH, CAP.PA, IBM, EPAM, GLOB, DXC, KD, GIB).
 *
 *   node flows.mjs --prev prev.json --out flows.json [--fortnights 26]
 * Node 18+, no dependencies.
 */
import fs from 'fs';

const args = process.argv.slice(2);
const arg = (k, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args[i + 1] ?? '') : d; };
const OUT = arg('out', 'flows.json');
const PREV = arg('prev', OUT);
const FORTNIGHTS = Number(arg('fortnights', '26'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

async function get(url, headers = {}, ms = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: ctl.signal, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}

// ---------------- NSE FII / DII ----------------
const NSE_HOME = 'https://www.nseindia.com/reports/fii-dii';
const NSE_WARM = 'https://www.nseindia.com/companies-listing/corporate-filings-financial-results'; // the page the results relay warms up on
const NSE_API = 'https://www.nseindia.com/api/fiidiiTradeReact';
const num = v => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const nseDay = s => { const m = String(s || '').match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/); const i = m ? MON.indexOf(m[2].toLowerCase()) : -1; return m && i >= 0 ? `${m[3]}-${String(i + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };

/** NSE's list → { date, fii: {buy, sell, net}, dii: {...} } (₹ crore) */
export function readFiiDii(rows) {
  const out = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    const day = nseDay(r.date);
    if (!day) continue;
    const k = /dii/i.test(r.category || '') ? 'dii' : /fii|fpi/i.test(r.category || '') ? 'fii' : null;
    if (!k) continue;
    (out[day] ||= { date: day })[k] = { buy: num(r.buyValue), sell: num(r.sellValue), net: num(r.netValue) };
  }
  return Object.values(out);
}

async function nseFiiDii() {
  const log = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const t0 = Date.now();
    try {
      if (attempt) await sleep(30_000);
      const warm = [NSE_WARM, 'https://www.nseindia.com/', NSE_HOME][attempt];
      const home = await get(warm, { Accept: 'text/html,application/xhtml+xml' }, 45000);
      const raw = typeof home.headers.getSetCookie === 'function' ? home.headers.getSetCookie() : [];
      const cookie = raw.map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
      await home.arrayBuffer().catch(() => undefined);
      log.push(`warm ${attempt} HTTP ${home.status} ${Date.now() - t0}ms cookies ${raw.length}`);
      await sleep(2000);
      const t1 = Date.now();
      const res = await get(NSE_API, { Referer: NSE_HOME, Accept: 'application/json, text/plain, */*', 'X-Requested-With': 'XMLHttpRequest', Cookie: cookie }, 45000);
      const txt = await res.text();
      log.push(`api HTTP ${res.status} ${Date.now() - t1}ms ${txt.slice(0, 40).replace(/\s+/g, ' ')}`);
      if (!res.ok || !/^\s*[[{]/.test(txt)) continue;
      return { ok: true, status: res.status, days: readFiiDii(JSON.parse(txt)), log };
    } catch (e) { log.push(`attempt ${attempt}: ${String(e?.message || e).slice(0, 80)} after ${Date.now() - t0}ms`); }
  }
  return { ok: false, error: log.at(-1) || 'NSE refused', log, days: [] };
}


/** NSDL "Daily Trends in FPI Investments": the equity rows (stock exchange, primary market & others, sub-total) and
 *  the all-asset total for the reporting date, ₹ crore and US$ mn as printed ("(380.08)" = −380.08). */
export function readNsdlDaily(rows) {
  const n = v => { const t = String(v ?? '').replace(/,/g, '').trim(); const m = /^\((.*)\)$/.exec(t); const x = Number(m ? m[1] : t); return Number.isFinite(x) ? (m ? -x : x) : null; };
  const title = rows.find(r => r.length === 1 && /Daily Trends in FPI Investments on/i.test(r[0]));
  const dm = title && /on\s+(\d{1,2}-[A-Za-z]{3}-\d{4})/.exec(title[0]);
  const i = rows.findIndex(r => /^\d{1,2}-[A-Za-z]{3}-\d{4}$/.test(r[0] || '') && /^Equity$/i.test(r[1] || '') && /Stock Exchange/i.test(r[2] || ''));
  if (!dm || i < 0) return null;
  const date = nseDay(dm[1]);
  const se = rows[i], pm = rows[i + 1], st = rows[i + 2];
  const total = rows.find(r => /^Total$/i.test(r[0] || '') && r.length >= 5);
  const fx = /Rs\.?\s*([\d.]+)/.exec(se[7] || '');
  if (!date || !/Primary/i.test(pm?.[0] || '') || !/Sub-total/i.test(st?.[0] || '')) return null;
  return {
    date, fx: fx ? Number(fx[1]) : null,
    equity: { exchange: { buy: n(se[3]), sell: n(se[4]), net: n(se[5]), netUsd: n(se[6]) }, primary: { net: n(pm[3]), netUsd: n(pm[4]) }, net: n(st[3]), netUsd: n(st[4]) },
    total: total ? { net: n(total[3]), netUsd: n(total[4]) } : null,
  };
}

// ---------------- NSDL fortnightly sector-wise FPI ----------------
/** fortnight ends going back from `from`: the 15th and the last day of each month */
export function fortnightEnds(from, n) {
  const out = [];
  let y = from.getUTCFullYear(), m = from.getUTCMonth();
  const last = (yy, mm) => new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  let ends = [last(y, m), 15];
  while (out.length < n) {
    for (const d of ends) { const dt = new Date(Date.UTC(y, m, d)); if (dt <= from && out.length < n) out.push(dt); }
    m--; if (m < 0) { m = 11; y--; }
    ends = [last(y, m), 15];
  }
  return out;
}
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** NSDL has named the files several ways over the years: try them in turn */
export function nsdlUrls(d) {
  const day = String(d.getUTCDate()).padStart(2, '0'), y = d.getUTCFullYear(), mi = d.getUTCMonth();
  const m3 = MONTH_NAMES[mi].slice(0, 3), full = MONTH_NAMES[mi];
  const base = 'https://www.fpi.nsdl.co.in/web/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_';
  return [...new Set([`${m3}${day}${y}`, `${full}${day}${y}`, `${m3.toUpperCase()}${day}${y}`, `${m3}${Number(day)}${y}`])].map(s => `${base}${s}.html`);
}

const cellText = h => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
/**
 * One NSDL report → the IT sector's and the total's equity figures. The table has four blocks (AUC at the start, net
 * investment in each half, AUC at the end), each in INR crore then USD million, each with k columns whose first is
 * Equity (k = 3, 4 or 5 depending on the era: Equity, Debt[, Debt VRR][, Hybrid], Total).
 */
export function readNsdl(html) {
  const head = cellText((html.match(/Net Investment[^<]{0,60}/gi) || []).join(' | '));
  const periods = [...head.matchAll(/Net Investment\s+([A-Za-z]+ \d{1,2}\s*-\s*\d{1,2}, \d{4})/gi)].map(m => m[1].replace(/\s+/g, ' '));
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(r => [...r[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => cellText(c[1])));
  const pick = re => rows.find(r => r.some(c => re.test(c)) && r.filter(c => /^-?[\d,]+$/.test(c)).length >= 16);
  const parse = r => {
    if (!r) return null;
    const nums = r.filter(c => /^-?[\d,]+$/.test(c)).map(c => Number(c.replace(/,/g, '')));
    // a leading serial number is not a figure
    const vals = nums.length % 8 === 1 ? nums.slice(1) : nums;
    if (vals.length % 8) return null;
    const k = vals.length / 8, eq = b => vals[b * k];
    return { aucStartInr: eq(0), aucStartUsd: eq(1), net1Inr: eq(2), net1Usd: eq(3), net2Inr: eq(4), net2Usd: eq(5), aucEndInr: eq(6), aucEndUsd: eq(7) };
  };
  const itRow = pick(/^Information Technology$/i), totRow = pick(/^(Grand )?Total$/i);
  const it = parse(itRow), total = parse(totRow);
  return it ? { periods: [...new Set(periods)], it, total, raw: { it: itRow, total: totRow } } : null;
}

async function nsdl(ends, have) {
  const out = [], errors = [];
  for (const d of ends) {
    const key = d.toISOString().slice(0, 10);
    if (have.has(key)) continue;
    let got = null;
    for (const url of nsdlUrls(d)) {
      try {
        const res = await get(url, { Accept: 'text/html' }, 20000);
        if (!res.ok) { await res.arrayBuffer().catch(() => undefined); continue; }
        const r = readNsdl(await res.text());
        if (r) { got = { end: key, url, ...r }; break; }
      } catch (e) { errors.push(`${key}: ${String(e?.message || e).slice(0, 60)}`); }
      await sleep(400);
    }
    if (got) out.push(got); else errors.push(`${key}: no report`);
  }
  return { out, errors };
}

// ---------------- global peers' next earnings dates (the tracker's host gets no Yahoo crumb) ----------------
export const PEERS = ['ACN', 'CTSH', 'CAP.PA', 'IBM', 'EPAM', 'GLOB', 'DXC', 'KD', 'GIB'];
async function yahooEarnings(symbols) {
  const jar = new Map();
  const keep = r => { for (const c of r.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); } };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  try { keep(await get('https://fc.yahoo.com/', { Accept: 'text/html' }, 15000)); } catch { /* 404 still sets the cookie */ }
  const cr = await get('https://query2.finance.yahoo.com/v1/test/getcrumb', jar.size ? { Cookie: cookie() } : {}, 15000);
  const crumb = (await cr.text()).trim();
  if (!cr.ok || !crumb || crumb.length > 40 || /\s|</.test(crumb)) throw new Error(`crumb: HTTP ${cr.status}`);
  const fields = 'shortName,longName,earningsTimestamp,earningsTimestampStart,earningsTimestampEnd,earningsCallTimestampStart,isEarningsDateEstimate';
  const r = await get(`https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(','))}&fields=${fields}&crumb=${encodeURIComponent(crumb)}`, { Cookie: cookie(), Accept: 'application/json' }, 20000);
  if (!r.ok) throw new Error(`quote: HTTP ${r.status}`);
  const j = await r.json();
  const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return (j?.quoteResponse?.result || []).map(q => {
    const start = n(q.earningsTimestampStart) ?? n(q.earningsTimestamp);
    return start ? { y: q.symbol, name: q.shortName || q.longName || null, start: start * 1000, end: n(q.earningsTimestampEnd) ? q.earningsTimestampEnd * 1000 : null, call: n(q.earningsCallTimestampStart) ? q.earningsCallTimestampStart * 1000 : null, estimate: q.isEarningsDateEstimate === true } : null;
  }).filter(Boolean);
}

// ---------------- run ----------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const prev = fs.existsSync(PREV) ? JSON.parse(fs.readFileSync(PREV, 'utf8') || '{}') : {};
  const daily = new Map((prev.fiidii || []).map(d => [d.date, d]));
  const n = await nseFiiDii();
  for (const d of n.days) daily.set(d.date, d);
  const sector = new Map((prev.itSector || []).map(s => [s.end, s]));
  const ends = fortnightEnds(new Date(), FORTNIGHTS);
  // (the three latest fortnights are read again each run: NSDL posts late and occasionally revises)
  const have = new Set([...sector.keys()].filter(k => k < ends[Math.min(2, ends.length - 1)].toISOString().slice(0, 10)));
  const s = await nsdl(ends, have);
  for (const x of s.out) sector.set(x.end, x);
  // NSDL's daily FPI page: each day's FPI investment (custodian-confirmed, published the next day)
  const fpiDaily = new Map((prev.fpiDaily || []).map(d => [d.date, d]));
  let nsdlDaily = { ok: false, error: null };
  try {
    const r = await get('https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx', { Accept: 'text/html' }, 30000);
    const t = await r.text();
    const rows = [...t.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(x => [...x[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => cellText(c[1]))).filter(r => r.length);
    const d = readNsdlDaily(rows);
    if (d) { fpiDaily.set(d.date, d); nsdlDaily = { ok: true, date: d.date }; } else nsdlDaily = { ok: false, error: `HTTP ${r.status}: page not read` };
  } catch (e) { nsdlDaily = { ok: false, error: String(e?.message || e).slice(0, 120) }; }
  // next earnings dates of the global peers (Yahoo, as its own pages show them); the previous list is kept on a failure
  let peerEarnings = prev.peerEarnings || { rows: [] };
  try {
    const rows = await yahooEarnings(PEERS);
    peerEarnings = rows.length ? { at: new Date().toISOString(), source: 'Yahoo Finance quote (earnings date fields)', rows, error: null } : { ...peerEarnings, error: 'no dates returned' };
  } catch (e) { peerEarnings = { ...peerEarnings, error: String(e?.message || e).slice(0, 120) }; }
  const snap = {
    schema: 1, updatedAt: new Date().toISOString(),
    sources: { fiidii: NSE_HOME, nsdl: 'https://www.fpi.nsdl.co.in/web/Reports/Archive.aspx', nsdlDaily: 'https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx' },
    nse: { ok: n.ok, error: n.error || null, read: n.days.length, log: n.log || [] },
    nsdlRun: { read: s.out.length, errors: s.errors.slice(0, 20) },
    fiidii: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-500),
    nsdlDaily,
    fpiDaily: [...fpiDaily.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-500),
    itSector: [...sector.values()].sort((a, b) => a.end.localeCompare(b.end)).slice(-120),
    peerEarnings,
  };
  fs.writeFileSync(OUT, JSON.stringify(snap));
  console.log(JSON.stringify({ updatedAt: snap.updatedAt, nse: snap.nse, nsdl: snap.nsdlRun, days: snap.fiidii.length, fortnights: snap.itSector.length, peers: snap.peerEarnings.rows?.length || 0, peerError: snap.peerEarnings.error || null }));
}
