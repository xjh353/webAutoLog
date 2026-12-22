const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLine } = require('../src/analysis/parser');

const combined = (url, status, bytes) =>
  `203.0.113.10 - - [04/Nov/2026:10:05:00 +0800] "GET ${url} HTTP/1.1" ${status} ${bytes}`;

test('decodePath 最多解码三次：三层编码可还原，四层编码停在上限不再继续解', () => {
  const { decodePath, DECODE_ROUNDS } = require('../src/analysis/parser');
  assert.equal(DECODE_ROUNDS, 3);
  assert.equal(decodePath('/static/%25252e%25252e%25252fetc%25252fpasswd'), '/static/../etc/passwd');
  assert.equal(decodePath('/static/%2525252e%2525252e%2525252fetc%2525252fpasswd'), '/static/%2e%2e%2fetc%2fpasswd');
  assert.equal(decodePath('/search?q=%2525E4%2525BD%2525A0'), '/search?q=你');
  assert.equal(decodePath('/plain/path'), '/plain/path');
  assert.equal(decodePath('/bad/%c0%ae%c0%ae'), '/bad/%c0%ae%c0%ae');
});

test('Combined 日志的负数与非法字节数归零，合法值保留', () => {
  assert.equal(parseLine(combined('/a', 200, -5), 1).bytes, 0);
  assert.equal(parseLine(combined('/a', 200, 'abc'), 2).bytes, 0);
  assert.equal(parseLine(combined('/a', 200, 1532), 3).bytes, 1532);
});

test('Apache 时间大小写月份均可解析，非法月份仍拒绝', () => {
  const at = month => parseLine(`203.0.113.10 - - [04/${month}/2026:10:05:00 +0800] "GET /a HTTP/1.1" 200 10`, 1).time;
  assert.equal(at('Nov'), '2026-11-04T02:05:00.000Z');
  assert.equal(at('nov'), '2026-11-04T02:05:00.000Z');
  assert.equal(at('NOV'), '2026-11-04T02:05:00.000Z');
  assert.equal(at('Xyz'), null);
});

test('不存在的日期被拒绝，不因 JS 自动归一化而失真', () => {
  const at = time => parseLine(JSON.stringify({ event_time: time, remote_addr: '1.2.3.4', request: 'GET /a HTTP/1.1', status: 200 }), 1).time;
  assert.equal(at('2026-02-30T10:00:00Z'), null);
  assert.equal(at('2026-13-01T10:00:00Z'), null);
  assert.equal(at('2026-02-29T10:00:00Z'), null);  // 2026 非闰年
  assert.equal(at('2026-02-28T10:00:00Z'), '2026-02-28T10:00:00.000Z');
});
