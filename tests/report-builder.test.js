const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReport } = require('../src/analysis/report-builder');

const base = {
  datasetId: 'd1', filename: 'a.log', ruleVersion: 'P2-R1', strategy: 'baseline',
  rejected: [], alerts: [], suppressed: [],
};

test('正常报告汇总错误率与告警计数', () => {
  const events = [
    { time: '2026-11-04T02:00:00.000Z', ip: '1.2.3.4', status: 200 },
    { time: '2026-11-04T02:00:01.000Z', ip: '1.2.3.4', status: 500 },
    { time: '2026-11-04T02:00:02.000Z', ip: '5.6.7.8', status: 404 },
  ];
  const alerts = [{ severity: 'high', ip: '1.2.3.4' }];
  const report = buildReport({ ...base, events, alerts });
  assert.equal(report.summary.total, 3);
  assert.equal(report.summary.errorRate, 66.7);
  assert.equal(report.summary.highCount, 1);
  assert.equal(report.summary.from, events[0].time);
  assert.equal(report.summary.to, events[2].time);
});

test('空事件集合的错误率为 0 而不是 NaN', () => {
  const report = buildReport({ ...base, events: [] });
  assert.equal(report.summary.errorRate, 0);
  assert.equal(Number.isNaN(report.summary.errorRate), false);
  assert.equal(JSON.parse(JSON.stringify(report)).summary.errorRate, 0);
});
