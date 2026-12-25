import test from 'node:test';
import assert from 'node:assert/strict';
import { eligibility, autoOk, suspicious, laneOf } from '../lib/match.mjs';
const at = (location, text = '', title = 'Operations Assistant', countries = ['in']) => eligibility({ title, location, text, countries });
test('cities that share a name with an Indian one are not taken for India', () => {
  for (const l of ['NCR, NCR, Philippines', 'Manila, NCR, Philippines', 'Hyderabad, Pakistan', 'Taguig City, NCR, Philippines']) assert.equal(at(l).ok, false, l);
  for (const l of ['Delhi NCR', 'Hyderabad, Telangana, India', 'Remote - India', 'Mumbai, MH, India']) assert.equal(at(l).level, 'india', l);
});
test('ads that only hire in another country are dropped even with no location', () => {
  for (const t of ['We build full-time teams in the Philippines.', 'Benefits: 13th Month Pay, HMO', 'Location: Work from anywhere in the Philippines', 'HIRING: MEDICAL VIRTUAL ASSISTANTS in Pakistan']) assert.equal(at('', t).ok, false, t);
  assert.equal(at('', 'Teams in the Philippines and India').ok, true);
});
test('a foreign address needs the ad itself to say it is open wider', () => {
  assert.equal(at('Dallas, Texas, United States').level, 'unclear');
  assert.equal(at('London, United Kingdom', 'We are hiring worldwide.').level, 'worldwide');
  assert.equal(at('Austin, TX', '', 'Coordinator', ['us']).ok, false);
});
test('unclear locations are never sent automatically', () => {
  assert.equal(autoOk({ title: 'Korean Translator', category: 'translation', fit: 90, level: 'unclear', url: 'https://jobs.lever.co/a/b', ats: 'lever' }), false);
});
test('"anywhere in the US" is not worldwide, and filler wording is not enough to send', () => {
  assert.equal(at('Houston, Texas, United States', '100% remote. Work from anywhere in the USA', 'Coordinator', ['us']).ok, false);
  assert.equal(at('Mexico City, Mexico', 'Work from anywhere!', 'Coordinator').level, 'unclear');
  assert.equal(at('Manila, NCR, Philippines', 'Open to candidates of any nationality based in any country').level, 'worldwide');
  assert.equal(at('Daegu, South Korea', 'Remote. Work from anywhere', 'Korean Interpreter').level, 'worldwide');
});
test('ads that look like scams are dropped', () => {
  for (const j of [
    { title: 'Data Entry Clerk', company: 'work from home job', location: 'Phoenix, Arizona, United States' },
    { title: 'Data Entry Clerk', company: 'Acme Works', location: 'Houston, Texas, United States' },
    { title: 'Coordinator', company: 'Acme', location: 'India', text: 'Pay a refundable deposit of Rs 500 to join.' },
    { title: 'Coordinator', company: 'Acme', location: 'India', text: 'Contact HR on Telegram' },
  ]) assert.equal(suspicious(j), true, j.title + j.company);
  assert.equal(suspicious({ title: 'Data Entry Specialist', company: 'Acme', location: 'Mumbai, India', text: '' }), false);
  assert.equal(suspicious({ title: 'Hindi Data Annotator', company: 'LILT', location: 'India (Remote)', text: '' }), false);
});

test('her field comes first, and office jobs are never sent automatically', () => {
  const lane = (title, o = {}) => laneOf({ title, category: 'x', text: '', ...o });
  for (const t of ['Korean Interpreter', 'Hindi Transcriptionist', 'Freelance Linguist', 'Localization Specialist']) assert.equal(lane(t), 'core', t);
  assert.equal(lane('Bilingual Project Coordinator', { text: 'Korean and English' }), 'core');
  assert.equal(lane('Bilingual Customer Success Specialist', { text: 'Dutch or French' }), 'other');
  assert.equal(lane('Guaraní Language Expert'), 'other');
  assert.equal(lane('Project Coordinator', { text: 'You must be fluent in Korean and English.' }), 'near');
  assert.equal(lane('Project Coordinator', { text: 'We have offices in London, Seoul and South Korea.' }), 'other');
  for (const t of ['Recruiter', 'Virtual Assistant', 'Hindi Voice Process Executive', 'Hindi Language Tutor Needed for CBSE Student', 'Hindi Customer Support']) assert.equal(lane(t), 'other', t);
  assert.equal(autoOk({ title: 'Recruiter', fit: 90, level: 'india', category: 'people' }), false);
});
