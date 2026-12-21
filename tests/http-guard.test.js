const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// 各测试文件并行执行，写接口用例用独立数据目录，避免互相计数干扰。
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wgal-http-guard-'));
process.env.WEB_LOG_AUDIT_DATA_DIR = DATA;
const { server, demoLog } = require('../src/server/server');
test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

function listen() {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function close() {
  return new Promise(resolve => server.close(resolve));
}
// 用 node:http 发请求，才能自由设置 Host / Origin 这类浏览器不允许脚本改写的头。
function request(port, { method = 'GET', path: pathname = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { parsed = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json: parsed });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
const countReports = () => (fs.existsSync(DATA) ? fs.readdirSync(DATA).length : 0);
const JSON_POST = { 'Content-Type': 'application/json' };

test('非 JSON 请求体被拒绝，避免跨站表单以 text/plain 绕过预检写入本机', async () => {
  const port = await listen();
  try {
    const before = countReports();
    const response = await request(port, {
      method: 'POST', path: '/api/analyze', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ text: demoLog() }),
    });
    assert.equal(response.status, 415);
    assert.match(response.json.error, /application\/json/);
    assert.equal(countReports(), before, '被拒绝的请求不应写出报告文件');
  } finally { await close(); }
});

test('跨站来源的写请求返回 403 且不落盘', async () => {
  const port = await listen();
  try {
    const before = countReports();
    const response = await request(port, {
      method: 'POST', path: '/api/analyze',
      headers: { ...JSON_POST, Origin: 'https://evil.example' },
      body: JSON.stringify({ text: demoLog() }),
    });
    assert.equal(response.status, 403);
    assert.match(response.json.error, /跨站/);
    assert.equal(countReports(), before);
  } finally { await close(); }
});

test('同源 Origin 与非浏览器请求都允许写入', async () => {
  const port = await listen();
  const created = [];
  try {
    const sameOrigin = await request(port, {
      method: 'POST', path: '/api/analyze',
      headers: { ...JSON_POST, Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ text: demoLog(), filename: 'same-origin.log' }),
    });
    assert.equal(sameOrigin.status, 200);
    created.push(sameOrigin.json.id);
    const noOrigin = await request(port, {
      method: 'POST', path: '/api/analyze', headers: JSON_POST,
      body: JSON.stringify({ text: demoLog(), filename: 'cli.log' }),
    });
    assert.equal(noOrigin.status, 200);
    created.push(noOrigin.json.id);
  } finally {
    await close();
    for (const id of created) fs.rmSync(path.join(DATA, `${id}.json`), { force: true });
  }
});

test('非回环主机名被拒绝，防止 DNS 重绑定读取本机报告', async () => {
  const port = await listen();
  try {
    const rebound = await request(port, { path: '/api/history', headers: { Host: 'attacker.example' } });
    assert.equal(rebound.status, 403);
    assert.match(rebound.json.error, /127\.0\.0\.1/);
    const localhost = await request(port, { path: '/api/history', headers: { Host: `localhost:${port}` } });
    assert.equal(localhost.status, 200);
    assert.ok(Array.isArray(localhost.json));
  } finally { await close(); }
});

test('页面与接口都带 CSP 等安全响应头', async () => {
  const port = await listen();
  try {
    const page = await request(port, { path: '/' });
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    const api = await request(port, { path: '/api/history' });
    assert.equal(api.headers['x-content-type-options'], 'nosniff');
    assert.equal(api.headers['cache-control'], 'no-store');
  } finally { await close(); }
});

test('报告写入原子化：不留临时文件，细节可读且处置记录不丢', async () => {
  const port = await listen();
  let id;
  try {
    const created = await request(port, {
      method: 'POST', path: '/api/analyze', headers: JSON_POST,
      body: JSON.stringify({ text: demoLog(), filename: 'atomic.log' }),
    });
    assert.equal(created.status, 200);
    id = created.json.id;
    const leftovers = fs.readdirSync(DATA).filter(name => name.startsWith(id) && name.endsWith('.tmp'));
    assert.deepEqual(leftovers, [], '写入完成后不应残留 .tmp 文件');

    const alert = created.json.alerts[0];
    const review = await request(port, {
      method: 'POST', path: `/api/history/${id}/alerts/${alert.id}/review`, headers: JSON_POST,
      body: JSON.stringify({ status: 'TRIAGED', actor: '复核员B', reason: '核对证据链' }),
    });
    assert.equal(review.status, 200);
    // 原子写入要求原文件始终可解析：改名后不应出现字段丢失或半截 JSON。
    const persisted = JSON.parse(fs.readFileSync(path.join(DATA, `${id}.json`), 'utf8'));
    assert.equal(persisted.alerts[0].disposition, 'TRIAGED');
    assert.equal(persisted.alerts[0].reviews.length, 1);
  } finally {
    await close();
    if (id) fs.rmSync(path.join(DATA, `${id}.json`), { force: true });
  }
});

test('损坏的报告文件返回 409 与可操作提示，而不是 500', async () => {
  fs.mkdirSync(DATA, { recursive: true });
  const broken = path.join(DATA, '44444444-4444-4444-4444-444444444444.json');
  fs.writeFileSync(broken, '{"id":"44444444-4444-4444-4444-444444444444","alerts":[');
  const port = await listen();
  try {
    const response = await request(port, { path: '/api/history/44444444-4444-4444-4444-444444444444' });
    assert.equal(response.status, 409);
    assert.match(response.json.error, /损坏/);
  } finally {
    await close();
    fs.rmSync(broken, { force: true });
  }
});

test('处置请求的操作人与理由必须是字符串，非字符串按无效输入拒绝', async () => {
  const port = await listen();
  let id;
  try {
    const created = await request(port, {
      method: 'POST', path: '/api/analyze', headers: JSON_POST,
      body: JSON.stringify({ text: demoLog() }),
    });
    id = created.json.id;
    const alertId = created.json.alerts[0].id;
    const response = await request(port, {
      method: 'POST', path: `/api/history/${id}/alerts/${alertId}/review`, headers: JSON_POST,
      body: JSON.stringify({ status: 'TRIAGED', actor: ['复核员'], reason: 'x' }),
    });
    assert.equal(response.status, 400);
  } finally {
    await close();
    if (id) fs.rmSync(path.join(DATA, `${id}.json`), { force: true });
  }
});
