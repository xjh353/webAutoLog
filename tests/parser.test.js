const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLine } = require('../src/analysis/parser');

const combined = (url, status, bytes) =>
  `203.0.113.10 - - [04/Nov/2026:10:05:00 +0800] "GET ${url} HTTP/1.1" ${status} ${bytes}`;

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
