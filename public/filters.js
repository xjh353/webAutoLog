// 告警筛选与下拉选项的纯逻辑：浏览器页面与 Node 测试共用（UMD）。
// 只做字符串比较，不接触 DOM，因此可以脱离页面单测。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlertFilter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DISPOSITIONS = ['NEW', 'TRIAGED', 'CONFIRMED', 'DISMISSED', 'CLOSED'];

  function matchesAlert(alert, filters = {}) {
    if (!alert) return false;
    const severity = filters.severity || 'all';
    if (severity !== 'all' && alert.severity !== severity) return false;
    const status = filters.status || 'all';
    const current = alert.disposition || 'NEW';
    if (status !== 'all' && current !== status) return false;
    const rule = filters.rule || 'all';
    if (rule !== 'all' && alert.ruleId !== rule) return false;
    const query = String(filters.query || '').trim().toLowerCase();
    if (!query) return true;
    return [alert.ip, alert.rule, alert.ruleId, alert.path, alert.evidence, alert.advice, current]
      .concat(alert.eventIds || []).join(' ').toLowerCase().includes(query);
  }

  function filterAlerts(alerts, filters) {
    return (alerts || []).filter(alert => matchesAlert(alert, filters));
  }

  // 按规则去重生成下拉选项，保持首次出现顺序（规则卡顺序即检测顺序）。
  function ruleOptions(alerts) {
    const seen = new Map();
    for (const alert of alerts || []) {
      if (alert?.ruleId && !seen.has(alert.ruleId)) seen.set(alert.ruleId, alert.rule || alert.ruleId);
    }
    return [...seen].map(([value, label]) => ({ value, label }));
  }

  function dispositionCounts(alerts) {
    const counts = { all: 0 };
    for (const key of DISPOSITIONS) counts[key] = 0;
    for (const alert of alerts || []) {
      const current = alert?.disposition || 'NEW';
      counts.all++;
      if (counts[current] != null) counts[current]++;
    }
    return counts;
  }

  return { DISPOSITIONS, matchesAlert, filterAlerts, ruleOptions, dispositionCounts };
});
