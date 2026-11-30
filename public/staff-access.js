const STAFF_ACCESS_STORAGE = 'airavoto.owner.staff-access';
const STAFF_ACCESS_PAGES = [
  { key: 'dashboard', label: 'Dashboard', help: 'Current sessions and daily overview' },
  { key: 'history', label: 'History', help: 'Past bookings and session details' },
  { key: 'pass-sessions', label: 'Pass Sessions', help: 'Memberships and pass balances' },
  { key: 'reports', label: 'Reports', help: 'Sales totals and transaction reports' },
  { key: 'food', label: 'Food', help: 'Food orders and menu' },
  { key: 'inventory', label: 'Inventory', help: 'Stock and product records' },
  { key: 'expenses', label: 'Expenses', help: 'Business expenses' },
  { key: 'analytics', label: 'Analytics', help: 'Business trends and summaries' },
  { key: 'website-profile', label: 'Website Profile', help: 'Public business profile and listing' },
  { key: 'maintenance', label: 'Maintenance', help: 'Device maintenance information' },
  { key: 'activity-logs', label: 'Activity Logs', help: 'Records of actions in the app' },
];

function staffAccessDefaults() {
  return { pages: Object.fromEntries(STAFF_ACCESS_PAGES.map((page) => [page.key, true])), allowChanges: true };
}

function staffAccessRead() {
  try {
    const saved = JSON.parse(localStorage.getItem(STAFF_ACCESS_STORAGE) || 'null');
    if (saved && typeof saved === 'object') return { ...staffAccessDefaults(), ...saved, pages: { ...staffAccessDefaults().pages, ...(saved.pages || {}) } };
  } catch {}
  const synced = snapshot().staff?.accessSettings || snapshot().staff?.access || {};
  return { ...staffAccessDefaults(), ...synced, pages: { ...staffAccessDefaults().pages, ...(synced.pages || {}) } };
}

function staffAccessSave(settings) {
  localStorage.setItem(STAFF_ACCESS_STORAGE, JSON.stringify(settings));
  if (!snapshot().staff || typeof snapshot().staff !== 'object') snapshot().staff = {};
  snapshot().staff.accessSettings = settings;
}

function staffAccessToggle(key, checked) {
  const settings = staffAccessRead();
  const visibleCount = STAFF_ACCESS_PAGES.filter((page) => page.key !== key && settings.pages[page.key] !== false).length;
  if (!checked && visibleCount === 0) {
    const status = $('staff-access-status');
    if (status) status.textContent = 'Keep at least one page available to staff.';
    return;
  }
  settings.pages[key] = checked;
  staffAccessSave(settings);
  renderPage();
}

function renderStaffAccess() {
  const settings = staffAccessRead();
  const visibleCount = STAFF_ACCESS_PAGES.filter((page) => settings.pages[page.key] !== false).length;
  return `<div class="staff-access-page">
    <section class="staff-access-intro"><div><span class="eyebrow">OWNER CONTROL</span><h3>Staff Access</h3><p>Choose what staff can open and whether they can make changes. Admins always keep full access.</p></div><div class="staff-access-badge"><i></i><span><b>${visibleCount} PAGES AVAILABLE</b><small>Policy saved for this owner dashboard</small></span></div></section>
    <div id="staff-access-status" class="staff-access-status" role="status" aria-live="polite">Changes save automatically in this owner dashboard.</div>
    <section class="panel"><div class="panel-head"><div><span class="eyebrow">VISIBILITY</span><h3>What staff can see</h3></div><span class="tag">${visibleCount}/${STAFF_ACCESS_PAGES.length} ON</span></div><div class="staff-access-list">${STAFF_ACCESS_PAGES.map((page) => `<label class="staff-access-row"><span><b>${page.label}</b><small>${page.help}</small></span><input type="checkbox" data-staff-access-page="${page.key}" ${settings.pages[page.key] !== false ? 'checked' : ''} aria-label="Allow staff to open ${page.label}"><i class="access-switch" aria-hidden="true"></i></label>`).join('')}</div><p class="staff-access-note">Settings and Staff Access remain owner-only.</p></section>
    <section class="panel"><div class="panel-head"><div><span class="eyebrow">EDITING</span><h3>Can staff make changes?</h3></div></div><label class="staff-access-row"><span><b>Allow staff to add, edit or delete</b><small>Turn this off for view-only access to bookings, food, stock and pass management.</small></span><input type="checkbox" id="staff-access-allow-changes" ${settings.allowChanges !== false ? 'checked' : ''} aria-label="Allow staff to make changes"><i class="access-switch" aria-hidden="true"></i></label></section>
    <p class="staff-access-readonly">Owner view · Staff enforcement remains controlled by the connected POS policy.</p>
  </div>`;
}

function bindStaffAccessEvents() {
  document.querySelectorAll('[data-staff-access-page]').forEach((input) => input.addEventListener('change', (event) => staffAccessToggle(event.target.dataset.staffAccessPage, event.target.checked)));
  $('staff-access-allow-changes')?.addEventListener('change', (event) => {
    const settings = staffAccessRead();
    settings.allowChanges = event.target.checked;
    staffAccessSave(settings);
    const status = $('staff-access-status');
    if (status) status.textContent = 'Staff edit permission saved.';
  });
}
