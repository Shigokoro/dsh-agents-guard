# dsh-agents-guard 0.9.1 修复与验收说明

日期：2026-12-05（Asia/Shanghai）
基线：`771f0e1`（0.9.0 本地提交，未 push）
代码与文档提交：`4e6fd68`；live 边界补记：`3c94774`；live 验收补记见第 4 节（均未 push）
范围：只收稳 0.9.0 的自动接续链路；不拆 core/index，不改工具契约。

## 1. 审查结论对应

| 审查项 | 0.9.0 实际 | 0.9.1 处理 |
| --- | --- | --- |
| P1 自动 handoff 脱敏 | `autoHandoff` 的 next 与 `handoffEntryFrom` 的 step/next/note 未过 `redactSecrets` | 在 `handoffEntryFrom` 统一脱敏 step/next/note（列表字段原本已脱敏）；手动保存与自动刷新共用，响应、Markdown、JSON 均验证不含原始 PAT |
| P1 自动 handoff 侧车 | 只调用 `writeContinuity`，没有调用 `writePersistedContinuity`；`writeContinuity=false` 时两处都不写 | 自动刷新无条件写 `AGENT_CONTINUITY.json`；`writeContinuity` 只控制 Markdown。手动 save/clear 同契约。JSON 采用临时文件 + rename，失败清理临时文件并记录 warning，不抛出 |
| P1 ready 语义 | `continuityStatus` 只看 next，`buildContinuity` 另查 goal，出现「ready 但缺 goal」 | 新增 `continuityReport(state)`：`status`/`gateReady`/`contentComplete`/`missing`；卡片对缺 goal 标「内容不完整（缺 goal）」；`agents_handoff status` 输出 `gateReady` 与 `contentComplete`；压缩仍放行 |
| P2 旧 workflow 提示 | 工具描述、压力提醒、系统提示、日志仍提 task/change/check/recovery 与 80% | 删除旧描述；阈值从 `compressPressureRatio` 动态生成（默认 75%） |
| P2 真实 Host 验证 | 0.9.0 只有测试容器证据 | 见第 4 节；真实重启与真实设置页点击仍未做，明确列在 `docs/UNVERIFIED.md` |

## 2. 代码改动

- `lib/core.mjs`：`handoffEntryFrom` 对 step/next/note 调用 `redactSecrets`；新增 `continuityMissing(state)` 与 `continuityReport(state)`；`buildContinuity` 使用报告，返回 `status/gateReady/contentComplete/missing/text`，状态行标注内容完整性。
- `lib/index.mjs`：自动刷新分支增加 `writePersistedContinuity(session, auto, false)`；手动 save/clear 的 Markdown 写入受 `writeContinuity` 控制；`writePersistedContinuity` 改为 temp+rename；`agents_handoff status` 与输出 schema 增加 `gateReady`/`contentComplete`；工具描述、压力提醒、系统提示、压力失败日志清理旧 workflow 文本并使用动态阈值。

## 3. 验证证据（本轮改动之后）

- `npm run check`：exit 0。
- `npm test`：exit 0；`core tests passed`、`guard tests passed`、`client tests passed`。
- core 新增：自动与手动 step/next/note 脱敏；无 goal 时 `gateReady=true`、`contentComplete=false`、`missing=["goal"]`；有 goal 时完整；卡片包含“内容不完整（缺 goal）”。
- guard 新增：`writeContinuity=false` 时自动刷新仍写 JSON 且不写 Markdown；JSON/Markdown 均不含原始 `github_pat_`；手动 save/clear 遵守 Markdown 开关；fresh harness 从 JSON 恢复为 `status=ready`、`source=persisted`；`agents_handoff status` 的 `gateReady/contentComplete`；压力提醒、系统提示与工具描述不含 80%/task scope/active change/recovery baseline，且使用有效阈值。
- 真实会话热加载后 `agents_handoff action=status` 返回 build 0.9.1（见第 4 节）。

## 4. 真实 Host 验证与边界

- 已做（2026-12-05 02:35，`developerMode: false`）：压缩前 `agents_handoff status` 为 `stale`（`lastUserSeq: 5382`，`savedSeq: 4821`，仅覆盖 `4657`）；执行真实 `compress` 成功折叠 `39585` tokens。守卫在压缩前自动刷新接续卡：`AGENT_CONTINUITY.json` 的 `authority: "host-auto"`、`auto: true`、`savedSeq/lastUserSeq: 5382`，`AGENT_CONTINUITY.md` 同步写入；压缩后 `agents_handoff status` 返回 `status: "ready"`、`gateReady: true`、`contentComplete: true`、`source: "live"`。
- 重载恢复：独立 Node 进程重新 `apply()` 0.9.1，以同一 cwd 读取侧车，`agents_handoff status` 返回 `status: "ready"`、`source: "persisted"`、`authority: "host-auto"`、`savedSeq: 5382`；这不是结束 DSH 进程后的真实重启。
- 脱敏抽检：对生成的 JSON 与 Markdown 做 `github_pat_`/`ghp_`/`sk-`/`AKIA`/私钥块正则扫描，均无命中。
- 未做：真实结束 DSH 进程再启动后的读取；设置页真实点击保存；浏览器视觉核对；JSON rename 失败的真实占用注入（代码路径已审阅，未做故障注入）。这些均列在 `docs/UNVERIFIED.md` 的 0.9.1 节。

## 5. 未做与禁止顺手扩展

- 没有拆 `core.mjs`/`index.mjs`，没有改 `agents_handoff` 的 action/参数契约，没有重新引入 workflow 工具或门控。
- 未改 0.9.0 的索引/记忆/推理门控逻辑；本版本只触碰自动接续、脱敏、状态表达与提示文案。

## 6. 结论

0.9.0 的三个 P1 与两个 P2 已按审查范围修复；自动 capsule 现在可脱敏、可持久化、状态表达不再把「可压缩」与「内容完整」混为一谈。剩余未验证项是环境级复测，不是代码逻辑缺口。
