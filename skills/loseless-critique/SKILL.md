---
name: loseless-critique
description: >
  Performs an uncompromising 6-vector Devil's Advocate review of a proposal,
  diff, or codebase. Traces connected callers and outputs actionable,
  plain-English 4-part findings.
argument-hint: "[optional target path or proposal]"
license: MIT
---

# Loseless 6-Vector Critique

`loseless-critique` reviews changes and proposals across connected code — never only the isolated diff — from the perspective of an engineer debugging a production incident.

## Review Procedure
1. Read the target diff or proposal, then trace connected callers (`npm run blast-radius -- <symbol>` or grep).
2. Evaluate all 6 vectors in strict priority order:
   1. **Bug / Logic**: Wrong results, inverted conditions, unhandled nulls, broken edge cases, caller drift.
   2. **Risk / Security**: Injection, auth/permission gaps, data loss, missing validation at trust boundaries, fail-open guards.
   3. **Scale / Load**: Unbounded buffers, missing limits/timeouts, N+1 queries, race conditions, retry storms.
   4. **Missing Test**: Untested risky paths, regressions lacking a reproducing assertion, untested error branches.
   5. **Speed / Memory**: Accidental O(N^2) loops, synchronous blocking I/O, leaked listeners or handles.
   6. **Lean / Minimalism**: Dead code, single-use wrappers, duplicated helpers, or stdlib replacements.

## 4-Part Finding Format
Group findings by severity (`Must fix`, `Should fix`, `Nice to have`). Every finding must contain four concise parts:
- **What this is**: One sentence stating what the code does.
- **Problem**: Concrete failure case (inputs, caller, line reference).
- **Fix**: Shortest working change that resolves the root cause.
- **If we skip it**: Practical impact for users or operators.

## Ground Rules
- **No Sycophancy**: Skip empty praise and filler.
- **Auto-Clarity**: Never compress security warnings or destructive-action risks.
- **Honest Scope**: State what was verified and what was not checked (e.g., unavailable compiler or live env).
