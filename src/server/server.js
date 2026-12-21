const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { analyze } = require('../analysis/analyzer');
const { ALERT_TRANSITIONS, MAX_REPORTS } = require('../core/constants');
const { InputError } = require('../core/errors');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, '..', '..');
const DATA = process.env.WEB_LOG_AUDIT_DATA_DIR ? path.resolve(process.env.WEB_LOG_AUDIT_DATA_DIR) : path.join(ROOT, 'data');
const MAX_BODY = 10 * 1024 * 1024;
const MAX_EVENT_LOOKUP = 500;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

// 只接受本机回环主机名：防止 DNS 重绑定把恶意域名解析到 127.0.0.1 后借浏览器读本机报告。
const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
  res.end(JSON.stringify(value));
}

function hostAllowed(req) {
  const host = String(req.headers.host || '').trim().toLowerCase();
  return ALLOWED_HOSTS.has(host.replace(/:\d+$/, ''));
}

// 浏览器发起的写请求必须与本页面同源；没有 Origin 头说明不是跨站表单/脚本发起。
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === String(req.headers.host || ''); }
  catch { return false; }
}

function isJsonRequest(req) {
  return String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() === 'application/json';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let tooLarge = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) tooLarge = true;
      else if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return reject(new InputError('文件超过 10 MB 上限'));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new InputError('请求内容不是有效 JSON')); }
    });
    req.on('error', reject);
  });
}

const REPORT_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/;

// 报告写入先落临时文件再改名，避免进程中断留下半截 JSON（历史列表与详情都依赖文件可解析）。
function atomicWriteJson(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value));
  try {
    fs.renameSync(temp, target);
  } catch {
    // Windows 下目标已存在时改名可能失败；先删旧文件再改名，仍保证不会留下半截内容。
    fs.rmSync(target, { force: true });
    fs.renameSync(temp, target);
  }
}

// 同一份报告的读-改-写串行化，避免两次处置请求互相覆盖 reviews。
const reportLocks = new Map();
function withReportLock(id, task) {
  const pending = (reportLocks.get(id) || Promise.resolve()).then(task, task);
  reportLocks.set(id, pending.then(() => {}, () => {}));
  return pending;
}

function sweepTempFiles() {
  if (!fs.existsSync(DATA)) return;
  for (const name of fs.readdirSync(DATA)) {
    if (!name.endsWith('.tmp')) continue;
    try { fs.rmSync(path.join(DATA, name), { force: true }); } catch { /* 残留文件清理失败不影响启动 */ }
  }
}

// 保留策略：只按 createdAt 淘汰最旧的报告；损坏或缺少 createdAt 的文件排序最靠前，优先清掉。
function pruneReports(limit = MAX_REPORTS) {
  if (!fs.existsSync(DATA)) return [];
  const entries = fs.readdirSync(DATA).filter(name => REPORT_FILE.test(name))
    .map(name => {
      try {
        const report = JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8'));
        return { name, createdAt: typeof report.createdAt === 'string' ? report.createdAt : '' };
      } catch { return { name, createdAt: '' }; }
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name));
  const removed = [];
  while (entries.length - removed.length > limit) {
    const oldest = entries[removed.length];
    try { fs.rmSync(path.join(DATA, oldest.name), { force: true }); removed.push(oldest.name); } catch { break; }
  }
  return removed;
}

function saveReport(report) {
  const target = path.join(DATA, `${report.id}.json`);
  return withReportLock(report.id, () => { atomicWriteJson(target, report); pruneReports(MAX_REPORTS); });
}

function readReportFile(id) {
  const file = path.join(DATA, `${id}.json`);
  if (!fs.existsSync(file)) return { notFound: true };
  try {
    return { report: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    console.error(`报告文件无法解析: ${id}`);
    return { corrupt: true };
  }
}

function listHistory() {
  if (!fs.existsSync(DATA)) return [];
  return fs.readdirSync(DATA).filter(name => REPORT_FILE.test(name))
    .map(name => {
      try {
        const { id, filename, createdAt, summary } = JSON.parse(fs.readFileSync(path.join(DATA, name)));
        if (!id || typeof createdAt !== 'string') return null; // 跳过缺字段的旧报告，避免排序时崩溃
        return { id, filename, createdAt, summary };
      } catch { return null; }
    })
    .filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
}

function demoLog(baseTime = '2026-11-04T10:00:00+08:00') {
  const base = Date.parse(baseTime);
  const lines = [];
  const add = (offset, ip, method, url, status, agent = 'Mozilla/5.0') => {
    const d = new Date(base + offset * 1000 + 8 * 60 * 60 * 1000); // 移到 +08:00 表示后按 UTC 读取，跨日自动进位
    const stamp = `${String(d.getUTCDate()).padStart(2, '0')}/Nov/2026:${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} +0800`;
    lines.push(`${ip} - - [${stamp}] "${method} ${url} HTTP/1.1" ${status} 1240 "-" "${agent}"`);
  };
  for (let i = 0; i < 70; i++) add(i * 14, ['192.0.2.14', '192.0.2.48', '198.51.100.9'][i % 3], 'GET', ['/', '/products', '/about', '/docs'][i % 4], 200);
  for (let i = 0; i < 10; i++) add(120 + i * 4, '203.0.113.27', 'POST', '/login', 401);
  for (let i = 0; i < 11; i++) add(260 + i * 3, '203.0.113.88', 'GET', `/missing-${i}`, 404, 'gobuster/3.6');
  add(310, '203.0.113.88', 'GET', '/.env', 404, 'gobuster/3.6');
  add(318, '203.0.113.88', 'GET', '/admin', 403, 'gobuster/3.6');
  add(380, '198.51.100.77', 'GET', '/search?q=%27%20UNION%20SELECT%20password', 400);
  add(395, '198.51.100.77', 'GET', '/download?file=../../etc/passwd', 403);
  add(410, '198.51.100.77', 'GET', '/search?q=%3Cscript%3Ealert(1)%3C/script%3E', 400);
  for (let i = 0; i < 6; i++) add(500 + i * 7, '192.0.2.90', 'GET', '/api/report', 500);
  return lines.join('\n');
}

sweepTempFiles();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (!hostAllowed(req)) return json(res, 403, { error: '只允许通过 127.0.0.1 或 localhost 访问本机服务' });
    const writeRequest = req.method === 'POST' || req.method === 'DELETE';
    if (writeRequest && !sameOrigin(req)) return json(res, 403, { error: '拒绝跨站提交：请求来源与页面不同源' });
    if (req.method === 'POST' && !isJsonRequest(req)) return json(res, 415, { error: '写接口只接受 application/json 请求体' });
    if (url.pathname === '/api/history' && req.method === 'GET') return json(res, 200, listHistory());
    if (url.pathname === '/api/demo' && req.method === 'GET') return json(res, 200, { text: demoLog(), filename: '示例访问日志.log' });

    const detail = url.pathname.match(/^\/api\/history\/([a-f0-9-]{36})$/);
    if (detail && req.method === 'GET') {
      const result = readReportFile(detail[1]);
      if (result.notFound) return json(res, 404, { error: '记录不存在' });
      if (result.corrupt) return json(res, 409, { error: '该报告文件已损坏，无法读取；请重新导入日志生成新报告' });
      const report = result.report;
      // 默认返回完整报告（兼容既有调用）；view=light 只给概览与截断后的隔离样本，事件用 /events 按需回查。
      if (url.searchParams.get('view') !== 'light') return json(res, 200, report);
      const { events, rejected, ...rest } = report;
      return json(res, 200, { ...rest, events: [], rejected: (rejected || []).slice(0, 20), rejectedTotal: (rejected || []).length, light: true });
    }
    if (detail && req.method === 'DELETE') {
      return await withReportLock(detail[1], () => {
        const file = path.join(DATA, `${detail[1]}.json`);
        if (!fs.existsSync(file)) return json(res, 404, { error: '报告不存在' });
        fs.rmSync(file, { force: true });
        return json(res, 200, { deleted: detail[1] });
      });
    }

    const eventsRoute = url.pathname.match(/^\/api\/history\/([a-f0-9-]{36})\/events$/);
    if (eventsRoute && req.method === 'GET') {
      const ids = String(url.searchParams.get('ids') || '').split(',').map(item => item.trim()).filter(Boolean);
      if (!ids.length) return json(res, 400, { error: '请通过 ids 指定要回查的事件 ID' });
      if (ids.length > MAX_EVENT_LOOKUP) return json(res, 400, { error: `单次最多回查 ${MAX_EVENT_LOOKUP} 条事件` });
      const result = readReportFile(eventsRoute[1]);
      if (result.notFound) return json(res, 404, { error: '报告不存在' });
      if (result.corrupt) return json(res, 409, { error: '该报告文件已损坏，无法读取；请重新导入日志生成新报告' });
      const index = new Map((result.report.events || []).map(event => [event.eventId, event]));
      const events = [];
      const missing = [];
      for (const id of ids) {
        const event = index.get(id);
        if (event) events.push(event); else missing.push(id);
      }
      return json(res, 200, { events, missing });
    }

    const review = url.pathname.match(/^\/api\/history\/([a-f0-9-]{36})\/alerts\/([a-f0-9-]{36})\/review$/);
    if (review && req.method === 'POST') {
      const body = await readBody(req);
      const reportId = review[1];
      const file = path.join(DATA, `${reportId}.json`);
      return await withReportLock(reportId, () => {
        if (!fs.existsSync(file)) return json(res, 404, { error: '报告不存在' });
        let report;
        try { report = JSON.parse(fs.readFileSync(file, 'utf8')); }
        catch { return json(res, 409, { error: '该报告文件已损坏，无法写入处置记录' }); }
        const alert = report.alerts.find(a => a.id === review[2]);
        if (!alert) return json(res, 404, { error: '告警不存在' });
        const to = body?.status;
        const actor = typeof body?.actor === 'string' ? body.actor.trim() : '';
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
        if (!ALERT_TRANSITIONS[alert.disposition || 'NEW']?.includes(to) || !actor || !reason || actor.length > 80 || reason.length > 500) {
          return json(res, 400, { error: '状态转换无效，或缺少操作人和理由' });
        }
        const from = alert.disposition || 'NEW';
        alert.disposition = to;
        alert.reviews ||= [];
        alert.reviews.push({ from, to, actor, reason, at: new Date().toISOString() });
        atomicWriteJson(file, report);
        return json(res, 200, report);
      });
    }
    if (url.pathname === '/api/analyze' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body || typeof body.text !== 'string' || !body.text.trim()) return json(res, 400, { error: '请提供非空日志内容' });
      const report = analyze(body.text, typeof body.filename === 'string' ? body.filename : '手动输入日志');
      await saveReport(report);
      return json(res, 200, report);
    }
    if (req.method !== 'GET') return json(res, 405, { error: '不支持的请求方法' });
    const files = { '/': 'index.html', '/index.html': 'index.html', '/style.css': 'style.css', '/app.js': 'app.js', '/csv.js': 'csv.js', '/filters.js': 'filters.js' };
    const file = files[url.pathname];
    if (!file) return json(res, 404, { error: '页面不存在' });
    const fullPath = path.join(ROOT, 'public', file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fullPath)], ...SECURITY_HEADERS });
    fs.createReadStream(fullPath).pipe(res);
  } catch (error) {
    const invalidInput = error instanceof InputError;
    if (!invalidInput) console.error('请求处理失败:', error);
    if (!res.headersSent && !res.destroyed) json(res, invalidInput ? 400 : 500,
      { error: invalidInput ? error.message : '本地服务处理失败，请检查服务端日志' });
  }
});

if (require.main === module) server.listen(PORT, '127.0.0.1', () => console.log(`Web 日志审计工作台运行于 http://127.0.0.1:${PORT}`));
module.exports = { server, demoLog, pruneReports };
