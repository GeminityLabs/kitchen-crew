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

/** Run a hook body; any unexpected error fails open. */
export const runHook = (body) => {
  try {
    body();
  } catch (err) {
    failOpen(`unexpected error (${err instanceof Error ? err.message : String(err)})`);
  }
};
