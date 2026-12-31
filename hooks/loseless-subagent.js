#!/usr/bin/env node

/**
 * Loseless SubagentStart Context Hook (Claude Code / Codex)
 * SessionStart context stays on the parent thread, so spawned subagents miss
 * Loseless rules unless injected here. Supports opt-in LOSELESS_SUBAGENT_MATCHER
 * regex scoping guarded by a vm timeout.
 */

const vm = require('vm');
const {
  loadConfig,
  loadSession,
  readStdinPayload,
  resolveWorkspaceDir,
  emitHookMessage
} = require('./loseless-mode-tracker');

function buildSubagentContext(config, session) {
  const keyword = config.gateKeyword || 'Arise';
  const phaseLabel = session.phase === 2 ? 'Phase 2 (Unlocked)' : 'Phase 1 (Locked — Read-Only)';
  return [
    `[Loseless] Subagent rules active. Mode: ${config.ariseMode || 'strict'} | Gate: ${phaseLabel} | Token: '${keyword}'.`,
    'Inspect callers before editing, reuse existing utilities, keep diffs surgical, and never cut validation at trust boundaries, data-loss prevention, security, or accessibility.',
    'Report concrete verification results and drop terse compression for security warnings, destructive confirmations, and data migrations.'
  ].join('\n');
}

function compileMatcher(raw) {
  if (!raw) return null;
  try {
    return new RegExp(raw, 'i');
  } catch (e) {
    // Invalid matcher fails open so rules are never silently dropped.
    return null;
  }
}

function matchesAgentType(matcherRe, agentType) {
  if (!matcherRe || !agentType) return true;
  try {
    return Boolean(vm.runInNewContext('re.test(s)', { re: matcherRe, s: agentType }, { timeout: 100 }));
  } catch (e) {
    return true;
  }
}

function emitSubagentContext(stdinJson = null, matcherRe = compileMatcher(process.env.LOSELESS_SUBAGENT_MATCHER)) {
  const workspaceDir = resolveWorkspaceDir(stdinJson, null);
  const config = loadConfig(workspaceDir);
  if (config.ariseMode === 'off') return false;

  const agentType = String(stdinJson?.agent_type || stdinJson?.agentType || '').trim();
  if (!matchesAgentType(matcherRe, agentType)) return false;

  const session = loadSession(workspaceDir);
  emitHookMessage('SubagentStart', buildSubagentContext(config, session));
  return true;
}

if (require.main === module) {
  const matcherRe = compileMatcher(process.env.LOSELESS_SUBAGENT_MATCHER);
  if (!matcherRe) {
    // Fast stdin-independent path avoids Windows pipe stalls when no matcher is configured.
    emitSubagentContext(null, null);
    process.exit(0);
  }
  readStdinPayload(1000).then(({ json }) => {
    emitSubagentContext(json, matcherRe);
    process.exit(0);
  });
}

module.exports = { buildSubagentContext, compileMatcher, matchesAgentType, emitSubagentContext };
