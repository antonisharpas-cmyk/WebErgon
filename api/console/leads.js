/* =====================================================================
   ErgonSite console: Leads (owners only).

   #leads            every lead, by what needs doing
   #leads/find       search Google for a sector in an area, check websites
   #leads/l/ID       one lead: website check, preview, emails, result
   Nothing here emails anyone. "Write email" opens your own mail program
   with a suggested text; you send it and press "Mark as sent".
   Uses the helpers console.js puts on window.ErgonConsole.
   ===================================================================== */
(function () {
  'use strict';
  const C = window.ErgonConsole;
  if (!C) return;
  const { $, h, api, toast } = C;

  const S = { data: null, search: '', stages: [], sectors: [], prios: [], contact: [], find: { sector: 'legal', query: '', area: 'Larnaca', result: null, busy: false } };
  const root = () => $('#leadsRoot');
  const DAY = 86400000;
  const pad = (n) => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const day = (d) => (d ? new Date((typeof d === 'number' ? d : d.slice(0, 10) + 'T00:00:00')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const ago = (t) => {
    if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 2) return 'just now';
    if (m < 60) return m + ' min ago';
    const hh = Math.round(m / 60);
    if (hh < 24) return hh + ' h ago';
    const d = Math.round(hh / 24);
    return d === 1 ? 'yesterday' : d + ' days ago';
  };
  const inDays = (t) => Math.ceil((t - Date.now()) / DAY);
  const link = (w) => (/^https?:/i.test(w) ? w : 'https://' + w);
  const scoreChip = (a) => (!a ? null : a.score === null || a.score === undefined
    ? h('span', { class: 'x-score smid', title: 'The site turns away automatic checks: open it and judge yourself', text: '?/10' })
    : h('span', { class: 'x-score s' + (a.score >= 7 ? 'hi' : a.score >= 4 ? 'mid' : 'lo'), title: 'Higher = needs a new website more', text: a.score + '/10' }));
  const stageChip = (l) => h('span', { class: 'x-chip lead-' + l.stage + (l.lostReason ? ' lead-' + l.lostReason.replace(/ /g, '-') : ''), text: l.stageLabel });
  const SORT = { found: 3, preview: 2, contacted: 1, meeting: 0, won: 5, lost: 6 };
  /* labels you set: priority, and whether we contacted them */
  const PRIO = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' };
  const PRANK = { high: 0, medium: 1, low: 2 };
  const HOW = { email: 'by email', phone: 'by phone', 'in person': 'in person', message: 'by message', other: '' };
  const short = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const prioChip = (l) => (l.priority ? h('span', { class: 'x-chip prio-' + l.priority, text: PRIO[l.priority] }) : null);
  const contactChip = (l) => (l.contactedAt
    ? h('span', { class: 'x-chip contact-yes', text: '✓ Contacted ' + short(l.contactedAt) + (HOW[l.contactedHow] ? ' ' + HOW[l.contactedHow] : '') })
    : ['won', 'lost'].includes(l.stage) ? null : h('span', { class: 'x-chip contact-no', text: 'Not contacted yet' }));
  const urgent = (l) => (l.flags.seenNew ? -3 : l.flags.followUpDue ? -2 : l.flags.meetingSoon ? -1 : 0);

  /* ---------------- routing ---------------- */
  async function open(rest) {
    const parts = (rest || '').split('/').filter(Boolean);
    try { S.data = await api('/leads'); } catch (e) { toast(e.message); return; }
    if (parts[0] === 'l' && parts[1]) return leadPage(parts[1]);
    if (parts[0] === 'find') return findPage();
    if (parts[0] === 'settings') return settingsPage();
    return listPage();
  }
  const go = (hash) => { if (location.hash === '#' + hash) open(hash.replace(/^leads\/?/, '')); else location.hash = hash; };
  const reload = () => open(location.hash.replace(/^#leads\/?/, ''));

  function page(active, ...content) {
    const t = (key, label, hash) => h('a', { href: '#' + hash, class: active === key ? 'is-on' : '' }, label);
    const m = S.data.month;
    root().replaceChildren(...[
      h('header', { class: 'x-head' },
        h('div', null, h('h2', { text: 'Leads' }), h('p', { class: 'muted', text: 'Businesses we could build a better website for: find them, show them a concept, follow up.' })),
        h('div', { class: 'x-actions' }, h('span', { class: 'x-chip' + (m.contacted >= m.limit ? ' st-overdue' : ''), title: 'New businesses contacted this month', text: m.contacted + ' of ' + m.limit + ' contacted this month' }))),
      h('nav', { class: 'x-tabs' }, t('list', 'Leads', 'leads'), t('find', 'Find businesses', 'leads/find'), t('settings', 'Settings', 'leads/settings')),
      ...content].filter(Boolean));
  }

  /* ---------------- all leads ---------------- */
  function listPage() {
    const d = S.data;
    const grid = h('section', { class: 'x-grid' });
    const none = h('p', { class: 'muted', hidden: true, text: 'No lead matches.' });
    const stageItems = ['found', 'preview', 'contacted', 'meeting', 'won', 'lost'].map((k) => ({ value: k, label: { found: 'Found', preview: 'Preview ready', contacted: 'Contacted', meeting: 'Meeting', won: 'Won', lost: 'Closed' }[k] }));
    const stagePick = C.multiSelect({ items: stageItems, selected: S.stages, allLabel: 'Open leads', noun: 'stages', label: 'Stage', onChange: (v) => { S.stages = v; draw(); } });
    const sectorPick = C.multiSelect({ items: Object.entries(d.sectors).map(([k, v]) => ({ value: k, label: v })), selected: S.sectors, allLabel: 'All sectors', noun: 'sectors', label: 'Sector', onChange: (v) => { S.sectors = v; draw(); } });
    const prioPick = C.multiSelect({ items: [{ value: 'high', label: 'High priority' }, { value: 'medium', label: 'Medium priority' }, { value: 'low', label: 'Low priority' }, { value: 'none', label: 'No priority set' }], selected: S.prios, allLabel: 'Any priority', noun: 'priorities', label: 'Priority', onChange: (v) => { S.prios = v; draw(); } });
    const contactPick = C.multiSelect({ items: [{ value: 'no', label: 'Not contacted yet' }, { value: 'yes', label: 'Contacted' }], selected: S.contact, allLabel: 'Contacted or not', noun: 'choices', label: 'Contacted', onChange: (v) => { S.contact = v; draw(); } });
    const search = h('input', { type: 'search', class: 'x-search', placeholder: 'Search by name, website, area, note…', 'aria-label': 'Search leads', value: S.search });
    function draw() {
      const q = S.search.trim().toLowerCase();
      const list = d.leads
        .filter((l) => (S.stages.length ? S.stages.includes(l.stage) : !['won', 'lost'].includes(l.stage)))
        .filter((l) => !S.sectors.length || S.sectors.includes(l.sector))
        .filter((l) => !S.prios.length || S.prios.includes(l.priority || 'none'))
        .filter((l) => !S.contact.length || S.contact.includes(l.contactedAt ? 'yes' : 'no'))
        .filter((l) => !q || [l.name, l.website, l.area, l.contact, l.email, l.notes].some((v) => String(v || '').toLowerCase().includes(q)))
        .sort((a, b) => urgent(a) - urgent(b) || (PRANK[a.priority] ?? 3) - (PRANK[b.priority] ?? 3) || SORT[a.stage] - SORT[b.stage] || (b.audit && b.audit.score !== null ? b.audit.score : 4.5) - (a.audit && a.audit.score !== null ? a.audit.score : 4.5));
      grid.replaceChildren(...list.map((l) => h('a', { class: 'x-client x-lead', href: '#leads/l/' + l.id },
        h('div', { class: 'x-lead-top' }, h('b', { text: l.name }), scoreChip(l.audit)),
        h('small', { class: 'muted', text: [l.sectorLabel, l.area].filter(Boolean).join(' · ') }),
        l.notes ? h('p', { class: 'x-lead-note', title: l.notes }, h('span', { text: l.notes })) : null,
        h('div', { class: 'x-client-row' }, contactChip(l), prioChip(l), ['preview', 'meeting', 'won', 'lost'].includes(l.stage) ? stageChip(l) : null,
          l.flags.seenNew ? h('span', { class: 'x-chip st-paid', text: 'Seen ' + ago(l.preview.lastSeenAt) + ': call' }) : null,
          l.flags.followUpDue ? h('span', { class: 'x-chip st-pending', text: 'Follow up' }) : null,
          l.flags.noReplyDue ? h('span', { class: 'x-chip', text: 'No reply yet' }) : null,
          l.flags.meetingSoon ? h('span', { class: 'x-chip st-pending', text: 'Meeting ' + day(l.meetingAt) }) : null,
          l.preview && !l.preview.removed && !l.flags.seenNew && l.preview.views ? h('span', { class: 'x-chip', text: 'Seen ' + l.preview.views + '×' }) : null))));
      none.hidden = list.length > 0 || !d.leads.length;
    }
    search.addEventListener('input', () => { S.search = search.value; draw(); });
    draw();
    page('list',
      h('div', { class: 'x-toolbar' }, search, h('div', { class: 'x-filter-pick' }, contactPick), h('div', { class: 'x-filter-pick' }, prioPick), h('div', { class: 'x-filter-pick' }, stagePick), h('div', { class: 'x-filter-pick' }, sectorPick),
        h('a', { class: 'btn btn-dark', href: '#leads/find', text: 'Find businesses' }),
        h('button', { type: 'button', class: 'btn btn-light', text: '+ By hand', onclick: () => leadDialog() })),
      grid, none,
      d.leads.length ? null : h('section', { class: 'card x-card' },
        h('h3', { text: 'How it works' }),
        h('ol', { class: 'x-steps' },
          h('li', { text: 'Find businesses: pick a sector and an area. Each website gets a score out of 10; the higher, the more they need us.' }),
          h('li', { text: 'Add the good ones. If you like, we make a homepage concept for one together and upload it here: it gets a private link for 30 days. You can also just send a plain email.' }),
          h('li', { text: 'Write email opens your mail program with a personal message: plain, or with the preview link. Send it, then press Mark as sent.' }),
          h('li', { text: 'When they open the link, the dashboard says "Seen": that is the moment to call. One follow-up after 6 days, no more.' }),
          h('li', { text: 'Meeting, Won (becomes a client), Not interested or Do not contact. Personal details are deleted when a lead closes.' }))));
    if (S.search) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  }

  /* ---------------- find businesses ---------------- */
  function findPage() {
    const d = S.data, F = S.find;
    const sector = h('select', { 'aria-label': 'Sector' }, Object.entries(d.sectors).map(([k, v]) => h('option', { value: k, selected: k === F.sector ? true : null, text: v })));
    const query = h('input', { maxlength: '80', value: F.query, placeholder: 'Optional, e.g. "lawyers" or "kitchen showroom"' });
    const area = h('input', { maxlength: '60', value: F.area, list: 'leadAreas' });
    const results = h('div');
    const btn = h('button', { type: 'submit', class: 'btn btn-dark', text: 'Search' });
    const usageLine = h('p', { class: 'muted x-note' });
    const showUsage = (u) => { usageLine.textContent = 'Google lists up to 20 businesses per search; "More results" is another search. Searches used: ' + u.day + ' of ' + u.dayLimit + ' today, ' + u.month + ' of ' + u.monthLimit + ' this month (Google gives 1,000 a month free, so this never costs anything).'; };
    if (d.usage) showUsage(d.usage);
    async function run(pageToken) {
      F.sector = sector.value; F.query = query.value.trim(); F.area = area.value.trim() || 'Larnaca';
      if (F.sector === 'other' && !F.query) { toast('Type what kind of business to look for'); query.focus(); return; }
      btn.disabled = true; btn.textContent = 'Searching and checking websites…';
      if (!pageToken) results.replaceChildren(h('p', { class: 'muted', text: 'Looking on Google and checking each website. This takes about half a minute.' }));
      try {
        const r = await api('/leads/search', { method: 'POST', body: { sector: F.sector, query: F.query, area: F.area, pageToken } });
        if (pageToken && F.result) { r.results = F.result.results.concat(r.results); }
        F.result = r;
        if (r.usage) { d.usage = r.usage; showUsage(r.usage); }
        drawResults();
      } catch (e) { results.replaceChildren(h('p', { class: 'x-warn', text: e.message })); }
      btn.disabled = false; btn.textContent = 'Search';
    }
    function drawResults() {
      const r = F.result;
      if (!r) return results.replaceChildren();
      const rows = r.results.map((x) => {
        const add = h('button', { type: 'button', class: 'btn btn-light x-mini', text: '+ Add', onclick: async () => {
          add.disabled = true;
          try {
            const res = await api('/leads', { method: 'POST', body: { name: x.name, website: x.website, address: x.address, phone: x.phone, mapsUrl: x.mapsUrl, placeId: x.placeId, sector: r.sector, area: r.area, audit: x.audit } });
            x.known = { kind: 'lead', id: res.lead.id, stage: 'found' };
            toast('Added ' + x.name); drawResults();
          } catch (e) { add.disabled = false; toast(e.message); }
        } });
        const knownTxt = x.known ? (x.known.kind === 'client' ? 'Client' : x.known.kind === 'blocked' ? 'Do not contact' : 'In leads') : '';
        return h('tr', { class: x.known ? 'is-off' : (x.audit && x.audit.score !== null && x.audit.score <= 2 ? 'is-low' : '') },
          h('td', null, h('b', { text: x.name }), h('div', { class: 'muted', text: [x.type, x.address].filter(Boolean).join(' · ') })),
          h('td', null, x.website ? h('a', { href: link(x.website), target: '_blank', rel: 'noopener noreferrer', text: x.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') }) : h('span', { class: 'muted', text: 'no website' })),
          h('td', null, x.audit ? scoreChip(x.audit) : null),
          h('td', { class: 'x-problems' }, !x.audit ? '' : x.audit.items && x.audit.items.length
            ? h('ul', { class: 'x-found-mini' }, x.audit.items.map((i) => h('li', { title: i.why }, h('b', { text: i.label }), i.detail ? h('span', { text: ' ' + i.detail }) : null)))
            : (x.audit.labels.length ? x.audit.labels.join(', ') : 'Looks fine')),
          h('td', { class: 'num' }, x.known ? (x.known.kind === 'lead' ? h('a', { class: 'link', href: '#leads/l/' + x.known.id, text: knownTxt }) : h('span', { class: 'muted', text: knownTxt })) : add));
      });
      results.replaceChildren(h('section', { class: 'card x-card' },
        h('div', { class: 'x-card-head' }, h('h3', { text: r.results.length + ' results for ' + r.query }), h('small', { class: 'muted', text: 'Results from Google Maps' })),
        rows.length ? h('div', { class: 'x-table-wrap' }, h('table', { class: 'x-table x-find' },
          h('thead', null, h('tr', null, h('th', { text: 'Business' }), h('th', { text: 'Website' }), h('th', { text: 'Score' }), h('th', { text: 'What the check found' }), h('th'))),
          h('tbody', null, rows))) : h('p', { class: 'muted', text: 'Nothing found. Try other words or a nearby area.' }),
        r.nextPageToken ? h('div', null, h('button', { type: 'button', class: 'btn btn-light', text: 'More results', onclick: () => run(r.nextPageToken) })) : null,
        h('p', { class: 'muted x-note', text: 'Score out of 10: the higher, the more the business needs a new website. Businesses already in Leads or Clients, and those who asked not to be contacted, are greyed out. Low scores are fine websites: better to skip them.' })));
    }
    page('find',
      d.searchReady ? null : h('p', { class: 'x-banner', text: 'GOOGLE_PLACES_KEY is not set on Render yet, so searching Google does not work. You can still add businesses by hand on the Leads tab; their website is checked the same way.' }),
      h('form', { class: 'card x-card x-find-form', onsubmit: (e) => { e.preventDefault(); run(); } },
        h('div', { class: 'x-inline' }, h('label', null, 'Sector', sector), h('label', null, 'Search words', query), h('label', null, 'Area', area), btn),
        h('datalist', { id: 'leadAreas' }, d.areas.map((a) => h('option', { value: a }))),
        usageLine),
      results);
    drawResults();
  }

  /* ---------------- one lead ---------------- */
  async function leadPage(lid) {
    let d;
    try { d = await api('/leads/l/' + lid); } catch (e) { toast(e.message); return go('leads'); }
    const l = d.lead;
    S.data.month = d.month;
    const closed = ['won', 'lost'].includes(l.stage);
    const blocked = l.lostReason === 'do not contact';

    const facts = h('dl', { class: 'facts' },
      h('dt', { text: 'Sector' }), h('dd', { text: l.sectorLabel + (l.area ? ', ' + l.area : '') }),
      l.website ? [h('dt', { text: 'Website' }), h('dd', null, h('a', { href: link(l.website), target: '_blank', rel: 'noopener noreferrer', text: l.website }))] : null,
      l.phone ? [h('dt', { text: 'Phone' }), h('dd', null, h('a', { href: 'tel:' + l.phone.replace(/[^0-9+]/g, ''), text: l.phone }))] : null,
      l.address ? [h('dt', { text: 'Address' }), h('dd', null, l.mapsUrl ? h('a', { href: l.mapsUrl, target: '_blank', rel: 'noopener noreferrer', text: l.address }) : l.address)] : null,
      blocked ? null : [h('dt', { text: 'Contact' }), h('dd', { text: l.contact || '—' })],
      blocked ? null : [h('dt', { text: 'Email' }), h('dd', null, l.email ? h('a', { href: 'mailto:' + l.email, text: l.email }) : h('span', { class: 'x-warn', text: 'add it to write to them' }))],
      h('dt', { text: 'Added' }), h('dd', { text: day(l.createdAt) + (l.by ? ' by ' + l.by : '') }));

    /* the website check */
    const a = l.audit;
    const auditCard = h('section', { class: 'card x-card' },
      h('div', { class: 'x-card-head' }, h('h3', { text: 'Website check' }),
        closed ? null : h('button', { type: 'button', class: 'btn btn-light', text: 'Check again', onclick: async (e) => {
          e.currentTarget.disabled = true;
          try { await api('/leads/l/' + l.id + '/recheck', { method: 'POST' }); toast('Checked'); reload(); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
        } })),
      a ? h('div', { class: 'x-audit' }, h('div', { class: 'x-audit-score' }, scoreChip(a), h('small', { class: 'muted', text: 'checked ' + day(a.checkedAt) + (a.ms ? ', loaded in ' + (a.ms / 1000).toFixed(1) + ' s' : '') })),
        a.sectorWhy && a.items && a.items.some((i) => i.key !== 'unchecked') ? h('div', { class: 'x-why' }, h('h4', { text: 'Why ' + l.name + ' might want a new website' }),
          h('ul', null, [
            (a.items || []).some((i) => i.points > 0 && i.points < 9)
              ? h('li', { text: 'What a visitor notices first: ' + a.items.filter((i) => i.points > 0 && i.points < 9).slice(0, 3).map((i) => i.label.toLowerCase().replace(/ \(https\), or a certificate warning/, '')).join(', ') + '.' })
              : (a.items || []).some((i) => i.points >= 9) ? h('li', { text: a.items.find((i) => i.points >= 9).why }) : null,
            ...a.sectorWhy.map((t) => h('li', { text: t }))].filter(Boolean))) : null,
        (a.items && a.items.length) ? h('ol', { class: 'x-found' }, a.items.map((i) => h('li', null,
          h('div', { class: 'x-found-head' }, h('b', { text: i.label }), i.points > 0 && i.points < 9 ? h('span', { class: 'x-chip', title: 'Points added to the score', text: '+' + i.points }) : null),
          i.detail ? h('p', { class: 'x-found-seen', text: i.detail }) : null,
          h('p', { class: 'x-found-why' }, h('span', { text: 'Why it matters: ' }), i.why))))
          : h('p', { class: 'muted', text: 'No obvious problems: the website looks fine. Probably not a good lead, unless you see something yourself.' }),

        a.note ? h('p', { class: 'muted x-note', text: a.note }) : null) : h('p', { class: 'muted', text: 'Not checked yet.' }));

    /* the preview */
    const pv = l.preview && !l.preview.removed ? l.preview : null;
    const fileIn = h('input', { type: 'file', accept: '.html,text/html', hidden: true });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      if (f.size > 6 * 1024 * 1024) return toast('That file is over 6 MB');
      try { await api('/leads/l/' + l.id + '/preview', { method: 'POST', body: { html: await f.text() } }); toast(pv ? 'Preview replaced' : 'Preview online'); reload(); } catch (e) { toast(e.message); }
    });
    const previewCard = h('section', { class: 'card x-card' },
      h('div', { class: 'x-card-head' }, h('h3', { text: 'Preview' }),
        closed ? null : h('div', { class: 'x-actions' }, h('button', { type: 'button', class: 'btn ' + (pv ? 'btn-light' : 'btn-dark'), text: pv ? 'Replace' : 'Upload preview (.html)', onclick: () => fileIn.click() }), fileIn)),
      pv ? h('div', { class: 'x-preview' },
        h('div', { class: 'x-preview-link' },
          h('code', { text: pv.url }),
          h('button', { type: 'button', class: 'link', text: 'Copy link', onclick: () => navigator.clipboard.writeText(pv.url).then(() => toast('Link copied'), () => toast('Could not copy')) }),
          h('a', { class: 'link', href: pv.url + '#team', target: '_blank', rel: 'noopener', text: 'Open' })),
        h('div', { class: 'x-client-row' },
          pv.lastSeenAt ? h('span', { class: 'x-chip st-paid', text: 'Seen ' + ago(pv.lastSeenAt) + (pv.views > 1 ? ', ' + pv.views + ' times' : '') }) : h('span', { class: 'x-chip', text: 'Not opened yet' }),
          h('span', { class: 'x-chip' + (inDays(pv.expiresAt) <= 5 ? ' st-pending' : ''), text: 'Online until ' + day(pv.expiresAt) }),
          l.flags.seenNew ? h('button', { type: 'button', class: 'btn btn-light x-mini', text: 'I called them', onclick: async () => { try { await api('/leads/l/' + l.id + '/seen-ok', { method: 'POST' }); reload(); } catch (e) { toast(e.message); } } }) : null),
        h('div', { class: 'x-row-actions' },
          closed ? null : h('button', { type: 'button', class: 'link', text: 'Keep 30 more days', onclick: async () => { try { await api('/leads/l/' + l.id + '/extend', { method: 'POST' }); toast('Kept 30 more days'); reload(); } catch (e) { toast(e.message); } } }),
          h('button', { type: 'button', class: 'link x-danger', text: 'Take it down', onclick: async () => { if (!confirm('Take the preview offline now? The link stops working.')) return; try { await api('/leads/l/' + l.id + '/preview', { method: 'DELETE' }); toast('Preview removed'); reload(); } catch (e) { toast(e.message); } } })),
        h('p', { class: 'muted x-note', text: 'Hidden from Google, with a small "Design concept by ErgonSite" label. It goes offline by itself after 30 days. Your own visits from "Open" are not counted.' }))
        : h('p', { class: 'muted', text: l.preview && l.preview.removed ? 'The preview was taken down.' : closed ? 'No preview.' : 'Make the homepage concept together with Claude, then upload the .html file here. It gets a private link for 30 days.' }));

    /* the emails */
    const mail = l.mail;
    const langSel = h('div', { class: 'seg' }, ['en', 'el'].map((k) => h('button', { type: 'button', class: (l.lang === k ? 'is-on' : null), text: k === 'en' ? 'English' : 'Ελληνικά', onclick: async () => {
      if (l.lang === k) return;
      try { await api('/leads/l/' + l.id, { method: 'PUT', body: { lang: k } }); reload(); } catch (e) { toast(e.message); }
    } })));
    const sent = async (kind, withWhat) => {
      try {
        const r = await api('/leads/l/' + l.id + '/sent', { method: 'POST', body: { kind, with: withWhat } });
        toast(kind === 'followup' ? 'Follow-up marked as sent' : 'Marked as sent. Follow-up on ' + day(r.lead.followupDue));
        if (r.warning) setTimeout(() => toast(r.warning), 2500);
        reload();
      } catch (e) { toast(e.message); }
    };
    let emailCard = null;
    if (!closed && !blocked) {
      const kind = !l.contactedAt ? 'first' : !l.followupSentAt ? 'followup' : null;
      // two kinds: a plain introduction, or with the preview link; the follow-up starts like the first email went
      let pick = kind === 'followup' ? (l.firstKind === 'preview' && pv ? 'preview' : 'plain') : (pv ? 'preview' : 'plain');
      const box = h('div');
      const kindSel = h('div', { class: 'seg', role: 'group', 'aria-label': 'Kind of email' });
      const drawKinds = () => kindSel.replaceChildren(...[['plain', 'Plain email'], ['preview', 'With preview']].map(([k, label]) => h('button', {
        type: 'button', class: pick === k ? 'is-on' : null, text: label, onclick: () => { pick = k; drawKinds(); drawBox(); } })));
      const drawBox = () => {
        const m = mail[kind === 'first' ? 'first' : 'followup'][pick];
        if (!m) {
          box.replaceChildren(h('div', { class: 'x-mail x-mail-empty' },
            h('p', { class: 'muted', text: 'This email needs the preview: upload the homepage concept above (Upload preview), and its private link goes in here. Or send the plain email.' })));
          return;
        }
        box.replaceChildren(h('div', { class: 'x-mail' },
          h('div', { class: 'x-mail-subject' }, h('small', { class: 'muted', text: 'Subject' }), h('b', { text: m.subject })),
          h('pre', { class: 'x-mail-body', text: m.body }),
          h('div', { class: 'x-row-actions' },
            l.email ? h('a', { class: 'btn btn-dark', href: C.mailto(m), text: kind === 'followup' ? 'Write follow-up' : 'Write email' }) : h('span', { class: 'x-warn', text: 'Add their email address first (Edit)' }),
            h('button', { type: 'button', class: 'btn btn-light', text: 'Copy text', onclick: () => navigator.clipboard.writeText(m.subject + '\n\n' + m.body).then(() => toast('Copied'), () => toast('Could not copy')) }),
            h('button', { type: 'button', class: 'btn btn-light', text: 'Mark as sent', onclick: () => sent(kind, pick) }))));
      };
      const sentHow = (k) => (k === 'preview' ? ' (with preview)' : k === 'plain' ? ' (plain)' : '');
      const status = l.followupSentAt ? 'First email ' + day(l.contactedAt) + sentHow(l.firstKind) + ', follow-up ' + day(l.followupSentAt) + '. No more emails: wait for their answer, or close the lead.'
        : l.contactedAt ? 'First email sent ' + day(l.contactedAt) + sentHow(l.firstKind) + '. Follow-up ' + (l.flags.followUpDue ? 'due now' : 'on ' + day(l.followupDue)) + ', only if they have not answered.'
          : 'Plain email: a short introduction and an offer to meet. With preview: the same, plus the private link to the concept we made for them.';
      if (kind) { drawKinds(); drawBox(); }
      emailCard = h('section', { class: 'card x-card' },
        h('div', { class: 'x-card-head' }, h('h3', { text: kind === 'followup' ? 'Follow-up email' : 'Email' }), h('div', { class: 'x-actions x-mail-opts' }, kind ? kindSel : null, langSel)),
        h('p', { class: 'muted x-note', text: status }),
        kind ? box : null,
        h('p', { class: 'muted x-note', text: 'Write email opens your own mail program with this text; change it as you like before sending. Nothing is sent from here.' }));
    }

    /* the result */
    const stage = async (body, done) => {
      try { await api('/leads/l/' + l.id + '/stage', { method: 'POST', body }); toast(done); reload(); } catch (e) { toast(e.message); }
    };
    const meetingIn = h('input', { type: 'date', value: l.meetingAt ? l.meetingAt.slice(0, 10) : today(), 'aria-label': 'Meeting day' });
    const resultCard = h('section', { class: 'card x-card' },
      h('div', { class: 'x-card-head' }, h('h3', { text: 'Result' }), stageChip(l)),
      l.stage === 'won' ? h('p', null, 'Won ' + day(l.wonAt) + '. ', l.clientId ? h('a', { href: '#clients/c/' + l.clientId, text: 'Open the client' }) : null)
        : l.stage === 'lost' ? h('p', { class: 'muted', text: (blocked ? 'They asked not to be contacted: their details are deleted and they will not come up in searches again.' : 'Closed ' + day(l.closedAt) + '. Contact details and the preview were deleted.') })
          : h('div', { class: 'x-result' },
            h('div', { class: 'x-inline' }, h('label', null, l.stage === 'meeting' ? 'Meeting on' : 'Meeting booked for', meetingIn),
              h('button', { type: 'button', class: 'btn btn-light', text: l.stage === 'meeting' ? 'Change day' : 'Meeting booked', onclick: () => stage({ stage: 'meeting', meetingAt: meetingIn.value }, 'Meeting saved') })),
            h('div', { class: 'x-row-actions' },
              h('button', { type: 'button', class: 'btn btn-dark', text: 'Won: make it a client', onclick: () => { if (confirm('Mark ' + l.name + ' as won? It becomes a client (or joins the client with the same name).')) stage({ stage: 'won' }, 'Won! Added to Clients'); } }),
              h('button', { type: 'button', class: 'btn btn-light', text: 'Not interested', onclick: () => { if (confirm('Close this lead as not interested? Contact details and the preview are deleted.')) stage({ stage: 'lost', reason: 'not interested' }, 'Closed'); } }),
              h('button', { type: 'button', class: 'btn btn-light', text: 'No reply', onclick: () => { if (confirm('Close this lead as no reply? Contact details and the preview are deleted.')) stage({ stage: 'lost', reason: 'no reply' }, 'Closed'); } }),
              h('button', { type: 'button', class: 'btn btn-light x-danger', text: 'Do not contact', onclick: () => { if (confirm(l.name + ' asked not to be contacted? Their details are deleted, and the business never comes up again.')) stage({ stage: 'lost', reason: 'do not contact' }, 'Done. They will not come up again'); } }))),
      l.stage === 'lost' && !blocked ? h('div', null, h('button', { type: 'button', class: 'link', text: 'Reopen', onclick: () => stage({ stage: 'found' }, 'Reopened') })) : null);

    page('list',
      h('div', { class: 'x-crumbs' }, h('a', { href: '#leads', text: '‹ All leads' })),
      h('section', { class: 'card x-card' },
        h('div', { class: 'x-card-head' }, h('div', { class: 'x-lead-title' }, h('h3', { class: 'x-big', text: l.name }), scoreChip(l.audit)),
          blocked ? null : h('div', { class: 'x-actions' }, h('button', { type: 'button', class: 'btn btn-light', text: 'Edit', onclick: () => leadDialog(l) }))),
        facts,
        closed || blocked ? null : labelsBox(l),
        l.flags.seenNew ? h('p', { class: 'x-banner x-banner-good', text: 'They opened the preview ' + ago(l.preview.lastSeenAt) + '. Good moment to call' + (l.phone ? ': ' + l.phone : '') + '.' }) : null),
      auditCard, previewCard,
      emailCard,
      resultCard);
  }

  /* the two labels you set on a lead: priority, and contacted or not */
  function labelsBox(l) {
    const put = async (body, done) => { try { const r = await api('/leads/l/' + l.id, { method: 'PUT', body }); toast(done); reload(); return r; } catch (e) { toast(e.message); } };
    const prio = h('div', { class: 'seg', role: 'group', 'aria-label': 'Priority' }, [['high', 'High'], ['medium', 'Medium'], ['low', 'Low'], ['', 'None']].map(([k, t]) =>
      h('button', { type: 'button', class: (l.priority || '') === k ? 'is-on prio-on-' + (k || 'none') : null, text: t, onclick: () => { if ((l.priority || '') !== k) put({ priority: k }, k ? PRIO[k] : 'Priority removed'); } })));
    let contact;
    if (l.contactedAt) {
      contact = h('div', { class: 'x-label-row' }, contactChip(l),
        h('button', { type: 'button', class: 'link', text: 'Undo', onclick: async () => {
          if (!confirm('Mark ' + l.name + ' as not contacted yet? The follow-up date is cleared too.')) return;
          try { await api('/leads/l/' + l.id + '/contacted', { method: 'POST', body: { undo: true } }); toast('Marked as not contacted'); reload(); } catch (e) { toast(e.message); }
        } }));
    } else {
      const how = h('select', { 'aria-label': 'How' }, [['phone', 'By phone'], ['in person', 'In person'], ['email', 'By email'], ['message', 'By message (Viber, WhatsApp…)'], ['other', 'Other']].map(([v, t]) => h('option', { value: v, text: t })));
      const date = h('input', { type: 'date', value: today(), max: today(), 'aria-label': 'When' });
      contact = h('div', { class: 'x-label-row' }, contactChip(l), how, date,
        h('button', { type: 'button', class: 'btn btn-light x-mini', text: 'Mark as contacted', onclick: async () => {
          try {
            const r = await api('/leads/l/' + l.id + '/contacted', { method: 'POST', body: { how: how.value, date: date.value } });
            toast('Marked as contacted. Follow-up on ' + day(r.lead.followupDue));
            if (r.warning) setTimeout(() => toast(r.warning), 2500);
            reload();
          } catch (e) { toast(e.message); }
        } }));
    }
    // the note: shown on the lead's tile in the list
    const note = h('textarea', { maxlength: '3000', rows: '3', placeholder: 'e.g. Spoke to the secretary, call back Tuesday after 4. Owner prefers Greek.', 'aria-label': 'Note' });
    note.value = l.notes || '';
    const saved = h('small', { class: 'muted' });
    const saveNote = async () => {
      if (note.value === (l.notes || '')) return;
      try { await api('/leads/l/' + l.id, { method: 'PUT', body: { notes: note.value } }); l.notes = note.value; saved.textContent = 'Saved'; setTimeout(() => { saved.textContent = ''; }, 2500); } catch (e) { toast(e.message); }
    };
    note.addEventListener('blur', saveNote);
    const noteBox = h('div', { class: 'x-note-edit' }, note, h('div', { class: 'x-row-actions' }, h('button', { type: 'button', class: 'btn btn-light x-mini', text: 'Save note', onclick: saveNote }), saved));
    return h('div', { class: 'x-labels' },
      h('div', { class: 'x-label-line' }, h('span', { class: 'muted', text: 'Note' }), noteBox),
      h('div', { class: 'x-label-line' }, h('span', { class: 'muted', text: 'Priority' }), prio),
      h('div', { class: 'x-label-line' }, h('span', { class: 'muted', text: 'Contacted' }), contact),
      l.contactedAt ? null : h('p', { class: 'muted x-note', text: 'Sending the email below and pressing Mark as sent marks it too.' }));
  }

  /* ---------------- settings ---------------- */
  function settingsPage() {
    const s = S.data.settings;
    const limit = h('input', { type: 'number', min: '1', max: '200', value: s.monthlyLimit });
    const lang = h('select', null, h('option', { value: 'en', selected: s.lang === 'en' ? true : null, text: 'English' }), h('option', { value: 'el', selected: s.lang === 'el' ? true : null, text: 'Ελληνικά' }));
    page('settings',
      h('section', { class: 'card x-card' }, h('h3', { text: 'Leads' }),
        h('div', { class: 'x-inline' }, h('label', null, 'New businesses to contact per month', limit), h('label', null, 'Email language for new leads', lang),
          h('button', { type: 'button', class: 'btn btn-dark', text: 'Save', onclick: async () => {
            try { await api('/leads/settings', { method: 'PUT', body: { monthlyLimit: limit.value, lang: lang.value } }); toast('Saved'); reload(); } catch (e) { toast(e.message); }
          } })),
        h('p', { class: 'muted x-note', text: 'Over the limit you can still send, with a warning: a few personal emails work better than many.' })),
      h('section', { class: 'card x-card' }, h('h3', { text: 'Google search' }),
        h('p', { class: 'muted x-note', text: S.data.searchReady
          ? 'Searching Google is on (GOOGLE_PLACES_KEY is set on Render).'
          : 'To search Google: in Google Cloud, enable "Places API (New)", create an API key restricted to that API, and add it on Render as GOOGLE_PLACES_KEY. Without it, add businesses by hand.' })),
      h('section', { class: 'card x-card' }, h('h3', { text: 'Privacy' }),
        h('p', { class: 'muted x-note', text: 'We keep only business details and the email address you add. A preview link records only when it is opened. When a lead closes, contact details and the preview are deleted; leads with no reply close by themselves 30 days after the follow-up. "Do not contact" keeps only the business name, so it never comes up again.' })));
  }

  /* ---------------- dialogs ---------------- */
  function dialog(title, content, buttons) {
    const err = h('p', { class: 'form-error', role: 'alert' });
    const dlg = h('dialog', { class: 'x-dialog' });
    const form = h('form', { class: 'x-dialog-body', method: 'dialog' }, h('h3', { text: title }), content, err,
      h('div', { class: 'x-dialog-actions' }, buttons(err, dlg), h('button', { type: 'button', class: 'btn btn-light', text: 'Cancel', onclick: () => dlg.close() })));
    dlg.append(form);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    const first = dlg.querySelector('input:not([type=checkbox]), select, textarea');
    if (first) first.focus();
    return dlg;
  }
  const field = (label, el) => h('label', null, label, el);

  function leadDialog(l) {
    const f = {
      name: h('input', { required: true, maxlength: '120', value: l ? l.name : '' }),
      website: h('input', { maxlength: '200', value: l ? l.website : '', placeholder: 'Empty if they have none' }),
      sector: h('select', null, Object.entries(S.data.sectors).map(([k, v]) => h('option', { value: k, selected: (l ? l.sector : 'legal') === k ? true : null, text: v }))),
      area: h('input', { maxlength: '60', value: l ? l.area || '' : 'Larnaca', list: 'leadAreasD' }),
      contact: h('input', { maxlength: '80', value: l ? l.contact : '', placeholder: 'e.g. Mr. Georgiou' }),
      email: h('input', { maxlength: '160', value: l ? l.email : '', placeholder: 'A business address, e.g. info@…' }),
      phone: h('input', { maxlength: '40', value: l ? l.phone : '' }),
      address: h('input', { maxlength: '200', value: l ? l.address : '' }),
      priority: h('select', null, [['', 'No priority'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']].map(([v, t]) => h('option', { value: v, selected: (l ? l.priority || '' : '') === v ? true : null, text: t }))),
      notes: h('textarea', { rows: '3', maxlength: '3000' })
    };
    if (l && l.notes) f.notes.value = l.notes;
    const val = () => Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
    dialog(l ? 'Edit ' + l.name : 'New lead', [h('div', { class: 'grid2' },
      field('Business', f.name), field('Website', f.website), field('Sector', f.sector), field('Area', f.area),
      field('Contact person', f.contact), field('Email', f.email), field('Phone', f.phone), field('Address', f.address), field('Priority', f.priority)),
      field('Notes', f.notes),
      h('datalist', { id: 'leadAreasD' }, S.data.areas.map((x) => h('option', { value: x }))),
      l ? null : h('p', { class: 'muted x-note', text: 'The website is checked when you save.' })],
    (err, dlg) => [
      h('button', { type: 'submit', class: 'btn btn-dark', text: 'Save', onclick: async (e) => {
        e.preventDefault(); err.textContent = '';
        e.currentTarget.disabled = true;
        try {
          const r = await api(l ? '/leads/l/' + l.id : '/leads', { method: l ? 'PUT' : 'POST', body: val() });
          dlg.close(); toast('Saved'); go('leads/l/' + r.lead.id);
        } catch (x) { err.textContent = x.message; e.currentTarget.disabled = false; }
      } }),
      l ? h('button', { type: 'button', class: 'btn btn-light x-danger', text: 'Delete', onclick: async () => {
        if (!confirm('Delete ' + l.name + ' and its preview? If they asked not to be contacted, use "Do not contact" instead.')) return;
        try { await api('/leads/l/' + l.id, { method: 'DELETE' }); dlg.close(); toast('Deleted'); go('leads'); } catch (x) { err.textContent = x.message; }
      } }) : null]);
  }

  window.LeadsView = { open };
})();
