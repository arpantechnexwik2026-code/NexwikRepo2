// Nexwik merchant onboarding — merchant front end (no build step).
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Forms in the steps are saved by their buttons, never submitted by the browser (e.g. on Enter).
document.addEventListener('submit', (ev) => { if (ev.target.matches && ev.target.matches('form[data-nosubmit]')) ev.preventDefault(); }, true);

const S = { config: null, me: null, step: null, auth: { mode: 'signup', otpFor: null, entity: 'pvt_ltd' } };
const STATUS = {
  draft: ['In progress', 'info'], submitted: ['Under review', 'warn'], changes_requested: ['Changes requested', 'err'],
  approved: ['Approved', 'ok'], esign_sent: ['Sent for Aadhaar eSign', 'info'], signed: ['Agreement signed', 'ok'],
};

async function api(method, url, body, form) {
  const opt = { method, headers: {} };
  if (form) opt.body = form;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(url, opt); } catch { throw new Error('Could not reach the server. Check your internet connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || httpMessage(res.status)); e.data = data; e.status = res.status; throw e; }
  if (data?.success === false) throw new Error(data.error || data.message || 'The server rejected the request.');
  if (url === '/api/me' && (
    !data ||
    !Array.isArray(data.steps) ||
    !Array.isArray(data.slots) ||
    !Array.isArray(data.docs) ||
    !Array.isArray(data.checks) ||
    !data.missing ||
    !data.data ||
    !data.entity
  )) {
    throw new Error('The onboarding API returned incomplete account data. Deploy the full onboarding backend; the current Apps Script mailer only handles email.');
  }
  return data;
}

// Message for an error response that carries no explanation (e.g. from the proxy in front of the portal).
function httpMessage(status) {
  if (status === 404 || status === 405) return 'This form is not connected to a server yet. Please contact us directly.';
  if (status === 413) return 'The file is too large to upload. Reduce its size and try again.';
  if (status === 502 || status === 503 || status === 504) return 'The server is not responding right now. Please try again in a minute.';
  return `Something went wrong (error ${status}). Please try again.`;
}

function toast(msg, err) {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '') + (document.body.classList.contains('app') ? ' nx-toast' : '');
  t.setAttribute('role', err ? 'alert' : 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), err ? Math.max(6000, msg.length * 60) : 2800);
}

// ================================================================== pages
//   /                         home page (always the home page, signed in or not)
//   /onboarding               the merchant's application (needs the email code)
//   /onboarding/completion    after submitting: what happens next, and the application's progress
const PAGE = { home: '/', app: '/onboarding', done: '/onboarding/completion', banks: '/onboarding/bank-accounts' };
const statusPage = () => S.me && ['submitted', 'approved', 'esign_sent', 'signed'].includes(S.me.status);

function navigate(path, { replace = false } = {}) {
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState']({}, '', path);
  return window.lux ? window.lux.transition(route) : route();
}

async function route() {
  // Leaving the home page: stop its scroll and animation handlers.
  if (homeCleanup) { homeCleanup(); homeCleanup = null; }
  document.body.classList.remove('legal-page', 'app');
  S.page = null;
  const p = location.pathname.replace(/\/+$/, '') || '/';
  if (p === PAGE.app || p === PAGE.done || p === PAGE.banks) {
    if (!S.me) {
      try { S.me = await api('GET', '/api/me'); } catch {
        // Not signed in: home page with the sign-in box open; after the code they come back here.
        S.after = p;
        history.replaceState({}, '', PAGE.home);
        renderLanding();
        openAuth('signin');
        return;
      }
    }
    if (p === PAGE.done) {
      if (!statusPage()) return navigate(PAGE.app, { replace: true });
      return renderCompletion();
    }
    if (p === PAGE.banks) {
      if (S.me.status !== 'signed') return navigate(statusPage() ? PAGE.done : PAGE.app, { replace: true });
      return renderBankAccounts();
    }
    S.step = S.step || defaultStep();
    return renderApp();
  }
  const legal = window.NEXWIK_LEGAL?.paths[p];
  if (legal) return renderLegal(legal);
  if (p !== PAGE.home) history.replaceState({}, '', PAGE.home);
  document.title = 'Nexwik Merchant Onboarding';
  renderLanding();
}

// In-page links (<a data-link>) open without reloading the page; "#part" scrolls to that part.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault();
  const u = new URL(a.href, location.href);
  history.pushState({}, '', u.pathname + u.hash);
  closeAuthIfOpen();
  route().then(() => { const t = u.hash && document.getElementById(u.hash.slice(1)); t ? t.scrollIntoView() : window.scrollTo(0, 0); });
});

// /privacy-policy, /terms-and-conditions, /refund-policy, /security (content in legal.js)
function renderLegal(key) {
  const { PAGES, CO } = window.NEXWIK_LEGAL;
  const pg = PAGES[key];
  const site = S.config.site || {};
  document.body.classList.remove('landing', 'modal-open');
  document.onkeydown = null;
  document.title = `${pg.title} — Nexwik`;
  document.body.classList.add('legal-page'); // follows the light / dark choice made on the home page
  $('#logout').classList.add('hidden');
  $('#topmeta').textContent = '';
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const others = Object.entries(window.NEXWIK_LEGAL.paths);
  $('#root').innerHTML = `
  <div class="legal">
    <div class="legal-top"><a href="/" data-link class="legal-back">← Back to home</a></div>
    <h1>${h(pg.title)}</h1>
    <p class="legal-updated">Last updated: ${h(CO.updated)}</p>
    <div class="legal-body">
      ${pg.intro(site)}
      <nav class="legal-toc" aria-label="Contents"><b>Contents</b><ol>${pg.sections.map(([t]) => `<li><a href="#${slug(t)}">${h(t)}</a></li>`).join('')}</ol></nav>
      ${pg.sections.map(([t, body]) => `<section id="${slug(t)}"><h2>${h(t)}</h2>${body(site)}</section>`).join('')}
    </div>
    <footer class="legal-foot">
      <nav>${others.map(([u, k]) => `<a href="${u}" data-link class="${k === key ? 'on' : ''}">${h(PAGES[k].title)}</a>`).join('')}</nav>
      <p>© ${new Date().getFullYear()} ${h(CO.name)} · CIN ${h(CO.cin)} · ${h(CO.address)}</p>
    </footer>
  </div>`;
  $$('.legal-toc a').forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.getElementById(a.getAttribute('href').slice(1))?.scrollIntoView({ behavior: 'smooth' }); }));
}

function createInitialLoader() {
  if (!window.lux || matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  try {
    if (sessionStorage.getItem('nexwik-intro-seen')) return null;
    sessionStorage.setItem('nexwik-intro-seen', '1');
  } catch {
    return null;
  }

  const intro = document.createElement('div');
  intro.className = 'lux-intro';
  intro.setAttribute('role', 'status');
  intro.setAttribute('aria-label', 'Loading Nexwik');
  intro.setAttribute('aria-live', 'polite');
  intro.innerHTML = '<div class="lux-intro-in"><img src="/img/nexwik-mark-clear.png" alt=""><b>NEXWIK</b><i class="lux-intro-ring" aria-hidden="true"></i></div>';
  document.documentElement.setAttribute('aria-busy', 'true');
  document.body.appendChild(intro);
  return intro;
}

async function boot() {
  const intro = createInitialLoader();
  const startedAt = performance.now();
  try {
    S.config = await api('GET', '/mirror/config.json');
    window.onpopstate = () => { closeAuthIfOpen(); route(); };
    const path = location.pathname.replace(/\/+$/, '') || '/';
    if (path === PAGE.home || window.NEXWIK_LEGAL?.paths[path]) {
      await route();
      try { S.me = await api('GET', '/api/me'); S.staff = S.me.staff || null; } catch { S.me = null; }
      if (S.me && (location.pathname.replace(/\/+$/, '') || '/') === PAGE.home) bindLandingAuth();
      return;
    }
    try { S.me = await api('GET', '/api/me'); S.staff = S.me.staff || null; } catch { S.me = null; }
    if (S.me) S.step = defaultStep();
    await route();
  } finally {
    if (intro) {
      const delay = Math.max(0, 1100 - (performance.now() - startedAt));
      window.setTimeout(() => {
        document.documentElement.removeAttribute('aria-busy');
        intro.classList.add('out');
        window.setTimeout(() => intro.remove(), 950);
      }, delay);
    }
  }
}
const closeAuthIfOpen = () => { if ($('#auth-modal') && !$('#auth-modal').classList.contains('hidden')) closeAuth(); };

// After the email code: a submitted application opens on its progress page, otherwise on the application.
async function afterSignIn() {
  S.me = await api('GET', '/api/me');
  S.step = defaultStep();
  const want = S.after; S.after = null;
  const first = String(S.me.data?.account?.name || '').trim().split(/\s+/)[0];
  const open = async () => {
    closeAuthIfOpen();
    window.scrollTo(0, 0);
    await navigate(want === PAGE.banks && S.me.status === 'signed' ? PAGE.banks : statusPage() ? PAGE.done : PAGE.app);
  };
  await (window.lux ? window.lux.curtain(open, first ? `Welcome, ${first}` : 'Welcome to Nexwik') : open());
}

async function logout() {
  await api('POST', '/api/auth/logout').catch(() => {});
  S.me = null; S.step = null; S.staff = null;
  await navigate(PAGE.home);
  window.scrollTo(0, 0);
}

// /onboarding/completion
function renderCompletion() {
  const me = S.me;
  document.body.classList.remove('landing', 'modal-open');
  document.body.classList.add('app');
  document.onkeydown = null;
  $('#logout').classList.remove('hidden');
  $('#logout').onclick = logout;
  $('#topmeta').textContent = `${me.id} · ${(STATUS[me.status] || [me.status])[0]}`;
  const name = me.data.business?.legal_name || me.data.account?.name;
  const sig = (me.data.persons || []).find((p) => p.is_signatory) || {};
  const when = me.data.submitted_at ? new Date(me.data.submitted_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const M = {
    submitted: ['Your documents have gone for review', 'You will get an update by email if any changes are necessary, or when everything is completed.'],
    approved: ['Your application is approved', 'We are preparing your agreement. Your authorised signatory will receive an email with a link to sign it with Aadhaar eSign.'],
    esign_sent: ['Your agreement is ready to sign', `We have emailed the signing link to ${sig.name ? `${sig.name} (${sig.email})` : 'your authorised signatory'}. Sign with Aadhaar eSign using the Aadhaar-linked mobile number. If you cannot find the email, check the Spam folder.`],
    signed: ['All done', 'The agreement has been signed by all parties. You can download the signed copy below.'],
  }[me.status];
  const order = ['submitted', 'approved', 'esign_sent', 'signed'];
  const at = order.indexOf(me.status);
  const steps = [['Documents submitted', when], ['Review by Nexwik', ''], ['Agreement sent for Aadhaar eSign', ''], ['Agreement signed', '']];
  // A step is done once the application has moved past it; the current one is highlighted.
  const stepDoneAt = (i) => (i === 0 ? true : i === 3 ? me.status === 'signed' : at >= i);
  const current = steps.findIndex((_, i) => !stepDoneAt(i));
  $('#root').innerHTML = `
  <div class="done-page">
    <div class="card done-card">
      <div class="done-wrap"><div class="burst" aria-hidden="true">${Array.from({ length: 14 }, (_, i) => `<i style="--a:${i * (360 / 14)}deg;--d:${48 + (i % 3) * 14}px;--h:${['#7c8dff', '#4d66ff', '#a7b3ff', '#3ccf86', '#c9d1ff'][i % 5]}"></i>`).join('')}</div>
      <div class="done-icon ${me.status === 'signed' ? 'ok' : ''}">${me.status === 'esign_sent' ? '✍' : '<svg class="draw" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'}</div></div>
      <h1>${h(M[0])}</h1>
      <p class="lead">${h(M[1])}</p>
      <p class="small muted">${h(name)} · Application ${h(me.id)}</p>
      ${(() => { const r = me.status === 'signed' && openChangeOf(me); return r ? `<div class="banner ${r.status === 'esign_sent' || r.status === 'changes_requested' ? 'warn' : 'info'}" style="text-align:left;margin:14px 0 0"><b>Bank account change: ${h((CHANGE_STATUS[r.status] || [r.status])[0])}.</b> <a href="${PAGE.banks}" data-link>Open bank accounts</a></div>` : ''; })()}
      <ol class="done-steps">${steps.map(([t, d], i) => `<li class="${stepDoneAt(i) ? 'done' : ''} ${i === current ? 'now' : ''}"><span class="dot">${stepDoneAt(i) ? '✓' : i + 1}</span><span><b>${h(t)}</b>${d ? `<br><span class="small muted">${h(d)}</span>` : i === current ? '<br><span class="small muted">In progress</span>' : ''}</span></li>`).join('')}</ol>
      <div class="done-actions">
        ${me.status === 'signed' ? '<a class="btn primary" href="/api/agreement/signed?download=1">Download the signed agreement</a>' : ''}
        ${me.status === 'signed' ? `<a class="btn" href="${PAGE.banks}" data-link>Bank accounts</a>` : ''}
        <button id="view-app" class="${me.status === 'signed' ? '' : 'primary'}">View my application</button>
        <button id="go-home" class="btn-outline">Back to home</button>
      </div>
      ${S.config.site?.supportEmail ? `<p class="small muted" style="margin-top:18px">Questions? Write to us at <a href="mailto:${h(S.config.site.supportEmail)}">${h(S.config.site.supportEmail)}</a>.</p>` : ''}
    </div>
  </div>`;
  $('#view-app').onclick = () => { S.step = defaultStep(); navigate(PAGE.app); window.scrollTo(0, 0); };
  $('#go-home').onclick = () => { navigate(PAGE.home); window.scrollTo(0, 0); };
}

// ================================================================== landing + auth
const svg = (body, { size = 24, stroke = 'currentColor', sw = 2 } = {}) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const GLYPH = {
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/><path d="M12.5 6.5l-2 3.5h3l-2 3.5"/>',
  bulb: '<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
  finger: '<path d="M12 11v3a8 8 0 0 1-1.5 4.7"/><path d="M8.5 6.5A5 5 0 0 1 17 10v2.5a12 12 0 0 1-.6 3.7"/><path d="M7 10a5 5 0 0 1 .3-1.7"/><path d="M7 13.5v-1.3"/><path d="M9.5 10a2.5 2.5 0 0 1 5 0v2a10 10 0 0 1-1.3 5"/><path d="M5 18.5a12 12 0 0 0 .8-2.5"/><path d="M5.3 5.3A8 8 0 0 1 19 9"/>',
  atm: '<rect x="3" y="3" width="18" height="12" rx="2"/><path d="M7 7h10"/><path d="M7 11h4"/><path d="M6 15v6h12v-6"/><path d="M10 18h4"/>',
  collect: '<path d="M3 14h3l3.5 3H15a2 2 0 0 0 0-4h-3"/><path d="M3 21h11l7-5a1.8 1.8 0 0 0-2.4-2.6L15 16"/><circle cx="15" cy="6" r="3.5"/><path d="M15 4.7v2.6"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><circle cx="8" cy="11" r="2"/><path d="M5 16a3 3 0 0 1 6 0"/><path d="M14 9.5h5"/><path d="M14 13h5"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  code: '<path d="M8 8l-4 4 4 4"/><path d="M16 8l4 4-4 4"/>',
  call: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  thumb: '<path d="M7 10v11H4V10z"/><path d="M7 10l4-7a2.5 2.5 0 0 1 3 3l-1 4h6a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 17.6 21H7"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14L7 22l5-3 5 3-1.5-8"/>',
  handshake: '<path d="M11 17l2 2a1.4 1.4 0 0 0 2-2"/><path d="M14 14l2.5 2.5a1.4 1.4 0 0 0 2-2L15 11"/><path d="M2 11l5-5 4 2 2-1 6 6-3 3"/><path d="M22 11l-3-3"/><path d="M7 13l3 3a1.4 1.4 0 0 0 2-2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14a6.5 6.5 0 0 1 3.5 6"/>',
  chart: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M9 16v-5"/><path d="M14 16V8"/><path d="M19 16v-3"/>',
  arrow: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  right: '<path d="M9 6l6 6-6 6"/>',
  send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  heart: '<path d="M12 20s-7.5-4.5-7.5-10A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7.5 3c0 5.5-7.5 10-7.5 10z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
};
// Nexwik palette pairs for the colourful icon tiles.
const HUES = {
  cyan: ['#19b8ff', '#1f6bff'], gold: ['#ffc23d', '#ff8a1e'], violet: ['#7b3cff', '#e535c8'],
  blue: ['#1f6bff', '#7b3cff'], magenta: ['#e535c8', '#ff8a1e'], aqua: ['#19b8ff', '#7b3cff'],
};
const tile = (glyph, hue, size = 30) => `<span class="tile" style="--a:${HUES[hue][0]};--b:${HUES[hue][1]}">${svg(GLYPH[glyph], { size, stroke: '#fff', sw: 1.8 })}</span>`;
const dot = (glyph, hue) => `<span class="dot-ic" style="--a:${HUES[hue][0]};--b:${HUES[hue][1]}">${svg(GLYPH[glyph], { size: 22, stroke: HUES[hue][0] })}</span>`;
const ICONS = {
  lock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
};

// Home page content (from the Nexwik / eSmartPay website).
const SITE = {
  promises: [['Swift & Safe', 'Every payment, fully shielded', 'cyan'], ['Quick & Reliable', 'Your money moves with confidence', 'violet'], ['Secure Transactions', 'Fast processing, zero worries', 'magenta'], ['Instant Protection', 'Security built into speed', 'gold']],
  stats: [['500K+', 'Happy Users'], ['25K+', 'Partner Outlets'], ['21M+', 'Services Delivered']],
  services: [
    ['Mobile Recharge', 'Top up your mobile and DTH services in seconds.', 'phone', 'cyan'],
    ['Utility Payments', 'Pay electricity, water, gas, and all utility bills.', 'bulb', 'gold'],
    ['AePS', 'Aadhaar-enabled payment and cash withdrawal services.', 'finger', 'violet'],
    ['Micro ATM', 'Instant cash withdrawal with card-based mATM.', 'atm', 'blue'],
    ['Collection', 'Seamless payment collection for your business.', 'collect', 'magenta'],
    ['PAN Card', 'Apply for new and duplicate PAN cards with ease.', 'card', 'aqua'],
  ],
  why: [['Outstanding Service', 'Best-in-class customer support available 24/7', 'check', 'cyan'], ['Safety First', 'Safe and secure banking experience', 'shield', 'violet'], ['Seamless', 'One app for all financial needs', 'bolt', 'magenta'], ['Transparent', 'No hidden fees, complete transparency', 'trend', 'gold']],
  solutions: [
    ['All-in-one solution', 'Our team guides you through a seamless digital transformation. From initial concept and UI/UX design to development and ongoing support, we collaborate with you at every stage.', 'layers', 'cyan'],
    ['Clean Code', 'We believe clean code is intuitive and easily understood by any developer. It is readable, scalable, and maintainable, ensuring long-term project health and collaboration.', 'code', 'violet'],
    ['24X7 Support', 'Our top-tier customer service team is dedicated to assisting you around the clock, ready to answer your questions and resolve any issues.', 'call', 'magenta'],
    ['Easy Integration', 'Our platform offers straightforward integration for your web and mobile applications, allowing for a quick and simple setup process.', 'thumb', 'gold'],
  ],
  values: [['Integrity', 'We are committed to upholding the highest standards of honesty in all our interactions.', 'award', 'cyan'], ['Trust', 'We build relationships by consistently delivering on the promises we make to you.', 'handshake', 'violet'], ['Customer First', 'Our customers are the focal point of our strategy, inspiring everything we create.', 'users', 'magenta'], ['Transparency', 'We believe in open communication and take pride in being transparent in all our decisions.', 'chart', 'gold']],
  partners: [['cp1.jpeg', 'Razorpay', 'https://razorpay.com'], ['cp2.jpeg', 'Cashfree Payments', 'https://www.cashfree.com'], ['cp3.jpeg', 'Fino Payments Bank', 'https://www.finobank.com'], ['cp5.jpeg', 'K1 Pay India', 'https://www.k1payindia.com'], ['cp6.jpeg', 'PaySprint', 'https://paysprint.in'], ['cp7.jpeg', 'Kotak', 'https://www.kotak.com'], ['cp8.jpeg', 'IDFC FIRST Bank', 'https://www.idfcfirstbank.com'], ['cp9.jpeg', 'PayU', 'https://payu.in'], ['cp10.jpeg', 'Toshani', 'https://www.toshani.co.in'], ['cp11.jpeg', 'Pay2ALL Services Pvt Ltd', 'https://www.pay2all.in'], ['cp12.png', 'Book Nearby', 'https://www.booknearbys.com']],
};

let homeCleanup = null;
function renderLanding() {
  document.body.classList.add('landing');
  $('#logout').classList.add('hidden');
  $('#topmeta').textContent = '';
  if (homeCleanup) { homeCleanup(); homeCleanup = null; }
  const site = S.config.site || {};
  const hue = (k) => `--a:${HUES[k][0]};--b:${HUES[k][1]}`;
  const tileX = (g, k, size = 26, cls = '') => `<span class="nx-tile ${cls}" style="${hue(k)}">${svg(GLYPH[g], { size, stroke: cls === 'soft' ? HUES[k][0] : '#fff', sw: 1.8 })}</span>`;
  // Service hub: six services around the Nexwik mark (positions on a 500 × 500 grid).
  const hub = SITE.services.map(([t, , ic, hk], i) => {
    const ang = (-90 + i * 60) * Math.PI / 180, r = 188;
    return { t, ic, hk, x: 250 + r * Math.cos(ang), y: 250 + r * Math.sin(ang), i };
  });
  const SUN = '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>';
  const MOON = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>';
  const FEED = [['Utility bill payment', 'bulb', 'gold'], ['Mobile recharge', 'phone', 'cyan'], ['Payment collection', 'collect', 'magenta'], ['Micro ATM withdrawal', 'atm', 'blue']];

  const L = window.NEXWIK_LEGAL;
  $('#root').innerHTML = window.nxHomeHtml({
    site, options: S.config.enquiryOptions || [], hi: window.nxLang?.() === 'hi',
    legal: L ? `<p class="h-legal" data-notr>${h(L.CO.name)} · CIN ${h(L.CO.cin)} · Registered office: ${h(L.CO.address)}</p>` : '',
  });

  $$('[data-scroll]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.getElementById(a.dataset.scroll)?.scrollIntoView({ behavior: 'smooth' }); }));
  bindLandingAuth();
  $('#auth-close').onclick = closeAuth;
  $('#auth-modal').onclick = (e) => { if (e.target.id === 'auth-modal') closeAuth(); };
  document.onkeydown = (e) => { if (e.key === 'Escape' && !$('#auth-modal')?.classList.contains('hidden')) closeAuth(); };
  $$('.etypes button').forEach((b) => (b.onclick = () => setEntity(b.dataset.entity)));

  // Website forms.
  const submitForm = (form, url, done) => (form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try { await api('POST', url, Object.fromEntries(new FormData(form))); form.reset(); toast(done); }
    catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; }
  });
  submitForm($('#lead'), '/api/enquiry', 'Thank you. Our team will contact you shortly.');
  submitForm($('#news'), '/api/subscribe', 'You are subscribed to Nexwik updates.');

  renderNeeds();
  renderAuth();
  // The page's behaviour and its live 3D hero (a module, loaded once).
  const home = $('#home');
  import('/home2.js?v=20261205a').then((m) => { if (home.isConnected && !homeCleanup) homeCleanup = m.mount(home); }).catch((e) => console.error('home:', e));
  // English / Hindi: redraw the page in the chosen language, keeping the scroll position.
  $('.nx-lang').onclick = () => {
    const y = window.scrollY, open = !$('#auth-modal').classList.contains('hidden');
    window.nxSetLang(window.nxLang() === 'hi' ? 'en' : 'hi');
    renderLanding();
    window.scrollTo(0, y);
    if (open) openAuth(S.auth.mode);
  };
  window.nxI18n?.apply(document.body);
}

function bindLandingAuth() {
  if (S.me) {
    $$('[data-auth]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); navigate(statusPage() ? PAGE.done : PAGE.app); window.scrollTo(0, 0); }));
    $$('.h-nav [data-auth=signin], .h-menu [data-auth=signin]').forEach((n) => (n.textContent = 'My application'));
  } else $$('[data-auth]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); openAuth(b.dataset.auth); }));
}

function openAuth(mode) {
  S.auth.mode = mode;
  S.auth.otpFor = null;
  renderAuth();
  $('#auth-modal').classList.remove('hidden');
  document.body.classList.add('modal-open');
  setTimeout(() => $(mode === 'signup' ? '#name' : '#email')?.focus(), 50);
}
function closeAuth() {
  $('#auth-modal').classList.add('hidden');
  document.body.classList.remove('modal-open');
}

function setEntity(key) {
  S.auth.entity = key;
  $$('.etypes button').forEach((b) => b.classList.toggle('on', b.dataset.entity === key));
  if ($('#entity')) $('#entity').value = key;
  renderNeeds();
}

function renderNeeds() {
  const ent = S.config.entityTypes.find((e) => e.key === S.auth.entity);
  const box = $('#needs');
  if (!box || !ent) return;
  const grp = (t, list) => `<div><div class="grp">${t}</div><ul>${list.map((x) => `<li>${h(x)}</li>`).join('')}</ul></div>`;
  box.innerHTML = grp('Entity documents', ent.needs.entity) + grp('Business verification', ent.needs.business)
    + grp('Bank', ent.needs.bank) + grp('KYC', ent.needs.kyc) + grp('Forms we pre-fill for you to sign', ent.needs.forms);
}

function renderAuth() {
  const A = S.auth;
  const box = $('#auth');
  if (A.otpFor) {
    box.innerHTML = `
      <h2>Verify your email</h2>
      <p class="muted">We sent a 6-digit code to <b>${h(A.otpFor)}</b>. It expires in 10 minutes.</p>
      <p class="spam-hint">Not in your inbox? Check your <b>Spam</b> or <b>Promotions</b> folder. If you find it there, mark it as <b>“Not spam”</b> so future emails arrive in your inbox.</p>
      <div class="field"><label for="otp">6-digit verification code</label><input id="otp" class="otp" type="tel" maxlength="6" inputmode="numeric" autocomplete="one-time-code" placeholder="••••••"></div>
      <button class="primary" id="verify" style="width:100%;justify-content:center">Verify and continue</button>
      <p class="small" style="margin-top:12px;display:flex;justify-content:space-between"><a href="#" id="back">Change email</a><a href="#" id="resend">Resend code</a></p>`;
    $('#otp').focus();
    // Digits only; a malformed code is caught here so it doesn't use up one of the attempts.
    $('#otp').oninput = (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); };
    const go = async () => {
      const otp = $('#otp').value.trim();
      if (!/^\d{6}$/.test(otp)) { toast('Enter the 6-digit code from the email.', true); $('#otp').focus(); return; }
      try { await api('POST', '/api/auth/verify', { email: A.otpFor, otp }); A.otpFor = null; await afterSignIn(); }
      catch (e) { toast(e.message, true); }
    };
    $('#verify').onclick = go;
    $('#otp').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) go(); };
    $('#back').onclick = (e) => { e.preventDefault(); A.otpFor = null; renderAuth(); $('#email')?.focus(); };
    // Resend with a visible cooldown (the server allows one code every 30 seconds).
    const resend = $('#resend');
    const cool = (sec) => {
      resend.style.pointerEvents = 'none'; resend.style.opacity = '.5';
      const tick = () => {
        if (sec <= 0) { clearInterval(t); resend.textContent = 'Resend code'; resend.style.pointerEvents = ''; resend.style.opacity = ''; return; }
        resend.textContent = `Resend code (${sec--}s)`;
      };
      const t = setInterval(tick, 1000);
      tick();
    };
    cool(30);
    resend.onclick = async (e) => {
      e.preventDefault();
      try { await api('POST', '/api/auth/start', A.last); toast('A new code is on its way'); cool(30); } catch (err) { toast(err.message, true); }
    };
    return;
  }
  const signup = A.mode === 'signup';
  box.innerHTML = `
    <div class="tabs"><button type="button" data-mode="signup" aria-label="Start a new merchant registration" aria-pressed="${signup}" class="${signup ? 'on' : ''}">Sign up</button><button type="button" data-mode="signin" aria-label="Continue an existing application" aria-pressed="${!signup}" class="${signup ? '' : 'on'}">Continue</button></div>
    ${signup ? `
      <div class="field"><label for="entity">Entity type</label>
        <select id="entity">${S.config.entityTypes.map((e) => `<option value="${e.key}" ${A.entity === e.key ? 'selected' : ''}>${h(e.label)}</option>`).join('')}</select></div>
      <div class="field"><label for="name">Your full name</label><input id="name" type="text" autocomplete="name" required></div>` : ''}
    <div class="field"><label for="email">${signup ? 'Work email' : 'Email you signed up with'}</label><input id="email" type="email" autocomplete="email" placeholder="you@company.com" value="${h(A.last?.email || '')}" required></div>
    ${signup ? `<label class="check"><input type="checkbox" id="consent"> <span class="small">I consent to Nexwik Private Limited collecting and processing the personal data and documents I submit, only to verify my business and provide its services, as required under the Digital Personal Data Protection Act, 2023 and RBI KYC directions. Records are kept for at least 5 years as required by law. See our <a href="/privacy-policy" target="_blank" rel="noopener">Privacy Policy</a> and <a href="/terms-and-conditions" target="_blank" rel="noopener">Terms &amp; Conditions</a>.</span></label>` : ''}
    <button class="primary" id="send" style="width:100%;justify-content:center;margin-top:8px">${signup ? 'Create account' : 'Send OTP'}</button>
    <div class="secure">${ICONS.lock} Verified by OTP sent to your email</div>`;
  $$('.tabs button', box).forEach((b) => (b.onclick = () => { A.mode = b.dataset.mode; renderAuth(); }));
  if (signup) $('#entity').onchange = (e) => setEntity(e.target.value);
  $('#send').onclick = async () => {
    const v = { name: $('#name')?.value.trim(), email: $('#email')?.value.trim().toLowerCase(), consent: $('#consent')?.checked };
    if (signup && !v.name) { toast('Please enter your full name.', true); $('#name').focus(); return; }
    if (!$('#email').checkValidity()) { $('#email').reportValidity(); return; }
    if (signup && !v.consent) { toast('Please accept the consent to continue.', true); $('#consent').focus(); return; }
    try {
      A.last = { mode: A.mode, email: v.email, name: v.name, entity_type: A.entity, consent: v.consent };
      const btn = $('#send'); const buttonText = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Sending code…';
      try { await api('POST', '/api/auth/start', A.last); } finally { btn.disabled = false; btn.innerHTML = buttonText; }
      A.otpFor = v.email;
      renderAuth();
    } catch (e) {
      toast(e.message, true);
      // This email already has an application: take the merchant straight to "Continue application".
      if (A.mode === 'signup' && /already exists/i.test(e.message)) { A.mode = 'signin'; renderAuth(); $('#send')?.focus(); }
    }
  };
  // Enter in the form sends it, like clicking the button.
  $$('#auth input:not([type=checkbox])').forEach((i) => (i.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('#send').click(); } }));
}

// ================================================================== app shell
const editable = () => ['draft', 'changes_requested'].includes(S.me.status);
const isFirm = () => ['company', 'llp'].includes(S.me.entity.group);
const stepDone = (key) => {
  const m = S.me.missing;
  if (m[key]) return m[key].length === 0;
  if (key === 'submit') return !editable();
  if (key === 'agreement') return S.me.status === 'signed';
  return false;
};
function defaultStep() {
  if (['approved', 'esign_sent', 'signed'].includes(S.me.status)) return 'agreement';
  if (S.me.status === 'submitted') return 'submit';
  return 'home';
}

// ================================================================== frame: to-do home + one step, one short part at a time
const WORK_STEPS = ['business', 'documents', 'bank', 'kyc', 'usecases', 'declarations'];
const TASK_TITLE = {
  business: 'Add your business details', documents: 'Upload your business documents', bank: 'Add your bank account',
  kyc: 'Complete KYC', usecases: 'Choose how you will use Nexwik', declarations: 'Sign and upload your declarations',
};
const STEP_HELP = {
  business: { why: 'These details go into your agreement exactly as entered. Nexwik may verify them during its review.', handy: ['PAN card of the business', 'Registration certificate (CIN / LLPIN)', 'GST certificate, if registered'] },
  documents: { why: 'Upload your documents securely for Nexwik to review. Enter business details manually; automatic document reading is not available yet.', handy: ['Clear scans or photos of every page', 'Photos of your office as JPG or PNG'] },
  bank: { why: 'Your Nexwik balance can be funded only from the current accounts you register here. Money from any other account is treated as third-party funds: it may be held or returned to the sender.', handy: ['A cancelled cheque, or', 'A bank statement (PDF) for the account'] },
  kyc: { why: 'We verify the identity of each person who runs or owns the business. Upload a masked Aadhaar: only the last 4 digits may be visible.', handy: ['PAN card of each person', 'Masked Aadhaar from myaadhaar.uidai.gov.in'] },
  usecases: { why: 'Tell us how you will use Nexwik so we can set up the right services and limits. You can add more later.', handy: [] },
  declarations: { why: 'Official form templates are not available for download here yet. Contact Nexwik for the current forms, then sign and upload them.', handy: ['Your letterhead', 'Company stamp'] },
  submit: { why: 'Nothing is sent to Nexwik until you submit. We review your application and email you if anything needs changing.', handy: [] },
  agreement: { why: 'Agreement generation and Aadhaar eSign are not configured here yet. Nexwik will contact you after reviewing your application.', handy: [] },
};
const STEP_ICON = {
  business: '<path d="M3 21h18M5 21V8l7-4 7 4v13M9 10h1M14 10h1M9 14h1M14 14h1M10 21v-3h4v3"></path>',
  documents: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path><path d="M14 3v5h5M9 13h6M9 17h4"></path>',
  bank: '<path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"></path>',
  kyc: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><circle cx="9" cy="11" r="2.5"></circle><path d="M5.8 16.5c.7-1.6 1.9-2.4 3.2-2.4s2.5.8 3.2 2.4M15 10h3M15 13.5h3"></path>',
  usecases: '<circle cx="12" cy="12" r="9"></circle><circle cx="12" cy="12" r="5"></circle><circle cx="12" cy="12" r="1.5"></circle>',
  declarations: '<path d="M4 20h4L19 9l-4-4L4 16z"></path><path d="M13 7l4 4"></path>',
  submit: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"></path>',
  agreement: '<path d="M3 17c3-6 5-6 6-2s3 4 5-1 3-3 4 0M3 21h18"></path>',
};
const stepIcon = (k) => `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${STEP_ICON[k] || STEP_ICON.business}</svg>`;
const ICON = {
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>',
  alert: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="4" x2="12" y2="14"></line><line x1="12" y1="20" x2="12" y2="20"></line></svg>',
  lock: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path></svg>',
  arrow: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="13 6 19 12 13 18"></polyline></svg>',
  back: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>',
  upload: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M12 16V4"></path><polyline points="7 9 12 4 17 9"></polyline><path d="M4 20h16"></path></svg>',
};

// Documents step, in short parts: registration documents, other company records, and office photos.
function docGroups() {
  const slots = S.me.slots.filter((s) => s.section === 'documents');
  const photos = slots.filter((s) => s.accept === 'image'), papers = slots.filter((s) => s.accept !== 'image');
  return [
    { title: 'Registration', heading: 'Registration documents', slots: papers.slice(0, 3) },
    { title: 'Company records', heading: 'Company records', slots: papers.slice(3) },
    { title: 'Your office', heading: 'Photos of your office', slots: photos },
  ].filter((g) => g.slots.length);
}
// Which part of its step shows an upload slot (to open the right part from the to-do list).
function partOfSlot(slot) {
  const s = S.me.slots.find((x) => x.slot === slot);
  if (!s) return 0;
  if (s.section === 'documents') return Math.max(0, docGroups().findIndex((g) => g.slots.some((x) => x.slot === slot)));
  if (s.section === 'bank') return s.bank ? 2 : 0;
  if (s.section === 'kyc') return Math.max(0, (S.me.data.persons || []).findIndex((p) => p.id === s.person));
  if (s.section === 'declarations') return Math.max(0, S.me.slots.filter((x) => x.section === 'declarations').findIndex((x) => x.slot === slot));
  return 0;
}

function partsView(parts, before = '', after = '') {
  return {
    parts: parts.map(({ title, heading, intro }) => ({ title, heading, intro })),
    html: before + parts.map((p, i) => `<section class="part" data-part="${i}" ${i === (S.part || 0) ? '' : 'hidden'}>${p.html}</section>`).join('') + after,
  };
}

function renderApp() {
  const me = S.me;
  document.body.classList.remove('landing', 'modal-open');
  document.body.classList.add('app');
  document.onkeydown = null;
  $('#logout').classList.remove('hidden');
  $('#logout').onclick = logout;
  const [label] = STATUS[me.status] || [me.status];
  $('#topmeta').textContent = `${me.id} · ${label}`;
  if (S.step === 'home') return renderHome();
  const steps = me.steps;
  if (!steps.some((s) => s.key === S.step)) S.step = defaultStep() === 'home' ? 'business' : defaultStep();
  const idx = steps.findIndex((s) => s.key === S.step), step = steps[idx];
  const view = (STEP_VIEWS[S.step] || STEP_VIEWS.business)();
  const v = typeof view === 'string' ? { parts: null, html: view } : view;
  S.parts = v.parts;
  S.part = S.parts ? Math.max(0, Math.min(S.part || 0, S.parts.length - 1)) : 0;
  if (S.parts) v.html = v.html.replace(/<section class="part" data-part="(\d+)" (hidden)?>/g, (m, i) => `<section class="part" data-part="${i}" ${+i === S.part ? '' : 'hidden'}>`);
  const help = STEP_HELP[S.step] || { why: '', handy: [] };
  const helpHtml = (cls) => `<p>${h(help.why)}</p>${help.handy.length ? `<p class="hh">Keep handy</p><ul>${help.handy.map((x) => `<li>${h(x)}</li>`).join('')}</ul>` : ''}${S.config.site?.supportEmail ? `<p class="hh">Need help?</p><p><a href="mailto:${h(S.config.site.supportEmail)}">${h(S.config.site.supportEmail)}</a></p>` : ''}`;
  const home = editable();
  $('#root').innerHTML = `${staffBarHtml()}
  <div class="flow">
    <div class="flow-top"><div class="wrap">
      <div class="segs" aria-hidden="true">${steps.map((s, i) => `<span class="${stepDone(s.key) ? 'done' : ''} ${i === idx ? 'on' : ''}"></span>`).join('')}</div>
      <div class="flow-nav">
        ${home ? `<button type="button" class="plain" id="tohome">${ICON.back} To-do list</button>` : ''}
        <span class="where">Step ${idx + 1} of ${steps.length} · <b>${h(step.label)}</b></span>
        <details class="stepmenu"><summary>All steps</summary><ul>${steps.map((s, i) => {
          const locked = s.key === 'agreement' && !['approved', 'esign_sent', 'signed'].includes(me.status);
          return `<li><button type="button" data-step="${s.key}" ${locked ? 'disabled' : ''} class="${s.key === S.step ? 'on' : ''}"><span class="mk ${stepDone(s.key) ? 'done' : ''}">${stepDone(s.key) ? ICON.check : i + 1}</span>${h(s.label)}</button></li>`;
        }).join('')}</ul></details>
      </div></div></div>
    <div class="flow-body wrap">
      <main class="flow-main" id="main" data-dir="${S.dir || 'fwd'}">
        ${me.status === 'submitted' && S.step !== 'submit' ? statusBanner() : ''}
        ${S.step === 'declarations' ? `<div class="only-narrow">${formCheckHtml()}</div>` : ''}
        <div id="flowhead"></div>
        ${v.html}
        ${help.why ? `<details class="why-m"><summary>Why we ask</summary>${helpHtml()}</details>` : ''}
      </main>
      ${help.why ? `<aside class="whybox">${S.step === 'declarations' ? formCheckHtml() : ''}<p class="hh">Why we ask</p>${helpHtml()}</aside>` : ''}
    </div>
    <div class="flow-foot" id="flowfoot"></div>
  </div>`;
  $('#staffexit') && ($('#staffexit').onclick = async () => { await api('POST', '/api/auth/logout').catch(() => {}); location.href = '/admin?app=' + encodeURIComponent(me.id); });
  $('#tohome') && ($('#tohome').onclick = () => go('home'));
  $$('.stepmenu button[data-step]').forEach((b) => (b.onclick = () => go(b.dataset.step)));
  const main = $('#main');
  (STEP_BIND[S.step] || (() => {}))(main);
  bindSlots(main);
  if (!editable()) $$('input, select, textarea', main).forEach((el) => { if (!el.closest('.always')) el.disabled = true; });
  drawPartChrome();
  fillFromDocuments();
  schedulePoll();
}
const go = (step, part = 0, dir = 'fwd') => { S.step = step; S.part = part; S.dir = dir; renderApp(); S.dir = 'fwd'; window.scrollTo(0, 0); };

// Heading, part pills and the Back / Continue bar for the part on screen.
function drawPartChrome() {
  const P = S.parts, i = S.part, steps = S.me.steps, idx = steps.findIndex((s) => s.key === S.step);
  const head = $('#flowhead'), foot = $('#flowfoot');
  if (P) {
    const p = P[i];
    head.innerHTML = `${P.length > 1 ? `<div class="pills" aria-label="Parts of this step">${P.map((x, j) => `<span class="${j === i ? 'on' : j < i ? 'past' : ''}">${j + 1} · ${h(x.title)}</span>`).join('')}</div>` : ''}
      <div class="sthead"><span class="sticon">${stepIcon(S.step)}</span><h1>${h(p.heading)}</h1></div>${p.intro ? `<p class="lead">${p.intro}</p>` : ''}`;
    $$('.part').forEach((el) => { el.hidden = +el.dataset.part !== i; });
  } else head.innerHTML = '';
  const nextStep = steps[idx + 1];
  const nextLabel = P && i < P.length - 1 ? `Continue to ${P[i + 1].title}` : nextStep && !['submit', 'agreement'].includes(S.step) ? `Continue to ${nextStep.label}` : null;
  foot.innerHTML = `<div class="wrap"><button type="button" id="pback">${ICON.back} Back</button>
    ${nextLabel ? `<button type="button" class="primary" id="pnext">${h(nextLabel)} ${ICON.arrow}</button>` : ''}
    <span class="saved">${editable() && nextLabel ? 'Your answers are saved when you continue' : ''}</span></div>`;
  $('#pback').onclick = () => partBack();
  $('#pnext') && ($('#pnext').onclick = () => partNext($('#main')));
}
function showPart(i) { const m = $('#main'); if (m) m.dataset.dir = i < S.part ? 'back' : 'fwd'; S.part = i; drawPartChrome(); window.scrollTo(0, 0); }
async function partNext(root) {
  const btn = $('#pnext');
  if (editable() && STEP_SAVE[S.step]) {
    btn.disabled = true;
    try { await STEP_SAVE[S.step](root); } catch (e) { toast(e.message, true); btn.disabled = false; return; }
    btn.disabled = false;
  }
  if (S.parts && S.part < S.parts.length - 1) showPart(S.part + 1);
  else next(S.step);
}
function partBack() {
  if (S.parts && S.part > 0) return showPart(S.part - 1);
  const steps = S.me.steps, idx = steps.findIndex((s) => s.key === S.step);
  if (idx <= 0 || editable() && idx === 0) return go(editable() ? 'home' : steps[0].key);
  go(steps[idx - 1].key, 999, 'back');
}
const next = (key) => { const i = S.me.steps.findIndex((s) => s.key === key); go(S.me.steps[i + 1]?.key || 'submit'); };

// Saving when the merchant presses Continue (uploads are saved as soon as they finish).
const STEP_SAVE = {
  business: async (root) => { S.me = await api('PUT', '/api/section/business', formData($('#f-business', root))); },
  bank: async (root) => {
    if (S.part === 0) return;
    if ($$('.xbank', root).length) S.me = await api('PUT', '/api/section/extra_banks', { extra_banks: collectExtraBanks(root) });
    S.me = await api('PUT', '/api/section/bank', formData($('#f-bank', root)));
  },
  kyc: async (root) => { S.me = await api('PUT', '/api/section/persons', { persons: collectPersons(root) }); },
  usecases: async (root) => { S.me = await api('PUT', '/api/section/use_cases', formData($('#f-uc', root))); },
};

// To-do home: only what is left, in the order it should be done.
function homeTasks() {
  const me = S.me, tasks = [];
  const short = (l) => String(l || '').split(' — ')[0].replace(/\s*\(.*\)$/, '');
  for (const d of me.docs.filter((x) => x.review_status === 'rejected')) {
    const s = me.slots.find((x) => x.slot === d.slot);
    if (!s) continue;
    tasks.push({ urgent: true, title: `Re-upload: ${short(s.label)}`, detail: `Nexwik asked: ${d.review_note || 'please upload a new copy.'}`, step: s.section === 'documents' ? 'documents' : s.section, part: partOfSlot(d.slot), action: 'Upload' });
  }
  for (const k of WORK_STEPS) {
    const items = (me.missing[k] || []).filter((t) => !/^Re-upload /i.test(t));
    if (!items.length) continue;
    const people = k === 'kyc' ? (me.data.persons || []).length : 0;
    tasks.push({
      title: k === 'kyc' && people ? `Complete KYC for ${people} ${people === 1 ? 'person' : 'people'}` : TASK_TITLE[k],
      detail: items.length <= 2 ? items.join(' · ') : `${items.slice(0, 2).join(' · ')} and ${items.length - 2} more`,
      step: k, part: 0, action: 'Continue',
    });
  }
  const bad = me.checks.filter((c) => c.ok === false).length;
  if (bad) tasks.push({ title: `Check ${bad} detail${bad > 1 ? 's' : ''} that ${bad > 1 ? 'do' : 'does'} not match your documents`, detail: 'Review the details you entered and correct anything that does not match your documents.', step: 'submit', part: 0, action: 'Review' });
  return tasks;
}

function renderHome() {
  const me = S.me, tasks = homeTasks();
  const done = WORK_STEPS.filter((k) => stepDone(k));
  const pct = Math.round((done.length / WORK_STEPS.length) * 100);
  const ready = WORK_STEPS.every((k) => stepDone(k));
  const first = String(me.data.account?.name || '').trim().split(/\s+/)[0];
  const C = 2 * Math.PI * 38, dash = (C * pct) / 100;
  const note = me.status === 'changes_requested' && me.data.review?.changes_note && me.data.review.changes_note !== 'Please re-upload the documents listed below.' ? me.data.review.changes_note : '';
  $('#root').innerHTML = `${staffBarHtml()}
  <div class="home wrap">
    <main>
      <div class="hello">
        <svg class="ring" width="92" height="92" viewBox="0 0 92 92" role="img" aria-label="${pct} percent complete"><defs><linearGradient id="ringg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--n-accent)"></stop><stop offset="1" style="stop-color:var(--n-accent-2)"></stop></linearGradient></defs><circle cx="46" cy="46" r="38" fill="none" style="stroke:var(--n-surface-3)" stroke-width="10"></circle><circle class="ring-fill" cx="46" cy="46" r="38" fill="none" stroke="url(#ringg)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" style="--c:${C.toFixed(1)};--o:${(C - dash).toFixed(1)}" stroke-dashoffset="${(C - dash).toFixed(1)}" transform="rotate(-90 46 46)"></circle><text x="46" y="52" text-anchor="middle" font-size="18" font-weight="600" style="fill:var(--n-ink)"><tspan data-count="${pct}" data-suffix="%">${pct}%</tspan></text></svg>
        <div><h1>${done.length ? `Welcome back${first ? ', ' + h(first) : ''}` : `Let’s get ${h(me.data.business?.legal_name || 'your business')} set up`}</h1>
          <p class="lead">${ready && !tasks.length ? 'Everything is in place. Review your application and submit it.' : `${tasks.length} ${tasks.length === 1 ? 'thing' : 'things'} left before we can review your application.`}</p></div>
      </div>
      ${note ? `<div class="note"><b>Note from Nexwik:</b> ${h(note)}</div>` : ''}
      ${journeyGuideHtml()}
      <h2 class="cap">To do</h2>
      <div class="tasks">
        ${tasks.map((t, i) => `<div class="task ${t.urgent ? 'urgent' : ''}" style="--i:${i}"><span class="num">${i + 1}</span><div class="tx"><b>${h(t.title)}</b><span>${h(t.detail)}</span></div>
          <button type="button" class="${i === 0 ? 'primary' : ''}" data-go="${t.step}" data-part="${t.part}">${h(t.action)}</button></div>`).join('')}
        <div class="task ${ready ? '' : 'locked'}" style="--i:${tasks.length}"><span class="num">${ready ? tasks.length + 1 : ICON.lock}</span><div class="tx"><b>Review and submit</b><span>${ready ? 'Check your details one last time and send your application to Nexwik.' : 'Opens when the items above are done.'}</span></div>
          ${ready ? `<button type="button" class="${tasks.length ? '' : 'primary'}" data-go="submit" data-part="0">Review</button>` : ''}</div>
      </div>
      ${done.length ? `<h2 class="cap">Done</h2><div class="chips">${done.map((k, i) => `<button type="button" class="chip" style="--i:${i}" data-go="${k}" data-part="0">${ICON.check}${h(me.steps.find((s) => s.key === k).label)}</button>`).join('')}</div>
      <p class="small muted">Need to change something you already filled in? Tap a finished section.</p>` : ''}
    </main>
    <aside>
      <section><h2>What happens next</h2><ol><li>You submit your application</li><li>Nexwik reviews it and emails you if anything needs changing</li><li>Your authorised signatory signs the agreement with Aadhaar eSign</li></ol></section>
      ${S.config.site?.supportEmail ? `<section><h2>Stuck?</h2><p>Write to us and we will help you finish.</p><p><a href="mailto:${h(S.config.site.supportEmail)}">${h(S.config.site.supportEmail)}</a></p></section>` : ''}
    </aside>
  </div>`;
  $('#staffexit') && ($('#staffexit').onclick = async () => { await api('POST', '/api/auth/logout').catch(() => {}); location.href = '/admin?app=' + encodeURIComponent(me.id); });
  $$('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go, +b.dataset.part || 0)));
  window.nxCountUp && window.nxCountUp($('#root'));
}

function statusBanner() {
  const me = S.me;
  if (me.status === 'changes_requested') {
    const rejected = me.docs.filter((d) => d.review_status === 'rejected');
    return `<div class="banner err"><b>Nexwik has asked for changes.</b> ${h(me.data.review?.changes_note || '')}
      ${rejected.length ? `<div class="small" style="margin-top:6px">Documents to re-upload: ${rejected.map((d) => `${h(slotLabel(d.slot))} (${h(d.review_note)})`).join('; ')}</div>` : ''}</div>`;
  }
  if (me.status === 'submitted' && S.step !== 'submit') return `<div class="banner warn">Your application is under review. You can view your details but not change them.</div>`;
  return '';
}
const slotLabel = (slot) => S.me.slots.find((s) => s.slot === slot)?.label || slot;

function stepHeader(title, intro) {
  return `<header><h2>${h(title)}</h2>${intro ? `<p class="muted">${intro}</p>` : ''}</header>`;
}

function missingBox(key) {
  const m = S.me.missing[key] || [];
  if (!m.length) return '';
  return `<div class="banner info small" data-missing="${key}"><b>Still needed:</b> ${m.map(h).join(' · ')}</div>`;
}

function checksBox(section, title = 'Automatic checks') {
  const list = S.me.checks.filter((c) => c.section === section);
  if (!list.length) return '';
  return `<div class="card section" data-checks="${section}"><h3>${h(title)}</h3><ul class="checks">${list.map(checkLi).join('')}</ul></div>`;
}
const checkLi = (c) => `<li class="${c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'unk'}"><span class="ic">${c.ok === true ? '✓' : c.ok === false ? '✕' : '?'}</span><span><b>${h(c.label)}</b><br><span class="muted">${h(c.detail || '')}</span></span></li>`;

const val = (o, k) => h(o?.[k] ?? '');
const srcNote = (o, k) => (o?._source?.[k] ? `<div class="src">Filled from ${h(o._source[k])}. Please check.</div>` : '');
// Plain-language problems with a field, shown right under it (from the automatic checks).
const fieldIssues = (match) => S.me.checks.filter((c) => c.ok === false && c.fix && match(c.fix))
  .map((c) => `<div class="issue">${h(c.detail)}</div>`).join('');
const sectionOf = (o) => (o === S.me.data.business ? 'business' : o === S.me.data.bank ? 'bank' : null);
const input = (o, k, label, attrs = '') => `<div class="field"><label>${label}</label><input type="text" name="${k}" value="${val(o, k)}" ${attrs}>${srcNote(o, k)}${fieldIssues((f) => f.type === 'field' && f.section === sectionOf(o) && f.key === k)}</div>`;
const letterhead = () => (S.me.entity.group === 'company' || S.me.entity.group === 'llp' ? 'company' : S.me.entity.group === 'partnership' ? 'firm' : 'business');

// ================================================================== steps
const STEP_VIEWS = {
  business() {
    const b = S.me.data.business || {};
    const e = S.me.entity;
    const tech = b.contact_tech || {}, comp = b.contact_compliance || {};
    const prop = e.group === 'proprietorship';
    return partsView([
      { title: 'Identity', heading: 'Who is your business?', intro: 'Enter the numbers exactly as they appear on your PAN card and registration certificates.', html: `
        <div class="grid">
          ${input(b, 'legal_name', prop ? 'Your name, as on your PAN card' : 'Legal name, as on the PAN card', 'required')}
          ${input(b, 'trade_name', 'Trade or brand name <span class="opt">(if different)</span>')}
          ${input(b, 'pan', prop ? 'Your PAN' : 'Business PAN', 'maxlength="10" style="text-transform:uppercase" placeholder="e.g. AAACS1234K"')}
          ${e.regLabel ? input(b, 'reg_no', e.regLabel, `maxlength="21" style="text-transform:uppercase" placeholder="${e.regLabel === 'CIN' ? 'e.g. U12345DL2020PTC123456' : 'e.g. AAA-1234'}"`) : ''}
          ${input(b, 'gstin', 'GSTIN' + (prop ? ' <span class="opt">(if registered)</span>' : ''), 'maxlength="15" style="text-transform:uppercase" placeholder="15 characters, e.g. 07AAACS1234K1Z5"')}
        </div>` },
      { title: 'Address', heading: 'Where is your business?', intro: 'Your registered office address, as on your registration documents.', html: `
        <div class="field"><label>${prop ? 'Business address' : 'Registered office address'}</label><textarea name="address" rows="3">${val(b, 'address')}</textarea>${srcNote(b, 'address')}${fieldIssues((f) => f.type === 'field' && f.section === 'business' && f.key === 'address')}</div>
        <div class="grid">
          ${input(b, 'website', 'Website or app link <span class="opt">(optional)</span>')}
          ${input(b, 'maps_link', 'Google Maps listing <span class="opt">(optional)</span>')}
        </div>` },
      { title: 'Business profile', heading: 'What does your business do?', intro: 'Rough figures are fine. They help us set up the right limits for you.', html: `
        <div class="grid">
          ${input(b, 'nature', 'Nature of business', 'placeholder="e.g. Utility bill payments, recharges"')}
          ${input(b, 'years', 'Years in operation', 'inputmode="numeric"')}
        </div>
        <div class="field"><label>What you do, in a sentence or two</label><textarea name="description" rows="3">${val(b, 'description')}</textarea></div>
        <div class="grid">
          ${input(b, 'turnover', 'Average monthly turnover (₹)', 'inputmode="numeric"')}
          ${input(b, 'monthly_volume', 'Transactions per month', 'inputmode="numeric"')}
        </div>
        <div class="grid3">
          ${input(b, 'ticket_avg', 'Average amount (₹)', 'inputmode="numeric"')}
          ${input(b, 'ticket_min', 'Smallest (₹)', 'inputmode="numeric"')}
          ${input(b, 'ticket_max', 'Largest (₹)', 'inputmode="numeric"')}
        </div>` },
      { title: 'Contacts', heading: 'Who should we contact?', intro: 'Optional, but it helps us reach the right person quickly.', html: `
        <p class="grp">Technical contact</p>
        <div class="grid3">
          <div class="field"><label>Name</label><input type="text" name="contact_tech.name" value="${h(tech.name || '')}"></div>
          <div class="field"><label>Mobile</label><input type="tel" name="contact_tech.mobile" value="${h(tech.mobile || '')}"></div>
          <div class="field"><label>Email</label><input type="email" name="contact_tech.email" value="${h(tech.email || '')}"></div>
        </div>
        <p class="grp">Compliance or grievance officer</p>
        <div class="grid3">
          <div class="field"><label>Name</label><input type="text" name="contact_compliance.name" value="${h(comp.name || '')}"></div>
          <div class="field"><label>Mobile</label><input type="tel" name="contact_compliance.mobile" value="${h(comp.mobile || '')}"></div>
          <div class="field"><label>Email</label><input type="email" name="contact_compliance.email" value="${h(comp.email || '')}"></div>
        </div>` },
    ], '<form id="f-business" data-nosubmit>', '</form>');
  },

  documents() {
    const groups = docGroups();
    const intro = { Registration: 'Upload each as a PDF or a clear photo (JPG/PNG), up to 10 MB. Matching details can prefill blank fields; please review them. Nexwik will review the documents manually.', 'Company records': 'Upload each as a PDF or a clear photo (JPG/PNG), up to 10 MB. Matching details can prefill blank fields; please review them.', 'Your office': 'At least 2 photos, outside and inside, as JPG or PNG. Location data is not checked automatically.' };
    return partsView(groups.map((g) => ({ title: g.title, heading: g.heading, intro: intro[g.title], html: `<div class="slots">${g.slots.map((s) => slotHtml(s)).join('')}</div>` })));
  },

  bank() {
    const b = S.me.data.bank || {};
    const slots = S.me.slots.filter((s) => s.section === 'bank' && !s.bank);
    return partsView([
      { title: 'Upload', heading: 'Add your current account', intro: 'Upload a cancelled cheque <b>or</b> a bank statement for the account. One is enough; enter the account details below.', html: `
        <div class="slots">${slots.map((s) => (s.slot === 'statement'
          ? slotHtml({ ...s, label: `Bank statement, last ${S.me.statementMonths} months`, hint: '' })
            + `<details class="pw-under-slot"><summary>The statement PDF has a password</summary><div class="field"><label>PDF password</label><input type="password" form="f-bank" name="statement_password" value="${val(b, 'statement_password')}" autocomplete="off"></div></details>`
          : slotHtml({ ...s, label: 'Cancelled cheque', hint: '' }))).join('')}</div>` },
      { title: 'Details', heading: 'Enter the account details', intro: 'Use the details shown on your bank document. Current accounts only: savings accounts are not accepted.', html: `
        <form id="f-bank" data-nosubmit>
          <div class="grid">
            ${input(b, 'holder', 'Account holder name, as per bank')}
            ${input(b, 'account', 'Account number', 'inputmode="numeric"')}
            ${input(b, 'ifsc', 'IFSC', 'maxlength="11" style="text-transform:uppercase"')}
            ${input(b, 'bank_name', 'Bank name')}
            ${input(b, 'branch', 'Branch')}
            ${input(b, 'cheque_no', 'Cancelled cheque number <span class="opt">(if you uploaded one)</span>')}
          </div>
          <label class="check consent"><input type="checkbox" name="consent" ${b.consent_at ? 'checked' : ''}> <span>${CONSENT_TEXT}</span></label>
        </form>` },
      { title: 'More accounts', heading: 'Fund from more than one account?', intro: 'Optional. You can add up to 10 more current accounts in the business’s name. Skip this if you use only one.', html: extraBanksHtml() },
    ]);
  },

  kyc() {
    const me = S.me;
    const role = me.personRole;
    const group = me.entity.group;
    const persons = me.data.persons || [];
    const tools = editable() && group !== 'proprietorship'
      ? `<div class="kyc-tools"><button type="button" id="add">+ Add ${isFirm() ? 'a person' : role.toLowerCase()}</button></div>` : '';
    if (!persons.length) {
      return partsView([{ title: 'People', heading: `Add each ${role.toLowerCase()}`, intro: `Enter each ${role.toLowerCase()} manually. Upload the supporting documents for Nexwik to review.`, html: tools }]);
    }
    const intro = group === 'proprietorship'
      ? 'Upload your PAN, masked Aadhaar and a passport-size photo, then enter your details below.'
      : `Upload their PAN and masked Aadhaar, then enter their details below.${isFirm() ? ' Also mark anyone who owns more than 10% of the business.' : ''}`;
    const nice = (n) => (n && n === n.toUpperCase() ? n.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : n);
    return partsView(persons.map((p, i) => ({
      title: p.name ? nice(p.name).split(/\s+/)[0] : `Person ${i + 1}`,
      heading: nice(p.name) || `${role} ${i + 1}`,
      intro,
      html: `<div id="persons-${i}">${personHtml(p, i)}</div>${i === persons.length - 1 ? tools : ''}`,
    })));
  },

  usecases() {
    const uc = S.me.data.use_cases || {};
    return partsView([{ title: 'Use cases', heading: 'How will you use Nexwik?', intro: 'Tick everything that applies. You can add more later.', html: `
      <form id="f-uc" class="uc" data-nosubmit>${useCaseInputs(uc)}</form>
      <p class="small muted">Higher-risk uses such as money transfer (DMT), AEPS settlements, wallet loads and payouts to unverified people need extra checks. Real-money gaming, betting and other prohibited activities are never allowed.</p>` }]);
  },

  declarations() {
    const me = S.me;
    const gaps = ['business', 'bank', 'kyc', 'usecases'].filter((k) => me.missing[k].length);
    const acks = me.acknowledgements, saved = me.data.acks || {};
    const forms = me.slots.filter((s) => s.section === 'declarations');
    const warn = gaps.length ? `<div class="banner warn small">Finish ${gaps.map((k) => me.steps.find((s) => s.key === k).label).join(', ')} first, otherwise these forms will have blanks.</div>` : '';
    return partsView([
      ...forms.map((s, i) => ({
        title: `Form ${i + 1}`, heading: s.label,
        intro: 'Download the filled-in form (PDF, or Word to print on your letterhead), sign and stamp it, then upload a scan of all pages as one PDF.',
        html: (i === 0 ? warn + letterheadCallout() : '') + `<div class="slots">${slotHtml({ ...s, hint: '' }, formDownload(s))}</div>`,
      })),
      { title: 'Undertakings', heading: 'Your undertakings', intro: 'Please read and tick each one.', html: `<form class="acks" id="f-acks" data-nosubmit>${acks.map((a) => `<label class="check"><input type="checkbox" name="${a.key}" ${saved[a.key] ? 'checked' : ''}> <span>${h(a.label)}</span></label>`).join('')}</form>` },
    ]);
  },

  submit() {
    const me = S.me;
    if (me.status === 'submitted') return stepHeader('Review & submit') + `<div class="banner warn"><b>Submitted on ${new Date(me.data.submitted_at).toLocaleString()}.</b> Nexwik is reviewing your application. We’ll prepare your agreement once everything is verified.</div>` + allChecks();
    if (['approved', 'esign_sent', 'signed'].includes(me.status)) return stepHeader('Review & submit') + `<div class="banner ok">Approved. Go to the Agreement step.</div>`;
    const groups = fixGroups();
    const open = me.steps.filter((s) => me.missing[s.key]?.length);
    return stepHeader('Review & submit', groups.length ? 'Fix the items below right here, then submit. You don’t need to go back through the steps.' : 'Everything required is in place. Submit your application for Nexwik’s review.')
      + (groups.length ? groups.map(fixGroupHtml).join('') : `<div class="banner ok">Everything required is in place and all automatic checks passed.</div>`)
      + allChecks()
      + confirmCardHtml()
      + `<label class="check accuracy-ack"><input type="checkbox" id="accuracy"> <span><b>I confirm the details are correct.</b> ${h(me.accuracyAck)}</span></label>
      <div class="actions submit-row"><span class="small muted" id="submit-status">${open.length ? `Fix the ${groups.length > 1 ? `${groups.length} sections` : 'section'} marked above, then tick the confirmation.` : 'Tick the confirmation above to submit.'}</span><button class="primary" id="submit" data-open="${open.length}">Submit for review</button></div>`;
  },

  agreement() {
    const me = S.me;
    const sig = (me.data.persons || []).find((p) => p.is_signatory) || (me.data.persons || [])[0] || {};
    const es = me.data.esign || {};
    const intro = 'Your agreement contains the e-stamp paper, the Master Services Agreement with Schedules A and B, your signed Annexures 1–4, and every document you uploaded.';
    if (me.status === 'signed') {
      return stepHeader('Agreement') + `<div class="banner ok"><b>Signed by all parties on ${new Date(me.data.agreement.signed_at).toLocaleString()}.</b> Your services will be activated after final checks.</div>
        <p><a class="btn primary" href="/api/agreement/signed?download=1">Download signed agreement (PDF)</a></p>
        <iframe class="preview" src="/api/agreement/signed"></iframe>`;
    }
    if (me.status === 'esign_sent') {
      const mine = (es.signers || []).find((x) => x.role === 'Customer') || {};
      return stepHeader('Agreement', intro) + `
        ${mine.problem ? `<div class="banner err"><b>Your signature did not go through.</b> ${h(mine.problem)}. The name, year of birth, gender and last 4 digits on your Aadhaar must match the signatory details we have on record. Nexwik will check the details and send you a new signing link.</div>` : ''}
        ${mine.problem ? '' : `<div class="banner info"><b>Your agreement is ready to sign with Aadhaar eSign.</b> We emailed the signing link to <b>${h(mine.email || sig.email)}</b>. Only the authorised signatory, <b>${h(sig.name)}</b>, can sign: their Aadhaar details are checked against the details on record.</div>`}
        <div class="card section">
          <h3>Signatures</h3>
          <ul class="checks">${(es.signers || []).map((x) => `<li class="${x.signed ? 'ok' : x.problem ? 'bad' : 'unk'}"><span class="ic">${x.signed ? '✓' : x.problem ? '!' : '…'}</span><span><b>${h(x.name)}</b> — ${h(x.role === 'Customer' ? me.data.business.legal_name : 'Nexwik Private Limited')}<br><span class="muted">${x.signed ? 'Signed' : x.problem ? 'Not signed — Nexwik will send a new link' : 'Waiting for signature'}</span></span></li>`).join('')}</ul>
          ${mine.signUrl && !mine.signed && !mine.problem ? `<div class="actions" style="justify-content:flex-start"><a class="btn primary" href="${h(mine.signUrl)}" target="_blank" rel="noopener">Sign now with Aadhaar eSign</a></div>` : ''}
        </div>
        <p><a class="btn" href="/api/agreement/draft?download=1">Download agreement for review (PDF)</a></p>
        <iframe class="preview" src="/api/agreement/draft"></iframe>`;
    }
    return stepHeader('Agreement', intro) + `
      <div class="banner ok"><b>Your application is approved.</b> Nexwik is preparing the final agreement on e-stamp paper. When it is ready, the authorised signatory, <b>${h(sig.name)}</b>, will receive an email at <b>${h(sig.email)}</b> to sign it with Aadhaar eSign.</div>
      <p><a class="btn" href="/api/agreement/draft?download=1">Download agreement for review (PDF)</a></p>
      <iframe class="preview" src="/api/agreement/draft"></iframe>`;
  },
};

const CONSENT_TEXT = 'We confirm that we will fund our Nexwik balance only from the bank account(s) we register here. Funds received from any other account are third-party funds: we will have no claim over them, and Nexwik may hold them, return them to the source or deal with them as an authority directs (Clause 6 of the Agreement).';

function letterheadCallout() {
  return `<div class="callout"><div class="ic">!</div><div>
    <b>Print every form on your ${letterhead()} letterhead.</b> Then have it <span class="mark">duly signed by the authorised signatory and stamped with the ${letterhead()} seal</span> before you scan and upload it.
    <div class="small" style="margin-top:4px">Copies on plain paper, or without signature and stamp, will be rejected.</div></div></div>`;
}
const formDownload = () => `<div class="banner warn small">Official declaration templates are not configured for download. Contact Nexwik for the current form, then sign and upload it here.</div>`;

// Board resolution (companies): when and where the board met. Filled into Annexure 3.
const ymd = (d) => { const m = String(d || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const boardFields = () => {
  const bd = S.me.data.board || {};
  return `<div class="board-fields"><div class="grid">
    <div class="field"><label>Date of the board meeting that passed this resolution</label><input type="date" data-board="date" value="${ymd(bd.date)}" max="${new Date().toISOString().slice(0, 10)}"></div>
    <div class="field"><label>Place of the meeting (city)</label><input type="text" data-board="place" value="${h(bd.place || '')}" placeholder="e.g. New Delhi"></div>
  </div><p class="small muted" style="margin-top:-4px">Filled into the resolution. Enter these before downloading Annexure 3.</p></div>`;
};
document.addEventListener('change', async (e) => {
  const el = e.target.closest('[data-board]');
  if (!el) return;
  const root = el.closest('.board-fields');
  const d = $('[data-board="date"]', root).value, place = $('[data-board="place"]', root).value.trim();
  try { S.me = await api('PUT', '/api/section/board', { date: d ? d.split('-').reverse().join('/') : '', place }); toast('Saved'); } catch (err) { toast(err.message, true); }
});
// Annexure 3 needs the meeting details: say so instead of downloading an error page.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-form="ann3"]');
  if (!a || S.me?.entity.group !== 'company') return;
  const bd = S.me.data.board || {};
  if (!bd.date || !bd.place) { e.preventDefault(); toast('Enter the date and place of the board meeting first (just above the download button).', true); }
});

function useCaseInputs(uc) {
  return S.me.useCases.map((u) => `<label class="check"><input type="checkbox" name="${u.key}" ${uc[u.key] ? 'checked' : ''}> ${h(u.label)}</label>`).join('')
    + `<div class="field" style="margin-left:26px;max-width:480px"><input type="text" name="other_text" placeholder="Describe the other use case" value="${h(uc.other_text || '')}"></div>`;
}

function allChecks() {
  const list = S.me.checks;
  if (!list.length) return '';
  const bad = list.filter((c) => c.ok === false).length;
  return `<div class="card section"><h3>Automatic checks ${bad ? `<span class="badge err">${bad} to look at</span>` : '<span class="badge ok">all passed</span>'}</h3><ul class="checks">${list.map(checkLi).join('')}</ul></div>`;
}

// ================================================================== KYC person cards
function personHtml(p, i) {
  const group = S.me.entity.group;
  const slots = S.me.slots.filter((s) => s.person === p.id);
  const pin = (k, label, attrs = '') => `<div class="field"><label>${label}</label><input type="text" name="${k}" value="${h(p[k] ?? '')}" ${attrs}>${srcNote(p, k)}${fieldIssues((f) => f.type === 'person' && f.person === p.id && f.key === k)}</div>`;
  return `<div class="person" data-i="${i}" data-id="${h(p.id)}">
    <div class="person-head"><h3>${h(p.name || 'New person')}</h3>
      ${p.source ? `<span class="badge info">${h(p.source)}</span>` : ''}
      ${p.aadhaar4 ? `<span class="badge ok">Aadhaar XXXX XXXX ${h(p.aadhaar4)}</span>` : ''}
      ${editable() && group !== 'proprietorship' ? `<button class="danger small" data-remove="${i}">Remove</button>` : ''}</div>
    <div class="step-tag">1 · Upload documents</div>
    ${slots.length ? `<div class="docs2">${slots.map((s) => slotHtml({ ...s, label: s.label.split(' — ')[0] })).join('')}</div>` : '<p class="small muted">Saving…</p>'}
    <div class="step-tag">2 · Enter the details</div>
    <div class="grid3">
      ${pin('name', 'Full name (as on PAN)')}
      ${pin('designation', 'Designation')}
      ${isFirm() ? pin('din', 'DIN / DPIN', 'inputmode="numeric"') : pin('dob', 'Date of birth')}
      ${pin('pan', 'PAN', 'maxlength="10" style="text-transform:uppercase"')}
      ${isFirm() ? pin('dob', 'Date of birth') : ''}
      <div class="field"><label>Mobile</label><input type="tel" name="mobile" value="${h(p.mobile)}"></div>
      <div class="field"><label>Email</label><input type="email" name="email" value="${h(p.email)}"></div>
    </div>
    <div class="flags">
      ${group !== 'proprietorship' ? `<label class="check"><input type="radio" name="signatory" value="${i}" ${p.is_signatory ? 'checked' : ''}> Authorised signatory</label>` : ''}
      ${group !== 'proprietorship' ? `<label class="check"><input type="checkbox" name="is_ubo" ${p.is_ubo ? 'checked' : ''}> Beneficial owner (more than 10%)</label>
      <label class="check">Stake % <input type="number" name="ubo_pct" value="${h(p.ubo_pct)}" style="width:90px;padding:4px 8px" min="0" max="100" step="0.01"></label>` : ''}
    </div>
    <input type="hidden" name="role" value="${h(p.role)}"><input type="hidden" name="source" value="${h(p.source || '')}"><input type="hidden" name="aadhaar4" value="${h(p.aadhaar4 || '')}">
  </div>`;
}

function collectPersons(root = document) {
  return $$('.person', root).map((el) => {
    const f = {};
    for (const inp of $$('input', el)) {
      if (!inp.name || inp.type === 'file' || inp.dataset.pw !== undefined) continue;
      if (inp.name === 'signatory') f.is_signatory = inp.checked;
      else if (inp.type === 'checkbox') f[inp.name] = inp.checked;
      else f[inp.name] = inp.value;
    }
    if (S.me.entity.group === 'proprietorship') f.is_signatory = true;
    return { id: el.dataset.id, ...f };
  });
}

// ================================================================== review page: fix in place
const FIELD_LABELS = () => ({
  business: { legal_name: 'Legal name (as on PAN)', pan: 'PAN', reg_no: S.me.entity.regLabel || 'Registration number', gstin: 'GSTIN', address: 'Registered office address', nature: 'Nature of business', years: 'Years in operation', turnover: 'Average monthly turnover (₹)' },
  bank: { holder: 'Account holder name', account: 'Account number', ifsc: 'IFSC' },
  person: { name: 'Full name (as on PAN)', pan: 'PAN', din: 'DIN / DPIN', dob: 'Date of birth', email: 'Email', mobile: 'Mobile (10 digits)' },
});

// Review page: every key detail, whether read from a document or typed, editable in place, followed by
// the merchant's confirmation that it is all correct.
function confirmCardHtml() {
  const me = S.me, d = me.data, L = FIELD_LABELS();
  const tag = (o, k) => (o?._source?.[k] ? `<span class="badge info">Read from ${h(o._source[k])}</span>` : (o?.[k] ? '<span class="badge">Entered by you</span>' : ''));
  const field = (lab, attrs, v, badge) => `<div class="field"><label>${h(lab)} ${badge}</label><input type="text" ${attrs} value="${h(v ?? '')}"></div>`;
  const biz = ['legal_name', 'pan', ...(me.entity.regLabel ? ['reg_no'] : []), 'gstin']
    .map((k) => field(L.business[k], `data-fix="business" name="${k}"`, d.business?.[k], tag(d.business, k))).join('');
  const bank = ['holder', 'account', 'ifsc'].map((k) => field(L.bank[k], `data-fix="bank" name="${k}"`, d.bank?.[k], tag(d.bank, k))).join('');
  const people = (d.persons || []).map((p) => `<div class="confirm-person"><div class="grp">${h(p.name || 'Person')} · ${h(p.designation || p.role || '')}</div><div class="grid3">${
    ['name', 'pan', ...(isFirm() ? ['din'] : []), 'dob'].map((k) => field(L.person[k], `data-fix="person" data-person="${h(p.id)}" name="${k}"`, p[k], tag(p, k))).join('')}</div></div>`).join('');
  return `<div class="fixgroup confirm" data-group="confirm">
    <h3>Check the details you entered</h3>
    <div class="body">
      <p class="small muted" style="margin-top:0">Compare each detail with your original documents and correct it here if needed. Automatic document reading is not available yet.</p>
      <div class="grp">Business</div><div class="grid3">${biz}</div>
      <div class="grp">Bank account${(d.extra_banks || []).length ? ' 1' : ''}</div><div class="grid3">${bank}</div>
      ${(d.extra_banks || []).map((x, i) => `<div class="grp">Bank account ${i + 2}</div><div class="grid3">${['holder', 'account', 'ifsc'].map((k) => field(L.bank[k], `data-fix="xbank" data-bank="${h(x.id)}" name="${k}"`, x[k], tag(x, k))).join('')}</div>`).join('')}
      ${people ? `<div class="grp">${h(me.personRole || 'People')}s</div>${people}` : ''}
      <div class="actions" style="margin-top:4px;margin-bottom:10px"><button class="primary" data-savegroup="confirm">Save changes</button></div>
    </div></div>`;
}

// Missing items and failed checks, grouped by the step they belong to, one row per thing to fix.
function fixGroups() {
  const me = S.me;
  const rows = [];
  const keyOf = (f) => [f.type, f.section, f.key, f.person, f.slot].join('|');
  const add = (step, f, why) => {
    const k = keyOf(f);
    const existing = rows.find((r) => r.k === k);
    if (existing) { if (!existing.why.includes(why)) existing.why.push(why); return; }
    rows.push({ k, step, ...f, why: [why] });
  };
  for (const f of me.fixes || []) add(f.step, f, f.label);
  for (const c of me.checks) {
    if (c.ok !== false || !c.fix) continue;
    const step = c.fix.type === 'person' ? 'kyc' : c.fix.section;
    add(step, c.fix, c.detail);
  }
  return me.steps.filter((s) => rows.some((r) => r.step === s.key)).map((s) => ({ step: s, rows: rows.filter((r) => r.step === s.key) }));
}

function fixRowHtml(r) {
  const me = S.me;
  const why = `<div class="why">${r.why.map(h).join(' · ')}</div>`;
  const labels = FIELD_LABELS();
  if (r.type === 'field') {
    const v = me.data[r.section]?.[r.key] ?? '';
    const lab = labels[r.section]?.[r.key] || r.key;
    const ctl = r.key === 'address' ? `<textarea data-fix="${r.section}" name="${r.key}">${h(v)}</textarea>` : `<input type="text" data-fix="${r.section}" name="${r.key}" value="${h(v)}">`;
    return `<div class="fixrow field"><label>${h(lab)}</label>${ctl}${why}</div>`;
  }
  if (r.type === 'person') {
    const p = (me.data.persons || []).find((x) => x.id === r.person) || {};
    return `<div class="fixrow field"><label>${h(p.name || 'Person')}: ${h(labels.person[r.key] || r.key)}</label><input type="text" data-fix="person" data-person="${h(r.person)}" name="${r.key}" value="${h(p[r.key] ?? '')}">${why}</div>`;
  }
  if (r.type === 'xbank') {
    const list = me.data.extra_banks || [];
    const i = list.findIndex((x) => x.id === r.bank);
    if (i < 0) return '';
    return `<div class="fixrow field"><label>Bank account ${i + 2}: ${h(labels.bank[r.key] || r.key)}</label><input type="text" data-fix="xbank" data-bank="${h(r.bank)}" name="${r.key}" value="${h(list[i][r.key] ?? '')}">${why}</div>`;
  }
  if (r.type === 'slot') {
    const s = me.slots.find((x) => x.slot === r.slot);
    if (!s) return '';
    return `<div class="fixrow">${slotHtml(s, s.section === 'declarations' ? formDownload(s) : '')}</div>`;
  }
  if (r.type === 'consent') return `<div class="fixrow"><label class="check"><input type="checkbox" data-fix="bank" name="consent"> <span>${CONSENT_TEXT}</span></label></div>`;
  if (r.type === 'signatory') {
    return `<div class="fixrow field"><label>Who signs the agreement?</label><select data-fix="signatory"><option value="">Choose…</option>${(me.data.persons || []).map((p) => `<option value="${h(p.id)}">${h(p.name)} (${h(p.designation || p.role)})</option>`).join('')}</select>${why}</div>`;
  }
  if (r.type === 'usecases') return `<div class="fixrow" data-ucfix>${useCaseInputs(me.data.use_cases || {}).replace(/<input /g, '<input data-fix="usecases" ')}${why}</div>`;
  if (r.type === 'ack') {
    const a = me.acknowledgements.find((x) => x.key === r.key);
    return `<div class="fixrow"><label class="check"><input type="checkbox" data-fix="acks" name="${r.key}"> <span>${h(a?.label || r.label)}</span></label></div>`;
  }
  return `<div class="fixrow"><p>${r.why.map(h).join(' · ')}</p></div>`;
}

function fixGroupHtml(g) {
  const rows = g.rows.filter((r, i, arr) => r.type !== 'usecases' || arr.findIndex((x) => x.type === 'usecases') === i);
  const savable = rows.some((r) => ['field', 'person', 'consent', 'signatory', 'usecases', 'ack'].includes(r.type));
  const hasDecl = rows.some((r) => r.type === 'slot' && r.step === 'declarations');
  return `<div class="fixgroup" data-group="${g.step.key}">
    <h3>${h(g.step.label)} <span class="badge err">${rows.length} to fix</span><span class="spacer"></span><button class="small" data-goto="${g.step.key}">Open full step</button></h3>
    <div class="body">${hasDecl ? letterheadCallout() : ''}${rows.map(fixRowHtml).join('')}
      ${savable ? `<div class="actions" style="margin-top:4px;margin-bottom:10px"><button class="primary" data-savegroup="${g.step.key}">Save fixes</button></div>` : ''}</div>
  </div>`;
}

async function saveFixGroup(groupEl) {
  const me = S.me;
  const by = (sel) => $$(`[data-fix="${sel}"]`, groupEl);
  const calls = [];
  for (const section of ['business', 'bank']) {
    const els = by(section);
    if (!els.length) continue;
    const body = {};
    for (const el of els) body[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    calls.push(['PUT', `/api/section/${section}`, body]);
  }
  const xEls = by('xbank');
  if (xEls.length) {
    const list = (me.data.extra_banks || []).map((x) => ({ ...x }));
    for (const el of xEls) { const x = list.find((b) => b.id === el.dataset.bank); if (x) x[el.name] = el.value; }
    calls.push(['PUT', '/api/section/extra_banks', { extra_banks: list }]);
  }
  const personEls = by('person'), sig = by('signatory')[0];
  if (personEls.length || (sig && sig.value)) {
    const persons = (me.data.persons || []).map((p) => ({ ...p }));
    for (const el of personEls) { const p = persons.find((x) => x.id === el.dataset.person); if (p) p[el.name] = el.value; }
    if (sig && sig.value) persons.forEach((p) => { p.is_signatory = p.id === sig.value; });
    calls.push(['PUT', '/api/section/persons', { persons }]);
  }
  const uc = by('usecases');
  if (uc.length) {
    const body = {};
    for (const el of uc) body[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    calls.push(['PUT', '/api/section/use_cases', body]);
  }
  const acks = by('acks');
  if (acks.length) {
    const body = { ...Object.fromEntries(Object.keys(me.data.acks || {}).map((k) => [k, true])) };
    for (const el of acks) body[el.name] = el.checked;
    calls.push(['PUT', '/api/section/acks', body]);
  }
  try {
    for (const [m, u, b] of calls) S.me = await api(m, u, b);
    toast('Saved');
    renderApp();
  } catch (e) { toast(e.message, true); }
}

// ================================================================== upload slots
function parsedSummary(d) {
  if (d.parse_status === 'pending') return `<span class="badge info"><span class="spin"></span> Reading…</span>`;
  if (d.parse_status === 'password') return `<span class="badge warn">Password needed</span>`;
  if (d.parse_status === 'failed') return `<span class="badge warn">Couldn’t read automatically — we’ll verify manually</span>`;
  const f = d.parsed?.fields || {};
  const kv = [];
  const add = (k, v) => v && kv.push(`${k}: <b>${h(v)}</b>`);
  add('PAN', f.pan); add('GSTIN', f.gstin); add('CIN', f.cin); add('LLPIN', f.llpin); add('Name', f.legal_name || f.name); add('DOB', f.dob);
  add('Account', f.account); add('IFSC', f.ifsc); add('Bank', f.bank); add('Holder', f.holder);
  if (f.directors?.length) kv.push(`Directors: <b>${f.directors.map((x) => h(x.name || 'name unreadable') + ' — ' + h(x.designation || 'Director') + ', DIN ' + h(x.din)).join('; ')}</b>`);
  if (f.people?.length) kv.push(`People: <b>${f.people.map((x) => h(x.name)).join(', ')}</b>`);
  if (f.holders?.length) kv.push(`Shareholders: <b>${f.holders.map((x) => h(x.name) + ' ' + x.percent + '%').join(', ')}</b>`);
  if (f.last4) kv.push(`Aadhaar: <b>XXXX XXXX ${h(f.last4)}</b> (masked)`);
  if ('geotagged' in f) kv.push(f.geotagged ? `Location: <a href="https://maps.google.com/?q=${f.lat},${f.lng}" target="_blank" rel="noopener">${f.lat}, ${f.lng}</a>` : 'No GPS location in photo');
  const hasText = Boolean(d.parsed?.text);
  const badge = kv.length || hasText ? '<span class="badge ok">Text extracted</span>' : '<span class="badge">Stored</span>';
  const pageInfo = d.parsed?.pageCount ? `<span class="small muted">${d.parsed.pageCount} page${d.parsed.pageCount === 1 ? '' : 's'}</span>` : '';
  return badge + pageInfo + (kv.length ? `<div class="kv">${kv.join(' · ')}</div>` : '');
}

function extractedTextDetails(d) {
  const text = d.parsed?.text;
  if (!text) return '';
  const truncationNote = d.parsed?.truncated ? '<p class="small muted">Text extraction was limited for this document. The complete original file is retained for review.</p>' : '';
  return `<details class="read extracted"><summary>View extracted text</summary>${truncationNote}<pre class="extracted-text">${h(text)}</pre></details>`;
}

// Further registered bank accounts on the Bank step: each with its cheque, statement and details.
const MAX_EXTRA_BANKS = 10;
function extraBanksHtml() {
  const list = S.me.data.extra_banks || [];
  const xin = (bk, k, label, attrs = '') => `<div class="field"><label>${label}</label><input type="text" data-xbank="${h(bk.id)}" name="${k}" value="${val(bk, k)}" ${attrs}>${srcNote(bk, k)}${fieldIssues((f) => f.type === 'xbank' && f.bank === bk.id && f.key === k)}</div>`;
  return list.map((bk, i) => `<div class="card section xbank" data-bank="${h(bk.id)}">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">Bank account ${i + 2}</h3><span style="flex:1"></span>
        ${editable() ? `<button type="button" class="small" data-xremove="${h(bk.id)}">Remove this account</button>` : ''}</div>
      ${S.me.slots.filter((s) => s.bank === bk.id).map((s) => (s.key === 'statement'
        ? slotHtml({ ...s, label: `Bank statement — bank account ${i + 2}, last ${S.me.statementMonths} months` })
          + `<div class="field pw-under-slot"><label>Bank statement PDF password (only if the PDF asks for one)</label><input type="password" data-xbank="${h(bk.id)}" name="statement_password" value="${val(bk, 'statement_password')}" autocomplete="off" placeholder="Leave blank if the PDF opens without a password"></div>`
        : slotHtml(s))).join('')}
      <div class="grid">
        ${xin(bk, 'holder', 'Account holder name (as per bank)')}
        ${xin(bk, 'account', 'Account number', 'inputmode="numeric"')}
        ${xin(bk, 'ifsc', 'IFSC', 'maxlength="11" style="text-transform:uppercase"')}
        ${xin(bk, 'bank_name', 'Bank name')}
        ${xin(bk, 'branch', 'Branch')}
        ${xin(bk, 'cheque_no', 'Cancelled cheque number')}
      </div>
    </div>`).join('')
    + (editable() && list.length < MAX_EXTRA_BANKS ? `<div class="card section" style="text-align:center">
      <p class="small muted" style="margin-top:0">Want to fund your balance from more than one current account? Add up to ${MAX_EXTRA_BANKS} more. Each account needs a cancelled cheque or a bank statement, and must be in the business’s name.</p>
      <button type="button" id="xadd">+ Add another bank account</button></div>` : '');
}
const collectExtraBanks = (root) => $$('.xbank', root).map((card) => ({ id: card.dataset.bank, ...Object.fromEntries($$('[data-xbank]', card).map((el) => [el.name, el.value])) }));

// One document: a compact row. The details read from it stay folded until the merchant opens them.
function slotHtml(s, extra = '') {
  const canEdit = s.change ? !!s.editable : editable();
  const files = S.me.docs.filter((d) => d.slot === s.slot);
  const rejected = files.find((d) => d.review_status === 'rejected');
  const pairDone = s.either && S.me.slots.some((x) => x.either === s.either && x.slot !== s.slot && S.me.docs.some((d) => d.slot === x.slot));
  const state = rejected ? 'rej' : files.length ? 'done' : s.either ? (pairDone ? 'opt' : 'todo') : s.required ? 'todo' : 'opt';
  const icon = state === 'rej' ? `<span class="sicon rej">${ICON.alert}</span>` : state === 'done' ? `<span class="sicon done">${ICON.check}</span>` : '<span class="sicon"></span>';
  const tag = state === 'todo' ? (s.either ? '<span class="badge warn">Cheque or statement</span>' : '<span class="badge warn">Required</span>') : state === 'opt' && !files.length ? '<span class="badge">Optional</span>' : '';
  const readInfo = (d) => {
    if (d.parse_status !== 'done') return `<div class="readline">${parsedSummary(d)}</div>`;
    const kv = parsedSummary(d).replace(/^<span class="badge[^"]*">[^<]*<\/span>/, '');
    return (kv ? `<details class="read"><summary>Details we read</summary>${kv}</details>` : '') + extractedTextDetails(d);
  };
  const pdfOnly = s.section === 'declarations';
  const accept = s.accept === 'image' ? '.jpg,.jpeg,.png' : pdfOnly ? '.pdf,application/pdf' : '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
  const kinds = s.accept === 'image' ? 'JPG or PNG' : pdfOnly ? 'PDF, all pages in one file' : 'PDF, or a clear photo (JPG/PNG)';
  // Photos of a document can be picked together (e.g. front and back): they become one PDF.
  const many = s.multi || (s.accept !== 'image' && !pdfOnly);
  const drop = !canEdit ? '' : files.length && !rejected
    ? `<label class="drop mini always">${s.multi ? '+ Add more' : 'Replace'}<input type="file" hidden ${many ? 'multiple' : ''} accept="${accept}"></label>`
    : `<label class="drop always ${rejected ? 'urgent' : ''}">${ICON.upload}<span>${rejected ? 'Upload a new file' : s.multi ? 'Choose files' : 'Choose file'}</span><span class="small muted">${kinds}, up to 10 MB</span>
      <input type="file" hidden ${many ? 'multiple' : ''} accept="${accept}"></label>`;
  return `<div class="slot ${state} ${S.fresh === s.slot && state === 'done' ? 'fresh' : ''}" data-slot="${h(s.slot)}">
    <div class="slot-head">${icon}<div class="t"><b>${h(s.label)}</b>${s.hint && !files.length ? `<span class="small muted">${h(s.hint)}</span>` : ''}
      ${rejected ? `<span class="why-rej">Nexwik asked: ${h(rejected.review_note || 'please upload a new copy')}</span>` : ''}</div>${tag}${files.length && !rejected ? drop : ''}</div>
    ${canEdit && (!files.length || rejected) ? howtoHtml(s) : ''}
    ${extra}
    ${files.length ? `<ul class="files">${files.map((d) => `<li>
        <span class="n"><a href="/api/docs/${d.id}/file" target="_blank" rel="noopener">${h(d.name)}</a>${d.review_status === 'approved' ? ' <span class="badge ok">Verified</span>' : ''}</span>
        ${canEdit ? `<button type="button" class="plain small" data-del="${d.id}">Remove</button>` : ''}
        ${s.section === 'declarations' ? formCheckLine(d) + extractedTextDetails(d) : readInfo(d)}
        ${d.parse_status === 'password' && canEdit ? `<span class="always" style="display:flex;gap:6px;width:100%"><input type="password" placeholder="PDF password" data-pw="${d.id}" style="max-width:220px"><button type="button" data-pwgo="${d.id}">Unlock</button></span>` : ''}
      </li>`).join('')}</ul>` : ''}
    ${!files.length || rejected ? drop : ''}
  </div>`;
}

function bindSlots(root) {
  $$('.slot', root).forEach((el) => {
    const slot = el.dataset.slot;
    const inputEl = $('input[type=file]', el);
    const drop = $('.drop', el);
    if (inputEl) inputEl.onchange = () => uploadFiles(slot, inputEl.files, el);
    if (drop) {
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
      drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); uploadFiles(slot, e.dataTransfer.files, el); };
    }
    $$('[data-del]', el).forEach((b) => (b.onclick = async () => { S.me = await api('DELETE', `/api/docs/${b.dataset.del}`); afterDocChange(); }));
    $$('[data-pwgo]', el).forEach((b) => (b.onclick = async () => {
      const pw = $(`[data-pw="${b.dataset.pwgo}"]`, el).value;
      S.me = await api('POST', `/api/docs/${b.dataset.pwgo}/password`, { password: pw });
      afterDocChange();
    }));
  });
}

const MAX_UPLOAD_MB = 10;
async function uploadFiles(slot, fileList, el, password) {
  if (!fileList?.length) return;
  const files = [...fileList];
  const sl = S.me.slots.find((x) => x.slot === slot) || {};
  const photos = sl.accept === 'image', pdfOnly = sl.section === 'declarations';
  const wrongType = files.find((f) => !(photos ? /\.(jpe?g|png)$/i : pdfOnly ? /\.pdf$/i : /\.(pdf|jpe?g|png)$/i).test(f.name));
  if (wrongType) {
    toast(photos ? `“${wrongType.name}” is not a photo. Upload JPG or PNG photos here.` : pdfOnly ? `“${wrongType.name}” is not a PDF. Scan all pages of the signed form into one PDF (most phone scanner apps can do this).` : `“${wrongType.name}” is not a PDF, JPG or PNG file.`, true);
    return;
  }
  const tooBig = files.find((f) => f.size > MAX_UPLOAD_MB * 1024 * 1024);
  if (tooBig) {
    toast(`“${tooBig.name}” is ${(tooBig.size / 1048576).toFixed(1)} MB; the limit is ${MAX_UPLOAD_MB} MB per file. Scan it at 150–200 dpi (black and white is fine for text pages) or compress the PDF, then upload again.`, true);
    return;
  }
  const fd = new FormData();
  [...fileList].forEach((f) => fd.append('files', f));
  if (password) fd.append('password', password);
  const drop = $('.drop', el);
  if (drop) { drop.classList.add('busy'); drop.innerHTML = '<span role="status" aria-live="polite"><span class="spin" aria-hidden="true"></span> Uploading and extracting text…</span><span class="upbar" aria-hidden="true"><i></i></span>'; }
  try {
    const result = await api('POST', `/api/docs/${encodeURIComponent(slot)}`, null, fd);
    const autofilled = Array.isArray(result.autofilled) ? result.autofilled : [];
    delete result.autofilled;
    S.me = result;
    S.fresh = slot; setTimeout(() => { if (S.fresh === slot) S.fresh = null; }, 1500);
    toast(autofilled.length
      ? `Uploaded. Prefilled ${autofilled.length} blank field${autofilled.length === 1 ? '' : 's'} from your file; review them before submitting.`
      : 'Uploaded');
  } catch (e) {
    toast(e.message, true);
    // Locked PDF (e.g. UIDAI e-Aadhaar): ask for the password right here, then upload and check again.
    if (e.data?.needPassword) { afterDocChange(); askPdfPassword(slot, files, e.message); return; }
  }
  afterDocChange();
}

function askPdfPassword(slot, files, message) {
  const el = $(`.slot[data-slot="${CSS.escape(slot)}"]`);
  if (!el) return;
  $('.pw-ask', el)?.remove();
  el.insertAdjacentHTML('beforeend', `<div class="pw-ask"><p class="small">${h(message)} For a UIDAI e-Aadhaar, the password is the first 4 letters of the name in CAPITALS followed by the year of birth (e.g. <b>NITI1988</b>).</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><input type="password" placeholder="PDF password" autocomplete="off" style="max-width:220px"><button class="primary">Unlock and check</button></div></div>`);
  const box = $('.pw-ask', el), input = $('input', box);
  input.focus();
  const go = () => { if (input.value.trim()) uploadFiles(slot, files, el, input.value.trim()); };
  $('button', box).onclick = go;
  input.onkeydown = (ev) => { if (ev.key === 'Enter') go(); };
}

// On the review page the list of fixes depends on documents, so re-render it; elsewhere refresh in place.
const afterDocChange = () => (S.page === 'banks' ? refreshBankPage() : ['submit', 'home', 'declarations'].includes(S.step) ? renderApp() : refreshSlots());

// Re-render only slots and checks, so half-filled forms are not lost.
function refreshSlots() {
  $$('.slot[data-slot]').forEach((el) => {
    const s = S.me.slots.find((x) => x.slot === el.dataset.slot);
    if (!s) return;
    const extra = $('.dl', el)?.outerHTML || '';
    const label = $('.slot-head b', el).textContent;
    const tmp = document.createElement('div');
    tmp.innerHTML = slotHtml({ ...s, label }, extra);
    el.replaceWith(tmp.firstElementChild);
  });
  $$('[data-missing]').forEach((el) => {
    const tmp = document.createElement('div');
    tmp.innerHTML = missingBox(el.dataset.missing);
    tmp.firstElementChild ? el.replaceWith(tmp.firstElementChild) : el.remove();
  });
  $$('[data-checks]').forEach((el) => {
    const tmp = document.createElement('div');
    tmp.innerHTML = checksBox(el.dataset.checks);
    if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild);
  });
  bindSlots(document);
  fillFromDocuments();
  $$('.nav li').forEach((li) => { const k = $('button', li).dataset.step; li.classList.toggle('done', stepDone(k)); $('.dot', li).textContent = stepDone(k) ? '✓' : ''; });
  schedulePoll();
}

// Fill still-empty boxes with values read from documents after the page was drawn.
function fillFromDocuments() {
  const fill = (el, value, source) => {
    if (!el || el.value || !value || el.disabled) return;
    el.value = value;
    if (source && !el.parentElement.querySelector('.src')) el.insertAdjacentHTML('afterend', `<div class="src">Filled from ${h(source)}. Please check.</div>`);
  };
  for (const [formId, section] of [['#f-business', 'business'], ['#f-bank', 'bank']]) {
    const form = $(formId);
    const data = S.me.data[section] || {};
    if (!form) continue;
    for (const el of $$('input[type=text], textarea', form)) fill(el, data[el.name], data._source?.[el.name]);
  }
  const r = S.me.data.bank_changes && openChangeOf(S.me);
  for (const card of $$('.bchg-acc[data-acc]')) {
    const acc = (r?.add || []).find((x) => x.id === card.dataset.acc);
    if (acc) for (const k of ['holder', 'account', 'ifsc', 'bank_name', 'branch']) fill($(`input[name="${k}"]`, card), acc[k], acc._source?.[k]);
  }
  for (const card of $$('.person[data-id]')) {
    const p = (S.me.data.persons || []).find((x) => x.id === card.dataset.id);
    if (!p) continue;
    for (const k of ['name', 'pan', 'dob', 'din', 'designation']) fill($(`input[name="${k}"]`, card), p[k], p._source?.[k]);
    const head = $('.person-head h3', card);
    if (head && head.textContent === 'New person' && p.name) head.textContent = p.name;
  }
}

let pollTimer = null;
function schedulePoll() {
  clearTimeout(pollTimer);
  if (!S.me?.docs.some((d) => d.parse_status === 'pending')) return;
  pollTimer = setTimeout(async () => {
    try { S.me = await api('GET', '/api/me'); afterDocChange(); } catch (e) { /* signed out */ }
  }, 3000);
}

// ================================================================== step handlers
function formData(form) {
  const out = {};
  // A <form> also owns fields placed elsewhere on the page with form="<id>".
  const els = form.tagName === 'FORM' ? [...form.elements].filter((e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName)) : $$('input, select, textarea', form);
  for (const el of els) {
    if (!el.name) continue;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.name.includes('.')) { const [a, b] = el.name.split('.'); (out[a] = out[a] || {})[b] = v; } else out[el.name] = v;
  }
  return out;
}

async function saveSection(name, body, stepKey) {
  try {
    S.me = await api('PUT', `/api/section/${name}`, body);
    toast('Saved');
    if (stepKey) next(stepKey); else renderApp();
  } catch (e) { toast(e.message, true); }
}

const STEP_BIND = {
  bank(root) {
    const saveExtra = async (list) => { S.me = await api('PUT', '/api/section/extra_banks', { extra_banks: list }); };
    // A new account is saved straight away so its cheque or statement can be uploaded.
    $('#xadd', root) && ($('#xadd', root).onclick = async () => {
      try { await saveExtra([...collectExtraBanks(root), { id: '' }]); renderApp(); $$('.xbank').pop()?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { toast(e.message, true); }
    });
    $$('[data-xremove]', root).forEach((b) => (b.onclick = async () => {
      if (!confirm('Remove this bank account and its uploaded documents?')) return;
      try { await saveExtra(collectExtraBanks(root).filter((x) => x.id !== b.dataset.xremove)); renderApp(); } catch (e) { toast(e.message, true); }
    }));
  },
  kyc(root) {
    const savePersons = async (persons) => { S.me = await api('PUT', '/api/section/persons', { persons }); };
    // A new person is saved straight away so their PAN and Aadhaar can be uploaded first.
    $('#add', root) && ($('#add', root).onclick = async () => {
      const persons = collectPersons(root);
      persons.push({ id: '', name: '', role: S.me.personRole, designation: S.me.personRole, source: 'Entered by merchant' });
      try { await savePersons(persons); S.part = persons.length - 1; renderApp(); window.scrollTo(0, 0); } catch (e) { toast(e.message, true); }
    });
    $$('[data-remove]', root).forEach((b) => (b.onclick = async () => {
      const persons = collectPersons(root);
      persons.splice(+b.dataset.remove, 1);
      try { await savePersons(persons); S.part = Math.max(0, +b.dataset.remove - 1); renderApp(); } catch (e) { toast(e.message, true); }
    }));
  },
  declarations(root) {
    $$('#f-acks input', root).forEach((cb) => (cb.onchange = async () => {
      try { S.me = await api('PUT', '/api/section/acks', formData($('#f-acks', root))); } catch (e) { toast(e.message, true); }
    }));
  },
  submit(root) {
    $$('[data-goto]', root).forEach((b) => (b.onclick = () => go(b.dataset.goto)));
    $$('[data-savegroup]', root).forEach((b) => (b.onclick = () => saveFixGroup(b.closest('.fixgroup'))));
    const ack = $('#accuracy', root), btn = $('#submit', root), status = $('#submit-status', root);
    if (ack) ack.onchange = () => {
      if (status) status.textContent = btn.dataset.open !== '0' ? 'Fix the sections marked above, then submit.' : ack.checked ? 'Ready to submit.' : 'Tick the confirmation above to submit.';
      ack.closest('.accuracy-ack')?.classList.remove('attention');
    };
    btn && (btn.onclick = async () => {
      // Say what is still needed instead of a button that silently does nothing.
      if (btn.dataset.open !== '0') {
        const first = $('.fixgroup:not(.confirm)', root);
        toast('Some details are still missing or need correcting. They are listed above in red; fix them here, then submit.', true);
        first?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      if (!ack.checked) {
        const box = ack.closest('.accuracy-ack');
        box?.classList.add('attention');
        box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        toast('Please tick the confirmation that the details are correct, then submit.', true);
        return;
      }
      const dirty = $$('[data-fix]', root).filter((el) => (el.type === 'checkbox' ? el.checked !== el.defaultChecked : el.value !== el.defaultValue));
      if (dirty.length) { toast('You have changes that are not saved yet. Click “Save changes” or “Save fixes” first.', true); dirty[0].focus(); return; }
      try {
        S.me = await api('POST', '/api/submit', { accuracy_ack: ack.checked });
        const show = async () => { window.scrollTo(0, 0); await navigate(PAGE.done); };
        await (window.lux ? window.lux.curtain(show, 'Application submitted') : show());
      }
      catch (e) { toast(e.message, true); S.me = await api('GET', '/api/me'); renderApp(); }
    });
  },
};


// ================================================================== registered bank accounts (after signing)
// /onboarding/bank-accounts: see the registered accounts and ask to add or remove one. The change takes
// effect only when the Bank Account Addendum is signed by both parties (MSA Clause 6.4).
const CHANGE_STATUS = {
  draft: ['Not submitted yet', 'warn'], submitted: ['Being verified by Nexwik', 'info'], changes_requested: ['Changes requested', 'err'],
  approved: ['Approved — addendum being prepared', 'ok'], esign_sent: ['Ready to sign', 'info'], completed: ['Completed', 'ok'],
  rejected: ['Not approved', 'err'], cancelled: ['Cancelled', ''],
};
const CHANGE_CONFIRM_TEXT = 'We confirm that each account we are adding is a current account in the business’s own name, that the documents uploaded for it are genuine and relate to that account, and that the declarations in Annexure 2 and the indemnity in Clause 14 of the Agreement apply to it. We understand that a new account can be used only after the Bank Account Addendum has been signed by both parties; until then, funds from it are third-party funds.';
const openChangeOf = (me) => (me.data.bank_changes || []).find((r) => ['draft', 'submitted', 'changes_requested', 'approved', 'esign_sent'].includes(r.status)) || null;
const accLine = (x) => [[x.bank_name, x.branch].filter(Boolean).join(', '), x.account ? `A/c ${x.account}` : '', x.ifsc ? `IFSC ${x.ifsc}` : ''].filter(Boolean).join(' · ');
const staffBarHtml = () => (S.staff ? `<div class="banner warn" style="margin:0;border-radius:0;display:flex;gap:12px;align-items:center;flex-wrap:wrap"><b>Nexwik staff mode</b><span>You (${h(S.staff)}) are acting for the merchant. Your changes are recorded under your name.</span><span style="flex:1"></span><button id="staffexit">Back to admin</button></div>` : '');

function renderBankAccounts() {
  const me = S.me;
  S.page = 'banks';
  document.body.classList.remove('landing', 'modal-open');
  document.body.classList.add('app');
  document.onkeydown = null;
  $('#logout').classList.remove('hidden');
  $('#logout').onclick = logout;
  $('#topmeta').textContent = `${me.id} · Registered bank accounts`;
  const r = openChangeOf(me);
  const edit = !!r && ['draft', 'changes_requested'].includes(r.status);
  const accounts = [me.data.bank || {}, ...(me.data.extra_banks || [])];
  const removing = new Set(r?.remove || []);
  const max = me.bankChange?.maxExtra || 10;
  const history = (me.data.bank_changes || []).filter((x) => x !== r).reverse();

  const current = `<div class="card section"><h3>Your registered bank accounts</h3>
    <p class="small muted" style="margin-top:0">You may fund your Nexwik balance only from these accounts (Schedule B of your agreement). Money from any other account is treated as third-party funds.</p>
    <ul class="checks">${accounts.map((x, i) => `<li class="ok"><span class="ic">${i + 1}</span><span><b>${h(x.holder || '—')}</b> — ${h(accLine(x))}<br>
      <span class="small muted">${i === 0 ? 'Registered at onboarding (Master Services Agreement)' : x.added_by ? `Added by Bank Account Addendum No. ${h(x.added_by)} on ${h(x.added_on)}` : 'Registered at onboarding (Master Services Agreement)'}</span>
      ${removing.has(x.id) ? ' <span class="badge warn">To be removed</span>' : ''}</span></li>`).join('')}</ul></div>`;

  const statusBox = !r ? '' : (() => {
    const [label, tone] = CHANGE_STATUS[r.status] || [r.status, ''];
    const es = r.esign || {};
    const mine = (es.signers || []).find((x) => x.role === 'Customer') || {};
    const sig = (me.data.persons || []).find((p) => p.is_signatory) || {};
    const body = {
      draft: 'Add the new account below (or choose an account to remove), upload a cancelled cheque or bank statement for each new account, then submit it for verification.',
      changes_requested: `Nexwik asked for a change: <b>${h(r.note || '')}</b> Update the request below and submit it again.`,
      submitted: `Submitted on ${new Date(r.submitted_at).toLocaleString()}. Nexwik is verifying the account details. You will get an email when the Bank Account Addendum is ready to sign.`,
      approved: `Approved. Nexwik is preparing Bank Account Addendum No. ${h(r.no)} on e-stamp paper. Your authorised signatory, <b>${h(sig.name || '')}</b>, will receive an email to sign it with Aadhaar eSign.`,
      esign_sent: mine.problem ? `Your signature did not go through: ${h(mine.problem)}. Nexwik will check the details and send you a new signing link.`
        : `Bank Account Addendum No. ${h(r.no)} is ready to sign. We emailed the signing link to <b>${h(mine.email || sig.email || '')}</b>. The new account can be used once both parties have signed.`,
    }[r.status] || '';
    return `<div class="banner ${tone === 'err' ? 'err' : tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : 'info'}" id="bchg-status"><b>Bank account change: ${h(label)}.</b> ${body}
      ${r.status === 'esign_sent' && mine.signUrl && !mine.signed && !mine.problem ? `<div style="margin-top:10px"><a class="btn primary" href="${h(mine.signUrl)}" target="_blank" rel="noopener">Sign now with Aadhaar eSign</a></div>` : ''}
      ${['approved', 'esign_sent'].includes(r.status) && r.addendum?.draft ? `<div style="margin-top:10px"><a class="btn" href="/api/bank-changes/${h(r.id)}/addendum/draft?download=1">Download the addendum for review (PDF)</a></div>` : ''}</div>`;
  })();

  const xin = (acc, k, label, attrs = '') => `<div class="field"><label>${label}</label><input type="text" data-bacc="${h(acc.id)}" name="${k}" value="${val(acc, k)}" ${edit ? '' : 'disabled'} ${attrs}>${srcNote(acc, k)}</div>`;
  const addCards = !r ? '' : (r.add || []).map((acc, i) => `<div class="card section bchg-acc" data-acc="${h(acc.id)}">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">New account ${i + 1}</h3><span style="flex:1"></span>
        ${edit ? `<button type="button" class="small" data-bdrop="${h(acc.id)}">Remove from this request</button>` : ''}</div>
      ${me.slots.filter((s) => s.change === r.id && s.bank === acc.id).map((s) => (s.key === 'statement'
        ? slotHtml({ ...s, label: `Bank statement — new account ${i + 1}, last ${me.statementMonths} months` })
          + (edit ? `<div class="field pw-under-slot"><label>Bank statement PDF password (only if the PDF asks for one)</label><input type="password" data-bacc="${h(acc.id)}" name="statement_password" value="${val(acc, 'statement_password')}" autocomplete="off" placeholder="Leave blank if the PDF opens without a password"></div>` : '')
        : slotHtml(s))).join('')}
      <div class="grid">
        ${xin(acc, 'holder', 'Account holder name (as per bank)')}
        ${xin(acc, 'account', 'Account number', 'inputmode="numeric"')}
        ${xin(acc, 'ifsc', 'IFSC', 'maxlength="11" style="text-transform:uppercase"')}
        ${xin(acc, 'bank_name', 'Bank name')}
        ${xin(acc, 'branch', 'Branch')}
        ${xin(acc, 'cheque_no', 'Cancelled cheque number')}
      </div>
    </div>`).join('');
  const total = (me.data.extra_banks || []).length - removing.size + (r?.add || []).length;
  const removable = (me.data.extra_banks || []);
  const editor = !r ? '' : `
    <h2 style="margin:26px 0 10px">${edit ? 'Your requested change' : 'Requested change'}</h2>
    ${addCards || (edit ? '' : '<p class="muted">No account to add.</p>')}
    ${edit ? `<div class="card section" style="text-align:center">
      ${total < max ? `<button type="button" id="badd">+ Add a new account</button>` : `<p class="small muted" style="margin:0">You can have at most ${max} accounts besides Account 1.</p>`}
      <p class="small muted" style="margin-bottom:0">Each new account must be a current account in the business’s own name, with a cancelled cheque or a bank statement.</p></div>` : ''}
    <div class="card section"><h3>Accounts to remove</h3>
      ${removable.length ? `<ul class="checks">${removable.map((x, i) => `<li class="unk"><label class="check" style="margin:0"><input type="checkbox" name="bremove" value="${h(x.id)}" ${removing.has(x.id) ? 'checked' : ''} ${edit ? '' : 'disabled'}><span><b>Account ${i + 2}</b> — ${h(x.holder || '')} · ${h(accLine(x))}</span></label></li>`).join('')}</ul>` : '<p class="small muted" style="margin:0">You have no further accounts to remove.</p>'}
      <p class="small muted" style="margin-bottom:0">Account 1 (registered at onboarding) cannot be removed here. To replace it, add the new account and write to us.</p></div>
    ${edit ? `<div id="bchg-review">${changeReviewHtml()}</div>
    <div class="card section">
      <label class="check"><input type="checkbox" id="bconfirm"><span>${h(CHANGE_CONFIRM_TEXT)}</span></label>
      <div class="actions" style="justify-content:flex-start;flex-wrap:wrap;gap:10px">
        <button class="primary" id="bsubmit">Submit for verification</button><button id="bsave">Save</button><span style="flex:1"></span><button class="danger" id="bcancel">Cancel this request</button></div>
    </div>` : ['submitted'].includes(r.status) ? '<div class="actions" style="justify-content:flex-start"><button class="danger" id="bcancel">Cancel this request</button></div>' : ''}`;

  const how = `<div class="card section"><h3>Add or remove a bank account</h3>
    <ol class="small" style="margin:0 0 12px;padding-left:20px;line-height:1.7">
      <li>Tell us the account to add (with a cancelled cheque or bank statement) or the account to remove.</li>
      <li>Nexwik verifies the account.</li>
      <li>We prepare a <b>Bank Account Addendum</b> to your agreement on e-stamp paper, with the updated Schedule B.</li>
      <li>Your authorised signatory and Nexwik sign it with Aadhaar eSign. The change takes effect on that date.</li>
    </ol>
    <button class="primary" id="bstart">Add or remove a bank account</button></div>`;

  const past = history.length ? `<div class="card section"><h3>Earlier changes</h3><ul class="checks">${history.map((x) => `<li class="${x.status === 'completed' ? 'ok' : 'unk'}"><span class="ic">${x.status === 'completed' ? '✓' : '•'}</span><span>
      <b>${x.no && x.status === 'completed' ? `Bank Account Addendum No. ${h(x.no)}` : 'Bank account change'}</b> — ${h((CHANGE_STATUS[x.status] || [x.status])[0])}${x.effective_date ? `, effective ${h(x.effective_date)}` : ''}
      <br><span class="small muted">${(x.add || []).length ? `Added: ${(x.add || []).map((a) => h(accLine(a))).join('; ')}. ` : ''}${(x.remove || []).length ? `Removed: ${x.remove.length} account(s). ` : ''}${x.status === 'rejected' && x.note ? `Reason: ${h(x.note)}` : ''}</span>
      ${x.addendum?.signed ? `<br><a href="/api/bank-changes/${h(x.id)}/addendum/signed?download=1">Download the signed addendum</a>` : ''}</span></li>`).join('')}</ul></div>` : '';

  $('#root').innerHTML = `${staffBarHtml()}
  <div class="bank-page">
    <p><a href="${PAGE.done}" data-link>← Back</a></p>
    <h1 style="margin:0 0 6px">Registered bank accounts</h1>
    <p class="muted" style="margin:0 0 18px">${h(me.data.business?.legal_name || '')} · Application ${h(me.id)}</p>
    ${statusBox}
    ${current}
    ${r ? editor : how}
    ${past}
  </div>`;
  $('#staffexit') && ($('#staffexit').onclick = async () => { await api('POST', '/api/auth/logout').catch(() => {}); location.href = '/admin?app=' + encodeURIComponent(me.id); });
  const run = async (fn, btn) => { if (btn) btn.disabled = true; try { await fn(); } catch (e) { toast(e.message, true); } finally { if (btn) btn.disabled = false; } };
  $('#bstart') && ($('#bstart').onclick = () => run(async () => { S.me = await api('POST', '/api/bank-changes'); renderBankAccounts(); }, $('#bstart')));
  if (r && edit) {
    const save = (extra) => api('PUT', `/api/bank-changes/${r.id}`, { add: collectChangeAccounts(extra), remove: $$('input[name=bremove]:checked').map((x) => x.value) });
    $('#badd') && ($('#badd').onclick = () => run(async () => { S.me = await save({ add: true }); renderBankAccounts(); setTimeout(() => $$('.bchg-acc').pop()?.scrollIntoView({ behavior: 'smooth' }), 50); }, $('#badd')));
    $$('[data-bdrop]').forEach((b) => (b.onclick = () => run(async () => { if (!confirm('Remove this account from the request? Its uploaded documents are deleted.')) return; S.me = await save({ drop: b.dataset.bdrop }); renderBankAccounts(); }, b)));
    $$('input[name=bremove]').forEach((c) => (c.onchange = () => run(async () => { S.me = await save(); renderBankAccounts(); })));
    $('#bsave').onclick = () => run(async () => { S.me = await save(); toast('Saved'); renderBankAccounts(); }, $('#bsave'));
    $('#bsubmit').onclick = () => run(async () => {
      S.me = await save();
      if (!$('#bconfirm').checked) { renderBankAccounts(); toast('Tick the confirmation to submit.', true); return; }
      S.me = await api('POST', `/api/bank-changes/${r.id}/submit`, { confirm: true });
      toast('Submitted. Nexwik will verify the account and email you when the addendum is ready to sign.');
      renderBankAccounts(); window.scrollTo(0, 0);
    }, $('#bsubmit'));
  }
  $('#bcancel') && ($('#bcancel').onclick = () => run(async () => {
    if (!confirm('Cancel this bank account change? Your registered accounts stay as they are.')) return;
    S.me = await api('POST', `/api/bank-changes/${r.id}/cancel`); renderBankAccounts();
  }, $('#bcancel')));
  bindSlots($('#root'));
  fillFromDocuments();
  schedulePoll();
}

// What is still needed and the automatic checks for the change being edited.
function changeReviewHtml() {
  const bc = S.me.bankChange || { checks: [], missing: [] };
  return `${bc.missing.length ? `<div class="banner warn"><b>Still needed:</b> ${bc.missing.map(h).join('; ')}.</div>` : '<div class="banner ok">Everything needed is here. Tick the confirmation and submit.</div>'}
    ${bc.checks.length ? `<div class="card section"><h3>Automatic checks</h3><ul class="checks">${bc.checks.map(checkLi).join('')}</ul></div>` : ''}`;
}

// The new accounts as typed; extra.add appends an empty one, extra.drop leaves one out.
function collectChangeAccounts(extra = {}) {
  const list = $$('.bchg-acc').map((card) => ({ id: card.dataset.acc, ...Object.fromEntries($$('[data-bacc]', card).map((el) => [el.name, el.value])) }))
    .filter((x) => x.id !== extra.drop);
  if (extra.add) list.push({});
  return list;
}

function refreshBankPage() {
  refreshSlots();
  const box = $('#bchg-review');
  if (box) box.innerHTML = changeReviewHtml();
}

// ================================================================== guides
// "How to get this" for each document, shown under the document until it is uploaded (or when Nexwik asks again).
const HOWTO = {
  coi: ['Use the Certificate of Incorporation issued by the Registrar of Companies (MCA).', 'Scan all pages into one PDF.'],
  pan_entity: ['Upload a scan or clear photo of the front of the business’s PAN card, or the e-PAN PDF from the Income Tax e-filing portal.'],
  gst: ['Sign in at gst.gov.in and open Services › User Services › View / Download Certificates.', 'Download the certificate. It must include Annexure A (places of business) and Annexure B (directors or partners).'],
  moa: ['Use the Memorandum of Association filed with MCA. Scan all pages into one PDF.'],
  aoa: ['Use the Articles of Association filed with MCA. Scan all pages into one PDF.'],
  llp_agreement: ['Use the LLP Agreement filed with MCA (Form 3), all pages in one PDF.'],
  mca: ['On mca.gov.in, open Master Data › View Company or LLP Master Data.', 'Enter your CIN or LLPIN and the captcha, then save the page as a PDF.', 'It must be less than 30 days old so Nexwik can review the current director details.'],
  partnership_deed: ['Scan the full partnership deed, including the stamp-paper page and all signatures, into one PDF.'],
  firm_registration: ['Only if your firm is registered with the Registrar of Firms. Otherwise skip it.'],
  shop_licence: ['Use your Shop & Establishment certificate, or the trade licence from your municipality.'],
  address_proof: ['An electricity, water, gas or landline bill for the business address, not older than 2 months.'],
  photos: ['Turn on location for your phone camera if possible; location is not checked automatically.', 'Take one photo outside showing the signboard, and one inside showing the office.'],
  cheque: ['Write “CANCELLED” across a cheque of the business’s current account.', 'Upload a scan (PDF) or a clear photo. The account number and IFSC must be readable.'],
  statement: ['In your net banking, download the statement of the current account for the last 12 months as a PDF.', 'If the PDF asks for a password, enter it under “The statement PDF has a password”.'],
  pan: ['Upload a scan or clear photo of the front of the person’s PAN card, or their e-PAN PDF.'],
  aadhaar: ['On myaadhaar.uidai.gov.in, choose Download Aadhaar and tick “Do you want a masked Aadhaar?”.', 'The PDF password is the first 4 letters of the name in capitals plus the year of birth, e.g. NITI1988.', 'Unmasked copies (all 12 digits visible) are rejected and not stored.'],
  photo: ['A recent passport-size photo with a plain background, as JPG or PNG.'],
};
const howtoHtml = (s) => {
  const steps = HOWTO[s.kind] || HOWTO[s.key] || HOWTO[String(s.slot).split('.').pop()];
  return steps ? `<details class="howto"><summary>How to get this</summary><ol>${steps.map((x) => `<li>${h(x)}</li>`).join('')}</ol></details>` : '';
};

// Journey guide on the home page: the stages, how long they take, and what to keep ready.
function journeyGuideHtml() {
  const me = S.me;
  const ent = (S.config.entityTypes || []).find((e) => e.key === me.entity.key);
  const needs = ent ? [...ent.needs.entity, ...ent.needs.business, ...ent.needs.bank, ...ent.needs.kyc] : [];
  let hidden = false;
  try { hidden = localStorage.getItem('nx-guide-' + me.id) === 'closed'; } catch { /* private mode */ }
  const STAGES = [['business'], ['documents', 'bank'], ['kyc'], ['usecases', 'declarations']];
  const doneN = STAGES.filter((k) => k.every((x) => stepDone(x))).length;
  const nowAt = STAGES.findIndex((k) => !k.every((x) => stepDone(x)));
  const stage = (n, title, time, text, keys) => {
    const done = keys.every((k) => stepDone(k));
    return `<li class="${done ? 'done' : n - 1 === nowAt ? 'now' : ''}" style="--i:${n - 1}"><span class="gn">${done ? ICON.check : n}</span><div><b>${h(title)}</b> <span class="gt">${h(time)}</span><p>${h(text)}</p></div></li>`;
  };
  return `<details class="guide" id="guide" ${hidden ? '' : 'open'}>
    <summary><span>How onboarding works</span><span class="small muted">About 30 minutes in total. Your progress is saved, so you can stop and come back.</span></summary>
    <div class="guide-body">
      <ol class="stages" style="--p:${(nowAt < 0 ? 1 : Math.max(0, nowAt) / (STAGES.length - 1)).toFixed(3)}"><span class="track" aria-hidden="true"><i></i></span>
        ${stage(1, 'Tell us about your business', '5 min', 'Enter your business identity, address and contact details.', ['business'])}
        ${stage(2, 'Upload your documents', '10 min', 'Registration documents, office photos and a cancelled cheque or bank statement.', ['documents', 'bank'])}
        ${stage(3, 'KYC for each person', '3 min each', 'PAN and masked Aadhaar for each director, partner or owner.', ['kyc'])}
        ${stage(4, 'Sign the forms and submit', '10 min', 'Get the official forms from Nexwik, sign them on your letterhead, upload them and submit.', ['usecases', 'declarations'])}
      </ol>
      ${needs.length ? `<div class="ready"><b>Keep these ready</b><ul>${needs.map((x) => `<li>${h(x)}</li>`).join('')}</ul></div>` : ''}
    </div>
  </details>`;
}
document.addEventListener('toggle', (e) => {
  if (e.target.id !== 'guide' || !S.me) return;
  try { localStorage.setItem('nx-guide-' + S.me.id, e.target.open ? 'open' : 'closed'); } catch { /* private mode */ }
}, true);


// ================================================================== signed form review
function formCheckLine(d) {
  if (d.parse_status === 'pending') return '<div class="readline"><span class="badge info"><span class="spin"></span> Checking against your details…</span></div>';
  const c = d.parsed?.compare;
  if (!c) return '';
  if (c.error) return `<div class="cmp warn">${h(c.error)} Nexwik will check it by hand.</div>`;
  if (!c.missing.length) return `<div class="readline"><span class="badge ok">${ICON.check} All ${c.checked} pre-filled details found</span></div>`;
  return `<div class="cmp warn"><b>${c.missing.length} pre-filled ${c.missing.length === 1 ? 'detail' : 'details'} not found${c.unreadable ? ' (the scan is hard to read)' : ''}:</b> ${c.missing.slice(0, 4).map((m) => `${h(m.label)} <span class="exp">${h(m.value)}</span>`).join(' · ')}${c.missing.length > 4 ? ` and ${c.missing.length - 4} more` : ''}</div>`;
}
function formCheckHtml() {
  const forms = S.me.slots.filter((s) => s.section === 'declarations');
  const rows = forms.map((s) => {
    const d = S.me.docs.filter((x) => x.slot === s.slot).pop();
    const name = s.label.split(' — ')[0];
    if (!d) return `<li class="todo"><b>${h(name)}</b><span>Not uploaded yet</span></li>`;
    const c = d.parsed?.compare;
    if (d.parse_status === 'pending') return `<li class="todo"><b>${h(name)}</b><span>Checking…</span></li>`;
    if (!c || c.error) return `<li class="warn"><b>${h(name)}</b><span>${c?.error ? 'Could not be read: Nexwik will check it' : 'Uploaded'}</span></li>`;
    if (!c.missing.length) return `<li class="ok"><b>${h(name)}</b><span>${ICON.check} Matches your details</span></li>`;
    return `<li class="warn"><b>${h(name)}</b><span>${c.missing.length} ${c.missing.length === 1 ? 'detail differs' : 'details differ'} or could not be read:</span><ul>${c.missing.map((m) => `<li>${h(m.label)}: <span class="exp">${h(m.value)}</span></li>`).join('')}</ul></li>`;
  }).join('');
  return `<section class="formcheck"><p class="hh">Form check</p><p class="small">We compare each signed form with the details we filled in. Anything changed or unreadable is listed here, and Nexwik reviews it.</p><ul class="fc">${rows}</ul></section>`;
}

boot();
