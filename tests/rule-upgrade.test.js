const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { analyze } = require('../src/analysis/analyzer');
const { RULE_VERSIONS } = require('../src/core/constants');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'adversarial-cases.json'), 'utf8'));
const byId = id => fixture.cases.find(item => item.id === id);

function rulesFor(route, status = 200) {
  const line = JSON.stringify({
    event_id: `upg-${route}`, event_time: '2026-11-04T02:00:00Z',
    service: 'web', session_id: 'upg-session', route, status,
  });
  return analyze(line, 'upgrade.jsonl').alerts.map(alert => alert.ruleId).sort();
}

test('P2-R5 起转正的缺口样本：SQL 注释拆分、NUL 截断后缀、svg onload 均命中且不再是缺口', () => {
  assert.equal(RULE_VERSIONS.baseline, 'P2-R9');
  assert.equal(RULE_VERSIONS['approved-load'], 'P2-R10');
  const upgraded = ['sql-comment-split', 'null-byte-env', 'svg-onload'];
  for (const id of upgraded) {
    const item = byId(id);
    assert.ok(item, `缺少样本 ${id}`);
    assert.equal(item.gap, false, `${id} 应已从已知缺口移出`);
    assert.ok(item.expectedRules.length > 0, `${id} 应声明期望规则`);
    assert.deepEqual(rulesFor(item.route, item.status), [...item.expectedRules].sort(), id);
  }
});

test('P2-R7 起 /wp-login.php 命中敏感路径，近形 /blog/wp-login-help 不误报', () => {
  const item = byId('wp-login-path');
  assert.ok(item, '缺少 wp-login-path 样本');
  assert.equal(item.gap, false, 'wp-login-path 应已从已知缺口移出');
  assert.deepEqual(item.expectedRules, ['sensitive_path']);
  assert.deepEqual(rulesFor('/wp-login.php'), ['sensitive_path']);
  assert.deepEqual(rulesFor('/blog/wp-login-help'), []);
  assert.deepEqual(rulesFor('/wp-admin/setup.php'), ['sensitive_path']);
});

test('扩展后的模式不误伤良性近形，编码变体仍按期望命中', () => {
  for (const route of ['/docs/svg-onload-guide', '/blog/onerror-explained', '/download/.environment', '/products/union-comment', '/blog/wp-login-help']) {
    assert.deepEqual(rulesFor(route), [], `不应误报：${route}`);
  }
  assert.deepEqual(rulesFor('/item?id=1%20UNION%20/*x*/%20ALL%20SELECT%201'), ['sql_injection']);
  assert.deepEqual(rulesFor('/download/%2eenv%00'), ['sensitive_path']);
  assert.deepEqual(rulesFor('/search?q=%3Cimg%20src%3Dx%20onload%3Dalert(1)%3E'), ['xss']);
});

test('P2-R9 起解码上限提到三次：三层编码转正命中，四层编码仍记为已知边界，三层编码的普通中文不误报', () => {
  const triple = byId('triple-encoded');
  assert.ok(triple, '缺少 triple-encoded 样本');
  assert.equal(triple.gap, false, 'triple-encoded 应已从已知缺口移出');
  assert.deepEqual(triple.expectedRules, ['path_traversal']);
  assert.deepEqual(rulesFor(triple.route, triple.status), ['path_traversal']);
  const quad = byId('gap-quad-encoded');
  assert.ok(quad, '缺少 gap-quad-encoded 样本');
  assert.equal(quad.gap, true);
  assert.deepEqual(rulesFor(quad.route, quad.status), []);
  assert.deepEqual(rulesFor('/search?q=%2525E4%2525BD%2525A0'), []);
  assert.deepEqual(rulesFor('/static/%25252eenv'), ['sensitive_path']);
});