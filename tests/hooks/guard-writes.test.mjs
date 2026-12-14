// Tests for plugins/kitchen-crew/hooks/guard-writes.mjs (spec section 1, acceptance criterion 2).
import { describe, test } from 'node:test';
import {
  GUARD_WRITES,
  CWD,
  makeEnv,
  makeInput,
  runHook,
  expectDecision,
  expectPass,
  expectFailOpen,
} from './helpers.mjs';

const TASTERS = ['kitchen-crew:poison-taster', 'poison-taster'];
const JUDGES = ['kitchen-crew:michelin-judge', 'michelin-judge'];

const abs = (rel, cwd = CWD) => `${cwd}/${rel}`;

const write = (filePath, agent, cwd = CWD) =>
  makeInput({ toolName: 'Write', toolInput: { file_path: filePath, content: 'x' }, agent, cwd });

const edit = (filePath, agent, cwd = CWD) =>
  makeInput({
    toolName: 'Edit',
    toolInput: { file_path: filePath, old_string: 'a', new_string: 'b' },
    agent,
    cwd,
  });

const TEST_PATHS = [
  'src/app/page.test.tsx',
  'src/lib/util.spec.ts',
  '__tests__/x.ts',
  'tests/x.ts',
  'test/x.ts',
  'e2e/login.e2e.ts',
  '__mocks__/x.ts',
  'fixtures/user.json',
  'vitest.config.ts',
  'playwright.config.ts',
  '.detoxrc.js',
  'e2e/jest.config.js',
  'apps/web/tests/x.ts',
  'apps/web/src/__tests__/x.tsx',
  'apps/mobile/e2e/login.e2e.ts',
  'apps/web/vitest.config.mts',
];

const NON_TEST_PATHS = ['src/app/page.tsx', 'package.json', 'src/contest/x.ts', 'src/latest.ts'];

describe('guard-writes: poison-taster may only write test files', () => {
  for (const agent of TASTERS) {
    for (const [name, mk] of [['Write', write], ['Edit', edit]]) {
      test(`[${agent}] ${name} src/app/page.tsx is denied`, () => {
        expectDecision(runHook(GUARD_WRITES, mk(abs('src/app/page.tsx'), agent)), 'deny');
      });
      test(`[${agent}] ${name} src/app/page.test.tsx is allowed`, () => {
        expectPass(runHook(GUARD_WRITES, mk(abs('src/app/page.test.tsx'), agent)));
      });
    }
  }
});

describe('guard-writes: recognised test paths are allowed for poison-taster', () => {
  for (const agent of TASTERS) {
    for (const rel of TEST_PATHS) {
      test(`[${agent}] allow: ${rel}`, () => {
        expectPass(runHook(GUARD_WRITES, write(abs(rel), agent)));
      });
    }
  }
});

describe('guard-writes: non-test paths are denied for poison-taster', () => {
  for (const agent of TASTERS) {
    for (const rel of NON_TEST_PATHS) {
      test(`[${agent}] deny: ${rel}`, () => {
        expectDecision(runHook(GUARD_WRITES, write(abs(rel), agent)), 'deny');
      });
    }
  }
});

describe('guard-writes: Windows backslash paths', () => {
  const winCwd = 'C:\\proj';
  test('C:\\proj\\src\\app\\page.test.tsx is allowed', () => {
    const input = write('C:\\proj\\src\\app\\page.test.tsx', 'kitchen-crew:poison-taster', winCwd);
    expectPass(runHook(GUARD_WRITES, input));
  });
  test('C:\\proj\\src\\app\\page.tsx is denied', () => {
    const input = write('C:\\proj\\src\\app\\page.tsx', 'kitchen-crew:poison-taster', winCwd);
    expectDecision(runHook(GUARD_WRITES, input), 'deny');
  });
  test('Edit C:\\proj\\tests\\x.ts is allowed', () => {
    const input = edit('C:\\proj\\tests\\x.ts', 'poison-taster', winCwd);
    expectPass(runHook(GUARD_WRITES, input));
  });
});

describe('guard-writes: other agents are not restricted', () => {
  test('master-chef writing src/app/page.tsx is allowed', () => {
    expectPass(runHook(GUARD_WRITES, write(abs('src/app/page.tsx'), 'kitchen-crew:master-chef')));
  });
  test('master-chef editing src/app/page.tsx is allowed', () => {
    expectPass(runHook(GUARD_WRITES, edit(abs('src/app/page.tsx'), 'kitchen-crew:master-chef')));
  });
  test('main session (no agent_id) writing src/app/page.tsx is allowed', () => {
    expectPass(runHook(GUARD_WRITES, write(abs('src/app/page.tsx'), undefined)));
  });
  test('main session started with --agent poison-taster (agent_type, no agent_id) is allowed', () => {
    const input = makeInput({
      toolName: 'Write',
      toolInput: { file_path: abs('src/app/page.tsx'), content: 'x' },
      extra: { agent_type: 'kitchen-crew:poison-taster' },
    });
    expectPass(runHook(GUARD_WRITES, input));
  });
});

describe('guard-writes: michelin-judge may only write its memory directory', () => {
  for (const agent of JUDGES) {
    test(`[${agent}] write under .claude/agent-memory/michelin-judge/ is allowed`, () => {
      const p = abs('.claude/agent-memory/michelin-judge/MEMORY.md');
      expectPass(runHook(GUARD_WRITES, write(p, agent)));
    });
    test(`[${agent}] edit under .claude/agent-memory/michelin-judge/ is allowed`, () => {
      const p = abs('.claude/agent-memory/michelin-judge/notes/recurring.md');
      expectPass(runHook(GUARD_WRITES, edit(p, agent)));
    });
    test(`[${agent}] write src/app/page.tsx is denied`, () => {
      expectDecision(runHook(GUARD_WRITES, write(abs('src/app/page.tsx'), agent)), 'deny');
    });
    test(`[${agent}] edit src/app/page.tsx is denied`, () => {
      expectDecision(runHook(GUARD_WRITES, edit(abs('src/app/page.tsx'), agent)), 'deny');
    });
    test(`[${agent}] another agent's memory dir is denied`, () => {
      const p = abs('.claude/agent-memory/master-chef/MEMORY.md');
      expectDecision(runHook(GUARD_WRITES, write(p, agent)), 'deny');
    });
  }
});

describe('guard-writes: KITCHEN_CREW_GUARD=off allows everything', () => {
  const env = makeEnv({ KITCHEN_CREW_GUARD: 'off' });
  test('poison-taster writing src/app/page.tsx is allowed', () => {
    const input = write(abs('src/app/page.tsx'), 'kitchen-crew:poison-taster');
    expectPass(runHook(GUARD_WRITES, input, { env }));
  });
  test('michelin-judge writing src/app/page.tsx is allowed', () => {
    const input = write(abs('src/app/page.tsx'), 'kitchen-crew:michelin-judge');
    expectPass(runHook(GUARD_WRITES, input, { env }));
  });
});

describe('guard-writes: malformed input fails open', () => {
  test('non-JSON stdin', () => {
    expectFailOpen(runHook(GUARD_WRITES, 'not json at all'));
  });
  test('empty stdin', () => {
    expectFailOpen(runHook(GUARD_WRITES, ''));
  });
  test('missing tool_input', () => {
    const input = write(abs('src/app/page.tsx'), 'poison-taster');
    delete input.tool_input;
    expectFailOpen(runHook(GUARD_WRITES, input));
  });
  test('file_path is not a string', () => {
    const input = makeInput({
      toolName: 'Write',
      toolInput: { file_path: 42, content: 'x' },
      agent: 'poison-taster',
    });
    expectFailOpen(runHook(GUARD_WRITES, input));
  });
});

describe('guard-writes: non-guarded tools pass through', () => {
  test('Read by poison-taster passes', () => {
    const input = makeInput({
      toolName: 'Read',
      toolInput: { file_path: abs('src/app/page.tsx') },
      agent: 'poison-taster',
    });
    expectPass(runHook(GUARD_WRITES, input));
  });
});

// ---- Round 2: gaps found in review ----

describe('guard-writes r2: poison-taster writes outside the project are denied', () => {
  const OUTSIDE = [
    '/tmp/fixtures/evil.sh',
    '/home/test/notes.ts',
    '/home/u/.claude/tests/x',
    'src/../../x/tests/y.ts',
    '/home/u/proj/../other/tests/x.ts',
  ];
  for (const p of OUTSIDE) {
    test(`deny: ${p}`, () => {
      expectDecision(runHook(GUARD_WRITES, write(p, 'kitchen-crew:poison-taster')), 'deny');
    });
  }

  test('cwd containing a tests folder does not make src files test files', () => {
    const cwd = '/Users/u/tests/Proj';
    const input = write('/Users/u/tests/Proj/src/x.ts', 'kitchen-crew:poison-taster', cwd);
    expectDecision(runHook(GUARD_WRITES, input), 'deny');
  });

  test('relative tests/x.ts is resolved against cwd and allowed', () => {
    expectPass(runHook(GUARD_WRITES, write('tests/x.ts', 'kitchen-crew:poison-taster')));
  });
});

describe('guard-writes r2: michelin-judge memory folder name variants', () => {
  const DIRS = ['kitchen-crew-michelin-judge', 'kitchen-crew:michelin-judge', 'michelin-judge'];
  for (const agent of JUDGES) {
    for (const dir of DIRS) {
      test(`[${agent}] allow: .claude/agent-memory/${dir}/MEMORY.md`, () => {
        const p = abs(`.claude/agent-memory/${dir}/MEMORY.md`);
        expectPass(runHook(GUARD_WRITES, write(p, agent)));
      });
    }
    test(`[${agent}] deny: .claude/agent-memory/master-chef/MEMORY.md`, () => {
      const p = abs('.claude/agent-memory/master-chef/MEMORY.md');
      expectDecision(runHook(GUARD_WRITES, write(p, agent)), 'deny');
    });
  }
});

// ---- Round 3: cwd is a subfolder of the project (CLAUDE_PROJECT_DIR set) ----

describe('guard-writes r3: cwd inside a test folder, CLAUDE_PROJECT_DIR is the project root', () => {
  const env = makeEnv({ CLAUDE_PROJECT_DIR: '/home/u/proj' });
  const taster = 'kitchen-crew:poison-taster';

  test('cwd /home/u/proj/tests, write /home/u/proj/tests/x.ts is allowed', () => {
    const input = write('/home/u/proj/tests/x.ts', taster, '/home/u/proj/tests');
    expectPass(runHook(GUARD_WRITES, input, { env }));
  });
  test('cwd /home/u/proj/e2e, write /home/u/proj/e2e/login.e2e.ts is allowed', () => {
    const input = write('/home/u/proj/e2e/login.e2e.ts', taster, '/home/u/proj/e2e');
    expectPass(runHook(GUARD_WRITES, input, { env }));
  });
  test('cwd /home/u/proj/tests, write /home/u/proj/src/x.ts is denied', () => {
    const input = write('/home/u/proj/src/x.ts', taster, '/home/u/proj/tests');
    expectDecision(runHook(GUARD_WRITES, input, { env }), 'deny');
  });
});

// ---- 0.2.1: poison-taster may write verification reports under docs/specs/ ----

describe('0.2.1: verification reports', () => {
  const ALLOWED = [
    'docs/specs/login.verify.md',
    'docs/specs/auth/login.verify.md',
    'docs/specs/a/b/c.verify.md',
  ];
  const DENIED = [
    'docs/specs/login.md',
    'docs/specs/login.verify.txt',
    'docs/specs/login.verify.md.bak',
    'docs/login.verify.md',
    'src/x.verify.md',
    'docs/specs/../../src/x.verify.md',
    'docs/specs/../src/x.verify.md',
    'apps/web/docs/specs/x.verify.md',
  ];

  for (const agent of TASTERS) {
    for (const [name, mk] of [['Write', write], ['Edit', edit]]) {
      for (const rel of ALLOWED) {
        test(`[${agent}] ${name} allow: ${rel}`, () => {
          expectPass(runHook(GUARD_WRITES, mk(abs(rel), agent)));
        });
      }
      for (const rel of DENIED) {
        test(`[${agent}] ${name} deny: ${rel}`, () => {
          expectDecision(runHook(GUARD_WRITES, mk(abs(rel), agent)), 'deny');
        });
      }
      test(`[${agent}] ${name} deny: /tmp/docs/specs/x.verify.md (outside project)`, () => {
        expectDecision(runHook(GUARD_WRITES, mk('/tmp/docs/specs/x.verify.md', agent)), 'deny');
      });
      test(`[${agent}] ${name} allow: relative docs/specs/login.verify.md resolves against cwd`, () => {
        expectPass(runHook(GUARD_WRITES, mk('docs/specs/login.verify.md', agent)));
      });
      test(`[${agent}] ${name} deny: relative docs/specs/../../src/x.verify.md`, () => {
        expectDecision(runHook(GUARD_WRITES, mk('docs/specs/../../src/x.verify.md', agent)), 'deny');
      });
    }

    test(`[${agent}] Windows: C:\\proj\\docs\\specs\\login.verify.md is allowed`, () => {
      const input = write('C:\\proj\\docs\\specs\\login.verify.md', agent, 'C:\\proj');
      expectPass(runHook(GUARD_WRITES, input));
    });
    test(`[${agent}] Windows: C:\\proj\\docs\\specs\\login.md is denied`, () => {
      const input = write('C:\\proj\\docs\\specs\\login.md', agent, 'C:\\proj');
      expectDecision(runHook(GUARD_WRITES, input), 'deny');
    });

    test(`[${agent}] cwd apps/web with CLAUDE_PROJECT_DIR: project-root docs/specs/x.verify.md is allowed`, () => {
      const env = makeEnv({ CLAUDE_PROJECT_DIR: '/home/u/proj' });
      const input = write('/home/u/proj/docs/specs/x.verify.md', agent, '/home/u/proj/apps/web');
      expectPass(runHook(GUARD_WRITES, input, { env }));
    });
    test(`[${agent}] cwd apps/web with CLAUDE_PROJECT_DIR: apps/web/docs/specs/x.verify.md is denied`, () => {
      const env = makeEnv({ CLAUDE_PROJECT_DIR: '/home/u/proj' });
      const input = write('/home/u/proj/apps/web/docs/specs/x.verify.md', agent, '/home/u/proj/apps/web');
      expectDecision(runHook(GUARD_WRITES, input, { env }), 'deny');
    });
  }

  for (const agent of JUDGES) {
    test(`[${agent}] write docs/specs/login.verify.md is still denied`, () => {
      expectDecision(runHook(GUARD_WRITES, write(abs('docs/specs/login.verify.md'), agent)), 'deny');
    });
  }

  test('master-chef writing docs/specs/login.verify.md is allowed', () => {
    const input = write(abs('docs/specs/login.verify.md'), 'kitchen-crew:master-chef');
    expectPass(runHook(GUARD_WRITES, input));
  });
});

describe('0.2.1: docs/specs allows only *.verify.md for poison-taster', () => {
  const DENIED = [
    'docs/specs/e2e/checkout.md',
    'docs/specs/tests/login.md',
    'docs/specs/fixtures/x.md',
    'docs/specs/__tests__/x.ts',
    'docs/specs/login.spec.md',
    'docs/specs/login.test.md',
  ];
  const ALLOWED = ['docs/specs/e2e/checkout.verify.md', 'tests/x.ts', 'docs/guide.test.md'];

  for (const agent of TASTERS) {
    for (const rel of DENIED) {
      test(`[${agent}] Write deny: ${rel}`, () => {
        expectDecision(runHook(GUARD_WRITES, write(abs(rel), agent)), 'deny');
      });
    }
    for (const rel of ALLOWED) {
      test(`[${agent}] Write allow: ${rel}`, () => {
        expectPass(runHook(GUARD_WRITES, write(abs(rel), agent)));
      });
    }
  }
});
