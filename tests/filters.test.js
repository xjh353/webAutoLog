const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesAlert, filterAlerts, ruleOptions, dispositionCounts, DISPOSITIONS } = require('../public/filters');

const alerts = [
  { ruleId: 'sql_injection', rule: '疑似 SQL 注入', severity: 'high', disposition: 'NEW', ip: '198.51.100.77', path: '/search?q=union', evidence: 'GET /search · HTTP 400', eventIds: ['e-1'] },
  { ruleId: 'scanner', rule: '自动化扫描工具', severity: 'medium', disposition: 'TRIAGED', ip: '203.0.113.88', path: '/.env', evidence: 'gobuster', eventIds: ['e-2'] },
  { ruleId: 'sql_injection', rule: '疑似 SQL 注入', severity: 'high', disposition: 'DISMISSED', ip: '192.0.2.10', path: '/report', evidence: 'or 1=1', eventIds: ['e-3'] },
];

test('没有 disposition 字段的旧告警按待分诊（NEW）处理', () => {
  assert.equal(matchesAlert({ ruleId: 'x', severity: 'high' }, { status: 'NEW' }), true);
  assert.equal(matchesAlert({ ruleId: 'x', severity: 'high', disposition: 'TRIAGED' }, { status: 'NEW' }), false);
});

test('级别、处置状态、规则三个维度独立生效，默认全部放行', () => {
  assert.equal(filterAlerts(alerts, {}).length, 3);
  assert.deepEqual(filterAlerts(alerts, { severity: 'high' }).map(a => a.ip), ['198.51.100.77', '192.0.2.10']);
  assert.deepEqual(filterAlerts(alerts, { status: 'TRIAGED' }).map(a => a.ruleId), ['scanner']);
  assert.deepEqual(filterAlerts(alerts, { rule: 'sql_injection' }).map(a => a.ip), ['198.51.100.77', '192.0.2.10']);
  assert.deepEqual(filterAlerts(alerts, { severity: 'high', status: 'DISMISSED' }).map(a => a.ip), ['192.0.2.10']);
});

test('搜索框覆盖 IP、规则名、路径、证据与事件 ID，并忽略大小写和首尾空白', () => {
  assert.deepEqual(filterAlerts(alerts, { query: 'gobuster' }).map(a => a.ip), ['203.0.113.88']);
  assert.deepEqual(filterAlerts(alerts, { query: 'E-3' }).map(a => a.ip), ['192.0.2.10']);
  assert.deepEqual(filterAlerts(alerts, { query: ' sql ' }).map(a => a.ip), ['198.51.100.77', '192.0.2.10']);
  assert.equal(filterAlerts(alerts, { query: '   ' }).length, 3, '纯空白不应把所有告警过滤掉');
});

test('规则下拉按规则去重，保持检测顺序并给出中文名', () => {
  assert.deepEqual(ruleOptions(alerts), [
    { value: 'sql_injection', label: '疑似 SQL 注入' },
    { value: 'scanner', label: '自动化扫描工具' },
  ]);
  assert.deepEqual(ruleOptions(null), []);
  assert.deepEqual(ruleOptions([{ rule: '无 ID 的脏数据' }]), []);
});

test('处置计数给出总数、待分诊数和各状态数', () => {
  const counts = dispositionCounts(alerts);
  assert.equal(counts.all, 3);
  assert.equal(counts.NEW, 1);
  assert.equal(counts.TRIAGED, 1);
  assert.equal(counts.DISMISSED, 1);
  assert.equal(counts.CONFIRMED, 0);
  assert.deepEqual(dispositionCounts(null), { all: 0, NEW: 0, TRIAGED: 0, CONFIRMED: 0, DISMISSED: 0, CLOSED: 0 });
  assert.deepEqual(DISPOSITIONS, ['NEW', 'TRIAGED', 'CONFIRMED', 'DISMISSED', 'CLOSED']);
});
