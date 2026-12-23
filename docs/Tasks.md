# Tasks：任务分解与证据

> **这份文档回答**：有哪些任务、每项怎么验收、证据在哪、当前状态如何——是"哪件事做完了、凭什么"的对照表。

任务状态只表示仓库内已完成的工作或明确的外部待办。每个任务有验收方式；新增任务沿用 `T-编号`，写清依赖、负责人、状态、证据与失败记录。未指定的外部负责人保持“待确定”，不虚构分工。

| ID | 任务与依赖 | 验收方式与证据 | 状态 |
| --- | --- | --- | --- |
| T-01 | 需求、输入与规则契约 | [README](../README.md)、[项目设计](project.md)、[规则卡](rules.md)、[接口](api.md) | 已完成 |
| T-02 | 日志解析、UTC 规范化、坏行和重复 ID 隔离；依赖 T-01 | `src/analysis/parser.js`、`normalizer.js`；`tests/analyzer.test.js` | 已完成 |
| T-03 | 请求/窗口检测和证据关联；依赖 T-02 | `src/analysis/rules/`、`analyzer.js`、`report-builder.js`；测试覆盖跨分钟窗口与事件 ID | 已完成 |
| T-04 | 本机接口、页面、报告保存与人工处置；依赖 T-03 | `src/server/server.js`、`public/`、`tests/server.test.js` | 已完成 |
| T-05 | 固定合成数据与双版本实验；依赖 T-03 | `fixtures/`、`scripts/eval.js`、[实验约定](experiment.md)、[评价记录](evaluation.md)、[固化运行证据](../evidence/README.md)、[成本记录](../evidence/cost.md)与[选择说明](decision.md)；运行 `npm run eval` | 已完成合成样本验证 |
| T-06 | 项目级 Harness、ADR 与阶段计划；依赖 T-01 至 T-05 | [材料索引](材料索引.md)、根目录 `AGENTS.md`、[ADR-0001](adr/0001-offline-audit-architecture.md)、[ADR-0002](adr/0002-approved-load-experiment.md)、[Global](Global.md)、[Plan](Plan.md)、[课程要求对照与四项量规自评](课程要求对照.md) | 已完成文档整理 |
| T-07 | 伙伴独立复现与对抗；依赖 T-05、T-06 | 伙伴按[交接说明](experiment.md)与[复核模板](peer-review.md)（交接包四件、20 分钟安排、伙伴三句话、两种完成标准）实际运行，保存自己的结果目录、范围说明与签署 | 待伙伴执行，负责人待确定；模板已备齐，空白栏一律不代填 |
| T-08 | 真实业务校准与治理；依赖授权样本和业务方 | 独立会话标签、阈值与批准清单责任、权限/存储评估、人工结论 | 未启动，负责人待确定 |
| T-09 | 增量迭代 1：本机写入面加固与告警筛选；依赖 T-04 | `src/server/server.js`（Host/Origin/Content-Type 校验、原子写、报告锁、安全响应头）、`public/filters.js` 与页面三个筛选器；`tests/http-guard.test.js`、`tests/filters.test.js`；[增量交付记录](增量交付记录.md)；运行 `npm test` | 已完成（增量 01，45/45 通过） |
| T-10 | 增量迭代 2：`data/` 保留上限与删除入口、历史详情按需加载、单文件报告 CLI；依赖 T-09 | `src/core/constants.js`（`MAX_REPORTS = 200`）、`src/server/server.js`（`DELETE /api/history/{id}`、`?view=light`、`/events`、保存时淘汰最旧）、`public/app.js` 与 `public/style.css`（历史删除按钮、证据按需回查）、`scripts/report.js` 与 `package.json` 的 `report` 脚本；`tests/history-ops.test.js`、`tests/report-cli.test.js`；[增量交付记录](增量交付记录.md)；运行 `npm test`、`npm run eval` | 已完成（增量 02，55/55 通过） |
| T-11 | 增量迭代 3：登录路径匹配收窄、`suppressed` 页面可见、规则版本升 P2-R3 / P2-R4；依赖 T-10 | `src/analysis/rules/window-rules.js`（`isLoginPath` 按路径段匹配）、`src/core/constants.js`（`P2-R3` / `P2-R4`）、`fixtures/login-path-cases.json`、`public/app.js` 与 `public/index.html`（已抑制候选面板）；`tests/login-path.test.js`；[规则卡](rules.md)、[评价记录](evaluation.md)；运行 `npm test`、`npm run eval` | 已完成（增量 03，59/59 通过；历史证据未改写） |
| T-12 | 增量迭代 4：对抗样本集（编码绕过、大小写、多层编码、近形与已知缺口）与评价脚本逐规则 TP/FP 归因表；依赖 T-11 | `fixtures/adversarial-cases.json`（27 条单事件样本）、`tests/adversarial.test.js`（3 项）、`scripts/eval.js`（`attributeByRule` 与结果字段 `attribution`）、`tests/experiment.test.js`（归因断言）；[规则卡](rules.md)、[评价记录](evaluation.md)；运行 `npm test`、`npm run eval` | 已完成（增量 04，63/63 通过；规则代码与版本未变，仍 P2-R3 / P2-R4） |
| T-13 | 增量迭代 5：P2-R5 / P2-R6 补齐三条已知缺口（SQL 注释拆分、NUL 截断后缀、svg onload）+ 报告 CLI `--explain`；依赖 T-12 | `src/analysis/rules/request-rules.js`（SQL 预匹配去 `/**/` 注释、NUL 后缀、`on(?:error\|load)=`）、`src/core/constants.js`（`P2-R5` / `P2-R6`）、`fixtures/adversarial-cases.json`（29 条：应命中 19／缺口 4／良性近形 6）、`fixtures/login-path-cases.json`、`tests/rule-upgrade.test.js`（2 项）、`scripts/report.js`（`--explain` / `explainRules`）、`tests/report-cli.test.js`；[规则卡](rules.md)、[评价记录](evaluation.md)；运行 `npm test`、`npm run eval` | 已完成（增量 05，66/66 通过；历史证据未改写） |
| T-14 | 增量迭代 6：P2-R7 / P2-R8 把 `wp-login` 纳入敏感路径枚举（`/wp-login.php` 由缺口转正）+ 报告 CLI `--fail-on-high` 退出码开关（高危退出 2）；依赖 T-13 | `src/analysis/rules/request-rules.js`（敏感路径枚举加 `wp-login`）、`src/core/constants.js`（`P2-R7` / `P2-R8`）、`fixtures/adversarial-cases.json`（30 条：应命中 20／缺口 3／良性近形 7，新增 `wp-login-path` 与 `benign-wp-login-help`）、`fixtures/login-path-cases.json`、`tests/rule-upgrade.test.js`（3 项）、`tests/adversarial.test.js`、`tests/report-cli.test.js`（新增 `--fail-on-high` 测试）、`scripts/report.js`；[规则卡](rules.md)、[评价记录](evaluation.md)、[接口说明](api.md)；运行 `npm test`、`npm run eval` | 已完成（增量 06，68/68 通过；历史证据未改写） |
| T-15 | 增量迭代 7：P2-R9 / P2-R10 `decodePath` 解码上限提到三次（三层编码转正、四层编码记为已知边界）+ 报告 CLI 支持多日志文件；依赖 T-14 | `src/analysis/parser.js`（`DECODE_ROUNDS = 3`、导出常量）、`src/core/constants.js`（`P2-R9` / `P2-R10`）、`src/analysis/rules/request-rules.js`（注释同步）、`fixtures/adversarial-cases.json`（32 条：应命中 21／缺口 3／良性近形 8，`triple-encoded` 转正、新增 `gap-quad-encoded` 与 `benign-triple-encoded-text`）、`fixtures/login-path-cases.json`、`tests/parser.test.js`（`decodePath` 边界测试）、`tests/rule-upgrade.test.js`（4 项）、`tests/login-path.test.js`、`tests/experiment.test.js`、`scripts/report.js`（多文件 Markdown 分隔 / JSON 数组 / 任一高危退出 2）、`tests/report-cli.test.js`；[规则卡](rules.md)、[评价记录](evaluation.md)、[接口说明](api.md)；运行 `npm test`、`npm run eval` | 已完成（增量 07，71/71 通过；历史证据未改写） |
| T-16 | 增量迭代 8：报告 CLI 多文件 Markdown 顶部新增「Web 日志审计汇总」表（每文件一行 + 合计），单文件与 `--json` 输出保持不变；依赖 T-15 | `scripts/report.js`（`renderSummaryMarkdown`、多文件输出拼接、`USAGE` 同步、模块导出）、`tests/report-cli.test.js`（新增汇总表测试）；[接口说明](api.md)、`README.md`；运行 `npm test`、`npm run eval` | 已完成（增量 08，72/72 通过；规则与版本未变，仍 P2-R9 / P2-R10） |

## 本机核对命令

在仓库根目录运行 `npm test`、`npm run eval`。需要完整输入、报告和逐次结果时运行 `npm run experiment`，其产物写入忽略的 `data/experiments/`。记录所用 Git 提交号、Node 版本、命令结果和运行日期。评价结论仅限于当前合成数据；具体分母与局限见[评价记录](evaluation.md)。

2026-11-12 已在本机核对一次运行入口：提交 `91ecf2b`、Node v22.22.2 / win32 / x64，`npm test` 14 项全部通过（当时口径；2026-11-14 新增一条约定约束测试后为 15 项，此后陆续补充回归测试，当前计数以 README 徽章为准），`npm run eval` 与 `npm run experiment` 退出码均为 0。提交号、命令结果、运行日期与执行状态固定在[运行证据的 manifest](../evidence/run-2026-11-12/manifest.json)，六条逐次结果见 [result.json](../evidence/run-2026-11-12/result.json)。这份记录只说明本机构造数据上的入口可用，不代表伙伴复现、人工签署或真实业务校准。
