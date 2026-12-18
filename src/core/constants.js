const MAX_LINES = 100000;
const MAX_REPORTS = 200; // 本机 data/ 最多保留的报告份数，超出时按 createdAt 淘汰最旧的
// P2-R3（默认规则，2026-12-18 起登录路径按段匹配）/ P2-R4（P2-R3 + 获批压测抑制候选）
// 历史报告保留各自生成时的 ruleVersion（P2-R1 / P2-R2），不会被新版本改写。
const RULE_VERSIONS = { baseline: 'P2-R3', 'approved-load': 'P2-R4' };
const ALERT_TRANSITIONS = {
  NEW: ['TRIAGED'], TRIAGED: ['CONFIRMED', 'DISMISSED'],
  CONFIRMED: ['CLOSED'], DISMISSED: ['CLOSED'], CLOSED: [],
};

module.exports = { MAX_LINES, MAX_REPORTS, RULE_VERSIONS, ALERT_TRANSITIONS };
