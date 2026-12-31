#!/usr/bin/env node

/**
 * Loseless Native Cursor Hooks Installer
 * Installs or removes Loseless hooks in Cursor's user hooks.json without
 * overwriting unrelated hooks. Supports LOSELESS_CURSOR_HOOKS_PATH override.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { atomicWriteFileSync } = require('../hooks/loseless-mode-tracker');

const REPO_ROOT = path.resolve(__dirname, '..');
const TEMPLATE_PATH = path.join(REPO_ROOT, 'hooks', 'cursor-hooks.json');
const LOSELESS_HOOK_RE = /loseless-(?:activate|mode-tracker|pretool)\.js/i;

function getTargetPath(overridePath = null) {
  return overridePath || process.env.LOSELESS_CURSOR_HOOKS_PATH || path.join(os.homedir(), '.cursor', 'hooks.json');
}

function readJsonOrNull(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

function writeJsonAtomic(filePath, data) {
  const ok = atomicWriteFileSync(filePath, JSON.stringify(data, null, 2) + '\n');
  if (!ok) {
    throw new Error(`Failed to write Cursor hooks atomically to ${filePath}.`);
  }
}

function isLoselessEntry(entry) {
  return Boolean(entry && typeof entry.command === 'string' && LOSELESS_HOOK_RE.test(entry.command));
}

function loadTemplate(repoRoot = REPO_ROOT) {
  const resolvedRoot = path.resolve(repoRoot);
  // Normalize slashes on Windows only; POSIX allows literal backslashes and needs shell escaping in double quotes.
  const shellRoot = process.platform === 'win32'
    ? resolvedRoot.replace(/\\/g, '/')
    : resolvedRoot.replace(/[\\"$`]/g, '\\$&');
  const parsed = JSON.parse(fs.readFileSync(TEMPLATE_PATH, 'utf8').replace(/^\uFEFF/, ''));
  const resolvedHooks = {};
  for (const [eventName, entries] of Object.entries(parsed.hooks || {})) {
    resolvedHooks[eventName] = entries.map((entry) => ({
      ...entry,
      command: typeof entry.command === 'string'
        ? entry.command.replace(/LOSELESS_DIR/g, () => shellRoot)
        : entry.command
    }));
  }
  return { ...parsed, hooks: resolvedHooks };
}

function installCursorHooks(options = {}) {
  const targetPath = getTargetPath(options.targetPath);
  const template = loadTemplate(options.repoRoot);
  const existing = readJsonOrNull(targetPath);

  if (existing !== null && (typeof existing !== 'object' || Array.isArray(existing))) {
    throw new Error(`Invalid Cursor hooks schema at ${targetPath}: expected JSON object.`);
  }
  if (existing && existing.hooks !== undefined && (typeof existing.hooks !== 'object' || existing.hooks === null || Array.isArray(existing.hooks))) {
    throw new Error(`Invalid Cursor hooks schema at ${targetPath}: expected hooks object.`);
  }

  const merged = existing ? { ...existing } : { version: template.version || 1 };
  if (!merged.version) merged.version = template.version || 1;
  const hooks = existing && existing.hooks ? { ...existing.hooks } : {};

  for (const [eventName, entries] of Object.entries(template.hooks || {})) {
    if (hooks[eventName] !== undefined && !Array.isArray(hooks[eventName])) {
      throw new Error(`Invalid Cursor hooks schema at ${targetPath}: hooks.${eventName} must be an array.`);
    }
    const current = Array.isArray(hooks[eventName]) ? hooks[eventName].filter((e) => !isLoselessEntry(e)) : [];
    hooks[eventName] = [...current, ...entries];
  }
  merged.hooks = hooks;

  writeJsonAtomic(targetPath, merged);
  return { targetPath, events: Object.keys(template.hooks || {}) };
}

function uninstallCursorHooks(options = {}) {
  const targetPath = getTargetPath(options.targetPath);
  const existing = readJsonOrNull(targetPath);
  if (existing === null) {
    return { targetPath, removed: 0, existed: false };
  }
  if (typeof existing !== 'object' || Array.isArray(existing)) {
    throw new Error(`Invalid Cursor hooks schema at ${targetPath}: expected JSON object.`);
  }
  if (existing.hooks === undefined) {
    return { targetPath, removed: 0, existed: true };
  }
  if (existing.hooks === null || typeof existing.hooks !== 'object' || Array.isArray(existing.hooks)) {
    throw new Error(`Invalid Cursor hooks schema at ${targetPath}: expected hooks object.`);
  }

  let removed = 0;
  const nextHooks = {};
  for (const [eventName, entries] of Object.entries(existing.hooks)) {
    if (!Array.isArray(entries)) {
      nextHooks[eventName] = entries;
      continue;
    }
    const kept = entries.filter((e) => {
      if (isLoselessEntry(e)) {
        removed++;
        return false;
      }
      return true;
    });
    if (kept.length > 0) nextHooks[eventName] = kept;
  }

  if (removed === 0) {
    return { targetPath, removed: 0, existed: true };
  }
  writeJsonAtomic(targetPath, { ...existing, hooks: nextHooks });
  return { targetPath, removed, existed: true };
}

if (require.main === module) {
  const action = (process.argv[2] || '').toLowerCase();
  try {
    if (action === 'install') {
      const res = installCursorHooks();
      console.log(`[Loseless] Installed Cursor hooks (${res.events.join(', ')}) -> ${res.targetPath}`);
    } else if (action === 'uninstall') {
      const res = uninstallCursorHooks();
      console.log(res.existed
        ? `[Loseless] Removed ${res.removed} Cursor hook entry(ies) from ${res.targetPath}`
        : `[Loseless] No Cursor hooks file found at ${res.targetPath}`);
    } else {
      console.error('Usage: node scripts/cursor-hooks.js <install|uninstall>');
      process.exit(1);
    }
  } catch (err) {
    console.error(`[Loseless] Cursor hooks error: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { installCursorHooks, uninstallCursorHooks, getTargetPath };
