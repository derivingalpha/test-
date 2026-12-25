// Pay arithmetic: what to quote, in the currency and period a form asks for, and which adverts
// pay less than she will accept. Her numbers come from preferences; nothing here is a fact about her.

export const FX = { USD: 1, INR: 92 }; // Rounded; quotes are rounded to match.
const HOURS = { hour: 1, day: 8, week: 40, month: 173, year: 2080 };
const num = (v) => { const m = String(v ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/); return m ? Number(m[0]) : null; };

// "INR 600k–1000k/year" → {cur, lo, hi, unit}. Anything without a clear currency and period is null.
export function parsePay(text) {
  const m = String(text || '').match(/^(USD|INR)\s([\d.,]+)(k?)(?:\s?[–-]\s?([\d.,]+)(k?))?\/(hour|day|week|month|year)$/i);
  if (!m) return null;
  const n = (v, k) => Number(v.replace(/,/g, '')) * (k ? 1000 : 1);
  const lo = n(m[2], m[3]);
  const hi = m[4] ? n(m[4], m[5]) : lo;
  const p = { cur: m[1].toUpperCase(), unit: m[6].toLowerCase(), lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
  const h = p.hi / HOURS[p.unit] / FX[p.cur];
  return h > 0.3 && h < 400 ? p : null; // "USD 9/year" is a typing error, not an offer.
}
export const hourlyUsd = (n, cur, unit) => n / HOURS[unit] / FX[cur];

export const floorOf = (prefs) => num(prefs?.minRateUsd);
// Full-time salaries in India have their own figures, in lakhs a year: "14-16" to ask for, "10" as the least.
const lakhs = (v) => (String(v || '').match(/\d+(\.\d+)?/g) || []).map((x) => Number(x) * 1e5);
const salaried = (cur, unit) => cur === 'INR' && (unit === 'month' || unit === 'year');
const yearly = (n, unit) => (unit === 'month' ? n * 12 : n);
// Is this much pay enough? null when she has given no minimum.
function enough(n, cur, unit, prefs, slack = 1) {
  const least = lakhs(prefs?.minSalaryLakh)[0];
  if (least && salaried(cur, unit)) return yearly(n, unit) >= least;
  const min = floorOf(prefs);
  return min ? hourlyUsd(n, cur, unit) >= min * slack : null;
}
// True only when the advert clearly pays under her minimum.
export function tooLow(job, prefs) {
  const p = parsePay(job.pay);
  return !!p && enough(p.hi, p.cur, p.unit, prefs, 0.95) === false;
}

const SPECIAL = new Set(['interpreting', 'translation', 'korean', 'localization']);
const nice = (n, unit) => { const s = unit === 'hour' ? (n < 100 ? 1 : 50) : n < 10000 ? 50 : n < 100000 ? 500 : n < 1e6 ? 5000 : 50000; return Math.round(n / s) * s; };

// Which currency and period does this question want?
export function unitsOf(label, job = {}) {
  const L = String(label || '').toLowerCase();
  const lakh = /\blpa\b|lakhs?/.test(L);
  const cur = /usd|\$|us dollar/.test(L) ? 'USD' : lakh || /\binr\b|₹|rupee|\bctc\b|local currency/.test(L) ? 'INR' : job.level === 'india' || (!job.level && /india/i.test(job.location || '')) ? 'INR' : 'USD';
  const unit = /hour|\bhr\b/.test(L) ? 'hour' : /month/.test(L) ? 'month' : /annual|annum|year|\bctc\b/.test(L) || lakh ? 'year' : null;
  return { cur, unit, lakh };
}

// Her usual rate for Korean work, a middle figure for general work, always inside the advertised
// range and never under her minimum.
export function quote(label, job, prefs, unitWanted) {
  const top = num(prefs?.rateUsd);
  const min = floorOf(prefs) || 0;
  if (!top) return null;
  const { cur, unit: asked, lakh } = unitsOf(label, job);
  const unit = unitWanted || asked || (cur === 'INR' ? 'year' : 'hour');
  const p = parsePay(job?.pay);
  const want = lakhs(prefs.salaryLakh);
  if (want.length && salaried(cur, unit)) {
    const [lo, hi = lo] = want;
    const per = unit === 'month' ? 12 : 1;
    const ad = p && [p.lo, p.hi].map((x) => (salaried(p.cur, p.unit) ? yearly(x, p.unit) : hourlyUsd(x, p.cur, p.unit) * HOURS.year * FX.INR));
    let y = (lo + hi) / 2;
    if (ad) y = Math.max(lakhs(prefs.minSalaryLakh)[0] || 0, Math.min(ad[1], Math.max(y, ad[0])));
    const n = nice(y / per, unit);
    const inr = (x) => (per === 12 ? Math.round(x / per / 5000) * 5000 : Math.round(x)).toLocaleString('en-IN');
    const range = lo !== hi && y === (lo + hi) / 2;
    const text = lakh ? `${range ? `${lo / 1e5}–${hi / 1e5}` : Math.round(y / 1e4) / 10} LPA, negotiable` : `INR ${range ? `${inr(lo)}–${inr(hi)}` : inr(n * per)} per ${unit}, negotiable`;
    return { n, cur, unit, lakh, short: lakh ? String(Math.round(y / 1e4) / 10) : String(n), text };
  }
  // Without a salary figure, Indian salaries are quoted at her minimum: full-time work there is rarely priced like a contract.
  let h = cur === 'INR' && unit !== 'hour' ? (min || Math.min(top, 10)) * 1.045 : SPECIAL.has(job?.category) ? top : Math.max(min, Math.min(top, num(prefs.generalRateUsd) || 10));
  if (p) h = Math.max(min, Math.min(hourlyUsd(p.hi, p.cur, p.unit), Math.max(h, hourlyUsd(p.lo, p.cur, p.unit))));
  const n = nice(h * HOURS[unit] * FX[cur], unit);
  const shown = cur === 'INR' ? n.toLocaleString('en-IN') : n.toLocaleString('en-US');
  return { n, cur, unit, lakh, short: lakh ? String(Math.round(n / 1e4) / 10) : String(n), text: lakh ? `${Math.round(n / 1e4) / 10} LPA, negotiable` : `${cur} ${shown} per ${unit}, negotiable` };
}

// "Is $11.50 an hour fine?" Yes when it clears her minimum, null when the figure isn't clear.
export function offerOk(label, job, prefs) {
  if (!floorOf(prefs) && !prefs?.minSalaryLakh) return null;
  const L = String(label || '').replace(/,/g, '');
  const m = L.match(/(\$|usd|₹|rs\.?|inr)?\s?(\d+(?:\.\d+)?)\s?(k|lpa|lakhs?)?/i);
  let ok = null;
  if (m && (m[1] || m[3])) {
    const cur = /₹|rs|inr/i.test(m[1] || '') || /lpa|lakh/i.test(m[3] || '') ? 'INR' : 'USD';
    const n = Number(m[2]) * (/^k$/i.test(m[3] || '') ? 1000 : /lpa|lakh/i.test(m[3] || '') ? 1e5 : 1);
    const unit = /hour|\bhr\b/i.test(L) ? 'hour' : /month/i.test(L) ? 'month' : /year|annual|annum|lpa|lakh/i.test(L) ? 'year' : null;
    if (unit) ok = enough(n, cur, unit, prefs);
  } else {
    const p = parsePay(job?.pay);
    if (p) ok = enough(p.lo, p.cur, p.unit, prefs);
  }
  return ok;
}
