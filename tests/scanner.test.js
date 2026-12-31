const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DEBT_REGEX, INLINE_DEBT_REGEX, walk, scanFile, isVagueTrigger } = require('../scripts/debt-scanner.js');

console.log('Running Loseless Scanner Test Suite (Multi-Syntax)...');

// Test 1: Regex matches JavaScript/TypeScript format
{
  const line = '// lossless: [ceiling: 500 req/s] -> upgrade: [redis stream queue]';
  const match = line.match(DEBT_REGEX);
  assert.ok(match, 'JS debt tag must match');
  assert.strictEqual(match[1].trim(), '500 req/s');
  assert.strictEqual(match[2].trim(), 'redis stream queue');
  console.log('  ✓ JS/TS comment syntax verified');
}

// Test 2: Regex matches Python / Bash format
{
  const line = '# lossless: [ceiling: O(N) scan < 1000] -> upgrade: [binary search index]';
  const match = line.match(DEBT_REGEX);
  assert.ok(match, 'Python debt tag must match');
  assert.strictEqual(match[1].trim(), 'O(N) scan < 1000');
  assert.strictEqual(match[2].trim(), 'binary search index');
  console.log('  ✓ Python/Bash comment syntax verified');
}

// Test 3: Regex matches SQL format
{
  const line = '-- lossless: [ceiling: < 50k rows] -> upgrade: [partition by month]';
  const match = line.match(DEBT_REGEX);
  assert.ok(match, 'SQL debt tag must match');
  assert.strictEqual(match[1].trim(), '< 50k rows');
  assert.strictEqual(match[2].trim(), 'partition by month');
  console.log('  ✓ SQL comment syntax verified');
}

// Test 4: Flexible Arrow and Case-Insensitive Inline Syntax
{
  const testLines = [
    '// loseless: [ceiling: 100 conns] => upgrade: [connection pooler]',
    '// LOSELESS: [ceiling: 100 conns] --> upgrade: [connection pooler]',
    '/* loseless: [ceiling: 100 conns] ➔ upgrade: [connection pooler] */'
  ];

  testLines.forEach((tl, idx) => {
    const match = tl.match(INLINE_DEBT_REGEX) || tl.match(DEBT_REGEX);
    assert.ok(match, `Flexible line #${idx + 1} must match`);
    console.log(`  ✓ Flexible inline arrow variant #${idx + 1} verified`);
  });
}

// Test 5: Multiline JSDoc parsing via scanFile
{
  const tempTestPath = path.join(__dirname, 'temp-jsdoc-sample.js');
  const sampleContent = `
/**
 * Sample worker
 * @loseless
 * ceiling: 1000 items in memory
 * upgrade: stream chunking pipeline
 */
function worker() {}
`;
  fs.writeFileSync(tempTestPath, sampleContent, 'utf-8');
  const results = [];
  scanFile(tempTestPath, results);
  try {
    fs.unlinkSync(tempTestPath);
  } catch (e) {}

  assert.strictEqual(results.length, 1, 'JSDoc block must produce exactly 1 debt item');
  assert.strictEqual(results[0].ceiling, '1000 items in memory');
  assert.strictEqual(results[0].upgrade, 'stream chunking pipeline');
  console.log('  ✓ Multiline JSDoc block debt parsing verified');
}

// Test 6: False-positive prevention
{
  const line = '// TODO: fix later';
  const match = line.match(DEBT_REGEX) || line.match(INLINE_DEBT_REGEX);
  assert.strictEqual(match, null, 'Standard TODO comments must be ignored');
  console.log('  ✓ False-positive prevention verified');
}

// Test 7: End-to-end repository scan skips markdown docs by default and includes them with { includeDocs: true }
{
  const codeDebts = walk(process.cwd());
  assert.ok(Array.isArray(codeDebts), 'Walk must return an array');
  assert.ok(codeDebts.every(d => !d.file.endsWith('.md')), 'Default walk must skip markdown prose examples');
  const allDebts = walk(process.cwd(), [], { includeDocs: true });
  assert.ok(allDebts.length > codeDebts.length, 'includeDocs must also harvest markdown documentation examples');
  allDebts.forEach(d => {
    assert.ok(d.file, 'Debt must have file property');
    assert.ok(d.line > 0, 'Debt must have positive line number');
    assert.ok(d.ceiling, 'Debt must have ceiling property');
    assert.ok(d.upgrade, 'Debt must have upgrade property');
    assert.ok(['inline', 'block', 'jsdoc'].includes(d.format), 'Debt must declare valid format');
  });
  console.log(`  ✓ End-to-end repository walk verified (${codeDebts.length} code/test items, ${allDebts.length} with docs)`);
}

// Test 8 (V3-02): Hyphenated ceilings, inJsDoc closing trap, and @loseless JSDoc tag guard
{
  const hyphenLine = '// loseless: ceiling: in-memory 500 items -> upgrade: redis-cluster';
  const match = hyphenLine.match(INLINE_DEBT_REGEX);
  assert.ok(match, 'Hyphenated unbracketed inline debt comment must match');
  assert.strictEqual(match[1].replace(/^ceiling:\s*/i, '').trim(), 'in-memory 500 items');
  assert.strictEqual(match[2].replace(/^upgrade:\s*/i, '').trim(), 'redis-cluster');

  const tempTrapPath = path.join(__dirname, 'temp-jsdoc-trap.js');
  const sample = `
/** @loseless ceiling: 200 items -> upgrade: stream-v2 */
/**
 * Ordinary JSDoc without tag must be ignored
 * ceiling: max value
 * upgrade: v2
 */
/**
 * @loseless Multiline block with trailing comment on closing line
 * ceiling: 500 req/s
 * upgrade: worker-pool
 */ // end block
// loseless: ceiling: 5-min TTL -> upgrade: persistent-store
`;
  fs.writeFileSync(tempTrapPath, sample, 'utf-8');
  const results = [];
  scanFile(tempTrapPath, results);
  try {
    fs.unlinkSync(tempTrapPath);
  } catch (e) {}

  assert.strictEqual(results.length, 3, 'Must capture tagged JSDoc blocks and hyphenated inline debt while skipping untagged JSDoc');
  assert.strictEqual(results[1].format, 'jsdoc', 'Multiline JSDoc debt must emit format: jsdoc');
  console.log('  ✓ Hyphenated inline debt, @loseless tag guard, & JSDoc closing-trap prevention verified');
}

// Test 9: no-trigger rot check flags vague placeholders while accepting concrete ceilings/upgrades
{
  assert.strictEqual(isVagueTrigger('later', 'refactor'), true, 'Vague ceiling must flag noTrigger');
  assert.strictEqual(isVagueTrigger('100 req/s', 'TBD'), true, 'Vague upgrade must flag noTrigger');
  assert.strictEqual(isVagueTrigger('for now', 'cleanup'), true, 'Placeholder pair must flag noTrigger');
  assert.strictEqual(isVagueTrigger('500 req/s', 'redis stream'), false, 'Concrete bound must not flag noTrigger');
  assert.strictEqual(isVagueTrigger('regex-only export extraction', 'tree-sitter AST index if needed'), false, 'Qualitative ceiling/upgrade must not false-positive');

  const tempNoTrig = path.join(__dirname, 'temp-notrigger.js');
  // Split tag prefix so `npm run debt` on this repo does not flag its own test fixture.
  const prefix = '// lose' + 'less: ';
  fs.writeFileSync(tempNoTrig, `${prefix}[ceiling: later] -> upgrade: [fix later]\n${prefix}[ceiling: 100 items] -> upgrade: [stream]\n`, 'utf-8');
  const results = [];
  scanFile(tempNoTrig, results);
  try {
    fs.unlinkSync(tempNoTrig);
  } catch (e) {}
  assert.strictEqual(results.length, 2);
  assert.strictEqual(results[0].noTrigger, true, 'scanFile must emit noTrigger: true for vague tag');
  assert.strictEqual(results[1].noTrigger, false, 'scanFile must emit noTrigger: false for bounded tag');
  console.log('  ✓ no-trigger rot-risk detection verified');
}

console.log('All Scanner Tests Passed Successfully.\n');
