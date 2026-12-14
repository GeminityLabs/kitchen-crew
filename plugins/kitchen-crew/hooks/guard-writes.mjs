// PreToolUse hook (Write, Edit): poison-taster writes only test files and docs/specs/**/*.verify.md reports;
// michelin-judge only its memory folder.
import path from 'node:path';
import { crewAgent, decide, failOpen, guardIsOff, readInput, runHook } from './lib.mjs';

const TEST_DIRS = new Set(['__tests__', 'tests', 'test', 'e2e', '__mocks__', 'fixtures']);
const TEST_FILE = [
  /\.(test|spec)\.[^/]+$/,
  /^vitest\.config\.[^/]+$/,
  /^playwright\.config\.[^/]+$/,
  /^\.detoxrc(\.[^/]+)?$/,
];
// Plugin agents keep memory under a sanitized type name (kitchen-crew-michelin-judge); accept the other forms too.
const JUDGE_MEMORY = '.claude/agent-memory/kitchen-crew-michelin-judge/';
const JUDGE_MEMORY_DIRS = ['kitchen-crew-michelin-judge', 'kitchen-crew:michelin-judge', 'michelin-judge'].map(
  (d) => `.claude/agent-memory/${d}/`,
);
const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

const slash = (p) => p.replace(/\\/g, '/');
const isAbsolute = (p) => p.startsWith('/') || /^[A-Za-z]:\//.test(p);

/** Path relative to the project base (CLAUDE_PROJECT_DIR when set, else cwd) if the file is inside it. */
const projectRelatives = (filePath, cwd) => {
  const raw = slash(filePath);
  const base0 = slash(cwd).replace(/\/+$/, '');
  const target = path.posix.normalize(isAbsolute(raw) || base0 === '' ? raw : `${base0}/${raw}`);
  const bases = [process.env.CLAUDE_PROJECT_DIR || cwd]
    .filter((b) => typeof b === 'string' && b !== '')
    .map((b) => path.posix.normalize(slash(b)).replace(/\/+$/, ''));
  const rels = [];
  for (const base of bases) {
    const ci = CASE_INSENSITIVE || /^[A-Za-z]:\//.test(base);
    const t = ci ? target.toLowerCase() : target;
    const b = ci ? base.toLowerCase() : base;
    if (t.startsWith(`${b}/`)) rels.push(target.slice(base.length + 1));
  }
  return { rels, shown: rels[0] ?? target };
};

// Verification reports: *.verify.md anywhere under the project's docs/specs/ (rel is already normalized).
const VERIFY_REPORT = new RegExp('^docs/specs/(?:[^/]+/)*[^/]+\\.verify\\.md$', CASE_INSENSITIVE ? 'i' : '');
const isVerifyReport = (rel) => VERIFY_REPORT.test(rel);
const SPECS_DIR = new RegExp('^docs/specs/', CASE_INSENSITIVE ? 'i' : '');
// Under docs/specs/ only reports are writable, so a test-named subfolder cannot expose the specs.
const tasterMayWrite = (rel) => (SPECS_DIR.test(rel) ? isVerifyReport(rel) : isTestPath(rel));

const isTestPath = (rel) => {
  const parts = rel.split('/');
  const file = parts.pop() ?? '';
  return parts.some((d) => TEST_DIRS.has(d)) || TEST_FILE.some((re) => re.test(file));
};

runHook(() => {
  if (guardIsOff()) return;
  const input = readInput();
  if (input.tool_name !== 'Write' && input.tool_name !== 'Edit') return;
  const toolInput = input.tool_input;
  if (toolInput === null || typeof toolInput !== 'object') failOpen('missing tool_input');
  if (typeof toolInput.file_path !== 'string' || toolInput.file_path === '') failOpen('tool_input.file_path is not a string');

  const agent = crewAgent(input);
  if (agent !== 'poison-taster' && agent !== 'michelin-judge') return;

  const cwd = typeof input.cwd === 'string' ? input.cwd : '';
  const { rels, shown: rel } = projectRelatives(toolInput.file_path, cwd);

  if (agent === 'poison-taster') {
    if (rels.some(tasterMayWrite)) return;
    decide(
      'deny',
      `kitchen-crew: poison-taster may only write tests, fixtures, mocks, test configs, and docs/specs/**/*.verify.md reports inside the project, not \`${rel}\`. ` +
        'If product code must change, report it to the main session instead.',
    );
  }
  if (rels.some((r) => JUDGE_MEMORY_DIRS.some((d) => r.startsWith(d)))) return;
  decide(
    'deny',
    `kitchen-crew: michelin-judge is read-only and may only write under \`${JUDGE_MEMORY}\`, not \`${rel}\`. ` +
      'Report the finding to the main session instead.',
  );
});
