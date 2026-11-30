import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/revenue-history.js';

const { parseSeries, combineSeries, combineStoreHistories, filterPeriod, periodBounds } = globalThis.RevenueHistory;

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

test('All Stores chart sums each available date instead of requiring a date in every store', () => {
  const records = [
    {snapshot:{totals:{dailyRevenue:[{date:'2026-11-01',revenue:100,gamingRevenue:80,foodRevenue:20},{date:'2026-11-02',revenue:50,gamingRevenue:50,foodRevenue:0}]}}},
    {snapshot:{totals:{dailyRevenue:[{date:'2026-11-01',revenue:40,gamingRevenue:30,foodRevenue:10},{date:'2026-11-03',revenue:70,gamingRevenue:60,foodRevenue:10}]}}},
  ];
  assert.deepEqual(combineStoreHistories(records), [
    {date:'2026-11-01',revenue:140,gaming:110,food:30},
    {date:'2026-11-02',revenue:50,gaming:50,food:0},
    {date:'2026-11-03',revenue:70,gaming:60,food:10},
  ]);
  assert.deepEqual(combineStoreHistories([records[0],{snapshot:{totals:{}}}]), []);
});

test('Daily, Weekly, Monthly, and All history filter to the expected dates', () => {
  const rows = parseSeries(['2025-11-29','2026-08-29','2026-08-30','2026-10-31','2026-11-01','2026-11-23','2026-11-29','2026-11-30'].map(date=>({date,revenue:1})));
  assert.deepEqual(filterPeriod(rows,'daily','2026-11-29').map(row=>row.date), ['2026-11-29']);
  assert.deepEqual(filterPeriod(rows,'weekly','2026-11-29').map(row=>row.date), ['2026-11-23','2026-11-29']);
  assert.deepEqual(filterPeriod(rows,'monthly','2026-11-29').map(row=>row.date), ['2026-11-01','2026-11-23','2026-11-29']);
  assert.deepEqual(filterPeriod(rows,'all','2026-11-29').map(row=>row.date), ['2025-11-29','2026-08-29','2026-08-30','2026-10-31','2026-11-01','2026-11-23','2026-11-29']);
});

test('chart period boundaries include date-to-date weekly and month-to-date monthly views', () => {
  assert.deepEqual(periodBounds('daily','2026-11-30'), {start:'2026-11-30',end:'2026-11-30'});
  assert.deepEqual(periodBounds('weekly','2026-11-30'), {start:'2026-11-24',end:'2026-11-30'});
  assert.deepEqual(periodBounds('monthly','2026-11-30'), {start:'2026-11-01',end:'2026-11-30'});
  assert.deepEqual(periodBounds('all','2026-11-30','2025-11-29'), {start:'2025-11-29',end:'2026-11-30'});
  assert.deepEqual(periodBounds('all','2026-11-30'), {start:'2026-11-24',end:'2026-11-30'});
  assert.equal(periodBounds('unsupported','2026-11-30'), null);
});

test('custom date ranges filter inclusively and reject invalid, reversed, and future dates', () => {
  const rows = parseSeries(['2026-10-31','2026-11-01','2026-11-23','2026-11-29','2026-11-30'].map(date=>({date,revenue:1})));
  assert.deepEqual(filterPeriod(rows,'custom','2026-11-30','2026-11-01','2026-11-29').map(row=>row.date), ['2026-11-01','2026-11-23','2026-11-29']);
  assert.deepEqual(periodBounds('custom','2026-11-30',null,'2026-11-01','2026-11-29'), {start:'2026-11-01',end:'2026-11-29'});
  assert.equal(periodBounds('custom','2026-11-30',null,'2026-11-29','2026-11-01'), null);
  assert.equal(periodBounds('custom','2026-11-30',null,'2026-02-30','2026-03-01'), null);
  assert.equal(periodBounds('custom','2026-11-30',null,'2026-11-01','2026-12-01'), null);
});
