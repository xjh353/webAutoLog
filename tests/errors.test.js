const test = require('node:test');
const assert = require('node:assert/strict');
const { InputError } = require('../src/core/errors');
const { analyze } = require('../src/analysis/analyzer');

test('输入类错误是 InputError 实例，服务端据此返回 400', () => {
  assert.throws(() => analyze('not an access log'), error => error instanceof InputError && /未识别到有效访问日志/.test(error.message));
  assert.throws(() => analyze('', 'x', { strategy: 'UNKNOWN' }), error => error instanceof InputError && /未知规则策略/.test(error.message));
  assert.throws(() => analyze('', 'x', { strategy: 'approved-load', approvedLoadSessions: [{ service: 1 }] }),
    error => error instanceof InputError && /清单无效/.test(error.message));
});

test('普通 Error 不是 InputError，不会被误判为 400', () => {
  const internal = new Error('内部状态无效');
  assert.equal(internal instanceof InputError, false);
  assert.equal(new InputError('输入无效') instanceof Error, true);
});
