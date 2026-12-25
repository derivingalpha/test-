import test from 'node:test';
import assert from 'node:assert/strict';
import { quote, tooLow } from '../lib/pay.mjs';
import { answerField, pickRange } from '../lib/answers.mjs';
import { bestMatch } from '../lib/forms.mjs';

const profile = { name: 'Test Person', firstName: 'Test', lastName: 'Person', email: 't@example.com', phone: '+91-5550100', linkedin: 'https://linkedin.com/in/example', city: 'Navi Mumbai', state: 'Maharashtra', country: 'India', address: '1 Example Road', postalCode: '400001', writing: { bio: 'Interpreter.', first: { operations: 'I run daily tracking.' }, body: { operations: ['At Acme I kept schedules.', 'I wrote guides.'] }, honest: {}, facts: { company: 'Acme', title: 'Interpreter', studyFrom: '2010', studyTo: '2013', schools: ['Test University'], fields: ['Finance'], cities: ['Navi Mumbai', 'Mumbai'], gpa: '8', gpaText: '8/10' } } };
const ask = (label, o = {}) => { const { prefs = {}, job = {}, bank = {}, ...f } = o; return answerField({ label, key: 'k', type: 'text', required: true, ...f, choices: f.choices?.map((c) => ({ label: c })) }, { profile, prefs, job: { id: 'j', title: 'Operations Associate', company: 'Acme', category: 'operations', ...job }, bank, files: { resume: '/cv.pdf' } }); };
const yn = { type: 'radio', choices: ['Yes', 'No'] };

test('work rights are answered for India, and refused elsewhere', () => {
  assert.equal(ask('1. Do you currently have the legal right to work in India without requiring visa sponsorship?', yn).v, 'Yes');
  assert.equal(ask('Are you legally authorized to work in the US?', yn).v, 'No');
  assert.equal(ask('Are you legally authorised to work in India?', yn).v, 'Yes');
  assert.equal(ask('Will you require sponsorship to work in the US?', yn).v, 'Yes');
  assert.equal(ask('Do you currently live in Bangalore?', yn).v, 'No');
});
test('degree options never land on the wrong degree', () => {
  const o = ["Associate's Degree", 'Bachelor’s Degree', "Engineer's Degree", "Master's Degree"];
  assert.equal(ask('Degree', { type: 'select', options: o }).v, 'Bachelor’s Degree');
  assert.equal(bestMatch("Bachelor's Degree", ["Engineer's Degree", "Master's Degree"]), null);
  assert.equal(ask('Degree', { type: 'select', options: ['Bachelor of Arts', 'Bachelor of Science', 'Other'] }).v, 'Other');
});
test('only she can give pay, dates, shifts and equipment', () => {
  for (const q of ['Expected salary', 'What is your expected hourly pay rate in USD, considering the applicable compensation range for your country of residence?', 'Notice period', 'Are you available to work US hours?', 'Do you have a wired headset?']) assert.equal(ask(q).kind, 'fact', q);
  assert.equal(ask('Expected hourly rate (USD)', { prefs: { rateUsd: '12 USD per hour' }, job: { category: 'admin' } }).v, 'USD 10 per hour, negotiable');
  assert.equal(ask('Expected hourly rate (USD)', { prefs: { rateUsd: '12' }, job: { category: 'interpreting' } }).v, 'USD 12 per hour, negotiable');
});
test('specific questions are never answered by keyword', () => {
  for (const q of [
    'Share your experience handling renewals, upsells, upgrades, or addressing churn-risk with customers? Do you get to have challenging conversations?',
    'In your current role, roughly what % of your renewals happen automatically?',
    'What’s the most creative move you’ve made to hire someone who wasn’t looking for a job?',
    'Have you previously worked with video footage, digital media archives, content logging, documentary production, or media asset management? If yes, briefly describe.',
    'Tell us about a monthly or regular sponsor report you produced. What did it include, and who read it?',
  ]) assert.equal(ask(q).kind, 'write', q);
  assert.equal(ask('Please share a link to a short video introduction (loom or Google Drive)').kind, 'hers');
  assert.equal(ask('Please paste a link for an audio where you introduce yourself. You can use https://vocaroo.com/').kind, 'hers');
});
test('names, clients and tick boxes are not mixed up', () => {
  assert.equal(ask('Name of KMC Client or Tenant').kind, 'fact');
  assert.equal(ask('Full Name').v, 'Test Person');
  const c = ask('Are you bound by a non compete agreement from your previous employment? Tick the box if YES.', { type: 'checkbox', required: false });
  assert.notEqual(c.v, true);
  assert.equal(ask('I agree to the privacy policy', { type: 'checkbox' }).v, true);
  assert.notEqual(ask('Please confirm that you have a complete studio setup capable of recording (microphone)', yn).v, '+91-5550100');
  assert.equal(ask('Our next step is a phone screening on WhatsApp. Please share your active WhatsApp number (with country code) so we can coordinate the call.').v, '+91-5550100');
});
test('languages and experience stay true', () => {
  assert.equal(ask('What is your native language?', { type: 'select', options: ['English (Australia)', 'English (India)', 'Hindi'] }).v, 'English (India)');
  assert.equal(ask('What is your native language?', { type: 'select', options: ['English (Australia)', 'Hindi', 'Tamil'] }).v, 'Hindi');
  assert.equal(ask('Are you a native Korean speaker?', yn).v, 'No');
  assert.equal(ask('Total years of experience').v, 'Just under 2 years');
  assert.equal(ask('How many years of HR experience do you have?').v, '0');
  assert.notEqual(ask('How many years of User Interaction (L1) experience do you have?').v, 'Just under 2 years');
  assert.equal(pickRange(['0-1 years', '1-3 years', '3+ years'], 2), '1-3 years');
});
test('a confirmation box that claims something about her is asked, not ticked', () => {
  for (const o of [yn, { type: 'checkbox' }]) { const r = ask('Please confirm that you have a complete studio setup capable of recording', o); assert.ok(r.need && !r.v); }
  assert.equal(ask('Please confirm that you have a valid driving licence', yn).kind, 'fact');
  assert.equal(ask('I confirm I am a native speaker of French', { type: 'checkbox' }).kind, 'fact');
  assert.equal(ask('I confirm that I have read the Privacy Policy', { type: 'checkbox' }).v, true);
  assert.equal(ask('I certify that the information I have provided is true and accurate', { type: 'checkbox' }).v, true);
});
test('saved answers win, and optional demographic questions are declined', () => {
  assert.equal(ask('Which CAT tools do you use?', { bank: { all: { 'which cat tools do you use': 'Trados' } } }).v, 'Trados');
  assert.equal(ask('Gender', { type: 'select', options: ['Male', 'Female', 'Prefer not to say'] }).v, 'Prefer not to say');
});
test('skills she does not have are never claimed', () => {
  for (const q of ['Working familiarity with the FTC Marketing Guides, TCPA, and CAN-SPAM.', 'Coordinate with the marketing team to ensure consistent branding.', 'Do you have hands-on Salesforce experience?', 'Are you a certified court interpreter?']) assert.notEqual(ask(q, yn).v, 'Yes', q);
  assert.equal(ask('Native Place / Hometown').kind, 'fact');
  assert.notEqual(ask('I would like to receive marketing emails', { type: 'checkbox', required: false }).v, true);
});
test('pay offers, offices, tests and unrelated experience are never agreed to for her', () => {
  assert.equal(ask('The pay for this role is $2.50 to $0 / hour based on experience as an independent contractor. Do you accept?', yn).kind, 'fact');
  assert.equal(ask('The salary range for this role is 450-500 USD per month. Are you comfortable with this range?').kind, 'fact');
  assert.equal(ask('Are you fine with the office location mention in JD:').kind, 'fact');
  assert.equal(ask('As part of the hiring process, as the first step, we conduct an Aptitude Test for your Job Role. Are you okay with this?', yn).kind, 'hers');
  assert.equal(ask('Total Years of IT Experience:', { type: 'select', options: ['No experience', '1+ year', '2+ year'] }).v === '2+ year', false);
  assert.equal(ask('Relevant Years of Experience', { job: { category: 'marketing' } }).kind, 'fact');
  assert.equal(ask('Relevant Years of Experience', { job: { category: 'translation' } }).v, '2');
  assert.equal(ask('Total Work Experience (Yrs):', { type: 'select', options: ['No experience', '1+ year', '2+ year', '3+ year'] }).v, '1+ year');
});
test('links, degrees and past job dates are recognised', () => {
  assert.equal(ask('Please share your LinkedIn Profile URL.').v, profile.linkedin);
  assert.equal(ask('Degree', { type: 'select', options: ['Associates Degree', 'Bachelors Degree', "Engineer's Degree"] }).v, 'Bachelors Degree');
  profile.experience = [{ dates: 'Nov 2025 – Apr 2026' }];
  assert.equal(ask('Start Date', { attr: 'application-form-input-experience-0-start-date' }).v, 'Nov 2025');
  assert.equal(ask('End Date', { attr: 'application-form-input-experience-0-end-date' }).v, 'Apr 2026');
  assert.equal(ask('Start Date').kind, 'fact');
});
test('split home address fields are filled', () => {
  assert.equal(ask('Home Address: City').v, 'Navi Mumbai');
  assert.equal(ask('Home Address: State').v, 'Maharashtra');
  assert.equal(ask('Home Address: Country', { type: 'radio', choices: ['United States (U.S.)', 'India', 'Other'] }).v, 'India');
});
test('facts come from the private profile, and a missing one is asked', () => {
  assert.equal(ask('CGPA').v, '8/10');
  const saved = profile.writing; delete profile.writing;
  assert.equal(ask('CGPA').kind, 'fact'); assert.equal(ask('Skills').kind, 'fact');
  profile.writing = saved;
});

const said = { minRateUsd: '6', rateUsd: '20', currentCtc: 'USD 20 per hour on my last contract', availableFrom: 'Immediately', hoursPerWeek: 'Flexible, up to 40', nightShifts: 'Yes, flexible', equipment: 'Yes: own laptop, headset, broadband, power backup', tools: 'Zoom, Webex, Canva, Google Sheets', toolsUnsure: ['hubspot', 'asana'] };
test('three-part salary boxes agree with each other', () => {
  const job = { level: 'india', category: 'admin' };
  const cur = ['Barbados dollar', 'Indian Rupee', 'United States Dollar']; const per = ['Hourly', 'Daily', 'Weekly', 'Monthly', 'Yearly'];
  assert.equal(ask('Expected CTC:', { type: 'number', prefs: said, job }).v, '1200000');
  assert.equal(ask('Expected CTC', { type: 'select', options: cur, prefs: said, job }).v, 'Indian Rupee');
  assert.equal(ask('Expected CTC', { type: 'select', options: per, prefs: said, job }).v, 'Yearly');
  assert.equal(ask('Desired Salary', { key: 'cSalary', prefs: said, job }).v, '10');
  assert.equal(ask('Desired Salary', { type: 'select', options: ['Hourly', 'Weekly', 'Monthly', 'Yearly'], prefs: said, job }).v, 'Hourly');
  assert.equal(ask('What is your expected CTC (in LPA)?', { type: 'number', prefs: said, job }).v, '12');
});
test('pay stays inside the advert and above her minimum', () => {
  const job = { category: 'interpreting', level: 'worldwide' };
  assert.equal(quote('hourly rate in usd', { ...job, pay: 'USD 11–15/hour' }, said).n, 15);
  assert.equal(quote('hourly rate in usd', { ...job, pay: 'USD 25–40/hour' }, said).n, 25);
  assert.equal(quote('hourly rate in usd', job, said).n, 20);
  assert.equal(tooLow({ pay: 'INR 300k–700k/year' }, said), true);
  assert.equal(tooLow({ pay: 'USD 9/year' }, said), false);
  assert.equal(tooLow({ pay: '3k–4k' }, said), false);
  assert.equal(ask('Please confirm that you accept the rate for this role: $11.50 per hour.', { ...yn, prefs: said }).v, 'Yes');
  assert.equal(ask('Are you comfortable with the salary range advertised for this role (upto 6.8 LPA only)?', { ...yn, prefs: said }).kind, 'fact');
  assert.equal(ask('Are you willing to work without stipend for the initial 3 months?', { ...yn, prefs: said }).kind, 'fact');
});
test('a bare last-salary number is never guessed', () => {
  assert.equal(ask("What's your Current CTC?", { type: 'number', prefs: said }).kind, 'fact');
  assert.match(ask('What is your current CTC?', { prefs: said }).v, /last contract/);
});
test('hours, shifts and equipment follow what she said, no further', () => {
  assert.equal(ask('Are you comfortable working from 8:00 PM to 4:00 AM IST on weekdays?', { ...yn, prefs: said }).v, 'Yes');
  assert.equal(ask('Do you have experience working during US business hours?', { ...yn, prefs: said }).v, undefined);
  assert.equal(ask('Do you have a power backup option for power blackouts?', { ...yn, prefs: said }).v, 'Yes');
  assert.equal(ask('Do you have a functioning noise canceling headset for work?', { ...yn, prefs: said }).kind, 'fact');
  assert.equal(ask('Is your internet download speed at least 50 Mbps?', { ...yn, prefs: said }).kind, 'fact');
  assert.equal(ask('Are you available to start immediately if selected for this role?', { ...yn, prefs: said }).v, 'Yes');
});
test('only tools she has used are claimed', () => {
  assert.equal(ask('Have you used Webex?', { ...yn, prefs: said }).v, 'Yes');
  assert.equal(ask('Do you have experience with Trados?', { ...yn, prefs: said }).v, 'No');
  assert.equal(ask('Do you have experience with Zendesk or similar?', { ...yn, prefs: said }).v, 'No');
  assert.equal(ask('Do you have experience with HubSpot?', { ...yn, prefs: said }).kind, 'write');
  assert.equal(ask('Which CAT tools do you use?', { prefs: said }).kind, 'write');
});

test('date of birth follows the format the form asks for, and optional boxes stay empty', () => {
  const a = (label, more = {}) => ask(label, { prefs: { dob: '1990-02-05' }, ...more }).v;
  assert.equal(a('Date of birth (MM/DD/YYYY)'), '02/05/1990');
  assert.equal(a('Date of Birth (DD/MM/YYYY)'), '05/02/1990');
  assert.equal(a('Date of birth', { type: 'date' }), '1990-02-05');
  assert.equal(a('Date of birth'), '5 February 1990');
  assert.equal(a('Date of birth', { required: false }), undefined);
  assert.match(a('Age'), /^\d\d$/);
});

test('broad rules never answer what only she knows', () => {
  const p = { prefs: { availableFrom: 'Immediately', hoursPerWeek: 'Flexible, up to 40', nightShifts: 'Yes, flexible', currentCtc: 'USD 20 per hour' } };
  assert.equal(ask('Do you have any current job, study schedule, or other commitment that would conflict with a full-time shift role?', { ...yn, ...p }).v, 'No');
  assert.equal(ask('Do you have any current job, study schedule, or other commitment that would conflict with a full-time shift role?', yn).kind, 'fact');
  assert.equal(ask('Are you comfortable being on camera for most of your shift?', { ...yn, ...p }).kind, 'fact');
  assert.equal(ask('Do you have any relatives who are currently working at Acme?', yn).kind, 'fact');
  assert.equal(ask('In what country were you born?', { type: 'select', options: ['India', 'South Korea'] }).kind, 'fact');
  assert.equal(ask('CURRENCY OF YOUR PREVIOUS SALARY', p).v, 'USD');
  assert.notEqual(ask('In what locations and sectors have you worked as an interpreter?').v, 'Navi Mumbai, Maharashtra, India');
  assert.equal(ask('Please, share anything else that you think we should know related to your experience, language, location, education', { required: false }).v, undefined);
});
test('just under two years is never rounded up to two', () => {
  const o = ['Less than 1 year', 'More than 1 year but less than 2 years', 'More than 2 years but less than 3 years'];
  assert.equal(ask('How many years of Interpreting experience do you have?', { type: 'combobox', options: o }).v, o[1]);
  assert.equal(ask('How many years of experience do you have as an interpreter?').v, 'Just under 2 years');
  assert.equal(ask('How many years of experience do you have as an interpreter?', { type: 'number' }).v, '1');
});

test('a language question about other languages does not get an English level', () => {
  assert.match(ask('What Language/s other than English do you speak?', { type: 'textarea' }).v, /Korean/);
  assert.equal(ask('What is your native language?', { type: 'select', options: ['English (Australia)', 'English (India)', 'Hindi (India)'], job: { title: 'x' } }).v !== 'English (Australia)', true);
  assert.equal(ask('How many years of Medical Interpreting experience do you have?', { type: 'select', options: ['No experience', 'Less than 1 year', '3 or more years'] }).v, 'No experience');
  assert.equal(ask('Is the phone number provided a Cellphone, Land Line or VoIP?', { type: 'select', options: ['Land Line', 'Cellphone', 'VoIP'] }).v, 'Cellphone');
});

test('facts she has given are used, and only as far as they go', () => {
  const p = { ...said, nationality: 'Indian', birthPlace: 'Pune, Maharashtra, India', lastPayInr: '50000', equipment: 'Yes: Windows laptop, iPad, wired broadband of 50 Mbps or more, noise-cancelling headset', noRelativesAt: ['acme'], toolsUnsure: [], tools: 'Zoom, Papago, Notion' };
  const a = (l, m = {}) => ask(l, { prefs: p, ...m });
  assert.equal(a('Country of birth', { type: 'select', options: ['Iceland', 'India', 'Indonesia'] }).v, 'India');
  assert.equal(a('Place of birth').v, 'Pune, Maharashtra, India');
  assert.equal(a('Nationality').v, 'Indian');
  assert.equal(a('Do you have a noise-cancelling headset?', yn).v, 'Yes');
  assert.equal(a('Do you use a wired (ethernet) internet connection?', yn).v, 'Yes');
  assert.equal(a('Is your internet download speed at least 50 Mbps?', yn).v, 'Yes');
  assert.equal(a('Is your internet download speed at least 100 Mbps?', yn).kind, 'fact');
  assert.equal(a('Do you have a USB noise-cancelling headset?', yn).kind, 'fact');
  assert.equal(a('Does your computer have 16 GB RAM?', yn).kind, 'fact');
  assert.equal(a('Do you own a MacBook?', yn).kind, 'fact');
  assert.equal(a('Do you have any relatives working here?', { ...yn, job: { company: 'Acme, Inc.' } }).v, 'No');
  assert.equal(a('Do you have any relatives working here?', { ...yn, job: { company: 'Other Ltd' } }).kind, 'fact');
  assert.equal(a('Last drawn monthly salary (INR)', { type: 'number' }).v, '50000');
  assert.equal(a('Most recent annual compensation (INR)', { type: 'number' }).v, '600000');
  assert.equal(a('Expected monthly salary (INR)', { type: 'number' }).v, '100000');
  assert.equal(a('Last drawn CTC (in LPA)', { type: 'number' }).v, '6');
  assert.equal(a('What is your current CTC?', { type: 'number' }).kind, 'fact');
  assert.equal(a('Previous variable pay').kind, 'fact');
  assert.equal(ask('Currency of your previous salary', { prefs: { ...p, currentCtc: 'INR 50,000 per month' } }).v, 'INR');
  assert.equal(a('What is your expected rate per minute (USD)?').v, '0.33');
  assert.equal(a('Do you have experience with DeepL?', yn).v, 'No');
  assert.equal(a('Do you have experience with Papago?', yn).v, 'Yes');
  assert.equal(a('Can you issue invoices?', yn).kind, 'fact');
});

test('Indian salaries use her own yearly figures', () => {
  const p = { ...said, salaryLakh: '14-16', minSalaryLakh: '10', canInvoice: 'Yes, I have invoiced clients before' }; const job = { level: 'india', category: 'korean' };
  const a = (l, m = {}) => ask(l, { prefs: p, job, ...m });
  assert.equal(a('Expected CTC (in LPA)', { type: 'number' }).v, '15');
  assert.equal(a('Expected CTC (in LPA)').v, '14–16 LPA, negotiable');
  assert.equal(a('Expected monthly salary (INR)', { type: 'number' }).v, '125000');
  assert.equal(a('What is your salary expectation per month in INR?').v, 'INR 1,15,000–1,35,000 per month, negotiable');
  assert.equal(quote('expected ctc', { ...job, pay: 'INR 800k–1200k/year' }, p).n, 1200000);
  assert.equal(quote('expected ctc', { ...job, pay: 'INR 500k–900k/year' }, p).n, 1000000);
  assert.equal(quote('expected ctc', { ...job, pay: 'INR 2000k–2500k/year' }, p).n, 2000000);
  assert.equal(tooLow({ pay: 'INR 500k–900k/year' }, p), true);
  assert.equal(tooLow({ pay: 'INR 80k–90k/month' }, p), false);
  assert.equal(tooLow({ pay: 'USD 4–5/hour' }, p), true);
  assert.equal(quote('hourly rate in usd', { category: 'interpreting', level: 'worldwide' }, p).n, 20);
  assert.equal(a('Are you comfortable with the salary range for this role (up to 12 LPA)?', yn).v, 'Yes');
  assert.equal(a('Are you comfortable with the salary range for this role (up to 6 LPA)?', yn).kind, 'fact');
  assert.equal(a('Are you able to invoice (usually requires a VAT number or registered business)?', yn).v, 'Yes');
});
