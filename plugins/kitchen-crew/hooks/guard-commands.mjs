// PreToolUse hook (Bash, PowerShell): deny push/merge/release/deploy/publish for subagents, ask in the main session.
import { crewAgent, decide, failOpen, guardIsOff, isSubagent, readInput, runHook } from './lib.mjs';

const GUARDED_CLIS = new Set(['git', 'gh', 'vercel', 'railway', 'supabase', 'eas']);
const PUBLISHERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'cmd']);
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
const START_PROCESS = new Set(['start-process', 'saps', 'start']);
const KEYWORDS = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'time', '--']);
// Wrappers run another command somewhere in their arguments; scan forward for it.
const WRAPPERS = new Set([
  'sudo', 'env', 'command', 'exec', 'nohup', 'nice', 'timeout', 'watch', 'xargs', 'npx', 'bunx',
  'doppler', 'dotenv', 'cross-env', 'infisical', 'op', 'stdbuf', 'caffeinate',
]);
const RUNNER_SUBCOMMANDS = new Set(['exec', 'dlx', 'x']);
const RUNNER_VALUE_OPTS = new Set(['--filter', '-F', '-C', '--dir', '--prefix', '-w', '--workspace', '--cwd']);
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);
const ALIASES = { 'eas-cli': 'eas', 'invoke-expression': 'invoke-expression' };
const MAX_DEPTH = 6;

const baseName = (t) => {
  const b = t
    .replace(/^.*[\\/]/, '')
    .replace(/\.(exe|cmd|bat|ps1)$/i, '')
    .replace(/(.)@[^@]*$/, '$1')
    .toLowerCase();
  return ALIASES[b] ?? b;
};
const isKnownCommand = (t) => {
  const b = baseName(t);
  return GUARDED_CLIS.has(b) || PUBLISHERS.has(b) || SHELLS.has(b) || EVALS.has(b);
};
const positionals = (args) => args.filter((a) => !a.startsWith('-'));
const hasSeq = (list, seq) => list.some((_, i) => seq.every((w, j) => list[i + j] === w));

/** Find a matching closing paren for "$(" starting at src[open] === '('; returns index or -1. */
const closingParen = (src, open) => {
  let depth = 0;
  let quote = null;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i;
  }
  return -1;
};

const SHELL_WORD = /(^|[\s|;&(])(bash|sh|zsh|dash|ksh|pwsh|powershell)(\s|$)/i;
const HEREDOC_OP = /^<<(-?)[ \t]*\\?(['"]?)([^\s;&|<>()'"]+)\2/;

/** Consume heredoc bodies for `tags` starting after src[nl] (a newline); returns the bodies and the end index. */
const readHeredocBodies = (src, nl, tags) => {
  const bodies = [];
  let pos = nl + 1;
  for (const tag of tags) {
    const lines = [];
    let found = false;
    while (pos <= src.length) {
      const end = src.indexOf('\n', pos);
      const line = src.slice(pos, end < 0 ? src.length : end);
      pos = end < 0 ? src.length + 1 : end + 1;
      if (line.trim() === tag) {
        found = true;
        break;
      }
      lines.push(line);
    }
    bodies.push(lines.join('\n'));
    if (!found) return { bodies, next: pos - 1, complete: false };
  }
  return { bodies, next: pos - 1, complete: true };
};

/** Bash only: drop comments and heredoc bodies (data); bodies fed to a shell are returned to scan.
 *  Quote-aware, and quotes reset inside $( ... ), so heredocs in commit-message substitutions are found. */
const splitHeredocs = (src) => {
  const scripts = [];
  const stack = [{ quote: null, depth: 0 }];
  let out = '';
  let lineStart = 0;
  let pending = [];
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const ctx = stack[stack.length - 1];
    if (ctx.quote === "'" || ctx.quote === "$'") {
      out += ch;
      if (ctx.quote === "$'" && ch === '\\' && i + 1 < src.length) out += src[++i];
      else if (ch === "'") ctx.quote = null;
      continue;
    }
    if (ctx.quote === '"') {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) out += src[++i];
      else if (ch === '"') ctx.quote = null;
      else if (ch === '$' && src[i + 1] === '(') {
        out += src[++i];
        stack.push({ quote: null, depth: 1 });
      }
      continue;
    }
    if (ch === '\\' && i + 1 < src.length) {
      out += ch + src[++i];
    } else if (ch === "'" || ch === '"') {
      ctx.quote = ch === "'" && src[i - 1] === '$' ? "$'" : ch; // $'...' (ANSI-C) allows \' inside
      out += ch;
    } else if (ch === '#' && (i === 0 || /[\s;&|(]/.test(src[i - 1]))) {
      while (i + 1 < src.length && src[i + 1] !== '\n') i++;
    } else if (ch === '(') {
      ctx.depth++;
      out += ch;
    } else if (ch === ')') {
      ctx.depth--;
      if (ctx.depth <= 0 && stack.length > 1) stack.pop();
      out += ch;
    } else if (ch === '<' && src.startsWith('<<<', i)) {
      out += '<<<';
      i += 2;
    } else if (ch === '<' && HEREDOC_OP.test(src.slice(i, i + 200))) {
      const m = src.slice(i, i + 200).match(HEREDOC_OP);
      pending.push(m[3]);
      out += '<<';
      i += m[0].length - 1;
    } else if (ch === '\n' && pending.length) {
      const line = out.slice(lineStart);
      const { bodies, next, complete } = readHeredocBodies(src, i, pending);
      pending = [];
      out += '\n';
      lineStart = out.length;
      // No terminator: keep scanning the remaining lines as commands (may ask needlessly, never hides one).
      if (complete) {
        if (SHELL_WORD.test(line)) scripts.push(...bodies);
        i = next;
      }
    } else {
      out += ch;
      if (ch === '\n') lineStart = out.length;
    }
  }
  return { text: out, scripts };
};

/** Split into segments of unquoted tokens; collect $(...) and backtick bodies as nested scripts. */
const tokenize = (src, shell) => {
  const bash = shell === 'bash';
  const escape = bash ? '\\' : '`';
  const segments = [];
  const subs = [];
  let tokens = [];
  let cur = '';
  let inToken = false;
  let quote = null;
  let sep = null;
  const endToken = () => {
    if (inToken) tokens.push(cur);
    cur = '';
    inToken = false;
  };
  const endSegment = (nextSep) => {
    endToken();
    if (tokens.length) segments.push({ tokens, sep });
    tokens = [];
    sep = nextSep;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote !== "'" && quote !== "$'" && ch === '$' && src[i + 1] === '(') {
      const close = closingParen(src, i + 1);
      if (close > 0) {
        subs.push(src.slice(i + 2, close));
        cur += '$()';
        inToken = true;
        i = close;
        continue;
      }
    }
    if (bash && quote !== "'" && quote !== "$'" && ch === '`') {
      const close = src.indexOf('`', i + 1);
      if (close > 0) {
        subs.push(src.slice(i + 1, close));
        i = close;
        inToken = true;
        continue;
      }
    }
    if (quote === "$'") {
      if (ch === '\\' && i + 1 < src.length) cur += src[++i];
      else if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === escape && quote === '"' && i + 1 < src.length) cur += src[++i];
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = bash && ch === "'" && src[i - 1] === '$' ? "$'" : ch;
      inToken = true;
    } else if (ch === escape && i + 1 < src.length) {
      const next = src[++i];
      if (next === '\n' || next === '\r') endToken(); // line continuation
      else {
        cur += next;
        inToken = true;
      }
    } else if (ch === '|' && src[i + 1] !== '|') {
      endSegment('|');
    } else if (';&|\n\r(){}'.includes(ch)) {
      endSegment(null);
    } else if (ch === ' ' || ch === '\t') {
      endToken();
    } else {
      cur += ch;
      inToken = true;
    }
  }
  endSegment(null);
  return { segments, subs };
};

const firstPositional = (args, valueOpts) => {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (valueOpts.has(a)) i++;
    else if (!a.startsWith('-')) return a;
  }
  return null;
};
const gitSubcommand = (args) => firstPositional(args, GIT_VALUE_OPTS);

// `vercel` with no subcommand, or with a path, deploys. These subcommands do not (promote/redeploy/rollback do).
const VERCEL_SAFE = new Set([
  'alias', 'api', 'bisect', 'blob', 'build', 'cache', 'certs', 'curl', 'dev', 'dns', 'domains', 'env', 'flags',
  'git', 'help', 'init', 'inspect', 'install', 'integration', 'link', 'list', 'login', 'logout', 'logs', 'ls',
  'mcp', 'microfrontends', 'open', 'project', 'projects', 'pull', 'remove', 'rm', 'switch', 'target', 'teams',
  'telemetry', 'whoami',
]);
const VERCEL_VALUE_OPTS = new Set([
  '-t', '--token', '-S', '--scope', '-T', '--team', '--cwd', '-A', '--local-config', '-Q', '--global-config',
]);

/** Return the guarded command name if this argv matches, else null. */
const matchArgv = (cmd, args) => {
  const pos = positionals(args);
  switch (cmd) {
    case 'git':
      return gitSubcommand(args) === 'push' ? 'git push' : null;
    case 'gh':
      if (hasSeq(pos, ['pr', 'merge'])) return 'gh pr merge';
      if (hasSeq(pos, ['release', 'create'])) return 'gh release create';
      return null;
    case 'vercel': {
      if (args.some((a) => ['-h', '--help', '-v', '--version'].includes(a))) return null;
      const sub = firstPositional(args, VERCEL_VALUE_OPTS);
      if (sub !== null && VERCEL_SAFE.has(sub)) return null;
      if (args.some((a) => a === '--prod' || a.startsWith('--prod='))) return 'vercel --prod';
      return `vercel ${sub ?? ''}`.trim() + ' (deploys)';
    }
    case 'railway': {
      const hit = ['up', 'deploy', 'redeploy'].find((w) => pos.includes(w));
      return hit ? `railway ${hit}` : null;
    }
    case 'supabase': {
      const remote = args.some((a) => a.startsWith('--linked') || a.startsWith('--db-url'));
      if (hasSeq(pos, ['db', 'push'])) return 'supabase db push';
      if (hasSeq(pos, ['db', 'reset']) && remote) return 'supabase db reset (remote)';
      if (hasSeq(pos, ['functions', 'deploy'])) return 'supabase functions deploy';
      if (hasSeq(pos, ['secrets', 'set'])) return 'supabase secrets set';
      return null;
    }
    case 'eas': {
      const hit = ['build', 'submit', 'update'].find((w) => pos.includes(w));
      return hit ? `eas ${hit}` : null;
    }
    default:
      return null;
  }
};

/** Index of a runner's subcommand (first positional after options), or -1. */
const runnerSubcommand = (seg, from) => {
  for (let i = from; i < seg.length; i++) {
    if (RUNNER_VALUE_OPTS.has(seg[i])) i++;
    else if (!seg[i].startsWith('-')) return i;
  }
  return -1;
};

const findGuarded = (command, shell, depth = 0) => {
  if (depth > MAX_DEPTH) return 'a deeply nested shell command (not inspected)';
  const { text, scripts } = shell === 'bash' ? splitHeredocs(command) : { text: command, scripts: [] };
  const { segments, subs } = tokenize(text, shell);
  for (const nested of [...scripts, ...subs]) {
    const hit = findGuarded(nested, shell, depth + 1);
    if (hit) return hit;
  }
  for (let s = 0; s < segments.length; s++) {
    const hit = matchSegment(segments[s].tokens, segments[s].sep === '|' ? segments[s - 1] : null, shell, depth);
    if (hit) return hit;
  }
  return null;
};

const matchSegment = (seg, pipedFrom, shell, depth) => {
  let i = 0;
  for (;;) {
    while (i < seg.length && (KEYWORDS.has(seg[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i]))) i++;
    if (i >= seg.length) return null;
    const name = baseName(seg[i]);
    if (WRAPPERS.has(name)) {
      const next = seg.findIndex((t, j) => j > i && isKnownCommand(t));
      if (next < 0) return null;
      i = next;
      continue;
    }
    if (PUBLISHERS.has(name)) {
      const sub = runnerSubcommand(seg, i + 1);
      if (sub < 0) return null;
      const word = seg[sub];
      if (word === 'publish' || (word === 'npm' && seg[runnerSubcommand(seg, sub + 1)] === 'publish')) {
        return `${name} publish`;
      }
      if (RUNNER_SUBCOMMANDS.has(word) || (name !== 'npm' && GUARDED_CLIS.has(baseName(word)))) {
        const next = seg.findIndex((t, j) => j >= sub && t !== word && isKnownCommand(t));
        const direct = GUARDED_CLIS.has(baseName(word)) ? sub : next;
        if (direct < 0) return null;
        i = direct;
        continue;
      }
      return null;
    }
    break;
  }
  const cmd = baseName(seg[i]);
  const args = seg.slice(i + 1);
  if (EVALS.has(cmd)) return findGuarded(args.join(' '), shell, depth + 1);
  if (START_PROCESS.has(cmd)) {
    const valueOf = (names) => {
      const k = args.findIndex((a) => names.includes(a.toLowerCase()));
      return k >= 0 ? args[k + 1] : undefined;
    };
    const file = valueOf(['-filepath']) ?? positionals(args)[0];
    const argList = valueOf(['-argumentlist', '-args']) ?? '';
    return file ? findGuarded(`${file} ${argList.replace(/,/g, ' ')}`, shell, depth + 1) : null;
  }
  if (SHELLS.has(cmd)) {
    const flag = args.findIndex((a) => /^(-[a-z]*c|-command|\/c)$/i.test(a));
    if (flag >= 0) return findGuarded(args.slice(flag + 1).join(' '), shell, depth + 1);
    const here = args.indexOf('<<<');
    if (here >= 0 && args[here + 1]) return findGuarded(args[here + 1], shell, depth + 1);
    // A shell reading stdin from `echo ... |` or `printf ... |` runs that text.
    if (pipedFrom && ['echo', 'printf'].includes(baseName(pipedFrom.tokens[0] ?? ''))) {
      return findGuarded(pipedFrom.tokens.slice(1).join(' '), shell, depth + 1);
    }
    return null;
  }
  return matchArgv(cmd, args);
};

runHook(() => {
  if (guardIsOff()) return;
  const input = readInput();
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return;
  const toolInput = input.tool_input;
  if (toolInput === null || typeof toolInput !== 'object') failOpen('missing tool_input');
  if (typeof toolInput.command !== 'string') failOpen('tool_input.command is not a string');

  const hit = findGuarded(toolInput.command, input.tool_name === 'Bash' ? 'bash' : 'powershell');
  if (!hit) return;

  if (isSubagent(input)) {
    const who = crewAgent(input) ?? 'subagent';
    decide(
      'deny',
      `kitchen-crew: ${who} may not run \`${hit}\`. Do not retry or work around this. ` +
        'Stop and report back to the main session with what you wanted to run and why; the user decides.',
    );
  }
  decide(
    'ask',
    `kitchen-crew: \`${hit}\` pushes, merges, deploys, or publishes. Run it only if you asked for this. ` +
      '(Set KITCHEN_CREW_GUARD=off to disable this check.)',
  );
});
