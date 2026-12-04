import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.mjs';
import { emptyReasoningState, emptyState } from '../lib/core.mjs';

async function removeTestRoot(root) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
}

function makeState() {
  const state = emptyState({ cwd: 'C:/work' });
  state.lastUserSeq = 2;
  state.lastTurn = 1;
  state.requirements = [{ seq: 2, turn: 1, text: 'keep this', correction: false, authority: 'user-stated' }];
  return state;
}

function makeWorkspaceFiles() {
  const absolute = (scope, input) => path.resolve((scope && scope.workspaceRoot) || process.cwd(), input);
  return {
    async stat(scope, input) {
      const target = absolute(scope, input);
      const stat = await fsp.stat(target);
      if (!stat.isFile()) throw new Error('not a regular file: ' + target);
      return { absolutePath: target, version: 'test', bytes: stat.size };
    },
    async readBytes(scope, input, options = {}) {
      const target = absolute(scope, input);
      const range = options.range || { offset: 0, length: 65536 };
      const offset = Number(range.offset) || 0;
      const length = Number(range.length) || 0;
      const handle = await fsp.open(target, 'r');
      try {
        const buffer = Buffer.alloc(length);
        const result = await handle.read(buffer, 0, length, offset);
        return buffer.subarray(0, result.bytesRead);
      } finally {
        await handle.close();
      }
    },
    async list(scope, input) {
      const target = absolute(scope, input);
      const entries = await fsp.readdir(target, { withFileTypes: true });
      return {
        path: target,
        entries: entries.map((entry) => ({
          name: entry.name,
          type: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other',
        })),
        truncated: false,
      };
    },
  };
}

function harness({ pressureTokens, contextWindow, state, reasoningState, agent, fileService, sessionId = 's1', cwd = 'C:/work' }) {
  let guard;
  let readBytes = 0;
  const registered = {};
  const handlers = {};
  const sections = [];
  const session = { id: sessionId, header: { cwd } };
  const riskState = reasoningState || emptyReasoningState({ id: sessionId, cwd });
  const baseFiles = fileService === undefined ? makeWorkspaceFiles() : fileService;
  const files = baseFiles ? Object.assign({}, baseFiles, {
    async readBytes(scope, target, options) {
      readBytes += 1;
      return baseFiles.readBytes(scope, target, options);
    },
  }) : null;
  const ctx = {
    logger: { info() {}, warn() {} },
    get(name) {
      if (name === 'workspaceFiles') return files;
      if (name !== 'tokenMeter') return undefined;
      return {
        contextPressure() {
          return { pressureTokens, contextWindow };
        },
      };
    },
    sessionProjections: {
      async register(options) {
        const source = options && options.key === 'agentsGuardReasoning' ? riskState : state;
        return { stateOf() { return source; } };
      },
    },
    tools: {
      register(tool) { registered[tool.name] = tool; },
      guard(callback) { guard = callback; },
    },
    sessions: { get() { return session; } },
    agents: {
      get() { return agent; },
      turnBoundaryOf() { return { lastTurn: 1 }; },
    },
    systemPrompt: { section(section) { sections.push(section); } },
    on(name, handler) { handlers[name] = handler; },
  };
  return { ctx, getGuard() { return guard; }, getTools() { return registered; }, getHandlers() { return handlers; }, getSections() { return sections; }, getSession() { return session; }, getReadBytes() { return readBytes; } };
}

const execution = { name: 'compress', agent: { id: 's1' }, arguments: {} };
const strict = { denyCompress: true, compressPressureRatio: 0.8, continuityGate: false };

let h = harness({ pressureTokens: 80000, contextWindow: 100000, state: makeState() });
await apply(h.ctx, strict);
assert.equal(h.getGuard()(execution), undefined, 'exactly 80% must force compress');

h = harness({ pressureTokens: 81000, contextWindow: 100000, state: makeState() });
await apply(h.ctx, strict);
assert.equal(h.getGuard()(execution), undefined, 'above 80% must force compress');

const injectedState = makeState();
h = harness({ pressureTokens: 10000, contextWindow: 100000, state: injectedState, agent: { inject() {} } });
await apply(h.ctx, strict);
const onSessionEvent = h.getHandlers()['session/event'];
onSessionEvent(h.getSession(), { type: 'turn/start', data: { turn: 0 } });
assert.equal(h.getGuard()(execution), undefined, 'a card covering the latest user message must allow compress even when the turn counter differs');
injectedState.lastUserSeq = 3;
const denied = h.getGuard()(execution);
assert.ok(denied && /covers user seq/.test(denied.reason), 'a card older than the latest user message must still be denied below 80%');

const reasoningOpen = makeState();
reasoningOpen.reasoningQuestions = [{ id: 'q-guard-0', seq: 5, lastSeenSeq: 5, text: 'A 是否存在？', source: 'summary', status: 'open', askedSeq: 0, resolvedSeq: 0, evidence: '' }];
reasoningOpen.reasoningSeq = 5;
reasoningOpen.reasoningText = 'A 是否存在？';
reasoningOpen.reasoningClarifiedSeq = 0;
h = harness({ pressureTokens: 90000, contextWindow: 100000, state: reasoningOpen });
await apply(h.ctx, strict);
assert.equal(h.getGuard()(execution), undefined, 'high pressure must bypass the reasoning gate for compress');

h = harness({ pressureTokens: 10000, contextWindow: 100000, state: reasoningOpen });
await apply(h.ctx, strict);
const reasoningDenied = h.getGuard()(execution);
assert.ok(reasoningDenied && /unresolved question/.test(reasoningDenied.reason), 'low pressure must still enforce the reasoning gate');

h = harness({ pressureTokens: 90000, contextWindow: 0, state: reasoningOpen });
await apply(h.ctx, strict);
const noWindow = h.getGuard()(execution);
assert.ok(noWindow && /unresolved question/.test(noWindow.reason), 'a missing context window must not force compress');

h = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState() });
await apply(h.ctx, strict);
assert.equal(h.getGuard()(execution), undefined, 'internal no-card fallback must allow a session without a card');

const toolState = makeState();
toolState.cwd = process.cwd();
toolState.reasoningQuestions = [{ id: 'q-test-0', seq: 2, lastSeenSeq: 2, text: '是否存在？', source: 'summary', status: 'open', askedSeq: 0, resolvedSeq: 0, evidence: '' }];
h = harness({ pressureTokens: 10000, contextWindow: 100000, state: toolState });
await apply(h.ctx, strict);
const registered = h.getTools();
assert.ok(registered.agents_index, 'agents_index must be registered');
assert.ok(registered.agents_verify, 'agents_verify must be registered');
const indexCard = await registered.agents_index.execute({ format: 'card' }, { agent: { id: 's1' } });
assert.equal(indexCard.ok, true);
assert.match(indexCard.text, /用户要求/);
assert.equal(indexCard.counts.openReasoningQuestions, 1);
const indexMarkdown = await registered.agents_index.execute({ format: 'markdown' }, { agent: { id: 's1' } });
assert.match(indexMarkdown.text, /dsh-agents-guard:begin/);
const searchResult = await registered.agents_index.execute({ action: 'search', query: 'keep' }, { agent: { id: 's1' } });
assert.equal(searchResult.ok, true);
assert.equal(searchResult.matches.length, 1);
const verified = await registered.agents_verify.execute({ questionId: 'q-test-0', op: 'read_file', path: process.cwd() + '/package.json' }, { agent: { id: 's1' } });
assert.equal(verified.ok, true);
assert.match(verified.result.text, /version/);
assert.ok(h.getReadBytes() > 0, 'agents_verify must read through workspaceFiles');
await assert.rejects(
  registered.agents_verify.execute({ questionId: 'missing-question', op: 'read_file', path: process.cwd() + '/package.json' }, { agent: { id: 's1' } }),
  /none of the requested IDs are open reasoning questions/,
);

const memoryNoteState = makeState();
h = harness({ pressureTokens: 10000, contextWindow: 100000, state: memoryNoteState });
await apply(h.ctx, { writeIndex: false });
const memoryNoteTool = h.getTools().agents_memory;
assert.ok(memoryNoteTool, 'agents_memory must be registered');
const memoryNote = await memoryNoteTool.execute({ action: 'add', kind: 'requirement', text: 'distilled conclusion' }, { agent: { id: 's1' } });
assert.match(memoryNote.note, /writeIndex is off|not updated/, 'memory-off note must not claim an index write');
assert.match(memoryNote.note, /will not survive a restart/, 'memory-off note must state that the entry is session-only');

const noFsState = makeState();
noFsState.cwd = process.cwd();
noFsState.reasoningQuestions = [{ id: 'q-nofs-0', seq: 2, lastSeenSeq: 2, text: '服务缺失时怎么办？', source: 'summary', status: 'open', askedSeq: 0, resolvedSeq: 0, evidence: '' }];
const noFs = harness({ pressureTokens: 10000, contextWindow: 100000, state: noFsState, fileService: null });
await apply(noFs.ctx, strict);
await assert.rejects(
  noFs.getTools().agents_verify.execute({ questionId: 'q-nofs-0', op: 'read_file', path: process.cwd() + '/package.json' }, { agent: { id: 's1' } }),
  /workspaceFiles|file service/,
);

const cardState = makeState();
let injections = 0;
h = harness({
  pressureTokens: 10000,
  contextWindow: 100000,
  state: cardState,
  agent: {
    inject() { injections += 1; },
  },
});
await apply(h.ctx, strict);
const handlers = h.getHandlers();
assert.equal(typeof handlers['session/event'], 'function', 'the guard must subscribe to session events');
handlers['session/event'](h.getSession(), { type: 'turn/start', data: { turn: 1 } });
assert.equal(injections, 1, 'the first turn start must inject the card');
handlers['session/event'](h.getSession(), { type: 'turn/start', data: { turn: 1 } });
assert.equal(injections, 1, 'an unchanged card in the same compression epoch must not be re-injected');
cardState.compressions = 1;
handlers['session/event'](h.getSession(), { type: 'turn/start', data: { turn: 1 } });
assert.equal(injections, 2, 'a new compression epoch must re-inject the card even when its text is unchanged');
handlers['session/event'](h.getSession(), { type: 'turn/start', data: { turn: 1 } });
assert.equal(injections, 2, 'the re-injected card must not be duplicated in the same epoch');

const guardedRisk = emptyReasoningState({ id: 's1', cwd: 'C:/work' });
guardedRisk.risk = { id: 'risk-test-1', seq: 1, kind: 'loop', reason: 'repeated reasoning', required: true, review: 'pending', reviewReason: '' };
h = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), reasoningState: guardedRisk });
await apply(h.ctx, strict);
const riskWrite = h.getGuard()({ name: 'write', agent: { id: 's1' }, arguments: {} });
assert.ok(riskWrite && /risk \[risk-test-1\]/.test(riskWrite.reason), 'risk must deny mutating tools');
assert.equal(h.getGuard()({ name: 'read', agent: { id: 's1' }, arguments: {} }), undefined, 'risk must not deny reads');
assert.equal(h.getGuard()({ name: 'agents_verify', agent: { id: 's1' }, arguments: {} }), undefined, 'risk must not deny verification');

// A live volatile config reference must take effect without remounting the plugin.
const liveMode = { value: false, get() { return this.value; } };
const liveReasoning = makeState();
liveReasoning.reasoningQuestions = [{ id: 'q-live-0', seq: 2, lastSeenSeq: 2, text: 'A 是否存在？', source: 'summary', status: 'open', askedSeq: 0, resolvedSeq: 0, evidence: '' }];
const liveHarness = harness({ pressureTokens: 10000, contextWindow: 100000, state: liveReasoning });
await apply(liveHarness.ctx, { developerMode: liveMode, reasoningGate: true });
assert.ok(liveHarness.getGuard()({ name: 'write', agent: { id: 's1' }, arguments: {} }));
liveMode.value = true;
liveHarness.getHandlers()['loader/volatile-update']();
assert.equal(liveHarness.getGuard()({ name: 'write', agent: { id: 's1' }, arguments: {} }), undefined, 'a live config update must bypass the gate immediately');
liveMode.value = false;
liveHarness.getHandlers()['loader/volatile-update']();
assert.ok(liveHarness.getGuard()({ name: 'write', agent: { id: 's1' }, arguments: {} }), 'turning developer mode off must restore the gate immediately');


// Continuity: threshold reminder, handoff tool, and step plan.
{
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'guard-continuity-'));
  const state = makeState();
  state.cwd = root;
  const notices = [];
  h = harness({
    pressureTokens: 80000,
    contextWindow: 100000,
    state,
    cwd: root,
    agent: { inject(payload) { notices.push(payload && payload.content && payload.content[0] && payload.content[0].text || ''); } },
  });
  await apply(h.ctx, { continuityGate: true, writeContinuity: false });
  const eventHandler = h.getHandlers()['session/event'];
  eventHandler(h.getSession(), { type: 'assistant/message', data: { turn: 1 } });
  const notice = notices.find((text) => /context pressure/.test(text) && /agents_handoff/.test(text));
  assert.ok(notice, 'pressure above the configured threshold must inject the continuity protocol');
  assert.match(notice, /75% threshold/, 'the reminder must use the effective threshold, not a hardcoded 80%');
  assert.doesNotMatch(notice, /80%|Keep task scope|active change invariants|recovery baseline/, 'the reminder must not describe removed workflow state');
  const count = notices.length;
  eventHandler(h.getSession(), { type: 'assistant/message', data: { turn: 1 } });
  assert.equal(notices.length, count, 'the same turn must not be spammed');
  const tools = h.getTools();
  assert.ok(tools.agents_handoff, 'agents_handoff must be registered');
  const saved = await tools.agents_handoff.execute({ action: 'save', step: 'S1 complete', next: 'S2 verify', preserve: ['scope'], discard: ['logs'] }, { agent: { id: 's1' } });
  assert.equal(saved.ok, true);
  assert.equal(saved.continuity.status, 'ready');
  const handoffStatus = await tools.agents_handoff.execute({ action: 'status' }, { agent: { id: 's1' } });
  assert.equal(handoffStatus.status, 'ready');
  const cleared = await tools.agents_handoff.execute({ action: 'clear' }, { agent: { id: 's1' } });
  assert.equal(cleared.ok, true);
  assert.equal((await tools.agents_handoff.execute({ action: 'status' }, { agent: { id: 's1' } })).status, 'missing');
  await removeTestRoot(root);
}

// A7: the on-disk index must feed the card of a restarted process.
{
  const fsSync = await import('node:fs');
  const os = await import('node:os');
  const home = fsSync.mkdtempSync(path.join(os.tmpdir(), 'guard-memory-'));
  const previousHome = process.env.DSH_HOME;
  try {
    process.env.DSH_HOME = home;
    const writerId = 's-memory-write';
    const writer = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: writerId });
    await apply(writer.ctx, { writeIndex: true });
    const note = await writer.getTools().agents_memory.execute({ action: 'add', kind: 'requirement', text: 'durable memory sentinel' }, { agent: { id: writerId } });
    assert.equal(note.ok, true, 'a successful index write must report ok');
    assert.equal(note.persisted, true, 'ok must mean the entry reached the disk');
    assert.equal(note.error, undefined, 'a successful result must omit error: the host validates it as a string');
    assert.ok(!Object.values(note).some((value) => value === null || value === undefined), 'the host rejects null/undefined where the output schema declares a type');
    const written = path.join(home, 'agent-context', writerId, 'AGENT_CONTEXT_INDEX.md');
    assert.ok(fsSync.existsSync(written), 'agents_memory must write the index before reporting success');
    const onDisk = fsSync.readFileSync(written, 'utf8');
    assert.match(onDisk, /durable memory sentinel/);
    assert.match(onDisk, /## LLM 记录/, 'the written index must carry the LLM memory section');

    // Simulate a fresh process: the only copy of the memory is that file.
    const readerId = 's-memory-read';
    const readerDir = path.join(home, 'agent-context', readerId);
    fsSync.mkdirSync(readerDir, { recursive: true });
    fsSync.copyFileSync(written, path.join(readerDir, 'AGENT_CONTEXT_INDEX.md'));
    const cards = [];
    const reader = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: readerId, agent: { inject(payload) { cards.push(payload && payload.content && payload.content[0] && payload.content[0].text || ''); } } });
    await apply(reader.ctx, { writeIndex: true });
    reader.getHandlers()['session/event'](reader.getSession(), { type: 'turn/start', data: { turn: 1 } });
    assert.ok(cards.some((text) => text.includes('durable memory sentinel')), 'the first turn of a restarted process must reload the on-disk memory');

    // A failed write must not report success, and must not claim durability.
    // A directory where the index file belongs makes readFile/writeFile fail
    // with EISDIR, which is the retryable (non-ENOENT) failure path.
    const failingId = 's-memory-fail';
    fsSync.mkdirSync(path.join(home, 'agent-context', failingId, 'AGENT_CONTEXT_INDEX.md'), { recursive: true });
    const failing = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: failingId });
    await apply(failing.ctx, { writeIndex: true });
    const failed = await failing.getTools().agents_memory.execute({ action: 'add', kind: 'decision', text: 'cannot be written' }, { agent: { id: failingId } });
    assert.equal(failed.ok, false, 'a failed index write must not report ok');
    assert.equal(failed.persisted, false, 'a failed write must not claim durability');
    assert.ok(failed.error, 'a failed write must surface the error');
    assert.equal(typeof failed.error, 'string', 'a surfaced error must be a string for the output schema');
    assert.match(failed.note, /not durable|write failed/, 'the note must not claim the entry survives a restart');

    // A failed read must stay retryable: the next turn picks the memory up.
    const retryId = 's-memory-retry';
    const retryFile = path.join(home, 'agent-context', retryId, 'AGENT_CONTEXT_INDEX.md');
    fsSync.mkdirSync(retryFile, { recursive: true });
    const retryCards = [];
    const retry = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: retryId, agent: { inject(payload) { retryCards.push(payload && payload.content && payload.content[0] && payload.content[0].text || ''); } } });
    await apply(retry.ctx, { writeIndex: true });
    retry.getHandlers()['session/event'](retry.getSession(), { type: 'turn/start', data: { turn: 1 } });
    assert.ok(retryCards.length > 0, 'the card must still be injected when the index read fails');
    assert.ok(!retryCards.some((text) => text.includes('durable memory sentinel')), 'a failed read cannot show memory it never read');
    fsSync.rmSync(retryFile, { recursive: true, force: true });
    fsSync.copyFileSync(written, retryFile);
    retry.getHandlers()['session/event'](retry.getSession(), { type: 'turn/start', data: { turn: 2 } });
    assert.ok(retryCards.some((text) => text.includes('durable memory sentinel')), 'a failed read must be retried and reach the next card');
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    fsSync.rmSync(home, { recursive: true, force: true });
  }
}

// 0.8.11: the index is replaced atomically, and a failed write leaves no temp file.
{
  const root = await fsp.mkdtemp(path.join(process.cwd(), '.tmp-guard-atomic-'));
  const hAtomic = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: 's-atomic' });
  await apply(hAtomic.ctx, { indexRoot: root, writeIndex: true });
  const memoryTool = hAtomic.getTools().agents_memory;
  assert.equal(memoryTool.output.schema.properties.pending.type, 'boolean', 'pending must be declared in the output schema');
  assert.equal(memoryTool.output.schema.properties.writeId.type, 'string', 'writeId must be declared in the output schema');
  const first = await memoryTool.execute({ action: 'add', kind: 'decision', text: 'atomic write works' }, { agent: { id: 's-atomic' } });
  assert.equal(first.persisted, true, 'a normal write must persist');
  assert.equal(first.pending, undefined, 'a settled write must not report pending');
  assert.equal(typeof first.writeId, 'string', 'a write must expose its id so a retry can be recognised');
  const dir = path.join(root, 's-atomic');
  const indexPath = path.join(dir, 'AGENT_CONTEXT_INDEX.md');
  let entries = await fsp.readdir(dir);
  assert.deepEqual(entries.filter((name) => name.includes('.tmp-')), [], 'a successful write must not leave temp files');
  const written = await fsp.readFile(indexPath, 'utf8');
  assert.match(written, /atomic write works/);
  await fsp.rm(indexPath, { force: true });
  await fsp.mkdir(indexPath);
  const failed = await memoryTool.execute({ action: 'add', kind: 'open', text: 'rename must fail' }, { agent: { id: 's-atomic' } });
  assert.equal(failed.ok, false, 'a failed rename must not report success');
  assert.equal(typeof failed.error, 'string', 'a failure must surface a string error');
  entries = await fsp.readdir(dir);
  assert.deepEqual(entries.filter((name) => name.includes('.tmp-')), [], 'a failed write must clean up its temp file');
  const stillDir = await fsp.stat(indexPath);
  assert.equal(stillDir.isDirectory(), true, 'a failed atomic write must not leave a partial file behind');
  await removeTestRoot(root);
}

// 0.8.11: ending a session drops every per-session runtime cache.
{
  const hCache = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: 's-cache' });
  await apply(hCache.ctx, { developerMode: true, writeIndex: false });
  const dev = hCache.getTools().agents_guard_dev;
  await hCache.getTools().agents_memory.execute({ action: 'add', kind: 'open', text: 'cache probe' }, { agent: { id: 's-cache' } });
  const before = await dev.execute({ action: 'status' }, { agent: { id: 's-cache' } });
  assert.ok(before.status.cacheSessions.includes('s-cache'), 'a tool call must register the session in the runtime caches');
  hCache.getHandlers()['session/event'](hCache.getSession(), { type: 'session/end' });
  const after = await dev.execute({ action: 'status' }, { agent: { id: 's-cache' } });
  assert.deepEqual(after.status.cacheSessions, [], 'ending a session must drop every per-session cache');
}
// 0.8.11: an in-flight index write survives a session end, and the queue entry is dropped
// as soon as the write settles (the queue exists only to serialise one index file).
{
  const queueRoot = await fsp.mkdtemp(path.join(process.cwd(), '.tmp-guard-queue-'));
  const hQueue = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: 's-queue' });
  await apply(hQueue.ctx, { developerMode: true, indexRoot: queueRoot, writeIndex: true });
  const devQueue = hQueue.getTools().agents_guard_dev;
  const memoryQueue = hQueue.getTools().agents_memory;
  const idle = await devQueue.execute({ action: 'status' }, { agent: { id: 's-queue' } });
  assert.equal(idle.status.pendingWrites, 0, 'an idle guard must not report a queued index write');
  assert.deepEqual(idle.status.cacheSessions.filter((id) => id.includes('AGENT_CONTEXT_INDEX')), [], 'an index file is not a session id');
  const inFlight = memoryQueue.execute({ action: 'add', kind: 'decision', text: 'queued before session end' }, { agent: { id: 's-queue' } });
  hQueue.getHandlers()['session/event'](hQueue.getSession(), { type: 'session/end' });
  const settled = await inFlight;
  assert.equal(settled.persisted, true, 'ending a session must not drop an in-flight index write');
  const queueIndex = path.join(queueRoot, 's-queue', 'AGENT_CONTEXT_INDEX.md');
  assert.match(await fsp.readFile(queueIndex, 'utf8'), /queued before session end/, 'the in-flight write must still reach the index');
  const afterEnd = await devQueue.execute({ action: 'status' }, { agent: { id: 's-queue' } });
  assert.equal(afterEnd.status.pendingWrites, 0, 'a settled write must leave no queue entry behind');
  assert.deepEqual(afterEnd.status.cacheSessions, [], 'the ended session must be gone from every cache');
  await fsp.rm(queueRoot, { recursive: true, force: true });
}

// 0.8.11: a retried writeId reports the original write instead of appending a second
// entry, and a status query answers from the registry.
{
  const writeIdRoot = await fsp.mkdtemp(path.join(process.cwd(), '.tmp-guard-writeid-'));
  const hWriteId = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: 's-writeid' });
  await apply(hWriteId.ctx, { developerMode: true, indexRoot: writeIdRoot, writeIndex: true });
  const memoryWriteId = hWriteId.getTools().agents_memory;
  const firstWrite = await memoryWriteId.execute({ action: 'add', kind: 'decision', text: 'dedupe once', writeId: 'w-fixed-1' }, { agent: { id: 's-writeid' } });
  assert.equal(firstWrite.writeId, 'w-fixed-1', 'an explicit writeId must be kept on the result');
  assert.equal(firstWrite.persisted, true, 'a first write must persist');
  const retried = await memoryWriteId.execute({ action: 'add', kind: 'decision', text: 'dedupe once', writeId: 'w-fixed-1' }, { agent: { id: 's-writeid' } });
  assert.equal(retried.writeId, 'w-fixed-1', 'a retried writeId must keep the original id');
  assert.equal(retried.persisted, true, 'a retried writeId must report the original outcome');
  assert.match(retried.note, /not repeated/, 'a retry must say the original write was not repeated');
  const writeIdIndex = path.join(writeIdRoot, 's-writeid', 'AGENT_CONTEXT_INDEX.md');
  const writeIdText = await fsp.readFile(writeIdIndex, 'utf8');
  assert.equal(writeIdText.split('dedupe once').length - 1, 1, 'a retried writeId must not append a second entry');
  const queriedWrite = await memoryWriteId.execute({ action: 'status', writeId: 'w-fixed-1' }, { agent: { id: 's-writeid' } });
  assert.equal(queriedWrite.status, 'persisted', 'a status query must report the settled write');
  assert.equal(queriedWrite.persisted, true, 'a settled status query must report persisted');
  const unknownWrite = await memoryWriteId.execute({ action: 'status', writeId: 'w-never-seen' }, { agent: { id: 's-writeid' } });
  assert.equal(unknownWrite.status, 'unknown', 'an untracked writeId must be reported as unknown, not failed');
  assert.equal(unknownWrite.ok, false, 'an untracked writeId must not report ok');
  const devWriteId = await hWriteId.getTools().agents_guard_dev.execute({ action: 'status' }, { agent: { id: 's-writeid' } });
  assert.ok(devWriteId.status.memoryWrites >= 1, 'dev status must count tracked writes');
  await fsp.rm(writeIdRoot, { recursive: true, force: true });
}

// 0.8.11: a zero timeout reports pending without claiming persistence, and the same
// writeId becomes queryable as persisted once the original write lands.
{
  const pendingRoot = await fsp.mkdtemp(path.join(process.cwd(), '.tmp-guard-pending-'));
  const hPending = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: 's-pending' });
  await apply(hPending.ctx, { indexRoot: pendingRoot, writeIndex: true, memoryWriteTimeoutMs: 0 });
  const memoryPending = hPending.getTools().agents_memory;
  const pendingFirst = await memoryPending.execute({ action: 'add', kind: 'open', text: 'pending then persisted', writeId: 'w-pending-1' }, { agent: { id: 's-pending' } });
  assert.equal(pendingFirst.pending, true, 'a zero timeout must report the write as pending');
  assert.equal(pendingFirst.persisted, false, 'a pending write must not claim persistence');
  assert.equal(pendingFirst.ok, false, 'a pending write must not report ok before the disk confirms it');
  const pendingDeadline = Date.now() + 5000;
  let pendingSettled = null;
  for (;;) {
    pendingSettled = await memoryPending.execute({ action: 'status', writeId: 'w-pending-1' }, { agent: { id: 's-pending' } });
    if (pendingSettled.status !== 'pending' || Date.now() > pendingDeadline) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(pendingSettled.status, 'persisted', 'the pending write must settle and be queryable');
  assert.equal(pendingSettled.persisted, true, 'a settled pending write must report persisted');
  const pendingIndex = path.join(pendingRoot, 's-pending', 'AGENT_CONTEXT_INDEX.md');
  assert.match(await fsp.readFile(pendingIndex, 'utf8'), /pending then persisted/, 'the original pending write must still reach the index');
  await fsp.rm(pendingRoot, { recursive: true, force: true });
}

// 0.9.0: the removed workflow group is gone from the tool registry, and a stale
// handoff no longer blocks compression: the host capsule is auto-refreshed first.
{
  const hGone = harness({ pressureTokens: 10000, contextWindow: 100000, state: makeState(), sessionId: 's-gone' });
  await apply(hGone.ctx, { developerMode: true });
  for (const name of ['agents_task', 'agents_evidence', 'agents_change', 'agents_check', 'agents_recovery']) {
    assert.equal(hGone.getTools()[name], undefined, name + ' must not be registered');
  }
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'guard-auto-legacy-'));
  const staleState = makeState();
  staleState.cwd = root;
  staleState.lastUserSeq = 9;
  staleState.continuity = { status: 'stale', next: 'old step', lastUserSeq: 1, savedSeq: 1 };
  const hAuto = harness({ pressureTokens: 10000, contextWindow: 100000, state: staleState, sessionId: 's-auto', cwd: root });
  await apply(hAuto.ctx, { continuityGate: true, writeContinuity: false, compressPressureRatio: 0.75 });
  const verdict = hAuto.getGuard()({ name: 'compress', agent: { id: 's-auto' }, arguments: {} });
  assert.ok(!verdict || !/continuityGate/.test(String(verdict.reason || '')), 'a stale handoff must be auto-refreshed instead of blocking compression');
  const after = staleState.continuity;
  assert.equal(after.status, 'ready', 'auto refresh must persist a ready handoff');
  assert.equal(after.authority, 'host-auto', 'auto refresh must be labelled host-auto');
  assert.equal(after.lastUserSeq, 9, 'auto refresh must cover the latest user message');
  await removeTestRoot(root);
}

// 0.9.1: auto refresh persists the JSON sidecar even when the Markdown switch is
// off, redacts before either file sees a token, and reports gate readiness
// separately from content completeness.
{
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'guard-091-auto-'));
  const token = 'github_pat_' + 'C'.repeat(24);
  const state = emptyState({ cwd: root });
  state.lastUserSeq = 9;
  state.lastUserText = 'use ' + token;
  state.lastTurn = 1;
  state.requirements = [];
  state.continuity = { status: 'stale', next: 'old step', lastUserSeq: 1, savedSeq: 1 };
  const hAuto = harness({ pressureTokens: 10000, contextWindow: 100000, state, sessionId: 's-auto-file', cwd: root });
  await apply(hAuto.ctx, { continuityGate: true, writeContinuity: false, compressPressureRatio: 0.75 });
  const verdict = hAuto.getGuard()({ name: 'compress', agent: { id: 's-auto-file' }, arguments: {} });
  assert.ok(!verdict || !/continuityGate/.test(String(verdict.reason || '')), 'auto refresh must unblock compress');
  const payload = JSON.parse(await fsp.readFile(path.join(root, 'AGENT_CONTINUITY.json'), 'utf8'));
  assert.equal(payload.cleared, false);
  assert.equal(payload.continuity.authority, 'host-auto');
  assert.equal(payload.continuity.next.includes(token), false, 'the sidecar must not contain the raw token');
  assert.match(payload.continuity.next, /\[REDACTED_GITHUB_PAT\]/);
  let markdownExists = true;
  try { await fsp.stat(path.join(root, 'AGENT_CONTINUITY.md')); } catch { markdownExists = false; }
  assert.equal(markdownExists, false, 'writeContinuity=false must skip Markdown but still write JSON');
  const status = await hAuto.getTools().agents_handoff.execute({ action: 'status' }, { agent: { id: 's-auto-file' } });
  assert.equal(status.gateReady, true, 'a next step makes the gate ready');
  assert.equal(status.contentComplete, false, 'a missing goal must not be called complete');
  assert.deepEqual(status.missing, ['goal']);
  const reloadState = emptyState({ cwd: root });
  const reload = harness({ pressureTokens: 10000, contextWindow: 100000, state: reloadState, sessionId: 's-auto-reload', cwd: root });
  await apply(reload.ctx, { continuityGate: true, writeContinuity: false });
  const reloadStatus = await reload.getTools().agents_handoff.execute({ action: 'status' }, { agent: { id: 's-auto-reload' } });
  assert.equal(reloadStatus.status, 'ready', 'a fresh process must recover the auto capsule from the JSON sidecar');
  assert.equal(reloadStatus.source, 'persisted', 'the recovered capsule must be attributed to the persisted sidecar');
  await removeTestRoot(root);
}
{
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'guard-091-md-'));
  const token = 'github_pat_' + 'D'.repeat(24);
  const state = emptyState({ cwd: root });
  state.lastUserSeq = 5;
  state.lastUserText = 'use ' + token;
  state.lastTurn = 1;
  state.requirements = [{ seq: 5, turn: 1, text: 'ship it', correction: false, authority: 'user-stated' }];
  state.continuity = { status: 'stale', next: 'old step', lastUserSeq: 1, savedSeq: 1 };
  const h = harness({ pressureTokens: 10000, contextWindow: 100000, state, sessionId: 's-auto-md', cwd: root });
  await apply(h.ctx, { continuityGate: true, writeContinuity: true, compressPressureRatio: 0.75 });
  h.getGuard()({ name: 'compress', agent: { id: 's-auto-md' }, arguments: {} });
  let markdown = '';
  for (let i = 0; i < 100; i += 1) {
    try { markdown = await fsp.readFile(path.join(root, 'AGENT_CONTINUITY.md'), 'utf8'); break; } catch { await new Promise((resolve) => setTimeout(resolve, 20)); }
  }
  assert.match(markdown, /\[REDACTED_GITHUB_PAT\]/, 'the Markdown capsule must be redacted');
  assert.equal(markdown.includes(token), false, 'the Markdown capsule must not contain the raw token');
  assert.doesNotMatch(markdown, /内容不完整/, 'a capsule with a goal and a next step is complete');
  await removeTestRoot(root);
}
{
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'guard-091-manual-'));
  const token = 'github_pat_' + 'E'.repeat(24);
  const state = emptyState({ cwd: root });
  state.lastUserSeq = 3;
  state.requirements = [{ seq: 3, turn: 1, text: 'ship it', correction: false, authority: 'user-stated' }];
  const h = harness({ pressureTokens: 10000, contextWindow: 100000, state, sessionId: 's-manual', cwd: root });
  await apply(h.ctx, { writeContinuity: false });
  const tools = h.getTools();
  const saved = await tools.agents_handoff.execute({ action: 'save', step: 'step ' + token, next: 'next ' + token, note: token }, { agent: { id: 's-manual' } });
  assert.equal(saved.ok, true);
  assert.equal(saved.continuity.next.includes(token), false, 'the save response must not echo the raw token');
  const payload = JSON.parse(await fsp.readFile(path.join(root, 'AGENT_CONTINUITY.json'), 'utf8'));
  assert.match(payload.continuity.next, /\[REDACTED_GITHUB_PAT\]/);
  let markdownExists = true;
  try { await fsp.stat(path.join(root, 'AGENT_CONTINUITY.md')); } catch { markdownExists = false; }
  assert.equal(markdownExists, false, 'manual save must honor writeContinuity=false for Markdown');
  await tools.agents_handoff.execute({ action: 'clear' }, { agent: { id: 's-manual' } });
  const cleared = JSON.parse(await fsp.readFile(path.join(root, 'AGENT_CONTINUITY.json'), 'utf8'));
  assert.equal(cleared.cleared, true, 'clear must persist the cleared marker to JSON');
  assert.equal(cleared.continuity, null);
  await removeTestRoot(root);
}
{
  const state = makeState();
  const h = harness({ pressureTokens: 10000, contextWindow: 100000, state });
  await apply(h.ctx, { compressPressureRatio: 0.7 });
  const continuity = h.getSections().find((section) => section.name === 'agents-guard-continuity');
  assert.ok(continuity, 'the continuity system prompt must be registered');
  assert.match(continuity.text, /70%/, 'the system prompt must use the effective threshold');
  assert.doesNotMatch(continuity.text, /80%|task scope|active change|recovery baseline/, 'the system prompt must not describe removed workflow state');
  const description = h.getTools().agents_handoff.description;
  assert.doesNotMatch(description, /task\/authorization|checks\/recovery|80%/, 'the tool description must not describe removed workflow state');
}

console.log('guard tests passed');