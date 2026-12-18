const $ = id => document.getElementById(id);
let report = null;
let view = 'overview';
let history = [];
let visibleAlerts = 100;
let eventCache = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const DISPOSITION_LABEL = { NEW: '待分诊', TRIAGED: '已分诊', CONFIRMED: '已确认', DISMISSED: '已排除', CLOSED: '已关闭' };

function formatTime(value) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '时间未知';
}

// 事件原文默认不进内存：刚分析完的报告事件都在手上，直接入缓存；从历史打开的轻量报告再按事件 ID 增量回查。
function rememberEvents(events) {
  for (const event of events || []) eventCache.set(event.eventId, event);
}

async function loadEventsByIds(ids) {
  const missing = ids.filter(id => !eventCache.has(id));
  if (!missing.length) return;
  const data = await api(`/api/history/${report.id}/events?ids=${encodeURIComponent(missing.join(','))}`);
  for (const event of data.events || []) eventCache.set(event.eventId, event);
  for (const id of data.missing || []) eventCache.set(id, null);
}

// 规则下拉跟着当前报告刷新，但保留用户已选的规则，避免重新分析后筛选条件莫名失效。
function refreshRuleOptions() {
  const select = $('rule-filter');
  const previous = select.value;
  select.replaceChildren(new Option('全部规则', 'all'));
  for (const option of AlertFilter.ruleOptions(report?.alerts)) select.append(new Option(option.label, option.value));
  select.value = [...select.options].some(item => item.value === previous) ? previous : 'all';
}

function message(text, error = false) {
  $('message').hidden = !text;
  $('message').textContent = text || '';
  $('message').classList.toggle('error', error);
}

async function api(url, options) {
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败');
  return result;
}

function setView(next) {
  view = next;
  for (const name of ['overview', 'alerts', 'history']) $('nav-' + name).classList.toggle('active', name === next);
  $('report').hidden = next !== 'overview' || !report;
  $('alerts-view').hidden = next !== 'alerts';
  $('history-view').hidden = next !== 'history';
  $('upload-card').hidden = next !== 'overview';
  $('import-button').hidden = next !== 'overview';
  const titles = { overview: 'Web 日志安全总览', alerts: '异常事件', history: '分析记录' };
  $('main-title').textContent = titles[next];
  $('page-name').textContent = { overview: '安全总览', alerts: '异常事件', history: '分析记录' }[next];
  $('subtitle').textContent = { overview: '导入访问日志，快速发现异常行为并追踪审计线索。', alerts: '定位可疑请求，查看证据并制定下一步排查动作。', history: '查看保存在本机的近期分析报告。' }[next];
  if (next === 'history') loadHistory();
  if (next === 'alerts') renderAlerts();
}

function renderReport() {
  if (!report) return;
  visibleAlerts = 100;
  eventCache = new Map();
  rememberEvents(report.events);
  const { summary, statusGroups, timeline, topIps } = report;
  $('report-filename').textContent = report.filename;
  $('report-time').textContent = formatTime(report.createdAt);
  $('metric-total').textContent = summary.total.toLocaleString();
  $('metric-alerts').textContent = summary.alertCount.toLocaleString();
  $('metric-high').textContent = summary.highCount.toLocaleString();
  $('metric-error').textContent = `${summary.errorRate}%`;
  $('nav-alert-count').textContent = summary.alertCount;
  $('donut-total').textContent = summary.total.toLocaleString();

  const chart = $('traffic-chart'); chart.replaceChildren();
  const points = timeline.length > 70 ? timeline.filter((_, i) => i % Math.ceil(timeline.length / 70) === 0) : timeline;
  const max = Math.max(1, ...points.map(p => p.count));
  for (const point of points) {
    const bar = el('div', 'bar');
    bar.style.height = `${Math.max(3, point.count / max * 100)}%`;
    bar.title = `${formatTime(point.time)} · ${point.count} 次`;
    chart.append(bar);
  }
  if (!points.length) chart.append(el('div', 'muted', '日志中没有可识别的时间信息'));
  $('chart-axis').replaceChildren(el('span', '', points.length ? formatTime(points[0].time) : ''), el('span', '', points.length ? formatTime(points.at(-1).time) : ''));

  const segments = [
    ['2xx 成功', statusGroups.success, '#4e95ec'], ['3xx 跳转', statusGroups.redirect, '#8ab8f4'],
    ['4xx 客户端错误', statusGroups.clientError, '#f0b462'], ['5xx 服务端错误', statusGroups.serverError, '#ed7474'],
  ];
  let current = 0;
  $('status-donut').style.background = `conic-gradient(${segments.map(([, count, color]) => { const start = current; current += count / summary.total * 100; return `${color} ${start}% ${current}%`; }).join(',')})`;
  const legend = $('status-legend'); legend.replaceChildren();
  for (const [label, count, color] of segments) {
    const row = el('div', 'legend-row'); const name = el('span'); const dot = el('i', 'legend-dot'); dot.style.background = color;
    name.append(dot, document.createTextNode(label)); row.append(name, el('b', '', count.toLocaleString())); legend.append(row);
  }

  $('ip-count').textContent = `${summary.uniqueIps} 个 IP`;
  const ipList = $('ip-list'); ipList.replaceChildren();
  for (const ip of topIps.slice(0, 5)) {
    const row = el('div', 'ip-row'); row.append(el('strong', '', ip.ip), el('span', '', `${ip.requests} 次请求`), el('span', 'ip-alert', `${ip.alerts} 条告警`)); ipList.append(row);
  }
  const findings = $('findings'); findings.replaceChildren();
  const findingData = [
    ['⚑', `${summary.highCount} 条高危事件`, summary.highCount ? '建议优先核查注入、脚本攻击及异常登录来源。' : '当前日志未命中高危规则。'],
    ['◎', `${summary.uniqueIps} 个独立来源`, '结合重点来源 IP 查看集中访问和错误请求。'],
    ['▤', `${summary.invalidCount} 行未解析`, summary.invalidCount ? `行号：${report.invalidLines.join('、')}${summary.invalidCount > 20 ? '…' : ''}` : '全部非空日志行均已成功解析。'],
  ];
  if (report.suppressed?.length) findingData.push(['⊘', `${report.suppressed.length} 条候选被抑制`, '因外部批准清单等原因未计入告警，可在「异常事件」页查看理由与事件 ID。']);
  for (const [icon, title, desc] of findingData) { const row = el('div', 'finding'); const box = el('div', 'finding-icon', icon); const body = el('div'); body.append(el('strong', '', title), el('p', '', desc)); row.append(box, body); findings.append(row); }
  if (report.rejected?.length) {
    const rejectedTotal = report.rejectedTotal ?? report.rejected.length;
    const details = el('details', 'evidence-details');
    details.append(el('summary', '', `查看隔离记录（共 ${rejectedTotal} 行，展示前 20 行）`));
    const sample = report.rejected.slice(0, 20).map(item => `第 ${item.line} 行 · ${item.reason}\n${item.raw}`);
    details.append(el('pre', '', sample.join('\n\n')));
    findings.append(details);
  }
  if (summary.invalidCount) message(`有 ${summary.invalidCount} 行无法解析，已跳过。`);
  else message('');
  refreshRuleOptions();
  renderAlerts();
  setView('overview');
}

function renderAlerts() {
  const body = $('alerts-body'); body.replaceChildren();
  const rows = AlertFilter.filterAlerts(report?.alerts, {
    severity: $('severity-filter').value, status: $('status-filter').value,
    rule: $('rule-filter').value, query: $('alert-search').value,
  });
  for (const alert of rows.slice(0, visibleAlerts)) {
    const tr = el('tr'); const level = el('td'); level.append(el('span', `severity ${alert.severity}`, alert.severity === 'high' ? '高危' : '中危'));
    const rule = el('td'); rule.append(el('span', 'rule-name', alert.rule), el('span', 'evidence', alert.evidence), el('span', 'advice', alert.advice));
    if (alert.eventIds?.length) rule.append(el('span', 'trace', `证据 ${alert.eventIds.length} 条 · ${alert.eventIds.slice(0, 5).join(', ')}${alert.eventIds.length > 5 ? '…' : ''} · ${alert.ruleVersion || '旧版'}`));
    if (alert.eventIds?.length) {
      const details = el('details', 'evidence-details');
      details.append(el('summary', '', `查看原始证据（${alert.eventIds.length} 条）`));
      details.addEventListener('toggle', async () => {
        if (!details.open || details.dataset.loaded) return;
        details.dataset.loaded = 'loading';
        try {
          await loadEventsByIds(alert.eventIds);
        } catch (error) {
          details.dataset.loaded = '';
          message(`证据回查失败：${error.message}`, true);
          return;
        }
        const lines = alert.eventIds.map(id => {
          const event = eventCache.get(id);
          return event ? `第 ${event.line} 行 · ${id}\n${event.raw}` : `${id} · 原始记录缺失`;
        });
        details.append(el('pre', '', lines.join('\n\n')));
        details.dataset.loaded = 'true';
      });
      rule.append(details);
    }
    const review = el('td');
    const disposition = alert.disposition || 'NEW';
    review.append(el('span', 'trace', `${disposition} · ${DISPOSITION_LABEL[disposition] || '未知'}`));
    const actions = { NEW: [['TRIAGED', '分诊']], TRIAGED: [['CONFIRMED', '确认'], ['DISMISSED', '排除']], CONFIRMED: [['CLOSED', '关闭']], DISMISSED: [['CLOSED', '关闭']] };
    for (const [status, label] of actions[alert.disposition || 'NEW'] || []) {
      const button = el('button', 'review-btn', label);
      button.addEventListener('click', () => reviewAlert(alert, status));
      review.append(button);
    }
    if (alert.reviews?.length) {
      const history = el('details', 'evidence-details');
      history.append(el('summary', '', `处置记录（${alert.reviews.length}）`));
      history.append(el('pre', '', alert.reviews.map(item =>
        `${formatTime(item.at)} · ${item.actor}\n${item.from} → ${item.to}\n理由：${item.reason}`).join('\n\n')));
      review.append(history);
    }
    tr.append(level, rule, el('td', '', alert.ip), el('td', '', formatTime(alert.time)), el('td', '', String(alert.status)), review); body.append(tr);
  }
  $('alerts-empty').hidden = rows.length > 0;
  renderSuppressed();
  const counts = AlertFilter.dispositionCounts(report?.alerts);
  const more = $('more-alerts');
  more.hidden = !report;
  more.textContent = rows.length > visibleAlerts
    ? `已显示 ${visibleAlerts} / ${rows.length} 条 · 显示更多`
    : `已显示 ${rows.length} 条（全部 ${counts.all} 条 · 待分诊 ${counts.NEW} 条）`;
}

// 被抑制的候选（如获批压测）单独展示：不计入告警数，但保留规则、来源、理由与事件 ID 供复核。
function renderSuppressed() {
  const panel = $('suppressed-panel');
  const items = report?.suppressed || [];
  panel.hidden = !items.length;
  if (!items.length) { panel.replaceChildren(); return; }
  const head = el('tr');
  for (const label of ['规则', '服务 / 会话', '时间', '原因', '事件 ID']) head.append(el('th', '', label));
  const body = el('tbody');
  for (const item of items) {
    const tr = el('tr');
    const ids = item.eventIds || [];
    const scope = [item.service, item.sessionId].filter(Boolean).join(' / ') || '—';
    const trace = ids.length ? `${ids.length} 条 · ${ids.slice(0, 3).join(', ')}${ids.length > 3 ? '…' : ''}` : '—';
    tr.append(el('td', '', item.ruleId || '—'), el('td', '', scope), el('td', '', formatTime(item.time)),
      el('td', '', item.reason || '—'), el('td', 'trace', trace));
    body.append(tr);
  }
  const table = el('table'); const thead = el('thead'); thead.append(head); table.append(thead, body);
  const wrap = el('div', 'table-wrap'); wrap.append(table);
  panel.replaceChildren(
    el('h3', 'suppressed-title', `已抑制的候选告警（${items.length} 条）`),
    el('p', 'suppressed-note', '这些候选未计入告警数，保留理由与事件 ID 供人工复核。'),
    wrap,
  );
}

async function reviewAlert(alert, status) {
  const actor = prompt('操作人（用于审计记录）：');
  if (!actor?.trim()) return;
  const reason = prompt('处置理由：');
  if (!reason?.trim()) return;
  try {
    report = await api(`/api/history/${report.id}/alerts/${alert.id}/review`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, actor: actor.trim(), reason: reason.trim() }),
    });
    rememberEvents(report.events);
    message('处置已记录。');
    renderAlerts();
  } catch (error) { message(error.message, true); }
}

async function loadHistory() {
  try { history = await api('/api/history'); } catch (error) { message(error.message, true); return; }
  const list = $('history-list'); list.replaceChildren();
  if (!history.length) { list.append(el('div', 'muted', '暂无分析记录。导入日志后会保存在这里。')); return; }
  for (const item of history) {
    const row = el('div', 'history-item');
    const open = el('button', 'history-open'); const info = el('div');
    info.append(el('strong', '', item.filename), el('small', '', `${formatTime(item.createdAt)} · ${item.summary.total} 次请求 · ${item.summary.uniqueIps} 个来源 IP`));
    open.append(info, el('span', '', `${item.summary.alertCount} 条告警  →`));
    open.addEventListener('click', async () => {
      try { report = await api(`/api/history/${item.id}?view=light`); renderReport(); }
      catch (error) { message(error.message, true); }
    });
    const remove = el('button', 'history-delete', '删除');
    remove.title = '删除这份保存在本机的报告';
    remove.addEventListener('click', async () => {
      if (!confirm(`确定删除本机报告「${item.filename}」？删除后不可恢复。`)) return;
      try {
        await api(`/api/history/${item.id}`, { method: 'DELETE' });
        if (report?.id === item.id) { report = null; $('report').hidden = true; $('nav-alert-count').textContent = '0'; }
        message('报告已删除。');
        await loadHistory();
      } catch (error) { message(error.message, true); }
    });
    row.append(open, remove);
    list.append(row);
  }
}

async function analyzeText(text, filename) {
  message('正在分析日志…'); $('import-button').disabled = true;
  try { report = await api('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, filename }) }); renderReport(); }
  catch (error) { message(error.message, true); }
  finally { $('import-button').disabled = false; $('file-input').value = ''; }
}

async function handleFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) return message('文件超过 10 MB 上限。', true);
  await analyzeText(await file.text(), file.name);
}

async function download(format) {
  if (!report) return message('请先导入日志。', true);
  let content, type;
  if (format === 'json') {
    // 轻量报告不含事件原文；导出 JSON 前重新取一次完整报告，保证导出覆盖全部事件。
    try {
      const full = report.light ? await api(`/api/history/${report.id}`) : report;
      content = JSON.stringify(full, null, 2);
    } catch (error) { return message(`导出失败：${error.message}`, true); }
    type = 'application/json';
  } else {
    const columns = ['severity', 'rule', 'ruleVersion', 'time', 'ip', 'method', 'path', 'status', 'count', 'eventIds', 'disposition', 'evidence', 'advice'];
    content = CsvExport.toCsv(columns, report.alerts);
    type = 'text/csv';
  }
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = `audit-${report.id.slice(0, 8)}.${format}`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

for (const name of ['overview', 'alerts', 'history']) $('nav-' + name).addEventListener('click', () => setView(name));
$('import-button').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', event => handleFile(event.target.files[0]));
$('demo-button').addEventListener('click', async () => { try { const demo = await api('/api/demo'); await analyzeText(demo.text, demo.filename); } catch (error) { message(error.message, true); } });
for (const name of ['severity-filter', 'status-filter', 'rule-filter']) {
  $(name).addEventListener('change', () => { visibleAlerts = 100; renderAlerts(); });
}
$('alert-search').addEventListener('input', () => { visibleAlerts = 100; renderAlerts(); });
$('more-alerts').addEventListener('click', () => { visibleAlerts += 100; renderAlerts(); });
$('export-json').addEventListener('click', () => download('json'));
$('export-csv').addEventListener('click', () => download('csv'));
const drop = $('upload-card');
drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('dragging'); });
drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
drop.addEventListener('drop', event => { event.preventDefault(); drop.classList.remove('dragging'); handleFile(event.dataTransfer.files[0]); });
