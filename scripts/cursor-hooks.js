#!/usr/bin/env node

/**
 * Loseless Native Cursor Hooks Installer
 * Installs or removes Loseless hooks in Cursor's user hooks.json without
 * overwriting unrelated hooks. Supports LOSELESS_CURSOR_HOOKS_PATH override.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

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

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = path.join(dir, `.hooks.tmp.${process.pid}.${Date.now()}`);
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function isLoselessEntry(entry) {
  return Boolean(entry && typeof entry.command === 'string' && LOSELESS_HOOK_RE.test(entry.command));
}

function loadTemplate(repoRoot = REPO_ROOT) {
  const normalizedRoot = path.resolve(repoRoot).replace(/\\/g, '/');
  const raw = fs.readFileSync(TEMPLATE_PATH, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw.replace(/LOSELESS_DIR/g, normalizedRoot));
}

function installCursorHooks(options = {}) {
  const targetPath = getTargetPath(options.targetPath);
  const template = loadTemplate(options.repoRoot);
  const existing = readJsonOrNull(targetPath);

  if (existing !== null && (typeof existing !== 'object' || Array.isArray(existing))) {
    throw new Error(`Invalid Cursor hooks schema at ${targetPath}: expected JSON object.`);
  }

  const merged = existing ? { ...existing } : { version: template.version || 1 };
  if (!merged.version) merged.version = template.version || 1;
  const hooks = existing && existing.hooks && typeof existing.hooks === 'object' && !Array.isArray(existing.hooks)
    ? { ...existing.hooks }
    : {};

  for (const [eventName, entries] of Object.entries(template.hooks || {})) {
    const current = Array.isArray(hooks[eventName]) ? hooks[eventName].filter((e) => !isLoselessEntry(e)) : [];
    hooks[eventName] = [...current, ...entries];
  }
  merged.hooks = hooks;

  atomicWriteJson(targetPath, merged);
  return { targetPath, events: Object.keys(template.hooks || {}) };
}

function uninstallCursorHooks(options = {}) {
  const targetPath = getTargetPath(options.targetPath);
  const existing = readJsonOrNull(targetPath);
  if (existing === null) {
    return { targetPath, removed: 0, existed: false };
  }
  if (typeof existing !== 'object' || Array.isArray(existing) || !existing.hooks || typeof existing.hooks !== 'object') {
    throw new Error(`Invalid Cursor hooks schema at ${targetPath}: expected JSON object with hooks.`);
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

  const updated = { ...existing, hooks: nextHooks };
  atomicWriteJson(targetPath, updated);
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
