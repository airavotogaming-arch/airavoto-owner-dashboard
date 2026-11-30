/* Optional daily POS totals. Missing dates are unknown, never zero-filled. */
(() => {
  const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const dateValue = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
  };
  function parseSeries(value) {
    if (!Array.isArray(value) || value.length > 3660) return [];
    const dates = new Set();
    const result = [];
    for (const item of value) {
      if (!item || !dateValue(item.date) || !amount(item.revenue) || dates.has(item.date)) return [];
      dates.add(item.date);
      result.push({date:item.date, revenue:item.revenue, gaming:amount(item.gamingRevenue) ? item.gamingRevenue : null, food:amount(item.foodRevenue) ? item.foodRevenue : null});
    }
    return result.sort((a,b) => a.date.localeCompare(b.date));
  }
  function combineSeries(series) {
    if (!series.length || series.some(rows => !rows.length)) return [];
    const maps = series.map(rows => new Map(rows.map(row => [row.date, row])));
    return series[0].filter(row => maps.every(map => map.has(row.date))).map(row => {
      const values = maps.map(map => map.get(row.date));
      const sum = key => values.every(item => item[key] !== null) ? values.reduce((total,item) => total + item[key], 0) : null;
      return {date:row.date, revenue:sum('revenue'), gaming:sum('gaming'), food:sum('food')};
    }).filter(row => Number.isFinite(row.revenue));
  }
  function combineStoreHistories(records) {
    if (!Array.isArray(records) || !records.length) return [];
    return combineSeries(records.map(record => parseSeries(record?.snapshot?.totals?.dailyRevenue)));
  }
  function periodBounds(period, today, historyStart = null, customStart = null, customEnd = null) {
    const end = dateValue(today);
    if (!end) return null;
    if (period === 'custom') {
      const from = dateValue(customStart), to = dateValue(customEnd);
      if (!from || !to || from > to || to > end) return null;
      return {start: customStart, end: customEnd};
    }
    if (!['daily','weekly','monthly','all'].includes(period)) return null;
    let start;
    if (period === 'daily') start = new Date(end);
    else if (period === 'weekly') { start = new Date(end); start.setUTCDate(start.getUTCDate() - 6); }
    else if (period === 'monthly') start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    else start = dateValue(historyStart) || new Date(end.getTime() - 6 * 86400000);
    return {start: start.toISOString().slice(0,10), end: today};
  }
  function filterPeriod(rows, period, today, customStart = null, customEnd = null) {
    const bounds = periodBounds(period, today, null, customStart, customEnd);
    if (!bounds) return [];
    if (period === 'all') return rows.filter(row => row.date <= today);
    const {start: from, end: through} = bounds;
    return rows.filter(row => row.date >= from && row.date <= through);
  }
  globalThis.RevenueHistory = { parseSeries, combineSeries, combineStoreHistories, filterPeriod, periodBounds };
})();
