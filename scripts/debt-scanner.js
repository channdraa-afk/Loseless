#!/usr/bin/env node

/**
 * Loseless Technical Debt Scanner
 * Zero-dependency CLI scanner for harvesting intentional technical debt annotations.
 * Supports inline comments, block comments, and multiline JSDoc blocks.
 */

const fs = require('fs');
const path = require('path');

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.loseless',
  '.temp-test-session',
  '__pycache__',
  'dist',
  'build',
  '.cache',
  'coverage',
  '.vscode',
  '.idea'
]);

const SUPPORTED_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.sql', '.sh', '.bash',
  '.html', '.css', '.scss', '.yaml', '.yml'
]);

const DOC_EXTENSIONS = new Set(['.md']);

// Original standard regex with support for both lossless/loseless and arrow variants:
const DEBT_REGEX = /(?:\/\/|#|--|\/\*\*?)\s*(?:lossless|loseless):\s*\[ceiling:\s*([^\]]+)\]\s*(?:-->|->|=>|➔)\s*upgrade:\s*\[([^\]]+)\]/i;

// Resilient inline regex supporting hyphens, @loseless without colon, missing brackets, whitespace, and alternate styles:
const INLINE_DEBT_REGEX = /(?:\/\/|#|--|\/\*\*?)\s*(?:@?(?:loseless|lossless):|@(?:loseless|lossless)\b)\s*\[?(?:ceiling:\s*)?([^\n]+?)\]?\s*(?:-->|->|=>|➔)\s*\[?(?:upgrade:\s*)?([^\]\n\*\r]+?)\]?(?:\s*\*\/)?\s*$/i;

// Flags triggerless placeholders that rot in production without an upgrade condition.
const VAGUE_TRIGGER_RE = /^(?:todo|tbd|later|soon|eventually|for\s+now|temp(?:orary)?|fix\s+later|cleanup|none|n\/a|-|\?|\.{1,3})$/i;

function isVagueTrigger(ceiling, upgrade) {
  const c = String(ceiling || '').trim();
  const u = String(upgrade || '').trim();
  return !c || !u || VAGUE_TRIGGER_RE.test(c) || VAGUE_TRIGGER_RE.test(u);
}

function walk(dir, results = [], options = {}) {
  const includeDocs = Boolean(options.includeDocs);
  let list;
  try {
    list = fs.readdirSync(dir);
  } catch (err) {
    return results;
  }

  for (const item of list) {
    if (IGNORED_DIRS.has(item)) continue;
    const fullPath = path.join(dir, item);
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch (err) {
      continue;
    }

    if (stat.isDirectory()) {
      walk(fullPath, results, options);
    } else {
      const ext = path.extname(item).toLowerCase();
      if (SUPPORTED_EXTENSIONS.has(ext) || (includeDocs && DOC_EXTENSIONS.has(ext))) {
        scanFile(fullPath, results);
      }
    }
  }
  return results;
}

function scanFile(filePath, results) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    return;
  }

  const lines = content.split('\n');
  let inJsDoc = false;
  let jsDocStartLine = 0;
  let jsDocHasTag = false;
  let jsDocCeiling = null;
  let jsDocUpgrade = null;

  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index];
    const trimmed = rawLine.trim();

    // Check for multiline JSDoc blocks (single-line /** ... */ falls through to inline scanners)
    if (trimmed.startsWith('/**') && !trimmed.includes('*/')) {
      inJsDoc = true;
      jsDocStartLine = index + 1;
      jsDocHasTag = /@(?:loseless|lossless)\b|(?:loseless|lossless):/i.test(trimmed);
      jsDocCeiling = null;
      jsDocUpgrade = null;
      continue;
    }

    if (inJsDoc) {
      const sanitized = trimmed.split('*/')[0];
      if (/@(?:loseless|lossless)\b|(?:loseless|lossless):/i.test(sanitized)) {
        jsDocHasTag = true;
      }
      const ceilingMatch = sanitized.match(/(?:\*|\/\/)?\s*ceiling:\s*\[?([^\]\r\n]+)\]?/i);
      if (ceilingMatch && !jsDocCeiling) {
        jsDocCeiling = ceilingMatch[1].trim();
      }
      const upgradeMatch = sanitized.match(/(?:\*|\/\/)?\s*upgrade:\s*\[?([^\]\r\n]+)\]?/i);
      if (upgradeMatch && !jsDocUpgrade) {
        jsDocUpgrade = upgradeMatch[1].trim();
      }

      if (trimmed.includes('*/')) {
        inJsDoc = false;
        if (jsDocHasTag && jsDocCeiling && jsDocUpgrade) {
          results.push({
            file: path.relative(process.cwd(), filePath).replace(/\\/g, '/'),
            line: jsDocStartLine,
            ceiling: jsDocCeiling,
            upgrade: jsDocUpgrade,
            format: 'jsdoc',
            noTrigger: isVagueTrigger(jsDocCeiling, jsDocUpgrade)
          });
        }
        jsDocHasTag = false;
        jsDocCeiling = null;
        jsDocUpgrade = null;
      }
      continue;
    }

    // Standard format scan
    const legacyMatch = rawLine.match(DEBT_REGEX);
    if (legacyMatch) {
      const ceiling = legacyMatch[1].trim();
      const upgrade = legacyMatch[2].trim();
      results.push({
        file: path.relative(process.cwd(), filePath).replace(/\\/g, '/'),
        line: index + 1,
        ceiling,
        upgrade,
        format: /^\s*\/\*/.test(rawLine) ? 'block' : 'inline',
        noTrigger: isVagueTrigger(ceiling, upgrade)
      });
      continue;
    }

    // Flexible inline comment scan
    const inlineMatch = rawLine.match(INLINE_DEBT_REGEX);
    if (inlineMatch && (rawLine.includes('->') || rawLine.includes('=>') || rawLine.includes('-->') || rawLine.includes('➔'))) {
      const ceiling = inlineMatch[1].replace(/^ceiling:\s*/i, '').trim();
      const upgrade = inlineMatch[2].replace(/^upgrade:\s*/i, '').trim();
      results.push({
        file: path.relative(process.cwd(), filePath).replace(/\\/g, '/'),
        line: index + 1,
        ceiling,
        upgrade,
        format: /^\s*\/\*/.test(rawLine) ? 'block' : 'inline',
        noTrigger: isVagueTrigger(ceiling, upgrade)
      });
    }
  }
}

function run(targetOverride = null, options = null) {
  const cliArgs = process.argv.slice(2);
  const includeDocs = options?.includeDocs ?? cliArgs.includes('--include-docs');
  const dirArg = cliArgs.find((a) => !a.startsWith('-'));
  const targetDir = targetOverride ? path.resolve(targetOverride) : (dirArg ? path.resolve(dirArg) : process.cwd());
  console.log('\n=============================================================');
  console.log('            LOSELESS TECHNICAL DEBT SCANNER                  ');
  console.log('=============================================================');
  console.log(`Target: ${targetDir}${includeDocs ? ' (including markdown docs)' : ''}\n`);

  const startTime = Date.now();
  const debts = walk(targetDir, [], { includeDocs });
  const duration = Date.now() - startTime;

  if (debts.length === 0) {
    console.log('  [Clean] Zero technical debt detected across scanned files.');
    console.log(`  Scanned in ${duration}ms.\n`);
    return;
  }

  console.log(`Found ${debts.length} documented debt item(s):\n`);
  debts.forEach((debt, idx) => {
    const flag = debt.noTrigger ? ' [NO-TRIGGER]' : '';
    console.log(`[#${idx + 1}] ${debt.file}:${debt.line}${flag}`);
    console.log(`  Ceiling : ${debt.ceiling}`);
    console.log(`  Upgrade : ${debt.upgrade}\n`);
  });

  const noTriggerCount = debts.filter((d) => d.noTrigger).length;
  console.log('-------------------------------------------------------------');
  console.log(`Summary: ${debts.length} total debt items identified in ${duration}ms (${noTriggerCount} no-trigger).`);
  console.log(noTriggerCount > 0
    ? 'Status : Warning — replace vague debt placeholders with concrete ceilings/upgrades.\n'
    : 'Status : All shortcuts are bounded and explicitly tracked.\n');
}

if (require.main === module) {
  run();
}

module.exports = { walk, scanFile, run, isVagueTrigger, DEBT_REGEX, INLINE_DEBT_REGEX };
