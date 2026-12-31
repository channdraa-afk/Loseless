#!/usr/bin/env node

/**
 * Loseless Zero-Dependency Codebase Map
 * Generates a compact directory-grouped export summary at SessionStart so agents
 * reuse existing modules before searching or rewriting code.
 */

// loseless: [ceiling: regex-only export extraction] -> upgrade: [tree-sitter AST index if exact symbol resolution is needed]

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MAX_FILES = 4000;
const DEFAULT_BUDGET = 2000;
const SRC = /\.(py|js|jsx|mjs|cjs|ts|tsx|go|rs|rb|java|kt|php|swift|cs)$/;
const SKIP_DIR = /(^|\/)(node_modules|\.git|\.loseless|dist|build|out|vendor|venv|\.venv|__pycache__|coverage|\.next|target|migrations|versions|fixtures|tests?|__tests__|spec)(\/|$)/;
const SKIP_FILE = /(^|\/)(test_[^/]*|[^/]*(_test|\.test|\.spec|\.gen|\.min|\.d)\.[a-z]+)$/;
const NAME = /^(?:type\s+)?(?:[\w$]+\s+as\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)$/;
const SAFE_PATH = /^[\w.@+$()[\]\/-]+$/;
const SHARED = /(util|helper|lib|common|shared|service|component|hook|core|model|schema|api)/i;

const PATTERNS = {
  py: [/^(?:async\s+)?def\s+([A-Za-z]\w*)/gm, /^class\s+([A-Za-z]\w*)/gm],
  js: [
    /^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm,
    /^export\s*\{([^}]*)\}/gm,
    /^\s*module\.exports\s*=\s*\{([^}]*)\}/gm
  ],
  go: [/^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm, /^type\s+([A-Z]\w*)/gm],
  rs: [/^pub\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+(\w+)/gm],
  rb: [/^\s*(?:def|class|module)\s+([A-Za-z][\w.]*)/gm],
  jvm: [/^\s*(?:public\s+)?(?:static\s+)?(?:final\s+)?(?:class|interface|enum|record)\s+(\w+)/gm]
};

const LANG = {
  py: 'py',
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js',
  go: 'go',
  rs: 'rs',
  rb: 'rb',
  java: 'jvm', kt: 'jvm', swift: 'jvm', cs: 'jvm', php: 'jvm'
};

function getBudget() {
  const raw = process.env.LOSELESS_MAP_CHARS;
  if (raw === undefined || raw === '') return DEFAULT_BUDGET;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : DEFAULT_BUDGET;
}

function listFiles(root) {
  try {
    // 64 MiB avoids hitting Node's 1 MiB default in large tracked repos (fallback ignores .gitignore).
    const tracked = execFileSync('git', ['ls-files'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      maxBuffer: 64 * 1024 * 1024
    })
      .split('\n')
      .filter(Boolean)
      .slice(0, MAX_FILES * 5);
    if (tracked.length) return tracked;
  } catch (e) { /* not a git repo: fall back to bounded directory walk */ }

  const out = [];
  (function walk(dir, depth) {
    if (depth > 6 || out.length > MAX_FILES * 5) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const rel = path.relative(root, path.join(dir, ent.name)).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        if (!SKIP_DIR.test(rel + '/')) walk(path.join(dir, ent.name), depth + 1);
      } else {
        out.push(rel);
      }
    }
  })(root, 0);
  return out;
}

function namesIn(file, text) {
  const lang = LANG[path.extname(file).slice(1).toLowerCase()];
  const names = [];
  for (const re of PATTERNS[lang] || []) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      for (const n of m[1].split(',').map((s) => (s.trim().match(NAME) || [])[1]).filter(Boolean)) {
        if (!n.startsWith('_') && !names.includes(n)) names.push(n);
      }
    }
  }
  return names;
}

function buildMap(root = process.cwd()) {
  const budget = getBudget();
  if (budget <= 0 || !root || !fs.existsSync(root)) return '';

  const files = listFiles(root)
    .filter((f) => SAFE_PATH.test(f) && SRC.test(f) && !SKIP_DIR.test(f) && !SKIP_FILE.test(f))
    .slice(0, MAX_FILES)
    .sort((a, b) => (SHARED.test(b) - SHARED.test(a)) || a.localeCompare(b));

  const dirs = new Map();
  for (const f of files) {
    let text;
    try {
      const fullPath = path.join(root, f);
      if (!fs.lstatSync(fullPath).isFile()) continue;
      text = fs.readFileSync(fullPath, 'utf8').slice(0, 65536);
    } catch (e) {
      continue;
    }
    const names = namesIn(f, text);
    if (!names.length) continue;
    const dir = path.dirname(f) === '.' ? '.' : path.dirname(f).replace(/\\/g, '/');
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push(names);
  }

  const lines = [];
  let used = 0;
  let skipped = 0;
  for (const [dir, perFile] of dirs) {
    const names = [...new Set(perFile.flatMap((n) => n.slice(0, perFile.length > 8 ? 1 : 3)))];
    const line = `${dir}/: ${names.slice(0, 30).join(', ')}${names.length > 30 ? ', ...' : ''}`;
    if (used + line.length > budget) {
      skipped++;
      continue;
    }
    lines.push(line);
    used += line.length + 1;
  }

  if (!lines.length) return '';
  return 'Codebase map (reuse existing exports before adding new code):\n' +
    lines.join('\n') +
    (skipped ? `\n(${skipped} more folders not listed)` : '');
}

module.exports = { buildMap, namesIn };

if (require.main === module) {
  const out = buildMap(process.argv[2] || process.cwd());
  if (out) process.stdout.write(out + '\n');
}
