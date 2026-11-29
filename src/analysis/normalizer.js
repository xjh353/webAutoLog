const { MAX_LINES } = require('../core/constants');
const { InputError } = require('../core/errors');
const { shortHash } = require('../core/hash');
const { parseLine } = require('./parser');

// 文件末尾的换行符会产生一个空元素，不应计入行数上限。
function splitLines(text) {
  const lines = String(text).split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

function normalizeLog(text) {
  const lines = splitLines(text);
  if (lines.length > MAX_LINES) throw new InputError(`日志超过 ${MAX_LINES.toLocaleString()} 行上限`);
  const datasetId = shortHash(text);
  const events = [];
  const rejected = [];
  const seenIds = new Set();
  lines.forEach((raw, index) => {
    if (!raw.trim()) return;
    const row = parseLine(raw, index + 1);
    if (!row || !row.time) {
      rejected.push({ line: index + 1, reason: !row ? '格式或必需字段无效' : '事件时间无效', raw });
      return;
    }
    row.eventId = row.eventId ? String(row.eventId) : `${datasetId}-${index + 1}`;
    if (seenIds.has(row.eventId)) {
      rejected.push({ line: index + 1, reason: '重复 event_id', raw });
      return;
    }
    seenIds.add(row.eventId);
    events.push({ ...row, raw });
  });
  if (!events.length) throw new InputError('未识别到有效访问日志；请使用 Common/Combined 或 JSON Lines 格式');
  return { datasetId, events, rejected };
}

module.exports = { normalizeLog, splitLines };
