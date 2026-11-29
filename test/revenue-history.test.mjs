import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/revenue-history.js';

const { parseSeries, combineSeries, filterPeriod } = globalThis.RevenueHistory;

test('daily history validates dates and amounts, keeps zero, and sorts without filling gaps', () => {
  const rows = parseSeries([{date:'2026-11-03', revenue:0, gamingRevenue:0, foodRevenue:0}, {date:'2026-11-01', revenue:120, gamingRevenue:100, foodRevenue:20}]);
  assert.deepEqual(rows.map(row => [row.date,row.revenue]), [['2026-11-01',120],['2026-11-03',0]]);
  assert.equal(parseSeries([{date:'2026-02-30',revenue:1}]).length, 0);
  assert.equal(parseSeries([{date:'2026-11-01',revenue:-1}]).length, 0);
  assert.equal(parseSeries([{date:'2026-11-01',revenue:1},{date:'2026-11-01',revenue:2}]).length, 0);
  assert.equal(parseSeries([{date:'2026-11-01',revenue:'100'}]).length, 0);
});

test('multi-store history includes only dates supplied by every store', () => {
  const first = parseSeries([{date:'2026-11-01',revenue:100,gamingRevenue:80,foodRevenue:20},{date:'2026-11-02',revenue:50}]);
  const second = parseSeries([{date:'2026-11-01',revenue:40,gamingRevenue:30,foodRevenue:10},{date:'2026-11-03',revenue:70}]);
  assert.deepEqual(combineSeries([first,second]), [{date:'2026-11-01',revenue:140,gaming:110,food:30}]);
  assert.deepEqual(combineSeries([first,[]]), []);
  assert.equal(combineSeries([first,parseSeries([{date:'2026-11-01',revenue:40}])])[0].gaming, null);
});

test('period selection uses calendar dates, month to date, and inclusive seven days', () => {
  const rows = parseSeries(['2025-11-29','2026-08-30','2026-10-31','2026-11-01','2026-11-23','2026-11-29','2026-11-30'].map(date=>({date,revenue:1})));
  assert.deepEqual(filterPeriod(rows,'7d','2026-11-29').map(row=>row.date), ['2026-11-23','2026-11-29']);
  assert.deepEqual(filterPeriod(rows,'1m','2026-11-29').map(row=>row.date), ['2026-11-01','2026-11-23','2026-11-29']);
  assert.deepEqual(filterPeriod(rows,'3m','2026-11-29').map(row=>row.date), ['2026-08-30','2026-10-31','2026-11-01','2026-11-23','2026-11-29']);
  assert.deepEqual(filterPeriod(rows,'1y','2026-11-29').map(row=>row.date), ['2026-08-30','2026-10-31','2026-11-01','2026-11-23','2026-11-29']);
});
