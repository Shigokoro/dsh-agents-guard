# Agents guard

## Behavior

dsh-agents-guard is a Host plugin. It registers a host-only session projection named agentsGuardMemory at stateVersion 4 and a separate agentsGuardReasoning projection at stateVersion 4. The memory projection folds committed session events into bounded lists:

- user requirements and corrections, from user/message events whose source kind is user;
- candidate decisions and open items, from assistant/message text with deterministic keyword checks;
- tool failures, from tool/result errors, using the matching tool/call name;
- changed files, from write or edit tool results;
- model-written entries, from successful agents_memory tool results;
- compression counts, from compress tool calls;
- per-question reasoning state, from assistant/message and assistant/attempt reasoning blocks; each question has an ID and a resolved/asked state.

At turn/start the plugin builds a compact memory card and injects it through agent.inject with source kind plugin:dsh-agents-guard. At turn/end and on user/message it updates `$DSH_HOME/agent-context/<sessionId>/AGENT_CONTEXT_INDEX.md`; it never writes the workspace-root file. The generated block is delimited by HTML comments; content outside the block is preserved.

## Model-written memory

The plugin registers agents_memory with action add and kind decision, verified, error, open, requirement, correction, or assumption. Required fields are kind and text. The text must be a distilled conclusion or requirement in the model's own words (at most `memoryTextMax`, default 600 characters); the tool rejects longer text and transcript-like multi-line copies. Optional field: evidence. Raw user messages stay searchable through agents_index (`userLog`, labelled `raw-user-message`), so memory is not a second copy of the transcript. The projection adds the entry and sets memoryRecordedSeq only after a successful tool result; a pending or failed call does not pollute the index or clear the record gate. The next card shows the entry under LLM 记录, and the Markdown index shows it under the same heading.

## Recall / record gates

When the latest user message looks like a recall/history request, session_search, session_event_search, session_event_trace, session_trace, session_event_read, and search_context are denied until agents_index has run for that user seq. The card and system prompt name agents_index first; decompress/search_context are the documented fallback.

When the latest user message states a requirement, correction, decision, or acceptance criterion, write/edit/pwsh/compress and mutating run_code are denied until a successful agents_memory result covers that user seq. Read-only tools and read-only run_code, including multiple read calls, are allowed without recording. In PTC the record call must be exactly one safe `run_code` call; the parser accepts a JSON object or an ordinary JavaScript object literal, including a `return await` prefix and a short multi-statement snippet with one safe call. A normal user question is not ambiguity and does not create this state.

## Task authorization

`agents_task` has four actions. `start` records a model-proposed goal, allowed path prefixes, and exclusions; the proposal is not user authorization. `status` reads the projected task. `confirm` requires the latest user message to be a confirmation and returns the active task; `close` closes it. The projection stores task and authorization fields in the memory state (v4), and the card shows the status. `taskGate` (default false) requires an active task for write/edit/pwsh/non-read-only run_code/plugin_manager mutations; path scope and exclusions are checked with normalized prefix matching. `agents_task`, read-only tools, agents_index, agents_memory, and agents_verify stay allowed. The confirmation and path checks are heuristics, not a security boundary.

## Evidence and change ledgers

`agents_evidence` records a structured claim: source (`file`, `command`, `message`, `observation`), mechanism, conditions, result, optional positive control, and `observed`/`contradicted` status. The host assigns `ev-<seq>` only after a successful result. `verified` is not accepted from the model; verification is a host/independent conclusion. `evidenceGate` requires a usable entry for `agents_memory` kind=verified/decision and rejects an unknown `ev-N` reference.

`agents_change` records a plan with target, direct/indirect impact, at least one invariant, and a verification plan (`chg-<seq>`); `apply`/`verify` update the projection, and `verify` requires at least one recorded passing check when `verificationGate` is on. `agents_check` attaches an assertion/command/expected/actual/evidence to a change and records pass/fail/pending (`chk-<seq>`); a check is model-stated, not a host test execution. `agents_recovery` records a baseline/rollback/verify entry (`rec-<seq>`) with its owning `changeId`; `recoveryGate` only accepts a baseline whose `changeId` matches the current planned change covering the target, and it does not create a backup. `impactGate` requires a planned change with an invariant covering the target before protected mutations.

`agents_index action=audit` classifies empty sections and writes `indexAudit` to the projection. `requirements`/`userLog` is critical: when both are empty the status is `incomplete` and compression is denied. `task`/`llmEntries`/`changes`, `decisions`/`openItems`, and `changedFiles`/`checks` are advisory: an empty one yields `warn`, which `indexGate` accepts, so a read-only session that recorded requirements and memory but wrote no files can still compress. `indexGate` requires status `pass` or `warn`; `incomplete` is denied and the reason names the missing sections. The pressure exemption runs before this gate. All six gates default false and are heuristic bookkeeping, not a security boundary.

## Context continuity

`agents_task` accepts an ordered `steps` list. After a completed step, `agents_handoff action=save` stores `step`, `next`, `preserve`, `discard`, and `risks`; this is the primary compression path. `continuityGate` (default true) requires a ready handoff below the context threshold, and `decideContinuity` denies compression when the handoff is missing, stale (a newer user message exists), or incomplete (for example no next step). At or above `compressPressureRatio` (default 0.75), the host projection is allowed as the emergency fallback; there is no separate 70% threshold.

`buildContinuity` renders a host-projected card: task/goal and scope, the active change plus invariants, checks, recovery baseline, open questions, recent requirements/decisions, changed files, and the model's step/next/preserve/discard/risks. Host-projected fields are deterministic; the handoff notes are model-distilled and are not independently verified. The card is injected on turn start and after compression, and the same protocol is placed in the system prompt and the one-time threshold reminder. `writeContinuity` writes the same capsule to `AGENT_CONTINUITY.md` (default on, never contains raw reasoning or a transcript).

Live overlays keep runtime consistency: `agents_task start/confirm/close` updates an in-process task immediately, and a successful `agents_handoff save` updates an in-process handoff immediately, so a same-program `close`+`write` cannot bypass `taskGate` and a same-program handoff is visible to `compress`. The projection remains the durable source; once it has newer data, the live overlay is replaced.
## Compression denial

The plugin registers a global tool guard. For compress, the guard reads the current session projection and the injection bookkeeping for that session. It denies when:

1. the projection is unavailable;
2. no card was injected in this session;
3. a user message arrived after the injected card.

The guard compares the card's recorded user sequence, not its turn: the injection bookkeeping and `turnBoundaryOf()` do not share a turn source, and the marker must survive an injection attempt that failed or is still pending. The marker advances when an attempt starts, including when `agent`/`agent.inject` is unavailable or the injection promise is pending; a failure keeps the marker and clears the card hash so the next turn retries. A card injected during an earlier turn therefore still authorizes compression as long as no newer user message exists.

The denial reason names the sequence numbers. It is a denial, not a reminder: the compress call does not run. `denyCompress` is fixed on. A session with no injected card is allowed only by the fixed internal `legacyCompressWithoutCard` fallback; it is not exposed in the settings page. A card that predates the latest user message is still denied unless the pressure exemption applies.

Before those checks, the guard reads the official `tokenMeter.contextPressure(session)` and compares `pressureTokens / contextWindow` with `compressPressureRatio` (default 0.75). When the ratio is at or above the threshold, compress is allowed immediately, even when the projection is unavailable, no card was injected, the card is stale, or the reasoning gate is open. This is the only escape hatch, and it applies only to compress: other mutating tools remain gated. The exemption is inactive before the first logged request or when tokenMeter has no `pressureTokens`/`contextWindow`; it never guesses context use from text length.

## No user-message ambiguity gate

A user question is treated as information, not as ambiguity. The guard does not scan user messages for alternatives, 随便/你决定, yes-or-no questions, or any other phrasing. Ambiguity is a semantic condition: the same request has multiple plausible interpretations that would change the implementation direction. The model may ask for clarification in that case, but the plugin does not infer it from punctuation or keywords, and it never blocks read-only operations for this reason.

## Reasoning gate

The gate reads assistant/message and assistant/attempt reasoning blocks only for a model-written guard summary. It does not scan or store the raw reasoning. The accepted form is one GUARD_SUMMARY JSON object with goal, decisions, uncertainties, and next; only its explicit uncertainties (at most four, each at most 300 characters) become open questions. A bare question mark, a planning phrase, or an ordinary sentence never creates a question. The summary is stored; the original reasoning is not.

Each summary uncertainty gets a stable ID (q-<eventSeq>-<index>). While any question is open, write, edit, pwsh, compress, and mutating run_code are denied. Read-only run_code is allowed, including multiple read calls; the classifier blocks code containing write/process/plugin mutation APIs. Direct read, glob, grep, and agents_verify are never blocked. The model can also emit GUARD_STATE for the independent risk gate: repeated reasoning without new evidence, an identical tool signature, a repeated completed operation, an explicit constraint conflict, or a self-reported loop/drift opens a risk. A risk denies mutating tools until a truthful GUARD_STATE clears it; read-only checks remain available. An optional one-shot LLM review is recorded as advisory, and riskReviewFailure=allow (default) prevents an unavailable review from self-locking the session. agents_verify is the host-side read-only verification tool: read_file, list_dir, or grep only; it accepts questionId or questionIds, validates which IDs are open, and one successful result resolves every listed ID (unknown IDs are returned in missingIds). Calling the official ask_user_question first, then ask_user, moves the latest open question to WAITING; the user reply resolves only the asked question. If neither ask tool is available, a normal-text question is accepted; the next user reply resolves it. A failed verification does not resolve anything. agents_memory records decisions and evidence but does not clear the gate. A successful agents_verify through run_code is resolved from the outer run_code tool/call/tool/result pair, because nested tool calls are not guaranteed to be replayed as projection events. Normal user questions, including answer-card messages beginning with 【回答 or containing →, are not treated as ambiguity. The plugin also injects a one-time user-role notice naming the open question IDs, so the model can correct course before the next mutation.

## Event points

- sessionProjections.register: agentsGuardMemory at stateVersion 4 and agentsGuardReasoning at stateVersion 4 (additive fields are optional; old reasoning state migrates and clears stale ambiguity risks instead of blocking a fresh session).
- session/event turn/start: inject the card and record turn plus last user sequence; refresh the live task/handoff overlay from the projection.
- session/event user/message and other non-turn events: if the recorded mark no longer covers the latest user sequence, inject the refreshed card and advance the mark by seq (turn is best-effort); the mark never regresses in seq.
- session/event turn/end and user/message: queue one Markdown update and rewrite AGENT_CONTINUITY.md when a handoff exists; a user message makes the handoff stale.
- session/event assistant/message and assistant/attempt: parse GUARD_SUMMARY, create explicit uncertainty questions, update the risk state, inject one notice, and refresh the Markdown block.
- session/event tool/call and tool/result: record every question ID on the outer run_code call when its code is exactly agents_verify (questionId or questionIds); a successful tool/result resolves every listed question. A direct agents_verify call is handled the same way. The same pair captures agents_task, agents_handoff, agents_memory, and the six ledger tools; compress records compressedSeq on the continuity entry.
- tools.guard (when available): live settings sync (settings.describe), forced-compress pressure exemption (official tokenMeter), task gate, evidence gate, impact gate, recovery gate, verification gate, risk gate, reasoning gate, recall/record gates, continuity gate, then compress/index gates. If `tools.guard` is unavailable, the plugin still loads and registers the index/memory/task/ledger/handoff tools, logs a warning, and reports `toolsGuard: false`; gates are disabled.
- tools.register: agents_memory, agents_index (on-demand card/Markdown/counts/open questions/audit), agents_verify (fixed read_file/list_dir/grep only), agents_task (start/status/close/confirm, with steps), agents_handoff (save/status/render/clear), agents_evidence (add/list/get), agents_change (plan/status/apply/verify), agents_check (add/status/record), and agents_recovery (baseline/status/rollback/verify).
- systemPrompt.section: memory/priority/risk/continuity sections at orders 7000, 10001, 10002, and 10003.

## Compatibility

The plugin treats optional integrations as a class of missing capability rather than assuming the compression plugin is always installed. `sessionProjections` and `tools.register` are required; without them the plugin cannot provide the index. `tools.guard` is optional: the plugin loads and the index tools work, but gate enforcement is disabled and logged. A missing `compress` tool means the compression-only gates (`denyCompress`, `continuityGate`, `indexGate`) never run; ordinary writes are unaffected. A missing `tokenMeter` disables the 80% reminder and pressure exemption, so the user must call `agents_handoff save` at step boundaries; the plugin never estimates context from text length. A missing `settings` service falls back to the startup/plugin-row config; a missing client settings page leaves the Host tools unchanged. A missing `workspaceFiles` makes `agents_verify` fail explicitly and never falls back to node:fs; direct read/glob/grep stay available. A missing `llm` skips the advisory risk review and `riskReviewFailure=allow` prevents a self-lock. A different compression tool name is not intercepted. See docs/COMPATIBILITY.md for the matrix and the no-compression workflow.

`agents_guard_dev status` also reports `capabilities` for settings, tokenMeter, workspaceFiles, llm, and toolsGuard when developer mode is on.
## Safety and limits

The projection state is checkpointed by DSH and can refold from the session log. Injection bookkeeping is process-local, so after a restart the first turn injects a fresh card; an old session also gets a lazy card on its next session event. A session that has never injected a card may still compress only through the fixed internal `legacyCompressWithoutCard` fallback; it is not a settings-page switch. `denyCompress` and that fallback are fixed on. The pressure ratio comes from tokenMeter.contextPressure(); the plugin does not estimate context from text length or from a third-party projection. The plugin does not parse or rewrite the compress arguments; it gates on index coverage, not on a specific range. The Markdown writer uses the session working directory and preserves manual content outside the generated block. If two sessions share one working directory, the last writer wins; the generated block names the session id.

The live task and handoff overlays exist to make same-program tool sequences consistent before the projection commits; the handoff value additionally has a durable mirror in `AGENT_CONTINUITY.json` (with a `cleared` flag), so a plugin reload or a fresh projection cannot lose it. Continuity resolves through `pickHandoff([live, projected, persisted])`: valid entries beat incomplete ones, then the entry covering the most recent user message wins. A handoff is model-distilled text, not an independent audit, and the host capsule only guarantees the fields it projects. The continuity gate is a workflow guard, not a context-window estimator: the only pressure signal is the official tokenMeter reading at `compressPressureRatio`. There is no separate 70% threshold. Raw reasoning, command logs, and transcripts are never written to the continuity file.
Developer mode (`developerMode`, default false) is a testing escape hatch: the tool guard returns before any gate, including compression denial, recall, record, reasoning, and risk. It does not bypass DSH filesystem permissions, workspaceFiles path handling, or index writes. The settings page exposes the switch; it is not a production safety setting.

## Developer test harness

`agents_guard_dev` is available only when `developerMode` is true. It has four actions: `status` reads the live memory/reasoning projection summary and the active policy values; `self_test` builds fresh fixtures and runs 14 deterministic cases through the same decision functions as the live guard; `simulate` evaluates one named scenario (`reasoning`, `risk`, `recall`, `record`, `task`, `compress`, `memory`, and the continuity decision)  with `enforceGates` defaulting to true; `probe_write` creates one file under `.tmp/guard-dev/<session cwd>`, reads it back, and deletes it in a finally block. The harness never mutates a live projection, the Markdown index, or the reasoning-state file. It is not a security boundary: the tool rejects calls when developerMode is false, but developerMode itself remains a test-only bypass of all gates. `self_test` is deliberately read-only; `probe_write` is the only real filesystem mutation and is confined to a generated path.

Settings are read from the live settings service. The Host calls `ctx.get('settings').describe()` at the start of every guard, prefers that row value over the startup snapshot, and also refreshes on settings/document-updated, settings/changed, loader/volatile-update, app-boot/config-reload, and config/changed. A save from the settings page therefore changes the next guard call without a plugin reload. There is no second read-permission policy: agents_verify resolves paths through workspaceFiles and inherits the DSH session policy.

## Grouped settings and effective policy

The settings page has four feature groups: `workflowEnabled` (task/change management), `continuityEnabled` (context continuity), `reasoningEnabled` (reasoning checks), and `memoryEnabled` (memory/index maintenance). Each group has a master switch, an on/off/partial state, and default-collapsed advanced options; developer/diagnostics is separate. The master switch does not replace the child settings: `normalizeConfig()` preserves every raw child value, and `effectiveConfig()` computes `effective.child = groupEnabled && child` for runtime use. All guard decisions and runtime writes use the effective value, while the settings form reads the raw values so re-enabling a group restores the user's previous advanced choices.

A profile without the new group fields derives each group from its old children (any enabled child means the group is on). `settings.describe()` exposes a `user` layer; when it contains an explicit group field that value wins, otherwise the group is derived. This prevents a schema default from silently enabling a group the user never chose. Turning a group off pauses its gates and file writes only; it does not delete tasks, memory, the Markdown index, `AGENT_CONTINUITY.md`, or the reasoning-state file. Mixed child states show as partial. The `compressPressureRatio` threshold remains a compression safety escape even when the continuity group is off.

Reasoning summaries are the only reasoning content stored. The reasoning projection version 4 migration clears legacy questions and ambiguity risks; resolving the last open ambiguity question also clears its risk. The raw reasoning text and a stale risk from an older projection version are ignored by the gate.

Task scope is prefix-based and only applies when a tool argument names a file path; `pwsh` commands are gated by the active-task requirement but their internal paths are not parsed. The task gate is a workflow guard, not an OS sandbox.

Gate coverage also classifies known mutating tool names beyond the configured lists: apply_patch, terminal, create/update/delete/push/merge and similar. Unknown capabilities still require a host inventory and are not proven read-only.

There is no user-message ambiguity detector. A normal question is informational; the model should ask for clarification only when multiple interpretations would change the implementation direction. The reasoning gate handles unresolved questions in the model's own reasoning and never blocks direct read-only tools.

The question set is limited to explicit uncertainties in the model-written GUARD_SUMMARY; a missing summary cannot be recovered from raw reasoning, and the summary itself is model-authored, not an independent audit. The gate resolves a listed set of questions in one agents_verify call (questionIds), or the asked question through a user reply; ask_user_question (official first) or ask_user only moves the latest question to WAITING. It cannot prove that verification semantically answered the question; it binds the successful host read to the selected questionId. The run_code classifier is a string/API pattern match, not a complete sandbox: read-only multi-call code is allowed, while code containing write/process/plugin mutation APIs is denied. Obfuscated bypasses remain possible and should not be treated as a security boundary.

agents_memory writes a runtime entry and calls the Markdown writer immediately. The runtime map is process-local; the Markdown index keeps the entry after restart, but the card does not reload it automatically.

Each agents_memory entry is host-classified as model-inferred or assumption. The tool no longer accepts model-supplied source or authority, so the model cannot claim user-confirmed or tested. User messages are indexed as user-stated. The label is provenance, not independent verification.

## 0.8.6 continuity persistence

The compress gate used to read a stale or incomplete handoff even after `agents_handoff save` returned ready: `user/message` bookkeeping overwrote the live value with the older projection, a `null` live value shadowed the projected one, and a batched `run_code` save was dropped when the program also called a non-ledger tool. `liveContinuityOf` now merges live, projected, and sidecar values with `pickHandoff`; the user-message handler no longer writes continuity; `embeddedHandoffCall` recovers a save from a mixed program. `agents_handoff` persists to `AGENT_CONTINUITY.json` in the session working directory (cleared flag included), returns `build`, `source`, and `projectedStatus`, and an incomplete save or a clear never replaces a valid handoff. The projection `stateVersion` moved to 5 so old reducer state rebuilds. The default `compressPressureRatio` is 0.75.

## 0.8.3 settings hot-apply

`normalizeConfig` overlays the entire explicit settings user layer before normalization and group derivation; previously only the four group switches were read from that layer. `readSettingsValues` returns a settings row even when its value layer is absent, and `syncConfig` passes the user layer to `effectiveConfig`. The client `readDraft` merges value and user and treats the form as unavailable only when both are absent. A live `taskGate` toggle through the settings row changed the next write's result without a reload; an authenticated settings-page click remains unverified.

## 0.8.2 fixes

`agents_recovery action=baseline` requires a `changeId` that names an existing change; an unbound baseline is rejected. The recovery gate already matched the current change, so this prevents a successful tool call from producing a baseline that cannot authorize the intended write. The recovery projection still records only the bound change.

`agents_memory` builds its success note from the effective `writeIndex` value. When `writeIndex` is off, including when the memory group is off, the note says `AGENT_CONTEXT_INDEX.md` was not updated; the runtime memory card still receives the entry. The note no longer claims a disk write that did not happen.

Recall-first recognition accepts one embedded safe `agents_index` call in a read-only multi-statement `run_code` program, not only a whole-program single call. Code containing a write, process, or plugin mutation does not set the recall sequence. The single-safe-call classifier remains in use for mutation authorization; this is a recognition fix, not a relaxation of the write boundary.

`agents_check` is projected only when `add` is exactly one safe `run_code` call. Calling `add` and `status` in the same program does not project the add because the host sees one outer `run_code` result, not the nested calls. The tool description states this boundary; the ledger semantics are unchanged.

## 0.8.11 state reliability

- `mergeTaskState` keeps one deliberate asymmetry: a closed live task always wins, because closing is an explicit act and a stale `active` projection must not revive it; a closed projection wins only when `projectedSeq >= liveSeq`. Equal sequences and missing sequences prefer `closed` instead of guessing.
- `codeWriteTargets` reads only write-shaped lines (`writeFileSync`, `writeFile`, `appendFile`, `mkdir`, `rmSync`, `unlink`, `rename`, `copyFile`, `createWriteStream`, `tools.write`/`tools.edit`) and `file_path:`/`path:`/`filename:` lines. A destination held in a variable stays unresolved; URLs are ignored.
- `decideTask` checks every literal target with the existing scope/exclusion messages. With no target, `taskUnresolvedTarget` decides: `deny` blocks `run_code` only (other mutating tools take opaque commands, so a hard deny there would stop normal work without closing a hole), `warn` (default) allows and records a warning, `allow` stays silent.
- `agents_memory` reports the 2000ms timeout as `pending: true` plus `writeId`; the note says the write was not cancelled and to check the index before re-adding the entry. `ok` stays false because nothing was confirmed durable, but the wording no longer claims a failure.
- `writeIndex` writes a unique temp file next to the index and renames it into place; a failure removes the temp file, so the previous index is never truncated.
- `forgetSession` drops every per-session map/set on `session/end`, `session/close` and `session/dispose`; `agents_guard_dev` status exposes `cacheSessions` so the cleanup has an assertion, not just a comment.
## 0.8.10 output-schema conformance

`agents_memory` declared `file` and `error` as strings in its output schema but returned `file: null` and `error: null` on the success path, so the host rejected the whole result with `tool "agents_memory" returned invalid output: "value.error" must be a string`. Every call to the tool failed, even though the entry itself had been written and the memory closure worked.

The success payload now omits those keys and adds them only when the write reported a file or an error. The regressions assert the shape rather than only the values: a successful note has no `error` key and no null or undefined value, and a failed note carries a string `error`. The rule this establishes is that a tool output must satisfy its own declared schema on every branch, and that the assertion belongs beside the success path, not only in the failure path.

## 0.8.9 memory closure and task recovery

Memory lives in three places and only one of them is authoritative across a restart: the `agentsGuardMemory` session projection, the in-process `runtimeMemory` map, and `$DSH_HOME/agent-context/<sessionId>/AGENT_CONTEXT_INDEX.md`. 0.8.9 makes the disk index the recovery source for the injected card and keeps the other two as caches in front of it.

Reading: `injectCard` calls `loadPersistedMemory(session)` before `buildCard`, so every new turn starts from the entries on disk plus whatever the projection and the runtime map already hold for that session. The read is synchronous on purpose. An async load put `markInjected` behind an await, which produced two failures in the existing suite: a card older than the latest user message was let through below 80% (`test/guard.test.mjs:118`), and the first turn start stopped injecting synchronously (`test/guard.test.mjs:214`). A synchronous read of a few kilobytes once per session is the cheaper contract.

Failure handling: `persistedLoaded` is set only when the read succeeded or the file does not exist. Any other error is stored in `persistedErrors` and reported through a warn log, the card for that turn is still injected (without the missing entries), and the next turn reads again, so one bad read no longer disables the session. This replaces the previous behaviour where the flag was set before the read.

Writing: `writeIndex` returns a result object (`written`, `file`, `reason`, `error`) and never rejects, and `agents_memory` awaits it with a 2 s cap before answering. A session whose index cannot be written gets `ok: false` with `persisted: false` and the error text, instead of a success that only updated memory. When `writeIndex` is off the note says the entry is session only and will not survive a restart.

Tasks: the projection `state.task` is the recovery source. `mergeTaskState(live, projected)` keeps a closed task closed, lets an active projection upgrade a proposed or older live entry, keeps a live closed task over a stale active projection, and returns the projection when no live entry exists. The gate reads `stateWithLiveTask`, which falls back to `state.task` (`lib/index.mjs:196-198`), so a lost in-memory cache does not silently open the task gate.

## 0.8.8 live config chain

The settings page writes the plugin entry config (`entry.options.config`); it does not create a `settings.yaml`. Until 0.8.8 `syncConfig` used `readSettingsValues()` only when `settings.describe()` returned a row for the namespace and otherwise fell back to the object captured during `apply`. A saved gate or threshold was therefore written to the profile patch while the running Guard kept the mount-time value: the page reported success, a write that should have been blocked still ran, and nothing in the output said which value was live.

0.8.8 resolves config through one pure helper, `configSourceChain({ entry, live, raw })`, with the precedence entry config > settings document > mount snapshot > schema default. An empty object is treated as absent, so an empty entry falls through to the mount snapshot instead of silently disabling every override; `explicit` (the user layer the settings document reports) is passed through unchanged. `syncConfig` calls the helper on mount and on every refresh event (`settings/document-updated`, `settings/changed`, `config/changed`, `app-boot/config-reload`, `loader/volatile-update`), so a value change applies without a reload, while a code change still needs a re-mount because `apply` runs once and ESM modules are cached.

Diagnostics: `agents_handoff action=status` and the developer status report `configSource`, and `DSH_GUARD_CONFIG_DUMP=<path>` writes one JSON snapshot with `build`, `from`, `entryFound`, `liveFound` and the gate values, so a live mismatch is attributed to a layer instead of guessed.

## 0.8.8 verification: hot config vs hot code (2026-11-28, local desktop profile)

Two paths were measured separately on the same running instance, so the "no reload" claim is not inferred from the code.

**Config change applies without a reload.** With `taskGate: true` in the entry config, a `tools.write` to a path outside the active task scope was denied with `dsh-agents-guard: target is outside the active task scope: G:/AI/dsh_projectWorkArea/.tmp/guard-config-tool.js`. The user then switched `taskGate` off in the settings page and saved; the next call of the same tool to the same directory (`G:/AI/dsh_projectWorkArea/.tmp/guard-a5-probe2.txt`) was allowed. Between the two calls `lib/index.mjs` (2026-11-27T15:57:15Z) and `lib/core.mjs` (2026-11-27T16:02:31Z) were unchanged, and `agents_handoff action=status` still reported `build: "0.8.8"`, so no module re-mount happened in that window. The gate reads the entry config on every guarded call (`syncConfig` at the top of the guard hook), which is why the new value was in force immediately.

**Code change needs a reload, and DSH HMR provides it.** Source edits are picked up by `@deepseek-ai/dsh-hmr` when the profile configures a watched root (`hmr` entry with `base` plus `root: ["."]`); the live instance moved from `build: "0.8.7"` to `build: "0.8.8"` without restarting DSH. A reload window is observable: one `run_code` program saw `tools.agents_handoff is not a function`, and the same session had all ten `agents_*` tools back on the next step. Without a watched root only configuration is watched, so a source edit stays inert until the entry is disabled and re-enabled or DSH restarts.

**Known gap in the same code path.** `taskPathOf` (lib/core.mjs:2399-2403) derives the target only from `file_path`, `path`, or `filename`. A mutating `run_code` carries its path inside `code`, so the target is empty, `decideTask` skips the scope and exclusion checks (lib/core.mjs:2421), and `run_code` writes are effectively unaudited by the task scope. This is recorded as a limitation, not fixed here: changing it would alter the task gate beyond the continuity/threshold scope of this change.
## 0.8.7 bundle registration

The profile composes an empty entry list, then applies each bundle patch in `dsh.profile.bundles` order, then the profile `cordis.patch.yml`, then launcher overlays. `applyEntryPatches` treats a layer entry without `insert` as an override: it requires an existing id, warns `patch: entry %C not found` and skips when the id is absent, and warns `patch: name mismatch` when the name differs. A plugin that is installed as a dependency but only mentioned as a top-level profile entry therefore never enters the tree.

0.8.7 lists `@local/dsh-agents-guard` in `dsh.profile.bundles` and ships `cordis.patch.yml` as `insert -> id: agents-guard / name: @local/dsh-agents-guard` with no `config:`. Composing the real profile through the DSH `composeEntries` export produced 211 entries with zero `agents-guard` rows and the `not found` warning before the change, and 212 entries with exactly one `agents-guard` row after it; the after-run warnings were five unresolved internal bundles and two pre-existing `cot-translation`/`experimental-inspector` entries, all unrelated to the guard.

Values are not shipped in the patch. The `Config` schema and `DEFAULT_CONFIG` are the only defaults, the settings layer is the only user override, and `readSettingsValues` reads that layer on every gate call. `settings.update` merges into the entry user section, bumps the revision, and emits `settings/document-updated`; the guard subscribes to it together with `loader/volatile-update`, `app-boot/config-reload`, `settings/changed`, and `config/changed`. Pinning `compressPressureRatio: 0.8` in the bundle patch (which 0.8.6 shipped) overrode the 0.75 schema default with no visible difference between "the default" and "the user chose 0.8".