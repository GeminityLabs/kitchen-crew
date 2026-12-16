// Spec acceptance criteria 2-6: scripts/build-antigravity.mjs.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(REPO, 'scripts', 'build-antigravity.mjs');
const SRC = path.join(REPO, 'plugins', 'kitchen-crew');

const ALLOWED_MANIFEST_KEYS = [
  '$schema', 'name', 'displayName', 'description', 'version', 'disabled', 'logo',
  'suggestedPrompts', 'skills', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions',
];

const build = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 30_000 });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error };
};

const tmpDirs = [];
const mkTmp = (name) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `kc-build-${name}-`));
  tmpDirs.push(d);
  return d;
};
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

const listFiles = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  }).sort();

const snapshot = (dir) => Object.fromEntries(listFiles(dir).map((f) => [f, fs.readFileSync(path.join(dir, f)).toString('base64')]));

const copySrc = () => {
  const dir = path.join(mkTmp('src'), 'kitchen-crew');
  fs.cpSync(SRC, dir, { recursive: true });
  return dir;
};

const frontmatter = (file) => {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(m, `no frontmatter in ${file}`);
  const fm = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z]+):\s*(.*)$/);
    if (kv) fm[kv[1]] = kv[2].trim();
  }
  return fm;
};
const parseList = (s) => {
  const m = s.match(/^\[(.*)\]$/);
  assert.ok(m, `not a YAML flow list: ${s}`);
  return m[1].split(',').map((x) => x.trim()).filter(Boolean);
};

let OUT;
let first;
before(() => {
  OUT = path.join(mkTmp('out'), 'gen');
  first = build('--out', OUT);
});

describe('criterion 2: generated layout', () => {
  test('generator exits 0 and writes the output folder', () => {
    assert.equal(first.status, 0, first.stderr);
  });
  test('top-level files exist', () => {
    for (const f of ['plugin.json', 'hooks.json', 'hooks/lib.mjs', 'hooks/guard-commands.mjs', 'hooks/guard-writes.mjs']) {
      assert.ok(fs.existsSync(path.join(OUT, f)), `missing ${f}`);
    }
  });
  test('hooks/*.mjs are byte-identical to the source', () => {
    for (const f of ['lib.mjs', 'guard-commands.mjs', 'guard-writes.mjs']) {
      assert.ok(
        fs.readFileSync(path.join(SRC, 'hooks', f)).equals(fs.readFileSync(path.join(OUT, 'hooks', f))),
        `${f} differs`,
      );
    }
  });
  test('no Claude-style hooks/hooks.json and no .claude-plugin folder', () => {
    assert.equal(fs.existsSync(path.join(OUT, 'hooks', 'hooks.json')), false);
    assert.equal(fs.existsSync(path.join(OUT, '.claude-plugin')), false);
  });
  test('3 agents', () => {
    assert.deepEqual(fs.readdirSync(path.join(OUT, 'agents')).sort(), ['master-chef.md', 'michelin-judge.md', 'poison-taster.md']);
  });
  test('4 skills plus setup/templates', () => {
    assert.deepEqual(fs.readdirSync(path.join(OUT, 'skills')).sort(), ['cook', 'setup', 'spec', 'upgrade']);
    for (const s of ['cook', 'setup', 'spec', 'upgrade']) {
      assert.ok(fs.existsSync(path.join(OUT, 'skills', s, 'SKILL.md')), `missing SKILL.md for ${s}`);
    }
    const srcTemplates = listFiles(path.join(SRC, 'skills', 'setup', 'templates'));
    assert.deepEqual(listFiles(path.join(OUT, 'skills', 'setup', 'templates')), srcTemplates);
  });
  test('second run yields no diff (idempotent)', () => {
    const before = snapshot(OUT);
    const r = build('--out', OUT);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(snapshot(OUT), before);
  });
  test('stale files in the output folder are removed', () => {
    const out = path.join(mkTmp('stale'), 'gen');
    assert.equal(build('--out', out).status, 0);
    fs.writeFileSync(path.join(out, 'stale.txt'), 'x');
    assert.equal(build('--out', out).status, 0);
    assert.equal(fs.existsSync(path.join(out, 'stale.txt')), false);
  });
});

describe('criterion 3: --check', () => {
  const genClean = () => {
    const out = path.join(mkTmp('chk'), 'gen');
    assert.equal(build('--out', out).status, 0);
    return out;
  };
  test('exit 0 on a clean generated folder', () => {
    const out = genClean();
    const r = build('--check', '--out', out);
    assert.equal(r.status, 0, r.stderr);
  });
  test('--check does not modify the folder', () => {
    const out = genClean();
    const before = snapshot(out);
    build('--check', '--out', out);
    assert.deepEqual(snapshot(out), before);
  });
  test('non-zero when the committed folder is missing', () => {
    const r = build('--check', '--out', path.join(mkTmp('missing'), 'nope'));
    assert.notEqual(r.status, 0);
  });
  for (const rel of ['agents/master-chef.md', 'skills/cook/SKILL.md', 'hooks/guard-commands.mjs', 'plugin.json', 'hooks.json']) {
    test(`non-zero after the generated ${rel} is changed`, () => {
      const out = genClean();
      fs.appendFileSync(path.join(out, rel), '\n  \n');
      const r = build('--check', '--out', out);
      assert.notEqual(r.status, 0);
    });
  }
  test('non-zero after an extra file appears in the generated folder', () => {
    const out = genClean();
    fs.writeFileSync(path.join(out, 'extra.txt'), 'x');
    assert.notEqual(build('--check', '--out', out).status, 0);
  });
  for (const [label, rel, edit] of [
    ['source agent', 'agents/poison-taster.md', (t) => t + '\nExtra rule.\n'],
    ['source skill', 'skills/spec/SKILL.md', (t) => t + '\nExtra line.\n'],
    ['source hook', 'hooks/lib.mjs', (t) => t + '\n// changed\n'],
  ]) {
    test(`non-zero after a ${label} changes without regenerating`, () => {
      const out = genClean();
      const src = copySrc();
      const file = path.join(src, rel);
      fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8')));
      const r = build('--check', '--src', src, '--out', out);
      assert.notEqual(r.status, 0);
    });
  }
  const toCrlf = (dir) => {
    for (const f of listFiles(dir)) {
      if (!/\.(md|json)$/.test(f)) continue;
      const p = path.join(dir, f);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
    }
  };
  test('exit 0 when generated .md/.json files are converted to CRLF (autocrlf checkout)', () => {
    const out = genClean();
    toCrlf(out);
    const r = build('--check', '--out', out);
    assert.equal(r.status, 0, r.stderr + r.stdout);
  });
  test('non-zero and names the file when real content changes in a CRLF folder', () => {
    const out = genClean();
    toCrlf(out);
    fs.appendFileSync(path.join(out, 'agents', 'master-chef.md'), ' extraword');
    const r = build('--check', '--out', out);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /master-chef\.md/);
  });
  test('--check with an unchanged copied --src still exits 0', () => {
    const out = genClean();
    const r = build('--check', '--src', copySrc(), '--out', out);
    assert.equal(r.status, 0, r.stderr);
  });
});

describe('criterion 4: plugin.json', () => {
  const manifest = () => JSON.parse(fs.readFileSync(path.join(OUT, 'plugin.json'), 'utf8'));
  const claude = JSON.parse(fs.readFileSync(path.join(SRC, '.claude-plugin', 'plugin.json'), 'utf8'));
  test('only schema-allowed keys', () => {
    for (const k of Object.keys(manifest())) assert.ok(ALLOWED_MANIFEST_KEYS.includes(k), `disallowed key ${k}`);
  });
  test('no hooks/agents/commands keys', () => {
    for (const k of ['hooks', 'agents', 'commands']) assert.equal(k in manifest(), false);
  });
  test('name is kitchen-crew', () => assert.equal(manifest().name, 'kitchen-crew'));
  test('version equals the Claude manifest version', () => assert.equal(manifest().version, claude.version));
  test('copied fields match', () => {
    for (const k of ['description', 'author', 'homepage', 'repository', 'license', 'keywords']) {
      assert.deepEqual(manifest()[k], claude[k], k);
    }
  });
  test('version follows a changed source version', () => {
    const src = copySrc();
    const p = path.join(src, '.claude-plugin', 'plugin.json');
    fs.writeFileSync(p, JSON.stringify({ ...claude, version: '9.8.7' }));
    const out = path.join(mkTmp('ver'), 'gen');
    assert.equal(build('--src', src, '--out', out).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'plugin.json'), 'utf8')).version, '9.8.7');
  });
});

describe('criterion 5: agents and hooks.json', () => {
  const READ_ALL = ['read_file', 'run_command', 'manage_task', 'write_file', 'edit_file'];
  const cases = [
    ['michelin-judge', ['read_file', 'run_command', 'manage_task'], 'pro'],
    ['poison-taster', READ_ALL, 'flash'],
    ['master-chef', READ_ALL, 'flash'],
  ];
  for (const [name, tools, model] of cases) {
    test(`${name}: exact tools, model, flags`, () => {
      const fm = frontmatter(path.join(OUT, 'agents', `${name}.md`));
      assert.deepEqual(parseList(fm.tools), tools);
      assert.equal(fm.model, model);
      assert.equal(fm.subagent, 'true');
      assert.equal(fm.mainAgent, 'false');
      assert.equal(fm.name, name);
      assert.ok(fm.description);
      for (const k of ['maxTurns', 'memory', 'color']) assert.equal(k in fm, false, `${k} present`);
    });
    test(`${name}: body is preserved from the source`, () => {
      const body = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
      const gen = body(path.join(OUT, 'agents', `${name}.md`));
      const srcBody = body(path.join(SRC, 'agents', `${name}.md`));
      // First line of body and the last paragraph survive (replacement table may alter a few phrases).
      const firstLine = srcBody.split('\n').find((l) => l.trim());
      assert.ok(gen.includes(firstLine), 'first body line missing');
    });
  }
  test('michelin-judge has no write tools', () => {
    const tools = parseList(frontmatter(path.join(OUT, 'agents', 'michelin-judge.md')).tools);
    assert.equal(tools.includes('write_file'), false);
    assert.equal(tools.includes('edit_file'), false);
  });
  test('hooks.json: one group, one PreToolUse entry for run_command', () => {
    const h = JSON.parse(fs.readFileSync(path.join(OUT, 'hooks.json'), 'utf8'));
    assert.deepEqual(Object.keys(h), ['kitchen-crew']);
    const entries = h['kitchen-crew'].PreToolUse;
    assert.equal(entries.length, 1);
    assert.deepEqual(Object.keys(h['kitchen-crew']), ['PreToolUse']);
    assert.equal(entries[0].matcher, '^run_command$');
    assert.equal(entries[0].hooks.length, 1);
    const hook = entries[0].hooks[0];
    assert.equal(hook.type, 'command');
    assert.equal(hook.command, 'node ./hooks/guard-commands.mjs --platform antigravity');
    assert.equal(hook.timeout, 10);
    assert.doesNotMatch(JSON.stringify(h), /guard-writes/);
  });

  describe('unknown tool name', () => {
    const withTool = (tools) => {
      const src = copySrc();
      const f = path.join(src, 'agents', 'master-chef.md');
      const t = fs.readFileSync(f, 'utf8').replace(/^tools:.*$/m, `tools: ${tools}`);
      fs.writeFileSync(f, t);
      const out = path.join(mkTmp('unk'), 'gen');
      return { r: build('--src', src, '--out', out), out };
    };
    test('exits non-zero and names the file and tool on stderr', () => {
      const { r } = withTool('Read, Bash, WebSearchTool');
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /master-chef/);
      assert.match(r.stderr, /WebSearchTool/);
    });
    test('never emits an unmapped name', () => {
      const { out } = withTool('Read, FancyTool');
      const f = path.join(out, 'agents', 'master-chef.md');
      if (fs.existsSync(f)) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /FancyTool/);
    });
    test('known tools are deduplicated in order of first appearance', () => {
      const src = copySrc();
      const f = path.join(src, 'agents', 'master-chef.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^tools:.*$/m, 'tools: Write, Read, Grep, Glob, Edit'));
      const out = path.join(mkTmp('dedupe'), 'gen');
      assert.equal(build('--src', src, '--out', out).status, 0);
      assert.deepEqual(parseList(frontmatter(path.join(out, 'agents', 'master-chef.md')).tools), ['write_file', 'read_file', 'edit_file']);
    });
  });

  test('unknown model maps to inherit; haiku maps to flash_lite', () => {
    for (const [model, want] of [['haiku', 'flash_lite'], ['something-else', 'inherit']]) {
      const src = copySrc();
      const f = path.join(src, 'agents', 'master-chef.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^model:.*$/m, `model: ${model}`));
      const out = path.join(mkTmp('model'), 'gen');
      assert.equal(build('--src', src, '--out', out).status, 0);
      assert.equal(frontmatter(path.join(out, 'agents', 'master-chef.md')).model, want);
    }
  });
});

describe('criterion 6: replacement table and skill text', () => {
  test('no generated skill contains $ARGUMENTS or ${CLAUDE_PLUGIN_ROOT}', () => {
    for (const f of listFiles(path.join(OUT, 'skills')).filter((x) => x.endsWith('SKILL.md'))) {
      const t = fs.readFileSync(path.join(OUT, 'skills', f), 'utf8');
      assert.equal(t.includes('$ARGUMENTS'), false, `${f} has $ARGUMENTS`);
      assert.equal(t.includes('${CLAUDE_PLUGIN_ROOT}'), false, `${f} has CLAUDE_PLUGIN_ROOT`);
    }
  });
  test('Claude source still has them (precondition)', () => {
    assert.ok(fs.readFileSync(path.join(SRC, 'skills', 'cook', 'SKILL.md'), 'utf8').includes('$ARGUMENTS'));
    assert.ok(fs.readFileSync(path.join(SRC, 'skills', 'upgrade', 'SKILL.md'), 'utf8').includes('${CLAUDE_PLUGIN_ROOT}'));
  });
  test('generated skills carry the generated-file header after frontmatter', () => {
    const t = fs.readFileSync(path.join(OUT, 'skills', 'cook', 'SKILL.md'), 'utf8');
    assert.match(t, /^---[\s\S]*?\n---\r?\n[\s\S]*<!-- generated by scripts\/build-antigravity\.mjs; edit plugins\/kitchen-crew\/ instead -->/);
  });
  test('upgrade skill points at templates relative to the skill', () => {
    const t = fs.readFileSync(path.join(OUT, 'skills', 'upgrade', 'SKILL.md'), 'utf8');
    assert.match(t, /\.\.\/setup\/templates\//);
  });
  test('michelin-judge states project memory is not available', () => {
    const t = fs.readFileSync(path.join(OUT, 'agents', 'michelin-judge.md'), 'utf8');
    assert.match(t, /memory[\s\S]{0,120}not available|not available[\s\S]{0,120}memory/i);
  });

  const staleCases = [
    ['skills/upgrade/SKILL.md', (t) => t.split('${CLAUDE_PLUGIN_ROOT}').join('<plugin dir>')],
    ['skills/spec/SKILL.md', (t) => t.split('$ARGUMENTS').join('(the task)')],
    ['skills/cook/SKILL.md', (t) => t.split('$ARGUMENTS').join('(the spec)')],
  ];
  for (const [rel, edit] of staleCases) {
    test(`a replacement entry that no longer matches ${rel} fails the generator`, () => {
      const src = copySrc();
      const f = path.join(src, rel);
      const orig = fs.readFileSync(f, 'utf8');
      const mutated = edit(orig);
      assert.notEqual(mutated, orig, 'fixture mutation did nothing');
      fs.writeFileSync(f, mutated);
      const out = path.join(mkTmp('stale-entry'), 'gen');
      const r = build('--src', src, '--out', out);
      assert.notEqual(r.status, 0, 'generator should fail on drifted source wording');
      assert.match(r.stderr, new RegExp(path.basename(path.dirname(rel)) + '|SKILL\\.md'));
    });
  }
});

describe('criterion 6 (round 2): wording of generated skills and agents', () => {
  const generatedMd = () => [
    ...listFiles(path.join(OUT, 'skills')).filter((f) => f.endsWith('SKILL.md')).map((f) => path.join(OUT, 'skills', f)),
    ...listFiles(path.join(OUT, 'agents')).map((f) => path.join(OUT, 'agents', f)),
  ];
  const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

  test('no generated SKILL.md or agent file names "Bash" as a tool', () => {
    for (const f of generatedMd()) {
      assert.doesNotMatch(read(f), /\bBash\b/, `${path.relative(OUT, f)} mentions Bash`);
    }
  });
  test('instructions-file phrase puts AGENTS.md before CLAUDE.md everywhere', () => {
    const all = generatedMd().map((f) => [f, read(f)]);
    for (const [f, t] of all) {
      assert.ok(
        !t.includes('`CLAUDE.md`, or `AGENTS.md` if there is no `CLAUDE.md`'),
        `${path.relative(OUT, f)} has CLAUDE.md-first wording`,
      );
      assert.doesNotMatch(t, /CLAUDE\.md`?,? or `?AGENTS\.md`? if there is no `?CLAUDE\.md/, path.relative(OUT, f));
    }
    assert.ok(
      all.some(([, t]) => t.includes('`AGENTS.md`, or `CLAUDE.md` if there is no `AGENTS.md`')),
      'no generated file contains the AGENTS.md-first phrase',
    );
  });
  test('setup do-not-overwrite rule names AGENTS.md explicitly', () => {
    const t = read(path.join(OUT, 'skills', 'setup', 'SKILL.md'));
    assert.ok(t.includes('If it already has `AGENTS.md`'), 'missing explicit AGENTS.md rule');
    assert.ok(!t.includes('If it already has one'), 'vague "If it already has one" still present');
  });
  test('setup asks before creating AGENTS.md when CLAUDE.md exists', () => {
    const t = read(path.join(OUT, 'skills', 'setup', 'SKILL.md'));
    const steps = t.split(/\n\s*\n|\n(?=\s*(?:\d+\.|[-*]) )/);
    assert.ok(
      steps.some((s) => s.includes('CLAUDE.md') && s.includes('AGENTS.md') && /\bask/i.test(s)),
      'no setup step mentions CLAUDE.md, AGENTS.md and asking the user',
    );
  });
});

describe('criterion 6 (round 2): safe delete and repo-root-relative paths', () => {
  const buildFrom = (cwd, ...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 30_000, cwd });
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  };

  test('refuses a non-empty --out that does not look generated; the file survives', () => {
    const out = mkTmp('unrelated');
    const keep = path.join(out, 'keep.txt');
    fs.writeFileSync(keep, 'precious');
    const r = build('--out', out);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.length > 0, 'expected an error on stderr');
    assert.equal(fs.readFileSync(keep, 'utf8'), 'precious');
  });
  test('refuses a folder with plugin.json and hooks.json but a .git folder', () => {
    const out = mkTmp('withgit');
    fs.writeFileSync(path.join(out, 'plugin.json'), JSON.stringify({ name: 'kitchen-crew' }));
    fs.writeFileSync(path.join(out, 'hooks.json'), '{}');
    fs.mkdirSync(path.join(out, '.git'));
    fs.writeFileSync(path.join(out, 'mine.txt'), 'x');
    assert.notEqual(build('--out', out).status, 0);
    assert.ok(fs.existsSync(path.join(out, 'mine.txt')));
    assert.ok(fs.existsSync(path.join(out, '.git')));
  });
  test('refuses a folder whose plugin.json has a different name', () => {
    const out = mkTmp('othername');
    fs.writeFileSync(path.join(out, 'plugin.json'), JSON.stringify({ name: 'something-else' }));
    fs.writeFileSync(path.join(out, 'hooks.json'), '{}');
    assert.notEqual(build('--out', out).status, 0);
    assert.ok(fs.existsSync(path.join(out, 'plugin.json')));
  });
  test('an existing empty --out folder is accepted', () => {
    const out = mkTmp('emptyok');
    const r = build('--out', out);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(out, 'plugin.json')));
  });
  test('--check with no arguments from another cwd exits 0 (defaults are repo-relative)', () => {
    const r = buildFrom(os.tmpdir(), '--check');
    assert.equal(r.status, 0, r.stderr + r.stdout);
  });
  test('relative --src (repo-root relative) with absolute --out works from another cwd', () => {
    const out = path.join(mkTmp('relsrc'), 'gen');
    const r = buildFrom(os.tmpdir(), '--src', 'plugins/kitchen-crew', '--out', out);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(snapshot(out), snapshot(OUT));
  });
});
