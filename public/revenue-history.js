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
  function filterPeriod(rows, period, today) {
    const end = dateValue(today);
    if (!end || !['7d','1m','3m','6m','1y'].includes(period)) return [];
    let start;
    if (period === '7d') { start = new Date(end); start.setUTCDate(start.getUTCDate() - 6); }
    else if (period === '1m') start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    else {
      const months = { '3m':3, '6m':6, '1y':12 }[period];
      const monthStart = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months, 1));
      const lastDay = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
      start = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), Math.min(end.getUTCDate(), lastDay)));
      start.setUTCDate(start.getUTCDate() + 1);
    }
    const from = start.toISOString().slice(0,10);
    return rows.filter(row => row.date >= from && row.date <= today);
  }
  globalThis.RevenueHistory = { parseSeries, combineSeries, filterPeriod };
})();
