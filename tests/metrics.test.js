const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMetrics } = require('../src/analysis/metrics');

const sampleEvents = [
  { time: '2026-11-04T02:00:00.000Z', ip: '192.0.2.1', status: 200 },
  { time: '2026-11-04T02:00:30.000Z', ip: '192.0.2.1', status: 404 },
  { time: '2026-11-04T02:01:00.000Z', ip: '198.51.100.9', status: 500 },
];

test('按状态分组、按分钟与时间线统计，并把告警数归到对应 IP', () => {
  const alerts = [{ ip: '192.0.2.1', severity: 'high' }, { ip: '192.0.2.1', severity: 'medium' }];
  const m = buildMetrics(sampleEvents, alerts);
  assert.deepEqual(m.statusGroups, { success: 1, redirect: 0, clientError: 1, serverError: 1 });
  assert.equal(m.uniqueIps, 2);
  assert.equal(m.timeline.length, 2);
  const source = m.topIps.find(row => row.ip === '192.0.2.1');
  assert.equal(source.requests, 2);
  assert.equal(source.errors, 1);
  assert.equal(source.alerts, 2);
  assert.equal(m.topIps.find(row => row.ip === '198.51.100.9').alerts, 0);
});

test('告警 IP 不在事件集合时不崩溃，也不产生幽灵 IP 统计', () => {
  const alerts = [{ ip: '203.0.113.99', severity: 'high' }];
  const m = buildMetrics(sampleEvents, alerts);
  assert.equal(m.uniqueIps, 2);
  assert.equal(m.topIps.some(row => row.ip === '203.0.113.99'), false);
});

test('空事件集合返回全零分组，不抛异常', () => {
  const m = buildMetrics([], []);
  assert.deepEqual(m.statusGroups, { success: 0, redirect: 0, clientError: 0, serverError: 0 });
  assert.equal(m.uniqueIps, 0);
  assert.deepEqual(m.timeline, []);
  assert.deepEqual(m.topIps, []);
});
