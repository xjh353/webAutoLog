// CSV 导出：标准引号包裹 + 防电子表格公式注入。
// 同时供浏览器 <script> 与 Node 测试 require 使用（UMD）。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CsvExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function csvCell(value) {
    const text = String(value ?? '');
    const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }

  function toCsv(columns, rows) {
    const head = columns.map(csvCell).join(',');
    const body = rows.map(row => columns.map(column => csvCell(
      Array.isArray(row[column]) ? row[column].join(' ') : row[column],
    )).join(','));
    return '\ufeff' + [head, ...body].join('\r\n');
  }

  return { csvCell, toCsv };
});
