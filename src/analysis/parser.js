const COMBINED = /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"([^"\r\n]*)"\s+(\d{3})\s+(\S+)(?:\s+"([^"\r\n]*)"\s+"([^"\r\n]*)")?/;

// 只接受有限的非负数；缺失或非法值返回 null，避免脏值进入报告。
function nonNegativeNumber(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseTime(value) {
  if (!value) return null;
  const apache = String(value).match(/^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}:\d{2}:\d{2})\s+([+-]\d{4})$/);
  if (apache) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months.findIndex(name => name.toLowerCase() === apache[2].toLowerCase());
    if (month < 0) return null;
    const offset = apache[5].replace(/(\d{2})(\d{2})$/, '$1:$2');
    value = `${apache[3]}-${String(month + 1).padStart(2, '0')}-${apache[1]}T${apache[4]}${offset}`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // Date 会把 2026-02-30 自动归一化为 03-02；这里按原始年月日复核，拒绝不存在的日期。
  const parts = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (parts) {
    const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (probe.getUTCFullYear() !== year || probe.getUTCMonth() + 1 !== month || probe.getUTCDate() !== day) return null;
  }
  return date.toISOString();
}

function parseLine(line, lineNumber) {
  let row;
  if (line.trimStart().startsWith('{')) {
    try { row = JSON.parse(line); } catch { return null; }
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const request = String(row.request || `${row.request_method || row.method || 'GET'} ${row.request_uri || row.route || row.path || '/'} HTTP/1.1`);
    const parts = request.match(/^(\S+)\s+(\S+)/);
    const status = Number(row.status ?? row.status_code ?? row.response?.status);
    const eventId = row.event_id ?? row.request_id ?? null;
    const sourceField = ['remote_addr', 'client_ip', 'ip'].find(field => typeof row[field] === 'string' && row[field].trim());
    if (!parts || !Number.isInteger(status) || status < 100 || status > 599 ||
      (eventId !== null && ((typeof eventId !== 'string' && typeof eventId !== 'number') || !String(eventId).trim())) ||
      (row.session_id != null && !['string', 'number'].includes(typeof row.session_id)) ||
      (row.service != null && typeof row.service !== 'string') ||
      (row.route != null && typeof row.route !== 'string')) return null;
    return {
      line: lineNumber, eventId,
      time: parseTime(row.event_time || row.time || row.timestamp || row.time_local || row['@timestamp']),
      ip: sourceField ? row[sourceField].trim() : 'unknown', sourceField: sourceField || 'missing',
      method: parts[1].toUpperCase(), path: parts[2], route: String(row.route || parts[2]), status,
      service: row.service || 'web', sessionId: row.session_id == null || String(row.session_id).trim() === '' ? null : String(row.session_id),
      actorHint: row.actor_hint ? String(row.actor_hint) : null,
      sourceLabel: row.source_label ?? null, latencyMs: nonNegativeNumber(row.latency_ms),
      bytes: nonNegativeNumber(row.body_bytes_sent ?? row.bytes_sent ?? row.bytes) ?? 0,
      referrer: String(row.http_referer || row.referrer || '-'),
      agent: String(row.http_user_agent || row.user_agent || row.agent || '-'),
    };
  }
  const match = line.match(COMBINED);
  if (!match) return null;
  const parts = match[3].match(/^(\S+)\s+(\S+)/);
  if (!parts) return null;
  return {
    line: lineNumber, eventId: null, time: parseTime(match[2]), ip: match[1], sourceField: 'log_ip', method: parts[1].toUpperCase(),
    path: parts[2], route: parts[2], status: Number(match[4]), bytes: nonNegativeNumber(match[5]) ?? 0,
    service: 'web', sessionId: null, actorHint: null, sourceLabel: null, latencyMs: null,
    referrer: match[6] || '-', agent: match[7] || '-',
  };
}

// 最多解码三次：覆盖单层、双层与三层 URL 编码（P2-R9 起由两次提到三次）。
// 设上限是为了避免人为构造的超深编码把解码变成放大攻击；四层及以上按已知边界记录。
const DECODE_ROUNDS = 3;

function decodePath(value) {
  let decoded = value;
  for (let i = 0; i < DECODE_ROUNDS; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch { break; }
  }
  return decoded;
}

module.exports = { parseLine, decodePath, DECODE_ROUNDS };
