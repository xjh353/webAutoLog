const MAX_LINES = 100000;
const MAX_REPORTS = 200; // 本机 data/ 最多保留的报告份数，超出时按 createdAt 淘汰最旧的
// P2-R9（默认规则，2026-12-22 起：在 P2-R7 基础上 decodePath 解码上限由两次提到三次，覆盖三层编码）
// P2-R10（P2-R9 + 获批压测抑制候选）
// 历史版本：P2-R1 / P2-R2（初始固定规则）、P2-R3 / P2-R4（2026-12-18 登录路径按段匹配）、
// P2-R5 / P2-R6（2026-12-20 SQL 注释拆分、NUL 截断后缀、onload 事件）、
// P2-R7 / P2-R8（2026-12-21 敏感路径枚举加入 wp-login）；
// 历史报告保留各自生成时的 ruleVersion，不会被新版本改写。
const RULE_VERSIONS = { baseline: 'P2-R9', 'approved-load': 'P2-R10' };
const ALERT_TRANSITIONS = {
  NEW: ['TRIAGED'], TRIAGED: ['CONFIRMED', 'DISMISSED'],
  CONFIRMED: ['CLOSED'], DISMISSED: ['CLOSED'], CLOSED: [],
};

module.exports = { MAX_LINES, MAX_REPORTS, RULE_VERSIONS, ALERT_TRANSITIONS };
