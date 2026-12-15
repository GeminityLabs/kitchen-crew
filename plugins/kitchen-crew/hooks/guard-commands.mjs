// PreToolUse hook (Bash, PowerShell): deny push/merge/release/deploy/publish for subagents, ask in the main session.
import fs from 'node:fs';
import path from 'node:path';
import { crewAgent, decide, failOpen, guardIsOff, isSubagent, readInput, runHook } from './lib.mjs';

const GUARDED_CLIS = new Set(['git', 'gh', 'vercel', 'railway', 'supabase', 'eas']);
const PUBLISHERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const TASK_RUNNERS = new Set(['turbo', 'nx', 'make']);
const SCRIPT_RUNNERS = new Set(['node', 'deno', 'tsx', 'ts-node', 'python', 'python3', 'ruby']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'cmd']);
const POSIX_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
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
// Outside npm, -w / --workspace are plain switches.
const NO_W_VALUE_OPTS = new Set([...RUNNER_VALUE_OPTS].filter((o) => o !== '-w' && o !== '--workspace'));
const runnerValueOpts = (name) => (name === 'npm' ? RUNNER_VALUE_OPTS : NO_W_VALUE_OPTS);
const DIR_OPTS = new Set(['--prefix', '-C', '--dir', '--cwd']);
const FILTER_OPTS = new Set(['--filter', '-F', '-w', '--workspace']);
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);
const GH_VALUE_OPTS = new Set(['-R', '--repo', '--hostname']);
const GH_API_VALUE_OPTS = new Set([
  '-X', '--method', '-f', '--raw-field', '-F', '--field', '--input',
  '-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '--hostname', '-p', '--preview',
]);
const TURBO_VALUE_OPTS = new Set([
  '-F', '--filter', '--cwd', '--concurrency', '--output-logs', '--cache-dir', '--env-mode',
  '--framework-inference', '--token', '--team', '--api', '--ui', '--log-order', '--log-prefix', '--root-turbo-json',
]);
const TURBO_NON_TASKS = new Set([
  'login', 'logout', 'link', 'unlink', 'bin', 'prune', 'telemetry', 'daemon',
  'gen', 'generate', 'info', 'ls', 'scan', 'boundaries', 'watch', 'help',
]);
const NX_VALUE_OPTS = new Set([
  '-c', '--configuration', '--projects', '--runner', '--output-style',
  '-t', '--target', '--targets', '--exclude', '--base', '--head', '--files', '--parallel',
]);
const NX_NON_TARGETS = new Set([
  'init', 'graph', 'dep-graph', 'show', 'list', 'report', 'reset', 'repair',
  'daemon', 'migrate', 'format', 'workspace-lint', 'help', 'connect',
]);
const MAKE_VALUE_OPTS = new Set([
  '-C', '--directory', '-f', '--file', '--makefile', '-I', '--include-dir',
  '-o', '--old-file', '--assume-old', '-W', '--what-if', '--new-file', '--assume-new',
]);
const SCRIPT_RUNNER_VALUE_OPTS = new Set([
  '-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--conditions', '-C', '-m',
]);
const SCRIPT_RUNNER_INLINE_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c']);
const NPM_DIRECT_SCRIPTS = new Set(['start', 'test', 't', 'tst', 'stop', 'restart']);
const PNPM_BUILTINS = new Set([
  'add', 'install', 'i', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade',
  'link', 'ln', 'unlink', 'import', 'rebuild', 'rb', 'prune', 'fetch', 'patch', 'patch-commit',
  'patch-remove', 'dedupe', 'list', 'ls', 'why', 'outdated', 'audit', 'licenses', 'pack',
  'create', 'init', 'config', 'env', 'store', 'root', 'bin', 'server', 'setup', 'doctor',
  'help', 'version', 'self-update', 'cache', 'cat-file', 'cat-index', 'find-hash',
  'approve-builds', 'ignored-builds', 'completion', 'login', 'logout', 'whoami', 'token',
  'owner', 'access', 'dist-tag', 'deprecate', 'unpublish', 'star', 'unstar', 'stars', 'team',
  'profile', 'ping', 'search', 'view', 'info', 'show',
]);
const YARN_BUILTINS = new Set([
  'add', 'install', 'i', 'remove', 'rm', 'up', 'upgrade', 'upgrade-interactive', 'info', 'init',
  'link', 'unlink', 'list', 'ls', 'why', 'outdated', 'audit', 'licenses', 'pack', 'create',
  'config', 'cache', 'workspaces', 'set', 'plugin', 'npm', 'node', 'constraints', 'dedupe',
  'explain', 'rebuild', 'stage', 'unplug', 'help', 'version', 'versions', 'check', 'autoclean',
  'generate-lock-entry', 'global', 'import', 'login', 'logout', 'owner', 'tag', 'team',
  'whoami', 'bin', 'policies',
]);
const BUN_BUILTINS = new Set([
  'add', 'install', 'i', 'remove', 'rm', 'update', 'upgrade', 'link', 'unlink', 'pm',
  'create', 'init', 'test', 'build', 'dev', 'repl', 'audit', 'outdated', 'pack', 'help', 'info',
]);
const NAME_CHECK_WORDS = new Set(['deploy', 'release', 'publish', 'ship', 'promote']);
const SHELL_SCRIPT_EXTS = /\.(sh|bash|zsh|dash|ksh)$/i;
const DIRECT_SCRIPT_EXTS = /\.(sh|bash|zsh|dash|ksh|ps1|cmd|bat)$/i;
const GRAPHQL_MUTATIONS = /\b(mergePullRequest|enablePullRequestAutoMerge|createRelease)\b/;
const ALIASES = { 'eas-cli': 'eas', 'invoke-expression': 'invoke-expression' };
const MAX_DEPTH = 6;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_WORKSPACE_DIRS = 500;
const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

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
  return (
    GUARDED_CLIS.has(b) ||
    PUBLISHERS.has(b) ||
    SHELLS.has(b) ||
    EVALS.has(b) ||
    TASK_RUNNERS.has(b) ||
    SCRIPT_RUNNERS.has(b)
  );
};
const looksLikeScriptToken = (t) =>
  !t.startsWith('-') && (t.includes('/') || t.includes('\\') || DIRECT_SCRIPT_EXTS.test(t));
const nameCheck = (name) =>
  String(name)
    .toLowerCase()
    .split(/[:\-_./\\]+/)
    .some((p) => NAME_CHECK_WORDS.has(p));
const positionals = (args) => args.filter((a) => !a.startsWith('-'));
const hasSeq = (list, seq) => list.some((_, i) => seq.every((w, j) => list[i + j] === w));
const slash = (p) => p.replace(/\\/g, '/');
const isPosixOrDriveAbs = (p) => p.startsWith('/') || /^[A-Za-z]:\//.test(p);

const normalizeForCompare = (p) => {
  const n = path.posix.normalize(slash(p)).replace(/\/+$/, '');
  return CASE_INSENSITIVE || /^[A-Za-z]:\//.test(n) ? n.toLowerCase() : n;
};

const toPosixResolved = (token, baseDir) => {
  const raw = slash(token);
  if (isPosixOrDriveAbs(raw) || !baseDir) return path.posix.normalize(raw);
  return path.posix.normalize(`${slash(baseDir).replace(/\/+$/, '')}/${raw}`);
};

const isInsideProject = (resolvedPosix, fsPath, ctx) => {
  if (!ctx.projectRoot) return false;
  const baseNorm = normalizeForCompare(ctx.projectRoot);
  const targetNorm = normalizeForCompare(resolvedPosix);
  if (targetNorm !== baseNorm && !targetNorm.startsWith(`${baseNorm}/`)) return false;
  try {
    const realBase = normalizeForCompare(fs.realpathSync(ctx.projectRoot));
    const realTarget = normalizeForCompare(fs.realpathSync(fsPath));
    return realTarget === realBase || realTarget.startsWith(`${realBase}/`);
  } catch {
    return true;
  }
};

const fileExists = (filePath) => {
  try {
    fs.statSync(filePath);
    return true;
  } catch {
    return false;
  }
};

const readFileLimited = (filePath, ctx) => {
  if (ctx.textCache.has(filePath)) return ctx.textCache.get(filePath);
  let text = null;
  try {
    const st = fs.statSync(filePath);
    if (st.isFile() && st.size <= MAX_FILE_BYTES) {
      text = fs.readFileSync(filePath, 'utf8');
    }
  } catch {
    text = null;
  }
  ctx.textCache.set(filePath, text);
  return text;
};

const readJsonLimited = (filePath, ctx) => {
  if (ctx.jsonCache.has(filePath)) return ctx.jsonCache.get(filePath);
  let data = null;
  const text = readFileLimited(filePath, ctx);
  if (text !== null) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
    } catch {
      data = null;
    }
  }
  ctx.jsonCache.set(filePath, data);
  return data;
};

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
    } else if (ch === '{' && /^\{(owner|repo|branch)\}/.test(src.slice(i))) {
      const end = src.indexOf('}', i); // gh api placeholder, not a block
      cur += src.slice(i, end + 1);
      i = end;
      inToken = true;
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
    if (a === '--') break;
    if (valueOpts.has(a)) i++;
    else if (!a.startsWith('-')) return a;
  }
  return null;
};
const gitSubcommand = (args) => firstPositional(args, GIT_VALUE_OPTS);

const splitBeforeDoubleDash = (args) => {
  const idx = args.indexOf('--');
  return idx >= 0 ? args.slice(0, idx) : args;
};

const parseCliArgs = (args, valueOpts) => {
  const pos = [];
  const opts = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') break;
    if (a.startsWith('-')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        opts.push([a.slice(0, eq), a.slice(eq + 1)]);
      } else if (valueOpts.has(a) && i + 1 < args.length) {
        opts.push([a, args[++i]]);
      } else {
        opts.push([a, null]);
      }
    } else {
      pos.push(a);
    }
  }
  return { pos, opts };
};

const parsePnpmWorkspaceYaml = (text) => {
  const patterns = [];
  let inPackages = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trimEnd();
    if (!line.trim()) continue;
    if (/^packages\s*:/.test(line)) {
      inPackages = true;
      continue;
    }
    if (inPackages) {
      if (/^[^\s-]/.test(line)) break;
      const m = line.match(/^\s*-\s*(.+)$/);
      if (m) {
        let pat = m[1].trim();
        if ((pat.startsWith("'") && pat.endsWith("'")) || (pat.startsWith('"') && pat.endsWith('"'))) {
          pat = pat.slice(1, -1);
        }
        if (pat) patterns.push(pat);
      }
    }
  }
  return patterns;
};

const globSegToRegex = (seg) =>
  new RegExp('^' + seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');

const globPatternToRegex = (pat) => {
  const norm = slash(pat).replace(/^\.\//, '').replace(/\/+$/, '');
  const re = norm
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${re}$`);
};

const expandGlobDirs = (wsRoot, pattern) => {
  const norm = slash(pattern).replace(/^\.\//, '').replace(/\/+$/, '');
  if (!norm) return [wsRoot];
  const segs = norm.split('/').filter(Boolean);
  let visitedDirs = 0;

  const walk = (dir, idx, out) => {
    if (visitedDirs > MAX_WORKSPACE_DIRS) return;
    if (idx === segs.length) {
      out.push(dir);
      return;
    }
    const seg = segs[idx];
    if (seg === '**') {
      walk(dir, idx + 1, out);
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue;
        visitedDirs++;
        walk(path.join(dir, e.name), idx, out);
      }
      return;
    }
    if (!seg.includes('*') && !seg.includes('?')) {
      const next = path.join(dir, seg);
      try {
        if (fs.statSync(next).isDirectory()) {
          visitedDirs++;
          walk(next, idx + 1, out);
        }
      } catch {
        // missing dir
      }
      return;
    }
    const re = globSegToRegex(seg);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue;
      if (e.name.startsWith('.') && !seg.startsWith('.')) continue;
      if (re.test(e.name)) {
        visitedDirs++;
        walk(path.join(dir, e.name), idx + 1, out);
      }
    }
  };

  const out = [];
  walk(wsRoot, 0, out);
  return out;
};

const getWorkspaceConfig = (startDir, ctx) => {
  const candidates = [startDir, ctx.projectRoot].filter((d, i, arr) => d && arr.indexOf(d) === i);
  for (const root of candidates) {
    const yamlText = readFileLimited(path.join(root, 'pnpm-workspace.yaml'), ctx);
    if (yamlText !== null) {
      return { wsRoot: root, patterns: parsePnpmWorkspaceYaml(yamlText) };
    }
    const pkg = readJsonLimited(path.join(root, 'package.json'), ctx);
    if (pkg) {
      const ws = Array.isArray(pkg.workspaces)
        ? pkg.workspaces
        : pkg.workspaces && typeof pkg.workspaces === 'object' && Array.isArray(pkg.workspaces.packages)
          ? pkg.workspaces.packages
          : null;
      if (ws) return { wsRoot: root, patterns: ws.filter((p) => typeof p === 'string') };
    }
  }
  return null;
};

const findWorkspacePackages = (startDir, ctx) => {
  const key = startDir || '';
  if (ctx.wsCache.has(key)) return ctx.wsCache.get(key);
  const cfg = getWorkspaceConfig(startDir, ctx);
  if (!cfg) {
    ctx.wsCache.set(key, []);
    return [];
  }
  const positives = [];
  const negatives = [];
  for (const raw of cfg.patterns) {
    const p = raw.trim();
    if (!p) continue;
    if (p.startsWith('!')) negatives.push(globPatternToRegex(p.slice(1)));
    else positives.push(p);
  }
  const seen = new Set();
  const pkgs = [];
  for (const pat of positives) {
    for (const dir of expandGlobDirs(cfg.wsRoot, pat)) {
      const norm = normalizeForCompare(dir);
      if (seen.has(norm)) continue;
      seen.add(norm);
      const relDir = slash(path.relative(cfg.wsRoot, dir));
      if (negatives.some((re) => re.test(relDir))) continue;
      const pkgPath = path.join(dir, 'package.json');
      if (!fileExists(pkgPath)) continue;
      const pkg = readJsonLimited(pkgPath, ctx);
      pkgs.push({
        dir,
        relDir,
        name: typeof pkg?.name === 'string' ? pkg.name : null,
        unreadable: pkg === null,
      });
    }
  }
  ctx.wsCache.set(key, pkgs);
  return pkgs;
};

const cleanFilter = (raw) => {
  let f = raw.trim();
  if (f.startsWith('{') && f.endsWith('}')) f = f.slice(1, -1);
  f = f.replace(/^\.{3}/, '').replace(/\.{3}$/, '');
  return slash(f).replace(/^\.\//, '').replace(/\/+$/, '');
};

const filterWorkspacePackages = (packages, filters) => {
  const matched = new Set();
  for (const raw of filters) {
    const f = cleanFilter(raw);
    if (!f) continue;
    if (f.includes('*')) {
      const re = new RegExp('^' + f.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
      for (const p of packages) {
        if ((p.name && re.test(p.name)) || re.test(p.relDir)) matched.add(p);
      }
      continue;
    }
    const exact = packages.filter((p) => p.name === f || p.relDir === f);
    if (exact.length) {
      for (const p of exact) matched.add(p);
    } else {
      for (const p of packages) {
        if (path.posix.basename(p.relDir) === f) matched.add(p);
      }
    }
  }
  return [...matched];
};

const resolveSinglePackageDir = (dirOpt, baseDir, ctx) => {
  const anchor = baseDir || ctx.projectRoot;
  if (dirOpt) return anchor ? path.resolve(anchor, dirOpt) : dirOpt;
  if (baseDir && fileExists(path.join(baseDir, 'package.json'))) return baseDir;
  if (ctx.projectRoot && fileExists(path.join(ctx.projectRoot, 'package.json'))) return ctx.projectRoot;
  return null;
};

const findPnpmRoot = (baseDir, ctx) => {
  let dir = baseDir || ctx.projectRoot;
  while (dir) {
    if (fileExists(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return ctx.projectRoot || null;
};

const resolveScriptInDir = (pkgDir, scriptName, depth, visited, ctx) => {
  const pkg = readJsonLimited(path.join(pkgDir, 'package.json'), ctx);
  if (!pkg) return { resolved: false, unreadable: true, hit: null };
  if (pkg.scripts === undefined) return { resolved: false, unreadable: false, hit: null };
  if (typeof pkg.scripts !== 'object' || pkg.scripts === null || Array.isArray(pkg.scripts)) {
    return { resolved: false, unreadable: true, hit: null };
  }
  const body = pkg.scripts[scriptName];
  if (typeof body !== 'string') return { resolved: false, unreadable: false, hit: null };

  const key = `${pkgDir}\0${scriptName}`;
  if (visited.has(key)) return { resolved: true, unreadable: false, hit: null };
  const nextVisited = new Set(visited);
  nextVisited.add(key);

  for (const phase of [`pre${scriptName}`, scriptName, `post${scriptName}`]) {
    const s = pkg.scripts[phase];
    if (typeof s !== 'string') continue;
    const phaseKey = `${pkgDir}\0${phase}`;
    if (phase !== scriptName) {
      if (nextVisited.has(phaseKey)) continue;
      nextVisited.add(phaseKey);
    }
    const hit = findGuarded(s, 'bash', depth + 1, pkgDir, nextVisited, ctx);
    if (hit) return { resolved: true, unreadable: false, hit };
  }
  return { resolved: true, unreadable: false, hit: null };
};

const readProjectFile = (filePath, baseDir, ctx) => {
  const anchor = baseDir || ctx.projectRoot;
  const resolvedPosix = toPosixResolved(filePath, anchor);
  const resolvedFs = anchor ? path.resolve(anchor, filePath) : path.resolve(filePath);
  return isInsideProject(resolvedPosix, resolvedFs, ctx) ? readFileLimited(resolvedFs, ctx) : null;
};

const resolveScriptAcrossDirs = (dirs, scriptName, depth, visited, ctx) => {
  let resolvedCount = 0;
  let hadUnreadable = false;
  for (const entry of dirs) {
    if (entry.unreadable) {
      hadUnreadable = true;
      continue;
    }
    const res = resolveScriptInDir(entry.dir, scriptName, depth, visited, ctx);
    if (res.hit) return { hit: res.hit, resolvedCount, hadUnreadable };
    if (res.unreadable) hadUnreadable = true;
    if (res.resolved) resolvedCount++;
  }
  return { hit: null, resolvedCount, hadUnreadable };
};

const resolvePackageScript = (scriptName, { dirOpt, filters, recursive }, depth, baseDir, visited, ctx) => {
  if (filters.length > 0 || recursive) {
    const anchor = dirOpt ? path.resolve(baseDir || ctx.projectRoot || '.', dirOpt) : baseDir || ctx.projectRoot;
    const pkgs = anchor ? findWorkspacePackages(anchor, ctx) : [];
    const targets = recursive ? pkgs : filterWorkspacePackages(pkgs, filters);
    if (targets.length > 0) {
      const { hit, resolvedCount, hadUnreadable } = resolveScriptAcrossDirs(targets, scriptName, depth, visited, ctx);
      if (hit) return hit;
      if (resolvedCount > 0 && !hadUnreadable) return null;
    }
    return nameCheck(scriptName) ? `${scriptName} (script)` : null;
  }

  const pkgDir = resolveSinglePackageDir(dirOpt, baseDir, ctx);
  if (pkgDir) {
    const res = resolveScriptInDir(pkgDir, scriptName, depth, visited, ctx);
    if (res.hit) return res.hit;
    if (res.resolved) return null;
  }
  return nameCheck(scriptName) ? `${scriptName} (script)` : null;
};

const inspectScriptFile = (token, { allowShellScan, forceShell = false }, depth, baseDir, visited, ctx) => {
  const anchor = baseDir || ctx.projectRoot;
  const resolvedPosix = toPosixResolved(token, anchor);
  const resolvedFs = anchor ? path.resolve(anchor, token) : path.resolve(token);
  const inside = isInsideProject(resolvedPosix, resolvedFs, ctx);

  if (allowShellScan && inside && (forceShell || SHELL_SCRIPT_EXTS.test(token) || !path.posix.extname(slash(token)))) {
    const text = readFileLimited(resolvedFs, ctx);
    if (text !== null) {
      const key = `file\0${normalizeForCompare(resolvedPosix)}`;
      if (visited.has(key)) return null;
      const nextVisited = new Set(visited);
      nextVisited.add(key);
      return findGuarded(text, 'bash', depth + 1, baseDir, nextVisited, ctx);
    }
  }

  const nameToCheck = path.posix.basename(slash(token));
  return nameCheck(nameToCheck) ? `${nameToCheck} (script)` : null;
};

const matchGhApi = (apiArgs, baseDir, ctx) => {
  let method = null;
  let hasBodyField = false;
  const queries = [];
  let inputFile = null;
  let endpoint = null;

  for (let i = 0; i < apiArgs.length; i++) {
    const a = apiArgs[i];
    if (a === '--') {
      if (!endpoint && i + 1 < apiArgs.length) endpoint = apiArgs[i + 1];
      break;
    }
    if (a.startsWith('-')) {
      let flag = a;
      let val = null;
      const eq = a.indexOf('=');
      if (eq > 0) {
        flag = a.slice(0, eq);
        val = a.slice(eq + 1);
      } else if (/^-[XfqFtpH][^\s=]/.test(a)) {
        flag = a.slice(0, 2);
        val = a.slice(2);
      } else if (GH_API_VALUE_OPTS.has(a) && i + 1 < apiArgs.length) {
        val = apiArgs[++i];
      }

      if ((flag === '-X' || flag === '--method') && val) {
        method = val.toUpperCase();
      } else if (flag === '-f' || flag === '--raw-field' || flag === '-F' || flag === '--field') {
        hasBodyField = true;
        if (val && val.startsWith('query=')) {
          const qVal = val.slice('query='.length);
          if ((flag === '-F' || flag === '--field') && qVal.startsWith('@')) {
            const text = readProjectFile(qVal.slice(1), baseDir, ctx);
            if (text !== null) queries.push(text);
          } else {
            queries.push(qVal);
          }
        }
      } else if (flag === '--input') {
        hasBodyField = true;
        if (val && val !== '-') inputFile = val;
      }
    } else if (!endpoint) {
      endpoint = a;
    }
  }

  if (!endpoint) return null;
  const effectiveMethod = method ?? (hasBodyField ? 'POST' : 'GET');
  const ep = endpoint.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');

  if (effectiveMethod === 'PUT' && /(?:^|\/)pulls\/\d+\/merge$/i.test(ep)) {
    return 'gh api PUT /pulls/<n>/merge';
  }
  const postMatch = ep.match(/(?:^|\/)(merges|releases)$/i);
  if (effectiveMethod === 'POST' && postMatch) {
    return `gh api POST /${postMatch[1].toLowerCase()}`;
  }
  if (ep.toLowerCase() === 'graphql' && effectiveMethod === 'POST') {
    if (inputFile) {
      const text = readProjectFile(inputFile, baseDir, ctx);
      if (text !== null) queries.push(text);
    }
    if (queries.some((q) => GRAPHQL_MUTATIONS.test(q))) {
      return 'gh api graphql (merge/release mutation)';
    }
  }
  return null;
};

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
const matchArgv = (cmd, args, baseDir, ctx) => {
  const pos = positionals(args);
  switch (cmd) {
    case 'git':
      return gitSubcommand(args) === 'push' ? 'git push' : null;
    case 'gh': {
      const sub = firstPositional(args, GH_VALUE_OPTS);
      if (sub === 'api') {
        const apiIdx = args.indexOf('api');
        return matchGhApi(args.slice(apiIdx + 1), baseDir, ctx);
      }
      if (hasSeq(pos, ['pr', 'merge'])) return 'gh pr merge';
      if (hasSeq(pos, ['release', 'create'])) return 'gh release create';
      return null;
    }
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

const matchTaskRunner = (cmd, args, depth, baseDir, visited, ctx) => {
  if (cmd === 'turbo') {
    const { pos, opts } = parseCliArgs(args, TURBO_VALUE_OPTS);
    if (pos.length === 0) return null;
    if (pos[0] !== 'run' && TURBO_NON_TASKS.has(pos[0])) return null;
    const tasks = pos[0] === 'run' ? pos.slice(1) : pos;
    if (tasks.length === 0) return null;

    let cwdOpt = null;
    const filters = [];
    for (const [flag, val] of opts) {
      if (flag === '--cwd' && val) cwdOpt = val;
      if ((flag === '-F' || flag === '--filter') && val) filters.push(val);
    }
    const anchor = cwdOpt ? path.resolve(baseDir || ctx.projectRoot || '.', cwdOpt) : baseDir || ctx.projectRoot;

    const pkgs = anchor ? findWorkspacePackages(anchor, ctx) : [];
    const wsTargets = filters.length > 0 ? filterWorkspacePackages(pkgs, filters) : pkgs;
    const rootDir = filters.length === 0 ? resolveSinglePackageDir(cwdOpt, baseDir, ctx) : null;
    const dirs = [...(rootDir ? [{ dir: rootDir, unreadable: false }] : []), ...wsTargets];

    for (const task of tasks) {
      const { hit, resolvedCount, hadUnreadable } = resolveScriptAcrossDirs(dirs, task, depth, visited, ctx);
      if (hit) return hit;
      if ((resolvedCount === 0 || hadUnreadable) && nameCheck(task)) return `turbo ${task}`;
    }
    return null;
  }

  if (cmd === 'nx') {
    const { pos, opts } = parseCliArgs(args, NX_VALUE_OPTS);
    if (pos.length === 0) return null;
    if (pos[0] === 'run') {
      const spec = pos[1] ?? '';
      const target = spec.includes(':') ? spec.split(':')[1] : spec;
      return nameCheck(target) ? `nx run ${spec}` : null;
    }
    if (pos[0] === 'run-many' || pos[0] === 'affected') {
      for (const [flag, val] of opts) {
        if ((flag === '-t' || flag === '--target' || flag === '--targets') && val) {
          for (const t of val.split(',')) {
            if (nameCheck(t)) return `nx ${t}`;
          }
        }
      }
      return null;
    }
    const target = pos[0];
    if (NX_NON_TARGETS.has(target)) return null;
    return nameCheck(target) ? `nx ${target}` : null;
  }

  if (cmd === 'make') {
    const own = splitBeforeDoubleDash(args);
    for (let i = 0; i < own.length; i++) {
      const a = own[i];
      if (a.startsWith('-')) {
        if (MAKE_VALUE_OPTS.has(a)) i++;
        else if ((a === '-j' || a === '--jobs' || a === '-l' || a === '--load-average') && /^\d+(\.\d+)?$/.test(own[i + 1] ?? '')) i++;
        continue;
      }
      if (a.includes('=')) continue; // variable assignment like ENV=prod
      if (nameCheck(a)) return `make ${a}`;
    }
    return null;
  }

  return null;
};

/** Index of a runner's subcommand (first positional after options), or -1. */
const runnerSubcommand = (seg, from, valueOpts) => {
  for (let i = from; i < seg.length; i++) {
    if (seg[i] === '--') break;
    if (valueOpts.has(seg[i])) i++;
    else if (!seg[i].startsWith('-')) return i;
  }
  return -1;
};

const findGuarded = (command, shell, depth = 0, baseDir = '', visited = new Set(), ctx = { projectRoot: '', cwd: '', textCache: new Map(), jsonCache: new Map(), wsCache: new Map() }) => {
  if (depth > MAX_DEPTH) return 'a deeply nested shell command (not inspected)';
  const { text, scripts } = shell === 'bash' ? splitHeredocs(command) : { text: command, scripts: [] };
  const { segments, subs } = tokenize(text, shell);
  for (const nested of [...scripts, ...subs]) {
    const hit = findGuarded(nested, shell, depth + 1, baseDir, visited, ctx);
    if (hit) return hit;
  }
  for (let s = 0; s < segments.length; s++) {
    const hit = matchSegment(segments[s].tokens, segments[s].sep === '|' ? segments[s - 1] : null, shell, depth, baseDir, visited, ctx);
    if (hit) return hit;
  }
  return null;
};

const matchSegment = (seg, pipedFrom, shell, depth, baseDir, visited, ctx) => {
  let i = 0;
  for (;;) {
    while (i < seg.length && (KEYWORDS.has(seg[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i]))) i++;
    if (i >= seg.length) return null;
    const name = baseName(seg[i]);
    if (WRAPPERS.has(name)) {
      const next = seg.findIndex((t, j) => j > i && (isKnownCommand(t) || looksLikeScriptToken(t)));
      if (next < 0) return null;
      i = next;
      continue;
    }
    if (PUBLISHERS.has(name)) {
      const valueOpts = runnerValueOpts(name);
      const sub = runnerSubcommand(seg, i + 1, valueOpts);
      if (sub < 0) return null;
      const word = seg[sub];
      if (word === 'publish' || (word === 'npm' && seg[runnerSubcommand(seg, sub + 1, valueOpts)] === 'publish')) {
        return `${name} publish`;
      }
      if (
        RUNNER_SUBCOMMANDS.has(word) ||
        (name !== 'npm' && (GUARDED_CLIS.has(baseName(word)) || TASK_RUNNERS.has(baseName(word)) || SCRIPT_RUNNERS.has(baseName(word))))
      ) {
        const next = seg.findIndex((t, j) => j >= sub && t !== word && (isKnownCommand(t) || looksLikeScriptToken(t)));
        const direct = isKnownCommand(word) && !RUNNER_SUBCOMMANDS.has(word) ? sub : next;
        if (direct < 0) return null;
        i = direct;
        continue;
      }

      const { pos, opts } = parseCliArgs(seg.slice(i + 1), valueOpts);
      let dirOpt = null;
      const filters = [];
      let recursive = false;
      for (const [flag, val] of opts) {
        if (DIR_OPTS.has(flag) && val) dirOpt = val;
        if (FILTER_OPTS.has(flag) && val) filters.push(val);
        if (name === 'pnpm' && (flag === '-w' || flag === '--workspace-root')) dirOpt ??= findPnpmRoot(baseDir, ctx);
        if (flag === '-r' || flag === '--recursive' || flag === '-ws' || flag === '--workspaces') recursive = true;
      }

      let scriptName = null;
      if (name === 'yarn' && word === 'workspace') {
        const pkg = pos[1];
        if (!pkg) return null;
        filters.push(pkg);
        if (pos[2] === 'exec') {
          const next = seg.findIndex((t, j) => j > sub + 2 && (isKnownCommand(t) || looksLikeScriptToken(t)));
          if (next < 0) return null;
          i = next;
          continue;
        }
        scriptName = pos[2] === 'run' ? pos[3] : pos[2];
      } else if (word === 'run' || (name === 'npm' && word === 'run-script')) {
        scriptName = pos[1] ?? null;
      } else if (name === 'npm' && NPM_DIRECT_SCRIPTS.has(word)) {
        scriptName = word === 't' || word === 'tst' ? 'test' : word;
      } else if (name === 'pnpm' && !PNPM_BUILTINS.has(word)) {
        scriptName = word;
      } else if (name === 'yarn' && !YARN_BUILTINS.has(word)) {
        scriptName = word;
      } else if (name === 'bun' && !BUN_BUILTINS.has(word) && looksLikeScriptToken(word)) {
        return inspectScriptFile(word, { allowShellScan: false }, depth, baseDir, visited, ctx);
      }

      if (!scriptName) return null;
      return resolvePackageScript(scriptName, { dirOpt, filters, recursive }, depth, baseDir, visited, ctx);
    }
    break;
  }
  const rawToken = seg[i];
  const cmd = baseName(rawToken);
  const args = seg.slice(i + 1);
  if (EVALS.has(cmd)) return findGuarded(args.join(' '), shell, depth + 1, baseDir, visited, ctx);
  if (START_PROCESS.has(cmd)) {
    const valueOf = (names) => {
      const k = args.findIndex((a) => names.includes(a.toLowerCase()));
      return k >= 0 ? args[k + 1] : undefined;
    };
    const file = valueOf(['-filepath']) ?? positionals(args)[0];
    const argList = valueOf(['-argumentlist', '-args']) ?? '';
    return file ? findGuarded(`${file} ${argList.replace(/,/g, ' ')}`, shell, depth + 1, baseDir, visited, ctx) : null;
  }
  if (rawToken === '.' || cmd === 'source') {
    return args[0] ? inspectScriptFile(args[0], { allowShellScan: true, forceShell: true }, depth, baseDir, visited, ctx) : null;
  }
  if (SHELLS.has(cmd)) {
    const flag = args.findIndex((a) => /^(-[a-z]*c|-command|\/c)$/i.test(a));
    if (flag >= 0) return findGuarded(args.slice(flag + 1).join(' '), shell, depth + 1, baseDir, visited, ctx);
    const here = args.indexOf('<<<');
    if (here >= 0 && args[here + 1]) return findGuarded(args[here + 1], shell, depth + 1, baseDir, visited, ctx);
    // A shell reading stdin from `echo ... |` or `printf ... |` runs that text.
    if (pipedFrom && ['echo', 'printf'].includes(baseName(pipedFrom.tokens[0] ?? ''))) {
      return findGuarded(pipedFrom.tokens.slice(1).join(' '), shell, depth + 1, baseDir, visited, ctx);
    }
    if (POSIX_SHELLS.has(cmd)) {
      const { pos } = parseCliArgs(args, new Set(['-o', '+o']));
      const redirected = /^<(?!<)/.test(pos[0] ?? '');
      const target = redirected ? pos[0].slice(1) || pos[1] : pos[0];
      if (target) return inspectScriptFile(target, { allowShellScan: true, forceShell: redirected }, depth, baseDir, visited, ctx);
    } else if (cmd === 'pwsh' || cmd === 'powershell') {
      const { pos, opts } = parseCliArgs(args, new Set(['-file', '-f', '-executionpolicy', '-ep', '-workingdirectory', '-wd']));
      const fileOpt = opts.find(([f]) => f.toLowerCase() === '-file' || f.toLowerCase() === '-f')?.[1];
      const target = fileOpt ?? pos[0];
      if (target) return inspectScriptFile(target, { allowShellScan: false }, depth, baseDir, visited, ctx);
    }
    return null;
  }
  if (TASK_RUNNERS.has(cmd)) {
    return matchTaskRunner(cmd, args, depth, baseDir, visited, ctx);
  }
  if (SCRIPT_RUNNERS.has(cmd)) {
    const own = splitBeforeDoubleDash(args);
    for (let j = 0; j < own.length; j++) {
      const a = own[j];
      if (a.startsWith('-')) {
        if (SCRIPT_RUNNER_INLINE_FLAGS.has(a)) return null;
        if (SCRIPT_RUNNER_VALUE_OPTS.has(a)) j++;
        continue;
      }
      return inspectScriptFile(a, { allowShellScan: false }, depth, baseDir, visited, ctx);
    }
    return null;
  }
  const argvHit = matchArgv(cmd, args, baseDir, ctx);
  if (argvHit) return argvHit;
  if (!isKnownCommand(rawToken) && looksLikeScriptToken(rawToken)) {
    return inspectScriptFile(rawToken, { allowShellScan: true }, depth, baseDir, visited, ctx);
  }
  return null;
};

runHook(() => {
  if (guardIsOff()) return;
  const input = readInput();
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return;
  const toolInput = input.tool_input;
  if (toolInput === null || typeof toolInput !== 'object') failOpen('missing tool_input');
  if (typeof toolInput.command !== 'string') failOpen('tool_input.command is not a string');

  const cwd = typeof input.cwd === 'string' && input.cwd !== '' ? input.cwd : '';
  const projectDir = typeof process.env.CLAUDE_PROJECT_DIR === 'string' && process.env.CLAUDE_PROJECT_DIR !== ''
    ? process.env.CLAUDE_PROJECT_DIR
    : '';
  const ctx = {
    cwd,
    projectRoot: projectDir || cwd,
    textCache: new Map(),
    jsonCache: new Map(),
    wsCache: new Map(),
  };

  const hit = findGuarded(
    toolInput.command,
    input.tool_name === 'Bash' ? 'bash' : 'powershell',
    0,
    cwd || projectDir,
    new Set(),
    ctx,
  );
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
