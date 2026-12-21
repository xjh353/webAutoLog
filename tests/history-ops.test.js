const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
// 各测试文件并行执行，这里用独立数据目录避免报告计数与淘汰互相干扰。
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wgal-history-ops-'));
process.env.WEB_LOG_AUDIT_DATA_DIR = DATA;
const { server, demoLog } = require('../src/server/server');
const { MAX_REPORTS } = require('../src/core/constants');
test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

function listen() {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function close() {
  return new Promise(resolve => server.close(resolve));
}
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
const JSON_POST = { 'Content-Type': 'application/json' };
const post = (port, pathname, body, headers = {}) => request(port, { method: 'POST', path: pathname, headers: { ...JSON_POST, ...headers }, body: JSON.stringify(body) });
const cleanup = ids => { for (const id of ids) fs.rmSync(path.join(DATA, `${id}.json`), { force: true }); };

test('view=light 只返回概览与截断后的隔离样本，默认仍返回完整报告', async () => {
  const port = await listen();
  let id;
  try {
    const bad = Array.from({ length: 25 }, (_, i) => `坏行-${i + 1} 不是有效日志`).join('\n');
    const created = await post(port, '/api/analyze', { text: `${demoLog()}\n${bad}`, filename: 'light.log' });
    id = created.json.id;
    const light = await request(port, { path: `/api/history/${id}?view=light` });
    assert.equal(light.status, 200);
    assert.equal(light.json.light, true);
    assert.deepEqual(light.json.events, [], '轻量视图不应携带事件明细');
    assert.equal(light.json.rejected.length, 20, '隔离样本最多带回 20 行');
    assert.equal(light.json.rejectedTotal, 25, '隔离总数要单独给出，避免被截断误导');
    assert.equal(light.json.summary.total, 102);
    assert.equal(light.json.alerts.length, 23);
    assert.ok(light.json.alerts[0].eventIds.length > 0, '告警应保留事件 ID 以便按需回查');
    assert.equal('invalidLines' in light.json, true);

    const full = await request(port, { path: `/api/history/${id}` });
    assert.equal(full.status, 200);
    assert.equal(full.json.events.length, 102);
    assert.equal(full.json.rejected.length, 25);
    assert.equal(full.json.light, undefined);
  } finally {
    await close();
    if (id) cleanup([id]);
  }
});

test('/events 按 ID 回查事件原文，缺失 ID 显式列出', async () => {
  const port = await listen();
  let id;
  try {
    const created = await post(port, '/api/analyze', { text: demoLog(), filename: 'lookup.log' });
    id = created.json.id;
    const ids = created.json.alerts[0].eventIds.slice(0, 2);
    const response = await request(port, { path: `/api/history/${id}/events?ids=${encodeURIComponent(ids.join(','))},no-such-id` });
    assert.equal(response.status, 200);
    assert.deepEqual(response.json.events.map(event => event.eventId), ids);
    assert.ok(response.json.events.every(event => typeof event.raw === 'string' && typeof event.line === 'number'));
    assert.deepEqual(response.json.missing, ['no-such-id']);
  } finally {
    await close();
    if (id) cleanup([id]);
  }
});

test('/events 对缺少 ids、超过 500 个 ID、不存在或损坏的报告给出明确状态码', async () => {
  fs.mkdirSync(DATA, { recursive: true });
  const brokenId = '45555555-5555-4555-8555-555555555555';
  fs.writeFileSync(path.join(DATA, `${brokenId}.json`), '{"events":[');
  const port = await listen();
  let id;
  try {
    const created = await post(port, '/api/analyze', { text: demoLog(), filename: 'limits.log' });
    id = created.json.id;
    assert.equal((await request(port, { path: `/api/history/${id}/events` })).status, 400);
    const tooMany = Array.from({ length: 501 }, (_, i) => `x-${i}`).join(',');
    const over = await request(port, { path: `/api/history/${id}/events?ids=${tooMany}` });
    assert.equal(over.status, 400);
    assert.match(over.json.error, /500/);
    assert.equal((await request(port, { path: '/api/history/46666666-6666-4666-8666-666666666666/events?ids=a' })).status, 404);
    assert.equal((await request(port, { path: `/api/history/${brokenId}/events?ids=a` })).status, 409);
  } finally {
    await close();
    if (id) cleanup([id]);
    fs.rmSync(path.join(DATA, `${brokenId}.json`), { force: true });
  }
});

test('DELETE 删除报告：返回被删 ID，文件消失，再查 404 且不在历史列表', async () => {
  const port = await listen();
  try {
    const created = await post(port, '/api/analyze', { text: demoLog(), filename: 'to-delete.log' });
    const id = created.json.id;
    const removed = await request(port, { method: 'DELETE', path: `/api/history/${id}` });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json, { deleted: id });
    assert.equal(fs.existsSync(path.join(DATA, `${id}.json`)), false);
    assert.equal((await request(port, { path: `/api/history/${id}` })).status, 404);
    const list = await request(port, { path: '/api/history' });
    assert.equal(list.json.some(item => item.id === id), false);
    assert.equal((await request(port, { method: 'DELETE', path: `/api/history/${id}` })).status, 404);
  } finally { await close(); }
});

test('DELETE 同样受同源校验保护：跨站来源 403 且文件保留，非浏览器调用放行', async () => {
  const port = await listen();
  let id;
  try {
    const created = await post(port, '/api/analyze', { text: demoLog(), filename: 'guard-delete.log' });
    id = created.json.id;
    const blocked = await request(port, { method: 'DELETE', path: `/api/history/${id}`, headers: { Origin: 'https://evil.example' } });
    assert.equal(blocked.status, 403);
    assert.equal(fs.existsSync(path.join(DATA, `${id}.json`)), true, '被拒绝的删除不能动文件');
    const allowed = await request(port, { method: 'DELETE', path: `/api/history/${id}`, headers: { Origin: `http://127.0.0.1:${port}` } });
    assert.equal(allowed.status, 200);
    id = null;
  } finally {
    await close();
    if (id) cleanup([id]);
  }
});

test('超过保留上限时按 createdAt 淘汰最旧的报告，新报告保留', () => {
  // 共用 data/ 会被并行测试干扰，这里用独立数据目录起一个子进程验证淘汰逻辑。
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgal-prune-'));
  const base = Date.UTC(2000, 0, 1);
  const seeds = Array.from({ length: MAX_REPORTS }, (_, i) => {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
      id, filename: `seed-${i}.log`, createdAt: new Date(base + i * 1000).toISOString(),
      summary: { total: 0, uniqueIps: 0, alertCount: 0, highCount: 0, errorRate: 0, invalidCount: 0, from: null, to: null },
    }));
    return id;
  });
  const target = JSON.stringify(path.join(__dirname, '..', 'src', 'server', 'server.js'));
  const child = `const http=require('node:http');const {server}=require(${target});` +
    `server.listen(0,'127.0.0.1',()=>{const port=server.address().port;` +
    `const body=JSON.stringify({filename:'newest.log',text:'203.0.113.5 - - [04/Nov/2026:10:05:00 +0800] "GET / HTTP/1.1" 200 12 "-" "curl"'});` +
    `const req=http.request({host:'127.0.0.1',port,method:'POST',path:'/api/analyze',headers:{'Content-Type':'application/json'}},res=>{` +
    `let d='';res.on('data',c=>d+=c);res.on('end',()=>{process.stdout.write(JSON.parse(d).id);server.close();});});req.end(body);});`;
  try {
    const out = spawnSync(process.execPath, ['-e', child], { encoding: 'utf8', env: { ...process.env, WEB_LOG_AUDIT_DATA_DIR: dir } });
    assert.equal(out.status, 0, out.stderr);
    const id = out.stdout.trim();
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.equal(fs.existsSync(path.join(dir, `${seeds[0]}.json`)), false, '最旧的种子报告应被淘汰');
    assert.equal(fs.existsSync(path.join(dir, `${seeds[1]}.json`)), true, '只应淘汰到上限，第二旧的种子报告仍在');
    assert.equal(fs.existsSync(path.join(dir, `${seeds.at(-1)}.json`)), true, '最新的种子报告不应被淘汰');
    assert.equal(fs.existsSync(path.join(dir, `${id}.json`)), true, '新报告应保留');
    assert.equal(fs.readdirSync(dir).filter(name => name.endsWith('.json')).length, MAX_REPORTS, '目录内报告数应回到上限');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
