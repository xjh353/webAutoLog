const MAX_LINES = 100000;
const MAX_REPORTS = 200; // 本机 data/ 最多保留的报告份数，超出时按 createdAt 淘汰最旧的
const RULE_VERSIONS = { baseline: 'P2-R1', 'approved-load': 'P2-R2' };
const ALERT_TRANSITIONS = {
  NEW: ['TRIAGED'], TRIAGED: ['CONFIRMED', 'DISMISSED'],
  CONFIRMED: ['CLOSED'], DISMISSED: ['CLOSED'], CLOSED: [],
};

module.exports = { MAX_LINES, MAX_REPORTS, RULE_VERSIONS, ALERT_TRANSITIONS };
