function staffEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function staffDate(value, withDate = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return staffEscape(value);
  return new Intl.DateTimeFormat(undefined, withDate
    ? { dateStyle: 'medium', timeStyle: 'short' }
    : { timeStyle: 'short' }).format(date);
}

function staffDuration(start, end) {
  if (!start) return '—';
  const from = new Date(start).getTime();
  const to = end ? new Date(end).getTime() : Date.now();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return '—';
  const minutes = Math.floor((to - from) / 60000);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

function staffPermissionItems(value) {
  if (Array.isArray(value)) return value.map((item) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') return item.label || item.name || item.action || '';
    return '';
  }).filter(Boolean);
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => {
      if (item === true) return [key];
      if (Array.isArray(item)) return item.map((entry) => `${key}: ${typeof entry === 'string' ? entry : (entry?.label || entry?.name || '')}`).filter((entry) => !entry.endsWith(': '));
      if (item && typeof item === 'object') return Object.entries(item).filter(([, allowed]) => allowed === true).map(([name]) => `${key}: ${name}`);
      return [];
    });
  }
  return [];
}

function staffPageData() {
  const source = snapshot().staff && typeof snapshot().staff === 'object' ? snapshot().staff : {};
  const attendance = Array.isArray(source.attendance) ? source.attendance : (Array.isArray(snapshot().staffAttendance) ? snapshot().staffAttendance : []);
  const activity = Array.isArray(source.activity) ? source.activity : (Array.isArray(snapshot().staffActivity) ? snapshot().staffActivity : []);
  return { attendance, activity, permissions: source.permissions || snapshot().staffPermissions || {} };
}

function staffAttendanceRow(item) {
  const name = item.staffName || item.fullName || item.name || item.username || 'Staff member';
  const role = item.role || item.position || 'Staff';
  const checkIn = item.clockInAt || item.checkInAt || item.inAt || item.startTime || '';
  const checkOut = item.clockOutAt || item.checkOutAt || item.outAt || item.endTime || '';
  const rawStatus = String(item.status || '').toLowerCase();
  const isOnShift = !checkOut && !['off', 'off shift', 'clocked-out', 'clocked out', 'completed', 'closed'].includes(rawStatus);
  const status = rawStatus ? item.status : (isOnShift ? 'On shift' : 'Off shift');
  return `<tr><td><strong>${staffEscape(name)}</strong><small>${staffEscape(role)}</small></td><td>${staffDate(checkIn)}</td><td>${staffDate(checkOut)}</td><td>${staffDuration(checkIn, checkOut)}</td><td><span class="staff-status ${isOnShift ? 'is-on' : 'is-off'}"><i></i>${staffEscape(status)}</span></td></tr>`;
}

function staffActivityRow(item) {
  const name = item.staffName || item.fullName || item.name || item.username || item.userId || 'Staff member';
  const action = item.action || item.event || item.type || 'Activity recorded';
  const details = item.details || item.description || item.entity || '';
  const date = item.createdAt || item.timestamp || item.at || '';
  return `<article class="staff-activity-row"><span class="staff-activity-mark">${staffEscape(String(action).slice(0, 1).toUpperCase())}</span><div class="staff-activity-copy"><strong>${staffEscape(name)} <span>${staffEscape(action)}</span></strong><small>${staffEscape(details)}</small></div><time>${staffDate(date, true)}</time></article>`;
}

function staffPermissionCard(title, kicker, items, emptyText) {
  const list = items.length
    ? `<ul>${items.map((item) => `<li><span aria-hidden="true">✓</span>${staffEscape(item)}</li>`).join('')}</ul>`
    : `<p class="staff-empty-inline">${emptyText}</p>`;
  return `<article class="panel staff-permission-card"><div class="panel-head"><div><span class="eyebrow">${kicker}</span><h3>${title}</h3></div></div>${list}</article>`;
}

function renderStaffPage() {
  const { attendance, activity, permissions } = staffPageData();
  const today = new Date().toLocaleDateString();
  const onShift = attendance.filter((item) => {
    const checkOut = item.clockOutAt || item.checkOutAt || item.outAt || item.endTime;
    const status = String(item.status || '').toLowerCase();
    return !checkOut && !['off', 'off shift', 'clocked-out', 'clocked out', 'completed', 'closed'].includes(status);
  });
  const checkInsToday = attendance.filter((item) => {
    const checkIn = item.clockInAt || item.checkInAt || item.inAt || item.startTime;
    return checkIn && new Date(checkIn).toLocaleDateString() === today;
  }).length;
  const checkOutsToday = attendance.filter((item) => {
    const checkOut = item.clockOutAt || item.checkOutAt || item.outAt || item.endTime;
    return checkOut && new Date(checkOut).toLocaleDateString() === today;
  }).length;
  const hoursToday = attendance.reduce((sum, item) => {
    const checkIn = item.clockInAt || item.checkInAt || item.inAt || item.startTime;
    const checkOut = item.clockOutAt || item.checkOutAt || item.outAt || item.endTime;
    if (!checkIn || new Date(checkIn).toLocaleDateString() !== today) return sum;
    const duration = staffDuration(checkIn, checkOut);
    const match = duration.match(/^(\d+)h (\d+)m$/);
    return match ? sum + Number(match[1]) + Number(match[2]) / 60 : sum;
  }, 0);
  const latestActivity = [...activity].sort((a, b) => new Date(b.createdAt || b.timestamp || b.at || 0) - new Date(a.createdAt || a.timestamp || a.at || 0)).slice(0, 12);
  const onShiftPermissions = staffPermissionItems(permissions.onShift || permissions.on_shift);
  const offShiftPermissions = staffPermissionItems(permissions.offShift || permissions.off_shift);
  const syncedAt = snapshot().syncedAt || record?.updatedAt;
  const noStaffData = !attendance.length && !activity.length && !onShiftPermissions.length && !offShiftPermissions.length;

  return `<div class="staff-page">
    <section class="staff-page-intro"><div><span class="eyebrow">PEOPLE & OPERATIONS</span><h3>Staff activity & attendance</h3><p>Review POS clock-ins, clock-outs, activity, and the access rules synced for each shift state.</p></div><div class="staff-sync-chip"><i></i><span><b>POS SNAPSHOT</b><small>${syncedAt ? `Updated ${staffDate(syncedAt, true)}` : 'Waiting for first sync'}</small></span></div></section>
    ${noStaffData ? `<div class="staff-sync-note"><span>i</span><p><strong>Staff data is not in the current POS sync yet.</strong> This page is connected to the owner API and will populate when the POS sends <code>snapshot.staff.attendance</code>, <code>activity</code>, and shift permissions.</p></div>` : ''}
    <div class="metrics staff-metrics">${metric('ON SHIFT', onShift.length, 'currently clocked in')}${metric('CLOCK-INS', checkInsToday, 'today')}${metric('CLOCK-OUTS', checkOutsToday, 'today')}${metric('HOURS LOGGED', `${hoursToday.toFixed(1)}h`, 'today, including active shifts')}</div>
    <section class="panel staff-table-panel"><div class="panel-head"><div><span class="eyebrow">SHIFT REGISTER</span><h3>Attendance in / out</h3></div><span class="tag">${attendance.length} RECORD${attendance.length === 1 ? '' : 'S'}</span></div><div class="staff-table-wrap"><table class="staff-table"><thead><tr><th>STAFF MEMBER</th><th>IN</th><th>OUT</th><th>HOURS</th><th>STATUS</th></tr></thead><tbody>${attendance.length ? attendance.map(staffAttendanceRow).join('') : '<tr><td colspan="5" class="staff-empty-row">No attendance records have been synced from the POS.</td></tr>'}</tbody></table></div></section>
    <div class="grid-equal staff-lower-grid">${panel('Recent staff activity','LATEST EVENTS',latestActivity.length ? `<div class="staff-activity-list">${latestActivity.map(staffActivityRow).join('')}</div>` : '<p class="staff-empty-inline">No staff activity has been synced from the POS yet.</p>')}${staffPermissionCard('On shift','ACCESS WHEN WORKING',onShiftPermissions,'On-shift permissions are not included in the current POS sync.')}${staffPermissionCard('Off shift','ACCESS WHEN NOT WORKING',offShiftPermissions,'Off-shift permissions are not included in the current POS sync.')}</div>
    <p class="staff-readonly-note">Owner view · Read-only · Attendance and permissions come from the connected POS snapshot.</p>
  </div>`;
}
