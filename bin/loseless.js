#!/usr/bin/env node

/**
 * Loseless Universal CLI
 * Command-line entrypoint for npx loseless and global binary execution.
 */

const path = require('path');
const { version } = require('../package.json');
const { calculateBlastRadius, printReport } = require('../scripts/blast-radius');
const { run: runDebtScanner } = require('../scripts/debt-scanner');
const { loadConfig, loadSession, saveSession, relockSession } = require('../hooks/loseless-mode-tracker');

const command = process.argv[2] ? process.argv[2].toLowerCase() : 'help';
const args = process.argv.slice(3);

switch (command) {
  case 'help':
  case '--help':
  case '-h':
    console.log(`
=============================================================
                 LOSELESS UNIVERSAL CLI v${version}
=============================================================
Usage: loseless <command> [arguments]

Commands:
  blast, impact <symbol>                  Analyze blast-radius & cross-language call sites
  debt [dir] [--include-docs]             Scan repository for technical debt tags
  status                                  Display current cognitive mode & gate status
  gate <unlock|lock|relock|bypass|status> Manage Arise Protocol execution gate
  benchmark                               Run latency & token efficiency benchmarks
  help                                    Show this reference card

Examples:
  npx loseless status
  npx loseless blast calculateBlastRadius
  npx loseless debt
=============================================================
`);
    break;

  case 'status': {
    const config = loadConfig();
    const session = loadSession();
    console.log(`
=== LOSELESS SYSTEM TELEMETRY ===
Version        : v${version}
Cognitive Mode : ${config.cognitiveMode || 'auto'}
Gate Phase     : Phase ${session.phase} [${session.phase === 2 ? 'UNLOCKED' : 'LOCKED'}]
Gate Policy    : ${config.ariseMode}
Gate Keyword   : '${config.gateKeyword || 'Arise'}'
Session Bypass : ${session.bypassed ? 'Active' : 'Inactive'}
`);
    break;
  }

  case 'gate': {
    const sub = args[0] ? args[0].toLowerCase() : 'status';
    const session = loadSession();
    if (sub === 'lock' || sub === 'relock') {
      relockSession();
      console.log('[Loseless] Execution gate locked. Phase 1 (Read-Only) active.');
    } else if (sub === 'unlock') {
      const config = loadConfig();
      session.phase = 2;
      session.bypassed = false;
      session.lastKeyword = config.gateKeyword || 'Arise';
      saveSession(session);
      console.log('[Loseless] Execution gate unlocked. Phase 2 (Execution) active.');
    } else if (sub === 'bypass') {
      session.phase = 2;
      session.bypassed = true;
      saveSession(session);
      console.log('[Loseless] Emergency bypass activated. Phase 2 (Execution) active.');
    } else if (sub === 'status') {
      console.log(`[Loseless] Gate is currently in Phase ${session.phase} [${session.phase === 2 ? 'UNLOCKED' : 'LOCKED'}].`);
    } else {
      console.error(`Unknown gate action: '${sub}'. Expected 'unlock', 'lock', 'relock', 'bypass', or 'status'.`);
      process.exit(1);
    }
    break;
  }

  case 'blast':
  case 'impact': {
    const targetSymbol = args[0];
    if (!targetSymbol) {
      console.error('Error: Please specify a symbol to scan. Example: loseless blast authenticateUser');
      process.exit(1);
    }
    const result = calculateBlastRadius(targetSymbol);
    printReport(result);
    break;
  }

  case 'debt': {
    const includeDocs = args.includes('--include-docs');
    const dirArg = args.find((a) => !a.startsWith('-'));
    const targetDir = dirArg ? path.resolve(dirArg) : process.cwd();
    runDebtScanner(targetDir, { includeDocs });
    break;
  }

  case 'benchmark': {
    require('../scripts/benchmark');
    break;
  }

  default:
    console.error(`Unknown command: '${command}'. Run 'loseless help' for usage.`);
    process.exit(1);
}
