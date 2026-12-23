const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { toJson, renderMarkdown } = require('../scripts/report');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'report.js');

function loginBurstLog() {
  const rows = [];
  for (let i = 0; i < 6; i++) {
    const second = String(i * 5).padStart(2, '0');
    rows.push(`203.0.113.9 - - [04/Nov/2026:10:05:${second} +0800] "POST /login HTTP/1.1" 401 12 "-" "curl/8.0"`);
  }
  rows.push('这是一行无法解析的内容');
  return `${rows.join('\n')}\n`;
}

function withLog(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgal-report-'));
  const file = path.join(dir, 'login-burst.log');
  fs.writeFileSync(file, loginBurstLog());
  try { return fn(file, dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const run = args => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('report CLI 默认输出 Markdown 摘要：含规则名、计数与隔离行', () => {
  withLog(file => {
    const result = run([file]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^# Web 日志审计报告/);
    assert.match(result.stdout, /- 有效请求：6 条/);
    assert.match(result.stdout, /- 隔离行：1 行/);
    assert.match(result.stdout, /- 告警：1 条（高危 1 条）/);
    assert.match(result.stdout, /登录失败激增/);
    assert.match(result.stdout, /\| 1 \| 高危 \| 登录失败激增 \| 203\.0\.113\.9 \|/);
    assert.match(result.stdout, /## 隔离行（1 行/);
  });
});

test('report CLI --json 输出可解析 JSON：含摘要与告警但剔除 events 明细', () => {
  withLog(file => {
    const result = run([file, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.summary.total, 6);
    assert.equal(report.summary.invalidCount, 1);
    assert.equal(report.alerts.length, 1);
    assert.equal(report.alerts[0].ruleId, 'login_failure');
    assert.equal(report.eventCount, 6);
    assert.equal('events' in report, false, 'JSON 不应重复输出事件明细');
    assert.equal(report.rejected.length, 1);
  });
});

test('report CLI 缺少参数、文件不存在或超过大小上限时给出中文提示并以非 0 退出', () => {
  const usage = run([]);
  assert.notEqual(usage.status, 0);
  assert.match(usage.stderr, /用法/);
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /用法/);
  const missing = run([path.join(os.tmpdir(), 'wgal-不存在的日志.log')]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /无法读取文件/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgal-big-'));
  try {
    const big = path.join(dir, 'big.log');
    const fd = fs.openSync(big, 'w');
    fs.ftruncateSync(fd, 10 * 1024 * 1024 + 1);
    fs.closeSync(fd);
    const over = run([big]);
    assert.notEqual(over.status, 0);
    assert.match(over.stderr, /10 MB/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('report CLI --explain 输出逐规则命中说明，--json --explain 附带 ruleExplanation', () => {
  withLog((file) => {
    const md = run([file, '--explain']);
    assert.equal(md.status, 0, md.stderr);
    assert.match(md.stdout, /## 逐规则命中说明/);
    assert.match(md.stdout, /\| 登录失败激增 \| login_failure \| 高危 \| 1 \| 5 \|/);
    const plain = run([file]);
    assert.doesNotMatch(plain.stdout, /逐规则命中说明/, '未加 --explain 时不应输出该章节');

    const json = run([file, '--json', '--explain']);
    assert.equal(json.status, 0, json.stderr);
    const parsed = JSON.parse(json.stdout);
    assert.deepEqual(parsed.ruleExplanation, [
      { ruleId: 'login_failure', rule: '登录失败激增', severity: 'high', alerts: 1, events: 5 },
    ]);
    const noExplain = JSON.parse(run([file, '--json']).stdout);
    assert.equal('ruleExplanation' in noExplain, false);
  });
});

test('report CLI --fail-on-high 存在高危告警时以 2 退出，只有中危告警时正常退出 0', () => {
  withLog((file, dir) => {
    const high = run([file, '--fail-on-high']);
    assert.equal(high.status, 2);
    assert.match(high.stdout, /登录失败激增/);
    const medium = path.join(dir, 'medium.log');
    fs.writeFileSync(medium, '203.0.113.9 - - [04/Nov/2026:10:05:00 +0800] "GET /wp-admin/setup HTTP/1.1" 404 12 "-" "curl/8.0"\n');
    const normal = run([medium, '--fail-on-high']);
    assert.equal(normal.status, 0, normal.stderr);
    assert.match(normal.stdout, /敏感路径探测/);
  });
});

test('report CLI 支持一次分析多个日志：Markdown 用分隔线隔开，JSON 输出数组，高危任一即退出 2', () => {
  withLog((file, dir) => {
    const medium = path.join(dir, 'medium.log');
    fs.writeFileSync(medium, '203.0.113.9 - - [04/Nov/2026:10:05:00 +0800] "GET /wp-admin/setup HTTP/1.1" 404 12 "-" "curl/8.0"\n');
    const md = run([medium, file, '--fail-on-high']);
    assert.equal(md.status, 2, md.stderr);
    assert.equal((md.stdout.match(/^# Web 日志审计报告/gm) || []).length, 2, '应输出两份报告');
    assert.match(md.stdout, /\n---\n\n# Web 日志审计报告/, '两份 Markdown 之间应有分隔线');
    assert.match(md.stdout, /敏感路径探测/);
    assert.match(md.stdout, /登录失败激增/);

    const json = run([medium, file, '--json']);
    assert.equal(json.status, 0, json.stderr);
    const list = JSON.parse(json.stdout);
    assert.ok(Array.isArray(list), '多文件 --json 应输出数组');
    assert.equal(list.length, 2);
    assert.deepEqual(list.map(item => item.filename), ['medium.log', 'login-burst.log']);
    assert.equal(list[0].alerts[0].ruleId, 'sensitive_path');
    assert.equal(list[1].alerts[0].ruleId, 'login_failure');
    assert.equal('events' in list[0], false);

    const missing = run([medium, path.join(dir, '不存在.log')]);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /无法读取文件/);
  });
});

test('report CLI 多文件 Markdown 顶部输出汇总表：每文件一行含计数与规则版本，末尾合计，单文件不输出', () => {
  withLog((file, dir) => {
    const medium = path.join(dir, 'medium.log');
    fs.writeFileSync(medium, '203.0.113.9 - - [04/Nov/2026:10:05:00 +0800] "GET /wp-admin/setup HTTP/1.1" 404 12 "-" "curl/8.0"\n');
    const md = run([medium, file]);
    assert.equal(md.status, 0, md.stderr);
    assert.match(md.stdout, /^# Web 日志审计汇总\n\n\| # \| 文件 \| 规则版本 \| 有效请求 \| 隔离行 \| 告警 \| 高危 \|/);
    assert.match(md.stdout, /\| 1 \| medium\.log \| P2-R9 \| 1 \| 0 \| 1 \| 0 \|/);
    assert.match(md.stdout, /\| 2 \| login-burst\.log \| P2-R9 \| 6 \| 1 \| 1 \| 1 \|/);
    assert.match(md.stdout, /\| 合计 \| 2 份 \| — \| 7 \| 1 \| 2 \| 1 \|/);
    assert.match(md.stdout, /\n---\n\n# Web 日志审计报告/);
    assert.equal((md.stdout.match(/^# Web 日志审计报告/gm) || []).length, 2, '汇总表后仍应输出两份完整报告');

    const single = run([file]);
    assert.doesNotMatch(single.stdout, /Web 日志审计汇总/, '单文件不加汇总表，保持原输出');

    const json = run([medium, file, '--json']);
    assert.equal(json.status, 0, json.stderr);
    assert.ok(Array.isArray(JSON.parse(json.stdout)), '多文件 --json 仍输出数组，不套汇总包装');
  });
});

test('renderMarkdown 转义表格单元格里的竖线与换行，toJson 不修改原报告', () => {
  const report = {
    id: 'x', datasetId: 'd', ruleVersion: 'P2-R1', strategy: 'baseline', filename: 'a|b.log', createdAt: '2026-11-04T02:05:00.000Z',
    summary: { total: 1, uniqueIps: 1, alertCount: 1, highCount: 0, errorRate: 0, invalidCount: 0, from: 't', to: 't' },
    statusGroups: { success: 1, redirect: 0, clientError: 0, serverError: 0 },
    topIps: [{ ip: '198.51.100.1', requests: 1, errors: 0, alerts: 1 }],
    alerts: [{ ruleId: 'r', rule: '规则|名称', severity: 'low', ip: '198.51.100.1', time: 't', status: 200, evidence: '第一行\n第二|行', eventIds: ['e1'] }],
    rejected: [], events: [{ eventId: 'e1' }], timeline: [], suppressed: [], invalidLines: [],
  };
  const markdown = renderMarkdown(report);
  assert.match(markdown, /规则\\\|名称/);
  assert.match(markdown, /第一行 第二\\\|行/);
  const json = toJson(report);
  assert.equal(json.eventCount, 1);
  assert.equal('events' in json, false);
  assert.equal(report.events.length, 1, '原报告对象不应被改动');
});
