#!/usr/bin/env node
// Applies to one posting. For many at once, use autopilot.mjs.
//
//   node apply.mjs inspect <url> [--profile p.json] [--shots dir]
//   node apply.mjs fill <url> --profile p.json [--prefs prefs.json] [--packet packet.json] [--resume cv.pdf] [--submit] [--shots dir]
//
// The packet is {"answers": {"<question text or field key>": value}, "coverLetter": "..."}.
// Prints one JSON object. Never solves CAPTCHAs, signs in or creates accounts.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { answerField, qKey } from './lib/answers.mjs';
import { comboboxOptions, detectBlockersInPage, extractFieldsInPage, fillField, isAccountAts, openForm, resolveFormUrl, shot, submitForm, submitIsOff, waitForUploads } from './lib/forms.mjs';

export { bestMatch, resolveFormUrl } from './lib/forms.mjs';

const require = createRequire(import.meta.url);
export const launch = async () => require('playwright').chromium.launch();

const HARD = new Set(['login_required', 'account_required', 'job_closed', 'unreachable', 'no_form_found', 'bot_check', 'email_code', 'captcha']);

// Works one posting in an open browser. ctx: {profile, prefs, job, bank, files, packet}
export async function workPosting(browser, url, ctx, { submit = false, inspect = false, shots = null, deadline = Infinity } = {}) {
  const { ats, formUrl } = resolveFormUrl(url);
  const r = { ok: false, ats, url, formUrl, blockers: [], notes: [], filled: [], failed: [], missing: [] };
  if (isAccountAts(ats)) { r.blockers.push('account_required'); r.message = `${ats} needs an applicant account; apply by hand.`; return r; }
  const context = await browser.newContext({ viewport: { width: 1280, height: 1500 }, locale: 'en-US' });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  try {
    let opened;
    try { opened = await openForm(page, ats, formUrl, url); }
    catch (e) { r.blockers.push('unreachable'); r.message = String(e.message || e).split('\n')[0]; return r; }
    r.formUrl = page.url();
    const blk = await page.evaluate(detectBlockersInPage).catch(() => ({ blockers: [], notes: [] }));
    r.blockers.push(...blk.blockers); r.notes.push(...blk.notes);
    let fields = opened.fields;
    if (opened.closed && !r.blockers.includes('job_closed')) r.blockers.push('job_closed');
    const real = fields.filter((f) => f.type !== 'file' || /resume|cv/i.test(f.label));
    if (!real.length && !r.blockers.length) r.blockers.push('no_form_found');

    const seen = new Set();
    const handle = async (list) => {
      for (const f of list) {
        const id = `${f.key}|${f.label}`;
        if (seen.has(id)) continue;
        seen.add(id);
        if (f.type === 'combobox' && !f.options) f.options = await comboboxOptions(page, f);
        // Long option lists load as you type, so don't reject an answer for not being on the first page.
        const probe = f.type === 'combobox' && (!f.options.length || f.options.length >= 60 || /location|located|reside|based|city|school|universit|country/i.test(f.label)) ? { ...f, options: null } : f;
        let a = f.options?.length ? answerField(f, ctx) : {};
        if (a.v === undefined) a = answerField(probe, ctx);
        if (a.v !== undefined) f.answer = a.v; else if (a.need) { f.need = a.need; f.kind = a.kind; }
        f.needsAnswer = f.required && a.v === undefined;
        if (f.needsAnswer) r.missing.push({ key: f.key, label: f.label, type: f.type, kind: a.kind || 'write', need: a.need, options: (f.options || f.choices?.map((c) => c.label) || []).slice(0, 25), maxLength: f.maxLength });
        if (inspect || f.answer === undefined) continue;
        try {
          const used = await fillField(page, f, f.answer);
          r.filled.push({ q: f.label || f.key, a: f.type === 'file' ? path.basename(String(used)) : Array.isArray(used) ? used.join(', ') : used, type: f.type });
        } catch (e) { r.failed.push({ key: f.key, label: f.label, required: f.required, value: String(f.answer).slice(0, 60), error: String(e.message || e).split('\n')[0].slice(0, 160), options: (f.options || []).slice(0, 25) }); }
        if (f.type === 'file' && ats !== 'greenhouse') await waitForUploads(page);
      }
    };
    // The CV first: some systems pre-fill the rest from it, and the real answers must win.
    if (fields.some((f) => /captcha/i.test(f.label) && f.type === 'text') && !r.blockers.includes('captcha')) r.blockers.push('captcha');
    if (!r.blockers.some((b) => b !== 'captcha' && HARD.has(b))) {
      let cvs = fields.filter((f) => f.type === 'file');
      // "Autofill from resume" boxes redraw the form; use the real CV box when there is one.
      const named = cvs.filter((f) => /resume|\bcv\b/i.test(f.label) && !/autofill|auto-fill|in seconds/i.test(f.label));
      if (named.length) cvs = cvs.filter((f) => named.includes(f) || (f.required && !/autofill/i.test(f.label)));
      const isCv = (f) => /resume|\bcv\b/i.test(`${f.label} ${f.key} ${f.id}`);
      cvs.sort((a, b) => isCv(b) - isCv(a)).forEach((f, i) => { f.nth = i; });
      if (cvs.length > 1 && !isCv(cvs[0])) cvs[0].nth = 0;
      await handle(cvs);
      if (cvs.length && !inspect) { // Uploading can redraw the form, so read it again.
        await page.waitForTimeout(800);
        if (ats === 'breezy') { // It reads each job on a two-column CV twice; the copy is called "Title Unknown".
          await page.waitForTimeout(1500);
          for (let i = 0; i < 12; i++) {
            const gone = await page.evaluate(() => {
              const box = [...document.querySelectorAll('input')].find((x) => x.value === 'Title Unknown' && x.offsetParent);
              for (let n = box?.parentElement; n && n !== document.body; n = n.parentElement) {
                const del = [...n.querySelectorAll('a,button,span')].filter((x) => /^\s*delete\s*$/i.test(x.textContent) && x.offsetParent);
                if (del.length === 1) { del[0].click(); return true; }
                if (del.length > 1) return false;
              }
              return false;
            }).catch(() => false);
            if (!gone) break;
            await page.waitForTimeout(150);
          }
        }
        const fresh = await page.evaluate(extractFieldsInPage).catch(() => fields);
        if (fresh.length >= fields.length - 3) fields = fresh;
      }
      await handle(fields.filter((f) => f.type !== 'file'));
      if (!inspect) for (let i = 0; i < 2; i++) { // Questions that appear after others are answered.
        const more = (await page.evaluate(extractFieldsInPage).catch(() => [])).filter((f) => f.type !== 'file' && !seen.has(`${f.key}|${f.label}`));
        if (!more.length) break;
        fields = fields.concat(more);
        await handle(more);
      }
    }
    r.fields = fields;
    if (inspect) { await shot(page, shots, 'form.png'); r.ok = !r.blockers.some((b) => b !== 'captcha'); return r; }
    await shot(page, shots, 'filled.png');
    if (!r.missing.length && !r.blockers.length && r.filled.length && await submitIsOff(page)) r.blockers.push('unfinished');
    if (submit) {
      const stop = [...r.blockers];
      if (r.missing.length) stop.push('missing_required_answers');
      if (r.failed.some((f) => f.required)) stop.push('required_field_failed');
      if (!stop.length && !r.filled.some((f) => /@/.test(String(f.a)))) stop.push('no_email_field');
      if (Date.now() > deadline) stop.push('out_of_time');
      if (stop.length) { r.submitted = false; r.message = `Not submitted: ${stop.join(', ')}`; }
      else {
        await waitForUploads(page);
        const s = await submitForm(page);
        if (s.blockers) r.blockers.push(...s.blockers);
        delete s.blockers; delete s.target;
        Object.assign(r, s);
        if (!r.submitted) r.message = `Not submitted: ${s.error}${s.formErrors ? ` (${s.formErrors.join('; ').slice(0, 300)})` : ''}`;
        await shot(page, shots, 'after-submit.png');
      }
    }
    r.ok = submit ? !!r.submitted : !r.failed.length && !r.blockers.length;
    return r;
  } finally { await context.close().catch(() => {}); }
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { args._.push(a); continue; }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[a.slice(2)] = true; else { args[a.slice(2)] = next; i++; }
  }
  return args;
}
const readJson = (p) => (p ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);

export async function run(argv) {
  const args = parseArgs(argv);
  const [cmd, url] = args._;
  if (!['inspect', 'fill'].includes(cmd) || !url) return { ok: false, error: 'usage: apply.mjs inspect|fill <url> [--packet p.json] [--profile p.json] [--prefs p.json] [--resume cv.pdf] [--submit] [--shots dir]' };
  const packet = readJson(args.packet) || {};
  const jobAnswers = {};
  for (const [k, v] of Object.entries(packet.answers || {})) jobAnswers[qKey(k)] = v;
  if (packet.coverLetter) jobAnswers[qKey('Cover letter')] = packet.coverLetter;
  const ctx = { profile: readJson(args.profile) || {}, prefs: readJson(args.prefs) || {}, job: { id: 'one', title: args.title || '', company: args.company || '', category: args.category || 'interpreting', ...(packet.job || {}) }, bank: { jobs: {} }, files: { resume: args.resume || null, coverLetter: packet.coverLetterFile || null } };
  ctx.bank.jobs[ctx.job.id] = jobAnswers;
  const shots = args.shots ? path.resolve(args.shots) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const browser = await launch();
  try {
    const r = await workPosting(browser, url, ctx, { submit: !!args.submit, inspect: cmd === 'inspect', shots });
    r.cmd = cmd;
    return r;
  } finally { await browser.close(); }
}

if (process.argv[1]?.endsWith('apply.mjs')) {
  run(process.argv.slice(2))
    .then((r) => { process.stdout.write(`${JSON.stringify(r, null, 2)}\n`); process.exit(r.ok ? 0 : 2); })
    .catch((e) => { process.stdout.write(`${JSON.stringify({ ok: false, error: String(e.stack || e) })}\n`); process.exit(1); });
}
