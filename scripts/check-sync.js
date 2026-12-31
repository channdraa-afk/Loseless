#!/usr/bin/env node

/**
 * Loseless Single Parity & Sync Guard
 * Verifies version agreement (JSON + Go + optional release tag), rule-copy
 * byte parity, rule invariants across AGENTS.md and SKILL.md, and hook
 * manifest matcher/timeout parity across all supported hosts.
 */

const fs = require('fs');
const path = require('path');

const PINNED_SEMVER = /^\d+\.\d+\.\d+$/;
const JSON_VERSION_FILES = ['package.json', 'plugin.json', 'gemini-extension.json'];
const INVARIANTS = [
  'npm run blast-radius',
  'ceiling:',
  'validation at trust boundaries',
  'prevents data loss',
  'security',
  'accessibility',
  'auto-clarity fallback'
];

function readText(root, relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function readJson(root, relPath) {
  return JSON.parse(readText(root, relPath));
}

function runSyncChecks(root = path.resolve(__dirname, '..'), options = {}) {
  const errors = [];
  const invariants = options.invariants || INVARIANTS;

  // 1. Version parity across JSON manifests and Go CLI
  const versions = [];
  for (const rel of JSON_VERSION_FILES) {
    try {
      const ver = readJson(root, rel).version;
      if (typeof ver !== 'string' || !PINNED_SEMVER.test(ver)) {
        errors.push(`${rel}: version must be pinned X.Y.Z semver, got ${JSON.stringify(ver)}`);
      }
      versions.push([rel, ver]);
    } catch (e) {
      errors.push(`${rel}: ${e.message}`);
    }
  }

  try {
    const goMain = readText(root, 'cmd/loseless/main.go');
    const goMatch = goMain.match(/const\s+version\s*=\s*"([^"]+)"/);
    const goVer = goMatch ? goMatch[1] : null;
    if (!goVer || !PINNED_SEMVER.test(goVer)) {
      errors.push(`cmd/loseless/main.go: missing or invalid pinned version (${JSON.stringify(goVer)})`);
    }
    versions.push(['cmd/loseless/main.go', goVer]);
  } catch (e) {
    errors.push(`cmd/loseless/main.go: ${e.message}`);
  }

  const distinct = [...new Set(versions.map(([, v]) => v).filter(Boolean))];
  if (distinct.length > 1) {
    errors.push(`Version mismatch: ${versions.map(([f, v]) => `${f}=${v}`).join(', ')}`);
  }
  const sharedVersion = distinct.length === 1 ? distinct[0] : null;

  if (sharedVersion && process.env.GITHUB_REF_TYPE === 'tag') {
    const tag = process.env.GITHUB_REF_NAME || '';
    const tagVer = tag.replace(/^v/, '');
    if (PINNED_SEMVER.test(tagVer) && tagVer !== sharedVersion) {
      errors.push(`Release tag ${tag} does not match pinned version ${sharedVersion}`);
    }
  }

  // 2. Rule-copy parity (AGENTS.md === rules/AGENTS.md)
  let rootAgents = '';
  let skillText = '';
  try {
    rootAgents = readText(root, 'AGENTS.md').trim();
    const bundledAgents = readText(root, 'rules/AGENTS.md').trim();
    if (rootAgents !== bundledAgents) {
      errors.push('AGENTS.md and rules/AGENTS.md have drifted (must stay byte-identical)');
    }
  } catch (e) {
    errors.push(`Rule parity check failed: ${e.message}`);
  }

  // 3. Invariant canary phrases across AGENTS.md and skills/loseless/SKILL.md
  try {
    skillText = readText(root, 'skills/loseless/SKILL.md');
    for (const phrase of invariants) {
      const needle = phrase.toLowerCase();
      if (!rootAgents.toLowerCase().includes(needle)) {
        errors.push(`AGENTS.md is missing invariant: "${phrase}"`);
      }
      if (!skillText.toLowerCase().includes(needle)) {
        errors.push(`skills/loseless/SKILL.md is missing invariant: "${phrase}"`);
      }
    }
  } catch (e) {
    errors.push(`Invariant check failed: ${e.message}`);
  }

  // 4. Hook manifest matcher & timeout parity (>= 15s for Windows cold node start)
  try {
    const agyHooks = readJson(root, 'hooks.json');
    const ccHooks = readJson(root, 'hooks/claude-codex-hooks.json');
    const cursorHooks = readJson(root, 'hooks/cursor-hooks.json');

    const agyMatcher = agyHooks['loseless-gate'].PreToolUse[0].matcher;
    const ccMatcher = ccHooks.hooks.PreToolUse[0].matcher;
    if (agyMatcher !== ccMatcher) {
      errors.push('PreToolUse matcher mismatch between hooks.json and hooks/claude-codex-hooks.json');
    }

    const timeouts = [
      ['hooks.json SessionStart', agyHooks['loseless-session'].SessionStart[0].timeout],
      ['hooks.json PreInvocation', agyHooks['loseless-tracker'].PreInvocation[0].timeout],
      ['hooks.json PreToolUse', agyHooks['loseless-gate'].PreToolUse[0].hooks[0].timeout],
      ['claude-codex-hooks.json SessionStart', ccHooks.hooks.SessionStart[0].hooks[0].timeout],
      ['claude-codex-hooks.json SubagentStart', ccHooks.hooks.SubagentStart[0].hooks[0].timeout],
      ['claude-codex-hooks.json UserPromptSubmit', ccHooks.hooks.UserPromptSubmit[0].hooks[0].timeout],
      ['claude-codex-hooks.json PreToolUse', ccHooks.hooks.PreToolUse[0].hooks[0].timeout],
      ['cursor-hooks.json sessionStart', cursorHooks.hooks.sessionStart[0].timeout],
      ['cursor-hooks.json beforeSubmitPrompt', cursorHooks.hooks.beforeSubmitPrompt[0].timeout],
      ['cursor-hooks.json preToolUse', cursorHooks.hooks.preToolUse[0].timeout]
    ];
    for (const [label, t] of timeouts) {
      if (typeof t !== 'number' || t < 15) {
        errors.push(`${label}: timeout must be >= 15s, got ${JSON.stringify(t)}`);
      }
    }
  } catch (e) {
    errors.push(`Hook manifest check failed: ${e.message}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    version: sharedVersion,
    invariantsChecked: invariants.length
  };
}

if (require.main === module) {
  const result = runSyncChecks();
  if (!result.ok) {
    console.error('[Loseless check-sync] Parity errors detected:');
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(`[Loseless check-sync] OK — version ${result.version}, rule copies aligned, ${result.invariantsChecked} invariants present, all hook timeouts >= 15s.`);
}

module.exports = { runSyncChecks, INVARIANTS };
