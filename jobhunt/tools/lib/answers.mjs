// Answers application questions from the applicant's real profile and preferences.
//
//   answerField(field, ctx) -> { v }            an answer, true to her CV
//                              { skip: true }   optional and nothing useful to say
//                              { need, kind }   required, but no fact covers it
// kind: "fact"     only she can say (pay, dates, shifts, equipment)
//       "write"    can be written from her CV by the assistant (goes to questions.json)
//       "hers"     a test, sample or recording that must be her own work
//
// Nothing here invents experience. Years are counted from the dated jobs on her CV.

import { bestMatch, norm } from './forms.mjs';
import { offerOk, quote, unitsOf } from './pay.mjs';

// Tools employers name in yes/no questions.
const lc = (s) => String(s ?? '').toLowerCase();
const TOOLS = ['zoom', 'microsoft teams', 'google meet', 'webex', 'google docs', 'google sheets', 'slack', 'trello', 'asana', 'notion', 'jira', 'clickup', 'monday\\.com', 'chatgpt', 'gemini', 'claude', 'papago', 'deepl', 'trados', 'memoq', 'smartcat', 'canva', 'hubspot', 'zoho', 'salesforce', 'zendesk', 'freshdesk', 'tally', 'quickbooks', 'excel', 'powerpoint'];

const DECLINE = ['Decline to self-identify', 'I do not wish to answer', "I don't wish to answer", 'Prefer not to say', 'Prefer not to disclose', 'Prefer not to answer', "Don't want to disclose", 'Decline to answer', 'Decline', 'I prefer not to say', 'Not specified', 'Choose not to disclose', 'Rather not say'];
const JOB_BOARD = ['Job board', 'Job boards', 'Online job board', 'Other job board', 'Job portal', 'Job site', 'Jobboard', 'Online search', 'Internet search', 'Web search', 'Search engine', 'Internet', 'Online', 'Company website', 'Careers page', 'Career page', 'Website', 'Other', 'Others'];
const ONE_YEAR_ELSEWHERE = ['US', 'usa|u\\.s\\.a?|united states|america', 'uk|united kingdom|britain|england', 'canada', 'eu|european union|europe|eea|schengen', 'australia', 'singapore', 'uae|dubai|emirates', 'philippines', 'korea', 'japan', 'germany', 'ireland', 'netherlands', 'poland', 'mexico', 'brazil', 'south africa', 'new zealand'];
const reElsewhere = new RegExp(`\\b(${ONE_YEAR_ELSEWHERE.slice(1).join('|')})\\b`, 'i');

// "2" -> the option whose range holds 2 ("1-3 years", "2+", "0 to 2").
export function pickRange(options, n) {
  let best = null;
  for (const o of options || []) {
    const t = norm(o).replace(/,/g, '');
    const m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to|and)\s*(\d+(?:\.\d+)?)/);
    let lo; let hi;
    const both = t.match(/(?:more than|over|at least)\s*(\d+)\D+(?:less than|under)\s*(\d+)/);
    if (both) { lo = +both[1]; hi = +both[2] - 0.01; }
    else if (m) { lo = +m[1]; hi = +m[2]; if (/month/.test(t) && !/year/.test(t)) { lo /= 12; hi /= 12; } }
    else if (/(less than|under|below|up to|<)\s*(\d+)/.test(t)) { lo = 0; hi = +t.match(/(\d+)/)[1] - 0.01; }
    else if (/(more than|over|above|>)\s*(\d+)/.test(t)) { lo = +t.match(/(\d+)/)[1] + 0.01; hi = 99; }
    else if (/(\d+)\s*(\+|or more|plus|and above|years? and more)/.test(t)) { lo = +t.match(/(\d+)/)[1]; hi = 99; }
    else if (/^\s*(\d+)\b/.test(t)) { lo = hi = +t.match(/(\d+)/)[1]; }
    else continue;
    if (n >= lo && n <= hi && (!best || hi - lo < best.w)) best = { o, w: hi - lo };
  }
  return best?.o || null;
}

// Her wording and facts live in the private profile (settings/profile, field "writing"), never in
// this file, because the repository is public. Shape:
//   first, honest: { category: sentence }   body: { category: [paragraph, …] }   bio: string
//   facts: { company, title, until, latest, schools[], fields[], studyFrom, studyTo, study, gpa, gpaText, degree, skills, area, cities[] }
const EMPTY = { first: {}, body: {}, honest: {}, bio: '', facts: {} };
const voice = (p) => ({ ...EMPTY, ...(p?.writing || {}) });
const catOf = (w, job) => (w.body[job.category] ? job.category : 'operations');

const tidyTitle = (t) => {
  const s = String(t || '').replace(/&amp;/g, '&').replace(/^\s*\([A-Z]{1,4}\)\s+/, '').replace(/^(#?[A-Z]*-?[A-Z]{2,4}-?[0-9A-F]{3,}|#\d+)\s*[|:-]?\s*/, '').replace(/^PHL\s*-\s*/, '');
  const c = cut(s);
  return c === c.toUpperCase() && c.length > 6 ? c.toLowerCase().replace(/(^|[\s/-])\p{L}/gu, (x) => x.toUpperCase()) : c;
};
const cut = (t) => String(t || '').replace(/\s*[|(\[].*$/, '').replace(/\s+[-–—]\s+(remote|india|work from home|wfh|contract|freelance).*$/i, '').replace(/^[A-Z]{2,}-[\w]+\s*/, '').trim() || String(t || '').trim();

export function coverLetter(job, profile) {
  const w = voice(profile);
  const cat = catOf(w, job);
  const body = w.body[cat] || [];
  const role = tidyTitle(job.title);
  const at = job.company && !/confidential|^job template/i.test(job.company) ? ` at ${job.company.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim()}` : '';
  return ['Dear Hiring Team,', `I am applying for the ${role} role${at}. ${w.first[cat] || ''}`.trim(), body.slice(0, 2).join(' '), [body[2], w.honest[cat]].filter(Boolean).join(' '),
    w.tools?.[cat] || w.tools?.other || '',
    `I work remotely from ${[profile.city, profile.country].filter(Boolean).join(', ')}, and I am open to full-time, part-time, contract and freelance work. Thank you for reading my application. I would be glad to talk about how I can help.`,
    `Kind regards,\n${profile.name}`].filter(Boolean).join('\n\n');
}
const pitch = (job, p) => { const w = voice(p); const cat = catOf(w, job); return [w.first[cat], ...(w.body[cat] || []).slice(0, 2), w.honest[cat]].filter(Boolean).join(' '); };

const clip = (s, max) => {
  if (!max || s.length <= max) return s;
  const cut = s.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  return stop > max * 0.4 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, '');
};

export const qKey = (label) => norm(label).replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);

function pick(f, ctx) {
  const { profile: p, prefs = {}, job = {}, bank = {}, files = {} } = ctx;
  const L = norm(f.label);
  const opts = f.options || f.choices?.map((c) => c.label) || null;
  const closed = ['select', 'radio', 'buttons', 'checkboxes', 'combobox'].includes(f.type);
  const long = f.type === 'textarea';
  const ok = (v) => { const x = Array.isArray(v) && !closed ? v[0] : v; return x === undefined || x === null || x === '' ? null : { v: x }; };
  // An answer to a closed question only counts if one of the listed options matches it.
  const fit = (v) => {
    if (!closed || !opts?.length) return ok(v);
    const w = (Array.isArray(v) ? v : [v]).filter((x) => x !== undefined && x !== '');
    if (f.type === 'checkboxes') { const hit = w.filter((x) => bestMatch(x, opts)); return hit.length ? { v: hit } : null; }
    const hit = w.map((x) => bestMatch(x, opts)).find((o) => o && !(/^bachelor/i.test(w[0]) && /bachelor of (arts|sci|tech|eng|law|ed|med|pharm|arch|comm)/i.test(o)));
    return hit ? { v: hit } : null;
  };
  const need = (kind, why) => (f.required ? { need: why || f.label, kind } : { skip: true });
  const fact = (value, why) => (value ? (fit(value) || need('fact', why)) : need('fact', why));
  const has = (re) => re.test(L);
  const w = voice(p);
  const F = w.facts;
  const know = (value, why) => (value ? ok(value) : need('fact', why));
  // "Expected salary" often comes as three boxes: a number, a currency and a period. All three
  // must agree, so a box that names no period always means "a year" (Breezy's always "an hour").
  const needPay = () => {
    const miss = need('fact', 'Expected pay');
    const L2 = f.label;
    const breezy = f.key === 'cSalary' || (closed && opts?.some((o) => /^hourly$/i.test(o)) && !opts.some((o) => /^daily$/i.test(o)));
    const q = breezy ? quote('usd per hour', job, prefs) : quote(L2, job, prefs, unitsOf(L2, job).unit || (f.type === 'number' || closed ? 'year' : undefined));
    if (!q) return miss;
    if (closed && opts?.some((o) => /indian rupee|us dollar/i.test(o))) return fit(q.cur === 'INR' ? ['Indian Rupee', 'INR'] : ['US Dollar ($)', 'United States Dollar', 'US Dollar', 'USD']) || miss;
    if (closed && opts?.some((o) => /^(hourly|yearly)$/i.test(o))) return fit({ hour: 'Hourly', month: 'Monthly', year: 'Yearly' }[q.unit]) || miss;
    if (closed) { const x = pickRange(opts, opts?.some((o) => /lpa|lakh/i.test(o)) ? quote('lpa', job, prefs).n / 1e5 : q.n); return x ? { v: x } : miss; }
    return ok(f.type === 'number' || breezy ? q.short : q.text);
  };
  const yesNo = closed && opts?.some((o) => /^yes\b/i.test(o));
  const yes = () => fit(['Yes', 'I agree', 'Agree', 'I accept', 'Accept', 'True']) || (closed ? null : ok('Yes'));
  const no = () => fit(['No', 'None', 'Not applicable', 'N/A', 'False']) || (closed ? null : ok('No'));

  // Files: only the CV and a cover letter. Samples and tests are hers to make.
  if (f.type === 'file') {
    // One CV box per form. Any other required upload is something she has to choose.
    const cvBox = /resume|\bcv\b|curriculum|^file$|^$|autofill|application form/.test(L) || /resume|\bcv\b|cresume/i.test(`${f.key} ${f.id}`);
    if (/photo|picture|avatar|image|headshot/.test(L)) return need('hers', f.label);
    if (/cover/.test(L)) return files.coverLetter ? ok(files.coverLetter) : (f.required ? need('write', 'Cover letter file') : { skip: true });
    if (/sample|portfolio|certificate|transcript|recording|video|audio|voice|artifact|\bid\b|aadhaar|passport|proof|additional|other document|supporting/.test(L)) return need('hers', f.label);
    if (!cvBox && (f.nth || 0) > 0) return need('hers', f.label);
    return ok(files.resume);
  }

  // Saved answers win: first for this job, then anything she or the assistant saved before.
  const k = qKey(f.label);
  const saved = bank.jobs?.[job.id]?.[k] ?? bank.jobs?.[job.id]?.[qKey(f.key || '')] ?? bank.all?.[k];
  if (saved !== undefined && saved !== '') { const r = f.type === 'checkbox' ? { v: saved } : fit(saved); if (r) return r; }

  // Dates of her latest job, not the date she can start.
  const at = String(f.attr || '').toLowerCase();
  if (/experience.*(start|end)[-_ ]?date/.test(at)) { const d = String(p.experience?.[0]?.dates || '').split(/\s*[–—-]\s*/)[/start/.test(at) ? 0 : 1]; return fact(d, 'Dates of the last job'); }
  if (!L || /^(f\d+|input|text|start date|end date)$/.test(L) && !f.required) return { skip: true };

  // Breezy copies her CV into boxes for each past job; those are not a place for the general pitch.
  if (job.ats === 'breezy' && /^summary$/.test(L)) return { skip: true };
  if (f.key === 'smsConsent') return { v: false }; // Text-message updates are optional.
  if (/^salary$/.test(L)) return need('fact', 'Expected pay'); // Per minute, hour or year? The box doesn't say.

  // Some employers want her own words, not an assistant's.
  if (has(/(not|without|never).{0,60}(\bai\b|artificial intelligence|chatgpt)|own,? original work|personally answered/) && !has(/experience|describe|how do you/)) return need('hers', 'This employer wants the answers in your own words');
  if (closed && opts?.some((o) => /not (currently )?(located|based|residing) in the (us|united)/i.test(o))) return { v: opts.find((o) => /not (currently )?(located|based|residing) in the (us|united)/i.test(o)) };
  if (closed && has(/like to receive (information|news|updates|emails?) (about|on)/)) return no() || need('fact');
  if (closed && has(/^do you have (any )?previous work experience/)) return yes() || need('fact');
  if (closed && has(/which location are you applying for/)) return fit([p.country, 'Remote, Worldwide', 'Remote']) || need('fact');
  if (closed && has(/proficiency in your native language/)) return fit(['C2 (Proficient)', 'C2', 'Native']) || need('fact');
  if (/^state\b/.test(L) && L.length < 20) return fit(p.state) || need('fact');
  if (closed && F.nativeLanguages && has(/native language|mother tongue/) && !has(/level|proficien/)) {
    // Only a plain match or the Indian variety will do, never "English (Australia)".
    const hit = [...F.nativeLanguages].sort((a, b) => /hindi/i.test(b) - /hindi/i.test(a)).map((l) => opts?.find((o) => new RegExp(`^(${l}( \\((india|native)\\))?|indian ${l}|${l},? india)$`, 'i').test(o.trim()))).filter(Boolean);
    return hit.length ? { v: f.type === 'checkboxes' ? hit : hit[0] } : need('fact', 'Native language');
  }
  if (has(/other than english/) && has(/language/) && !closed) return ok('Korean (advanced), Hindi (native)');
  if (closed && has(/phone|number/) && opts?.some((o) => /land ?line|voip/i.test(o))) return fit(['Cellphone', 'Cell phone', 'Cell', 'Mobile']) || need('fact');
  // Things only she knows. Each of these was once caught by a broader rule and answered wrongly.
  if (has(/country (of birth|were you born)|where were you born|born in|place of birth/)) {
    const parts = String(prefs.birthPlace || '').split(',').map((x) => x.trim()).filter(Boolean); // "City, State, Country"
    return fact(has(/country/) ? (parts.length > 2 ? parts.at(-1) : '') : closed ? parts : parts.join(', '), 'Place of birth');
  }
  if (has(/relatives?\b|family members?\b/) && has(/work|employ/) && !has(/interpret/)) return ((prefs.noRelativesAt || []).some((c) => lc(job.company).includes(c)) ? (closed ? no() : ok('No')) : null) || need('fact', 'Relatives at the company');
  if (has(/other (indian|regional|local) languages?/) && F.otherIndian) return closed ? fit(F.otherIndian) || need('fact', 'Other Indian languages') : ok(F.otherIndian);
  if (has(/\b(able|can|ability|comfortable|willing|do you)\b.{0,30}\binvoic/) && !has(/experience|software|process|how many/)) return (/^yes/i.test(prefs.canInvoice || '') ? (closed ? yes() : ok(prefs.canInvoice)) : null) || need('fact', 'Sending invoices');
  if (has(/(on|use|turn).{0,12}camera|camera (on|for)|webcam on/) && closed) return need('fact', 'Camera on during shifts');
  if (closed && has(/(current job|other (job|commitment)|study schedule|prior commitment).{0,60}(conflict|interfere|prevent)/)) return (/immediate/i.test(prefs.availableFrom || '') && /flex|full|40/i.test(prefs.hoursPerWeek || '') ? no() : null) || need('fact', 'Other commitments');
  if (has(/currency/) && has(/salary|\bpay\b|\bctc\b/) && has(/previous|current|last|present/) && !closed) return /usd|dollar/i.test(prefs.currentCtc || '') ? ok('USD') : /inr|rupee|₹/i.test(prefs.currentCtc || '') ? ok('INR') : need('fact', 'Current or last pay');
  if (has(/locations?/) && has(/sectors?|have you (worked|interpreted)|settings/)) return know(F.settings, 'Where she has interpreted');
  if (!f.required && has(/anything else|other information|additional information/)) return { skip: true };
  if (!closed && has(/(what|which) language.{0,12}(do you|can you) (interpret|translate|speak|work)/)) return know(F.pairs, 'Languages');
  if (closed && has(/government issued|proof of identity|photo id/) && opts?.some((o) => /after the interview|later/i.test(o))) return { v: opts.find((o) => /after the interview|later/i.test(o)) };
  if (closed && has(/worked with .{2,30} as a w2/)) return no() || need('fact');
  if (has(/certified.{0,24}interpreter/)) return closed ? no() || need('fact') : ok(F.certified || '') || need('write');
  if (closed && has(/experience (in|with) medical interpret/)) return no() || need('fact', 'Medical interpreting experience');
  if (closed && has(/ever interpreted/) && ['interpreting', 'translation', 'korean'].includes(job.category)) return yes() || need('write');

  // ---- What she has said about her hours, equipment and tools ----
  const flexible = /^(yes|flex|ok|any|open)/i.test(prefs.nightShifts || '');
  if (flexible && !has(/experience|years|which country|how many|relocat|on-?site|in office|exclusiv|stipend|unpaid|incentive|commission|internet|equipment|headset|laptop/)) {
    if (closed && has(/which shift|shift (do you )?prefer|preferred shift/)) return fit(['Flexible / No preference', 'Flexible', 'No preference', 'Any', 'Any shift']) || need('fact', 'Night or US-hours shifts');
    if (has(/\b(comfortable|willing|able|available|commit|okay|ok|open|fine|confirm)\b/) && has(/night|evening|weekend|holiday|\bshifts?\b|time ?zones?|working hours|work hours|business hours|\b(us|est|pst|cst|eastern|pacific|uk) (hours|time)|\d{1,2}(:\d\d)? ?[ap]\.?m/) && !has(/\b(pay|salary|rate|\$)\b/)) return (yesNo ? yes() : closed ? null : f.type === 'checkbox' ? { v: true } : ok('Yes, I can work those hours. I am flexible with night, US-hours and weekend shifts.')) || need('fact', 'Night or US-hours shifts');
  }
  if (prefs.equipment && !has(/describe|experience|software|years/)) {
    const mbps = Number(L.match(/(\d+) ?mbps/)?.[1] || 0);
    // Only what she has said she has: each detail asked about must be in her own description.
    const own = lc(prefs.equipment);
    const details = [[/noise.?cancel/, /noise.?cancel/], [/\bwired\b|ethernet/, /\bwired\b|ethernet/], [/windows/, /windows/], [/\bipad\b|tablet/, /ipad|tablet/]].filter(([q]) => has(q));
    const speed = Number(own.match(/(\d+) ?mbps/)?.[1] || 25);
    if (has(/operating system|which os\b/) && /windows/.test(own)) return (closed ? yesNo ? null : fit(opts?.filter((o) => /windows/i.test(o)) || []) : ok('Windows')) || need('fact', 'Laptop, internet and headset');
    if (has(/\b(ram|cpu|processor|operating system|specifications?|specs|macbook|mac|android|monitors?|webcam|usb)\b/) || mbps > speed || details.some(([, h]) => !h.test(own))) return need('fact', 'Laptop, internet and headset');
    if (yesNo && (details.length || mbps)) return yes() || need('fact', 'Laptop, internet and headset');
    if (has(/\b(own|personal)\b.{0,20}\b(device|laptop|computer)\b|power (back|outage|cut)|(internet|broadband|wi-?fi) (connection|access|speed)|\bheadset\b|quiet.{0,20}(room|place|space|work|environment)/)) return (yesNo ? yes() : closed ? null : f.type === 'checkbox' ? { v: true } : ok(prefs.equipment)) || need('fact', 'Laptop, internet and headset');
  }
  if (prefs.tools) {
    const said = String(prefs.tools).toLowerCase();
    const named = TOOLS.filter((t) => new RegExp(`\\b${t}\\b`).test(L));
    if (yesNo && named.length && !has(/years|advanced|expert|certif|pivot|vlookup|macro|proficien/)) {
      const known = named.filter((t) => said.includes(t));
      const sort = has(/such as|e\.?g|similar|or other|like |\bor\b/) ? known.length > 0 : known.length === named.length;
      return (sort ? yes() : known.length || prefs.toolsUnsure?.some?.((t) => named.includes(t)) ? null : no()) || need('write');
    }
    if (!closed && f.type !== 'number' && has(/\b(list|which|what)\b.*\b(tools|platforms|software|applications)\b/) && !has(/annotat|design|photoshop|2d|3d|video|recruit|sourc|\bcat\b|accounting|seo|\bai\b|llm|rate|proficien|years|how (do|did|would)|describe|research|analytics|programming/)) return ok(has(/advanced level|intermediate and advanced|advanced only/) ? 'Advanced Excel, Word and PowerPoint.' : `${prefs.tools}.`);
  }

  // "I confirm I have read the policy" is a formality. "Please confirm you have a studio" is a claim about her.
  if (has(/\b(confirm|certify|acknowledge|declare|agree|understand)\b/) && has(/\b(i|you)( currently| also)? (have|possess|own|hold|meet|live|reside|are (a|an|based|fluent|native|able|available|located)|am (a|an|based|fluent|native|able|available|located)|can)\b(?! (read|reviewed|provided|given|submitted|carefully|been informed|withdraw|unsubscribe|opt|contact|request|the right to))/) && !has(/privacy|personal data|personal details|store my|true and (accurate|correct|complete)/)) return need('fact', f.label);
  // Agreeing to a pay rate, an office or a test is her decision, whatever the wording around it.
  if (has(/\b(pay|salary|rate|compensation|ctc)\b/) && (has(/[$₹€£]\s?\d|\d+(\.\d+)?\s?(usd|inr|lpa|k\b|per (hour|hr|month))|mentioned|advertised|listed in|for this role is|range/)) && has(/comfortable|accept|willing|agree|okay|\bok\b|fine|proceed|for this role is/)) { const o = offerOk(f.label, job, prefs); return o === true && !has(/equity|deferred|probation/) ? (closed ? yes() : ok('Yes, that works for me.')) || need('fact', 'Offered pay') : need('fact', 'Offered pay'); }
  if (has(/(fine|okay|\bok\b|comfortable|agree|willing).{0,40}(office|on-?site|job) location|location mention/)) return need('fact', 'Office location');
  if (closed && has(/aptitude|(technical|skills?|assessment|proficiency|screening) tests?\b|\bassessment\b/)) return need('hers', f.label);
  // Her years are in language and operations work, so they only count for a question about those.
  if (has(/\bit experience|years.{0,20}\b(it|software|technical) (industry|experience|field)/)) return ok(closed || opts ? pickRange(opts || [], 0) || '0' : '0');
  if (has(/relevant|same (role|function)|similar role/) && has(/years|experience.{0,12}(\(|yrs)|how (long|many|much)/)) {
    const n = { interpreting: 2, translation: 2, korean: 2, operations: 1, project: 1, admin: 1, documentation: 1 }[job.category];
    if (n === undefined) return need('fact', f.label);
    return opts ? (pickRange(opts, n) ? { v: pickRange(opts, n) } : need('fact', f.label)) : ok(String(n));
  }
  // Anything specific must be answered specifically. These never get a keyword-matched answer.
  if (has(/\b(video|loom|vocaroo|voice ?note|audio (link|recording|clip)|recording|typing (test|speed)|\bwpm\b|test score|writing sample|work sample|portfolio link)\b/) && !closed && !has(/describe|experience with|tools/)) return need('hers');
  if (has(/volunteer|unpaid|without (any |a )?(pay|stipend|salary)|deferred comp|no (fixed )?(stipend|salary)|performance-based|incentive model|commission/)) return need('fact', 'Unpaid or commission terms');
  const open = !closed && f.type !== 'checkbox' && f.type !== 'number';
  const known = /cover ?letter|yourself|^why (do you want|are you interested|this|us|would you like|join)|why are you (interested|applying|a good fit)|right candidate|interested in (this|the|our|joining|working)|attracted you|sponsor|authori[sz]ed|right to work|salary|\bpay\b|\bctc\b|compensation|\brate\b|notice period|start date|how soon|availab\w* to start|earliest|where are you|location|whatsapp|brief comment|referred by|hear about/;
  if (open && ((f.label.length > 95 && !known.test(L)) || f.label.length > 260 || (has(/^(\d+[.)] )?(please )?(describe|tell us about (a|an|your|the)|share (a|an|your)|explain (how|a|an|your)|walk (us|me)|give (us )?(a|an)|how (do|did|would|have|will) you|what('s| is| was) the (most|best|biggest|hardest)|in your (current|last|previous)|have you (ever|previously|worked|used|managed|built)|which (tools|crm|software|platforms)|what (tools|crm|software|platforms|experience|steps|metrics))/) && !has(/about yourself|linked ?in|hear about|find (out )?about|describe yourself/)))) return need('write');

  // A tick box that asks something ("Have you worked here before? Tick if yes") is a yes/no question.
  if (f.type === 'checkbox' && (/\?/.test(f.label) || /^(are|have|do|did|is|were|will|can) (you|your)\b/.test(L))) {
    const a = answerField({ ...f, type: 'radio', choices: [{ label: 'Yes' }, { label: 'No' }] }, ctx);
    return a.v !== undefined ? { v: a.v === 'Yes' } : a;
  }
  // Conditional follow-ups only apply when their condition is true.
  if (has(/^if (you('re| are) )?.{0,40}(united states|\bus\b|usa|u\.s\.|canada|uk\b|europe|eu\b)/)) return fit(['Not applicable', 'N/A', 'I am not based in the United States', 'Not based in the US', 'None', 'Outside', 'Other', 'No']) || (f.required ? (closed ? need('write') : ok('N/A')) : { skip: true });
  if (has(/^if /)) return need('write');
  if (has(/your voice|voice (licens|clon)|read-only access|access to your (phone|device|message|account)|android|iphone|smartphone|main phone/)) return need('fact');
  if (has(/native/) && has(/korean/) && has(/^(are|do|is)\b/)) return no() || need('write');
  if (has(/applying for|position (applied|applying|desired|of interest)|desired (position|role)|role you.*apply|which (position|role)/) && !has(/why|reason/)) return (closed ? fit([job.title, tidyTitle(job.title)]) : ok(tidyTitle(job.title))) || need('write');
  if (has(/client|tenant|worked with|vendor/) && !has(/\?|experience|describe/)) return need('fact');

  // ---- Identity and contact ----
  if (has(/captcha|security code|enter the (characters|text)/)) return { need: 'image check', kind: 'hers' };
  if (has(/^title$/) && /designation|title\.|job/i.test(f.key || '')) return know(F.title, 'Latest job title');
  if (has(/preferred (first )?name|nick ?name|name you.*go by|maiden|middle name|suffix|salutation|^title$|prefix/)) return f.required ? (has(/middle/) ? need('fact') : fit(has(/salutation|^title$|prefix/) ? ['Ms', 'Ms.', 'Mrs'] : p.firstName) || need('fact')) : { skip: true };
  if (has(/referr(er|ed|al)|who referred|employee'?s? name|reference(s)?\b|emergency|supervisor|manager'?s? name|father|mother|spouse|guardian/) && !has(/how did you (hear|find|learn)/)) {
    if (has(/were you referred|have you been referred|referred by/)) { const r = no(); if (r) return r; }
    return need('fact');
  }
  if (has(/first name|given name|forename|^first$/) && !has(/last|surname/)) return ok(p.firstName);
  if (has(/last name|surname|family name|^last$/) && !has(/first/)) return ok(p.lastName);
  if (has(/^(your )?(full |complete |legal |candidate |applicant )*name( as (per|on|in)\b.*)?( in full)?$|first (name )?(and|&|\/) last name|full (legal )?name|legal name/) && !has(/company|employer|school|university|college|organi[sz]ation/)) return ok(p.name);
  if (has(/e-?mail/) && !has(/receive|updates|subscribe|newsletter|consent|may we|marketing/)) return ok(p.email);
  if (has(/country code|dial(ling)? code|phone (country|code)/) && (closed || L.length < 40)) return fit(['India (+91)', 'India +91', '+91', 'India', '91']) || need('fact');
  if ((f.type === 'tel' || has(/\b(phone|mobile|contact (number|no)|whatsapp|cell|telephone)\b|^contact( details)?$/)) && !(closed && f.type !== 'combobox') && !has(/receive|consent|agree|android|iphone|smartphone|device|main phone|over the phone|comfortable|model/)) return ok(f.type === 'number' ? String(p.phone).replace(/\D/g, '').slice(-10) : p.phone);
  if (has(/linked ?in/)) return p.linkedin ? ok(p.linkedin) : need('fact');
  if (has(/twitter|github|facebook|instagram|tik ?tok|behance|dribbble|x profile|skype|telegram|discord|kakao/)) return f.required ? (closed ? need('fact') : ok('N/A')) : { skip: true };
  if (has(/website|portfolio|personal url|blog|other (link|url)|hyperlink/) && !has(/experience|describe|clients|heard/)) return f.required ? ok(p.linkedin) : { skip: true };

  // ---- Where she lives ----
  if (has(/(based|located|live|living|resid\w*) (in|within|outside)|are you (currently )?(in|from) /) && (closed || has(/^(are|do|is)\b/)) && !has(/which|what|where|select|state of residence/)) {
    const inIndia = has(/india|mumbai|maharashtra/);
    const other = L.match(reElsewhere);
    if (inIndia) { const r = yes(); if (r) return r; }
    else if (other && !/outside/.test(L)) { const r = no(); if (r) return r; }
  }
  if (has(/^(do|are) you (currently |presently )?(live|living|based|located|resid\w+) in /) && !has(/india|mumbai|maharashtra|asia|apac|remote/)) { const r = no(); if (r) return r; }
  if (has(/per minute/) && has(/\brate\b|\bpay\b|charge|fee/) && !has(/words|typ(e|ing)|inr|₹|rupee/)) return (!closed && Number(prefs.rateUsd) ? ok((Number(prefs.rateUsd) / 60).toFixed(2)) : null) || need('fact', 'Expected pay');
  if (has(/\bpay\b|salary|hourly|\brate\b/) && has(/expect|desired|require/) && !closed) return needPay();
  if (has(/state of residence|which (us )?state|(us|u\.s\.) state/)) { const r = fit(['I am not located in the United States', 'Outside the United States', 'Not in the US', 'Not applicable', 'N/A', 'Other', p.state]); if (r) return r; }
  if (/address-city|location\.city/.test(at)) return ok(p.city);
  if (has(/address\W*city/)) return fit([p.city, ...(F.cities || [])]) || need('fact');
  if (has(/address\W*(state|province|region)/)) return fit(p.state) || need('fact');
  if (has(/address\W*country/)) return fit(p.country) || need('fact');
  if (has(/native place|home ?town|permanent address/)) return need('fact', 'Hometown');
  if (has(/passport country|country of passport/)) return fact(prefs.nationality, 'Nationality');
  if (has(/zip|postal|pin ?code|postcode/)) return ok(p.postalCode);
  if (has(/^(current |home |residential |street |mailing |permanent |your |full )*address( line)?( ?1)?$|street( address)?$|number and street|^(house|flat|locality)\b/) && !closed) return ok(p.address);
  if (f.type === 'combobox' && has(/^(home |current )?address/)) return { v: [`${p.city}, ${p.state}, ${p.country}`, p.city, ...(F.cities || [])] };
  if (has(/address line ?2|apartment|suite|landmark/)) return f.required ? know(F.area, 'Address line 2') : { skip: true };
  if (has(/nationality|citizenship|citizen of/)) return fact(prefs.nationality, 'Nationality');
  if (has(/^(which |what |your |current |home )*country\b|country (of|you|where)|residing country|what country|which country|country\/region/)) return fit(p.country) || need('fact');
  if (has(/^(current |your |home )*(state|province|region)( ?\/ ?(province|region|county))?$|current state/)) return fit(p.state) || need('fact');
  if (has(/time ?zone/) && !has(/comfortable|able|willing|overlap|can you|are you/)) return fit(['India Standard Time', 'Asia/Kolkata', 'IST', 'GMT+5:30', 'UTC+5:30', '(GMT+05:30)']) || (closed ? need('fact') : ok('IST (UTC+5:30)'));
  if (has(/^(current |your |home |present )*city( of residence)?$|current city|which city|town/)) return fit([p.city, ...(F.cities || []), `${p.city}, ${p.state}, ${p.country}`]) || need('fact');
  if (has(/location|where (are|do) you (currently )?(based|live|located|reside|living)|place of residence|where.*based|city.*(state|country)|residence$|where do you reside/) && (f.type === 'combobox' && has(/your current location/) || !has(/relocat|willing|comfortable|preferred (work )?location|commut/))) return fit([`${p.city}, ${p.state}, ${p.country}`, p.country, p.city, ...(F.cities || []), 'Asia', 'APAC']) || need('fact');
  if (has(/relocat/)) return no() || need('fact');
  if (has(/preferred (work )?location/)) return fit(['Remote', 'Work from home', 'Anywhere', 'India', 'Mumbai', ...(opts?.length === 1 ? opts : [])]) || need('fact');

  // ---- Equal-opportunity questions are declined ----
  if (has(/gender|\bsex\b|pronoun|race|ethnic|hispanic|latin[oax]|veteran|disab|sexual orientation|transgender|marital|religion|caste|lgbt|demographic|age (group|range)|identify as/)) {
    const d = fit(DECLINE);
    if (d) return d;
    if (!f.required) return { skip: true };
    if (has(/gender|\bsex\b/)) return fit(['Female', 'Woman']) || need('fact');
    if (has(/pronoun/)) return fit(['She/Her', 'she/her/hers']) || need('fact');
    if (!closed) return ok('Prefer not to say');
    return need('fact');
  }
  if (has(/date of birth|\bdob\b|birth ?date/) || /^(your |current )?age$/.test(L)) {
    const d = new Date(prefs.dob || '');
    if (isNaN(d)) return need('fact', 'Date of birth');
    if (!f.required) return { skip: true }; // Private, so only given where the form insists.
    const [y, m, day] = d.toISOString().slice(0, 10).split('-');
    if (/age$/.test(L)) return closed ? need('fact', 'Date of birth') : ok(String(Math.floor((Date.now() - d) / 31557600000)));
    if (closed) return need('fact', 'Date of birth');
    if (f.type === 'date' || has(/yyyy.?mm.?dd/)) return ok(`${y}-${m}-${day}`);
    if (has(/mm.?dd.?yyyy/)) return ok(`${m}/${day}/${y}`);
    if (has(/dd.?mm.?yyyy/)) return ok(`${day}/${m}/${y}`);
    return ok(`${Number(day)} ${d.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })} ${y}`);
  }
  if (has(/(18|eighteen)( years| or (older|over|above))|legal (working )?age|of legal age|at least 18|over (the age of )?18|years 18|18\+/)) return yes() || need('fact');

  // ---- Work rights ----
  const inUS = /\bUS\b|\bU\.S\.?/.test(f.label);
  if (has(/sponsor/) && !(has(/without/) && has(/right to work|authori[sz]ed|eligible|legally/))) {
    const other = L.match(reElsewhere);
    return ((other || inUS) && !has(/india/) ? yes() : no()) || need('fact');
  }
  if (has(/(eligible|authori[sz]ed) (for|to take) employment|(authori[sz]ed|eligible|entitled|legal(ly)?|right|permitted|permission|allowed) .{0,24}(to )?work|work (authori[sz]ation|permit|eligibility|visa)|visa/)) {
    const other = L.match(reElsewhere);
    if ((other || inUS) && !has(/india/)) return no() || need('fact');
    return yes() || (closed ? need('fact') : ok('Yes. I live in India and can work remotely from here.'));
  }

  // ---- Pay, dates, hours, shifts: her preferences only ----
  if (has(/current (annual |monthly |yearly |fixed |in.?hand )*(ctc|salary|compensation|pay|package|remuneration)|present salary|last (drawn )?(salary|ctc)|previous salary|current.*in hand|\b(current|last|previous|present|existing|most recent)\b.{0,30}\b(ctc|salary|compensation|remuneration|package|pay)\b/)) {
    // Only words can say "by the hour, on a contract"; a bare yearly number would be a guess.
    if (has(/variable|bonus|incentive|commission|benefit/)) return need('fact', 'Current or last pay');
    const last = Number(String(prefs.lastPayInr || '').replace(/\D/g, '')); // Rupees a month
    if (last && !closed && !has(/expected|usd|dollar|\$/) && (f.type === 'number' || has(/\b(only )?(number|digits)\b|lpa|lakh/))) {
      if (has(/month|in.?hand/)) return ok(String(last));
      if (has(/lpa|lakh/)) return ok(String(Math.round(last * 12 / 1e4) / 10));
      if (has(/annual|annum|year/)) return ok(String(last * 12));
    }
    if (!prefs.currentCtc || closed || f.type === 'number') return need('fact', 'Current or last pay');
    const q = has(/expected/) && quote('ctc', job, prefs);
    return ok(q ? `Last: ${prefs.currentCtc}. Expected: ${q.text}.` : prefs.currentCtc);
  }
  if (has(/salary|\bctc\b|^us dollar|income expectation|expected (monthly|hourly|annual)|compensation|pay (rate|expect|range|require)|\brate\b(?! your)|remuneration|expected pay|desired pay|earnings|package|wage|income expect|hourly (rate|pay)|fee expect|per (hour|word|minute)/) && !has(/are you (ok|okay|comfortable)|is that|does (this|that)|comfortable (with|being)|accept|align|agree|work(s)? for you|willing/)) {
    return has(/per word|per minute/) ? need('fact', 'Expected pay') : needPay();
  }
  if (/^start-year/i.test(f.key || '')) return know(F.studyFrom, 'Year the degree started');
  if (/^end-year/i.test(f.key || '')) return know(F.studyTo, 'Year of graduation');
  if (/^candidate_profile|^start-date|^company-name|^title--/i.test(f.key || '') || /^(company name|title)$/.test(L)) return has(/company|employer/) ? know(F.company, 'Latest employer') : has(/title|designation/) ? know(F.title, 'Latest job title') : need('write');
  if (has(/notice period|available (to|for) (start|join)|availab\w* to join|start date|earliest.*(start|join)|when (can|could|would) you.*(start|join|begin|available)|how soon|soon can you|joining|date available|availability to start|date of availability|soonest/) && !has(/university|college|school|education|degree/)) {
    if (!prefs.availableFrom) return need('fact', 'Start date');
    if (f.type === 'number' || has(/in days|days\)?$/)) return ok(String(prefs.noticeDays ?? (/immediate/i.test(prefs.availableFrom) ? 0 : '')) || prefs.availableFrom);
    if (f.type === 'date') { const d = /immediate/i.test(prefs.availableFrom) ? new Date(Date.now() + 3 * 864e5) : new Date(prefs.availableFrom); return isNaN(d) ? need('fact', 'Start date') : ok(d.toISOString().slice(0, 10)); }
    if (yesNo) return (/immediate/i.test(prefs.availableFrom) ? yes() : null) || need('fact', 'Start date');
    if (job.ats === 'bamboohr' && has(/^(date available|start date)$/)) return ok(new Date(Date.now() + 3 * 864e5).toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }));
    if (closed) return fit([prefs.availableFrom, 'Immediately', 'Immediate', 'Immediate joiner', 'Available immediately', 'Less than 15 days', '0-15 days', '15 days or less', 'Within 1 week', 'Within 2 weeks', '1 week', '2 weeks', '0', 'ASAP', 'Within a month', 'Less than 30 days', 'Not serving']) || need('fact', 'Start date');
    return ok(prefs.availableFrom);
  }
  if (has(/hours.*(week|day)|(weekly|daily) (hours|availability)|how many hours|availability$|^availability|schedule availab|when are you available/)) {
    if (yesNo && prefs.hoursPerWeek && has(/comfortable|willing|able|available|commit|okay/)) return yes() || need('fact', 'Weekly hours');
    if (closed) { const n = /part|contract|freelanc/i.test(job.employment || '') && /flex/i.test(prefs.hoursPerWeek || '') ? 20 : Number(String(prefs.hoursPerWeek || '').match(/\d+/)?.[0]); const r = fit(['Full-time', 'Full time', prefs.hoursPerWeek]) || (n && pickRange(opts, has(/day/) ? Math.min(8, Math.round(n / 5)) : n) ? { v: pickRange(opts, has(/day/) ? Math.min(8, Math.round(n / 5)) : n) } : null); return r || need('fact', 'Weekly hours'); }
    return prefs.hoursPerWeek ? ok(f.type === 'number' ? String(prefs.hoursPerWeek).match(/\d+/)?.[0] : prefs.hoursPerWeek) : need('fact', 'Weekly hours');
  }
  if (has(/night|graveyard|shift|(us|est|pst|cst|uk|gmt|eastern|pacific|central) (time ?zone|hours|time|business hours|shift)|time ?zone|overlap|weekend|rotational|evenings|overtime|holidays/)) {
    if (has(/experience|have you worked/)) return need('write');
    if (!prefs.nightShifts) return need('fact', 'Night or US-hours shifts');
    const can = /^(yes|ok|open|any|fine|comfortable)/i.test(prefs.nightShifts);
    return (closed ? (can ? yes() : no()) : ok(prefs.nightShifts)) || need('fact', 'Night or US-hours shifts');
  }
  if (has(/internet|laptop|computer|headset|headphone|microphone|quiet (room|place|space|work)|power (back|outage)|equipment|workspace|home office|webcam|bandwidth|mbps|wi-?fi|operating system/)) {
    if (!prefs.equipment) return need('fact', 'Laptop, internet and headset');
    const can = /^(yes|laptop|own|have|full|all)/i.test(prefs.equipment);
    return (closed ? (can ? yes() : null) : ok(prefs.equipment)) || need('fact', 'Laptop, internet and headset');
  }
  if (has(/(type of (work|employment|contract|engagement)|employment type|work type|engagement type|preferred engagement|job type|are you looking for (a )?(full|part))/) && L.length < 140) return fit(['Full-time', 'Full time', 'Any', 'Open to all', 'Both', 'Contract', 'Freelance', 'Part-time']) || (closed ? need('fact') : ok(prefs.engagement || 'Open to full-time, part-time, contract and freelance work'));
  if (has(/independent contractor|contractor (agreement|basis|role|position)|freelance (basis|agreement|project|contract|role)|(comfortable|ok|okay|willing|open).*(contract|freelanc|part-?time|full-?time|remote|work(ing)? from home|1099)/)) return yes() || need('fact');

  if (closed && has(/^experience\b/) && opts?.some((o) => /year/i.test(o))) return pickRange(opts, 1.9) ? { v: pickRange(opts, 1.9) } : need('write');

  // ---- Education ----
  if (/^start-year|education.*start/i.test(f.key || '')) return know(F.studyFrom, 'Year the degree started');
  if (/^end-year|education.*end/i.test(f.key || '')) return know(F.studyTo, 'Year of graduation');
  if (has(/(school|university|college|institution|alma mater|institute)( name)?$|name of (school|university|college|institution)|where did you (study|graduate)|educational institution|^school|^university|^college/)) return fit(F.schools || []) || need('fact');
  if (has(/field of study|major|discipline|speciali[sz]ation|stream|area of study|course of study|branch/) && !has(/tell|describe|why/)) return fit(F.fields || []) || need('fact');
  if (has(/start (date )?year|start year|year (started|of start|of admission)|from year|start date.*(university|school|education|degree)/)) return know(F.studyFrom, 'Year the degree started');
  if (has(/end (date )?year|end year|graduat\w* (year|date)|year of (graduation|passing|completion)|passing year|year (graduated|completed)|passed out/)) return (F.studyTo && fit(F.studyTo)) || know(F.studyTo, 'Year of graduation');
  if (has(/start date.*end date/)) return know(F.study, 'Study dates');
  if (has(/\bc?gpa\b|percentage|\bgrades?\b|\bmarks\b/) && L.length < 60) return know(f.type === 'number' ? F.gpa : F.gpaText, 'Grade');
  if (has(/(highest|level of|completed).*(education|degree|qualification|schooling)|education level|degree|qualification|education$/) && L.length < 90 && !has(/do you have|years|tell|describe|relevant|comment|experience/)) return fit(["Bachelor's Degree", "Bachelor's", 'Bachelors', 'Bachelor', 'Undergraduate', 'Graduate', 'Graduation', 'University degree', 'College graduate', "Bachelor's degree or equivalent", 'College Degree', 'College degree'].concat(opts?.some((o) => /^bachelor of/i.test(o)) ? ['Other'] : [])) || (closed ? need('write') : know(F.degree, 'Degree'));
  if (has(/(do you have|have you|hold).*(bachelor|degree|graduat)/) && !has(/master|phd|law|engineering|nursing|medic|computer|linguistic|mba|\bca\b/)) return yes() || need('write');

  // ---- Languages ----
  if (has(/english/) && has(/\blevel|proficien|fluen|\brate\b|skill|how well|speak|native|written|verbal|spoken/) && !has(/previously|participat|project\?/)) return (closed ? (fit(['Native', 'Native or bilingual', 'Native / Bilingual', 'Fluent / Native', 'Native speaker', 'Native proficiency', 'C2', 'L3 (Advanced / Expert)', 'Expert', 'Fluent', 'Excellent', 'Advanced', 'Full professional', 'Professional', 'Yes', '10', '5']) || null) : ok('Native')) || need('write');
  if (has(/hindi/) && has(/\blevel|proficien|fluen|\brate\b|skill|how well|speak|native/) && !has(/previously|participat|project\?/)) return (closed ? fit(['Native', 'Native or bilingual', 'Native speaker', 'C2', 'L3 (Advanced / Expert)', 'Fluent', 'Expert', 'Advanced', 'Yes', '10', '5']) : ok('Native')) || need('write');
  if (has(/korean/) && has(/level|proficien|fluen|rate|skill|how well|speak/) && !has(/native/)) return (closed ? fit(['Advanced', 'Fluent / Advanced', 'Fluent', 'C1', 'Professional', 'Full professional', 'L3 (Advanced / Expert)', 'Yes']) : know(F.korean, 'Korean level')) || need('write');
  if (has(/native (language|tongue|speaker)|mother tongue|first language|other native/) && !has(/are you|korean/)) { const want = ['English (India)', 'Indian English', 'Hindi', 'English']; return (closed ? fit(want) : ok(has(/locale/) ? 'English (India), Hindi (India)' : 'English and Hindi')) || need('write'); }
  if (has(/language(s)?( do)? you|languages? (spoken|known|proficien|you|do|fluent)|what languages|which languages|fluent in|other languages|languages$|^language/) && !has(/programming|coding/)) return (closed ? fit(f.type === 'checkboxes' ? ['English', 'Hindi', 'Korean'] : has(/other/) ? ['Korean', 'Hindi'] : [/korean/i.test(job.title) ? 'Korean' : /hindi/i.test(job.title) ? 'Hindi' : 'English', 'English', 'Hindi']) : ok('English (native), Hindi (native), Korean (advanced)')) || need('write');
  if (has(/language pair|source language|target language/)) return closed ? (fit(/hindi/i.test(job.title) ? ['English to Hindi', 'Hindi', 'English'] : ['Korean to English', 'Korean', 'English']) || need('write')) : ok(has(/^main source|source/) && !has(/target/) ? 'Korean' : has(/target/) && !has(/source/) ? 'English' : 'Korean ↔ English, Hindi ↔ English');

  // ---- Experience ----
  if (has(/(current|present|most recent|last|previous) (company|employer|organi[sz]ation)|^company( name)?$|^employer$/)) return f.required ? know(F.company && `${F.company}${F.until ? `, to ${F.until}` : ''}`, 'Latest employer') : { skip: true };
  if (has(/(current|present|most recent|last|previous) (job ?title|role|position|designation|title)|^(job )?title$|^designation$/)) return f.required ? know(F.title, 'Latest job title') : { skip: true };
  if (closed && has(/worked (remotely|from home)|remote work experience|experience working remotely/)) return yes() || need('write');
  if (closed && has(/(\b[3-9]|1\d)\+? ?(or more )?years/) && has(/experience/) && !has(/how many/)) return no() || need('write');
  if (closed && has(/comfortable|willing|open to|able to|okay with|\bok with/) && has(/short-term|repetitive|detail|monday to friday|follow-?ups|multiple (people|deadlines)|as part of (your|the) (daily )?(responsib|role)|completed, rather than|independent|work(ing)? remotely|fast-paced|phone calls|training/) && !has(/salary|\$|usd|inr|lpa|night|shift|weekend|monitor|exclusive|relocat/)) return yes() || fit(['Very Comfortable', 'Comfortable']) || need('write');
  if (has(/years?|how long|total work experi|experience \(in|total (work )?experience|experience in years/) && has(/experi[ae]nce|worked|working|exp\b/) && (!long || has(/^(total |overall |relevant |how many )?(work )?years|how many years|experience in years|total work exp/)) && !has(/describe|tell us|explain/)) {
    let n = null;
    const notOnCv = /\bhr\b|human resource|payroll|recruit|sales|telemarket|cold call|account(ing|ant|s\b)|bookkeep|tax|medical|clinical|nurs|legal|law\b|seo|shopify|amazon|e-?commerce|crm|salesforce|call cent|\bbpo\b|teach|programming|coding|software|developer|sql|python|graphic|video edit|crypto|insurance|real estate|mortgage|social media/;
    if (has(notOnCv)) n = 0;
    else if (has(/interpret|translat|korean|language|linguist|locali[sz]|bilingual/)) n = 2;
    else if (has(/admin|coordinat|schedul|document|report|\bexcel\b|operations|executive assist|office|production/)) n = 1;
    else if (has(/^(total |overall |relevant |professional |work |working |full time |full-time |your |years of |years |number of |how many |do you have |of |in |the ){0,8}experience( do you have)?( in years| years)?( in total| overall)?$/) || has(/total|overall|professional experience|work experience|^experience/)) n = 2;
    else if (has(/relevant|this (role|field|position)|similar (role|position)/)) n = ['interpreting', 'translation', 'korean', 'ai-training'].includes(job.category) ? 2 : ['admin', 'project', 'operations', 'documentation'].includes(job.category) ? 1 : null;
    // Her total is just under two years, so "1+" is true and "2+" is not.
    if (n !== null) { if (closed) { const r = n === 0 && opts?.find((o) => /^(no experience|none|no prior|0( years)?$)/i.test(o.trim())) ? opts.find((o) => /^(no experience|none|no prior|0( years)?$)/i.test(o.trim())) : n === 2 ? pickRange(opts, 1.9) || pickRange(opts, 1) : pickRange(opts, n) || bestMatch(`${n} years`, opts); if (r) return { v: r }; } else return ok(n !== 2 ? String(n) : f.type === 'number' ? '1' : 'Just under 2 years'); }
    return need('write');
  }
  if (has(/(recent|current|last|present) (role|job|position).*(company|employer)/) && !closed) return know(F.latest, 'Latest job');
  if (has(/skills?$|key skills|^skill|areas of expertise|core competenc/) && !closed) return know(F.skills, 'Skills');

  if (has(/industr(y|ies)/) && !has(/\?.*\?|why|how|years/)) return (closed ? fit(['Administrative/ Executive Assistance', 'Administrative', 'Manufacturing', 'IT/Tech', 'Information Technology', 'Translation', 'Textiles', 'Pharmaceutical']) : ok('Textiles, pharmaceuticals, IT and SAP services, and advanced materials manufacturing')) || need('write');

  // ---- Source, history, consent ----
  if (has(/how (did|have) you (hear|find|learn|come|discover|know)|where did you (hear|find|see|learn)|source of (application|hire)|how you hear|(hear|heard) about (us|this)|found out about|find out about|referral source|candidate source|source of hire|careers source|source$/)) return fit(JOB_BOARD) || (closed ? (fit(['LinkedIn']) ? need('fact') : need('fact')) : ok('Online job board'));
  if (closed && has(/previously (participated|taken part|contributed)/)) return no() || need('fact');
  if (has(/(previously|ever|before|formerly|currently|already).*(work|employ|appl|interview)|(worked|employed|applied|interviewed) (for|at|with|here|to).*(before|previously|past|us\b|company)|former employee/) && L.length < 170 && !has(/experience|describe|have you (ever )?(used|led|managed|written|done)|worked (with|on|in) |remote|night|shift/)) return no() || need('fact');
  if (has(/(relative|family member|friend).*(work|employ)|conflict of interest|non-?compete|restrictive covenant|criminal|convict|government official|politically exposed|background check|drug (test|screen)/)) return need('fact');
  if (has(/marketing (emails?|communic|messages?|purposes|materials?|updates?)|newsletter|talent (pool|community|network)|future (opportunit|opening|position|job)|\bsms\b|text messages?|keep my|receive (updates|email|communic)|stay in touch|job alerts/) && !has(/describe|experience|tell|manager|strategy|years/)) { if (!f.required) return { skip: true }; return f.type === 'checkbox' ? { v: true } : yes() || need('fact'); }
  if (f.type === 'checkbox') { if (has(/agree|consent|accept|acknowledg|confirm|certif|privacy|terms|policy|gdpr|data (processing|protection)|true and|accurate|authori[sz]e|understand|declare|i have read/)) return { v: true }; return f.required && opts === null && has(/^$/) ? { v: true } : (f.required ? need('write') : { skip: true }); }
  if (has(/privacy|terms (and|&|of)|consent|gdpr|data (processing|protection)|i (agree|certify|acknowledge|confirm|understand|declare)|acknowledg|certify|by (submitting|checking|clicking)|do you (agree|consent|accept|acknowledge)|please (confirm|acknowledge)/) && !has(/describe|experience/)) return (closed ? yes() || (opts?.length === 1 ? { v: opts[0] } : null) || fit(['I acknowledge', 'Acknowledge', 'I consent', 'Consent', 'I confirm', 'Confirm', 'I have read', 'I understand', 'Acknowledged']) : ok('Yes')) || need('write');
  if (has(/^(date|today'?s date|signature date)$/)) return ok(new Date().toISOString().slice(0, 10));
  if (has(/signature|sign here|type your (full )?name/)) return ok(p.name);

  // ---- Written answers ----
  if (has(/cover ?letter|coverletter|motivation(al)? letter|letter of (interest|motivation)|message to (the )?(hiring|recruit)/)) return ok(clip(coverLetter(job, p), f.maxLength));
  if (has(/^(headline|professional headline)/)) return f.required ? ok(p.headline) : ok(p.headline);
  if (has(/^(summary|professional summary|enter summary|profile summary|about (you|me|yourself)|bio|short bio|introduc\w+( yourself)?|personal summary)|tell us (a (bit|little) )?about yourself|introduce yourself|describe yourself/) && !closed) return ok(clip(`${w.bio} ${pitch(job, p)}`, f.maxLength || 1500));
  if ((has(/why.*(interested|apply|applying|want|join|this role|this position|work (with|at|for)|us\b|company)|what (interests|attracts|motivates|excites|draws) you|interest in (this|the)|reason for applying|motivation|attracted you/)) && !closed) return f.required || long ? ok(clip(`${w.first[catOf(w, job)] || ''} ${(w.body[catOf(w, job)] || [''])[0]} The ${tidyTitle(job.title)} role asks for the same strengths, and it suits me because I work remotely from ${p.country} and want steady, long-term work where accuracy and clear communication matter.`, f.maxLength || 1200)) : { skip: true };
  if (L.length > 150 && !has(/^(please |kindly )?(introduce|tell us (a (bit|little) )?about yourself)/)) return need('write');
  if ((has(/why (are you|should we|do you think|would you|you).*(fit|hire|suit|right|good|best|choose|consider|qualif)|what makes you|relevant (work )?(experience|skills|background)|experience summary|summar\w+ (of )?your (experience|background)|describe your (relevant )?(experience|background)$|brief(ly)? (comment|describe|summar).*(experience|qualification|background)|additional information|anything else|message$|comments?$|notes?$|qualifications$/)) && !closed) return f.required || !has(/additional|anything else|comment|note|message/) ? ok(clip(pitch(job, p), f.maxLength || 1200)) : { skip: true };

  return need(/(complete|take|finish|pass) (the|this|a|an|our) .{0,40}(test|assessment|quiz)|submit .{0,40}samples?|\bupload\b|translate the following|\bsolve\b|correct the (following|text)|proofread the|voice sample/.test(L) ? 'hers' : 'write');
}

export function answerField(f, ctx) {
  const r = pick(f, ctx) || (f.required ? { need: f.label, kind: 'write' } : { skip: true });
  // A single tick box is ticked or not. A text answer there means a rule matched the wrong kind of question.
  if (f.type === 'checkbox' && !(f.choices?.length || f.options?.length) && r && 'v' in r && typeof r.v !== 'boolean') return /^yes$/i.test(r.v) ? { v: true } : f.required && !/^no$/i.test(r.v) ? { need: f.label, kind: 'fact' } : { skip: true };
  return r;
}
