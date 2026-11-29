const test = require('node:test');
const assert = require('node:assert/strict');
const { splitLines, normalizeLog } = require('../src/analysis/normalizer');
const { MAX_LINES } = require('../src/core/constants');

test('末尾换行不产生额外的空行计数', () => {
  assert.deepEqual(splitLines('a\nb'), ['a', 'b']);
  assert.deepEqual(splitLines('a\nb\n'), ['a', 'b']);
  assert.deepEqual(splitLines('a\r\nb\r\n'), ['a', 'b']);
  assert.deepEqual(splitLines(''), ['']);
});

test('恰好达到行数上限且末尾带换行的日志不再被误拒', () => {
  const line = JSON.stringify({ time: '2026-11-04T02:00:00Z', remote_addr: '1.2.3.4', request: 'GET / HTTP/1.1', status: 200 });
  const atLimit = Array(MAX_LINES).fill(line).join('\n') + '\n';
  assert.equal(normalizeLog(atLimit).events.length, MAX_LINES);
  assert.throws(() => normalizeLog(atLimit + line), /超过/);
});
