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

  // Verify Go Native Core, GitHub Actions CI matrix, rule-copy parity, and hook manifest parity
  assert.ok(fs.existsSync(path.join(process.cwd(), 'go.mod')), 'go.mod must exist');
  const goMain = fs.readFileSync(path.join(process.cwd(), 'cmd', 'loseless', 'main.go'), 'utf-8');
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8'));
  assert.ok(goMain.includes(`const version = "${pkg.version}"`), 'cmd/loseless/main.go version must match package.json');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'internal', 'blast', 'blast.go')), 'internal/blast/blast.go must exist');
  assert.ok(fs.existsSync(path.join(process.cwd(), '.github', 'workflows', 'build.yml')), '.github/workflows/build.yml must exist');

  // Rule-copy parity check (AGENTS.md === rules/AGENTS.md)
  const rootAgents = fs.readFileSync(path.join(process.cwd(), 'AGENTS.md'), 'utf-8').replace(/\r\n/g, '\n').trim();
  const bundledAgents = fs.readFileSync(path.join(process.cwd(), 'rules', 'AGENTS.md'), 'utf-8').replace(/\r\n/g, '\n').trim();
  assert.strictEqual(rootAgents, bundledAgents, 'AGENTS.md and rules/AGENTS.md must stay byte-identical');

  // Hook manifest matcher & timeout parity (hooks.json vs claude-codex-hooks.json vs cursor-hooks.json)
  const agyHooks = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'hooks.json'), 'utf-8'));
  const ccHooks = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'hooks', 'claude-codex-hooks.json'), 'utf-8'));
  const cursorHooks = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'hooks', 'cursor-hooks.json'), 'utf-8'));
  assert.strictEqual(
    agyHooks['loseless-gate'].PreToolUse[0].matcher,
    ccHooks.hooks.PreToolUse[0].matcher,
    'PreToolUse matcher must match across hooks.json and claude-codex-hooks.json'
  );
  const allTimeouts = [
    agyHooks['loseless-session'].SessionStart[0].timeout,
    agyHooks['loseless-tracker'].PreInvocation[0].timeout,
    agyHooks['loseless-gate'].PreToolUse[0].hooks[0].timeout,
    ccHooks.hooks.SessionStart[0].hooks[0].timeout,
    ccHooks.hooks.UserPromptSubmit[0].hooks[0].timeout,
    ccHooks.hooks.PreToolUse[0].hooks[0].timeout,
    cursorHooks.hooks.sessionStart[0].timeout,
    cursorHooks.hooks.beforeSubmitPrompt[0].timeout,
    cursorHooks.hooks.preToolUse[0].timeout
  ];
  assert.ok(allTimeouts.every((t) => t >= 15), 'All hook timeouts must be >= 15s for Windows cold node start');
  console.log('  ✓ TypeScript declarations, CLI binary, installers, Go/rule/hook parity verified');
}

console.log('All Manifest Integrity Tests Passed Successfully.\n');
