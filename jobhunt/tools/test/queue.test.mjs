import test from 'node:test';
import assert from 'node:assert/strict';
import { pickQueue, unlocked, outcomeOf, CAPS } from '../autopilot.mjs';
import { pull, jobDoc, poolDocs, batchesOf, needsOf, oneEach, formKey } from '../sync.mjs';

const m = (id, o = {}) => ({ id, title: `Hindi Reviewer ${id}`, company: `Co ${id}`, url: `https://www.careers-page.com/${id}/job/1`, ats: 'manatal', fit: 80, level: 'india', category: 'ai-training', ...o });
const ids = (q) => q.map((x) => x.id);

test('nothing that may already have been sent is sent again', () => {
  const matches = ['a', 'b', 'c', 'd', 'e', 'f'].map((i) => m(i));
  const jobs = [['a', 'applied'], ['b', 'unconfirmed'], ['c', 'ready'], ['d', 'waiting'], ['e', 'skipped']].map(([i, status]) => ({ ...m(i), status, needs: ['captcha'] }));
  assert.deepEqual(ids(pickQueue({ matches, state: { jobs } })), ['f']);
  assert.deepEqual(ids(pickQueue({ matches: [m('a'), m('b')], results: [{ ...m('a'), outcome: 'unconfirmed' }, { ...m('b'), outcome: 'applied' }] })), []);
});
test('a waiting job goes out once every answer it needs is saved', () => {
  const j = { ...m('a'), status: 'waiting', needs: ['pay', 'start'] };
  assert.equal(unlocked(j, { rateUsd: '10' }), false);
  assert.deepEqual(ids(pickQueue({ matches: [], state: { jobs: [j] }, prefs: { rateUsd: '10' } })), []);
  assert.deepEqual(ids(pickQueue({ matches: [], state: { jobs: [j] }, prefs: { rateUsd: '10', availableFrom: 'Immediately' } })), ['a']);
  assert.equal(unlocked({ status: 'ready', nextStep: 'Clear the image check and press Submit' }, { rateUsd: '10' }), false);
  assert.deepEqual(ids(pickQueue({ matches: [], state: { jobs: [{ ...j, attempts: 3 }] }, prefs: { rateUsd: '10', availableFrom: 'x' } })), []);
});
test('no employer is flooded', () => {
  const matches = Array.from({ length: 9 }, (_, i) => m(`x${i}`, { company: 'Acme' }));
  assert.equal(pickQueue({ matches }).length, CAPS.company);
});
test('only a confirmed submission counts as applied', () => {
  const base = { blockers: [], missing: [], failed: [], filled: [] };
  assert.equal(outcomeOf({ ...base, submitted: true }), 'applied');
  assert.equal(outcomeOf({ ...base, unconfirmed: true }), 'unconfirmed');
  const d = jobDoc({ ...m('a'), ...base, outcome: 'unconfirmed', at: '2026-01-01T00:00:00Z' });
  assert.equal(d.status, 'unconfirmed'); assert.match(d.nextStep, /never showed a confirmation/);
});
test('tracker entries say what is needed, and keep her notes', () => {
  const r = { ...m('a'), outcome: 'fact', at: '2026-01-01T00:00:00Z', blockers: [], missing: [{ kind: 'fact', need: 'Expected pay' }, { kind: 'fact', need: 'Notice period' }] };
  assert.deepEqual(needsOf(r), ['pay', 'start']);
  const d = jobDoc(r, { id: 'a', _v: 3, notes: 'mine', history: [{ status: 'new' }] });
  assert.equal(d.notes, 'mine'); assert.equal(d.history.length, 2); assert.equal('_v' in d, false);
});
test('large lists are split to fit the database', () => {
  const docs = poolDocs(Array.from({ length: 3000 }, (_, i) => m(`p${i}`, { why: 'x'.repeat(150) })), new Set());
  assert.equal(docs.reduce((a, d) => a + d.rows.length, 0), 3000);
  assert.ok(docs.every((d) => Buffer.byteLength(JSON.stringify(d)) < 256 * 1024));
  assert.ok(batchesOf(Array.from({ length: 120 }, () => ({ bytes: 10 }))).every((b) => b.length <= 50));
});
test('exports become a work folder', () => {
  const r = pull({ jobs: [{ id: 'a', version: 2, data: { title: 'T' } }], settings: [{ id: 'profile', data: { name: 'N' } }], answers: [{ id: 'q', data: { q: 'Which CAT tools do you use?', a: 'Trados' } }], pool: [{ id: '00', version: 4, data: {} }] });
  assert.equal(r.state.jobs[0]._v, 2); assert.equal(Object.values(r.bank.all)[0], 'Trados'); assert.equal(r.versions['pool/00'], 4);
});
test('an emailed link and an earlier application are told apart from a failure', () => {
  const base = { ...m('a'), missing: [], failed: [], filled: [], at: '2026-01-01T00:00:00Z' };
  assert.equal(outcomeOf({ ...base, blockers: ['email_link'] }), 'hers');
  const d = jobDoc({ ...base, outcome: 'hers', blockers: ['email_link'] }); assert.deepEqual(d.needs, ['email']); assert.match(d.nextStep, /Click it to finish/);
  const e = jobDoc({ ...base, outcome: outcomeOf({ ...base, blockers: [], already: true }), blockers: [] }); assert.equal(e.status, 'applied'); assert.equal(e.appliedAt, undefined);
});
test('prepare-only mode picks forms she must finish, and nothing else', () => {
  const matches = [m('a'), m('b', { ats: 'greenhouse' }), m('c', { ats: 'board' })];
  assert.deepEqual(ids(pickQueue({ matches, prep: true })), ['b']);
  assert.deepEqual(ids(pickQueue({ matches })), ['a']);
});
test('an empty page is an error, not a sent application', () => {
  assert.equal(outcomeOf({ blockers: [], missing: [], failed: [], filled: [] }), 'error');
});
test('office jobs and low pay stay out of the queue', () => {
  assert.deepEqual(ids(pickQueue({ matches: [m('a', { title: 'Recruiter', category: 'people' }), m('b', { pay: 'INR 200k–300k/year' }), m('c')], prefs: { minRateUsd: '6' } })), ['c']);
});

test('one advert from two sources is written once, keeping the result that got furthest', () => {
  const rows = [{ id: 'a', outcome: 'fact' }, { id: 'b', outcome: 'applied' }, { id: 'c', outcome: 'closed' }];
  const got = oneEach(rows, (r) => (r.id === 'c' ? 'c' : 'job'));
  assert.deepEqual(got.map((r) => r.id).sort(), ['b', 'c']);
});

test('two adverts that lead to one form count as one job', () => {
  const a = { id: 'a', url: 'https://x.test/jobs/1', formUrl: 'https://jobs.lever.co/acme/123/apply' }, b = { id: 'b', url: 'https://y.test/z', formUrl: 'https://jobs.lever.co/acme/123' };
  assert.equal(formKey(a), formKey(b));
  assert.equal(formKey({ id: 'c', url: 'https://z.test' }), '');
});

test('a second posting of a job already sent is not sent', () => {
  const sent = { ...m('a', { company: 'Acme International' }), title: 'Personalized Ads Assessor Hindi Language (India)', status: 'applied' };
  const again = m('b', { company: 'Acme International' }); again.title = 'Personalized Ads Assessor (Hindi Speakers)';
  const other = m('c', { company: 'Acme International' }); other.title = 'Personalized Ads Assessor (Korean Speakers)';
  assert.deepEqual(ids(pickQueue({ matches: [again, other], state: { jobs: [sent] } })), ['c']);
});
