/* Dashboard visualizations use only values present in the latest POS snapshot. */
(() => {
  const icon = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const icons = {
    sales: icon('<path d="M3 17l6-6 4 4 8-8"/><path d="M16 7h5v5"/>'),
    sessions: icon('<path d="M6 8h12c2 0 3 2 3.5 4l.5 4c.2 2-1.4 2.7-2.8 1.3L16 15H8l-3.2 2.3C3.4 18.7 1.8 18 2 16l.5-4C3 10 4 8 6 8Z"/><path d="M7 10v4m-2-2h4m7-.5h.01m2 2h.01"/>'),
    food: icon('<path d="M5 3v7m3-7v7M5 7h3m-1.5 3v11M16 3c-3 2-3 7 0 8v10m0-18v8"/>'),
    expenses: icon('<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m-5 5h3"/>')
  };
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const card = (label, value, detail, symbol) => `<article class="metric overview-metric"><div class="metric-top"><span class="metric-label">${label}</span><span class="metric-icon">${symbol}</span></div><strong>${value}</strong><small>${detail}</small></article>`;
  const periods = [['7d', '7D'], ['1m', '1M'], ['3m', '3M'], ['6m', '6M'], ['1y', '1Y']];
  let revenuePeriod = '1m';

  function snapshotTotal(t, key) {
    const valid = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;
    if (!valid(t[key])) return null;
    if (selectedStore === 'all' && storeRecords.length > 1 && !storeRecords.every(item => valid(item.snapshot?.totals?.[key]))) return null;
    return Number(t[key]);
  }

  function revenueContent(t) {
    if (revenuePeriod !== '1m') return `<div class="revenue-unavailable"><span class="empty-mark" aria-hidden="true">↗</span><strong>History isn’t available yet</strong><p>The POS snapshot doesn’t include revenue for this period.</p></div>`;
    const month = snapshotTotal(t, 'monthRevenue');
    const today = snapshotTotal(t, 'todayRevenue');
    if (month === null) return `<div class="revenue-unavailable"><span class="empty-mark" aria-hidden="true">↗</span><strong>Monthly total unavailable</strong><p>The latest POS snapshot doesn’t include month-to-date revenue.</p></div>`;
    const rows = [...(today === null ? [] : [{label:'Today', value:today}]), {label:'Month to date', value:month}];
    const max = Math.max(...rows.map(row => row.value), 1);
    const points = rows.map((row, index) => ({...row, x: rows.length === 1 ? 300 : 40 + index * 520, y: 145 - row.value / max * 110}));
    const line = points.length > 1 ? `<polyline class="revenue-line" points="${points.map(point => `${point.x},${point.y}`).join(' ')}"/>` : '';
    return `<div class="revenue-summary"><div><span>Month to date</span><strong>${money(month)}</strong></div><span class="revenue-context">Current POS snapshot</span></div>
      <div class="revenue-line-chart" role="img" aria-label="Snapshot comparison: ${rows.map(row => `${row.label} ${money(row.value)}`).join('; ')}. These overlapping periods do not show a time trend.">
        <div class="line-scale" aria-hidden="true"><span>${money(max === 1 && rows.every(row => row.value === 0) ? 0 : max)}</span><span>₹0</span></div>
        <div class="line-plot"><svg viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden="true"><g class="line-grid"><line x1="0" y1="35" x2="600" y2="35"/><line x1="0" y1="90" x2="600" y2="90"/><line x1="0" y1="145" x2="600" y2="145"/></g>${line}${points.map(point => `<circle class="revenue-point" cx="${point.x}" cy="${point.y}" r="5"/>`).join('')}</svg>
          <div class="line-labels ${rows.length === 1 ? 'single' : ''}">${rows.map(row => `<div><span>${row.label}</span><b>${money(row.value)}</b></div>`).join('')}</div></div>
      </div><p class="chart-caption"><span class="chart-dot"></span> Snapshot comparison · Periods overlap; not a time trend</p>`;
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
    const active = Math.max(0, number(a.activeSessions));
    const total = Math.max(0, number(a.totalStations));
    const online = Math.max(0, number(a.onlineStations));
    const capacity = total ? Math.min(100, Math.round(active / total * 100)) : 0;
    return `<div class="overview-heading"><div><span class="section-overline">YOUR BUSINESS AT A GLANCE</span><h3>Performance snapshot</h3></div><span class="overview-source"><i></i> Latest POS sync</span></div>
      <div class="metrics overview-metrics">${card('Today’s sales', money(t.todayRevenue), 'Gaming + food', icons.sales)}${card('Sessions', number(t.todaySessions), 'Completed today', icons.sessions)}${card('Food sales', money(t.foodRevenue), 'Included in sales', icons.food)}${card('Expenses', money(t.expenses), 'Recorded today', icons.expenses)}</div>
      <div class="grid-2 overview-grid"><article class="panel revenue-panel"><div class="panel-head revenue-heading"><div><span class="section-overline">REVENUE</span><h3>Revenue overview</h3><p>Revenue from your latest synced data.</p></div><div class="revenue-periods" role="group" aria-label="Revenue period">${periods.map(([id, label]) => `<button type="button" data-revenue-period="${id}" aria-pressed="${id === revenuePeriod}">${label}</button>`).join('')}</div></div><div id="revenue-content" aria-live="polite">${revenueContent(t)}</div></article>
      <article class="panel floor-panel"><div class="panel-head"><div><span class="section-overline">LIVE OPERATIONS</span><h3>Gaming floor</h3><p>Current station activity</p></div><span class="floor-status-dot" aria-label="Snapshot available"></span></div><div class="floor-overview"><div class="floor-gauge" style="--capacity:${capacity}%" role="img" aria-label="${capacity}% station capacity, ${active} active sessions"><div><b>${capacity}%</b><span>capacity</span></div></div><div class="floor-legend"><div><i></i><span>Active sessions</span><b>${active}</b></div><div><i></i><span>Stations online</span><b>${online} / ${total}</b></div></div></div><div class="floor-extra"><span>Member sessions <b>${number(t.memberships)}</b></span><span>Bookings <b>${number(t.bookings)}</b></span></div></article></div>
      <div class="grid-equal overview-bottom"><article class="panel compact-panel"><div class="panel-head"><div><span class="section-overline">OPERATIONS</span><h3>Inventory watch</h3></div><span class="compact-badge">INVENTORY</span></div><div class="compact-rows"><span>Tracked items <b>${number(i.trackedItems)}</b></span><span>Low stock alerts <b>${number(i.lowStock)}</b></span><span>Station capacity <b>${total}</b></span></div></article><article class="panel compact-panel"><div class="panel-head"><div><span class="section-overline">SYSTEM</span><h3>Connection details</h3></div><span class="compact-badge">POS SYNC</span></div>${healthHtml()}</article></div>`;
  };
  const appView = document.getElementById('app-view');
  if (appView && !appView.hidden && typeof window.renderPage === 'function') window.renderPage();
})();
