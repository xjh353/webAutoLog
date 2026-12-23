#!/usr/bin/env node
// 命令行入口：不进浏览器、不写 data/，直接把一份或多份日志的审计结论打到标准输出。
// 与网页共用同一套 analyze()，因此规则版本、证据关联与隔离口径与界面一致。
const fs = require('node:fs');
const path = require('node:path');
const { analyze } = require('../src/analysis/analyzer');
const { InputError } = require('../src/core/errors');

const MAX_BYTES = 10 * 1024 * 1024;
const USAGE = [
  '用法：node scripts/report.js <日志文件> [更多日志文件...] [--json] [--explain] [--fail-on-high]',
  '',
  '不进浏览器、不写 data/，直接分析一份或多份日志并输出审计结论：',
  '  <日志文件>   可给多个：Nginx/Apache Common 或 Combined 日志，或 JSON Lines（每个 ≤10 MB、≤100,000 行）',
  '  多文件 Markdown  顶部先输出「Web 日志审计汇总」表（每文件一行 + 合计），再按文件输出完整报告，之间用 --- 分隔',
  '  --json       输出机器可读的 JSON（不含 events 明细，事件数见 eventCount；多文件时输出数组）',
  '  --explain    追加逐规则命中说明（Markdown 独立章节；与 --json 同用时输出 ruleExplanation 字段）',
  '  --fail-on-high  任一文件存在高危告警时退出码为 2（0=无高危，1=用法或读取/分析错误），便于脚本化检查',
].join('\n');

function cell(value, max = 120) {
  let text = String(value ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
  if (text.length > max) text = `${text.slice(0, max - 1)}…`;
  return text;
}

function severityLabel(level) {
  return level === 'high' ? '高危' : level === 'medium' ? '中危' : String(level);
}

// 逐规则汇总命中情况：每条规则命中多少告警、关联多少事件，用于解释报告里的告警来自哪些规则。
function explainRules(report) {
  const groups = new Map();
  for (const alert of report.alerts || []) {
    const key = alert.ruleId || alert.rule;
    if (!groups.has(key)) groups.set(key, { ruleId: key, rule: alert.rule, severity: alert.severity, alerts: 0, events: 0 });
    const entry = groups.get(key);
    entry.alerts++;
    entry.events += (alert.eventIds || []).length;
  }
  return [...groups.values()].sort((a, b) => String(a.ruleId).localeCompare(String(b.ruleId)));
}

function renderMarkdown(report, options = {}) {
  const { summary, statusGroups, topIps, alerts, rejected } = report;
  const lines = [];
  lines.push('# Web 日志审计报告', '');
  lines.push(`- 文件：\`${String(report.filename).replace(/`/g, "'")}\``);
  lines.push(`- 数据集 ID：\`${report.datasetId}\``);
  lines.push(`- 规则版本：${report.ruleVersion}（策略 ${report.strategy}）`);
  lines.push(`- 有效请求：${summary.total} 条${summary.from ? `（${summary.from} ~ ${summary.to}）` : ''}`);
  lines.push(`- 隔离行：${summary.invalidCount} 行`);
  lines.push(`- 独立来源：${summary.uniqueIps} 个`);
  lines.push(`- 告警：${summary.alertCount} 条（高危 ${summary.highCount} 条）`);
  lines.push(`- 错误请求占比：${summary.errorRate}%`, '');

  lines.push('## 状态码分布', '', '| 分组 | 数量 |', '| --- | ---: |');
  lines.push(`| 2xx 成功 | ${statusGroups.success} |`, `| 3xx 跳转 | ${statusGroups.redirect} |`,
    `| 4xx 客户端错误 | ${statusGroups.clientError} |`, `| 5xx 服务端错误 | ${statusGroups.serverError} |`, '');

  lines.push('## 重点来源 IP（前 5）', '', '| 来源 IP | 请求数 | 错误数 | 告警数 |', '| --- | ---: | ---: | ---: |');
  for (const ip of topIps.slice(0, 5)) lines.push(`| ${cell(ip.ip)} | ${ip.requests} | ${ip.errors} | ${ip.alerts} |`);
  if (!topIps.length) lines.push('| — | 0 | 0 | 0 |');
  lines.push('');

  lines.push(`## 告警列表（${alerts.length} 条）`, '');
  if (alerts.length) {
    lines.push('| # | 级别 | 规则 | 来源 IP | 时间（UTC） | 响应 | 证据 | 事件 ID |', '| ---: | --- | --- | --- | --- | ---: | --- | --- |');
    alerts.forEach((alert, index) => {
      const ids = (alert.eventIds || []).slice(0, 3).join(', ') + ((alert.eventIds || []).length > 3 ? ' …' : '');
      lines.push(`| ${index + 1} | ${severityLabel(alert.severity)} | ${cell(alert.rule)} | ${cell(alert.ip)} | ${cell(alert.time)} | ${alert.status} | ${cell(alert.evidence)} | ${cell(ids, 80)} |`);
    });
  } else {
    lines.push('未命中任何规则。');
  }
  lines.push('');

  if (options.explain) {
    const rows = explainRules(report);
    lines.push('## 逐规则命中说明', '');
    if (rows.length) {
      lines.push('| 规则 | 规则 ID | 级别 | 告警数 | 关联事件数 |', '| --- | --- | --- | ---: | ---: |');
      for (const row of rows) {
        lines.push(`| ${cell(row.rule)} | ${cell(row.ruleId)} | ${severityLabel(row.severity)} | ${row.alerts} | ${row.events} |`);
      }
    } else {
      lines.push('未命中任何规则。');
    }
    lines.push('');
  }

  if (rejected.length) {
    lines.push(`## 隔离行（${rejected.length} 行，最多展示前 10 行）`, '');
    for (const item of rejected.slice(0, 10)) lines.push(`- 第 ${item.line} 行 · ${cell(item.reason)}：\`${cell(item.raw, 160)}\``);
    lines.push('');
  }
  return `${lines.join('\n')}`;
}

// 多文件 Markdown 输出顶部的汇总表：每个文件一行，末尾合计，便于一次检查多份日志时先看整体。
function renderSummaryMarkdown(reports) {
  const lines = ['# Web 日志审计汇总', '',
    '| # | 文件 | 规则版本 | 有效请求 | 隔离行 | 告警 | 高危 |',
    '| ---: | --- | --- | ---: | ---: | ---: | ---: |'];
  reports.forEach((report, index) => {
    const { summary } = report;
    lines.push(`| ${index + 1} | ${cell(report.filename)} | ${report.ruleVersion} | ${summary.total} | ${summary.invalidCount} | ${summary.alertCount} | ${summary.highCount} |`);
  });
  const totals = reports.reduce((acc, report) => {
    acc.total += report.summary.total;
    acc.invalidCount += report.summary.invalidCount;
    acc.alertCount += report.summary.alertCount;
    acc.highCount += report.summary.highCount;
    return acc;
  }, { total: 0, invalidCount: 0, alertCount: 0, highCount: 0 });
  lines.push(`| 合计 | ${reports.length} 份 | — | ${totals.total} | ${totals.invalidCount} | ${totals.alertCount} | ${totals.highCount} |`);
  lines.push('');
  return `${lines.join('\n')}`;
}

// JSON 输出保留报告全部字段，但不重复塞进 events 明细致使输出与输入同量级。
function toJson(report) {
  const { events, ...rest } = report;
  return { ...rest, eventCount: events.length };
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) { process.stdout.write(`${USAGE}\n`); return 0; }
  const json = args.includes('--json');
  const explain = args.includes('--explain');
  const failOnHigh = args.includes('--fail-on-high');
  const targets = args.filter(item => !item.startsWith('-'));
  if (!targets.length) { process.stderr.write(`${USAGE}\n`); return 1; }
  const reports = [];
  for (const target of targets) {
    let stat;
    try { stat = fs.statSync(target); } catch { process.stderr.write(`无法读取文件：${target}\n`); return 1; }
    if (!stat.isFile()) { process.stderr.write(`不是普通文件：${target}\n`); return 1; }
    if (stat.size > MAX_BYTES) { process.stderr.write(`文件超过 10 MB 上限：${target}\n`); return 1; }
    let report;
    try {
      report = analyze(fs.readFileSync(target, 'utf8'), path.basename(target));
    } catch (error) {
      if (error instanceof InputError) { process.stderr.write(`分析失败（${target}）：${error.message}\n`); return 1; }
      throw error;
    }
    reports.push(report);
  }
  if (json) {
    const payloads = reports.map(report => {
      const payload = toJson(report);
      if (explain) payload.ruleExplanation = explainRules(report);
      return payload;
    });
    // 单文件保持对象形状不变（兼容既有脚本）；多文件输出数组。
    const output = payloads.length === 1 ? payloads[0] : payloads;
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  } else if (reports.length === 1) {
    process.stdout.write(renderMarkdown(reports[0], { explain }));
  } else {
    const body = reports.map(report => renderMarkdown(report, { explain })).join('\n---\n\n');
    process.stdout.write(`${renderSummaryMarkdown(reports)}\n---\n\n${body}`);
  }
  if (failOnHigh && reports.some(report => report.summary.highCount > 0)) return 2;
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv);
module.exports = { renderMarkdown, renderSummaryMarkdown, toJson, explainRules, USAGE };