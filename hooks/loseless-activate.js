#!/usr/bin/env node

/**
 * Loseless SessionStart Activation Hook
 * Initializes session boundary, checks configuration, and enforces proactive onboarding.
 */

const {
  loadConfig,
  loadSession,
  saveSession,
  readStdinPayload,
  resolveWorkspaceDir,
  hasWorkspaceConfig,
  buildOnboardingDirective,
  emitHookMessage
} = require('./loseless-mode-tracker');
const { buildMap } = require('./loseless-map');

function activate(options = {}) {
  const workspaceDir = resolveWorkspaceDir(options.stdinJson || null, options.workspaceDir || null);
  const config = loadConfig(workspaceDir);
  const session = loadSession(workspaceDir);
  const configExists = hasWorkspaceConfig(workspaceDir);

  let systemMessageText = '';

  if (config.ariseMode === 'off') {
    session.phase = 2;
    session.bypassed = true;
    session.onboardingPrompted = true;
    saveSession(session, workspaceDir);
    systemMessageText = '[Loseless] Arise Protocol is configured to OFF. Direct execution enabled.';
  } else {
    // Reset to locked Phase 1 on session start
    session.phase = 1;
    session.bypassed = false;
    session.bypassOffered = false;

    const keyword = config.gateKeyword || 'Arise';
    const mode = config.ariseMode || 'strict';

    systemMessageText = `[Loseless] Active. Mode: ${mode} | Gate Token: '${keyword}' | Cognitive Discipline: Active`;

    // Proactive Zero-Turn Onboarding Directive
    session.onboardingPrompted = true;
    if (!configExists) {
      systemMessageText += buildOnboardingDirective(config, workspaceDir);
    }

    saveSession(session, workspaceDir);
  }

  try {
    const map = buildMap(workspaceDir);
    if (map) {
      systemMessageText += `\n\n${map}`;
    }
  } catch (e) {
    // Never fail SessionStart if map generation hits an unexpected filesystem error.
  }

  emitHookMessage('SessionStart', systemMessageText);
}

if (require.main === module) {
  readStdinPayload().then(({ json }) => {
    activate({ stdinJson: json });
    process.exit(0);
  });
}

module.exports = { activate };
