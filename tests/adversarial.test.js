const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { analyze } = require('../src/analysis/analyzer');
const { RULE_VERSIONS } = require('../src/core/constants');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'adversarial-cases.json'), 'utf8'));

function ruleIdsFor(item) {
  const line = JSON.stringify({
    event_id: `adv-${item.id}`, event_time: '2026-11-04T02:00:00Z',
    service: 'web', session_id: 'adv-session', route: item.route, status: item.status,
    http_user_agent: item.agent || '-',
  });
  const report = analyze(line, 'adversarial.jsonl');
  return report.alerts.map(alert => alert.ruleId).sort();
}

test('对抗样本集结构完整，版本与当前默认规则一致', () => {
  assert.equal(fixture.ruleVersion, RULE_VERSIONS.baseline);
  const ids = new Set();
  for (const item of fixture.cases) {
    assert.ok(item.id && !ids.has(item.id), `样本 id 重复或缺失：${item.id}`);
    ids.add(item.id);
    assert.ok(item.category && item.route && item.note);
    assert.ok(Array.isArray(item.expectedRules));
    assert.equal(typeof item.gap, 'boolean');
    if (item.gap) assert.equal(item.expectedRules.length, 0, `缺口样本不应声明期望规则：${item.id}`);
    if (item.expectedRules.length) assert.equal(item.gap, false, `应命中的样本不应标为缺口：${item.id}`);
  }
  assert.ok(fixture.cases.filter(item => item.gap).length >= 3);
  assert.ok(fixture.cases.filter(item => !item.gap && !item.expectedRules.length).length >= 2);
});

test('编码、大小写与多层编码样本：应命中的逐条命中，良性近形不误报', () => {
  for (const item of fixture.cases.filter(entry => !entry.gap)) {
    assert.deepEqual(ruleIdsFor(item), [...item.expectedRules].sort(), `${item.id}（${item.category}）`);
  }
});

test('已知缺口逐条显式记录：当前规则不产生告警，缺口不伪装成已覆盖', () => {
  for (const item of fixture.cases.filter(entry => entry.gap)) {
    assert.deepEqual(ruleIdsFor(item), [], `缺口样本 ${item.id} 的现状应与记录一致（${item.note}）`);
  }
});
