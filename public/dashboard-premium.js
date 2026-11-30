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
  const periods = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['all', 'All history'], ['custom', 'Custom']];
  let revenuePeriod = 'weekly';
  let customRangeStart = null;
  let customRangeEnd = null;

  function snapshotTotal(t, key) {
    const valid = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;
    if (!valid(t[key])) return null;
    if (selectedStore === 'all' && (storeRecords.length !== getStoreProfiles().length || !storeRecords.every(item => valid(item.snapshot?.totals?.[key])))) return null;
    return Number(t[key]);
  }

  const formatDate = date => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});
  const todayKey = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; };
  function dailyRevenue() {
    if (selectedStore !== 'all') return RevenueHistory.parseSeries(snapshot().totals?.dailyRevenue);
    const profiles = getStoreProfiles();
    if (!profiles.length || storeRecords.length !== profiles.length || profiles.some(profile => !storeRecords.some(item => item.storeKey === profile.key))) return [];
    return RevenueHistory.combineSeries(storeRecords.map(item => RevenueHistory.parseSeries(item.snapshot?.totals?.dailyRevenue)));
  }
  function revenueBreakdown(rows) {
    if (rows.length) {
      const total = key => rows.every(row => row[key] !== null) ? rows.reduce((sum, row) => sum + row[key], 0) : null;
      return {label:'Recorded days', gaming:total('gaming'), food:total('food')};
    }
    return {label:'Selected period', gaming:null, food:null};
  }
  function breakdownHtml(breakdown) {
    const show = value => value === null || !Number.isFinite(value) ? '—' : money(value);
    return `<div class="revenue-breakdown"><div class="breakdown-label">${breakdown.label}</div><div><span>Gaming revenue</span><strong>${show(breakdown.gaming)}</strong></div><div><span>Food revenue</span><strong>${show(breakdown.food)}</strong></div></div>`;
  }
  function chartHtml(rows, period, today, hasHistory) {
    const bounds = RevenueHistory.periodBounds(period, today, rows[0]?.date, customRangeStart, customRangeEnd);
    const first = Date.parse(`${bounds.start}T00:00:00Z`), last = Date.parse(`${bounds.end}T00:00:00Z`);
    const max = Math.max(...rows.map(row => row.revenue), 0), scale = max || 1;
    const points = rows.map(row => ({...row, x:first === last ? 50 : (Date.parse(`${row.date}T00:00:00Z`) - first) / (last - first) * 100, y:90 - row.revenue / scale * 80}));
    const segments = [];
    points.forEach(point => {
      const segment = segments[segments.length-1];
      if (!segment || Date.parse(`${point.date}T00:00:00Z`) - Date.parse(`${segment[segment.length-1].date}T00:00:00Z`) > 86400000) segments.push([point]);
      else segment.push(point);
    });
    const line = segment => segment.slice(1).reduce((path, point, index) => { const previous=segment[index], middle=(previous.x+point.x)/2; return `${path} C ${middle} ${previous.y} ${middle} ${point.y} ${point.x} ${point.y}`; }, `M ${segment[0].x} ${segment[0].y}`);
    const paths = segments.filter(segment => segment.length > 1).map(segment => { const path=line(segment); return `<path class="area-fill" d="${path} L ${segment[segment.length-1].x} 90 L ${segment[0].x} 90 Z"/><path class="area-line" d="${path}"/>`; }).join('');
    const middle = new Date((first + last) / 2).toISOString().slice(0,10);
    const ticks = first === last ? `<span style="left:50%" class="only">${formatDate(bounds.start)}</span>` : [bounds.start, middle, bounds.end].map((date,index) => `<span style="left:${index * 50}%" class="${index === 0 ? 'first' : index === 2 ? 'last' : ''}">${formatDate(date)}</span>`).join('');
    const empty = rows.length ? '' : `<div class="chart-empty"><strong>${hasHistory ? 'No revenue records in this date range' : 'No daily revenue history in the latest POS sync'}</strong><span>${hasHistory ? 'Try a wider date interval to see recorded revenue.' : 'In POS, open Settings → Owner Cloud Connection, tap Sync now, then refresh this dashboard.'}</span></div>`;
    return `<div class="daily-chart" role="group" aria-label="Daily revenue from ${formatDate(bounds.start)} to ${formatDate(bounds.end)}${rows.length ? `, ${rows.length} recorded days` : ', no daily data yet'}"><div class="chart-values" aria-hidden="true"><span>${money(max)}</span><span>${money(max/2)}</span><span>${money(0)}</span></div><div class="chart-body"><div class="chart-canvas"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="revenue-area-gradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#a783d8" stop-opacity=".3"/><stop offset="100%" stop-color="#a783d8" stop-opacity="0"/></linearGradient></defs><g class="daily-grid"><line x1="0" y1="10" x2="100" y2="10"/><line x1="0" y1="50" x2="100" y2="50"/><line x1="0" y1="90" x2="100" y2="90"/></g>${paths}</svg>${points.map(point => `<button type="button" class="daily-point" style="left:${point.x}%;top:${point.y}%" data-x="${point.x}" data-y="${point.y}" data-date="${point.date}" data-value="${point.revenue}" aria-label="${formatDate(point.date)}: ${money(point.revenue)}"><span></span></button>`).join('')}<div class="chart-tooltip" hidden><span></span><strong></strong></div>${empty}</div><div class="chart-dates">${ticks}</div></div></div><p class="chart-caption">${rows.length} recorded ${rows.length === 1 ? 'day' : 'days'} in the selected range · Missing days are not treated as zero</p>`;
  }
  function revenueContent(t) {
    const today = todayKey();
    const history = dailyRevenue();
    const rows = RevenueHistory.filterPeriod(history, revenuePeriod, today, customRangeStart, customRangeEnd);
    const month = revenuePeriod === 'monthly' ? snapshotTotal(t, 'monthRevenue') : null;
    const sum = rows.reduce((total,row) => total + row.revenue, 0);
    const total = month !== null ? month : rows.length && Number.isFinite(sum) ? sum : null;
    const label = revenuePeriod === 'custom' ? `Custom · ${formatDate(customRangeStart)} – ${formatDate(customRangeEnd)}` : month !== null ? 'Month to date' : rows.length ? `Revenue · ${rows.length} recorded ${rows.length === 1 ? 'day' : 'days'}` : 'Revenue';
    const chart = chartHtml(rows, revenuePeriod, today, history.length > 0);
    const picker = revenuePeriod === 'custom' ? `<form class="custom-date-range" id="custom-revenue-range" novalidate><label for="custom-revenue-start">From date<input id="custom-revenue-start" name="start" type="date" value="${customRangeStart}" max="${today}" required></label><label for="custom-revenue-end">To date<input id="custom-revenue-end" name="end" type="date" value="${customRangeEnd}" max="${today}" required></label><button type="submit">Apply range</button><p class="custom-range-error" role="status" aria-live="polite"></p></form>` : '';
    const context = revenuePeriod === 'custom' ? rows.length ? 'Selected date range' : 'No daily data' : month !== null ? 'Latest POS total' : rows.length ? 'Available daily data' : 'No daily data';
    return `${picker}<div class="revenue-summary"><div><span>${label}</span><strong>${total === null ? '—' : money(total)}</strong></div><span class="revenue-context">${context}</span></div>${chart}${breakdownHtml(revenueBreakdown(rows))}`;
  }

  const pageContent = document.getElementById('page-content');
  pageContent.addEventListener('click', (event) => {
    const button = event.target.closest('[data-revenue-period]');
    if (!button || !periods.some(([id]) => id === button.dataset.revenuePeriod)) return;
    revenuePeriod = button.dataset.revenuePeriod;
    if (revenuePeriod === 'custom' && !customRangeStart) {
      customRangeEnd = todayKey();
      const start = new Date(`${customRangeEnd}T00:00:00Z`);
      start.setUTCDate(start.getUTCDate() - 6);
      customRangeStart = start.toISOString().slice(0,10);
    }
    button.parentElement.querySelectorAll('[data-revenue-period]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    document.getElementById('revenue-content').innerHTML = revenueContent(snapshot().totals || {});
  });
  pageContent.addEventListener('submit', event => {
    const form = event.target.closest('#custom-revenue-range');
    if (!form) return;
    event.preventDefault();
    const start = form.querySelector('[name="start"]').value, end = form.querySelector('[name="end"]').value;
    if (!RevenueHistory.periodBounds('custom', todayKey(), null, start, end)) {
      form.querySelector('.custom-range-error').textContent = 'Choose a valid date range that ends today or earlier.';
      return;
    }
    customRangeStart = start;
    customRangeEnd = end;
    document.getElementById('revenue-content').innerHTML = revenueContent(snapshot().totals || {});
  });
  function showPoint(canvas, point) {
    const tooltip = canvas.querySelector('.chart-tooltip');
    tooltip.style.setProperty('--point-x', `${point.dataset.x}%`);
    tooltip.style.setProperty('--point-y', `${point.dataset.y}%`);
    tooltip.querySelector('span').textContent = formatDate(point.dataset.date);
    tooltip.querySelector('strong').textContent = money(Number(point.dataset.value));
    tooltip.hidden = false;
  }
  pageContent.addEventListener('pointermove', event => {
    const canvas = event.target.closest('.chart-canvas');
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect(), x = (event.clientX - bounds.left) / bounds.width * 100;
    const points = [...canvas.querySelectorAll('.daily-point')];
    if (points.length) showPoint(canvas, points.reduce((best, point) => Math.abs(Number(point.dataset.x)-x) < Math.abs(Number(best.dataset.x)-x) ? point : best));
  });
  pageContent.addEventListener('pointerout', event => { const canvas=event.target.closest('.chart-canvas'); if (canvas && !canvas.contains(event.relatedTarget)) canvas.querySelector('.chart-tooltip').hidden=true; });
  pageContent.addEventListener('focusin', event => { const point=event.target.closest('.daily-point'); if(point) showPoint(point.closest('.chart-canvas'),point); });
  pageContent.addEventListener('focusout', event => { const point=event.target.closest('.daily-point'); if(point && !point.closest('.chart-canvas').contains(event.relatedTarget)) point.closest('.chart-canvas').querySelector('.chart-tooltip').hidden=true; });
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
