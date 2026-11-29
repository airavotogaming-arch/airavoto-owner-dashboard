/* The overview uses the current POS snapshot; it does not invent historical data. */
(() => {
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const icon = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const icons = {
    sales: icon('<path d="M4 20V12h3v8zm6 0V4h3v16zm6 0V9h3v11z"/>'),
    sessions: icon('<circle cx="12" cy="7" r="3"/><path d="M5 20v-2a7 7 0 0 1 14 0v2M4 9a3 3 0 0 0 0 6m16-6a3 3 0 0 1 0 6"/>'),
    food: icon('<path d="M5 3v7m3-7v7M5 7h3m-1.5 3v11M16 3c-3 2-3 7 0 8v10m0-18v8"/>'),
    expenses: icon('<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m-5 5h3"/>'),
    monitor: icon('<rect x="3" y="4" width="18" height="13" rx="1"/><path d="M8 21h8m-4-4v4"/>'),
    box: icon('<path d="m12 2 9 5-9 5-9-5zm-9 5v10l9 5 9-5V7m-9 5v10"/>'),
    cloud: icon('<path d="M5 19h14a4 4 0 0 0 0-8 7 7 0 0 0-13-2 5 5 0 0 0-1 10z"/>')
  };
  const card = (label, value, detail, symbol) => `<article class="metric overview-metric"><div class="metric-icon">${symbol}</div><div class="metric-copy"><div class="label">${label}</div><strong>${value}</strong><small>— ${detail}</small></div><span class="metric-cross" aria-hidden="true">＋</span><span class="metric-signal" aria-hidden="true"></span></article>`;

  const periods = [['7d', '7D'], ['1m', '1 month'], ['3m', '3 months'], ['6m', '6 months'], ['1y', '1 year']];
  let revenuePeriod = '1m';

  function monthlyRevenue(t) {
    const present = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    if (!present(t.monthRevenue)) return null;
    if (selectedStore === 'all' && storeRecords.length > 1 && !storeRecords.every(item => present(item.snapshot?.totals?.monthRevenue))) return null;
    return Number(t.monthRevenue);
  }

  function revenueContent(t) {
    const value = revenuePeriod === '1m' ? monthlyRevenue(t) : null;
    const description = revenuePeriod === '1m' ? 'Month to date' : periods.find(([id]) => id === revenuePeriod)[1];
    const message = revenuePeriod === '1m'
      ? (value === null ? 'Month-to-date revenue is not included in this POS snapshot.' : 'Current month total from your latest POS snapshot. Daily history is not available yet.')
      : 'Revenue history for this period is not included in the POS snapshot yet.';
    return `<div class="revenue-total"><span>${description}</span><strong>${value === null ? '—' : money(value)}</strong></div><div class="revenue-empty"><span class="revenue-empty-icon" aria-hidden="true">↗</span><div><b>${value === null ? 'Revenue history unavailable' : 'Your monthly snapshot'}</b><p>${message}</p></div></div>`;
  }

  document.getElementById('page-content').addEventListener('click', (event) => {
    const button = event.target.closest('[data-revenue-period]');
    if (!button || !periods.some(([id]) => id === button.dataset.revenuePeriod)) return;
    revenuePeriod = button.dataset.revenuePeriod;
    button.parentElement.querySelectorAll('[data-revenue-period]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    document.getElementById('revenue-content').innerHTML = revenueContent(snapshot().totals || {});
  });
  document.querySelectorAll('.sidebar .nav-item').forEach(button => { button.title = button.textContent.trim(); });
  document.getElementById('mobile-disconnect-button').addEventListener('click', () => document.getElementById('disconnect-button').click());

  window.renderOverview = function renderOverview() {
    const s = snapshot(), t = s.totals || {}, a = s.active || {}, i = s.inventory || {};
    const businessName = selectedStore === 'all' ? 'all stores' : escapeHtml(s.cafe?.name || 'your business');
    const capacity = Math.min(100, Math.max(0, (Number(a.activeSessions) || 0) / (Number(a.totalStations) || 1) * 100));
    return `<section class="overview-intro"><div class="overview-intro-copy"><h3>Your business, in clear view.</h3><p>Performance summary for ${businessName}.</p></div><div class="intro-art" aria-hidden="true"><i></i></div></section>
      <div class="metrics overview-metrics">${card('TODAY SALES', money(t.todayRevenue), 'gaming + food', icons.sales)}${card('SESSIONS', t.todaySessions || 0, 'completed sessions', icons.sessions)}${card('FOOD SALES', money(t.foodRevenue), 'from orders', icons.food)}${card('EXPENSES', money(t.expenses), 'recorded costs', icons.expenses)}</div>
      <div class="grid-2 overview-grid"><article class="panel revenue-panel"><div class="panel-head revenue-heading"><div><span class="eyebrow section-kicker">YOUR PERFORMANCE</span><h3>Revenue overview</h3></div><span class="snapshot-tag">POS SNAPSHOT</span></div><div class="revenue-periods" role="group" aria-label="Revenue period">${periods.map(([id, label]) => `<button type="button" data-revenue-period="${id}" aria-pressed="${id === revenuePeriod}">${label}</button>`).join('')}</div><div id="revenue-content" aria-live="polite">${revenueContent(t)}</div></article>
      <article class="panel floor-panel"><div class="panel-head"><span class="eyebrow section-kicker">FLOOR STATUS</span><span class="online-tag"><i></i> Connected</span></div><h3>Gaming Floor</h3><div class="floor-overview"><div class="floor-gauge" style="--capacity:${capacity}%"><div><b>${a.activeSessions || 0}</b><span>Active<br>Sessions</span></div></div><div class="station-count">${icons.monitor}<b>${a.onlineStations || 0}/${a.totalStations || 0}</b><span>Stations<br>Online</span></div></div><div class="floor-extra"><span>Member sessions <b>${t.memberships || 0}</b></span><span>Bookings <b>${t.bookings || 0}</b></span></div></article></div>
      <div class="grid-equal overview-bottom"><article class="panel compact-panel"><div class="compact-heading"><span class="compact-icon">${icons.box}</span><span class="eyebrow">OPERATIONS</span></div><h3>Inventory watch</h3><div class="compact-rows"><span>Tracked items <b>${i.trackedItems || 0}</b></span><span>Low stock alerts <b>${i.lowStock || 0}</b></span><span>Station capacity <b>${a.totalStations || 0}</b></span></div></article><article class="panel compact-panel"><div class="compact-heading"><span class="compact-icon">${icons.cloud}</span><span class="eyebrow">CLOUD HEALTH</span></div><h3>Connection details</h3>${healthHtml()}</article></div>`;
  };
  const appView = document.getElementById('app-view');
  if (appView && !appView.hidden && typeof window.renderPage === 'function') window.renderPage();
})();
