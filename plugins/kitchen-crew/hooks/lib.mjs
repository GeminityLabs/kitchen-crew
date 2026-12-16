// Shared helpers for kitchen-crew PreToolUse hooks. No dependencies; Node 18+.
import fs from 'node:fs';

export const PLUGIN = 'kitchen-crew';

/** Warn on stderr and exit 0 with no decision, so Claude Code's normal permission flow runs. */
export const failOpen = (message) => {
  process.stderr.write(`[${PLUGIN}] hook warning: ${message}; allowing the action.\n`);
  process.exit(0);
};

export const guardIsOff = () => (process.env.KITCHEN_CREW_GUARD ?? '').trim().toLowerCase() === 'off';

/** Parse stdin as hook input, or fail open. */
export const readInput = () => {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch (err) {
    failOpen(`cannot read stdin (${err instanceof Error ? err.message : String(err)})`);
  }
  if (raw.trim() === '') failOpen('empty input');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    failOpen('input is not valid JSON');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) failOpen('input is not a JSON object');
  return data;
};

/** Only subagent calls carry agent_id; a main session started with --agent has agent_type alone. */
export const isSubagent = (input) => typeof input.agent_id === 'string' && input.agent_id !== '';

/** Bare agent name for a kitchen-crew subagent ("kitchen-crew:poison-taster" or "poison-taster"), else null. */
export const crewAgent = (input) => {
  if (!isSubagent(input) || typeof input.agent_type !== 'string') return null;
  const t = input.agent_type;
  return t.startsWith(`${PLUGIN}:`) ? t.slice(PLUGIN.length + 1) : t;
};

export const decide = (decision, reason) => {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: decision,
        permissionDecisionReason: reason,
      },
    }),
  );
  process.exit(0);
};

/** Platform from `--platform <claude|antigravity>` (default claude); unknown value fails open. */
export const parsePlatform = (argv = process.argv.slice(2)) => {
  const i = argv.findIndex((a) => a === '--platform' || a.startsWith('--platform='));
  if (i < 0) return 'claude';
  const value = argv[i].includes('=') ? argv[i].slice('--platform='.length) : argv[i + 1];
  if (value === 'claude' || value === 'antigravity') return value;
  return failOpen(`unknown --platform value ${JSON.stringify(value ?? '')}`);
};

const nonEmpty = (v) => (typeof v === 'string' && v !== '' ? v : '');

const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin';

const pathParts = (p) => {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
  return CASE_INSENSITIVE_FS ? parts.map((x) => x.toLowerCase()) : parts;
};

/** Longest absolute workspace path containing cwd; else cwd, else the first absolute workspace path. */
const isAbsolutePath = (p) => /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(p) && !/^[A-Za-z][A-Za-z0-9+.-]+:\/\//.test(p);

const pickProjectRoot = (workspacePaths, cwd) => {
  const list = Array.isArray(workspacePaths) ? workspacePaths.map(nonEmpty).filter(isAbsolutePath) : [];
  const cwdParts = pathParts(cwd);
  let best = '';
  let bestLen = -1;
  for (const w of list) {
    const parts = pathParts(w);
    if (cwd && parts.length <= cwdParts.length && parts.every((x, i) => x === cwdParts[i]) && parts.length > bestLen) {
      best = w;
      bestLen = parts.length;
    }
  }
  return best || cwd || list[0] || '';
};

/** Map platform input to { command, shell, subagent, agentName, cwd, projectDir, projectRoot }, or null when not a shell call. */
export const normalizeInput = (platform, input) => {
  if (platform === 'antigravity') {
    const call = input.toolCall;
    if (call === null || typeof call !== 'object' || Array.isArray(call)) return failOpen('missing toolCall');
    if (call.name !== 'run_command') return null;
    const args = call.args;
    if (args === null || typeof args !== 'object' || typeof args.CommandLine !== 'string') {
      return failOpen('toolCall.args.CommandLine is not a string');
    }
    const override = process.env.KITCHEN_CREW_TEST === '1' ? (process.env.KITCHEN_CREW_SHELL ?? '').trim().toLowerCase() : '';
    const shell = override === 'bash' || override === 'powershell'
      ? override
      : process.platform === 'win32' ? 'powershell' : 'bash';
    const root = nonEmpty(input.rootConversationId);
    const cwd = nonEmpty(input.cwd);
    const projectRoot = pickProjectRoot(input.workspacePaths, cwd);
    return {
      command: args.CommandLine,
      shell,
      subagent: root !== '' && root !== input.conversationId,
      agentName: null,
      cwd,
      projectDir: cwd || projectRoot,
      projectRoot,
    };
  }
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return null;
  const toolInput = input.tool_input;
  if (toolInput === null || typeof toolInput !== 'object') return failOpen('missing tool_input');
  if (typeof toolInput.command !== 'string') return failOpen('tool_input.command is not a string');
  const cwd = nonEmpty(input.cwd);
  const projectDir = nonEmpty(process.env.CLAUDE_PROJECT_DIR);
  return {
    command: toolInput.command,
    shell: input.tool_name === 'Bash' ? 'bash' : 'powershell',
    subagent: isSubagent(input),
    agentName: crewAgent(input),
    cwd,
    projectDir,
    projectRoot: projectDir || cwd,
  };
};

/** Emit a decision ('deny' | 'ask') in the platform's format and exit 0. */
export const decideFor = (platform, decision, reason) => {
  if (platform !== 'antigravity') return decide(decision, reason);
  process.stdout.write(JSON.stringify({ decision: decision === 'ask' ? 'force_ask' : decision, reason }));
  return process.exit(0);
};

/** Run a hook body; any unexpected error fails open. */
export const runHook = (body) => {
  try {
    body();
  } catch (err) {
    failOpen(`unexpected error (${err instanceof Error ? err.message : String(err)})`);
  }
};
