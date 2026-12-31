const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('Running Loseless Manifest Integrity Test Suite...');

// Test 1: package.json validation (zero-dependency core)
{
  const pkgRaw = fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8');
  const pkg = JSON.parse(pkgRaw);
  assert.strictEqual(pkg.name, 'loseless', 'Package name must be loseless');
  assert.ok(pkg.version, 'Package must declare version');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0, 'Core must remain zero-dependency');
  assert.ok(pkg.scripts && pkg.scripts.test, 'Package must declare test script');
  assert.ok(pkg.scripts && pkg.scripts.debt, 'Package must declare debt script');
  assert.ok(pkg.scripts && pkg.scripts['blast-radius'], 'Package must declare blast-radius script');
  console.log('  ✓ package.json syntax, zero-dependency core, and scripts verified');

  // Test 2: plugin.json validation
  const pluginRaw = fs.readFileSync(path.join(process.cwd(), 'plugin.json'), 'utf-8');
  const plugin = JSON.parse(pluginRaw);
  assert.strictEqual(plugin.name, 'loseless', 'Plugin name must be loseless');
  assert.strictEqual(plugin.version, pkg.version, 'plugin.json version must stay synced with package.json');
  assert.ok(plugin.description, 'Plugin must declare description');
  assert.ok(Array.isArray(plugin.suggestedPrompts) && plugin.suggestedPrompts.length <= 3, 'suggestedPrompts must contain at most 3 items');
  console.log('  ✓ plugin.json schema and version parity verified');

  // Test 3: gemini-extension.json validation
  const extRaw = fs.readFileSync(path.join(process.cwd(), 'gemini-extension.json'), 'utf-8');
  const ext = JSON.parse(extRaw);
  assert.strictEqual(ext.name, 'loseless', 'Extension name must be loseless');
  assert.strictEqual(ext.version, pkg.version, 'gemini-extension.json version must stay synced with package.json');
  assert.strictEqual(ext.contextFileName, 'rules/AGENTS.md', 'contextFileName must point to rules/AGENTS.md');
  console.log('  ✓ gemini-extension.json integration and version parity verified');
}

// Test 4: loseless.config.json validation
{
  const configRaw = fs.readFileSync(path.join(process.cwd(), 'loseless.config.json'), 'utf-8');
  const config = JSON.parse(configRaw);
  assert.ok(config.gateKeyword, 'Config must declare gateKeyword');
  assert.strictEqual(config.gateKeyword, 'Arise', 'Default gateKeyword must be Arise');
  assert.ok(config.ariseMode, 'Config must declare ariseMode');
  assert.strictEqual(config.ariseMode, 'strict', 'Current calibrated ariseMode must be strict');
  console.log('  ✓ loseless.config.json schema and default keyword verified');
}

// Test 5: Verify required rule files, hook manifests, and skill definitions exist
{
  assert.ok(fs.existsSync(path.join(process.cwd(), 'rules', 'AGENTS.md')), 'rules/AGENTS.md must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'AGENTS.md')), 'Root AGENTS.md must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), '.cursorrules')), '.cursorrules must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'CLAUDE.md')), 'CLAUDE.md must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'hooks', 'claude-codex-hooks.json')), 'claude-codex-hooks.json must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'hooks', 'cursor-hooks.json')), 'cursor-hooks.json must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'hooks', 'sentiment-patterns.json')), 'sentiment-patterns.json must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'hooks.json')), 'Root hooks.json must exist');

  // Verify skills (streamlined 8-suite)
  const requiredSkills = [
    'loseless', 'loseless-gate', 'loseless-blast', 'loseless-debt',
    'loseless-clean', 'loseless-critique', 'loseless-browse', 'loseless-help'
  ];
  requiredSkills.forEach(skill => {
    assert.ok(fs.existsSync(path.join(process.cwd(), 'skills', skill, 'SKILL.md')), `skills/${skill}/SKILL.md must exist`);
  });

  // Verify UI commands (*.toml)
  const requiredCommands = [
    'loseless.toml', 'loseless-gate.toml', 'loseless-blast.toml', 'loseless-debt.toml',
    'loseless-clean.toml', 'loseless-critique.toml', 'loseless-browse.toml', 'loseless-help.toml'
  ];
  requiredCommands.forEach(cmd => {
    assert.ok(fs.existsSync(path.join(process.cwd(), 'commands', cmd)), `commands/${cmd} must exist`);
  });
  console.log('  ✓ Multi-platform rule adapter files, physical hook manifests, skill bundles, and UI slash commands verified');
}

// Test 6: Verify TypeScript types, CLI binary entry, and Universal Installers
{
  assert.ok(fs.existsSync(path.join(process.cwd(), 'types', 'index.d.ts')), 'types/index.d.ts must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'index.js')), 'index.js must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'bin', 'loseless.js')), 'bin/loseless.js must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'install.ps1')), 'install.ps1 must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'install.sh')), 'install.sh must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), '.gitattributes')), '.gitattributes must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'benchmarks', 'tasks.py')), 'benchmarks/tasks.py must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'benchmarks', 'metrics.py')), 'benchmarks/metrics.py must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'benchmarks', 'eval_runner.py')), 'benchmarks/eval_runner.py must exist');

  const { defineConfig } = require('../index.js');
  assert.strictEqual(typeof defineConfig, 'function', 'index.js must export defineConfig helper');
  const dummyConfig = { ariseMode: 'adaptive', gateKeyword: 'Arise' };
  assert.deepStrictEqual(defineConfig(dummyConfig), dummyConfig, 'defineConfig must return config object');

  // Verify Go Native Core, GitHub Actions CI matrix, parity sync guard, and Cursor hooks installer
  assert.ok(fs.existsSync(path.join(process.cwd(), 'go.mod')), 'go.mod must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'internal', 'blast', 'blast.go')), 'internal/blast/blast.go must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), '.github', 'workflows', 'build.yml')), '.github/workflows/build.yml must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'scripts', 'check-sync.js')), 'scripts/check-sync.js must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'scripts', 'cursor-hooks.js')), 'scripts/cursor-hooks.js must exist');

  const { runSyncChecks } = require('../scripts/check-sync');
  const syncResult = runSyncChecks(process.cwd());
  assert.strictEqual(syncResult.ok, true, `Parity sync failed:\n${syncResult.errors.join('\n')}`);

  // Verify Cursor hooks installer merges idempotently, preserves unrelated hooks, and uninstalls cleanly
  const os = require('os');
  const { installCursorHooks, uninstallCursorHooks } = require('../scripts/cursor-hooks');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-cursor-'));
  try {
    const hooksPath = path.join(tmpDir, 'hooks.json');
    fs.writeFileSync(hooksPath, JSON.stringify({
      version: 1,
      hooks: { preToolUse: [{ command: 'node custom-guard.js', timeout: 10 }] }
    }), 'utf-8');
    installCursorHooks({ targetPath: hooksPath });
    installCursorHooks({ targetPath: hooksPath }); // idempotent re-install
    const installed = JSON.parse(fs.readFileSync(hooksPath, 'utf-8'));
    assert.strictEqual(installed.hooks.preToolUse.length, 2, 'Re-install must not duplicate Loseless entries and must keep custom hook');
    assert.ok(installed.hooks.preToolUse.some((h) => h.command === 'node custom-guard.js'), 'Existing user hook must be preserved');
    assert.ok(!installed.hooks.preToolUse.some((h) => h.command.includes('LOSELESS_DIR')), 'LOSELESS_DIR placeholder must be resolved');

    const unres = uninstallCursorHooks({ targetPath: hooksPath });
    assert.strictEqual(unres.removed, 3, 'Uninstall must remove all 3 Loseless Cursor entries');
    const afterUninstall = JSON.parse(fs.readFileSync(hooksPath, 'utf-8'));
    assert.deepStrictEqual(afterUninstall.hooks.preToolUse, [{ command: 'node custom-guard.js', timeout: 10 }], 'Unrelated user hook must remain after uninstall');
    assert.strictEqual(afterUninstall.hooks.sessionStart, undefined, 'Empty Loseless event arrays must be cleaned up');

    fs.writeFileSync(hooksPath, '{broken json', 'utf-8');
    assert.throws(() => installCursorHooks({ targetPath: hooksPath }), 'Malformed hooks.json must throw instead of wiping user hooks');

    fs.writeFileSync(hooksPath, JSON.stringify({ version: 1, hooks: { preToolUse: { custom: true } } }), 'utf-8');
    assert.throws(() => installCursorHooks({ targetPath: hooksPath }), 'Non-array hooks.preToolUse must throw instead of being overwritten');

    fs.writeFileSync(hooksPath, JSON.stringify({ version: 1 }), 'utf-8');
    assert.strictEqual(uninstallCursorHooks({ targetPath: hooksPath }).removed, 0, 'Uninstall on hooks-less config must succeed cleanly');

    const rawNoop = '{"version":1,"hooks":{"preToolUse":[{"command":"node custom.js"}]}}';
    fs.writeFileSync(hooksPath, rawNoop, 'utf-8');
    assert.strictEqual(uninstallCursorHooks({ targetPath: hooksPath }).removed, 0);
    assert.strictEqual(fs.readFileSync(hooksPath, 'utf-8'), rawNoop, 'No-op uninstall must not rewrite unchanged hooks.json');

    const specialPath = path.join(tmpDir, 'special.json');
    const trickyRoot = path.join(tmpDir, 'dir$&"name');
    installCursorHooks({ targetPath: specialPath, repoRoot: trickyRoot });
    const specialOut = JSON.parse(fs.readFileSync(specialPath, 'utf-8'));
    const expectedSub = process.platform === 'win32' ? 'dir$&"name' : 'dir\\$&\\"name';
    assert.ok(specialOut.hooks.preToolUse[0].command.includes(expectedSub), `LOSELESS_DIR replacement must preserve/escape $& and quotes (expected ${expectedSub})`);

    const prevRefType = process.env.GITHUB_REF_TYPE;
    const prevRefName = process.env.GITHUB_REF_NAME;
    process.env.GITHUB_REF_TYPE = 'tag';
    process.env.GITHUB_REF_NAME = 'v0.0.1';
    try {
      const mismatch = runSyncChecks(process.cwd());
      assert.strictEqual(mismatch.ok, false, 'Mismatched release tag must fail check-sync');
      assert.ok(mismatch.errors.some((e) => e.includes('Release tag v0.0.1')), 'check-sync must report tag mismatch');
    } finally {
      if (prevRefType === undefined) delete process.env.GITHUB_REF_TYPE;
      else process.env.GITHUB_REF_TYPE = prevRefType;
      if (prevRefName === undefined) delete process.env.GITHUB_REF_NAME;
      else process.env.GITHUB_REF_NAME = prevRefName;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('  ✓ TypeScript declarations, CLI binary, installers, check-sync parity, and Cursor hooks installer verified');
}

console.log('All Manifest Integrity Tests Passed Successfully.\n');
