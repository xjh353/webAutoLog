const { decodePath } = require('../parser');

// P2-R5 起：XSS 覆盖 onload 事件（含 <svg/onload=>）；敏感路径允许 NUL 字节截断后缀；
// SQL 注入在匹配前去掉 /**/ 注释，避免 UNION/**/SELECT 这类注释拆分绕过。
// P2-R7 起：敏感路径枚举加入 wp-login（/wp-login.php 命中 sensitive_path）。
// P2-R9 起：decodePath 解码上限提到三次，三层编码的 ../ 与 .env 探测可还原。
const REQUEST_RULES = [
  { id: 'sql_injection', name: '疑似 SQL 注入', severity: 'high', pattern: /(?:\bunion\s+(?:all\s+)?select\b|\b(?:or|and)\s+['"\d]+\s*=\s*['"\d]+|\binformation_schema\b|\bsleep\s*\(|\bbenchmark\s*\()/i, advice: '核查参数与数据库访问记录，使用参数化查询。' },
  { id: 'xss', name: '疑似跨站脚本', severity: 'high', pattern: /(?:<\s*script\b|javascript\s*:|\bon(?:error|load)\s*=)/i, advice: '检查输入校验与输出转义，并复核相关页面。' },
  { id: 'path_traversal', name: '路径穿越尝试', severity: 'high', pattern: /(?:\.\.\/|\.\.\\|\/etc\/passwd|\\windows\\win\.ini)/i, advice: '检查文件访问接口的路径规范化及授权控制。' },
  { id: 'sensitive_path', name: '敏感路径探测', severity: 'medium', pattern: /(?:^|\/)(?:\.env|\.git|wp-admin|wp-login|phpmyadmin|admin|actuator|server-status)(?:[/?#.\u0000]|$)/i, advice: '确认敏感路径未公开，并检查来源 IP 的其他请求。' },
];
const SCANNER_RULE = { id: 'scanner', name: '自动化扫描工具', severity: 'medium', advice: '核查扫描来源及授权情况，必要时限制访问。' };
const SQL_COMMENT = /\/\*[\s\S]*?\*\//g;

function matchingRequestRules(row) {
  const decoded = decodePath(row.path);
  const sqlProbe = decoded.replace(SQL_COMMENT, ' ');
  const matches = REQUEST_RULES.filter(rule => rule.pattern.test(rule.id === 'sql_injection' ? sqlProbe : decoded));
  if (/(?:sqlmap|nikto|nmap|masscan|gobuster|dirbuster)/i.test(row.agent)) {
    matches.push({ ...SCANNER_RULE, evidence: `User-Agent: ${row.agent.slice(0, 120)}` });
  }
  return matches;
}

module.exports = { matchingRequestRules, REQUEST_RULES };
