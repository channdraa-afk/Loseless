#!/usr/bin/env node

/**
 * Loseless Mode Tracker & Sentiment Interceptor
 * Intercepts user prompt input at zero LLM token cost.
 * Manages Phase 1 (Locked) vs Phase 2 (Unlocked), auto-relock lifecycle, and detects friction/bypass cues.
 */

const fs = require("fs");
const path = require("path");

const SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes

const DEFAULT_CONFIG = {
  gateKeyword: "Arise",
  ariseMode: "strict",
  fastTrackMicroDiffs: true,
  autoInjectGatekeeperCard: true,
  strictMode: true,
  cognitiveMode: "auto",
};

function detectHost() {
  if (process.env.CURSOR_VERSION) return "cursor";
  if (process.env.CLAUDE_PLUGIN_ROOT) return "claude";
  if (process.env.PLUGIN_DATA) return "codex";
  return "antigravity";
}

function emitHookMessage(event, message) {
  if (process.stdout.isTTY) {
    console.log(message);
    return;
  }
  const host = detectHost();
  if (host === "cursor") {
    const out = { additional_context: message };
    if (event === "PreInvocation" || event === "UserPromptSubmit") out.continue = true;
    process.stdout.write(JSON.stringify(out));
    return;
  }
  if (host === "claude" && event === "SessionStart") {
    process.stdout.write(message);
    return;
  }
  if (host === "claude" || host === "codex") {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: event === "PreInvocation" ? "UserPromptSubmit" : event,
        additionalContext: message,
      },
    }));
    return;
  }
  process.stdout.write(JSON.stringify({
    injectSteps: [{ systemMessage: { systemMessage: message } }],
  }));
}

function emitPreToolDecision(allowed, reason = "") {
  const host = detectHost();
  if (!allowed) {
    if (!process.stdout.isTTY) {
      if (host === "cursor") {
        process.stdout.write(JSON.stringify({ permission: "deny", user_message: reason, agent_message: reason }));
      } else if (host === "claude" || host === "codex") {
        process.stdout.write(JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason,
          },
        }));
      } else {
        process.stdout.write(JSON.stringify({ decision: "deny", reason }));
      }
    }
    console.error(reason);
    // Claude Code, Codex, and Cursor ignore stdout JSON on exit 2; exit 0 so structured deny reasons are parsed.
    process.exit(host === "antigravity" ? 1 : 0);
  }

  if (!process.stdout.isTTY) {
    if (host === "cursor") {
      process.stdout.write(JSON.stringify({ permission: "allow" }));
    } else if (host === "claude" || host === "codex") {
      process.stdout.write("{}");
    } else {
      process.stdout.write(JSON.stringify({ decision: "allow" }));
    }
  }
  process.exit(0);
}

function parseStdinText(raw) {
  if (!raw) return { raw: "", json: null };
  try {
    return { raw, json: JSON.parse(raw.replace(/^\uFEFF/, "")) };
  } catch (e) {
    return { raw, json: null };
  }
}

// Async reader avoids Windows PowerShell pipe deadlocks (no EOF) and preserves split UTF-8 bytes.
function readStdinPayload(timeoutMs = 1000) {
  if (process.stdin.isTTY) return Promise.resolve({ raw: "", json: null });
  return new Promise((resolve) => {
    let raw = "";
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { process.stdin.pause(); } catch (e) {}
      resolve(parseStdinText(raw));
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { raw += chunk; });
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

function resolveWorkspaceDir(jsonPayload = null, overrideDir = null) {
  let candidate =
    overrideDir ||
    process.env.LOSELESS_WORKSPACE_DIR ||
    jsonPayload?.cwd ||
    (Array.isArray(jsonPayload?.workspacePaths) && jsonPayload.workspacePaths[0]) ||
    process.env.CURSOR_PROJECT_DIR ||
    process.env.CLAUDE_PROJECT_DIR ||
    process.cwd();

  if (typeof candidate === "string" && candidate.startsWith("file://")) {
    try {
      const { fileURLToPath } = require("url");
      candidate = fileURLToPath(candidate);
    } catch (e) {}
  }
  return path.resolve(String(candidate || process.cwd()));
}

function hasWorkspaceConfig(workspaceDir = null) {
  const dir = resolveWorkspaceDir(null, workspaceDir);
  return fs.existsSync(path.join(dir, "loseless.config.json"));
}

function buildOnboardingDirective(config, workspaceDir) {
  const keyword = config.gateKeyword || "Arise";
  return `\n[LOSELESS DIRECTIVE: PROACTIVE_ONBOARDING_REQUIRED]\nNo loseless.config.json detected in workspace (${workspaceDir}).\nMANDATORY FIRST ACTION: Before running file edits or tasks, ask the user to confirm: (1) Gate mode ('adaptive' / 'strict' / 'off'), and (2) Verification token (default: '${keyword}'). Once confirmed, request '${keyword}' to authorize writing loseless.config.json (locked in Phase 1).`;
}

function getSessionFilePath(workspaceDir = null) {
  if (process.env.LOSELESS_SESSION_DIR) {
    const dir = process.env.LOSELESS_SESSION_DIR;
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (e) {}
    }
    return path.join(dir, "session.json");
  }

  const targetDir = resolveWorkspaceDir(null, workspaceDir);
  return path.join(targetDir, ".loseless", "session.json");
}

function loadConfig(workspaceDir = null) {
  const targetDir = resolveWorkspaceDir(null, workspaceDir);
  const configPath = path.join(targetDir, "loseless.config.json");
  if (fs.existsSync(configPath)) {
    try {
      const userConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      return { ...DEFAULT_CONFIG, ...userConfig };
    } catch (e) {}
  }
  return { ...DEFAULT_CONFIG };
}

/**
 * Non-busy synchronous sleep using Atomics.wait to prevent CPU spinlock during Windows lock contention.
 */
function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (e) {
    const start = Date.now();
    while (Date.now() - start < ms) {}
  }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWordPhrase(text, phrase, caseSensitive = false) {
  if (!phrase) return false;
  const escaped = escapeRegExp(phrase);
  const regex = new RegExp(`(?:^|[^a-zA-Z0-9_])${escaped}(?:$|[^a-zA-Z0-9_])`, caseSensitive ? "" : "i");
  return regex.test(text);
}

function isPhraseNegated(lowerText, phrase, maxInterveningWords = 0) {
  const escaped = escapeRegExp(phrase);
  const gap = maxInterveningWords > 0 ? `(?:\\S+\\s+){0,${maxInterveningWords}}` : "";
  const noAlt = maxInterveningWords === 0 ? "|no" : "";
  const neg = `(?:don'?t|do\\s+not|never|not|avoid|tidak(?:\\s+perlu)?|ga|gak|jangan(?:\\s+pernah)?|bukan|tanpa|without|explain(?:\\s+(?:why|the))?|what\\s+(?:is|does)|how\\s+(?:do\\s+i|does)${noAlt})`;
  const pairPrefix = `(?:['"\`]?(?:--?[a-z0-9-]+|bypass[\\s-]arise|skip[\\s-]gate)['"\`]?(?:\\s*(?:,|\\/)\\s*(?:(?:or|nor|and|atau|dan)\\s+)?|\\s+(?:or|nor|and|atau|dan)\\s+))?`;
  const target = `${pairPrefix}['"\`]?-*${escaped}(?:$|[^a-zA-Z0-9_])`;
  const directRe = new RegExp(`(?:^|[^a-zA-Z0-9_])${neg}\\s+${gap}${target}`, "i");
  const verbBridgeRe = new RegExp(`(?:^|[^a-zA-Z0-9_])${neg}\\s+(?:use|using|pass|run|add|enable|turn\\s+on|pakai)\\s+${target}`, "i");
  return directRe.test(lowerText) || verbBridgeRe.test(lowerText);
}

/**
 * Atomic file writer with Windows retry backoff to prevent EBUSY/EPERM lock collisions.
 */
function atomicWriteFileSync(targetPath, content) {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {}
  }
  const tempPath = path.join(
    dir,
    `.session.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`
  );

  let attempts = 0;
  const maxAttempts = 3;

  while (attempts < maxAttempts) {
    try {
      fs.writeFileSync(tempPath, content, "utf-8");
      // Atomic rename overwrite
      fs.renameSync(tempPath, targetPath);
      return true;
    } catch (err) {
      attempts++;
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch (e) {}

      if (attempts >= maxAttempts) {
        return false;
      }
      sleepSync(attempts * 5);
    }
  }
  return false;
}

function loadSession(workspaceDir = null) {
  const filePath = getSessionFilePath(workspaceDir);
  if (fs.existsSync(filePath)) {
    let raw = "";
    let attempts = 0;
    while (attempts < 3) {
      try {
        raw = fs.readFileSync(filePath, "utf-8");
        break;
      } catch (e) {
        attempts++;
        sleepSync(attempts * 5);
      }
    }

    if (raw && raw.trim()) {
      try {
        const data = JSON.parse(raw);
        // Auto-relock if session has expired beyond TTL
        if (
          data.updatedAt &&
          Date.now() - data.updatedAt > SESSION_TTL_MS &&
          !data.bypassed
        ) {
          data.phase = 1;
          data.bypassOffered = false;
          saveSession(data, workspaceDir);
        }
        return data;
      } catch (parseErr) {
        // Corrupted JSON detected: self-healing quarantine & reset
        try {
          const corruptPath = `${filePath}.corrupt.${Date.now()}`;
          fs.renameSync(filePath, corruptPath);
        } catch (e) {}
      }
    }
  }

  return {
    phase: 1, // 1: Locked (Read-Only Planning), 2: Unlocked (Execution Allowed)
    bypassed: false,
    bypassOffered: false,
    onboardingPrompted: false,
    lastKeyword: null,
    updatedAt: Date.now(),
  };
}

function saveSession(session, workspaceDir = null) {
  try {
    session.updatedAt = Date.now();
    const filePath = getSessionFilePath(workspaceDir);
    const content = JSON.stringify(session, null, 2);
    atomicWriteFileSync(filePath, content);
  } catch (e) {}
}

function relockSession(workspaceDir = null) {
  const session = loadSession(workspaceDir);
  session.phase = 1;
  session.bypassed = false;
  session.bypassOffered = false;
  saveSession(session, workspaceDir);
  return session;
}

function loadPatterns() {
  const patternsPath = path.join(__dirname, "sentiment-patterns.json");
  if (fs.existsSync(patternsPath)) {
    try {
      return JSON.parse(fs.readFileSync(patternsPath, "utf-8")).categories;
    } catch (e) {}
  }
  return {};
}

function analyzePrompt(promptText, configOverride = null, workspaceDir = null) {
  if (!promptText || typeof promptText !== "string") return { action: "none" };

  const trimmed = promptText.trim();
  const session = loadSession(workspaceDir);

  // Ignore system notifications, background task messages, and IDE notices
  if (
    trimmed.startsWith("[Message]") ||
    trimmed.startsWith("[Notice]") ||
    trimmed.startsWith("<SYSTEM_MESSAGE>") ||
    trimmed.startsWith("The following is a <SYSTEM_MESSAGE>")
  ) {
    return { action: "none", phase: session.phase };
  }

  const config = configOverride || loadConfig(workspaceDir);
  const patterns = loadPatterns();
  const lower = trimmed.toLowerCase();

  // 1. Exact match for gate keyword (Case-Sensitive exact match per Rule 2.1)
  const gateKeyword = config.gateKeyword || "Arise";
  const isExactKeyword = trimmed === gateKeyword;
  const isSealKeyword = new RegExp("(?:^|[\\s,;])" + escapeRegExp(gateKeyword) + "$").test(
    trimmed,
  );
  if (isExactKeyword || isSealKeyword) {
    session.phase = 2;
    session.bypassed = false;
    session.onboardingPrompted = true;
    session.lastKeyword = gateKeyword;
    saveSession(session, workspaceDir);
    return {
      action: "unlocked",
      phase: 2,
      message: `[Loseless] Execution Gate Unlocked via token '${gateKeyword}'. Phase 2 active.`,
    };
  }

  // 2. Check explicit CLI / protocol bypass flags (word-boundary safe, ignore adjacent negation)
  const explicitBypassList = patterns.explicit_bypass || [];
  for (const bypassWord of explicitBypassList) {
    if (hasWordPhrase(lower, bypassWord) && !isPhraseNegated(lower, bypassWord, 0)) {
      session.bypassed = true;
      session.phase = 2;
      saveSession(session, workspaceDir);
      return {
        action: "bypass",
        phase: 2,
        message: `[Loseless] Arise Protocol bypassed for this session.`,
      };
    }
  }

  // 3. Adaptive Mode Only: Conversational urgency bypass & Frustration Radar
  if (config.ariseMode === "adaptive") {
    const urgencyBypassList = patterns.adaptive_urgency_bypass || [];
    for (const urgencyWord of urgencyBypassList) {
      if (hasWordPhrase(lower, urgencyWord) && !isPhraseNegated(lower, urgencyWord, 2)) {
        session.bypassed = true;
        session.phase = 2;
        saveSession(session, workspaceDir);
        return {
          action: "bypass",
          phase: 2,
          message: `[Loseless] Adaptive Turbo Bypass granted for urgency cue.`,
        };
      }
    }

    if (!session.bypassed) {
      const textFrustration = [
        ...(patterns.frustration_id || []),
        ...(patterns.frustration_en || []),
      ];
      for (const pattern of textFrustration) {
        if (hasWordPhrase(lower, pattern)) {
          session.bypassOffered = true;
          saveSession(session, workspaceDir);
          return {
            action: "frustration_detected",
            pattern,
            message: `[Loseless Radar] Detected friction/urgency ('${pattern}'). Suggesting temporary bypass.`,
          };
        }
      }

      const capsFrustration = patterns.impatience_caps || [];
      for (const pattern of capsFrustration) {
        if (hasWordPhrase(promptText, pattern, true)) {
          session.bypassOffered = true;
          saveSession(session, workspaceDir);
          return {
            action: "frustration_detected",
            pattern,
            message: `[Loseless Radar] Detected friction/urgency ('${pattern}'). Suggesting temporary bypass.`,
          };
        }
      }
    }
  }

  // 4. Reconciliation detection (word-boundary safe: prevents 'gossip' -> 'sip' false relocks)
  const reconcileList = patterns.satisfaction_reconcile || [];
  for (const recWord of reconcileList) {
    if (hasWordPhrase(lower, recWord)) {
      session.phase = 1;
      session.bypassed = false;
      session.bypassOffered = false;
      saveSession(session, workspaceDir);
      return {
        action: "reconciled",
        phase: 1,
        message: `[Loseless] Task reconciled. Gatekeeper relocked (Phase 1).`,
      };
    }
  }

  // 5. Auto-Relock Turn Policy:
  // Any subsequent prompt arriving while in Phase 2 (that is neither the gate keyword nor an explicit bypass)
  // MUST unconditionally relock back to Phase 1 (Discovery & Planning Mode).
  if (session.phase === 2) {
    session.phase = 1;
    session.bypassed = false;
    session.bypassOffered = false;
    session.lastKeyword = null;
    saveSession(session, workspaceDir);
    return {
      action: "auto_relocked",
      phase: 1,
      message: `[Loseless] New task detected. Gatekeeper relocked (Phase 1 Discovery Mode).`,
    };
  }

  // 6. Fallback Zero-Turn Onboarding Guard when plugin is enabled mid-session without SessionStart
  if (
    !configOverride &&
    config.ariseMode !== "off" &&
    !hasWorkspaceConfig(workspaceDir) &&
    !session.onboardingPrompted
  ) {
    session.onboardingPrompted = true;
    saveSession(session, workspaceDir);
    const resolvedDir = resolveWorkspaceDir(null, workspaceDir);
    return {
      action: "onboarding_required",
      phase: session.phase,
      message: `[Loseless] Active in unconfigured workspace.${buildOnboardingDirective(config, resolvedDir)}`,
    };
  }

  return { action: "none", phase: session.phase };
}

async function readInputContext() {
  if (process.argv[2]) {
    return {
      promptInput: process.argv.slice(2).join(" "),
      workspaceDir: resolveWorkspaceDir(null, null),
    };
  }
  if (process.env.USER_PROMPT) {
    return {
      promptInput: process.env.USER_PROMPT,
      workspaceDir: resolveWorkspaceDir(null, null),
    };
  }
  const { raw, json } = await readStdinPayload();
  if (json) {
    const promptInput =
      json.lastUserInput ||
      json.prompt ||
      json.text ||
      json.input ||
      json.message ||
      "";
    return {
      promptInput: typeof promptInput === "string" ? promptInput : "",
      workspaceDir: resolveWorkspaceDir(json, null),
    };
  }
  return {
    promptInput: raw ? raw.trim() : "",
    workspaceDir: resolveWorkspaceDir(null, null),
  };
}

async function readInputFromEnvironment() {
  return (await readInputContext()).promptInput;
}

async function run() {
  const { promptInput, workspaceDir } = await readInputContext();
  const result = analyzePrompt(promptInput, null, workspaceDir);
  if (result.message) {
    emitHookMessage("PreInvocation", result.message);
  }
}

if (require.main === module) {
  run().then(() => process.exit(0));
}

module.exports = {
  analyzePrompt,
  loadConfig,
  loadSession,
  saveSession,
  relockSession,
  getSessionFilePath,
  readInputFromEnvironment,
  readStdinPayload,
  resolveWorkspaceDir,
  hasWorkspaceConfig,
  buildOnboardingDirective,
  detectHost,
  emitHookMessage,
  emitPreToolDecision,
  atomicWriteFileSync,
  DEFAULT_CONFIG,
};
