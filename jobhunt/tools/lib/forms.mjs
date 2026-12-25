// Opens, reads, fills and submits online application forms.
// It never solves CAPTCHAs, signs in, creates accounts or gets past a bot check: those come
// back as `blockers` so a person can finish the application.

import path from 'node:path';

const ACCOUNT_ATS = ['workday', 'icims', 'taleo', 'successfactors'];

export function resolveFormUrl(raw) {
  const u = new URL(raw);
  const host = u.hostname;
  const parts = u.pathname.split('/').filter(Boolean);
  const done = (ats) => ({ ats, formUrl: u.href });
  if (/(^|\.)greenhouse\.io$/.test(host)) return done('greenhouse');
  if (/^jobs(\.eu)?\.lever\.co$/.test(host)) {
    if (parts.length >= 2 && parts[2] !== 'apply') u.pathname = `/${parts[0]}/${parts[1]}/apply`;
    return done('lever');
  }
  if (host === 'jobs.ashbyhq.com') {
    if (parts.length >= 2 && parts[2] !== 'application') u.pathname = `/${parts[0]}/${parts[1]}/application`;
    return done('ashby');
  }
  if (host === 'apply.workable.com') {
    const j = parts.indexOf('j');
    if (j >= 0 && parts[j + 1] && parts[j + 2] !== 'apply') u.pathname = `/${parts.slice(0, j + 2).join('/')}/apply/`;
    return done('workable');
  }
  if (/careers-page\.com$/.test(host)) {
    if (parts[parts.length - 1] !== 'apply') u.pathname = `/${parts.join('/')}/apply`;
    return done('manatal');
  }
  if (/\.zohorecruit\.[a-z.]+$/.test(host)) return done('zohorecruit');
  if (/\.breezy\.hr$/.test(host)) return done('breezy');
  if (/\.teamtailor\.com$/.test(host)) return done('teamtailor');
  if (/\.bamboohr\.com$/.test(host)) return done('bamboohr');
  if (/\.freshteam\.com$/.test(host)) return done('freshteam');
  if (/\.recruitee\.com$/.test(host)) return done('recruitee');
  if (/\.keka\.com$/.test(host)) return done('keka');
  if (/\.applytojob\.com$/.test(host)) return done('jazzhr');
  if (/dover\.com$/.test(host)) return done('dover');
  if (/recruiterflow\.com$/.test(host)) return done('recruiterflow');
  if (/myworkdayjobs\.com$|myworkdaysite\.com$/.test(host)) return done('workday');
  if (/icims\.com$/.test(host)) return done('icims');
  if (/taleo\.net$/.test(host)) return done('taleo');
  if (/successfactors\.(com|eu)$/.test(host)) return done('successfactors');
  if (/smartrecruiters\.com$/.test(host)) return done('smartrecruiters');
  return done('generic');
}

export const norm = (s) => String(s ?? '').toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[*✱:?()]/g, ' ').replace(/\s+/g, ' ').trim();

// Picks the option that best matches a wanted value: exact, then containment, then word overlap.
export function bestMatch(wanted, options) {
  const w = norm(wanted);
  if (!w || !options?.length) return null;
  const list = options.map((o) => ({ o, n: norm(o) })).filter((x) => x.n);
  const exact = list.find((x) => x.n === w);
  if (exact) return exact.o;
  if (w === 'yes' || w === 'no') {
    const yn = list.find((x) => new RegExp(`^${w}\\b`).test(x.n));
    return yn ? yn.o : null;
  }
  const word = (a, b) => a.startsWith(b) && !/[a-z0-9]/.test(a[b.length] || ' ');
  const starts = list.find((x) => word(x.n, w)) || list.find((x) => x.n.length > 2 && word(w, x.n));
  if (starts) return starts.o;
  const within = (hay, needle) => { const i = hay.indexOf(needle); return i >= 0 && !/[\p{L}\p{N}]/u.test(hay[i - 1] || ' ') && !/[\p{L}\p{N}]/u.test(hay[i + needle.length] || ' '); };
  const contains = list.find((x) => w.length > 2 && within(x.n, w)) || list.find((x) => x.n.length > 3 && within(w, x.n));
  if (contains) return contains.o;
  // Words that prove nothing ("Bachelor's Degree" and "Engineer's Degree" share two of three).
  const words = (t) => t.replace(/\b(bachelor|associate|master)s\b/g, '$1').split(/[^\p{L}\p{N}+]+/u).filter((x) => x && !/^(s|a|an|the|of|in|or|and|to|degree|level|years?|other)$/.test(x));
  const ww = new Set(words(w));
  let best = null;
  let bestScore = 0;
  for (const x of list) {
    const xs = words(x.n);
    if (!xs.length) continue;
    const score = xs.filter((t) => ww.has(t)).length / Math.max(xs.length, ww.size);
    if (score > bestScore) { best = x.o; bestScore = score; }
  }
  return bestScore > 0.5 ? best : null;
}

// Runs inside the page. Lists every fillable control (open shadow roots included) and tags
// each with data-jh so it can be found again.
export function extractFieldsInPage() {
  const clean = (s) => (s || '').replace(/SVGs not supported by this browser\.?/g, ' ').replace(/\s+/g, ' ').trim();
  const all = (root, sel, out = []) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.matches(sel)) out.push(el);
      if (el.shadowRoot) all(el.shadowRoot, sel, out);
    }
    return out;
  };
  const shown = (el) => {
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return st.visibility !== 'hidden' && st.display !== 'none' && (r.width > 0 || r.height > 0);
  };
  const up = (el) => el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  // A styled radio or checkbox often hides the real input, so look at what surrounds it.
  const usable = (el, type) => {
    if (type === 'file') return true;
    if (shown(el)) return true;
    if (!['radio', 'checkbox'].includes(type)) return false;
    const l = (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest('label') || up(el);
    return !!l && shown(l);
  };
  const byIds = (el, attr) => clean((el.getAttribute(attr) || '').split(/\s+/).filter(Boolean).map((id) => el.getRootNode().getElementById?.(id)?.innerText || '').join(' '));
  // Lever puts the question in .application-label and option text beside each box.
  const lever = (el) => { const q = el.closest('.application-question, .application-additional, li'); const l = q?.querySelector('.application-label'); return l ? clean((l.querySelector('.text') || l).innerText) : ''; };
  const choice = (el) => ['radio', 'checkbox'].includes(el.type);
  const ownLabel = (el) => {
    if (!choice(el) && lever(el)) return lever(el);
    if (el.id) {
      const l = el.getRootNode().querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l && clean(l.innerText)) return clean(l.innerText);
    }
    const lb = byIds(el, 'aria-labelledby');
    if (lb) return lb;
    const anc = el.closest('label');
    if (anc) {
      const c = anc.cloneNode(true);
      c.querySelectorAll('input,select,textarea,option').forEach((n) => n.remove());
      if (clean(c.textContent)) return clean(c.textContent);
    }
    return clean(el.getAttribute('aria-label')) || clean(el.getAttribute('label'));
  };
  // Nearest text before the control, climbing out until some is found.
  const nearLabel = (el, skip) => {
    if (lever(el)) return lever(el);
    const fs = el.closest('fieldset');
    const lg = fs?.querySelector('legend') || (fs && choice(el) ? [...fs.querySelectorAll('label, [class*="question-title"]')].find((l) => !l.querySelector('input') && !(l.htmlFor && ['radio', 'checkbox'].includes(document.getElementById(l.htmlFor)?.type))) : null);
    if (lg && clean(lg.innerText)) return clean(lg.innerText);
    const grp = el.closest('[role="radiogroup"], [role="group"]');
    if (grp) {
      const t = byIds(grp, 'aria-labelledby') || clean(grp.getAttribute('aria-label'));
      if (t) return t;
    }
    let box = up(el);
    for (let i = 0; box && i < 8 && box.tagName !== 'FORM' && box.tagName !== 'BODY'; i++, box = up(box)) {
      let best = '';
      for (const c of box.querySelectorAll('label, legend, h2, h3, h4, h5, p, span, div, strong')) {
        if (c.contains(el) || !(c.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (c.querySelector('input,select,textarea,label input') || c.closest('[role="listbox"], .iti__country-list, script, style')) continue;
        if (skip && skip(c)) continue;
        const t = clean(c.innerText);
        if (t && t.length > 1 && t.length < 600 && !/^[*✱]$/.test(t)) best = t;
      }
      if (best) return best;
    }
    return '';
  };
  const strip = (s) => s.replace(/\s*[*✱]\s*required\s+/i, ': ').replace(/^\s*(required[.:]\s+|[*✱]+\s*)/i, '').replace(/\s*[*✱]*\s*\(?\brequired\)?\.?\s*$/i, '').replace(/\s*[*✱]+\s*$/, '').replace(/\s*\(optional\)\s*$/i, '').trim();
  const starred = (s) => /[*✱]\s*required\b/i.test(s || '') || /^\s*[*✱]|[*✱]\s*$|\(required\)|[*✱]\s*required\s*$|^\s*required\b/i.test(s || '');
  const req = (el, label) => {
    if (el.required || el.getAttribute('aria-required') === 'true' || el.closest('[data-question-mandatory="true"]') || starred(label)) return true;
    let b = up(el);
    for (let i = 0; b && i < 4; i++, b = up(b)) {
      if (b.querySelectorAll('input:not([type=hidden]),select,textarea').length > 1 && !['radio', 'checkbox'].includes(el.type)) break;
      if (/\brequired\b/i.test(typeof b.className === 'string' ? b.className : '') || b.querySelector(':scope .required, :scope .asterisk, :scope [class*="_required"]')) return true;
    }
    return false;
  };

  // Button text on upload boxes says nothing about which file is wanted.
  const FILEISH = /^(or |and )?(attach|upload|uploading|browse|choose|select|drop|drag|replace|remove|apply using|use my|import|supports|accepted|max|cv\.pdf|analy[sz]ing|\.?pdf|allow access|\d+ ?mb)/i;
  const out = [];
  const groups = new Map();
  const els = all(document, 'input, select, textarea');
  els.forEach((el, i) => {
    const type = (el.getAttribute('type') || (el.tagName === 'INPUT' ? 'text' : el.tagName)).toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image', 'search', 'password'].includes(type)) return;
    if (el.disabled || el.readOnly && type !== 'file' && el.getAttribute('role') !== 'combobox' && !el.closest('[role="combobox"]')) return;
    const pick = ['radio', 'checkbox'].includes(type); // Workable hides the real radio and draws its own.
    if (!pick && el.tabIndex === -1 && el.getAttribute('aria-hidden') === 'true') return;
    if (type !== 'file' && (pick ? up(el) : el)?.closest('[aria-hidden="true"]')) return;
    if (/^(g-recaptcha-response|h-captcha-response|cf-turnstile-response)/.test(el.name || el.id || '')) return;
    if (el.closest('#onetrust-consent-sdk, #CybotCookiebotDialog, [id*="cookie" i][role="dialog"], [class*="cookie" i][role="dialog"], nav, header form')) return;
    if (!usable(el, type)) return;
    el.setAttribute('data-jh', `f${i}`);
    const selector = `[data-jh="f${i}"]`;
    const sameName = el.name ? els.filter((x) => x.type === el.type && x.name === el.name).length : 0;
    const set = type === 'checkbox' ? el.closest('fieldset, [role="group"]') : null;
    const setSize = set ? set.querySelectorAll('input[type=checkbox]').length : 0;
    const bySet = set && setSize < 60 && set.querySelectorAll('input:not([type=checkbox]):not([type=hidden]), select, textarea').length <= 1 && (setSize > 1 || !!set.querySelector('legend'));
    if (type === 'radio' || (type === 'checkbox' && (sameName > 1 || bySet))) {
      if (bySet && !set.dataset.jhSet) set.dataset.jhSet = `s${i}`;
      const gk = bySet ? `set:${set.dataset.jhSet}` : `${type}:${el.name || nearLabel(el)}`;
      const isChoice = (c) => !!c.closest('label')?.querySelector('input') || !!(c.closest('label')?.htmlFor && document.getElementById(c.closest('label').htmlFor)?.name === el.name);
      if (!groups.has(gk)) {
        const label = nearLabel(el, isChoice) || el.name;
        const g = { key: el.name || `group${i}`, type: type === 'radio' ? 'radio' : 'checkboxes', label: strip(label), required: req(el, label), choices: [] };
        groups.set(gk, g);
        out.push(g);
      }
      const g = groups.get(gk);
      g.choices.push({ label: ownLabel(el) || clean(up(el)?.innerText) || el.value, selector });
      if (el.required) g.required = true;
      return;
    }
    const own = ownLabel(el);
    const near = own && own.length > 2 && !(type === 'file' ? FILEISH : /^(attach|upload|browse|choose|select)( a)?( file)?\b/i).test(own) ? '' : type === 'file' ? nearLabel(el, (c) => FILEISH.test(clean(c.innerText)) || clean(c.innerText).length > 160) : nearLabel(el);
    let label = near || own || clean(el.getAttribute('placeholder')) || el.name || el.id || '';
    const ph = clean(el.getAttribute('placeholder'));
    // Two boxes under one heading ("Full Name": first, last): the placeholder tells them apart.
    if (near && ph && out.length && out[out.length - 1].raw === near) label = ph;
    if (near && ph && /^(full )?name$|^experience$|^i am currently working/i.test(strip(near)) && /first|last|company|title|date/i.test(ph)) label = ph;
    const combo = el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox' || el.getAttribute('aria-autocomplete') === 'list';
    const f = { raw: near, key: el.name || el.id || `f${i}`, id: el.id || '', selector, label: strip(label), hint: clean(el.getAttribute('placeholder')), attr: `${el.getAttribute('data-testid') || ''} ${el.name || ''} ${el.id || ''}`, type: combo ? 'combobox' : el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : type, required: req(el, label) || starred(own) || starred(near) };
    if (el.tagName === 'SELECT') {
      f.options = [...el.options].filter((o) => o.value !== '' && !/^(-+\s*)?(select|choose|please select|none selected)\b|^-+/i.test(o.text.trim())).map((o) => clean(o.text));
      f.multiple = el.multiple;
    }
    if (el.maxLength > 0) f.maxLength = el.maxLength;
    if (el.value && !['checkbox', 'file'].includes(type)) f.prefilled = clean(String(el.value)).slice(0, 80);
    if (type === 'file' && el.accept) f.accept = el.accept;
    out.push(f);
  });
  // Ashby draws Yes/No questions as two plain buttons.
  document.querySelectorAll('div[class*="_yesno"]').forEach((box, i) => {
    const bs = [...box.querySelectorAll('button')];
    if (bs.length !== 2) return;
    const label = nearLabel(bs[0], (c) => box.contains(c));
    bs.forEach((b, k) => b.setAttribute('data-jh', `yn${i}_${k}`));
    const hid = box.querySelector('input')?.getAttribute('data-jh');
    const at = hid ? out.findIndex((f) => f.selector === `[data-jh="${hid}"]`) : -1;
    const g = { key: `yesno${i}`, type: 'buttons', label: strip(label), required: starred(label) || !!box.closest('[class*="_required"]') || !!box.parentElement?.querySelector('[class*="_required"]'), choices: bs.map((b, k) => ({ label: clean(b.innerText), selector: `[data-jh="yn${i}_${k}"]` })) };
    if (at >= 0) out.splice(at, 1, g); else out.push(g);
  });
  for (const f of out) delete f.raw;
  return out;
}

// Runs inside the page. Reports anything that stops an automatic application.
export function detectBlockersInPage() {
  const res = { blockers: [], notes: [] };
  const text = document.body ? document.body.innerText : '';
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) !== 0 && r.width > 30 && r.height > 30 && r.bottom > 0 && r.right > 0;
  };
  const frames = [...document.querySelectorAll('iframe')];
  const challenge = frames.some((f) => {
    const s = f.src || '';
    if (/recaptcha/.test(s) && /anchor/.test(s) && !/size=invisible/.test(s)) return visible(f);
    if (/recaptcha.*bframe/.test(s)) return visible(f) && f.getBoundingClientRect().height > 200;
    if (/hcaptcha/i.test(s + f.title)) { const r = f.getBoundingClientRect(); return /frame=checkbox/.test(s) ? visible(f) : r.height > 200 && r.top > -50 && r.top < innerHeight; }
    if (/challenges\.cloudflare\.com/.test(s)) return visible(f);
    return false;
  }) || [...document.querySelectorAll('.g-recaptcha, .h-captcha, .cf-turnstile')].some((el) => el.getAttribute('data-size') !== 'invisible' && visible(el))
    || [...document.querySelectorAll('input')].some((el) => /captcha/i.test(`${el.name} ${el.id} ${el.placeholder} ${el.closest('[class*="captcha" i]') ? 'captcha' : ''}`) && el.type !== 'hidden' && visible(el));
  if (challenge) res.blockers.push('captcha');
  else if (document.querySelector('script[src*="recaptcha"], script[src*="hcaptcha"], .grecaptcha-badge, .g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*="recaptcha"], iframe[src*="hcaptcha"]')) res.notes.push('invisible_captcha');
  if (/performing security verification|checking your browser|verify you are human|just a moment/i.test(`${document.title} ${text.slice(0, 600)}`)) res.blockers.push('bot_check');
  if (/(security|verification) code (was |has been )?sent|enter the (security |verification )?code|check your email for (a|the) code/i.test(text)) res.blockers.push('email_code');
  const pw = [...document.querySelectorAll('input[type=password]')].some(visible);
  if (pw || /sign in to apply|log ?in to apply|create an account to apply|sign up to apply/i.test(text)) res.blockers.push('login_required');
  if (/no longer (accepting applications|available|open|active)|position has been (filled|closed)|(job|posting|position|role|vacancy) (posting )?(has |is |was )?(been )?(now )?(expired|closed|unpublished|archived)|page not found|job not found|couldn.t find (this|the|that) (job|page|posting)|not accepting applications/i.test(text.slice(0, 4000)) || /[?&]error=true/.test(location.search)) res.blockers.push('job_closed');
  return res;
}

export function confirmationInPage(ignore = []) {
  const text = document.body ? document.body.innerText : '';
  const found = [...text.matchAll(/(thank(s| you)[^.\n]{0,90}(appl|submi|interest)[^.\n]*|(your )?application (has been |was |is )?(successfully )?(submitted|received|sent)[^.\n]*|(we('|’)ve|we have) (successfully )?received your (application|details|submission)[^.\n]*|(successfully|you('|’)ve|you have) (submitted|applied)[^.\n]*|application complete[^.\n]*)/gi)].map((x) => x[0].trim()).filter((x) => !ignore.includes(x));
  // Browser-side checks can block a form without any message in the page.
  const bad = [...document.querySelectorAll('input:invalid, select:invalid, textarea:invalid')].filter((e) => e.willValidate).map((e) => `needs an answer: ${(e.closest('fieldset')?.innerText || e.labels?.[0]?.innerText || e.name || e.id || '').replace(/\s+/g, ' ').trim().slice(0, 90)}`);
  const errs = [...document.querySelectorAll('[aria-invalid="true"], .error, .field-error, .errorMessage, .error-message, .invalid-feedback, [class*="errorMsg"], [class*="error-msg"], [role="alert"], [data-ui="error"], .help-block')]
    .filter((e) => e.getBoundingClientRect().height > 0)
    .map((e) => (e.innerText || e.getAttribute('aria-label') || e.getAttribute('name') || e.id || '').replace(/\s+/g, ' ').trim()).filter((t) => t && t.length < 200);
  // Some sites print the complaint in a plain element with no error class.
  for (const e of document.querySelectorAll('p,span,div,small,li')) if (!e.children.length && e.getBoundingClientRect().height > 0 && /^\W*(this field is required|this is a required field|please (fill|complete|answer|select) .{0,40}|required field)\W*$/i.test((e.textContent || '').trim())) errs.push(`${(e.parentElement?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 100)}`);
  return { confirmation: found[0]?.slice(0, 200) || null, all: found.slice(0, 40), errors: [...new Set(errs)].slice(0, 8), invalid: [...new Set(bad)].slice(0, 8) };
}

const settle = (page, ms = 6000) => page.waitForLoadState('networkidle', { timeout: ms }).catch(() => {});

// Declines optional cookies so the banner doesn't cover the form.
export async function dismissCookies(page) {
  const btn = page.locator('button, a[role=button], [role=button]').filter({ hasText: /^\s*(decline( all)?( non-necessary| non-essential| optional)?( cookies)?|reject( all)?( cookies)?|decline all non-necessary cookies|only necessary( cookies)?|necessary (cookies )?only|deny|refuse( all)?|use necessary cookies only|continue without accepting)\s*$/i });
  if (await btn.count().catch(() => 0)) await btn.first().click({ timeout: 2500 }).catch(() => {});
}

const APPLY = /^\s*(apply( now| here| online| today| to position| to this (job|position)| for (this|the)? ?(job|position|role|vacancy)| with (cv|resume)| manually)?|i['’]?m interested|i am interested|start (my |your )?application|submit (your )?(application|resume|cv))\s*!?\s*$/i;

export async function openForm(page, ats, formUrl, rawUrl = formUrl) {
  if (ats === 'recruitee' && /#\d+$/.test(rawUrl)) {
    const id = Number(rawUrl.split('#')[1]);
    const u = new URL(rawUrl);
    const d = await (await fetch(`${u.origin}/api/offers/`)).json();
    const o = (d.offers || []).find((x) => x.id === id);
    if (!o) return { fields: [], closed: true };
    formUrl = o.careers_apply_url || `${o.careers_url}/c/new`;
  }
  const res = await page.goto(formUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (res && [404, 410].includes(res.status())) return { fields: [], closed: true };
  await settle(page, 7000);
  await dismissCookies(page);
  const count = (fs) => fs.filter((f) => f.type !== 'file' && !/search|link to this job|select location|select department|copy link/i.test(f.label)).length;
  let fields = await page.evaluate(extractFieldsInPage);
  for (let step = 0; step < 3 && count(fields) < 2; step++) {
    const frame = await page.$('iframe[src*="greenhouse.io"], iframe[src*="lever.co"], iframe[src*="ashbyhq.com"], iframe[src*="workable.com"], iframe[src*="applytojob.com"]');
    if (frame) {
      await page.goto(new URL(await frame.getAttribute('src'), page.url()).href, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } else {
      const btns = page.locator('a, button, [role=button], input[type=submit]').filter({ hasText: APPLY });
      let target = null;
      for (let i = 0; i < Math.min(await btns.count(), 6); i++) if (await btns.nth(i).isVisible().catch(() => false)) { target = btns.nth(i); break; }
      if (!target) { if (step === 0) { await page.waitForTimeout(2500); fields = await page.evaluate(extractFieldsInPage); continue; } break; }
      const href = await target.getAttribute('href').catch(() => null);
      const popup = page.waitForEvent('popup', { timeout: 2500 }).catch(() => null);
      if (href && /^https?:/.test(href) && !/linkedin|indeed/.test(href) && !href.includes('#')) await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 45000 });
      else {
        await target.click({ timeout: 6000 }).catch(() => target.evaluate((el) => el.click()).catch(() => {}));
        const p = await popup;
        if (p) { const u = p.url(); await p.close().catch(() => {}); if (/^https?:/.test(u)) await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 45000 }); }
      }
    }
    await settle(page, 6000);
    await page.waitForTimeout(700);
    await dismissCookies(page);
    fields = await page.evaluate(extractFieldsInPage);
  }
  return { fields };
}

const openOptions = async (page, loc) => {
  const id = (await loc.getAttribute('aria-controls').catch(() => null)) || (await loc.getAttribute('aria-owns').catch(() => null));
  if (id && await page.locator(`[id="${id}"]`).count().catch(() => 0)) {
    const o = page.locator(`[id="${id}"] [role="option"], [id="${id}"] li, [id="${id}"][role="listbox"] > *`);
    if (await o.count()) return o;
  }
  return page.locator('[role="option"]:visible, .select__option:visible, [class*="-option"]:visible, .pac-item:visible, lyte-drop-item:visible, .ui-menu-item:visible');
};
const texts = async (o, max = 80) => (await o.allInnerTexts().catch(() => [])).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s && !/^no (options|results)|^loading/i.test(s)).slice(0, max);

export async function comboboxOptions(page, f) {
  const loc = page.locator(f.selector).first();
  try {
    await loc.click({ timeout: 2500 });
    await page.waitForTimeout(350);
    const t = await texts(await openOptions(page, loc));
    await loc.press('Escape', { timeout: 1000 }).catch(() => {});
    return t;
  } catch { return []; }
}

export async function fillField(page, f, value) {
  const loc = page.locator(f.selector || 'body').first();
  const tick = async (sel) => {
    const l = page.locator(sel).first();
    await l.check({ force: true, timeout: 3000 }).catch(async () => {
      await l.evaluate((el) => { const lab = (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest('label') || el; lab.click(); });
    });
  };
  switch (f.type) {
    case 'file':
      await loc.setInputFiles(value, { timeout: 10000 });
      return value;
    case 'select': {
      const wants = Array.isArray(value) ? value : [value];
      const pick = wants.map((v) => bestMatch(v, f.options)).find(Boolean);
      if (!pick) throw new Error(`no option matches "${value}"`);
      const idx = await loc.evaluate((el, want) => [...el.options].findIndex((o) => o.text.replace(/\s+/g, ' ').trim() === want), pick);
      await loc.selectOption({ index: idx }, { force: true, timeout: 4000 });
      return pick;
    }
    case 'buttons':
    case 'radio': {
      const wants = Array.isArray(value) ? value : [value];
      const pick = wants.map((v) => bestMatch(v, f.choices.map((c) => c.label))).find(Boolean);
      if (!pick) throw new Error(`no choice matches "${value}"`);
      const sel = f.choices.find((c) => c.label === pick).selector;
      if (f.type === 'buttons') await page.locator(sel).first().click({ timeout: 3000 }); else await tick(sel);
      return pick;
    }
    case 'checkboxes': {
      const wanted = Array.isArray(value) ? value : String(value).split(/\s*[,;]\s*/);
      const picked = [];
      for (const w of wanted) {
        const pick = bestMatch(w, f.choices.map((c) => c.label));
        if (pick && !picked.includes(pick)) { await tick(f.choices.find((c) => c.label === pick).selector); picked.push(pick); }
      }
      if (!picked.length) throw new Error(`no choice matches "${value}"`);
      return picked;
    }
    case 'checkbox': {
      const on = value === true || /^(y|yes|true|1|agree|i agree|checked)$/i.test(String(value));
      if (on) await tick(f.selector);
      return on;
    }
    case 'combobox': {
      const wants = Array.isArray(value) ? value : [value];
      const show = async () => {
        await loc.click({ timeout: 3000 }).catch(() => loc.focus({ timeout: 2000 })); // Something may sit on top of it.
        await page.waitForTimeout(250);
        let o = await openOptions(page, loc);
        for (const k of ['ArrowDown', 'click']) { // The click may have closed a list that was already open.
          if (await o.count()) break;
          if (k === 'click') await loc.click({ timeout: 2000 }).catch(() => {}); else await loc.press(k, { timeout: 1000 }).catch(() => {});
          await page.waitForTimeout(250);
          o = await openOptions(page, loc);
        }
        return o;
      };
      const typed = await loc.evaluate((el) => el.tagName === 'INPUT' && !el.readOnly).catch(() => false);
      for (const w of wants) {
        let opts = await show();
        let pick = bestMatch(w, await texts(opts, 400));
        if (!pick && typed) {
          await loc.fill(String(w)).catch(() => loc.pressSequentially(String(w), { delay: 15 }).catch(() => {}));
          await page.waitForTimeout(900);
          opts = await openOptions(page, loc);
          pick = bestMatch(w, await texts(opts, 200)) || bestMatch(String(w).split(',')[0], await texts(opts, 200));
        }
        if (pick) {
          const n = await opts.count();
          for (let i = 0; i < Math.min(n, 400); i++) {
            if ((await opts.nth(i).innerText().catch(() => '')).replace(/\s+/g, ' ').trim() === pick) { await opts.nth(i).click({ timeout: 2000 }).catch(() => opts.nth(i).evaluate((el) => el.click())); await page.waitForTimeout(150);
              if (await loc.evaluate((el, want) => { let b = el; for (let k = 0; k < 7 && b.parentElement; k++) { b = b.parentElement; if ((b.innerText || '').includes(want)) return false; if ([...b.querySelectorAll('input,textarea')].some((x) => x.value.includes(want))) return false; } return true; }, pick).catch(() => false)) throw new Error(`"${pick}" was picked but did not stay`);
              return pick; }
          }
        }
        if (typed) await loc.fill('', { timeout: 2000 }).catch(() => {});
        await loc.press('Escape').catch(() => {});
      }
      throw new Error(`no option matches "${wants[0]}"`);
    }
    default: {
      let v = String(value);
      if (f.type === 'number') v = v.replace(/[^\d.]/g, '');
      if (f.type === 'date') { const d = new Date(v); if (!isNaN(d)) v = d.toISOString().slice(0, 10); }
      if (/date-picker|datepicker|start-date|end-date/.test(`${f.attr || ''}`) && /^[A-Z][a-z]{2} \d{4}$/.test(v)) { // A month picker that ignores typing.
        const [mon, year] = v.split(' ');
        await loc.click({ timeout: 3000 });
        const pop = page.locator('.react-datepicker').last();
        if (await pop.locator('.react-datepicker__monthPicker').count().catch(() => 0)) {
          for (let i = 0; i < 12; i++) {
            const shown = Number((await pop.locator('.react-datepicker-year-header').innerText()).match(/\d{4}/)?.[0]);
            if (!shown || shown === Number(year)) break;
            await pop.locator(`.react-datepicker__navigation--${shown > Number(year) ? 'previous' : 'next'}`).click({ timeout: 2000 });
          }
          await pop.locator('.react-datepicker__month-text', { hasText: mon }).click({ timeout: 2000 });
          return v;
        }
      }
      if (f.maxLength && v.length > f.maxLength) v = `${v.slice(0, f.maxLength - 1).replace(/\s+\S*$/, '')}`;
      await loc.fill(v, { timeout: 5000 }).catch(async () => { await loc.click({ force: true, timeout: 2000 }); await loc.pressSequentially(v, { delay: 4 }); });
      return v;
    }
  }
}

// Waits for CV uploads and "analysing" spinners so the form isn't sent half-loaded.
export async function waitForUploads(page) {
  await settle(page, 8000);
  for (let i = 0; i < 16; i++) {
    const busy = await page.evaluate(() => /analy[sz]ing (your )?resume|uploading|parsing (your )?(resume|cv)|processing (your )?(resume|cv)/i.test(document.body?.innerText || '')).catch(() => false);
    if (!busy) return;
    await page.waitForTimeout(500);
  }
}

// A greyed-out Submit button after filling means the form still wants something the tool can't see.
export async function submitIsOff(page) {
  // A locator, not document.querySelector: some sites build the form inside web components.
  const buttons = page.locator('button, input[type=submit]');
  const off = () => buttons.evaluateAll((all) => {
    const re = /^\s*(submit( (my |your )?(application|form|resume|cv))?|send( (my )?application)?|apply( now)?|complete application|finish( application)?)\s*$/i;
    const b = all.filter((x) => x.offsetParent && re.test(x.innerText || x.value || ''));
    return b.length > 0 && b.every((x) => x.disabled || x.getAttribute('aria-disabled') === 'true');
  }).catch(() => false);
  for (let i = 0; i < 4; i++) { if (!(await off())) return false; await page.waitForTimeout(400); }
  return true;
}
export async function submitForm(page, { maxSteps = 5 } = {}) {
  for (let step = 0; step < maxSteps; step++) {
    const all = page.locator('button, input[type=submit], [role=button]');
    const label = /^\s*(submit( (my |your )?(application|form|resume|cv))?|send( (my )?application)?|apply( now| for (this|the) (job|position|role))?|complete application|finish( application)?|submit now|submit & apply)\s*$/i;
    const pickBtn = async (re) => {
      const c = all.filter({ hasText: re });
      for (let i = (await c.count()) - 1; i >= 0; i--) if (await c.nth(i).isVisible().catch(() => false)) return c.nth(i);
      const v = page.locator('input[type=submit]');
      for (let i = (await v.count()) - 1; i >= 0; i--) if (re.test((await v.nth(i).getAttribute('value').catch(() => '')) || '') && await v.nth(i).isVisible().catch(() => false)) return v.nth(i);
      return null;
    };
    let target = await pickBtn(label);
    let next = false;
    if (!target) { target = await pickBtn(/^\s*(next( step)?|continue|save (and|&) continue|proceed)\s*$/i); next = !!target; }
    if (!target) { const t = page.locator('button[type=submit]:visible, input[type=submit]:visible').last(); if (await t.count()) target = t; }
    if (!target) return { submitted: false, error: 'no submit button found' };
    if (next) return { submitted: false, error: 'more steps', nextStep: true, target };
    const before = page.url();
    // Some sites refuse a form without a word on the page, so keep what their server said.
    const replies = [];
    const onReply = async (r) => {
      if (r.request().method() !== 'POST' || /google|facebook|segment|sentry|datadog|analytics|hotjar|linkedin|amplitude|mixpanel|cloudflare|hcaptcha|doubleclick/i.test(r.url())) return;
      const text = await r.text().catch(() => '');
      replies.push(`${r.status()} ${r.url().replace(/^https:\/\//, '').split('?')[0].slice(0, 80)} ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
    };
    page.on('response', onReply);
    const done = (x) => { page.off('response', onReply); return { ...x, replies: replies.slice(-6) }; };
    // Words like "thank you for your interest" can already be in the advert, so only new text counts.
    const old = (await page.evaluate(confirmationInPage).catch(() => ({ all: [] }))).all || [];
    await target.click({ timeout: 10000 }).catch(() => target.evaluate((el) => el.click()));
    for (let i = 0; i < 50; i++) {
      await page.waitForTimeout(500);
      const url = page.url();
      const urlHit = url !== before && /thank|confirm|success|submitted|applied/i.test(url);
      const state = await page.evaluate(confirmationInPage, old).catch(() => ({ confirmation: null, errors: [] }));
      if (urlHit || state.confirmation) return done({ submitted: true, confirmation: state.confirmation || url });
      const blk = await page.evaluate(detectBlockersInPage).catch(() => ({ blockers: [] }));
      const b = blk.blockers.filter((x) => ['captcha', 'bot_check', 'email_code'].includes(x));
      if (!b.length && i % 4 === 3) { // Cloudflare draws its "Verify you are human" box where page scripts cannot see it.
        for (const f of page.frames()) if (/challenges\.cloudflare\.com/.test(f.url())) { const box = await f.frameElement().then((e) => e.boundingBox()).catch(() => null); if (box && box.height > 40 && box.width > 100) { b.push('captcha'); break; } }
      }
      if (b.length) return done({ submitted: false, error: `${b[0]} after pressing submit`, blockers: b });
      const said = `${replies.join(' ')} ${await page.evaluate(() => (document.body?.innerText || '').slice(0, 6000)).catch(() => '')}`;
      if (/already (applied|submitted an application)/i.test(said)) return done({ submitted: false, already: true, error: 'the site says she has already applied' });
      if (/email_verification_needed|(verify|confirm) your email|click the (verification|confirmation) link/i.test(said)) return done({ submitted: false, error: 'email link after pressing submit', blockers: ['email_link'] });
      if (i > 7 && !state.errors.length && state.invalid?.length) return done({ submitted: false, error: 'form reported errors', formErrors: state.invalid });
      if (i > 5 && state.errors.length) return done({ submitted: false, error: 'form reported errors', formErrors: state.errors });
    }
    return done({ submitted: false, unconfirmed: true, error: 'no confirmation seen after submitting' });
  }
  return { submitted: false, error: 'too many steps' };
}

export const isAccountAts = (ats) => ACCOUNT_ATS.includes(ats);
export const shot = async (page, dir, name) => { if (dir) await page.screenshot({ path: path.join(dir, name), fullPage: true }).catch(() => {}); };
