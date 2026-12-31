#!/usr/bin/env node

/**
 * Loseless PreToolUse Physical Gatekeeper Hook
 * Intercepts tool calls and physically blocks modifications when in Phase 1 (Locked).
 * Supports JSON payload streaming via stdin, environment variables, or CLI arguments.
 */

const fs = require('fs');
const path = require('path');
const {
  loadConfig,
  loadSession,
  readStdinPayload,
  resolveWorkspaceDir,
  emitPreToolDecision
} = require('./loseless-mode-tracker');

const DELETE_TOOLS = new Set([
  'delete_file',
  'remove_file'
]);

const FULL_WRITE_TOOLS = new Set([
  'write_file',
  'write_to_file',
  'create_file',
  'Write'
]);

const BLOCKED_TOOLS = new Set([
  'write_file',
  'replace_file_content',
  'multi_replace_file_content',
  'edit_file',
  'write_to_file',
  'apply_diff',
  'insert_content',
  'patch',
  'patch_file',
  'str_replace_editor',
  'delete_file',
  'remove_file',
  'create_file',
  'multi_edit',
  'MultiEdit',
  'NotebookEdit',
  'Edit',
  'Write'
]);

const SHELL_TOOLS = new Set([
  'run_command',
  'bash',
  'Bash',
  'execute_command',
  'run_terminal_cmd'
]);

const CRITICAL_CONFIG_FILES = new Set([
  'package.json',
  'package-lock.json',
  'loseless.config.json',
  'plugin.json',
  'gemini-extension.json',
  'hooks.json',
  'go.mod',
  '.env',
  '.env.local',
  'agents.md',
  'agents_lite.md',
  'claude.md',
  'gemini.md',
  'skill.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
  'loseless.mdc'
]);

const SAFE_MICRO_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg'
]);

const MAX_MICRO_DIFF_LINES = 5;

function isMutatingShellCommand(commandLine) {
  if (!commandLine || typeof commandLine !== 'string') return false;
  // Strip benign null/fd redirections (e.g. 2>/dev/null, >/dev/null, 2>&1) before checking file writes
  const cleaned = commandLine
    .replace(/(?:^|[\s;|&])[0-9]*>\s*(?:\/dev\/null|NUL)(?=$|[\s;|&)'"])/gi, '')
    .replace(/\b[0-9]*>&[0-9]+\b/g, '');

  // Web Arise Protocol: block state-mutating browser automation commands in Phase 1
  if (/\bagent-browser\s+(?:click|fill|type|press|select|check|uncheck|submit|upload|set|eval)\b/i.test(cleaned)) {
    return true;
  }

  // File/directory/system mutation verbs at command, newline, subshell, or wrapped shell boundaries (including full paths & combined flags like -lc)
  const MUTATION_VERBS = '(?:rm|rmdir|del|erase|rd|mv|move|cp|copy|mkdir|md|touch|chmod|chown|unlink|truncate|dd|tee|Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item)';
  if (new RegExp(`(?:^|[;&|({\\r\\n\`])\\s*(?:(?:then|do|else)\\s+)?@?${MUTATION_VERBS}\\b`, 'i').test(cleaned)) {
    return true;
  }
  if (new RegExp(`(?:^|[;&|({\\r\\n\`])\\s*(?:(?:"(?:[^"\\r\\n]*[\\\\/])?|'(?:[^'\\r\\n]*[\\\\/])?)|[^\\s;&|({\\r\\n\`]*[\\\\/])?(?:powershell|pwsh|cmd|sh|bash|zsh)(?:\\.exe)?\\b["']?[^;&|\\r\\n"']*?(?:-[a-z]*c|-Command|\\/c)\\s+["']?\\s*(?:for\\b[^;&|\\r\\n]*?\\bdo\\s+)?(?:if\\s+(?:not\\s+)?(?:exist|defined)\\s+(?:\\\\?"[^"\\r\\n]*\\\\?"|\\S+)\\s+)?@?${MUTATION_VERBS}\\b`, 'i').test(cleaned)) {
    return true;
  }

  // In-place editing, package mutation, or git state mutation
  if (/\bsed\s+-i\b|\bnpm\s+(?:install|i|uninstall|rm|update|publish)\b|\bpip\s+install\b/i.test(cleaned)) {
    return true;
  }
  if (/\bgit\s+(?:(?:commit|push|reset|rebase|merge|cherry-pick|clean|rm|mv|restore|apply|am|branch\s+-[dD]|tag\s+-d)\b|checkout\s+--(?=$|\s))/i.test(cleaned)) {
    return true;
  }

  // Inline interpreter filesystem writes (node -e / python -c)
  if (/\b(?:node|python|python3)\s+-[ec]\b.*(?:writeFile|appendFile|copyFile|mkdir|unlink|rename|rmdir|rmSync|truncate|\bopen\s*\([^)]*['"][wa+])/i.test(cleaned)) {
    return true;
  }

  // Shell output redirection to a file (ignoring operators like -> or =>)
  if (/(?:^|[\s;|&])(?:1?>>?|&\s*>)\s*[^\s;|&>]+/.test(cleaned)) {
    return true;
  }

  return false;
}

function lineCount(value) {
  return typeof value === 'string' && value.length > 0 ? value.split(/\r?\n/).length : 0;
}

function countArrayLines(items, replaceKey, targetKey) {
  let total = 0;
  for (const item of items) {
    if (!item || typeof item !== 'object' || item.replace_all === true || typeof item[replaceKey] !== 'string') return null;
    const span = Math.max(lineCount(item[replaceKey]), lineCount(item[targetKey]));
    if (span === 0) return null;
    total += span;
  }
  return total;
}

function countPayloadLines(args) {
  if (args.replace_all === true) return null;
  if (Array.isArray(args.Edits) && args.Edits.length > 0) {
    return countArrayLines(args.Edits, 'Replacement', 'Target');
  }
  if (Array.isArray(args.edits) && args.edits.length > 0) {
    return countArrayLines(args.edits, 'new_string', 'old_string');
  }
  if (Array.isArray(args.ReplacementChunks) && args.ReplacementChunks.length > 0) {
    return countArrayLines(args.ReplacementChunks, 'ReplacementContent', 'TargetContent');
  }
  const contentPayload = args.Replacement || args.ReplacementContent || args.Content || args.CodeContent || args.content || args.new_str || args.new_string || '';
  const targetPayload = args.Target || args.TargetContent || args.old_str || args.old_string || '';
  const span = Math.max(lineCount(contentPayload), lineCount(targetPayload));
  return span > 0 ? span : null;
}

function checkToolAuthorization(toolName, targetFile, workspaceDir = null, options = {}) {
  const resolvedWorkspace = resolveWorkspaceDir(null, workspaceDir);
  const config = loadConfig(resolvedWorkspace);
  const session = loadSession(resolvedWorkspace);

  if (config.ariseMode === 'off' || session.bypassed) {
    return { allowed: true };
  }

  const isWriteTool = BLOCKED_TOOLS.has(toolName);
  const isDeleteTool = DELETE_TOOLS.has(toolName);
  const isShellTool = SHELL_TOOLS.has(toolName);

  // Check shell/browser mutations first
  if (isShellTool && session.phase === 1) {
    const cmdLine = options.commandLine || '';
    if (isMutatingShellCommand(cmdLine)) {
      const keyword = config.gateKeyword || 'Arise';
      return {
        allowed: false,
        error: `[BLOCKED BY LOSELESS GATEKEEPER] Mutating shell/browser operation blocked in Phase 1. Explicit authorization token '${keyword}' required.`
      };
    }
    return { allowed: true };
  }

  // Fast-track micro diffs for non-code docs/assets (never deletes, never critical configs/rules, fails closed if line count unknown)
  if (config.fastTrackMicroDiffs && isWriteTool && !isDeleteTool && targetFile) {
    const normalizedPath = path.resolve(resolvedWorkspace, targetFile);
    const baseName = path.basename(normalizedPath).toLowerCase();
    const ext = path.extname(normalizedPath).toLowerCase();
    const withinLineLimit = typeof options.diffLines === 'number' && options.diffLines <= MAX_MICRO_DIFF_LINES;

    const isFullOverwrite = FULL_WRITE_TOOLS.has(toolName) && fs.existsSync(normalizedPath);

    if (!CRITICAL_CONFIG_FILES.has(baseName) && SAFE_MICRO_EXTENSIONS.has(ext) && withinLineLimit && !isFullOverwrite) {
      return { allowed: true, reason: 'fast_track_micro_diff' };
    }
  }

  if (isWriteTool && session.phase === 1) {
    const keyword = config.gateKeyword || 'Arise';
    return {
      allowed: false,
      error: `[BLOCKED BY LOSELESS GATEKEEPER] Phase 1 is Active (Read-Only Planning). Explicit authorization token '${keyword}' required before modifying source files.`
    };
  }

  return { allowed: true };
}

async function readToolContext() {
  let toolName = process.argv[2] || process.env.TOOL_NAME || '';
  let targetFile = process.argv[3] || process.env.TARGET_FILE || '';
  let workspaceDir = null;
  let commandLine = process.argv[4] || '';
  let diffLines = null;
  let malformedPayload = false;

  const { raw, json } = toolName ? { raw: '', json: null } : await readStdinPayload();
  if (json) {
    // Antigravity standard toolCall structure vs generic
    toolName = json.toolCall?.name || json.tool || json.tool_name || json.name || '';
    const args = json.toolCall?.args || json.tool_input || json.parameters || {};
    targetFile = args.Path || args.path || args.TargetFile || args.AbsolutePath || args.filePath || args.file_path || args.target || json.path || '';
    commandLine = args.CommandLine || args.command || args.cmd || '';
    diffLines = countPayloadLines(args);
    workspaceDir = resolveWorkspaceDir(json, null);
  } else if (!toolName && raw) {
    const trimmedRaw = raw.replace(/^\uFEFF/, '').trim();
    if (trimmedRaw.startsWith('{')) {
      malformedPayload = true;
    } else {
      toolName = trimmedRaw;
    }
  }

  return { toolName, targetFile, workspaceDir, options: { commandLine, diffLines, malformedPayload } };
}

async function run() {
  const { toolName, targetFile, workspaceDir, options } = await readToolContext();
  if (options.malformedPayload) {
    const resolvedWorkspace = resolveWorkspaceDir(null, workspaceDir);
    const config = loadConfig(resolvedWorkspace);
    const session = loadSession(resolvedWorkspace);
    if (config.ariseMode !== 'off' && !session.bypassed && session.phase === 1) {
      const keyword = config.gateKeyword || 'Arise';
      emitPreToolDecision(false, `[BLOCKED BY LOSELESS GATEKEEPER] Malformed or truncated hook payload in Phase 1. Explicit authorization token '${keyword}' required.`);
      return;
    }
  }
  const check = checkToolAuthorization(toolName, targetFile, workspaceDir, options);
  emitPreToolDecision(check.allowed, check.error);
}

if (require.main === module) {
  run();
}

module.exports = {
  checkToolAuthorization,
  readToolContext,
  countPayloadLines,
  isMutatingShellCommand,
  DELETE_TOOLS,
  BLOCKED_TOOLS,
  SHELL_TOOLS,
  CRITICAL_CONFIG_FILES,
  SAFE_MICRO_EXTENSIONS,
  MAX_MICRO_DIFF_LINES
};
