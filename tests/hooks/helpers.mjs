// Shared helpers for hook tests: spawn a hook script with JSON on stdin and parse its decision.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '..', '..');
export const HOOKS_DIR = path.join(REPO_ROOT, 'plugins', 'kitchen-crew', 'hooks');
export const GUARD_COMMANDS = path.join(HOOKS_DIR, 'guard-commands.mjs');
export const GUARD_WRITES = path.join(HOOKS_DIR, 'guard-writes.mjs');

export const CWD = '/home/u/proj';

/** Env from process.env without KITCHEN_CREW_GUARD / CLAUDE_PROJECT_DIR, plus optional overrides. */
export const makeEnv = (overrides = {}) => {
  const env = { ...process.env };
  delete env.KITCHEN_CREW_GUARD;
  delete env.CLAUDE_PROJECT_DIR; // may be inherited from a real Claude Code session
  return { ...env, ...overrides };
};

/** Base PreToolUse input. `agent`: undefined = main session; string = subagent agent_type. */
export const makeInput = ({ toolName, toolInput, agent, cwd = CWD, extra = {} }) => {
  const input = {
    session_id: 's',
    transcript_path: '/t.jsonl',
    cwd,
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: 'toolu_1',
  };
  if (agent !== undefined) {
    input.agent_id = 'a123';
    input.agent_type = agent;
  }
  return { ...input, ...extra };
};

/** Run a hook. `input` may be an object (JSON-encoded) or a raw string. */
export const runHook = (script, input, { env = makeEnv(), args = [] } = {}) => {
  const raw = typeof input === 'string' ? input : JSON.stringify(input);
  const res = spawnSync(process.execPath, [script, ...args], {
    input: raw,
    env,
    encoding: 'utf8',
    timeout: 10_000,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    error: res.error,
  };
};

const describeRun = (r) =>
  `status=${r.status}\nstdout=${JSON.stringify(r.stdout)}\nstderr=${JSON.stringify(r.stderr)}`;

/** Assert a decision ('deny' | 'ask'); returns the reason string. */
export const expectDecision = (r, decision) => {
  assert.equal(r.error, undefined, `spawn error: ${r.error}`);
  assert.equal(r.status, 0, `expected exit 0\n${describeRun(r)}`);
  let parsed;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    assert.fail(`stdout is not JSON\n${describeRun(r)}`);
  }
  const out = parsed?.hookSpecificOutput;
  assert.ok(out, `missing hookSpecificOutput\n${describeRun(r)}`);
  assert.equal(out.hookEventName, 'PreToolUse', describeRun(r));
  assert.equal(out.permissionDecision, decision, describeRun(r));
  assert.equal(typeof out.permissionDecisionReason, 'string', describeRun(r));
  assert.ok(out.permissionDecisionReason.length > 0, `empty reason\n${describeRun(r)}`);
  return out.permissionDecisionReason;
};

/** Assert pass-through: exit 0 and empty stdout. */
export const expectPass = (r) => {
  assert.equal(r.error, undefined, `spawn error: ${r.error}`);
  assert.equal(r.status, 0, `expected exit 0\n${describeRun(r)}`);
  assert.equal(r.stdout.trim(), '', `expected empty stdout\n${describeRun(r)}`);
};

/** Assert fail-open: exit 0, empty stdout, warning on stderr. */
export const expectFailOpen = (r) => {
  expectPass(r);
  assert.ok(r.stderr.trim().length > 0, `expected a warning on stderr\n${describeRun(r)}`);
};

// ---- Antigravity (agy) helpers ----

export const AGY_ARGS = ['--platform', 'antigravity'];

/** Antigravity PreToolUse input. `sub: true` = subagent (rootConversationId differs). */
export const makeAgyInput = ({
  command,
  sub = false,
  cwd = CWD,
  workspacePaths = [CWD],
  toolName = 'run_command',
  args,
  extra = {},
} = {}) => {
  const input = {
    conversationId: 'conv-child',
    rootConversationId: sub ? 'conv-root' : 'conv-child',
    workspacePaths,
    hookEventName: 'PreToolUse',
    toolCall: {
      id: 'call_1',
      name: toolName,
      args: args ?? (command === undefined ? {} : { CommandLine: command }),
    },
  };
  if (cwd !== undefined) input.cwd = cwd;
  return { ...input, ...extra };
};

/** Run guard-commands.mjs as the Antigravity platform. `shell`: 'bash' | 'powershell' (KITCHEN_CREW_SHELL). */
export const runAgy = (input, { shell = 'bash', env = {}, args = AGY_ARGS } = {}) =>
  runHook(GUARD_COMMANDS, input, {
    env: makeEnv({ ...(shell ? { KITCHEN_CREW_SHELL: shell, KITCHEN_CREW_TEST: '1' } : {}), ...env }),
    args,
  });

/** Assert exactly one JSON object on stdout with only `decision` and `reason`; returns it. */
export const expectAgyDecision = (r, decision) => {
  assert.equal(r.error, undefined, `spawn error: ${r.error}`);
  assert.equal(r.status, 0, `expected exit 0\n${describeRun(r)}`);
  let parsed;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    assert.fail(`stdout is not a single JSON object\n${describeRun(r)}`);
  }
  assert.deepEqual(Object.keys(parsed).sort(), ['decision', 'reason'], describeRun(r));
  assert.equal(parsed.decision, decision, describeRun(r));
  assert.equal(typeof parsed.reason, 'string', describeRun(r));
  assert.ok(parsed.reason.length > 0, `empty reason\n${describeRun(r)}`);
  return parsed;
};
