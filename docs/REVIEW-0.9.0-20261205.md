# dsh-agents-guard 0.9.0 审查说明

日期：2026-12-05（Asia/Shanghai）
基线：`1343edd`（0.8.11 收尾提交）
提交：本地 `main`，未 push
范围：移除 workflow 组 + 压缩前 stale handoff 自动 host capsule

## 1. 变更内容

### 1.1 删除整个 workflow 组

- 工具：`agents_task`、`agents_evidence`、`agents_change`、`agents_check`、`agents_recovery` 不再注册；真实会话工具表已核对只剩 `agents_handoff`、`agents_index`、`agents_memory`、`agents_verify`、`agents_guard_dev`。
- 门控：`taskGate`、`evidenceGate`、`impactGate`、`verificationGate`、`recoveryGate` 从 Config schema、`DEFAULT_CONFIG`、`normalizeConfig`、`effectiveConfig`、守卫 hook、系统提示、设置页、测试中删除。
- 配置：`taskGateTools`、`impactGateTools`、`maxEvidence`、`taskUnresolvedTarget` 一并删除；设置页只剩三个功能组（continuity / reasoning / memory）。
- 渲染：`buildCard` 不再输出任务授权与结构化证据段；`buildContinuity` 不再输出 task/change/check/recovery，只保留未决疑问、最近要求/决策、已改文件与 handoff 字段。
- 索引审计：advisory 区块改为 `llmEntries`、`decisions/openItems`、`changedFiles`；`requirements/userLog` 仍是唯一 critical。
- 旧日志兼容：reducer 保留对旧账本事件字段的容错读取，不重新注册工具、不被任何门控读取；新会话不再产生这些字段。

### 1.2 stale handoff 自动 capsule

- `lib/core.mjs` 新增 `autoHandoff(state, rawConfig)`：从最新用户消息、未决疑问、最近要求与已改文件生成 `next`/preserve，`authority: "host-auto"`、`auto: true`，risks 明确写「由宿主在压缩时自动生成，未经模型蒸馏」。
- `lib/index.mjs` 的 compress 守卫在 `decideContinuity` 之前检查状态；非 ready 时写入 liveHandoffs、`state.continuity` 与侧车 `AGENT_CONTINUITY.json`（`writeContinuity` 开启时），再走原门控。
- 结果：过期/缺失/不完整接续不再把压缩锁死；pressure 兜底仍保留，二者不冲突。

### 1.3 文档与版本

- README.md / README.zh.md / docs/DETAIL.md / docs/COMPATIBILITY.md 同步为三组与自动 capsule；删除「four groups」「six gates」「agents_task steps」等过期表述。
- 0.8.11 的 ARCHITECTURE/PLAN 文档加历史横幅，保留原分析。
- `CHANGELOG.md` 新增 0.9.0；`package.json`、`GUARD_BUILD` 均为 0.9.0。

## 2. 验证证据

- `npm run check`：exit 0（六个文件语法检查）。
- `npm test`：exit 0；`core tests passed`、`guard tests passed`、`client tests passed`。
- `runGuardSelfTest()` 直调：14/14，包含新增的 host capsule 刷新用例。
- 真实热加载会话：`agents_handoff action=status` 返回 `build: "0.9.0"`；SDK 工具表中五个 workflow 工具已消失。
- `test/guard.test.mjs`：stale handoff 下 compress 判定不含 continuityGate 拒绝，状态变为 ready 且 authority=host-auto。

## 3. 未验证

- 真实 compress 调用（会实际折叠上下文）未在本会话执行；自动 capsule 的 live 端到端只有测试容器证据。
- 真实设置页点击保存未做；只有渲染/转换测试。
- Windows 重启后的 0.9.0 持久化未复测。
- 浏览器视觉未核对。

## 4. 边界

本版本删的是工作流账本与启发式门控，不是 DSH 权限或安全沙箱。索引/记忆/推理/接续相关限制仍见 docs/UNVERIFIED.md。
