# 本地接口与报告格式

> **这份文档回答**：本地服务提供哪些接口、请求和返回长什么样、报告字段各代表什么——供实现与人工复核对照。

服务由 `npm start` 启动，默认监听 `http://127.0.0.1:3000`。接口只供本机页面与离线复核使用，当前没有账号认证。以下示例中的 ID 均为示意值。

## 写入请求的前置校验

`POST` 与 `DELETE` 接口在读取请求体之前先做检查，任何一项不通过都不会写出或删除文件：

| 检查 | 适用方法 | 通过条件 | 不通过时 |
| --- | --- | --- | --- |
| `Host` | `POST`、`DELETE` | 主机名为 `127.0.0.1`、`localhost` 或 `::1`（可带端口） | `403`，防止 DNS 重绑定把外部域名解析到本机后读取报告 |
| `Origin` | `POST`、`DELETE` | 没有该头（非浏览器发起），或与 `Host` 同源 | `403`，防止其他网页以表单或脚本跨站提交 |
| `Content-Type` | `POST` | `application/json`（可带 charset） | `415`，防止跨站表单用 `text/plain` 绕过浏览器预检 |

报告文件先写到同目录临时文件再改名，读取端只会看到完整 JSON；启动时会清理上次中断遗留的 `.tmp` 文件。同一份报告的写入（保存、处置、删除）按报告 ID 串行执行，避免两次操作互相覆盖 `reviews` 或与淘汰同时发生。

## 导入与分析

`POST /api/analyze`，请求体为 JSON：

```json
{"filename":"access.jsonl","text":"{\"event_id\":\"e-1\",\"event_time\":\"2026-11-04T02:00:00Z\",\"route\":\"/home\",\"status\":200}"}
```

成功时返回完整报告，包含 `id`（本次运行 ID）、`datasetId`（输入内容哈希的短值）、`ruleVersion`、`summary`、`events`、`rejected`、`alerts` 和 `suppressed`。默认网页使用 P2-R9（在 P2-R7 的 `wp-login` 敏感路径与 P2-R5 的 SQL 注释拆分、NUL 截断后缀、onload 事件、登录路径按路径段匹配之上，`decodePath` 解码上限提到三次，可还原三层编码，见[规则卡](rules.md)）；`suppressed` 记录被外部批准清单抑制的候选告警，页面「异常事件」页单独列出规则、服务/会话、时间、理由与事件 ID，不计入告警数。分析失败或没有有效日志时返回错误对象 `{ "error": "原因" }`；请求体上限为 10 MB，单份日志最多 100,000 行。

`GET /api/demo` 返回示例文件名和日志文本，可直接作为分析接口的输入。

## 历史报告

`GET /api/history` 返回最近 20 份报告的摘要，包含报告 ID、文件名、分析时间和统计值。报告保存在本机 `data/{reportId}.json`；不存在的 ID 返回 404，文件存在但无法解析时返回 `409` 并提示重新导入，而不是 `500`。

`GET /api/history/{reportId}` 默认返回一份完整报告（保持对既有调用与导出的兼容）。加查询参数 `?view=light` 返回**轻量视图**：保留 `summary`、`alerts`、`statusGroups`、`timeline`、`topIps` 等概览字段，但 `events` 为空数组、`rejected` 最多保留前 20 条，并额外给出 `rejectedTotal`（隔离总行数）与 `light: true`。网页历史列表打开报告时走轻量视图，事件原文由下节的 `/events` 按需取回。

`GET /api/history/{reportId}/events?ids=事件ID1,事件ID2` 按 ID 回查事件原文，返回 `{ "events": [...], "missing": [...] }`：命中的事件与完整报告里 `events` 的元素同构（含 `raw` 与行号），找不到的 ID 进入 `missing` 而不是让整个请求失败。`ids` 为空返回 `400`；单次最多 500 个 ID，超出返回 `400`；报告不存在返回 `404`，文件损坏返回 `409`。

`DELETE /api/history/{reportId}` 删除一份历史报告，成功返回 `{ "deleted": "{reportId}" }` 且文件被移除；不存在返回 `404`。删除接口同样接受 `Host` 与 `Origin` 校验（跨站来源 `403`），不要求 `Content-Type`。

**保留上限**：`data/` 最多保留 200 份报告（`src/core/constants.js` 的 `MAX_REPORTS`）。每次保存新报告后，在锁内按 `createdAt` 升序清理最旧的报告直到回到上限；无法解析或缺少 `createdAt` 的文件排在最前优先清理，因此损坏文件不会永久占位。

一个有效事件保留 `eventId`、规范化的 UTC 时间、请求字段、原始行号和 `raw` 文本。`sourceField` 标明来源地址来自哪个日志字段；只有转发头而没有直接来源地址时记为 `missing`，也不会用该头做窗口分组。一个隔离项保留 `line`、`reason` 与 `raw`。告警的 `eventIds` 指向同一报告 `events` 中的事件，`ruleVersion` 固定为告警产生时的规则版本。原始字段是非可信输入，复核时应作为数据展示。

## 报告命令行（单文件或多文件）

`npm run report -- <日志文件> [更多日志文件...] [--json] [--explain] [--fail-on-high]`（等价于 `node scripts/report.js <日志文件> [更多日志文件...] [--json] [--explain] [--fail-on-high]`）不启动服务、不写 `data/`，直接调用与网页相同的 `analyze()` 输出审计结论：

- 默认输出 Markdown：报告头（文件、数据集 ID、规则版本、有效请求数、时间范围、隔离行、独立来源、告警与高危数）、状态码分布表、告警数前 5 的来源 IP 表、告警表（级别、规则、来源 IP、时间、响应码、证据、事件 ID）与隔离行样本。给多个日志文件时先在最顶部输出「`# Web 日志审计汇总`」表（列：`#`、文件、规则版本、有效请求、隔离行、告警、高危，末尾一行合计），再逐个输出完整报告，两份报告之间用单独一行 `---` 分隔；单文件不输出汇总表，保持原输出不变；任一文件不可读、超过 10 MB 或分析失败时整体以 1 结束，不输出半截结果。
- `--json` 输出完整报告的字段但剔除 `events` 明细，并以 `eventCount` 给出事件总数，适合脚本消费；单文件保持对象形状不变（兼容既有脚本），多文件时输出 JSON 数组（顺序与参数顺序一致）。
- `--explain` 追加「逐规则命中说明」：Markdown 下新增一章，按规则 ID 列出规则名、级别、告警数与关联事件数；与 `--json` 同用时以 `ruleExplanation` 数组输出同一内容（多文件时每个报告对象各带一份）。不加该参数时输出与之前一致。
- `--fail-on-high` 脚本化检查开关：任一文件报告 `summary.highCount > 0` 时在正常输出后以退出码 `2` 结束；没有高危告警（包括只有中危告警）时仍以 `0` 结束。输出内容不受影响，可与 `--json` / `--explain` 组合。
- 无参数打印用法并以退出码 1 结束；`--help` 打印用法并以 0 结束；文件不可读、超过 10 MB 或分析阶段输入非法时，标准错误输出中文提示并以 1 结束。退出码 `2` 只表示「分析成功但存在高危告警」，与 `1`（用法或输入错误）区分。

## 人工处置

`POST /api/history/{reportId}/alerts/{alertId}/review` 的请求体示例：

```json
{"status":"TRIAGED","actor":"复核员A","reason":"已核对触发事件，等待业务确认"}
```

允许的状态路径为 `NEW → TRIAGED → CONFIRMED/DISMISSED → CLOSED`。每次请求必须提供非空操作人和理由（操作人 ≤80 字、理由 ≤500 字）。成功时返回更新后的完整报告；状态转换不合法、字段缺失或字段不是字符串时返回 400。`reviews` 数组按顺序保存每次操作的 `from`、`to`、`actor`、`reason` 和 `at`。操作人只是输入文本，当前系统无法验证其真实身份。

## 复核建议

用报告 ID 找到完整报告后，先检查 `summary.invalidCount` 与 `rejected`，再根据某条告警的 `eventIds` 回查 `events`。最后核对告警的 `ruleVersion`、证据摘要及 `reviews`。不要仅凭路径字符串、IP 或告警数量推断个人身份或实际攻击结果。
