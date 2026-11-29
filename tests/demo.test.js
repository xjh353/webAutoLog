const test = require('node:test');
const assert = require('node:assert/strict');
const { demoLog } = require('../src/server/server');
const { analyze } = require('../src/analysis/analyzer');

test('示例日志覆盖各类攻击，且默认生成流程可分析', () => {
  const text = demoLog();
  assert.equal(text.split('\n').length, 102);
  const report = analyze(text, 'demo.log');
  assert.equal(report.summary.total, 102);
  assert.ok(report.alerts.length > 0);
});

test('示例日志跨日时生成合法时间，不出现 24 点', () => {
  const text = demoLog('2026-11-04T22:30:00+08:00');
  assert.equal(/:2[4-9]:/.test(text), false, '不应出现 24 点及以上的非法时间');
  const report = analyze(text, 'cross-day.log');
  assert.equal(report.summary.invalidCount, 0);
  assert.ok(report.events.every(event => /^\d{4}-\d{2}-\d{2}T/.test(event.time)));
});
