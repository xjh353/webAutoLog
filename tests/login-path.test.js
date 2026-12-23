const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { analyze } = require('../src/analysis/analyzer');
const { isLoginPath } = require('../src/analysis/rules/window-rules');
const { RULE_VERSIONS } = require('../src/core/constants');

const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'login-path-cases.json'), 'utf8'));

// 同一来源、同一会话、60 秒内连续 N 次相同请求，用于验证窗口规则是否命中。
function burst(route, status, count = 5) {
  return Array.from({ length: count }, (_, i) => JSON.stringify({
    event_id: `case-${i}`, event_time: new Date(Date.parse('2026-11-04T02:00:00Z') + i * 1000).toISOString(),
    service: 'web', session_id: 'case-session', route, status,
  })).join('\n');
}

test('登录路径按路径段匹配：固定样本中的正例全部命中、反例全部不命中', () => {
  for (const route of cases.match) assert.equal(isLoginPath(route), true, `应识别为登录路径：${route}`);
  for (const route of cases.noMatch) assert.equal(isLoginPath(route), false, `不应识别为登录路径：${route}`);
});

test('P2-R3 起 /authors、/oauth/callback 的 401/403 不再产生登录失败激增告警', () => {
  for (const route of ['/authors', '/oauth/callback']) {
    for (const status of [401, 403]) {
      const report = analyze(burst(route, status), 'narrow.log');
      assert.equal(report.ruleVersion, RULE_VERSIONS.baseline);
      assert.equal(report.alerts.some(alert => alert.ruleId === 'login_failure'), false, `${route} ${status} 不应命中 login_failure`);
      assert.equal(report.alerts.length, 0, `${route} ${status} 的 5 次请求不应触发任何规则`);
    }
  }
});

test('真实登录入口（/login、/api/auth/signin）仍会触发登录失败激增，且证据可回查', () => {
  for (const route of ['/login', '/api/auth/signin']) {
    const report = analyze(burst(route, 401), 'login.log');
    const alert = report.alerts.find(item => item.ruleId === 'login_failure');
    assert.ok(alert, `${route} 应命中 login_failure`);
    assert.equal(alert.ruleVersion, report.ruleVersion);
    assert.equal(alert.eventIds.length, 5);
    const ids = new Set(report.events.map(event => event.eventId));
    assert.ok(alert.eventIds.every(id => ids.has(id)));
  }
});

test('固定样本文件与当前规则版本一一对应，默认与候选版本标签分别是 P2-R9 / P2-R10', () => {
  assert.equal(cases.ruleVersion, RULE_VERSIONS.baseline);
  assert.equal(RULE_VERSIONS.baseline, 'P2-R9');
  assert.equal(RULE_VERSIONS['approved-load'], 'P2-R10');
  assert.equal(analyze(burst('/login', 401)).ruleVersion, 'P2-R9');
  const approved = analyze(burst('/health', 200, 30), 'load.log',
    { strategy: 'approved-load', approvedLoadSessions: [{ service: 'web', sessionId: 'case-session' }] });
  assert.equal(approved.ruleVersion, 'P2-R10');
  assert.equal(approved.suppressed.length, 1);
  assert.equal(approved.suppressed[0].ruleId, 'request_burst');
});