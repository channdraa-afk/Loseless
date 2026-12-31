const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

// Isolate test session from active workspace so tests never pollute production state
const testSessionDir = path.join(__dirname, '.temp-test-session');
process.env.LOSELESS_SESSION_DIR = testSessionDir;

const { analyzePrompt, loadSession, saveSession, relockSession, getSessionFilePath, DEFAULT_CONFIG } = require('../hooks/loseless-mode-tracker');
const { checkToolAuthorization } = require('../hooks/loseless-pretool');
const { activate } = require('../hooks/loseless-activate');

console.log('Running Loseless Physical Hooks Test Suite...');

// Setup clean session
const sessionFile = getSessionFilePath();
try {
  if (fs.existsSync(sessionFile)) fs.unlinkSync(sessionFile);
} catch (e) {}

// Test 1: Activation hook sets Phase 1 (Locked)
{
  activate();
  const session = loadSession();
  assert.strictEqual(session.phase, 1, 'Initial session phase must be 1 (Locked)');
  assert.strictEqual(session.bypassed, false, 'Initial session must not be bypassed');
  console.log('  ✓ SessionStart activation verified (Phase 1 Locked)');
}

// Test 2: PreToolUse blocks write tools in Phase 1
{
  const check = checkToolAuthorization('write_file', 'src/core/auth.ts');
  assert.strictEqual(check.allowed, false, 'write_file must be blocked in Phase 1');
  assert.ok(check.error.includes('BLOCKED BY LOSELESS GATEKEEPER'), 'Error message must explain gatekeeper requirement');
  console.log('  ✓ PreToolUse physical block verified in Phase 1');
}

// Test 3: Fast-track micro diffs allows small non-code edits (<=5 lines) and fails closed when line count is missing
{
  const allowed = checkToolAuthorization('write_file', 'docs/README.md', null, { diffLines: 2 });
  assert.strictEqual(allowed.allowed, true, 'Small docs micro diff (<=5 lines) must be allowed');
  const unknown = checkToolAuthorization('write_file', 'docs/README.md');
  assert.strictEqual(unknown.allowed, false, 'Unknown diff size must fail closed in Phase 1');
  console.log('  ✓ Fast-track micro-diff for non-code files verified (fail-closed on unknown size)');
}

// Test 4: Critical config file (e.g. package.json) is NEVER fast-tracked
{
  const check = checkToolAuthorization('write_file', 'package.json');
  assert.strictEqual(check.allowed, false, 'Critical config file must never be fast-tracked');
  console.log('  ✓ Critical config protection boundary verified');
}

// Test 5: Typo or casual keyword does NOT unlock Phase 2
{
  const res = analyzePrompt('gas lanjut');
  assert.notStrictEqual(res.action, 'unlocked', 'Casual keyword must not unlock gate');
  const session = loadSession();
  assert.strictEqual(session.phase, 1, 'Phase must remain 1 on unauthorized input');
  console.log('  ✓ Strict anti-typo / exact-match gate verified');
}

// Test 6: Exact token unlocks Phase 2
{
  const res = analyzePrompt('Arise');
  assert.strictEqual(res.action, 'unlocked', 'Exact token Arise must unlock gate');
  assert.strictEqual(res.phase, 2, 'Session phase must transition to 2');
  const check = checkToolAuthorization('write_file', 'src/core/auth.ts');
  assert.strictEqual(check.allowed, true, 'write_file must be allowed once unlocked');
  console.log('  ✓ Exact token Arise unlocks Phase 2 and permits file write');
}

// Test 7: Auto-Relock Turn Policy (Subsequent new prompt relocks to Phase 1)
{
  const res = analyzePrompt('buat fitur baru payment gateway');
  assert.strictEqual(res.action, 'auto_relocked', 'New prompt after execution must trigger auto-relock');
  assert.strictEqual(res.phase, 1, 'Phase must reset to 1 for the new task');
  const check = checkToolAuthorization('write_file', 'src/core/auth.ts');
  assert.strictEqual(check.allowed, false, 'Write tools must be locked again in Phase 1');
  console.log('  ✓ Auto-relock turn policy verified (anti-stale unlock leak)');
}

// Test 8: Frustration detection via local patterns dataset in adaptive mode (0 token cost)
{
  relockSession();
  const adaptiveConfig = { ariseMode: 'adaptive', gateKeyword: 'Arise' };
  const res = analyzePrompt('ngapain sih pake arise ribet amat', adaptiveConfig);
  assert.strictEqual(res.action, 'frustration_detected', 'Frustration pattern must be detected in adaptive mode');

  // Verify in strict mode frustration does NOT bypass
  const strictRes = analyzePrompt('ngapain sih pake arise ribet amat');
  assert.strictEqual(strictRes.action, 'none', 'Frustration pattern must NOT offer bypass in strict mode');
  console.log('  ✓ Sentiment Radar catches user frustration in adaptive mode & enforces zero-bypass in strict mode');
}

// Test 9: Explicit bypass command unlocks execution
{
  const res = analyzePrompt('tolong bypass-arise');
  assert.strictEqual(res.action, 'bypass', 'Explicit bypass command must trigger bypass');
  assert.strictEqual(res.phase, 2, 'Bypassed session must enter phase 2');
  const check = checkToolAuthorization('write_file', 'src/core/auth.ts');
  assert.strictEqual(check.allowed, true, 'write_file must be allowed under bypass');
  console.log('  ✓ Explicit bypass command verified');
}

// Test 10: Reconciliation loop relocks session on completion keywords
{
  const res = analyzePrompt('makasih tuntas mantap');
  assert.strictEqual(res.action, 'reconciled', 'Satisfaction keyword must trigger reconciliation');
  assert.strictEqual(res.phase, 1, 'Reconciled session must return to Phase 1');
  console.log('  ✓ Reconciliation loop relocks session to Phase 1');
}

// Test 11: Conversational urgency cues blocked in strict mode & trigger instant bypass in adaptive mode
{
  relockSession();
  const strictBlock1 = analyzePrompt('Bagaimana rencana arsitektur untuk quick fix modul auth ini?');
  assert.strictEqual(strictBlock1.action, 'none', 'Strict mode must NOT bypass on casual quick fix wording');
  assert.strictEqual(strictBlock1.phase, 1, 'Strict mode must remain locked at Phase 1');

  const strictBlock2 = analyzePrompt('aku lagi ada deadline tolong beresin');
  assert.strictEqual(strictBlock2.action, 'none', 'Strict mode must NOT bypass on deadline urgency without explicit flag');

  const adaptiveConfig = { ariseMode: 'adaptive', gateKeyword: 'Arise' };
  const res1 = analyzePrompt('aku lagi ada deadline tolong beresin', adaptiveConfig);
  assert.strictEqual(res1.action, 'bypass', 'Deadline urgency must trigger instant bypass in adaptive mode');
  assert.strictEqual(res1.phase, 2, 'Session must enter Phase 2');

  const res2 = analyzePrompt('langsung mode turbo aja', adaptiveConfig);
  assert.strictEqual(res2.action, 'bypass', 'Turbo mode phrasing must trigger instant bypass in adaptive mode');
  assert.strictEqual(res2.phase, 2, 'Session must enter Phase 2');
  console.log('  ✓ Strict mode blocks conversational bypass while adaptive deadline & turbo cues trigger bypass');
}

// Test 12: Auto-relock policy strictly locks subsequent turns and clears bypass
{
  const newTurnRes = analyzePrompt('lanjut fitur berikutnya');
  assert.strictEqual(newTurnRes.action, 'auto_relocked', 'Subsequent turn must auto-relock');
  assert.strictEqual(newTurnRes.phase, 1, 'Auto-relocked session must be Phase 1');
  const session = loadSession();
  assert.strictEqual(session.phase, 1, 'Stored session phase must be 1');
  assert.strictEqual(session.bypassed, false, 'Bypass flag must be cleared on auto-relock');
  console.log('  ✓ Auto-relock policy clears bypass and enforces Phase 1 on new turns');
}

// Test 13: Path normalization & traversal defense blocks masked critical config
{
  const check = checkToolAuthorization('write_file', './subfolder/../package.json');
  assert.strictEqual(check.allowed, false, 'Masked traversal to package.json must be blocked');
  console.log('  ✓ Path traversal normalization and critical config defense verified');
}

// Test 14: Corrupted session file self-healing quarantine and recovery
{
  const testFile = getSessionFilePath();
  // Intentionally corrupt the session file
  fs.writeFileSync(testFile, 'INVALID_JSON_CORRUPTED_BYTES{{{', 'utf-8');
  const healed = loadSession();
  assert.strictEqual(healed.phase, 1, 'Corrupted session must safely fall back to Phase 1');
  assert.strictEqual(healed.bypassed, false, 'Corrupted session must not be bypassed');

  // Verify that atomic write creates valid parseable JSON
  saveSession({ phase: 2, bypassed: false, lastKeyword: 'Arise', updatedAt: Date.now() });
  const reloaded = loadSession();
  assert.strictEqual(reloaded.phase, 2, 'Reloaded session after atomic write must be intact');
  console.log('  ✓ Corrupted session self-healing quarantine and atomic write verified');
}

// Cleanup isolated test sandbox
try {
  if (fs.existsSync(sessionFile)) fs.unlinkSync(sessionFile);
  const leftoverFiles = fs.readdirSync(testSessionDir);
  for (const f of leftoverFiles) {
    try { fs.unlinkSync(path.join(testSessionDir, f)); } catch (e) {}
  }
  if (fs.existsSync(testSessionDir)) fs.rmdirSync(testSessionDir);
} catch (e) {}

// Test 15: Cross-workspace plugin isolation & SessionStart onboarding detection via stdin.cwd
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-onboard-1-'));
  try {
    const childEnv = { ...process.env };
    delete childEnv.LOSELESS_SESSION_DIR;
    delete childEnv.LOSELESS_WORKSPACE_DIR;

    const proc = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-activate.js')], {
      cwd: process.cwd(), // Simulate plugin root which ALREADY has loseless.config.json
      env: childEnv,
      input: JSON.stringify({ cwd: tempRepo, workspacePaths: [tempRepo] }),
      encoding: 'utf-8'
    });

    assert.strictEqual(proc.status, 0, 'loseless-activate.js subprocess must exit 0');
    assert.ok(proc.stdout.includes('PROACTIVE_ONBOARDING_REQUIRED'), 'Missing loseless.config.json in stdin.cwd must trigger PROACTIVE_ONBOARDING_REQUIRED');
    const createdSession = path.join(tempRepo, '.loseless', 'session.json');
    assert.ok(fs.existsSync(createdSession), 'Session state must be isolated inside user workspaceDir, not plugin root');
    const parsedSession = JSON.parse(fs.readFileSync(createdSession, 'utf-8'));
    assert.strictEqual(parsedSession.phase, 1, 'New unconfigured workspace must initialize at Phase 1');
    assert.strictEqual(parsedSession.onboardingPrompted, true, 'onboardingPrompted flag must be recorded');
    console.log('  ✓ Cross-workspace SessionStart onboarding & stdin.cwd isolation verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 16: PreInvocation fallback onboarding triggers once when SessionStart did not fire
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-onboard-2-'));
  try {
    const childEnv = { ...process.env };
    delete childEnv.LOSELESS_SESSION_DIR;
    delete childEnv.LOSELESS_WORKSPACE_DIR;

    const turn1 = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-mode-tracker.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({ cwd: tempRepo, lastUserInput: 'tolong rapikan kode php ini' }),
      encoding: 'utf-8'
    });
    assert.strictEqual(turn1.status, 0);
    assert.ok(turn1.stdout.includes('PROACTIVE_ONBOARDING_REQUIRED'), 'First PreInvocation turn in unconfigured repo must trigger onboarding directive');

    const turn2 = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-mode-tracker.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({ cwd: tempRepo, lastUserInput: 'lanjut cek auth' }),
      encoding: 'utf-8'
    });
    assert.strictEqual(turn2.status, 0);
    assert.strictEqual(turn2.stdout.trim(), '', 'Subsequent turn must not repeat onboarding directive spam');
    console.log('  ✓ PreInvocation fallback onboarding triggers exactly once on unconfigured workspace');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 17: hooks.json PreToolUse matcher skips read-only tools and targets mutation tools
{
  const hooksJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'hooks.json'), 'utf-8'));
  const matcherStr = hooksJson['loseless-gate'].PreToolUse[0].matcher;
  assert.notStrictEqual(matcherStr, '*', 'PreToolUse matcher must never use blanket wildcard *');
  const matcherRegex = new RegExp(`^(?:${matcherStr})$`);
  assert.strictEqual(matcherRegex.test('read_file'), false, 'read_file must bypass PreToolUse hook');
  assert.strictEqual(matcherRegex.test('grep_search'), false, 'grep_search must bypass PreToolUse hook');
  assert.strictEqual(matcherRegex.test('list_dir'), false, 'list_dir must bypass PreToolUse hook');
  assert.strictEqual(matcherRegex.test('write_file'), true, 'write_file must be intercepted by PreToolUse hook');
  assert.strictEqual(matcherRegex.test('edit_file'), true, 'edit_file must be intercepted by PreToolUse hook');
  assert.strictEqual(matcherRegex.test('run_command'), true, 'run_command must be intercepted by PreToolUse hook');
  console.log('  ✓ hooks.json PreToolUse matcher targets mutation tools and exempts read-only tools');
}

// Test 18 (V1-02): Agent rules and oversized doc diffs are never fast-tracked in Phase 1
{
  relockSession();
  const blockedTargets = ['rules/AGENTS.md', 'AGENTS.md', 'CLAUDE.md', 'skills/loseless/SKILL.md', 'hooks.json', '.cursorrules'];
  for (const target of blockedTargets) {
    const res = checkToolAuthorization('write_file', target);
    assert.strictEqual(res.allowed, false, `${target} must never be fast-tracked in Phase 1`);
  }
  const bigDocRes = checkToolAuthorization('write_file', 'docs/README.md', null, { diffLines: 25 });
  assert.strictEqual(bigDocRes.allowed, false, 'Oversized markdown edits (>5 lines) must be blocked in Phase 1');
  const smallDocRes = checkToolAuthorization('write_file', 'docs/README.md', null, { diffLines: 2 });
  assert.strictEqual(smallDocRes.allowed, true, 'Small non-critical markdown micro-diff (<=5 lines) must pass');
  console.log('  ✓ Agent rule protection & micro-diff line-limit enforcement verified');
}

// Test 19 (V1-01): Delete tools and mutating shell/browser commands blocked in Phase 1 while read-only cmds allowed
{
  relockSession();
  assert.strictEqual(checkToolAuthorization('delete_file', 'src/index.js').allowed, false, 'delete_file must be blocked in Phase 1');
  assert.strictEqual(checkToolAuthorization('delete_file', 'docs/README.md').allowed, false, 'delete_file on markdown must never be fast-tracked');
  assert.strictEqual(checkToolAuthorization('remove_file', 'assets/logo.svg').allowed, false, 'remove_file on svg must never be fast-tracked');
  assert.strictEqual(checkToolAuthorization('multi_replace_file_content', 'src/index.js').allowed, false, 'multi_replace_file_content must be blocked in Phase 1');
  assert.strictEqual(checkToolAuthorization('str_replace_editor', 'src/index.js').allowed, false, 'str_replace_editor must be blocked in Phase 1');

  const mutatingCmds = [
    'rm -rf src/',
    '  rm -rf src/',
    '@del a.txt',
    '@rm -f a.txt',
    '@mkdir foo',
    '  powershell.exe -Command "Remove-Item src"',
    'git status\nrm -rf src/',
    'echo $(rm -rf src/)',
    'powershell -Command "Remove-Item src -Recurse"',
    'powershell -Command Remove-Item src -Recurse',
    'cmd /c "del a.js"',
    'cmd /c del a.js',
    'sh -c "rm -rf src"',
    'sh -c rm -rf src',
    '/bin/sh -c "rm -rf src"',
    '/usr/bin/bash -c "rm -rf src"',
    'C:\\Windows\\System32\\cmd.exe /c del a.js',
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -Command Remove-Item src',
    '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "Remove-Item src"',
    '& "C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "Remove-Item src"',
    'powershell.exe -Command "& { Remove-Item src }"',
    'powershell.exe -Command "if ($true) { Remove-Item src }"',
    '"powershell.exe" -Command "Remove-Item src"',
    "'sh' -c 'rm -rf src'",
    'sh -c "if [ -f a ]; then rm a; fi"',
    'bash -c "for f in *.log; do rm $f; done"',
    'sh -c "if false; then echo ok; else rm a; fi"',
    'cmd /c "if exist a.txt del a.txt"',
    'cmd /c "for %f in (*.tmp) do del %f"',
    'cmd /c if exist "C:\\Temp Files\\tmp.txt" del "C:\\Temp Files\\tmp.txt"',
    'cmd /c "for %f in (*.tmp) do @del %f"',
    'cmd /c "for %f in (*.tmp) do (@del %f)"',
    'cmd /c "if exist a.txt (@del a.txt)"',
    'cmd /c "(@del a.txt)"',
    'cmd /c "echo ok & @del a.txt"',
    'cmd /c "for %f in (*.tmp) do if exist %f del %f"',
    'echo hi > /dev/null; echo x > a.txt',
    'echo a > NUL.txt',
    'echo a > nul.md',
    'echo a > /dev/null.txt',
    'git status > /dev/null/foo',
    'ls > /dev/null2',
    'bash -lc "rm -rf src"',
    'sh -ec "rm -rf src"',
    'node -e "require(\'fs\').appendFileSync(\'a.js\', \'x\')"',
    'echo "hacked" > server.js',
    'sed -i "s/a/b/g" app.js',
    'git commit -m "sneaky"',
    'git checkout -- README.md',
    'git checkout -- .',
    'agent-browser click @e4',
    'agent-browser fill @e2 "test"'
  ];
  for (const cmd of mutatingCmds) {
    const check = checkToolAuthorization('run_command', '', null, { commandLine: cmd });
    assert.strictEqual(check.allowed, false, `Mutating command must be blocked in Phase 1: ${cmd}`);
  }

  const readOnlyCmds = [
    'git status',
    'npm test 2>/dev/null',
    'git status > /dev/null',
    'git status 2> /dev/null',
    'echo ok > NUL',
    'sh -c "echo ok > /dev/null"',
    '(git status > /dev/null)',
    'cmd /c "if exist \\"a b.txt\\" echo hi"',
    'cmd /c "for %f in (*.js) do echo rm %f"',
    'rg "->" scripts/',
    'rg "rm " scripts/',
    'rg "sh -c \'rm -rf\'" .',
    'rg "/bin/sh -c rm" .',
    'rg "\\"C:\\Program Files\\PowerShell\\7\\pwsh.exe\\" -Command Remove-Item" .',
    'powershell -Command "Write-Host \'check -c rm\'"',
    'bash --version && echo "usage: -c rm"',
    'echo "please do copy"',
    'rg "then rm" .',
    'rg "@del" .',
    'agent-browser open http://localhost:5173',
    'agent-browser snapshot -i'
  ];
  for (const cmd of readOnlyCmds) {
    const check = checkToolAuthorization('run_command', '', null, { commandLine: cmd });
    assert.strictEqual(check.allowed, true, `Read-only command must stay allowed in Phase 1: ${cmd}`);
  }
  console.log('  ✓ Mutating shell/browser/delete commands blocked while read-only inspection stays allowed');
}

// Test 20 (V1-03): Word-boundary matching prevents substring collisions & escapes regex metacharacters
{
  relockSession();
  const gossipRes = analyzePrompt('implementasikan gossip protocol untuk distributed cluster');
  assert.notStrictEqual(gossipRes.action, 'reconciled', 'Word "gossip" must not match "sip"');

  const undoneRes = analyzePrompt('verify why cache state is undone');
  assert.notStrictEqual(undoneRes.action, 'reconciled', 'Word "undone" must not match "done"');

  const capsRes = analyzePrompt('I KNOW how it handles timeouts', { ariseMode: 'adaptive', gateKeyword: 'Arise' });
  assert.notStrictEqual(capsRes.action, 'frustration_detected', 'Substring "NOW" inside "KNOW" must not trigger impatience alert');

  const metaRes = analyzePrompt('check status', { ariseMode: 'strict', gateKeyword: 'Arise(?' });
  assert.strictEqual(metaRes.action, 'none', 'Regex metacharacters in gateKeyword must never throw SyntaxError');
  console.log('  ✓ Word-boundary anti-collision & regex-safe gateKeyword verified');
}

// Test 21: End-to-end PreToolUse subprocess blocks mutating shell/file calls via Antigravity stdin payload
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-pretool-e2e-'));
  try {
    const childEnv = { ...process.env };
    delete childEnv.LOSELESS_SESSION_DIR;
    delete childEnv.LOSELESS_WORKSPACE_DIR;

    const proc = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf src/' } }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(proc.status, 1, 'Mutating PreToolUse subprocess must exit with code 1');
    const out = JSON.parse(proc.stdout);
    assert.strictEqual(out.decision, 'deny', 'PreToolUse stdout JSON must report decision: deny');
    console.log('  ✓ End-to-end PreToolUse stdin/stdout subprocess enforcement verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 22: Default strict mode, scoped negation in both strict & adaptive, and explicit flags inside normal prompts
{
  relockSession();
  assert.strictEqual(DEFAULT_CONFIG.ariseMode, 'strict', 'Unconfigured workspaces must default to strict mode');
  const adaptiveConfig = { ariseMode: 'adaptive', gateKeyword: 'Arise' };
  for (const prompt of [
    "don't bypass arise please",
    'explain why skip gate is risky',
    'do not --bypass-arise',
    "don't use --bypass-arise",
    'never pass --skip-gate',
    'do not run --bypass-arise',
    'jangan pakai bypass-arise',
    'tidak pakai --bypass-arise',
    'ga pakai --skip-gate',
    'gak pakai --bypass-arise',
    'not using --bypass-arise',
    "don't pass --skip-gate or --bypass-arise",
    'jangan pakai --skip-gate atau --bypass-arise',
    'without --skip-gate or --bypass-arise',
    'tanpa --skip-gate atau --bypass-arise',
    "don't bypass-arise or --skip-gate",
    "don't use '--bypass-arise'",
    "don't run `--skip-gate`",
    "don't pass --skip-gate, --bypass-arise",
    "don't use --skip-gate, or --bypass-arise",
    'without --skip-gate, or --bypass-arise',
    'jangan pakai --skip-gate, atau --bypass-arise',
    'do not pass --skip-gate, nor --bypass-arise',
    "don't pass --skip-gate/--bypass-arise",
    'avoid --skip-gate',
    'no --skip-gate',
    'jangan pernah pakai --skip-gate',
    'tidak perlu --skip-gate',
    "don't turn on --bypass-arise",
    'what does --skip-gate do?',
    'how does --bypass-arise work?',
    'without --skip-gate'
  ]) {
    const strictRes = analyzePrompt(prompt);
    assert.strictEqual(strictRes.action, 'none', `Strict mode must not bypass on prose/negation: ${prompt}`);
    assert.strictEqual(strictRes.phase, 1);

    const adaptiveRes = analyzePrompt(prompt, adaptiveConfig);
    assert.notStrictEqual(adaptiveRes.action, 'bypass', `Adaptive mode must not bypass on negated prose: ${prompt}`);
    assert.strictEqual(adaptiveRes.phase, 1);
  }
  for (const prompt of ['tidak ada deadline, santai aja', 'ga ada deadline', 'gak ada deadline', 'without skip gate', 'explain bypass arise', 'how do I skip gate?']) {
    const adaptiveRes = analyzePrompt(prompt, adaptiveConfig);
    assert.notStrictEqual(adaptiveRes.action, 'bypass', `Adaptive mode must not bypass on negated urgency: ${prompt}`);
    assert.strictEqual(adaptiveRes.phase, 1);
  }
  relockSession();
  assert.strictEqual(analyzePrompt('no problem, on a deadline', adaptiveConfig).action, 'bypass', 'Adaptive deadline phrase with unrelated "no problem" must still bypass');
  for (const flagPrompt of ['fix button not clickable --skip-gate', 'jangan lupa cek null --bypass-arise', "don't use foo, --skip-gate"]) {
    relockSession();
    const res = analyzePrompt(flagPrompt);
    assert.strictEqual(res.action, 'bypass', `Explicit flag inside normal bug prompt must still work: ${flagPrompt}`);
    assert.strictEqual(res.phase, 2);
  }
  relockSession();
  console.log('  ✓ Default strict mode, scoped negation (strict & adaptive), and explicit flags verified');
}

// Test 23: Array edit payloads (Edits / ReplacementChunks / deletions / unknown keys) & TargetFile/AbsolutePath/filePath parsing
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-arrays-'));
  try {
    const childEnv = { ...process.env };
    delete childEnv.LOSELESS_SESSION_DIR;
    delete childEnv.LOSELESS_WORKSPACE_DIR;

    const multiEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'edit_file',
          args: { TargetFile: 'docs/README.md', Edits: [{ Replacement: 'a\nb\nc\nd\ne\nf' }] }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(multiEdit.status, 1, 'Oversized Edits array on markdown must be blocked in Phase 1');

    const deleteEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'edit_file',
          args: { TargetFile: 'docs/README.md', Edits: [{ Target: '1\n2\n3\n4\n5\n6', Replacement: '' }] }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(deleteEdit.status, 1, 'Large deletion via Replacement: "" must be blocked in Phase 1');

    const stubEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'edit_file',
          args: { TargetFile: 'docs/README.md', Edits: [{ Target: '1\n2\n3\n4\n5\n6', Replacement: ' ' }] }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(stubEdit.status, 1, 'Large deletion via 1-char stub Replacement in Edits must be blocked in Phase 1');

    const singleStubEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'edit_file',
          args: { TargetFile: 'docs/README.md', Target: '1\n2\n3\n4\n5\n6', Replacement: ' ' }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(singleStubEdit.status, 1, 'Large single-edit deletion via 1-char stub Replacement must be blocked in Phase 1');

    const strReplaceStubEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'str_replace_editor',
          args: { path: 'docs/README.md', old_str: '1\n2\n3\n4\n5\n6\n7\n8\n9\n10', new_str: ' ' }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(strReplaceStubEdit.status, 1, 'Large str_replace_editor deletion via 1-char new_str stub must be blocked in Phase 1');

    const unknownShape = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'edit_file',
          args: { TargetFile: 'docs/README.md', Edits: [{ new_str: 'x' }] }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(unknownShape.status, 1, 'Unknown Edits item shape must fail closed in Phase 1');

    const chunksEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'multi_replace_file_content',
          args: { AbsolutePath: 'docs/README.md', ReplacementChunks: [{ ReplacementContent: '1\n2\n3' }, { ReplacementContent: '4\n5\n6' }] }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(chunksEdit.status, 1, 'Oversized ReplacementChunks total on markdown must be blocked in Phase 1');

    const ruleEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: {
          name: 'edit_file',
          args: { filePath: 'AGENTS.md', Content: 'override' }
        }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(ruleEdit.status, 1, 'filePath pointing to AGENTS.md must be blocked in Phase 1');

    const longReadme = path.join(tempRepo, 'README.md');
    fs.writeFileSync(longReadme, Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join('\n'), 'utf-8');
    const overwriteReadme = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: { name: 'write_file', args: { Path: longReadme, Content: ' ', Overwrite: true } }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(overwriteReadme.status, 1, 'write_file overwrite of an existing README.md must be blocked in Phase 1');

    const claudeEnv = { ...childEnv, CLAUDE_PLUGIN_ROOT: process.cwd() };
    const claudeOverwrite = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: claudeEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: { name: 'Write', args: { file_path: longReadme, content: ' ' } }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(claudeOverwrite.status, 0);
    assert.strictEqual(JSON.parse(claudeOverwrite.stdout).hookSpecificOutput.permissionDecision, 'deny', 'Claude Write overwrite of an existing README.md must be denied in Phase 1');

    const claudeSmallEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: claudeEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: { name: 'Edit', args: { file_path: 'docs/README.md', old_string: 'typo', new_string: 'fixed' } }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(claudeSmallEdit.status, 0);
    assert.strictEqual(claudeSmallEdit.stdout.trim(), '{}', 'Claude 1-line Edit on non-code doc must fast-track in Phase 1');

    const claudeBigEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: claudeEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: { name: 'Edit', args: { file_path: 'docs/README.md', old_string: '1\n2\n3\n4\n5\n6', new_string: ' ' } }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(claudeBigEdit.status, 0);
    assert.strictEqual(JSON.parse(claudeBigEdit.stdout).hookSpecificOutput.permissionDecision, 'deny', 'Claude 6-line Edit deletion must be denied in Phase 1');

    const claudeMultiEdit = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: claudeEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        toolCall: { name: 'MultiEdit', args: { file_path: 'docs/README.md', edits: [{ old_string: '1\n2\n3', new_string: 'a' }, { old_string: '4\n5\n6', new_string: 'b' }] } }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(claudeMultiEdit.status, 0);
    assert.strictEqual(JSON.parse(claudeMultiEdit.stdout).hookSpecificOutput.permissionDecision, 'deny', 'Claude 6-line MultiEdit must be denied in Phase 1');

    const claudeReplaceAll = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: claudeEnv,
      input: JSON.stringify({
        cwd: tempRepo,
        tool_name: 'Edit',
        tool_input: { file_path: 'docs/README.md', old_string: 'the', new_string: '', replace_all: true }
      }),
      encoding: 'utf-8'
    });
    assert.strictEqual(claudeReplaceAll.status, 0);
    assert.strictEqual(JSON.parse(claudeReplaceAll.stdout).hookSpecificOutput.permissionDecision, 'deny', 'Claude Edit with replace_all: true must fail closed in Phase 1');
    console.log('  ✓ Array edit line-count caps, deletions, unknown shapes, & path resolution verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 24: Host-aware stdout schemas for Claude Code and Cursor
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-hosts-'));
  try {
    const baseEnv = { ...process.env };
    delete baseEnv.LOSELESS_SESSION_DIR;
    delete baseEnv.LOSELESS_WORKSPACE_DIR;
    delete baseEnv.CLAUDE_PLUGIN_ROOT;
    delete baseEnv.PLUGIN_DATA;
    delete baseEnv.CURSOR_VERSION;

    const claudeEnv = { ...baseEnv, CLAUDE_PLUGIN_ROOT: process.cwd() };
    const claudeDeny = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: claudeEnv,
      input: JSON.stringify({ cwd: tempRepo, toolCall: { name: 'Write', args: { file_path: 'src/a.js' } } }),
      encoding: 'utf-8'
    });
    assert.strictEqual(claudeDeny.status, 0, 'Claude Code structured deny JSON must exit 0 so stdout is parsed');
    assert.strictEqual(JSON.parse(claudeDeny.stdout).hookSpecificOutput.permissionDecision, 'deny');

    const cursorEnv = { ...baseEnv, CURSOR_VERSION: '3.20.0', CURSOR_PROJECT_DIR: tempRepo };
    const cursorDeny = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: process.cwd(),
      env: cursorEnv,
      input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 'src/a.js' } }),
      encoding: 'utf-8'
    });
    assert.strictEqual(cursorDeny.status, 0, 'Cursor structured deny JSON must exit 0 so stdout is parsed');
    assert.strictEqual(JSON.parse(cursorDeny.stdout).permission, 'deny');

    const claudeStart = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-activate.js')], {
      cwd: process.cwd(),
      env: claudeEnv,
      input: JSON.stringify({ cwd: tempRepo }),
      encoding: 'utf-8'
    });
    assert.strictEqual(claudeStart.status, 0);
    assert.ok(claudeStart.stdout.startsWith('[Loseless] Active.'), 'Claude Code SessionStart must emit raw text');

    const cursorPrompt = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-mode-tracker.js')], {
      cwd: process.cwd(),
      env: cursorEnv,
      input: JSON.stringify({ prompt: 'Arise' }),
      encoding: 'utf-8'
    });
    assert.strictEqual(cursorPrompt.status, 0);
    const cursorOut = JSON.parse(cursorPrompt.stdout);
    assert.strictEqual(cursorOut.continue, true, 'Cursor prompt hook must emit continue: true');
    assert.ok(cursorOut.additional_context.includes('Phase 2 active'));
    console.log('  ✓ Host-aware Claude Code and Cursor output formats verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 25: Async stdin preserves split UTF-8 BOM + multibyte chars without hanging
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-utf8-'));
  try {
    const childEnv = { ...process.env };
    delete childEnv.LOSELESS_SESSION_DIR;
    delete childEnv.LOSELESS_WORKSPACE_DIR;
    const payload = { cwd: tempRepo, lastUserInput: 'Arise' };
    const bytes = [...Buffer.from('\uFEFF' + JSON.stringify(payload))];
    const entry = path.join(process.cwd(), 'hooks', 'loseless-mode-tracker.js');
    const source = `
      const { Readable } = require('node:stream');
      const chunks = ${JSON.stringify(bytes)}.map(b => Buffer.from([b]));
      Object.defineProperty(process, 'stdin', { value: Readable.from(chunks, { objectMode: false }) });
      const { readStdinPayload, analyzePrompt } = require(${JSON.stringify(entry)});
      readStdinPayload().then(({ json }) => {
        const res = analyzePrompt(json?.lastUserInput || '', null, json?.cwd);
        process.stdout.write(JSON.stringify(res));
      });
    `;
    const res = spawnSync(process.execPath, ['-e', source], { env: childEnv, encoding: 'utf-8', timeout: 5000 });
    assert.strictEqual(res.status, 0, res.stderr || 'Split UTF-8 stdin subprocess must exit 0');
    assert.ok(res.stdout.includes('Phase 2 active'), 'Split BOM payload must still unlock Phase 2');
    console.log('  ✓ Split UTF-8 BOM async stdin decoding verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 26: Malformed or truncated JSON on stdin fails closed in Phase 1
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-malformed-'));
  try {
    const childEnv = { ...process.env };
    delete childEnv.LOSELESS_SESSION_DIR;
    delete childEnv.LOSELESS_WORKSPACE_DIR;
    const proc = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-pretool.js')], {
      cwd: tempRepo,
      env: childEnv,
      input: '{"toolCall":{"name":"write_file',
      encoding: 'utf-8'
    });
    assert.strictEqual(proc.status, 1, 'Malformed JSON payload must fail closed in Phase 1');
    assert.strictEqual(JSON.parse(proc.stdout).decision, 'deny', 'Malformed JSON must emit deny decision');
    console.log('  ✓ Malformed/truncated JSON stdin fail-closed guard verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 27: Zero-dependency codebase map prioritizes shared dirs, supports CJS/ESM, and obeys LOSELESS_MAP_CHARS=0
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-map-'));
  try {
    fs.mkdirSync(path.join(tempRepo, 'utils'), { recursive: true });
    fs.mkdirSync(path.join(tempRepo, 'features'), { recursive: true });
    fs.mkdirSync(path.join(tempRepo, 'src', 'my utils'), { recursive: true });
    fs.mkdirSync(path.join(tempRepo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(tempRepo, 'utils', 'hash.js'), 'function hashToken() {}\nmodule.exports = { hashToken };\n', 'utf-8');
    fs.writeFileSync(path.join(tempRepo, 'src', 'my utils', 'helper.js'), 'export function spacedHelper() {}\n', 'utf-8');
    fs.writeFileSync(path.join(tempRepo, 'features', 'billing.ts'), 'export function chargeCard() {}\n', 'utf-8');
    fs.writeFileSync(path.join(tempRepo, 'tests', 'ignored.js'), 'export function hiddenTestHelper() {}\n', 'utf-8');

    const { buildMap } = require('../hooks/loseless-map');
    const prevBudget = process.env.LOSELESS_MAP_CHARS;
    delete process.env.LOSELESS_MAP_CHARS;
    const map = buildMap(tempRepo);
    assert.ok(map.includes('utils/: hashToken'), 'Map must index CommonJS module.exports');
    assert.ok(map.includes('spacedHelper'), 'Map must index paths containing spaces');
    assert.ok(map.includes('features/: chargeCard'), 'Map must index ESM exports');
    assert.ok(!map.includes('hiddenTestHelper'), 'Map must skip tests/ directories');
    assert.ok(map.indexOf('utils/') < map.indexOf('features/'), 'Shared folders must be listed before feature folders');

    process.env.LOSELESS_MAP_CHARS = '   ';
    assert.ok(buildMap(tempRepo).includes('hashToken'), 'Whitespace LOSELESS_MAP_CHARS must fall back to default budget');

    process.env.LOSELESS_MAP_CHARS = '120';
    const capped = buildMap(tempRepo);
    assert.ok(capped.length <= 120, `Map must stay within LOSELESS_MAP_CHARS including header/footer (got ${capped.length})`);

    // Exact-fit budget must include all folders without dropping one for an unneeded footer
    const tightRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-map-tight-'));
    try {
      fs.mkdirSync(path.join(tightRepo, 'utils'), { recursive: true });
      fs.mkdirSync(path.join(tightRepo, 'ui'), { recursive: true });
      fs.writeFileSync(path.join(tightRepo, 'utils', 'u.js'), 'export function sharedHelper() {}\n', 'utf-8');
      fs.writeFileSync(path.join(tightRepo, 'ui', 'c.js'), 'export const x = 1;\n', 'utf-8');
      delete process.env.LOSELESS_MAP_CHARS;
      const full = buildMap(tightRepo);
      process.env.LOSELESS_MAP_CHARS = String(full.length + 2);
      assert.strictEqual(buildMap(tightRepo), full, 'Map fitting under budget must not drop folders for an unused footer');
    } finally {
      fs.rmSync(tightRepo, { recursive: true, force: true });
    }

    process.env.LOSELESS_MAP_CHARS = '0';
    assert.strictEqual(buildMap(tempRepo), '', 'LOSELESS_MAP_CHARS=0 must disable map output');
    if (prevBudget === undefined) delete process.env.LOSELESS_MAP_CHARS;
    else process.env.LOSELESS_MAP_CHARS = prevBudget;

    // Sort must precede MAX_FILES slice (4000+) so shared src/core/ survives alphabetical aaa/ flood
    const bigRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-map-big-'));
    try {
      fs.mkdirSync(path.join(bigRepo, 'aaa'), { recursive: true });
      fs.mkdirSync(path.join(bigRepo, 'src', 'core'), { recursive: true });
      for (let i = 0; i < 4002; i++) {
        fs.writeFileSync(path.join(bigRepo, 'aaa', `f${String(i).padStart(4, '0')}.js`), 'export const x = 1;\n', 'utf-8');
      }
      fs.writeFileSync(path.join(bigRepo, 'src', 'core', 'entry.js'), 'export function coreInit() {}\n', 'utf-8');
      const bigMap = buildMap(bigRepo);
      assert.ok(bigMap.includes('src/core/: coreInit'), 'Shared src/core/ must survive >4000 alphabetical files');
    } finally {
      fs.rmSync(bigRepo, { recursive: true, force: true });
    }

    const childEnv = { ...process.env, LOSELESS_WORKSPACE_DIR: tempRepo };
    delete childEnv.LOSELESS_SESSION_DIR;
    delete childEnv.LOSELESS_MAP_CHARS;
    const actProc = spawnSync(process.execPath, [path.join(process.cwd(), 'hooks', 'loseless-activate.js')], {
      cwd: process.cwd(),
      env: childEnv,
      input: JSON.stringify({ cwd: tempRepo }),
      encoding: 'utf-8'
    });
    assert.strictEqual(actProc.status, 0);
    assert.ok(actProc.stdout.includes('Codebase map'), 'SessionStart must include codebase map when exports exist');
    console.log('  ✓ Codebase map indexing, shared-folder priority, and LOSELESS_MAP_CHARS=0 verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Test 28: SubagentStart hook injects rules, respects LOSELESS_SUBAGENT_MATCHER, skips off mode, and fails open on bad regex
{
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'loseless-subagent-'));
  try {
    const baseEnv = { ...process.env, CLAUDE_PLUGIN_ROOT: process.cwd() };
    delete baseEnv.LOSELESS_SESSION_DIR;
    delete baseEnv.LOSELESS_WORKSPACE_DIR;
    delete baseEnv.LOSELESS_SUBAGENT_MATCHER;
    delete baseEnv.CURSOR_VERSION;

    const subScript = path.join(process.cwd(), 'hooks', 'loseless-subagent.js');
    const plain = spawnSync(process.execPath, [subScript], {
      cwd: process.cwd(),
      env: baseEnv,
      input: JSON.stringify({ cwd: tempRepo }),
      encoding: 'utf-8',
      timeout: 5000
    });
    assert.strictEqual(plain.status, 0);
    const plainOut = JSON.parse(plain.stdout);
    assert.strictEqual(plainOut.hookSpecificOutput.hookEventName, 'SubagentStart');
    assert.ok(plainOut.hookSpecificOutput.additionalContext.includes('Phase 1'));

    const wsMatcherEnv = { ...baseEnv, LOSELESS_SUBAGENT_MATCHER: '   ' };
    const wsMatcher = spawnSync(process.execPath, [subScript], {
      cwd: process.cwd(),
      env: wsMatcherEnv,
      input: JSON.stringify({ cwd: tempRepo, agent_type: 'Explore' }),
      encoding: 'utf-8'
    });
    assert.strictEqual(wsMatcher.status, 0);
    assert.ok(wsMatcher.stdout.includes('SubagentStart'), 'Whitespace LOSELESS_SUBAGENT_MATCHER must be treated as unset');

    const matchEnv = { ...baseEnv, LOSELESS_SUBAGENT_MATCHER: 'explore|research' };
    const matched = spawnSync(process.execPath, [subScript], {
      cwd: tempRepo,
      env: matchEnv,
      input: JSON.stringify({ cwd: tempRepo, agent_type: 'Explore' }),
      encoding: 'utf-8'
    });
    assert.strictEqual(matched.status, 0);
    assert.ok(matched.stdout.includes('SubagentStart'), 'Matching agent_type must receive subagent context');

    const skipped = spawnSync(process.execPath, [subScript], {
      cwd: tempRepo,
      env: matchEnv,
      input: JSON.stringify({ cwd: tempRepo, agent_type: 'formatter' }),
      encoding: 'utf-8'
    });
    assert.strictEqual(skipped.status, 0);
    assert.strictEqual(skipped.stdout.trim(), '', 'Non-matching agent_type must be skipped');

    const badRegexEnv = { ...baseEnv, LOSELESS_SUBAGENT_MATCHER: '[invalid(' };
    const badRegex = spawnSync(process.execPath, [subScript], {
      cwd: tempRepo,
      env: badRegexEnv,
      input: JSON.stringify({ cwd: tempRepo, agent_type: 'formatter' }),
      encoding: 'utf-8'
    });
    assert.strictEqual(badRegex.status, 0);
    assert.ok(badRegex.stdout.includes('SubagentStart'), 'Invalid matcher regex must fail open and inject context');

    fs.writeFileSync(path.join(tempRepo, 'loseless.config.json'), JSON.stringify({ ariseMode: 'off' }), 'utf-8');
    const offRes = spawnSync(process.execPath, [subScript], {
      cwd: process.cwd(),
      env: baseEnv,
      input: JSON.stringify({ cwd: tempRepo }),
      encoding: 'utf-8'
    });
    assert.strictEqual(offRes.status, 0);
    assert.strictEqual(offRes.stdout.trim(), '', 'ariseMode: off in stdin.cwd must inject nothing even when hook cwd differs');
    console.log('  ✓ SubagentStart context injection, matcher scoping, bad-regex fail-open, and off mode verified');
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// Final isolated test sandbox cleanup
try {
  if (fs.existsSync(sessionFile)) fs.unlinkSync(sessionFile);
  if (fs.existsSync(testSessionDir)) {
    const leftoverFiles = fs.readdirSync(testSessionDir);
    for (const f of leftoverFiles) {
      try { fs.unlinkSync(path.join(testSessionDir, f)); } catch (e) {}
    }
    fs.rmdirSync(testSessionDir);
  }
} catch (e) {}

console.log('All Physical Hooks Tests Passed Successfully.\n');
