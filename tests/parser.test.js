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
