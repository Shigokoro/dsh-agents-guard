# dsh-agents-guard 0.8.11：基础状态可靠性（第一阶段）

> **历史文档（0.8.11 基线）**：0.9.0 已移除 workflow 组（`agents_task`/`agents_evidence`/`agents_change`/`agents_check`/`agents_recovery` 及 `taskGate`/`evidenceGate`/`impactGate`/`verificationGate`/`recoveryGate`）。本文保留当时的分析与计划，只作历史参考；当前行为见 `docs/DETAIL.md` 与 README。


> 状态：本轮范围已实现并跑通自动化测试；2026-11-28 收尾补充了记忆写入注册表（writeId / action=status / memoryWriteTimeoutMs）、写队列自清理、设置页 `taskUnresolvedTarget` 选择器与 Windows 原子替换实测。真实 DSH 重启五场景仍未验证（见 `docs/UNVERIFIED.md` 第 18 条）。本轮不做结构拆分。

## 范围

1. 真实重启任务验证：五场景需要一次真实 DSH 重启，本轮只准备了可复现的入口与记录格式。
2. `mergeTaskState` 冲突规则：live 关闭优先；closed 投影仅在序号不落后时生效；同序与缺序号倾向 closed。
3. 记忆写入语义与原子落盘：超时报 `pending` 而不是 failed；索引先写临时文件再 rename。
4. 会话缓存生命周期：`session/end`、`session/close`、`session/dispose` 统一清理；dev status 暴露 `cacheSessions`。
5. `run_code` 无法解析目标：`taskUnresolvedTarget` = `allow|warn|deny`，默认 `warn`。

## 明确不做

- 不拆 `lib/core.mjs` / `lib/index.mjs`（第二阶段）。
- 不改工具名、参数、返回值契约，不改四个总开关与旧配置迁移语义。
- 不 push、不移动 `latest` 或版本标签；审查包交用户确认。

## 验收对应

- 单测：`test/core.test.mjs` 的冲突矩阵、`codeWriteTargets` 正反例、三档策略；`test/guard.test.mjs` 的原子写失败注入、输出 schema、会话清理。
- 实机：本机运行实例通过 HMR 热加载到 0.8.11 后，补做一次真实重启五场景记录。

## 下一轮（第二阶段）

按职责拆分 `core.mjs` 与 `index.mjs`（配置 → session → memory → task → continuity → reasoning/ledger → gates），每步保留接口并回归；删除重复缓存与兼容代码；保持 Gate 行为不变。
