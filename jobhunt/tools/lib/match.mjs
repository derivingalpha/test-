// Decides whether a posting is open to the applicant and how well it fits her CV.
// Pure functions: no network, no clock except `now` passed in.
//
// She is based in India. Native English and Hindi, advanced Korean, a finance
// degree, about two years of paid experience (interpreting, documentation, scheduling,
// coordination, reporting). The rules below keep roles where those skills are the job.

import crypto from 'node:crypto';

export const lc = (s) => String(s ?? '').toLowerCase();
export const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function companyKey(name) {
  return lc(name).normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\b(inc|llc|ltd|limited|pvt|private|corp|corporation|co|company|gmbh|plc|llp|pte|sarl|services|group|technologies|technology|solutions)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '').slice(0, 40) || lc(name).replace(/[^a-z0-9]+/g, '');
}
// The words that make a title a different job. Employers post one opening under several near-identical
// titles, so filler and word order are ignored, but a language in brackets is kept.
export const titleKey = (t) => [...new Set(lc(t)
  .replace(/\(.*?\)|\[.*?\]/g, (x) => ` ${(x.match(/korean|hindi|english/g) || []).join(' ')} `)
  .replace(/\b(remote|india|worldwide|global|wfh|work from home|full[- ]?time|part[- ]?time|contract|freelance|languages?|speak(ers?|ing)|in|for|the|and)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' '))].sort().join(' ');
export const roleKey = (company, title) => `${companyKey(company)}|${titleKey(title)}`;

export function normUrl(u) {
  try {
    const x = new URL(u);
    const keep = x.searchParams.get('gh_jid');
    x.search = keep ? `?gh_jid=${keep}` : '';
    x.hash = '';
    return `${x.protocol}//${x.hostname.toLowerCase()}${x.pathname.replace(/\/+$/, '')}${x.search}`;
  } catch {
    return String(u || '').trim();
  }
}

export function jobId(company, title, url) {
  const slug = `${company}-${title}`.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, '');
  const h = crypto.createHash('sha1').update(normUrl(url)).digest('hex').slice(0, 6);
  return `${slug}-${h}`;
}

// Agencies post for many different clients, so they get a higher per-company allowance.
const AGENCY = /jobgether|addmore|20four7va|weekday|wing assistant|getwingapp|crossing hurdles|recruit|staffing|talent|outsourc|virtual assist|bruntwork|remote ?raven|pearl|somewhere|athena|magic|hire ?feed|cross border|upwork|turing|mercor|scale ?army|valatam|hireup|freelance/i;
export const isAgency = (company) => AGENCY.test(company || '');

const OTHER_LANGS = 'akan|malagasy|sesotho|setswana|xhosa|shona|chichewa|fula|fulani|bambara|ewe|krio|tok pisin|fijian|maori|guarani|aymara|nahuatl|faroese|frisian|breton|corsican|sardinian|galician|sundanese|balinese|acehnese|waray|hiligaynon|kapampangan|dzongkha|dhivehi|tetum|tsonga|venda|ndebele|luganda|kikuyu|kirundi|sango|kongo|yiddish|tibetan|hakha|chin|karen|karenni|rohingya|kaqchikel|mayan|quechua|mam|k.?iche|hmong|mien|tigrinya|oromo|twi|wolof|lingala|kinyarwanda|chuukese|marshallese|samoan|tongan|pt-br|brazilian|welsh|gaelic|irish gaelic|maltese|luxembourgish|macedonian|bosnian|slovenian|belarusian|turkmen|tajik|kyrgyz|uyghur|hokkien|taiwanese|cebuano|ilocano|javanese|santali|manipuri|dogri|haryanvi|chhattisgarhi|spanish|french|german|italian|portuguese|dutch|polish|russian|ukrainian|turkish|arabic|hebrew|farsi|persian|japanese|chinese|mandarin|cantonese|vietnamese|thai|indonesian|bahasa|malay|tagalog|filipino|burmese|khmer|lao|mongolian|swedish|norwegian|danish|finnish|czech|slovak|hungarian|romanian|bulgarian|greek|serbian|croatian|tamil|telugu|kannada|malayalam|bengali|bangla|marathi|gujarati|punjabi|urdu|odia|oriya|assamese|nepali|sinhala|sinhalese|bhojpuri|maithili|konkani|sindhi|kashmiri|pashto|dari|somali|swahili|amharic|yoruba|igbo|hausa|zulu|afrikaans|uzbek|kazakh|azerbaijani|georgian|armenian|albanian|lithuanian|latvian|estonian|icelandic|catalan|basque|kurdish|haitian|creole|hmong|tigrinya|rohingya|toisan|taiwanese';
const reOther = new RegExp(`\\b(${OTHER_LANGS})\\b`, 'i');
const reOtherReq = new RegExp(`\\b(?:fluen(?:t|cy)|native(?:[- ]level)?|proficien(?:t|cy)|bilingual|speak(?:s|ing|er)?)\\b[^.\\n]{0,40}\\b(${OTHER_LANGS})\\b|\\b(${OTHER_LANGS})\\b[^.\\n]{0,25}\\b(?:speaker|speaking|fluen(?:t|cy)|native|required|mandatory|is a must)\\b`, 'i');

const GENERIC_LANG_WORD = /^(english|korean|hindi|the|and|or|for|of|in|with|a|an|remote|freelance|junior|associate|medical|legal|court|technical|on|demand|on-demand|opi|vri|phone|video|telephonic|over-the-phone|simultaneous|consecutive|conference|foreign|natural|second|body|programming|large|sign|lead|staff|live|game|games|gaming|website|content|document|marketing|literary|certified|professional|experienced|multilingual|bilingual|native|general|healthcare|community|court-certified|patient|public|motivational|guest|keynote|computational|machine|ai|subtitle|audio|media|data|global|digital|contract|part-time|full-time|work|home|online|virtual|expert|specialist|senior|hiring|opportunity|english-|time|team|quality|academic|medical\/legal|business|financial|video-remote|cantonese)$/;

// ---- What kind of role is it? First match wins. `base` is the starting fit. ----
// How close a role is to her profession.
//   core   interpreting, translation, and Korean or Hindi language work
//   near   work that uses Korean, or the projects she interpreted for (SAP/MES, plant audits, SOPs)
//   other  office work anyone could apply for: listed for her to browse, never sent automatically
const LANGUAGE = /\bkorean?\b|\bhindi\b|한국어|통역|번역|interpret(er|ers|ing|ation)\b|translat(or|ors|ion|ing)\b|locali[sz]ation|linguist|subtitl|captioner|transcri(ber|ption)|\bmtpe\b|language (specialist|expert|lead|quality|trainer|teacher|tutor|consultant|associate)|\b(bi|multi)lingual\b/i;
// Hindi in the title counts only for language work: most "Hindi" adverts are call centres and home tuition.
const HINDI_WORK = /\bai\b|linguist|transcri|translat|interpret|language (specialist|expert|quality|analyst|lead|alignment|data)|annotat|\brater\b|evaluat|assessor|locali[sz]|subtitl|caption|proofread|speech|audio|review|voice (record|coach|actor|artist|over|data)|consultant|culture|audit|script ?writer|dubbing|red.?team/i;
const NOT_LANGUAGE = /\btutors?\b|tuition|home class|game presenter|\bdealer\b|graphic|voice process|data interpretation|interpretation of (data|results)|(product|software|game|code) locali[sz]ation engineer|call cent(re|er)|telecall|tele ?sales|\bbpo\b/i;
// Korean and interpreting work leads the list she sees.
export const isFocus = (job) => /korea|한국|통역|번역|\binterpret(er|ers|ing|ation)\b/i.test(job.title || '') && laneOf(job) !== 'other';
export function laneOf(job) {
  const title = String(job.title || '');
  const plain = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (reOther.test(plain) && !/korea|hindi/i.test(title)) return 'other'; // Another language's role.
  if (/hindi/i.test(title) && !/korea/i.test(title) && !HINDI_WORK.test(title)) return 'other';
  // "Bilingual" with no Korean or Hindi anywhere in the advert means some other pair of languages.
  if (/\b(bi|multi)lingual\b/i.test(title) && !/korea|hindi|한국/i.test(`${title} ${job.text || ''}`)) return 'other';
  if (LANGUAGE.test(title) && !NOT_LANGUAGE.test(title) || ['interpreting', 'translation', 'korean'].includes(job.category)) return NOT_LANGUAGE.test(title) ? 'other' : 'core';
  const text = `${title} ${String(job.text || '').slice(0, 5000)}`;
  // An office in Seoul in the company blurb is not enough: the job itself must use Korean.
  if (/(fluen\w+|proficien\w+|native|bilingual|speak\w*|knowledge of|written|spoken) (level )?(in |and |of )?(\w+ (and|&|or) )?korean\b|\bkorean[- ](speak\w+|language|fluency|clients?|customers?|market|team|partners?|stakeholders|bilingual|is a|preferred|required)/i.test(text)) return 'near';
  if (/\bsop\b.*(writer|specialist|document)|(\bsap\b|\bmes\b).*(training coordinat|document|coordinat|change management)|(regulatory|gmp|quality) (audit support|documentation)/i.test(title)) return 'near';
  return 'other';
}

export const FAMILIES = [
  { cat: 'interpreting', base: 88, title: /korean.*(interpret|bilingual|speaker|speaking)|interpret.*korean|통역/ },
  { cat: 'translation', base: 86, title: /korean.*(translat|linguist|locali[sz]|subtitl|proofread|transcri|editor|review)|(translat|linguist|locali[sz]|subtitl|transcri).*korean|번역/ },
  { cat: 'korean', base: 76, title: /\bkorean\b/ },
  { cat: 'interpreting', base: 74, title: /hindi.*interpret|interpret.*hindi/ },
  { cat: 'translation', base: 76, title: /hindi.*(translat|linguist|locali[sz]|subtitl|proofread|transcri|content|writer|editor|review)|(translat|linguist|locali[sz]|subtitl|transcri|writer).*hindi/ },
  { cat: 'ai-training', base: 78, title: /\bhindi\b/ },
  { cat: 'ai-training', base: 62, title: /(ai|llm|language model|data|content|search|image|video|audio|speech|prompt).{0,20}(trainer|annotat|rater|evaluat|label|tagger|collection)|annotat(or|ion)|\brater\b|\brlhf\b|transcri(ber|ption|ptionist)|prompt writer|red team.*(language|content)/ },
  { cat: 'translation', base: 62, title: /translat|linguist|locali[sz]ation|subtitl|caption|interpreter|language (specialist|expert|lead|quality|coordinator|consultant|associate)|multilingual/ },
  { cat: 'admin', base: 64, title: /(executive|personal|virtual|administrative|admin|office|business support|research|project|operations|marketing|hr|legal|editorial|founder'?s?( office)?|ceo|c-suite|bilingual|general|online|remote|e-?commerce|real estate|medical|customer|sales|recruitment|accounting|finance|bookkeeping|procurement|team|program|clinical|social media).{0,12}(assistant|\bva\b|secretary)|\bassistant to\b|\bvirtual assistant|office (coordinator|administrator|executive|admin)|administrat(ive|ion) (coordinator|associate|specialist|support|executive|officer)|\badministrator\b|back ?office|data entry|receptionist|scheduler|scheduling|calendar|appointment (setter|coordinator)|\bclerk\b|secretary|\badmin\b/, not: /system|database|network|linux|windows|sales ?force|servicenow|cloud|security|devops|sap basis|jira|azure|aws|sharepoint|\bit\b|identity|okta|unix|storage|vmware|server|dba|workday|netsuite|microsoft 365|m365|application|infrastructure|platform|citrix|oracle|dynamics|epic|crm admin/ },
  { cat: 'documentation', base: 62, title: /document(ation|s)? (specialist|control|coordinator|associate|executive|analyst|officer|review|lead|manager|writer|processor|process)|documentation|document control|\bsop\b|technical (writer|author|communicat|editor)|process (documentation|writer)|knowledge (base|management|content)|proposal (writer|coordinator|associate|specialist)|report writer|medical (writer|scribe)|\bscribe\b|regulatory (writer|affairs (associate|coordinator|assistant|executive|specialist))|minute[- ]taker|bid (writer|coordinator)/ },
  { cat: 'project', base: 62, title: /(project|program(me)?|operations|event|training|learning|account|client|customer|campaign|production|logistics|vendor|supply chain|procurement|recruit(ing|ment)|talent|hr|people|onboarding|implementation|quality|clinical trial|study|site|editorial|content|marketing|community|partnership|travel|sales|service|delivery|order|media|publication|education|academic|student|admissions?|compliance|locali[sz]ation|data|research|outreach|resource|delivery|pmo|business|engagement|membership|donor|grant|volunteer|digital|social media|creative|studio|dispatch|shipment|import|export|freight|billing|payroll|benefits|intake|case|claims|care|patient|referral|credentialing).{0,14}(coordinator|co-ordinator|administrator|facilitator|scheduler)|\bcoordinator\b|\bpmo\b|project (associate|support|executive|analyst|officer)|program(me)? (associate|officer|executive)|project manager|program(me)? manager|chief of staff|founder'?s office/, not: /engineer|developer|salesforce|servicenow|software|sap (abap|basis|hana)|civil|structural|electrical|mechanical|construction|cloud|devops|cyber|infrastructure/ },
  { cat: 'operations', base: 58, title: /(operations|ops|business operations|process|workflow|trust (and|&) safety|content moderat|order (management|processing|entry)|supply chain|logistics|procurement|purchas|vendor|production plan|inventory|quality|compliance|onboarding|kyc|aml|risk|fraud|verification|fulfil).{0,16}(associate|specialist|executive|analyst|assistant|coordinator|officer|representative|agent|support|trainee|planner|buyer)|operations (manager|lead)|content moderat|moderator|trust (and|&) safety|\bbpo\b|order processing/, not: /engineer|developer|devops|dev ops|cyber|security operations|soc analyst|network|cloud|machine learning|ml ?ops|sre|clinical data|power bi|sql/ },
  { cat: 'support', base: 58, title: /customer (support|service|care|experience|success|relations|operations|happiness|onboarding|engagement)|client (support|service|success|relations|onboarding|care|experience)|support (associate|representative|specialist|agent|executive|advisor|officer|consultant)|(chat|email|non-voice|voice|community|member|guest|user|player|patient|student|learner|parent|seller|merchant|account) (support|care|service|success|experience|advocate|advisor|associate|relations)|help ?desk (associate|agent|representative)|call cent(er|re)|contact cent(er|re)|\bcsr\b|\bcsa\b/, not: /engineer|developer|technical support (engineer|l2|l3)|l2|l3|tier (2|3)|network|linux|cloud|sap |salesforce|servicenow|oracle|devops|application support|production support|desktop|firewall/ },
  { cat: 'content', base: 56, title: /content (writer|editor|creator|specialist|associate|executive|review|strateg|coordinator|curator|quality|analyst|manager|develop|researcher|marketing)|copy ?(writer|editor)|proofread|\beditor\b|editorial|\bwriter\b|blogger|script ?writer|publishing|journalist|newsletter|communications? (associate|specialist|executive|coordinator|assistant|officer)|corporate communications|internal communications|public relations|\bpr (executive|associate|assistant)/, not: /video editor|graphic|3d|film|motion|developer|engineer|photo editor/ },
  { cat: 'training', base: 57, title: /(training|learning|l&d|onboarding|enablement|education(al)?|curriculum|instructional|academic|course|e-?learning|assessment|admissions?|student).{0,16}(coordinator|associate|specialist|executive|assistant|officer|facilitator|designer|developer|advisor|counsel+or|content|support)|(english|language|esl|communication|soft skills).{0,14}(teacher|tutor|trainer|instructor|coach)|trainer\b|cross[- ]cultural/, not: /engineer|software|java|python|aws|fitness|personal trainer|yoga|gym|sap (abap|basis)/ },
  { cat: 'marketing', base: 53, title: /(marketing|social media|community|brand|event|events|campaign|influencer|partnerships?|outreach|digital marketing|email marketing|seo|growth|affiliate|field marketing|product marketing).{0,16}(coordinator|associate|specialist|executive|assistant|manager|officer|support|intern|analyst|moderator|strategist)|event(s)? (planner|management|producer)|community manager|social media/, not: /engineer|developer|senior|director|performance marketing manager|paid (media|search|social)|ppc|programmatic|media buyer/ },
  { cat: 'people', base: 54, title: /\b(hr|human resources?|people|talent|recruit(ment|ing|er)?|payroll|benefits|sourcing|onboarding)\b.{0,18}(coordinator|associate|specialist|executive|assistant|officer|admin|administrator|generalist|support|operations|intern|sourcer|researcher|analyst)|\brecruiter\b|talent sourcer|\bsourcer\b|people operations|hr (operations|admin)/, not: /engineer|workday (consultant|analyst)|successfactors|hris (analyst|developer)|technical recruiter.*(5|6|7|8)\+|sap/ },
  { cat: 'finance', base: 53, title: /(finance|financial|accounts?|accounting|billing|invoice|payable|receivable|reconciliation|treasury|fund|investment|equity|market|markets|kyc|credit|audit|tax|trade|trading|settlement|forex|foreign exchange|banking|loan|insurance|claims|payments?|collections|expense|bookkeep(ing|er)?|mis).{0,18}(associate|specialist|executive|analyst|assistant|coordinator|officer|support|operations|clerk|trainee|processor|administrator|representative)|bookkeeper|\bmis executive\b|equity research|research associate/, not: /engineer|developer|software|director|quant|sap (fico|fi)|oracle|chartered|\bca\b|data scien/ },
  { cat: 'research', base: 54, title: /(research|market research|business|data|insights?|survey|competitive intelligence|internet|web|lead|user|desk|secondary|policy|information).{0,12}(assistant|associate|executive|researcher|coordinator|intern|specialist|collector|quality)|(junior|associate|business|reporting|operations|process|quality|research|data quality) analyst|lead generation|web research|data (collection|quality|steward|verification|processing|operations)/, not: /scientist|engineer|developer|machine learning|bi developer|clinical|biolog|chemis|physic|sap|salesforce|servicenow|cyber|security|sql|python|power ?bi|tableau/ },
];

const SENIOR = /\b(senior|sr\.?|lead|principal|staff|director|head|vp|vice president|chief|avp|svp|evp|president|partner|expert|architect|c-?level|cto|cfo|coo|cmo|ciso|controller|general manager|group manager|associate director|assistant vice)\b/i;
const HARD_TECH = /\b(engineer|engineering|developer|programmer|architect|devops|sre|data scien|scientist|full[- ]?stack|front[- ]?end|back[- ]?end|machine learning|cyber|penetration|firmware|embedded|kubernetes|java|python|react|angular|\.net|php|golang|abap|salesforce|servicenow|database|sap (fico|mm|sd|pp|basis|hana|s\/4|successfactors)|oracle|workday|tableau|power ?bi|sql|physician|doctor|nurse|surgeon|pharmacist|dentist|therapist|psycholog\w*|radiolog\w*|physics|chemistry|biology|mathemat\w*|cad|3d|tele-?calling|lawyer|attorney|advocate|paralegal|chartered accountant|cpa|actuar|pilot|driver|electrician|plumber|welder|chef|cook|3d artist|animator|illustrator|graphic design|ui\/?ux|ux design|video editor|motion graphics|game design|seo expert|ppc|media buyer|closer|cold call(er|ing)|telecaller|field sales|door[- ]to[- ]door|teacher.*(math|physics|chemistry|biology|science)|(math|physics|chemistry|biology|coding|science) (teacher|tutor|expert|specialist))\b/i;
const SALES = /\b(sales|business development|\bbdr\b|\bsdr\b|\bbde\b|account executive|inside sales|telesales|pre-?sales|relationship manager|insurance agent|real estate agent)\b/i;

const has = (re, s) => re.test(s);

// Places outside India. Used to spot postings aimed at one other country or city.
const US_STATE = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const reUsState = new RegExp(`,\\s*(${US_STATE})\\b(?!\\w)`);
const FOREIGN = 'usa|u\\.s\\.a?|united states|america|washington|new york|california|texas|florida|virginia|carolina|illinois|new jersey|uk|united kingdom|england|scotland|wales|ireland|london|canada|toronto|ontario|quebec|vancouver|mexico|brazil|argentina|colombia|chile|peru|ecuador|venezuela|uruguay|costa rica|guatemala|honduras|el salvador|dominican|jamaica|puerto rico|latam|latin america|philippines|manila|cebu|pakistan|karachi|lahore|bangladesh|dhaka|sri lanka|colombo|nepal|nigeria|lagos|kenya|nairobi|ghana|uganda|ethiopia|south africa|egypt|cairo|morocco|tunisia|algeria|australia|sydney|melbourne|new zealand|singapore|malaysia|kuala lumpur|indonesia|jakarta|vietnam|hanoi|thailand|bangkok|japan|tokyo|korea|seoul|busan|incheon|daegu|china|beijing|shanghai|shenzhen|hong kong|taiwan|germany|berlin|munich|france|paris|spain|madrid|barcelona|portugal|lisbon|italy|rome|milan|netherlands|amsterdam|belgium|switzerland|austria|poland|warsaw|romania|bulgaria|serbia|croatia|hungary|czech|slovakia|slovenia|greece|ukraine|russia|turkey|istanbul|israel|tel aviv|dubai|abu dhabi|uae|united arab emirates|saudi|qatar|kuwait|bahrain|oman|jordan|lebanon|iraq|kazakhstan|uzbekistan|georgia|armenia|sweden|norway|denmark|finland|estonia|latvia|lithuania|europe|emea|amer|americas|cyprus|malta';
const reForeign = new RegExp(`\\b(${FOREIGN})\\b`, 'i');
const INDIA = 'india|bharat|mumbai|bombay|delhi|ncr|noida|gurgaon|gurugram|bengaluru|bangalore|hyderabad|chennai|pune|kolkata|ahmedabad|jaipur|indore|kochi|lucknow|chandigarh|maharashtra|karnataka|telangana|tamil nadu|gujarat|kerala|uttar pradesh|haryana|rajasthan|punjab|west bengal|madhya pradesh';
const reIndia = new RegExp(`\\b(${INDIA})\\b`, 'i');
const reWorld = /\b(worldwide|world wide|global|anywhere|international|all countries|multiple countries)\b/i;

// Ads that follow the pattern of data-harvesting or pay-to-work scams. Her CV carries her phone and
// home address, so these are neither sent nor shown.
export function suspicious(j) {
  const co = lc(j.company), t = lc(j.title), text = lc(j.text), place = `${j.location || ''}`;
  if (/\b(work (from|at) home|job on remote|remote (careers?|jobs? online|online jobs?)|online jobs?|link-?up overseas|american income life)\b/.test(co)) return true;
  if (/\b(telegram (app|channel|id|us|@)|(on|via|through) telegram|registration fee|training fee|security deposit|refundable (fee|deposit|amount)|processing fee|commission[- ]only|100% (commission|performance-based)|(mail|send) you a (check|cheque))\b/.test(text)) return true;
  const generic = /\b(data entry|online (clerk|assistant)|(office|virtual office|personal|virtual) assistant|typist|clerk)\b/.test(t);
  return generic && /\b(united states|usa|canada|australia|united kingdom)\b/i.test(place) && !/\bindia\b/i.test(`${place} ${j.title}`) && !/korean|hindi/.test(t);
}

// Where is this open to? Returns {ok, level: 'india'|'worldwide'|'unclear', why}
export function eligibility(j) {
  // "Work from anywhere in the US" is not worldwide.
  const text = lc(j.text).replace(/(work(ing)? (remotely )?from |^|\s)anywhere (with)?in (the )?(us|u\.s\.?a?|usa|united states|uk|united kingdom|canada|australia|europe|eu|philippines|latam|latin america|mexico|south africa)\b/g, ' (that country only) ');
  const loc = lc(j.location);
  const title = lc(j.title);
  const countries = (j.countries || []).map(lc);
  const all = `${title} \n ${loc} \n ${lc(j.text)}`;
  const no = (why) => ({ ok: false, level: 'no', why });
  if (has(/\b(us|u\.s\.|usa|united states|uk|canad(a|ian)|australian?|eu|european) (citizens?|nationals?|persons?|residents?|based|only)( only)?\b.{0,30}(only|required|must)|us citizenship|(must|need to) (be|reside|live|be based|be located|be residing|be physically)[^.\n]{0,40}\b(us|u\.s\.|usa|united states|uk|united kingdom|canada|europe|eu|australia|korea|philippines|latam|latin america|mexico|brazil|argentina|colombia|south africa|uae|dubai|singapore|malaysia|vietnam|indonesia|pakistan|nigeria|kenya|egypt|romania|poland|spain|portugal)\b/, all)
    && !has(/must (be|reside|live)[^.\n]{0,60}\bindia\b/, all)) return no('open only to residents of another country');
  if (has(/authori[sz]ed to work in (the )?(us|u\.s\.|united states|uk|united kingdom|canada|eu|australia)/, text) && !countries.includes('in')) return no('needs work rights in another country');
  if (has(/\b(philippines|filipino|latam|latin america|south africa|pakistan|nigeria|kenya|egypt|eastern europe|vietnam|indonesia)[- ](only|based|residents?)|only (accept|consider|hir)[^.\n]{0,40}(philippines|latam|latin america|south africa|filipino)|(open|available) (only )?to (candidates|applicants) (in|from|based in) (the )?(philippines|latam|latin america|south africa|pakistan|us|uk)\b/, all) && !has(/\bindia\b/, `${title} ${text}`)) return no('open only to another country');
  if (!has(/\bindia\b/, all) && has(/\b(teams?|operations|staff|talent|assistants?|va|based|hiring|anywhere|remote(ly)?|work from home|professionals)( is| are)?( based| located)? ?(in|from|within|across|[–—-]) (the )?(philippines|pakistan|bangladesh)\b|\btagalog\b|\bfilipinos?\b|13th month|\bhmo\b|philippine (time|holidays|labor)|\bsss, |pag-?ibig|philhealth/, all)) return no('open only to another country');
  if (has(/\b(on-?site|onsite|in-?office|work from office|wfo|hybrid)\b/, `${title} ${loc}`) && !has(/remote/, `${title} ${loc}`)) return no('not remote');
  if (has(/\b(this (is|role is) (an? )?(on-?site|hybrid|in-?office)|work from office|(3|three|2|two|4|four|5|five) days? (a|per|in|from)( the)? ?(week|office)[^.\n]{0,20}(office|on-?site)|hybrid (role|position|work model|working model|schedule)|not (a )?remote|relocat(e|ion) (is )?(required|to))\b/, text)) return no('hybrid or on-site');
  // The title or location aims at one other place ("… - Querétaro, Mexico", "… (US)", "Austin, TX").
  const place = `${j.title || ''} | ${j.location || ''}`;
  const korCtx = /korean/i.test(j.title || '') ? place.replace(/korean?-?(english)?/gi, ' ') : place;
  const aimed = has(reForeign, korCtx) || has(reUsState, place) || /\b(US|USA|UK|EU)[- ](based|only|residents?|remote)\b|[(,|\-–:]\s*(US|USA|UK|EU)\s*(\)|$|\|)|\bremote[ ,(-]+(US|USA|UK|EU)\b/.test(place);
  // "NCR" is also Metro Manila, and Hyderabad and Punjab are also in Pakistan. A city only counts as
  // Indian when the location does not go on to name another country.
  const elsewhere = has(/\b(philippines|manila|pakistan|bangladesh)\b/i, place);
  const namesIndia = has(/\bindia\b/i, place.replace(/british indian?( ocean territory)?/gi, ' ')) || (!elsewhere && has(reIndia, place));
  const openText = has(/\b(work from anywhere|anywhere in the world|(open|available|welcome)[^.\n]{0,40}(worldwide|globally|from anywhere|any country|all countries)|(hire|hiring|candidates|applicants|applications)[^.\n]{0,40}(worldwide|globally|from anywhere|any country|around the world)|remote[ ,(-]*(global(ly)?|anywhere|worldwide)|fully remote[^.\n]{0,20}(global|worldwide|anywhere))\b/, text);
  const indiaText = has(/\b(based in|located in|from|within|across|anywhere in|remote[ ,(-]+|candidates in|residents of) ?india\b|\bindia[- ]based\b/, text);
  if (aimed && !namesIndia) {
    // "Work from anywhere" is also filler in ads aimed at one country, so ask for something firmer.
    const firm = has(/\b(any nationality|(in|from) any (country|location)|(open|hiring|candidates|applicants|applications)[^.\n]{0,30}(worldwide|globally|all countries)|remote[ ,(-]*(global|worldwide))\b/, text) || (openText && /korean|hindi/.test(title));
    if (firm || indiaText || has(reWorld, loc)) return { ok: true, level: 'worldwide', why: 'Names another place, but the ad says it is open more widely' };
    if (openText) return { ok: true, level: 'unclear', why: 'Names another country. Check that India is accepted' };
    // The job board tags India, but the ad itself does not say so. Shown to her, never sent automatically.
    if (countries.includes('in') && !(elsewhere && loc.split(',').length < 5)) return { ok: true, level: 'unclear', why: 'Names another country. Check that India is accepted' };
    return no(`based in ${squash(j.location).slice(0, 40)}`);
  }
  if (namesIndia || indiaText || (countries.includes('in') && countries.length <= 8)) return { ok: true, level: 'india', why: 'Open to India' };
  if (countries.includes('in') || j.worldwide || openText || has(reWorld, place)) return { ok: true, level: 'worldwide', why: 'Open worldwide' };
  return no('does not list India');
}

export function yearsRequired(j) {
  if (Number.isFinite(j.yearsMin)) return j.yearsMin;
  const m = [...lc(j.text).matchAll(/(\d{1,2})\s*(?:\+|plus|-|–|to)?\s*(\d{1,2})?\s*\+?\s*(?:years?|yrs?)[^.\n]{0,40}(?:experience|exp\b)/g)].map((x) => Number(x[1])).filter((n) => n < 25);
  return m.length ? Math.min(...m) : null;
}

// Applies to every title, Korean and Hindi ones included: licensed or specialist fields, and
// jobs that are on site by nature even when the advert says remote.
const UNFIT = /psycholog|psychiatr|therapist|counsell?or|physician|\bdoctor\b|\bnurs(e|ing)\b|dentist|pharmacist|radiolog|veterinar|mathematic|\bmaths?\b|\bstem\b|latex|physic(s|ist)|chemist|biolog|\bphd\b|attorney|lawyer|paralegal|company secretary|corporate secretary|chartered accountant|\bcpa\b|\bca\b|actuar|royal caribbean|cruise|purser|margaritaville|carnival|guest services|guest experience ambassador|youth program|help desk associate \(reception\)|chuukese|braj\b|\bkoro\b|haryanvi|sanskrit|australian english|\(m\/w\/d\)|elternzeit|on ?board (ship|vessel)|flight attendant|cabin crew|\b(singleview|amazon connect|salesforce|maximo|sharepoint|servicenow|workday|netsuite|jira|citrix|linux|vmware|sccm|intune|okta|active directory|sql|oracle|azure|aws|devops|cloud|kubernetes) (admin|administrator|specialist|analyst|consultant|coordinator|support)|\b(system|systems|network|database|crm|erp|it|platform|security|application|applications|server) administrator|pilot|driver|electric|plumb|weld|warehouse|chef|barista|hotel staff/;

// The main call: {ok, fit, category, why, gaps, eligibility, years} or {ok:false, reason}
export function assess(j) {
  const title = lc(squash(j.title));
  const text = lc(j.text);
  const drop = (reason) => ({ ok: false, reason });
  if (!title) return drop('no title');
  const korean = /korean|한국어|통역|번역/.test(title);
  const hindi = /\bhindi\b/.test(title);
  const lang = korean || hindi;
  const other = title.match(reOther);
  // "Korean/Japanese" means either; "Korean-Japanese" or "Gujarati, Hindi" means both.
  if (other && (!lang || !new RegExp(`(\\/|\\bor\\b)\\s*${other[1]}|${other[1]}\\s*(\\/|\\bor\\b)`, 'i').test(title))) return drop(`needs ${other[1]}`);
  if (!lang) {
    // "Ganda Language Specialist", "Chuukese Interpreter", "Lang: X": a language she doesn't have.
    const m = title.match(/([a-z'’\-]{3,})\s*(?:<?\s*(?:to|>|&|-|–|:|\/)\s*>?\s*english\s*)?[- :|]*(?:language|linguist|interpret\w*|translat\w*|speakers?|speaking|bilingual|transcri\w*|voice (?:actor|talent))\b/);
    if (m && !GENERIC_LANG_WORD.test(m[1])) return drop('needs a language she does not speak');
    if (/sign language|\basl\b|\bcdi\b/.test(title)) return drop('needs a language she does not speak');
  }
  if (/\bintern(ship)?\b|trainee|apprentice/.test(title) && /unpaid|no stipend|without stipend/.test(text)) return drop('unpaid');
  if (/commission[- ]only|100% commission|unpaid (role|position|internship|trial)|(this is a|purely|as a) volunteer|volunteer (position|role|basis)|registration fee|pay(ment)? (a|of) (deposit|fee)|security deposit/.test(`${title} ${text}`)) return drop('commission-only, unpaid or asks for money');
  if (/\b(volunteer|co-?founder|cofounder|equity[- ]only)\b/.test(title)) return drop('unpaid or equity-only');
  if (!korean && HARD_TECH.test(title)) return drop('technical or licensed profession');
  if (!korean && SALES.test(title) && !/(coordinator|support|assistant|operations|admin|enablement)/.test(title)) return drop('sales quota role');
  if (suspicious(j)) return drop('looks like a mass or fake ad');
  if (/\bismira\b/i.test(j.company || '')) return drop('cruise-ship work');
  if (/\bkmc solutions\b/i.test(j.company || '') && !/india/i.test(`${j.title} ${j.location}`)) return drop('Philippines only');
  if (/anywhere in ph\b|\(ph\)|\bph\b\)?$|^phl\b|- ph$|manila,? ph/.test(title)) return drop('Philippines only');
  if (UNFIT.test(title)) return drop('needs a profession or setting she does not have');
  let fam = null;
  for (const f of FAMILIES) if (f.title.test(title) && !(f.not && f.not.test(title))) { fam = f; break; }
  if (!fam) return drop('outside her skills');
  if (!lang) {
    const o = text.match(reOtherReq);
    if (o && !/(plus|preferred|nice to have|bonus|advantage|optional)/.test(text.slice(Math.max(0, o.index - 60), o.index + 140))) return drop(`needs ${o[1] || o[2]}`);
  }
  const el = eligibility(j);
  if (!el.ok) return drop(el.why);

  let fit = fam.base;
  const why = [];
  const gaps = [];
  const years = yearsRequired(j);
  if (!lang) {
    if (SENIOR.test(title)) {
      if (/\b(director|head|vp|vice president|chief (?!of staff)|avp|svp|evp|president|principal|partner)\b/.test(title)) return drop('leadership role');
      fit -= 12; gaps.push('Senior title');
    }
    if (/manager/.test(title)) { fit -= 6; }
  }
  if (years !== null) {
    if (years >= 6) return drop(`needs ${years}+ years`);
    if (years >= 4) { fit -= 9; gaps.push(`Asks for ${years}+ years; she has about two`); }
    else if (years <= 1) fit += 4;
  }
  if (el.level === 'india') fit += 5;
  if (el.level === 'worldwide') fit += 3;
  if (el.level === 'unclear') { fit -= 8; gaps.push(el.why); }
  const both = `${title} ${text}`;
  if (!korean && /\bkorean?\b/.test(text)) { fit += 14; why.push('Korean is useful here'); }
  if (/native korean|korean native|모국어/.test(both)) { fit -= 10; gaps.push('Asks for native Korean'); }
  if (!hindi && /\bhindi\b/.test(text)) { fit += 5; why.push('Hindi is useful here'); }
  if (/\b(sop|standard operating procedure)s?\b/.test(text)) { fit += 3; why.push('SOP writing, which she has done'); }
  if (/document(ation|ing)/.test(text)) { fit += 2; why.push('documentation and reporting'); }
  if (/schedul|calendar/.test(text)) { fit += 2; why.push('scheduling, which she did for department heads'); }
  if (/\bexcel\b|spreadsheet|google sheets/.test(text)) { fit += 2; why.push('advanced Excel'); }
  if (/cross-?functional|stakeholder|liais/.test(text)) { fit += 2; why.push('liaising between teams'); }
  if (/\bsap\b|\bmes\b|manufactur|pharma|textile/.test(text)) { fit += 3; why.push('SAP, pharma or manufacturing exposure'); }
  if (/night shift|graveyard|us (time ?zone|hours|shift)|est hours|pst hours|\b(est|pst|cst|et|pt) (time ?zone|hours|shift|business hours)/.test(text)) { gaps.push('US or night hours'); fit -= 3; }
  if (/bachelor|degree|graduate/.test(text)) why.push('degree requirement met');
  if (/\b(own|personal) (vehicle|car)\b/.test(text)) fit -= 10;
  fit = Math.max(0, Math.min(97, Math.round(fit)));
  const lead = {
    interpreting: 'Interpreting is her main profession', translation: 'Built on her Korean, Hindi and English', korean: 'Uses her Korean every day',
    'ai-training': 'AI language work suits a native Hindi and English speaker', admin: 'She managed executive schedules, reports and meetings', documentation: 'She writes SOPs, process guides and technical records',
    project: 'She coordinated teams, plans and daily targets', operations: 'She ran daily operations tracking and vendor contact', support: 'Clear English and Hindi communication under pressure',
    content: 'Native English writing and careful editing', training: 'She supported SAP training workshops and Q&A', marketing: 'She led event marketing and sponsorship teams at university',
    people: 'Coordination, records and people skills', finance: 'She has a Financial Markets degree and strong Excel', research: 'Careful research, records and reporting',
  }[fam.cat];
  return { ok: true, fit, category: fam.cat, years, eligibility: el, why: `${lead}. ${el.why}.${why.length ? ` Also asks for ${[...new Set(why)].slice(0, 3).join(', ')}.` : ''}`, gaps: gaps.join('. ') };
}

// Worth showing her, but not worth sending automatically: roles that turn on proven specialist
// or senior experience she doesn't have. They stay in the app under "stretch".
const STRETCH = /traineeship|\bseo\b|\baeo\b|\bgeo\b|\bgrowth\b|affiliate|influencer|email (marketing|& sms)|paid (media|ads)|marketing (manager|automation|operations|strateg|analyst|&amp|& data)|digital marketing (manager|specialist|strateg|associate)|\btax\b|bookkeep|accountant|accounting (professional|expert|specialist)|payroll|treasury|financial analyst|finops|credit (research|risk)|collections|instructional design|\bux\b|data science|computer vision|video annotator - physical|aerodynamic|physical sciences|environmental sciences|technical (project|program|recruit|customer success|support|author|writer)|implementation (project|and support)|data (center|migration|governance)|openshift|itsm|it (operations|support|business analyst|security)|\bit project|information technology|yardi|guidewire|tririga|zoho|hubspot|wordpress|woocommerce|shopify|kajabi|gohighlevel|\bghl\b|\bclay\b|certified|\bcfa\b|\bclinical|\bhcc\b|medical (writer|information|transcription|scribe)|\brcm\b|credentialing|mortgage|insurance (analyst|specialist|contract)|estimator|construction|forestry|environmental|\behs\b|(security|integrated) risk|risk (analyst|management)|\bsox\b|antifraud|liquidity|trade (monitoring|support)|investment|fundraising|(project|program|product|marketing|success|account|partnerships?|partnership development|community|media|content|brand|hr|people|relationship|support|operations|channel|team|growth|affiliate|social media|localization|development) manager(?!.*(entry|junior|associate))|^manager|\bsenior\b|\bsr\.?\b|\blead(er|ers)?\b(?! generation)|\bhead\b|\bchief\b|strategist|revenue operations|software quality|llm trainer|sap (ps|corporate)|microsoft|computer science|playable|image editor|story ?(editor|teller)|on-camera|(us|usa) (it|non-it|staffing)|it recruiter|healthcare recruiter|liability|fractional|consultant\b(?!.*(document))|voice (actor|talent)|telehealth|sourcing specialist|science writer|openings? for doctors|product catalog|homography|serverless|\biac\b|\bsap (car|gts|fico|sd|mm|pp|abap)\b|office 365|google cloud|\bazure\b|\baws\b|irdai|informatics|hardware and software|insurance expert|garment|\bsem\b|link building|regional account|web dev/;
export function autoOk(m, min = 55) {
  if (m.level === 'unclear' || m.fit < min || laneOf(m) === 'other') return false;
  const t = lc(squash(m.title));
  if (/korean|한국어|통역|번역|\bhindi\b/.test(t)) return !/voice (actor|talent)|mathemat|account executive/.test(t);
  if ((m.years ?? 0) >= 4) return false;
  return !STRETCH.test(t);
}
