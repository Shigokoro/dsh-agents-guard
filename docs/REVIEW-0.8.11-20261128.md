# dsh-agents-guard 0.8.11 收尾审查（2026-11-28）

> 这是执行者自述 + 可重跑证据，不是第三方逐行审计。SHA256 只标识包/文件身份，不代表正确性。

## 结论

0.8.11 的状态可靠性改动（mergeTaskState 冲突、原子写、pending/writeId、队列清理、taskUnresolvedTarget 设置页）已完成；同时定位并修复了旧会话 48a2c297「20 轮 compressions=0、上下文爆掉」的直接阻断点：PTC 下 `agents_index action=audit` 的结果以 `tool/ptc-dispatch` 到达，而 guard 只处理 `tool/call`/`tool/result`，`indexAudit` 永不投影，`indexGate` 恒为 missing，`compress` 永久被拒。

`npm run check`（6 个文件语法检查）与 `npm test`（core / guard / client 三套件）全部通过。

## 改动清单

- `lib/core.mjs`：`reduceEvent` 新增 `tool/ptc-dispatch` 分支，从嵌套调用结果投影 `agents_index` 的 audit；只接受非错误事件，非 audit 派发原样返回。附带 `mergeTaskState`、`codeWriteTargets`、`taskUnresolvedTarget` 的 0.8.11 语义（本轮之前已提交部分）。
- `lib/index.mjs`：`agents_memory` 的 `writeId` 注册表与 `action=status`、`memoryWriteTimeoutMs`、`writeQueues` 自清理、会话结束清理。
- `lib/client.js`：`SELECT_FIELDS` 提供 `taskUnresolvedTarget`（allow / warn / deny），保存路径保持字符串，非法值回退 `warn`；新增选择器组件与主题 token 样式。
- `test/core.test.mjs`：新增 PTC 审计投影回归（pass 投影、非 audit 不改写、失败审计不覆盖），并含 0.8.11 的 mergeTaskState / codeWriteTargets / taskUnresolvedTarget 用例。
- `test/guard.test.mjs`：writeId 重试去重、status 查询、`memoryWriteTimeoutMs: 0` 的 pending→persisted、会话结束清理。
- `test/client.test.mjs`：新选择器的默认值、保存转换与渲染断言。
- 文档：`CHANGELOG.md` 增加 PTC 审计与 Windows 原子替换边界；`docs/DETAIL.md` 记录事件点与 0.8.11 收尾行为；`docs/UNVERIFIED.md` 增加已验证项与 18–22 号未验证项。

## 验证证据（均在本轮改动之后取得）

1. `npm run check`：CHECK_RC=0（core.mjs / index.mjs / client.js / 三个测试文件）。
2. `npm test`：TEST_RC=0；输出 `core tests passed`、`guard tests passed`、`client tests passed`。
3. PTC 审计 live：修复前 `agents_index action=audit` 单独调用后 projcache 的 `indexAudit` 仍为 null；修复后同一调用投影 `indexAudit.status=pass`、seq 1637，且不需要打印审计结果。
4. Windows 原子替换探针（`.tmp-probe-windows/probe.ps1` + `writer.cjs`，解析 0 错）：A 无占用 rename 成功；B 目标被 PowerShell `FileShare.Read` 占用时 `fs.renameSync` 报 `EPERM: operation not permitted`，旧索引内容完整、临时文件由插件路径清理；C 解锁后 rename 成功且临时文件消失；D 10 个并发写者各自写临时文件再 rename，最终 `index.md` 为 100010 字符且精确等于某一个 writer 的完整 payload，无 `race*` 残留。
5. 本会话在修复前用打印式审计证据完成过一次真实 `compress`（2 个块、约 204818 tokens），证明 handoff + 卡片 + indexGate 的链路本身可用；修复后未再跑完整 compress（见未验证 22）。

## 静态结构（只读统计，2026-11-28）

- `lib/core.mjs`：2786 行 / 142504 B；`export function` 92 个；`new Map/Set` 9 处；`decide*` 12 个。
- `lib/index.mjs`：1948 行 / 105458 B；`tools.register` 10 个 `agents_*` 工具；`new Map/Set` 20 处；`ctx.on` 2 处。
- `lib/client.js`：728 行 / 40424 B；`SELECT_FIELDS` 相关引用 4 处。
- 结构未拆分为多模块；本轮遵守计划中的「不拆 core/index、不改工具契约」。

## 未验证与风险

- 真实 DSH 重启后的任务五场景（proposed/active/closed/liveTasks 丢失）仍未在真实会话逐条核对（UNVERIFIED 18）。
- pending 分支只覆盖了 0ms 超时的单测；真实磁盘慢于 2 秒时的排空耗时未知（UNVERIFIED 19）。
- `codeWriteTargets` 仍是写形态行的启发式提取，误报边界未统计（UNVERIFIED 20）。
- 设置页 `taskUnresolvedTarget` 只有渲染/保存测试，真实浏览器点击未验证（UNVERIFIED 21）。
- 修复后的真实 compress 未重放（UNVERIFIED 22）。
- 审查包为本地构建，未在干净机器上解压复跑。

## 复现

```powershell
cd G:/AI/dsh_projectWorkArea/dsh-agents-guard
npm run check
npm test
```

## 文件清单（SHASUM 前 16 位）

| 文件 | 行数 | 字节 | sha256/16 |
| --- | --- | --- | --- |
| lib/core.mjs | 2786 | 142504 | a0375f561ad3d537 |
| lib/index.mjs | 1948 | 105458 | 4960a6af5d44fc3b |
| lib/client.js | 728 | 40424 | bc266aad1bcedf29 |
| test/core.test.mjs | 1256 | 86821 | 49e1e0c526a307bf |
| test/guard.test.mjs | 524 | 34024 | 0e34668cc1835419 |
| test/client.test.mjs | 197 | 12435 | 807aae3fdae74901 |
| docs/UNVERIFIED.md | 93 | 19224 | ac8f7e8e65c62cf6 |
| docs/DETAIL.md | 193 | 39045 | bca7e07e996f958d |
| CHANGELOG.md | 262 | 39880 | 89a8dba97483912b |

## 回滚

改动前的基线为 HEAD `0176787` 加各文件改前哈希（记录在 agents_recovery 的 chg-627 / chg-929 / chg-1049 / chg-1375 / chg-1515 / chg-1714 / chg-1792 基线中）。单文件回退：`git checkout -- <file>`；整轮回退：`git checkout -- .`（会同时丢弃未提交的 0.8.11 收尾改动，回退前先确认）。

## 声明边界

本报告不声称插件是安全边界；门控是工作流账本与启发式约束。真实宿主重启、真实浏览器点击、并发写盘以外的失败模式仍需用户环境复验。