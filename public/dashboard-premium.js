/* Connected-dashboard Overview enhancement; relies on the existing app renderers and snapshot data. */
(() => {
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  window.renderOverview = function renderOverview() {
    const s = snapshot();
    const t = s.totals || {};
    const a = s.active || {};
    const i = s.inventory || {};
    const updatedAt = s.syncedAt || record?.updatedAt;
    const syncLabel = updatedAt
      ? new Date(updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
      : 'Awaiting first snapshot';
    const dateLabel = new Date().toLocaleDateString('en-IN', {
      weekday: 'long', day: 'numeric', month: 'long'
    });
    const businessName = escapeHtml(s.cafe?.name || 'your business');

    return `<section class="overview-intro"><div class="overview-intro-copy"><span class="eyebrow">OWNER SNAPSHOT · ${dateLabel}</span><h3>Your business, in clear view.</h3><p>Performance summary for <strong>${businessName}</strong>.</p></div><div class="overview-sync"><span class="connection-indicator"></span><div><b>POS connected</b><small>POS snapshot · ${syncLabel}</small></div></div></section>${renderMetrics()}<div class="grid-2">${panel('Sales snapshot', 'REVENUE SIGNAL', renderChart(), '<span class="tag">SYNCED</span>')}${panel('Gaming floor', 'FLOOR STATUS', `<div class="floor-status"><div class="floor-item"><b>${a.activeSessions || 0}</b><span>ACTIVE SESSIONS</span></div><div class="floor-item"><b>${a.onlineStations || 0}/${a.totalStations || 0}</b><span>STATIONS ONLINE</span></div><div class="floor-item"><b>${t.memberships || 0}</b><span>MEMBER SESSIONS</span></div><div class="floor-item"><b>${t.bookings || 0}</b><span>TOTAL BOOKINGS</span></div></div>`)}</div><div class="grid-equal">${panel('Inventory watch', 'OPERATIONS', `<div class="list"><div class="list-row"><span>Tracked items</span><b>${i.trackedItems || 0}</b></div><div class="list-row"><span>Low stock alerts</span><b>${i.lowStock || 0}</b></div><div class="list-row"><span>Station capacity</span><b>${a.totalStations || 0}</b></div></div>`)}${panel('Connection details', 'CLOUD HEALTH', healthHtml())}</div>`;
  };

  // Refresh once if a stored API key rendered the dashboard before this script loaded.
  const appView = document.getElementById('app-view');
  if (appView && !appView.hidden && typeof window.renderPage === 'function') window.renderPage();
})();
