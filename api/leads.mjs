/* =====================================================================
   Leads, for the console's Leads section (owners only): businesses we
   could build a better website for, from finding them to winning them.

   Find       Google Places (GOOGLE_PLACES_KEY on Render) lists businesses
              of a sector in an area; each website gets a quick check and a
              score out of 10 (higher = needs us more).
   Preview    a homepage concept we made for one business, on a private
              link (ergonsite.com/preview/<secret>), hidden from Google,
              deleted after 30 days. Opening it is recorded (the time only),
              so we know when to call.
   Contact    nothing is ever emailed from here. "Write email" opens your
              own mail program with a suggested text; you send it and press
              "Mark as sent". One follow-up after 6 days, no more.
   Result     meeting, won (becomes a client), not interested, no reply,
              do not contact. Personal details are deleted when a lead is
              lost, and 30 days after the follow-up when nobody answered.

   GET    /admin/api/leads                 every lead, counts and settings
   POST   /admin/api/leads/search          { sector, query, area, pageToken }
   POST   /admin/api/leads/check           { website }  check one website
   POST   /admin/api/leads                 add a lead
   GET    /admin/api/leads/l/:id           one lead with its suggested emails
   PUT    /admin/api/leads/l/:id           edit details
   DELETE /admin/api/leads/l/:id
   POST   /admin/api/leads/l/:id/recheck   check its website again
   POST   /admin/api/leads/l/:id/preview   { html }  upload or replace
   DELETE /admin/api/leads/l/:id/preview
   POST   /admin/api/leads/l/:id/extend    30 more days for the preview
   POST   /admin/api/leads/l/:id/sent      { kind: first | followup }
   POST   /admin/api/leads/l/:id/stage     { stage, meetingAt, reason }
   POST   /admin/api/leads/l/:id/seen-ok   "called them": clears the alert
   PUT    /admin/api/leads/settings        { monthlyLimit, lang }
   GET    /preview/:token                  the concept (public, private link)
   POST   /preview/:token/seen             the concept's own beacon
   ===================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';

const DAY = 86400000;
const PREVIEW_DAYS = 30;
const FOLLOW_UP_DAYS = 6;
const NO_REPLY_DAYS = 30;             // after the follow-up
const STAGES = ['found', 'preview', 'contacted', 'meeting', 'won', 'lost'];
const STAGE_LABEL = { found: 'Found', preview: 'Preview ready', contacted: 'Contacted', meeting: 'Meeting', won: 'Won', lost: 'Closed' };
const LOST = { 'not interested': 'Not interested', 'no reply': 'No reply', 'do not contact': 'Do not contact' };
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[A-Za-z]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const UA = 'Mozilla/5.0 (compatible; ErgonSite-SiteCheck/1.0; +https://ergonsite.com)';

/* sectors we can show real work for; the search words, and the example in the email */
export const SECTORS = {
  legal: { label: 'Law firms', query: 'law firm', example: { url: 'andreou.law', en: 'for a law firm in Larnaca', el: 'για δικηγορικό γραφείο στη Λάρνακα' } },
  insurance: { label: 'Insurance & financial advisors', query: 'insurance agent', example: { url: 'rafaelinsurance.com', en: 'for an insurance advisor', el: 'για ασφαλιστικό σύμβουλο' } },
  property: { label: 'Real estate & property developers', query: 'property developer', example: { url: 'mkakoullis.com', en: 'for a property developer', el: 'για εταιρεία ανάπτυξης ακινήτων' } },
  construction: { label: 'Construction companies', query: 'construction company', example: { url: 'mkakoullis.com', en: 'for a property developer and builder', el: 'για κατασκευαστική εταιρεία' } },
  stone: { label: 'Marble, stone, kitchens & interiors', query: 'marble and granite', example: { url: 'gmmarmi.com', en: 'for a marble and stone company in Larnaca', el: 'για εταιρεία μαρμάρων στη Λάρνακα' } },
  fitness: { label: 'Fitness, pilates & gyms', query: 'pilates studio', example: { url: 'apexfitnesscentrecy.com', en: 'for a pilates studio', el: 'για στούντιο pilates' } },
  other: { label: 'Other', query: '', example: null }
};
const AREAS = ['Larnaca', 'Nicosia', 'Limassol', 'Paphos', 'Ayia Napa', 'Paralimni'];

/* what the website check finds, in the order it matters, with wording for the emails */
const PROBLEMS = {
  none: { label: 'No website', points: 10, en: '', el: '' },
  down: { label: 'Website does not load', points: 9, en: '', el: '' },
  social: { label: 'Only a social media page', points: 9, en: '', el: '' },
  mobile: { label: 'Not made for phones', points: 3, en: 'is hard to use on a phone', el: 'δεν διαβάζεται εύκολα από κινητό' },
  https: { label: 'No secure connection (HTTPS)', points: 2, en: 'is marked "Not secure" by browsers', el: 'οι browsers τη χαρακτηρίζουν «Μη ασφαλή»' },
  old: { label: 'Not updated for years', points: 1, en: 'has not been updated for a while', el: 'δεν έχει ανανεωθεί εδώ και καιρό' },
  slow: { label: 'Slow to load', points: 1, en: 'takes a while to load', el: 'αργεί να φορτώσει' },
  call: { label: 'No tap-to-call button', points: 1, en: 'has no one-tap call button for visitors on a phone', el: 'δεν έχει κουμπί για άμεση κλήση από το κινητό' },
  builder: { label: 'Basic website builder', points: 1, en: 'is built on a generic template', el: 'είναι φτιαγμένη σε έτοιμο πρότυπο' },
  lang: { label: 'One language only', points: 1, en: 'is only available in one language', el: 'είναι διαθέσιμη μόνο σε μία γλώσσα' }
};
const BUILDERS = [
  ['Wix', /wix\.com|wixstatic\.com|_wixCIDX/i], ['Weebly', /weebly\.com/i], ['Jimdo', /jimdo/i], ['Webnode', /webnode/i],
  ['Site123', /site123/i], ['GoDaddy builder', /img1\.wsimg\.com|godaddy website builder/i], ['Lovable', /lovable\.(dev|app)|gptengineer/i],
  ['Hostinger builder', /zyrosite|zyro\.com|hostinger website builder/i], ['Strikingly', /strikingly/i]
];

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Nicosia' }));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const thisMonth = () => todayStr().slice(0, 7);
const dateOf = (t) => new Date(new Date(t).toLocaleString('en-US', { timeZone: 'Asia/Nicosia' }));
const dayOf = (t) => { const d = dateOf(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const niceDay = (t, lang) => new Date(t).toLocaleDateString(lang === 'el' ? 'el-GR' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Nicosia' });
const hostOf = (w) => { try { return new URL(/^https?:\/\//i.test(w) ? w : 'https://' + w).hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase(); } catch { return ''; } };
// many businesses share a host (a Facebook page, Linktree…): there the page path tells them apart
const SHARED_HOSTS = /^(facebook\.com|fb\.com|instagram\.com|linktr\.ee|linkedin\.com|tiktok\.com|sites\.google\.com|google\.com|business\.site|localhost)$/;
const SOCIAL_HOSTS = /^(facebook\.com|fb\.com|instagram\.com|linktr\.ee|linkedin\.com|tiktok\.com)$/;
const siteKey = (w) => {
  const host = hostOf(w);
  if (!host || !SHARED_HOSTS.test(host)) return host;
  try { return host + new URL(/^https?:\/\//i.test(w) ? w : 'https://' + w).pathname.replace(/\/+$/, '').toLowerCase(); } catch { return host; }
};
const normName = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9Ͱ-Ͽ]+/g, ' ').replace(/\b(ltd|llc|limited|co|and)\b/g, ' ').replace(/\s+/g, ' ').trim();

/* ---------- the website check ---------- */
function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') || v.startsWith('::ffff:192.168.');
}

export function makeChecker({ allowLocal = false, fetchImpl = (...a) => fetch(...a) } = {}) {
  async function safeHost(host) {
    if (allowLocal) return;
    if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) throw new Error('private address');
    const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
    if (addrs.some((a) => privateAddress(a.address))) throw new Error('private address');
  }
  async function get(url) {
    let current = url;
    const t0 = Date.now();
    for (let hop = 0; hop < 6; hop++) {
      const u = new URL(current);
      await safeHost(u.hostname);
      const res = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': UA, Accept: 'text/html,*/*;q=0.5', 'Accept-Language': 'en,el;q=0.8' } });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location'), current).href;
        continue;
      }
      // read at most 2 MB
      let html = '';
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          html += dec.decode(value, { stream: true });
          if (size > 2_000_000) { try { await reader.cancel(); } catch { /* ignore */ } break; }
        }
      } else html = await res.text();
      return { status: res.status, url: current, html, ms: Date.now() - t0 };
    }
    throw new Error('too many redirects');
  }

  return async function check(website) {
    const checkedAt = Date.now();
    const w = String(website || '').trim();
    if (!w) return { score: 10, problems: ['none'], checkedAt, note: '' };
    let host;
    try { host = new URL(/^https?:\/\//i.test(w) ? w : 'https://' + w); } catch { return { score: 9, problems: ['down'], checkedAt, note: 'Not a valid address' }; }
    if (SOCIAL_HOSTS.test(hostOf(w))) return { score: 9, problems: ['social'], checkedAt, note: 'Their listing points to ' + hostOf(w) + ' instead of a website' };
    const tail = host.pathname + host.search;
    let page = null, secure = true, firstError = '';
    try { page = await get('https://' + host.host + tail); } catch (e) { firstError = e.message; secure = false; }
    if (!page) {
      try { page = await get('http://' + host.host + tail); } catch (e) { firstError ||= e.message; }
    }
    if (!page || page.status >= 400) {
      return { score: 9, problems: ['down'], checkedAt, note: page ? 'The site answered with error ' + page.status : 'No answer (' + (firstError || 'error') + ')' };
    }
    if (!page.url.startsWith('https:')) secure = false;
    const html = page.html;
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    // a page drawn by JavaScript shows little in its HTML: skip the checks that need the content
    const jsApp = text.length < 400 && /<div[^>]+id=["']?(root|app|__next|__nuxt)/i.test(html);
    const problems = [];
    if (!/<meta[^>]+name=["']?viewport/i.test(html)) problems.push('mobile');
    if (!secure) problems.push('https');
    let builder = '';
    for (const [name, re] of BUILDERS) if (re.test(html)) { builder = name; break; }
    if (!jsApp) {
      const years = [...html.matchAll(/(?:©|&copy;|&#169;|copyright)[^<]{0,60}?((?:19|20)\d{2})(?:\s*[-–]\s*((?:19|20)\d{2}))?/gi)]
        .flatMap((m) => [Number(m[1]), Number(m[2] || 0)]).filter(Boolean);
      const year = years.length ? Math.max(...years) : 0;
      if (year && year <= new Date().getFullYear() - 3) problems.push('old');
    }
    if (page.ms > 3500) problems.push('slow');
    if (!jsApp && !/href=["']?tel:/i.test(html)) problems.push('call');
    if (builder) problems.push('builder');
    const twoLangs = /hreflang=/i.test(html) || /href=["'][^"']*\/(el|gr|en)(\/|["'?#])/i.test(html) || /[?&]lang=(el|en|gr)/i.test(html) || (/>\s*(EN|ENG|English)\s*</.test(html) && />\s*(EL|GR|ΕΛ|Ελληνικά)\s*</i.test(html));
    if (!jsApp && !twoLangs) problems.push('lang');
    const score = Math.min(10, problems.reduce((n, k) => n + PROBLEMS[k].points, 0));
    return { score, problems, checkedAt, ms: page.ms, finalUrl: page.url, builder, note: jsApp ? 'Built with JavaScript: content checks skipped' : '' };
  };
}

/* ===================================================================== */
export function setupLeads({ db, store, send, readJson, clean, id, now, dataDir, siteUrl, placesKey, allowLocal, clients, placesPerMonth = 900, placesPerDay = 30 }) {
  const check = makeChecker({ allowLocal });
  const PREV_DIR = path.join(dataDir, 'previews');
  fs.mkdirSync(PREV_DIR, { recursive: true });

  const ensure = () => {
    const x = db.leads || (db.leads = {});
    x.list ||= [];
    x.settings ||= {};
    x.settings.monthlyLimit ??= 15;
    x.settings.lang ??= 'en';
    return x;
  };
  ensure();

  const previewFile = (token) => path.join(PREV_DIR, token + '.html');
  const previewUrl = (l) => (l.preview && !l.preview.removed ? siteUrl + '/preview/' + l.preview.token : '');

  /* ---------- what each lead needs now ---------- */
  function flags(l) {
    const t = now();
    const p = l.preview && !l.preview.removed ? l.preview : null;
    const seenNew = !!(p && p.lastSeenAt && p.lastSeenAt > (l.seenAckAt || 0) && ['preview', 'contacted'].includes(l.stage));
    const followUpDue = l.stage === 'contacted' && !l.followupSentAt && l.followupDue && l.followupDue <= todayStr();
    const noReplyDue = l.stage === 'contacted' && l.followupSentAt && t - l.followupSentAt > 14 * DAY;
    const meetingSoon = l.stage === 'meeting' && l.meetingAt && l.meetingAt.slice(0, 10) >= todayStr() && Date.parse(l.meetingAt.slice(0, 10)) - Date.parse(todayStr()) <= 7 * DAY;
    const expiresSoon = !!(p && ['preview', 'contacted', 'meeting'].includes(l.stage) && p.expiresAt - t < 5 * DAY);
    return { seenNew, followUpDue, noReplyDue, meetingSoon, expiresSoon };
  }

  /* ---------- the suggested emails ---------- */
  function drafts(l, user) {
    const lang = l.lang === 'el' ? 'el' : 'en';
    const sender = (user && user.name) || 'ErgonSite';
    const url = previewUrl(l);
    const ex = (SECTORS[l.sector] || SECTORS.other).example;
    const probs = (l.audit && l.audit.problems) || [];
    const words = probs.filter((k) => PROBLEMS[k] && PROBLEMS[k][lang]).slice(0, 2).map((k) => PROBLEMS[k][lang]);
    const hello = lang === 'el' ? (l.contact ? `Καλησπέρα ${l.contact},` : 'Καλησπέρα σας,') : (l.contact ? `Hello ${l.contact},` : 'Hello,');
    const optOut = lang === 'el'
      ? 'Αν δεν θέλετε να σας ξαναγράψουμε, απαντήστε απλώς «όχι» και δεν θα επικοινωνήσουμε ξανά μαζί σας.'
      : 'If you would rather not hear from us, just reply "no" and we will not contact you again.';
    const sign = `${sender}\nErgonSite · ergonsite.com`;
    let noticed;
    if (lang === 'el') {
      noticed = probs.includes('none') ? 'Είδαμε ότι δεν έχετε ακόμη ιστοσελίδα.'
        : probs.includes('social') ? 'Είδαμε ότι για ιστοσελίδα χρησιμοποιείτε τη σελίδα σας στα social media.'
        : probs.includes('down') ? 'Προσπαθήσαμε να δούμε την ιστοσελίδα σας, αλλά αυτή τη στιγμή δεν φορτώνει.'
          : words.length ? `Ρίξαμε μια ματιά στην ιστοσελίδα σας και παρατηρήσαμε ότι ${words.join(' και ')}.`
            : 'Ρίξαμε μια ματιά στην ιστοσελίδα σας και πιστεύουμε ότι μπορεί να γίνει ακόμη καλύτερη.';
    } else {
      noticed = probs.includes('none') ? `We noticed that ${l.name} does not have a website yet.`
        : probs.includes('social') ? `We noticed that ${l.name} uses a social media page instead of a website.`
        : probs.includes('down') ? 'We tried to visit your website, but it does not seem to load at the moment.'
          : words.length ? `We had a look at your website and noticed that it ${words.join(' and ')}.`
            : 'We had a look at your website and believe it could work even harder for you.';
    }
    const exampleLine = ex
      ? (lang === 'el' ? `Πρόσφατα φτιάξαμε το ${ex.url} ${ex.el}.` : `We recently built ${ex.url} ${ex.en}.`)
      : (lang === 'el' ? 'Μπορείτε να δείτε δουλειές μας στο ergonsite.com/projects.' : 'You can see some of our recent work at ergonsite.com/projects.');
    let first;
    if (lang === 'el') {
      first = {
        subject: `Μια ιδέα για την ιστοσελίδα σας, ${l.name}`,
        body: [hello, '',
          `Ονομάζομαι ${sender} και είμαι από την ErgonSite, εταιρεία κατασκευής ιστοσελίδων στη Λάρνακα. ${noticed}`, '',
          url ? `Γι' αυτό ετοιμάσαμε ένα πρώτο σχέδιο για το πώς θα μπορούσε να είναι η ιστοσελίδα σας:\n${url}\n\nΕίναι φτιαγμένο ειδικά για εσάς και δεν είναι δημόσιο.`
            : 'Θα χαρούμε να σας ετοιμάσουμε δωρεάν ένα πρώτο σχέδιο για το πώς θα μπορούσε να είναι η ιστοσελίδα σας.', '',
          exampleLine, '',
          'Αν σας ενδιαφέρει, θα χαρούμε να σας το δείξουμε από κοντά, σε περίπου 15 λεπτά και χωρίς καμία δέσμευση.', '',
          'Με εκτίμηση,', sign, '', optOut].join('\n')
      };
    } else {
      first = {
        subject: `A website idea for ${l.name}`,
        body: [hello, '',
          `I'm ${sender} from ErgonSite, a web studio in Larnaca. ${noticed}`, '',
          url ? `So we put together a first concept of how your website could look:\n${url}\n\nIt was made just for you and it is not public.`
            : 'We would be glad to prepare a free first concept of how your website could look.', '',
          exampleLine, '',
          'If you like the idea, we would be happy to show it to you in person, in about 15 minutes and with no obligation.', '',
          'Kind regards,', sign, '', optOut].join('\n')
      };
    }
    const until = l.preview && !l.preview.removed ? niceDay(l.preview.expiresAt, lang) : '';
    const followup = lang === 'el'
      ? { subject: 'Re: ' + first.subject,
        body: [hello, '', `Μια σύντομη υπενθύμιση για το σχέδιο που ετοιμάσαμε για εσάς${url ? ':\n' + url + (until ? `\n(θα είναι διαθέσιμο μέχρι τις ${until})` : '') : '.'}`, '',
          'Αν σας ενδιαφέρει, θα χαρούμε να βρεθούμε για 15 λεπτά. Αν όχι, κανένα πρόβλημα, και δεν θα σας ξαναγράψουμε.', '', 'Με εκτίμηση,', sign].join('\n') }
      : { subject: 'Re: ' + first.subject,
        body: [hello, '', `Just a short follow-up on the concept we made for ${l.name}${url ? ':\n' + url + (until ? `\n(it stays online until ${until})` : '') : '.'}`, '',
          'If it is of interest, we would be happy to meet for 15 minutes. If not, no problem at all, and we will not write again.', '', 'Kind regards,', sign].join('\n') };
    return { lang, first: { to: l.email || '', ...first }, followup: { to: l.email || '', ...followup } };
  }

  function out(l, user, full) {
    const o = {
      id: l.id, name: l.name, sector: l.sector, sectorLabel: (SECTORS[l.sector] || SECTORS.other).label, area: l.area, address: l.address || '',
      phone: l.phone || '', website: l.website || '', mapsUrl: l.mapsUrl || '', email: l.email || '', contact: l.contact || '', notes: l.notes || '',
      lang: l.lang || 'en', stage: l.stage, stageLabel: l.stage === 'lost' ? (LOST[l.lostReason] || 'Closed') : STAGE_LABEL[l.stage],
      lostReason: l.lostReason || '', audit: l.audit ? { ...l.audit, labels: (l.audit.problems || []).map((k) => PROBLEMS[k] ? PROBLEMS[k].label : k) } : null,
      preview: l.preview ? { url: previewUrl(l), createdAt: l.preview.createdAt, expiresAt: l.preview.expiresAt, removed: !!l.preview.removed,
        seenAt: l.preview.seenAt || null, lastSeenAt: l.preview.lastSeenAt || null, views: l.preview.views || 0 } : null,
      contactedAt: l.contactedAt || null, followupDue: l.followupDue || null, followupSentAt: l.followupSentAt || null,
      meetingAt: l.meetingAt || '', wonAt: l.wonAt || null, clientId: l.clientId || null, closedAt: l.closedAt || null,
      createdAt: l.createdAt, by: l.by || '', flags: flags(l)
    };
    if (full) o.mail = drafts(l, user);
    return o;
  }

  /* ---------- the same business twice, or one that asked us not to write ---------- */
  function known({ placeId, website, name }) {
    const x = ensure();
    const h = siteKey(website), n = normName(name);
    const lead = x.list.find((l) => (placeId && l.placeId === placeId) || (h && siteKey(l.website) === h) || (n && normName(l.name) === n));
    if (lead) return { kind: lead.lostReason === 'do not contact' ? 'blocked' : 'lead', id: lead.id, stage: lead.stage };
    const cl = clients.list().find((c) => (h && (siteKey(c.website) === h || siteKey(c.domain) === h)) || (n && normName(c.name) === n));
    if (cl) return { kind: 'client', id: cl.id };
    return null;
  }

  /* ---------- Google Places ---------- */
  /* our own cap on Google searches, under Google's free monthly amount (1,000 for this kind of
     search), so the card on the Google account is never charged */
  function usage() {
    const x = ensure();
    const u = x.usage || (x.usage = {});
    const today = todayStr();
    if (u.month !== today.slice(0, 7)) { u.month = today.slice(0, 7); u.monthCount = 0; }
    if (u.day !== today) { u.day = today; u.dayCount = 0; }
    return u;
  }
  const usageOut = () => { const u = usage(); return { month: u.monthCount, monthLimit: placesPerMonth, day: u.dayCount, dayLimit: placesPerDay }; };
  async function places(textQuery, pageToken) {
    if (!placesKey) throw httpError(400, 'Add GOOGLE_PLACES_KEY on Render to search Google. You can still add a business by hand.');
    const u = usage();
    if (u.monthCount >= placesPerMonth) throw httpError(429, `That is ${placesPerMonth} Google searches this month, the safe limit inside Google's free amount. Searching opens again on the 1st; until then add businesses by hand.`);
    if (u.dayCount >= placesPerDay) throw httpError(429, `That is ${placesPerDay} Google searches today. Searching opens again tomorrow; until then add businesses by hand.`);
    u.monthCount++; u.dayCount++; store.save();
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json', 'X-Goog-Api-Key': placesKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.websiteUri,places.nationalPhoneNumber,places.internationalPhoneNumber,places.googleMapsUri,places.businessStatus,places.primaryTypeDisplayName,nextPageToken'
      },
      body: JSON.stringify({ textQuery, languageCode: 'en', regionCode: 'CY', pageSize: 20, ...(pageToken ? { pageToken } : {}) })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw httpError(502, 'Google said: ' + ((data.error && data.error.message) || 'error ' + res.status));
    return data;
  }

  async function pool(items, n, fn) {
    const outv = new Array(items.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) { const k = i++; outv[k] = await fn(items[k], k); }
    }));
    return outv;
  }

  /* ---------- housekeeping: old previews and unanswered leads ---------- */
  function forget(l) {
    // keep the business, drop the people
    l.contact = ''; l.email = ''; l.notes = '';
    removePreview(l);
  }
  function removePreview(l) {
    if (!l.preview || l.preview.removed) return;
    try { fs.unlinkSync(previewFile(l.preview.token)); } catch { /* already gone */ }
    l.preview.removed = true;
    l.preview.removedAt = now();
  }
  function tidy() {
    const x = ensure();
    const t = now();
    let changed = false;
    for (const l of x.list) {
      if (l.preview && !l.preview.removed && l.preview.expiresAt < t) { removePreview(l); changed = true; }
      if (l.stage === 'contacted') {
        const since = l.followupSentAt || (l.contactedAt ? l.contactedAt + FOLLOW_UP_DAYS * DAY : 0);
        if (since && t - since > NO_REPLY_DAYS * DAY) {
          l.stage = 'lost'; l.lostReason = 'no reply'; l.closedAt = t; forget(l); changed = true;
        }
      }
    }
    if (changed) store.save();
  }
  setInterval(tidy, 3600_000).unref();
  setTimeout(tidy, 5000).unref();

  /* ---------- input ---------- */
  function leadInput(b, old) {
    const l = old || { id: id(8), stage: 'found', createdAt: now() };
    for (const [k, n] of [['name', 120], ['area', 60], ['address', 200], ['phone', 40], ['website', 200], ['contact', 80], ['notes', 3000], ['mapsUrl', 300], ['placeId', 200]]) {
      if (b[k] !== undefined) l[k] = clean(b[k], n);
    }
    if (b.email !== undefined) {
      const e = clean(b.email, 160);
      if (e && !EMAIL_RE.test(e)) throw httpError(400, 'That email address is not valid.');
      l.email = e;
    }
    if (b.sector !== undefined) l.sector = SECTORS[b.sector] ? b.sector : 'other';
    if (b.lang !== undefined) l.lang = b.lang === 'el' ? 'el' : 'en';
    l.sector ||= 'other';
    l.lang ||= ensure().settings.lang;
    if (!l.name) throw httpError(400, 'The business needs a name.');
    return l;
  }
  const contactedThisMonth = () => ensure().list.filter((l) => l.contactedAt && dayOf(l.contactedAt).slice(0, 7) === thisMonth()).length;

  /* ---------- routes ---------- */
  async function handle(req, res, p, user) {
    if (user.role !== 'owner') return send(res, 403, { message: 'Only owners can see leads.' });
    const x = ensure();
    const body = (limit) => readJson(req, limit || 64 * 1024);

    if (p === '/leads' && req.method === 'GET') {
      const list = [...x.list].sort((a, b) => b.createdAt - a.createdAt).map((l) => out(l, user));
      return send(res, 200, {
        leads: list, settings: x.settings, sectors: Object.fromEntries(Object.entries(SECTORS).map(([k, s]) => [k, s.label])), areas: AREAS,
        searchReady: !!placesKey, usage: usageOut(), month: { contacted: contactedThisMonth(), limit: x.settings.monthlyLimit }
      });
    }

    if (p === '/leads/settings' && req.method === 'PUT') {
      const b = await body();
      if (b.monthlyLimit !== undefined) x.settings.monthlyLimit = Math.max(1, Math.min(200, Math.round(Number(b.monthlyLimit) || 15)));
      if (b.lang !== undefined) x.settings.lang = b.lang === 'el' ? 'el' : 'en';
      store.save();
      return send(res, 200, { settings: x.settings });
    }

    if (p === '/leads/search' && req.method === 'POST') {
      const b = await body();
      const sector = SECTORS[b.sector] ? b.sector : 'other';
      const what = clean(b.query, 80) || SECTORS[sector].query;
      const area = clean(b.area, 60) || 'Larnaca';
      if (!what) throw httpError(400, 'Say what kind of business to look for.');
      const data = await places(`${what} in ${area}, Cyprus`, clean(b.pageToken, 500) || '');
      const found = (data.places || []).filter((pl) => pl.businessStatus !== 'CLOSED_PERMANENTLY');
      const results = await pool(found, 5, async (pl) => {
        const name = (pl.displayName && pl.displayName.text) || 'Unnamed';
        const website = pl.websiteUri || '';
        const k = known({ placeId: pl.id, website, name });
        const audit = k ? null : await check(website).catch(() => ({ score: 9, problems: ['down'], checkedAt: now() }));
        return {
          placeId: pl.id, name, website, address: pl.formattedAddress || '', phone: pl.internationalPhoneNumber || pl.nationalPhoneNumber || '',
          mapsUrl: pl.googleMapsUri || '', type: (pl.primaryTypeDisplayName && pl.primaryTypeDisplayName.text) || '',
          known: k, audit: audit && { ...audit, labels: audit.problems.map((q) => PROBLEMS[q].label) }
        };
      });
      results.sort((a, b) => (!!a.known - !!b.known) || ((b.audit ? b.audit.score : -1) - (a.audit ? a.audit.score : -1)));
      return send(res, 200, { query: `${what} in ${area}`, sector, area, results, nextPageToken: data.nextPageToken || '', usage: usageOut() });
    }

    if (p === '/leads/check' && req.method === 'POST') {
      const b = await body();
      const a = await check(clean(b.website, 200));
      return send(res, 200, { audit: { ...a, labels: a.problems.map((q) => PROBLEMS[q].label) } });
    }

    if (p === '/leads' && req.method === 'POST') {
      const b = await body();
      const k = known({ placeId: clean(b.placeId, 200), website: clean(b.website, 200), name: clean(b.name, 120) });
      if (k && k.kind === 'blocked') return send(res, 400, { message: 'This business asked not to be contacted.' });
      if (k && k.kind === 'client') return send(res, 400, { message: 'This business is already a client.' });
      if (k && k.kind === 'lead') return send(res, 400, { message: 'This business is already in your leads.', id: k.id });
      const l = leadInput(b);
      l.by = user.name;
      l.audit = b.audit && typeof b.audit.score === 'number' && Array.isArray(b.audit.problems)
        ? { score: Math.max(0, Math.min(10, Math.round(b.audit.score))), problems: b.audit.problems.filter((q) => PROBLEMS[q]), checkedAt: Number(b.audit.checkedAt) || now(), note: clean(b.audit.note, 120), builder: clean(b.audit.builder, 40) }
        : await check(l.website);
      x.list.push(l); store.save();
      return send(res, 201, { lead: out(l, user, true) });
    }

    const m = p.match(/^\/leads\/l\/([A-Za-z0-9_-]+)(\/[a-z-]+)?$/);
    if (m) {
      const l = x.list.find((k) => k.id === m[1]);
      if (!l) return send(res, 404, { message: 'Lead not found.' });
      const act = m[2] || '';

      if (!act && req.method === 'GET') return send(res, 200, { lead: out(l, user, true), month: { contacted: contactedThisMonth(), limit: x.settings.monthlyLimit } });
      if (!act && req.method === 'PUT') {
        if (l.lostReason === 'do not contact') return send(res, 400, { message: 'This business asked not to be contacted.' });
        const before = l.website;
        leadInput(await body(), l);
        if (l.website !== before) l.audit = await check(l.website);
        store.save();
        return send(res, 200, { lead: out(l, user, true) });
      }
      if (!act && req.method === 'DELETE') {
        removePreview(l);
        x.list = x.list.filter((k) => k !== l); store.data.leads.list = x.list; store.save();
        return send(res, 200, { ok: true });
      }
      if (act === '/recheck' && req.method === 'POST') {
        l.audit = await check(l.website); store.save();
        return send(res, 200, { lead: out(l, user, true) });
      }
      if (act === '/preview' && req.method === 'POST') {
        if (['won', 'lost'].includes(l.stage)) return send(res, 400, { message: 'This lead is closed.' });
        const b = await body(8 * 1024 * 1024);
        const html = String(b.html || '');
        if (!/<html|<body|<!doctype/i.test(html) || html.length < 200) return send(res, 400, { message: 'That file does not look like a web page (.html).' });
        if (l.preview && !l.preview.removed) {
          fs.writeFileSync(previewFile(l.preview.token), html);
          l.preview.updatedAt = now();
        } else {
          const token = id(18);
          fs.writeFileSync(previewFile(token), html);
          l.preview = { token, createdAt: now(), expiresAt: now() + PREVIEW_DAYS * DAY, views: 0 };
        }
        if (l.stage === 'found') l.stage = 'preview';
        store.save();
        return send(res, 200, { lead: out(l, user, true) });
      }
      if (act === '/preview' && req.method === 'DELETE') {
        removePreview(l);
        if (l.stage === 'preview') l.stage = 'found';
        store.save();
        return send(res, 200, { lead: out(l, user, true) });
      }
      if (act === '/extend' && req.method === 'POST') {
        if (!l.preview || l.preview.removed) return send(res, 400, { message: 'There is no preview to keep.' });
        l.preview.expiresAt = Math.max(l.preview.expiresAt, now()) + PREVIEW_DAYS * DAY;
        store.save();
        return send(res, 200, { lead: out(l, user, true) });
      }
      if (act === '/sent' && req.method === 'POST') {
        const b = await body();
        if (['won', 'lost'].includes(l.stage)) return send(res, 400, { message: 'This lead is closed.' });
        let warning = '';
        if (b.kind === 'followup') {
          if (!l.contactedAt) return send(res, 400, { message: 'Send the first email first.' });
          if (l.followupSentAt) return send(res, 400, { message: 'The follow-up was already sent. One is enough.' });
          l.followupSentAt = now();
        } else {
          if (l.contactedAt) return send(res, 400, { message: 'The first email was already marked as sent.' });
          if (contactedThisMonth() >= x.settings.monthlyLimit) warning = `That makes ${contactedThisMonth() + 1} businesses contacted this month, over your limit of ${x.settings.monthlyLimit}.`;
          l.contactedAt = now();
          const d = new Date(Date.parse(todayStr() + 'T00:00:00Z') + FOLLOW_UP_DAYS * DAY);
          l.followupDue = d.toISOString().slice(0, 10);
          if (['found', 'preview'].includes(l.stage)) l.stage = 'contacted';
        }
        store.save();
        return send(res, 200, { lead: out(l, user, true), warning });
      }
      if (act === '/seen-ok' && req.method === 'POST') {
        l.seenAckAt = now(); store.save();
        return send(res, 200, { lead: out(l, user, true) });
      }
      if (act === '/stage' && req.method === 'POST') {
        const b = await body();
        const stage = STAGES.includes(b.stage) ? b.stage : null;
        if (!stage) return send(res, 400, { message: 'Unknown stage.' });
        if (l.lostReason === 'do not contact') return send(res, 400, { message: 'This business asked not to be contacted.' });
        if (stage === 'meeting') {
          const when = clean(b.meetingAt, 16);
          if (!DATE_RE.test(when.slice(0, 10))) return send(res, 400, { message: 'Pick the day of the meeting.' });
          l.meetingAt = when; l.meetingSetAt ||= now();
          l.seenAckAt = now();
        }
        if (stage === 'won') {
          const cid = clients.addFromLead({ name: l.name, contact: l.contact, email: l.email, phone: l.phone, website: l.website, notes: 'From Leads (' + (SECTORS[l.sector] || SECTORS.other).label + ', ' + (l.area || '') + ')' });
          l.clientId = cid; l.wonAt = now();
          removePreview(l);
        }
        if (stage === 'lost') {
          l.lostReason = LOST[b.reason] ? b.reason : 'not interested';
          l.closedAt = now();
          forget(l);
          if (l.lostReason === 'do not contact') { l.phone = ''; l.address = ''; }
        } else {
          l.lostReason = ''; l.closedAt = null;
        }
        l.stage = stage;
        store.save();
        return send(res, 200, { lead: out(l, user, true) });
      }
    }
    return send(res, 404, { message: 'Not found' });
  }

  /* ---------- the private preview page ---------- */
  const PREVIEW_CSP = "default-src 'self' data: https:; script-src 'self' 'unsafe-inline' https:; style-src 'self' 'unsafe-inline' https:; img-src * data: blob:; font-src * data:; media-src * data: blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";
  function gone(res, status) {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    res.end('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ErgonSite</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:90px 20px;color:#1d1d1f"><h1 style="letter-spacing:-.03em;font-size:28px">This design concept is no longer online</h1><p style="color:#555">Concepts are kept for a limited time. To see it again, or to talk about your website, write to <a href="mailto:info@ergonsite.com" style="color:#1b3a9e">info@ergonsite.com</a>.</p><p><a href="https://ergonsite.com" style="color:#1b3a9e">ergonsite.com</a></p>');
  }
  function servePreview(req, res, token) {
    if (!TOKEN_RE.test(token)) return gone(res, 404);
    const l = ensure().list.find((k) => k.preview && k.preview.token === token);
    if (!l || l.preview.removed || l.preview.expiresAt < now() || !fs.existsSync(previewFile(token))) return gone(res, l ? 410 : 404);
    let html = fs.readFileSync(previewFile(token), 'utf8');
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const head = '<meta name="robots" content="noindex, nofollow, noarchive">';
    const bar = `<div id="es-concept" style="position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:10px;max-width:calc(100% - 24px);padding:9px 10px 9px 16px;border-radius:999px;background:rgba(17,17,19,.92);color:#fff;font:500 13px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);backdrop-filter:blur(8px)"><span>Design concept by <a href="https://ergonsite.com" target="_blank" rel="noopener" style="color:#fff;font-weight:700;text-decoration:none">ErgonSite</a> for ${esc(l.name)}</span><button type="button" aria-label="Hide" onclick="this.parentNode.remove()" style="flex:0 0 24px;border:0;background:rgba(255,255,255,.14);color:#fff;width:24px;height:24px;border-radius:50%;cursor:pointer;font-size:14px;line-height:24px;padding:0;margin:0">×</button></div>`;
    // the first real visit is recorded by this beacon; link checkers that do not run pages are not counted,
    // and the console opens previews with #team so our own looks do not count either
    const beacon = `<script>(function(){if(location.hash==='#team')return;var t=setTimeout(function(){try{navigator.sendBeacon('/preview/${token}/seen')}catch(e){}},2500);document.addEventListener('visibilitychange',function(){if(document.hidden)clearTimeout(t)})})()</script>`;
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (mm) => mm + head) : head + html;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, bar + beacon + '</body>') : html + bar + beacon;
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Content-Security-Policy': PREVIEW_CSP, 'Referrer-Policy': 'no-referrer'
    });
    res.end(html);
  }
  const BOT_RE = /bot|crawl|spider|preview|scan|fetch|curl|wget|python|headless|safelinks|proofpoint|mimecast|barracuda/i;
  function seen(req, res, token) {
    const l = TOKEN_RE.test(token) && ensure().list.find((k) => k.preview && k.preview.token === token && !k.preview.removed);
    if (l && !BOT_RE.test(String(req.headers['user-agent'] || ''))) {
      const t = now();
      if (!l.preview.lastSeenAt || t - l.preview.lastSeenAt > 60_000) {
        l.preview.seenAt ||= t;
        l.preview.lastSeenAt = t;
        l.preview.views = (l.preview.views || 0) + 1;
        store.save();
      }
    }
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
  }

  /* ---------- for the dashboard and Reports ---------- */
  function attention() {
    const list = ensure().list.map((l) => ({ l, f: flags(l) }));
    const pick = (key) => list.filter((v) => v.f[key]).map((v) => ({ id: v.l.id, name: v.l.name, stage: v.l.stage, website: v.l.website, phone: v.l.phone,
      seenAt: v.l.preview && v.l.preview.lastSeenAt, views: v.l.preview && v.l.preview.views, followupDue: v.l.followupDue, followupSentAt: v.l.followupSentAt,
      meetingAt: v.l.meetingAt, expiresAt: v.l.preview && v.l.preview.expiresAt }));
    const a = { seen: pick('seenNew'), followUp: pick('followUpDue'), noReply: pick('noReplyDue'), meetings: pick('meetingSoon'), expiring: pick('expiresSoon') };
    a.count = a.seen.length + a.followUp.length;
    a.month = { contacted: contactedThisMonth(), limit: ensure().settings.monthlyLimit };
    a.open = ensure().list.filter((l) => !['won', 'lost'].includes(l.stage)).length;
    return a;
  }
  function funnel(from, to) {
    const list = ensure().list;
    const inRange = (t) => t && dayOf(t).slice(0, 7) >= from && dayOf(t).slice(0, 7) <= to;
    const months = new Map();
    const row = (t) => { const m = dayOf(t).slice(0, 7); if (!months.has(m)) months.set(m, { month: m, added: 0, contacted: 0, seen: 0, meetings: 0, won: 0 }); return months.get(m); };
    for (const l of list) {
      if (inRange(l.createdAt)) row(l.createdAt).added++;
      if (inRange(l.contactedAt)) row(l.contactedAt).contacted++;
      if (l.preview && inRange(l.preview.seenAt)) row(l.preview.seenAt).seen++;
      if (inRange(l.meetingSetAt)) row(l.meetingSetAt).meetings++;
      if (inRange(l.wonAt)) row(l.wonAt).won++;
    }
    const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
    const total = rows.reduce((t, r) => { for (const k of ['added', 'contacted', 'seen', 'meetings', 'won']) t[k] += r[k]; return t; }, { added: 0, contacted: 0, seen: 0, meetings: 0, won: 0 });
    const bySector = {};
    for (const l of list) if (inRange(l.contactedAt)) {
      const s = (SECTORS[l.sector] || SECTORS.other).label;
      bySector[s] ||= { sector: s, contacted: 0, meetings: 0, won: 0 };
      bySector[s].contacted++;
      if (l.meetingSetAt) bySector[s].meetings++;
      if (l.wonAt) bySector[s].won++;
    }
    return { rows, total, bySector: Object.values(bySector).sort((a, b) => b.contacted - a.contacted) };
  }

  return { handle, servePreview, seen, attention, attentionCount: () => attention().count, funnel };
}
