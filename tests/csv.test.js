const test = require('node:test');
const assert = require('node:assert/strict');
const { csvCell, toCsv } = require('../public/csv.js');

test('普通单元格做标准引号包裹，内部引号翻倍', () => {
  assert.equal(csvCell('hello'), '"hello"');
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell(null), '""');
});

test('公式注入字符前置单引号，含前置空白与控制字符', () => {
  for (const payload of ['=1+1', '+cmd', '@SUM(A1)', '-2+3', '  =HYPERLINK("x")', '\t@IMPORTXML("u")']) {
    const cell = csvCell(payload);
    assert.ok(cell.startsWith('"\'') || cell.startsWith('"\t\'') || cell.startsWith('" \'') || /^"[\s]*'/.test(cell), `未转义: ${payload} -> ${cell}`);
  }
});

test('非公式开头的文本保持原样（不误伤）', () => {
  assert.equal(csvCell('GET /login'), '"GET /login"');
  assert.equal(csvCell('HTTP 401'), '"HTTP 401"');
});

test('toCsv 生成带 BOM 的表头与数据行，数组字段用空格连接', () => {
  const csv = toCsv(['rule', 'eventIds'], [
    { rule: 'xss', eventIds: ['e-1', 'e-2'] },
    { rule: '=EVIL()', eventIds: [] },
  ]);
  assert.ok(csv.startsWith('\ufeff'));
  const lines = csv.replace(/^\ufeff/, '').split('\r\n');
  assert.equal(lines[0], '"rule","eventIds"');
  assert.equal(lines[1], '"xss","e-1 e-2"');
  assert.ok(lines[2].startsWith('"\'=EVIL()"'));
});
