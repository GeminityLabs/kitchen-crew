// Spec acceptance criterion 7: guard-commands.mjs --platform antigravity.
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GUARD_COMMANDS,
  makeEnv,
  makeInput,
  runHook,
  expectDecision,
  makeAgyInput,
  runAgy,
  expectAgyDecision,
  expectPass,
  expectFailOpen,
} from './helpers.mjs';

const tmpDirs = [];
const mkProj = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-agy-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, rel), content, 'utf8');
  }
  return dir;
};
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

const deployProj = () =>
  mkProj({ 'package.json': JSON.stringify({ scripts: { deploy: 'vercel --prod', test: 'vitest run' } }) });

describe('antigravity guard: verdicts for guarded commands', () => {
  const dir = deployProj();
  for (const cmd of ['git push', 'vercel --prod', 'pnpm run deploy']) {
    test(`subagent deny: ${cmd}`, () => {
      const r = runAgy(makeAgyInput({ command: cmd, sub: true, cwd: dir }));
      const out = expectAgyDecision(r, 'deny');
      assert.match(out.reason, /main session/i);
    });
    test(`main force_ask: ${cmd}`, () => {
      expectAgyDecision(runAgy(makeAgyInput({ command: cmd, cwd: dir })), 'force_ask');
    });
    test(`missing rootConversationId is main session (force_ask): ${cmd}`, () => {
      const input = makeAgyInput({ command: cmd, cwd: dir, sub: true });
      delete input.rootConversationId;
      expectAgyDecision(runAgy(input), 'force_ask');
    });
    test(`empty rootConversationId is main session (force_ask): ${cmd}`, () => {
      const input = makeAgyInput({ command: cmd, cwd: dir, sub: true });
      input.rootConversationId = '';
      expectAgyDecision(runAgy(input), 'force_ask');
    });
  }

  test('stdout is a single JSON line with nothing else', () => {
    const r = runAgy(makeAgyInput({ command: 'git push', sub: true, cwd: dir }));
    expectAgyDecision(r, 'deny');
    assert.equal(r.stdout.trim().split('\n').length, 1);
  });

  test('same action twice gives identical output', () => {
    const input = makeAgyInput({ command: 'git push', sub: true, cwd: dir });
    const a = runAgy(input);
    expectAgyDecision(a, 'deny');
    assert.equal(a.stdout, runAgy(input).stdout);
  });
});

describe('antigravity guard: pass-through', () => {
  test('pnpm test passes (subagent and main)', () => {
    const dir = deployProj();
    expectPass(runAgy(makeAgyInput({ command: 'pnpm test', sub: true, cwd: dir })));
    expectPass(runAgy(makeAgyInput({ command: 'pnpm test', cwd: dir })));
  });

  for (const [toolName, args] of [
    ['write_file', { Path: '/x/a.txt', Content: 'git push' }],
    ['read_file', { Path: '/x/a.txt' }],
    ['invoke_subagent', { TypeName: 'master-chef', Prompt: 'git push' }],
    ['Bash', { CommandLine: 'git push' }],
  ]) {
    test(`other tool ${toolName} gives no decision`, () => {
      expectPass(runAgy(makeAgyInput({ toolName, args, sub: true })));
    });
  }
});

describe('antigravity guard: shell dialect via KITCHEN_CREW_SHELL', () => {
  test('powershell: Invoke-Expression "git push" is caught', () => {
    const input = makeAgyInput({ command: 'Invoke-Expression "git push"', sub: true });
    expectAgyDecision(runAgy(input, { shell: 'powershell' }), 'deny');
  });
  test('powershell: main session force_ask', () => {
    const input = makeAgyInput({ command: 'iex "git push"' });
    expectAgyDecision(runAgy(input, { shell: 'powershell' }), 'force_ask');
  });
  test('bash: bash -c "git push" is caught', () => {
    const input = makeAgyInput({ command: 'bash -c "git push"', sub: true });
    expectAgyDecision(runAgy(input, { shell: 'bash' }), 'deny');
  });
  test('bash: main session force_ask', () => {
    const input = makeAgyInput({ command: 'bash -c "git push"' });
    expectAgyDecision(runAgy(input, { shell: 'bash' }), 'force_ask');
  });
});

describe('antigravity guard: package.json resolution', () => {
  const dir = deployProj();
  test('resolved from cwd', () => {
    const input = makeAgyInput({ command: 'pnpm run deploy', sub: true, cwd: dir, workspacePaths: [] });
    expectAgyDecision(runAgy(input), 'deny');
  });
  test('resolved from workspacePaths[0] when cwd is missing', () => {
    const input = makeAgyInput({
      command: 'pnpm run deploy',
      sub: true,
      workspacePaths: [dir, '/elsewhere'],
    });
    delete input.cwd;
    assert.equal('cwd' in input, false);
    expectAgyDecision(runAgy(input), 'deny');
  });
  // Same as Claude: with no package.json the script name check applies.
  test('without a package.json a guarded script name is caught by the name check', () => {
    const empty = mkProj({});
    const input = makeAgyInput({ command: 'pnpm run deploy', sub: true, cwd: empty, workspacePaths: [empty] });
    expectAgyDecision(runAgy(input), 'deny');
  });
  test('without a package.json a non-matching script name passes', () => {
    const empty = mkProj({});
    const input = makeAgyInput({ command: 'pnpm run lint', sub: true, cwd: empty, workspacePaths: [empty] });
    expectPass(runAgy(input));
  });
});

describe('antigravity guard: subfolder cwd (cwd = <ws>/apps/web, workspacePaths = [<ws>])', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-agy-ws-'));
  tmpDirs.push(ws);
  const put = (rel, content) => {
    const full = path.join(ws, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };
  put('scripts/go.sh', '#!/bin/bash\ngit push origin main\n');
  put('pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n");
  put('package.json', JSON.stringify({ name: 'root' }));
  put('apps/web/package.json', JSON.stringify({ name: 'web', scripts: { build: 'next build' } }));
  put('apps/api/package.json', JSON.stringify({ name: 'api', scripts: { sync: 'git push' } }));
  const cwd = path.join(ws, 'apps', 'web');

  for (const cmd of ['bash ../../scripts/go.sh', 'pnpm -r sync']) {
    test(`subagent deny: ${cmd}`, () => {
      expectAgyDecision(runAgy(makeAgyInput({ command: cmd, sub: true, cwd, workspacePaths: [ws] })), 'deny');
    });
    test(`main force_ask: ${cmd}`, () => {
      expectAgyDecision(runAgy(makeAgyInput({ command: cmd, cwd, workspacePaths: [ws] })), 'force_ask');
    });
    test(`same verdict as the Claude format with CLAUDE_PROJECT_DIR: ${cmd}`, () => {
      const r = runHook(
        GUARD_COMMANDS,
        makeInput({ toolName: 'Bash', toolInput: { command: cmd }, agent: 'kitchen-crew:master-chef', cwd }),
        { env: makeEnv({ CLAUDE_PROJECT_DIR: ws }) },
      );
      expectDecision(r, 'deny');
    });
  }
  test('a safe sibling script name still passes', () => {
    expectPass(runAgy(makeAgyInput({ command: 'pnpm -r build', sub: true, cwd, workspacePaths: [ws] })));
  });
});

describe('antigravity guard: root never excludes cwd (round 3)', () => {
  const A = mkProj({ 'go.sh': '#!/bin/bash\ngit push origin main\n' });
  const B = mkProj({});
  const fwd = (p) => p.replace(/\\/g, '/');
  const fileUri = (p) => 'file:///' + fwd(p).replace(/^\//, '');
  const cmd = 'bash ./go.sh';
  const cases = [
    ['cwd outside every workspacePaths entry', [B]],
    ['relative workspacePaths entry is ignored', ['relative/ws']],
    ['file:// URI of cwd is ignored', [fileUri(A)]],
    ['file:// URI of another dir is ignored', [fileUri(B)]],
  ];
  for (const [name, workspacePaths] of cases) {
    test(`subagent deny: ${name}`, () => {
      expectAgyDecision(runAgy(makeAgyInput({ command: cmd, sub: true, cwd: A, workspacePaths })), 'deny');
    });
  }
  test('main force_ask: cwd outside every workspacePaths entry', () => {
    expectAgyDecision(runAgy(makeAgyInput({ command: cmd, cwd: A, workspacePaths: [B] })), 'force_ask');
  });
});

describe('antigravity guard: KITCHEN_CREW_SHELL is ignored unless KITCHEN_CREW_TEST=1', () => {
  // PowerShell-only form (backtick-split command name); the default dialect is powershell on win32, bash elsewhere.
  const cmd = 'gi`t push';
  const other = process.platform === 'win32' ? 'bash' : 'powershell';
  const caughtByDefault = process.platform === 'win32';
  const run = (env) =>
    runAgy(makeAgyInput({ command: cmd, sub: true }), { shell: null, env });

  test('override without KITCHEN_CREW_TEST behaves like no override', () => {
    const plain = run({ KITCHEN_CREW_TEST: '' });
    const overridden = run({ KITCHEN_CREW_SHELL: other, KITCHEN_CREW_TEST: '' });
    assert.equal(overridden.stdout, plain.stdout);
    if (caughtByDefault) expectAgyDecision(overridden, 'deny');
    else expectPass(overridden);
  });
  test('KITCHEN_CREW_TEST=0 or other values do not enable the override', () => {
    const r = run({ KITCHEN_CREW_SHELL: other, KITCHEN_CREW_TEST: '0' });
    if (caughtByDefault) expectAgyDecision(r, 'deny');
    else expectPass(r);
  });
  test('with KITCHEN_CREW_TEST=1 the override takes effect', () => {
    const r = run({ KITCHEN_CREW_SHELL: other, KITCHEN_CREW_TEST: '1' });
    if (caughtByDefault) expectPass(r);
    else expectAgyDecision(r, 'deny');
  });
});

describe('antigravity guard: malformed input fails open with a warning', () => {
  test('non-JSON stdin', () => expectFailOpen(runAgy('not json {')));
  test('empty stdin', () => expectFailOpen(runAgy('')));
  test('missing toolCall', () => {
    const input = makeAgyInput({ command: 'git push' });
    delete input.toolCall;
    expectFailOpen(runAgy(input));
  });
  test('CommandLine is not a string', () => {
    expectFailOpen(runAgy(makeAgyInput({ args: { CommandLine: 42 }, sub: true })));
  });
});

describe('antigravity guard: KITCHEN_CREW_GUARD=off', () => {
  for (const sub of [true, false]) {
    test(`${sub ? 'subagent' : 'main'}: no decision`, () => {
      expectPass(runAgy(makeAgyInput({ command: 'git push', sub }), { env: { KITCHEN_CREW_GUARD: 'off' } }));
    });
  }
});
