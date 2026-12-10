#!/usr/bin/env node
// Antigravity CLI custom statusline HUD (pure standard 16-color ANSI — adapts to your terminal theme)
// Zero runtime dependencies; works with both bun and node (>= 18).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// ─── Options & Plugin Config (~/.gemini/antigravity-cli/plugins/agy-statusline/config.json)
const MAX_VISIBLE_TOOLS = 6;
const MAX_VISIBLE_SKILLS = 5;
const GIT_CACHE_TTL_MS = 2500;

export const DEFAULT_PLUGIN_CONFIG = Object.freeze({
  quotaFilter: "auto", // "auto" | "gemini" | "3p" | "all"
  quotaMode: "remaining", // "remaining" | "used"
  disabled: false,
});

function resolveCliConfigDir(overrideDir) {
  const raw = overrideDir?.trim() || process.env.AGY_CLI_CONFIG_DIR?.trim();
  if (!raw) return path.join(os.homedir(), ".gemini", "antigravity-cli");
  if (raw === "~") return os.homedir();
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return path.resolve(raw);
}

export function loadPluginConfig(cliConfigDir) {
  const cfgPath = path.join(resolveCliConfigDir(cliConfigDir), "plugins", "agy-statusline", "config.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8").replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_PLUGIN_CONFIG };
    }
    const quotaFilter = ["auto", "gemini", "3p", "all"].includes(String(parsed.quotaFilter).toLowerCase())
      ? String(parsed.quotaFilter).toLowerCase()
      : DEFAULT_PLUGIN_CONFIG.quotaFilter;
    const quotaMode = ["remaining", "used"].includes(String(parsed.quotaMode).toLowerCase())
      ? String(parsed.quotaMode).toLowerCase()
      : DEFAULT_PLUGIN_CONFIG.quotaMode;
    return {
      quotaFilter,
      quotaMode,
      disabled: parsed.disabled === true,
    };
  } catch {
    return { ...DEFAULT_PLUGIN_CONFIG };
  }
}

// ─── Standard 16-Color ANSI Palette (theme-adaptive, no RGB / no fixed bg) ───
const R = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const REV = "\x1b[7m";

const C = {
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  muted: "\x1b[90m",
};

// Measure visible terminal columns (stripping ANSI SGR codes, CJK wide chars = 2)
export function visibleWidth(str) {
  const clean = str.replace(/\x1b\[[0-9;]*m/g, "");
  let width = 0;
  for (const ch of clean) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x20000 && code <= 0x2fffd) ||
      (code >= 0x1f300 && code <= 0x1faff)
    ) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

export function truncateText(text, maxCols) {
  if (!text || maxCols <= 3) return "";
  if (visibleWidth(text) <= maxCols) return text;
  let out = "";
  let w = 0;
  for (const ch of text) {
    const cw = visibleWidth(ch);
    if (w + cw > maxCols - 1) break;
    out += ch;
    w += cw;
  }
  return out + "…";
}

export function fmtTokens(n) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "0";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return m >= 10 ? `${m.toFixed(1)}M` : `${Number(m.toFixed(2))}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return k >= 100 ? `${Math.round(k)}k` : `${Number(k.toFixed(1))}k`;
  }
  return `${Math.round(n)}`;
}

export function fmtCtxLimit(size) {
  if (!size || size <= 0) return "?";
  if (size >= 1_000_000) {
    const m = Math.round((size / 1_048_576) * 10) / 10;
    return `${m}M`;
  }
  if (size >= 1_000) return `${Math.round(size / 1_000)}k`;
  return `${size}`;
}

export function fmtDurationSec(sec) {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return "";
  const s = Math.floor(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) {
    const rs = s % 60;
    return rs > 0 && m < 10 ? `${m}m ${rs}s` : `${m}m`;
  }
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 24) return rm > 0 ? `${h}h${rm}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh > 0 ? `${d}d${rh}h` : `${d}d`;
}

// ─── Tiny Disk Cache (keeps 300ms redraws near-instant) ───────────────────────
const CACHE_PATH = path.join(os.tmpdir(), "agy-statusline-cache-v1.json");

function loadCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_PATH, "utf8"));
  } catch {
    return {};
  }
}

function saveCache(cache) {
  try {
    const keys = Object.keys(cache);
    if (keys.length > 32) {
      for (const k of keys.slice(0, keys.length - 32)) delete cache[k];
    }
    fs.writeFileSync(CACHE_PATH, JSON.stringify(cache), "utf8");
  } catch {
    // Ignore cache write errors
  }
}

// ─── Git Branch Lookup (cached) ──────────────────────────────────────────────
function getGitBranch(dir, vcs, cache) {
  if (vcs?.branch) {
    return { branch: vcs.branch, dirty: Boolean(vcs.dirty) };
  }
  if (!dir) return null;

  const now = Date.now();
  const key = `git:${dir}`;
  const cached = cache[key];
  if (cached && now - cached.ts < GIT_CACHE_TTL_MS) {
    return cached.val;
  }

  let val = null;
  try {
    const branch = execFileSync(
      "git",
      ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"],
      { encoding: "utf8", timeout: 250, stdio: ["ignore", "pipe", "ignore"] }
    ).trim();
    if (branch) {
      let dirty = false;
      try {
        const status = execFileSync(
          "git",
          ["-C", dir, "status", "--porcelain", "-uno"],
          { encoding: "utf8", timeout: 250, stdio: ["ignore", "pipe", "ignore"] }
        );
        dirty = status.trim().length > 0;
      } catch {
        // Ignore dirty check errors
      }
      val = { branch, dirty };
    }
  } catch {
    val = null;
  }

  cache[key] = { ts: now, val };
  return val;
}

// ─── Transcript Parsing (cached by file size + mtime) ────────────────────────
function cleanToolArgStr(val) {
  if (typeof val !== "string") return "";
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function shortenToolName(name, args) {
  if (!name) return "tool";
  if (name === "call_mcp_tool" && args) {
    const srv = cleanToolArgStr(args.ServerName);
    const tn = cleanToolArgStr(args.ToolName);
    if (srv && tn) return `${srv}:${tn}`;
    if (srv) return srv;
  }
  const map = {
    run_command: "Shell",
    read_file: "Read",
    write_file: "Write",
    edit_file: "Edit",
    search_web: "WebSearch",
    invoke_subagent: "Subagent",
    manage_task: "TaskMgr",
    run_workflow: "Workflow",
    ask_question: "AskUser",
    update_steps: "Steps",
  };
  return map[name] || name;
}

export function parseTranscript(transcriptPath, cache = {}) {
  const empty = {
    startedAtMs: null,
    totalCacheRead: 0,
    totalInput: 0,
    totalOutput: 0,
    tokensPerSec: null,
    toolCounts: {},
    runningTools: [],
    skills: [],
    subagentMeta: [],
    bgTasks: [],
  };

  if (!transcriptPath) return empty;

  let stat;
  try {
    stat = fs.statSync(transcriptPath);
  } catch {
    return empty;
  }

  const cacheKey = `tr:${transcriptPath}`;
  const cached = cache[cacheKey];
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return cached.data;
  }

  let content = "";
  try {
    content = fs.readFileSync(transcriptPath, "utf8");
  } catch {
    return empty;
  }

  const data = {
    startedAtMs: null,
    totalCacheRead: 0,
    totalInput: 0,
    totalOutput: 0,
    tokensPerSec: null,
    toolCounts: {},
    runningTools: [],
    skills: [],
    subagentMeta: [],
    bgTasks: [],
  };

  const skillSet = new Set();
  const lines = content.split(/\r?\n/);

  let pendingPlanner = null;
  let lastSpeed = null;
  let lastPlannerCalls = [];
  let genericResultsAfterLastPlanner = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] !== "{") continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const tsMs = entry.created_at ? Date.parse(entry.created_at) : NaN;
    if (!Number.isNaN(tsMs)) {
      if (data.startedAtMs === null) data.startedAtMs = tsMs;
      // Actual model generation speed: PLANNER_RESPONSE start -> next step start
      if (pendingPlanner && pendingPlanner.outputTokens >= 20) {
        const dtSec = (tsMs - pendingPlanner.tsMs) / 1000;
        if (dtSec >= 0.5 && dtSec <= 300) {
          const tps = pendingPlanner.outputTokens / dtSec;
          if (tps >= 1 && tps <= 1000) lastSpeed = Math.round(tps);
        }
        pendingPlanner = null;
      }
    }

    if (entry.type === "PLANNER_RESPONSE") {
      if (typeof entry.cache_read_tokens === "number") {
        data.totalCacheRead += entry.cache_read_tokens;
      }
      if (typeof entry.input_tokens === "number") {
        data.totalInput += entry.input_tokens;
      }
      if (typeof entry.output_tokens === "number") {
        data.totalOutput += entry.output_tokens;
        if (!Number.isNaN(tsMs)) {
          pendingPlanner = { tsMs, outputTokens: entry.output_tokens };
        }
      }

      lastPlannerCalls = [];
      genericResultsAfterLastPlanner = 0;

      if (Array.isArray(entry.tool_calls)) {
        for (const tc of entry.tool_calls) {
          const rawName = tc?.name || "";
          const args = tc?.args || {};
          const shortName = shortenToolName(rawName, args);
          data.toolCounts[shortName] = (data.toolCounts[shortName] || 0) + 1;
          lastPlannerCalls.push(shortName);

          // Detect loaded skills via SKILL.md read_file calls
          if (rawName === "read_file" && args.Path) {
            const p = cleanToolArgStr(args.Path).replace(/\\/g, "/");
            const m = p.match(/\/skills\/([^/]+)\/SKILL\.md$/i);
            if (m && m[1] && !skillSet.has(m[1])) {
              skillSet.add(m[1]);
              data.skills.push(m[1]);
            }
          }

          // Track subagent invocations for richer metadata
          if (rawName === "invoke_subagent") {
            const role = cleanToolArgStr(args.Role);
            const typeName = cleanToolArgStr(args.TypeName);
            const model = cleanToolArgStr(args.Model);
            data.subagentMeta.push({
              role: role || typeName || "subagent",
              typeName: typeName || "",
              model: model && model !== "inherit" ? model : "",
              startedAtMs: !Number.isNaN(tsMs) ? tsMs : null,
            });
          }

          // Track background-capable tasks (run_command, schedule, run_workflow)
          if (rawName === "run_command") {
            const isDaemon = cleanToolArgStr(args.IsDaemon) === "true" || args.IsDaemon === true;
            const summary = cleanToolArgStr(args.toolSummary) || cleanToolArgStr(args.CommandLine);
            const waitMs = Number(cleanToolArgStr(args.WaitMsBeforeAsync) || args.WaitMsBeforeAsync || 5000);
            data.bgTasks.push({
              kind: isDaemon ? "daemon" : "cmd",
              label: summary || "Command",
              startedAtMs: !Number.isNaN(tsMs) ? tsMs : null,
              likelyBg: isDaemon || waitMs <= 1000,
            });
          } else if (rawName === "schedule") {
            const cron = cleanToolArgStr(args.CronExpression);
            const dur = cleanToolArgStr(args.DurationSeconds);
            const prompt = cleanToolArgStr(args.Prompt);
            const prefix = cron ? `cron ${cron}` : dur ? `timer ${dur}s` : "schedule";
            data.bgTasks.push({
              kind: "schedule",
              label: prompt ? `${prefix}: ${prompt.slice(0, 36)}` : prefix,
              startedAtMs: !Number.isNaN(tsMs) ? tsMs : null,
              likelyBg: true,
            });
          } else if (rawName === "run_workflow") {
            const desc = cleanToolArgStr(args.Description) || "Workflow";
            data.bgTasks.push({
              kind: "workflow",
              label: desc.slice(0, 44),
              startedAtMs: !Number.isNaN(tsMs) ? tsMs : null,
              likelyBg: true,
            });
          } else if (rawName === "manage_task") {
            const action = cleanToolArgStr(args.Action);
            if (action === "kill" && data.bgTasks.length > 0) {
              data.bgTasks.pop();
            }
          }
        }
      }
    } else if (entry.type === "GENERIC") {
      genericResultsAfterLastPlanner += 1;
      const c = typeof entry.content === "string" ? entry.content : "";
      const ranInBg = /background|task_id|TaskId|running in the background|daemon/i.test(c);
      if (!ranInBg && data.bgTasks.length > 0) {
        const lastBg = data.bgTasks[data.bgTasks.length - 1];
        if (lastBg.kind === "cmd" && !lastBg.likelyBg && entry.status === "DONE") {
          data.bgTasks.pop();
        }
      }
    }
  }

  if (lastPlannerCalls.length > genericResultsAfterLastPlanner) {
    data.runningTools = lastPlannerCalls.slice(genericResultsAfterLastPlanner);
  }

  data.tokensPerSec = lastSpeed;
  cache[cacheKey] = { size: stat.size, mtimeMs: stat.mtimeMs, data };
  return data;
}

// ─── Formatting Helpers ──────────────────────────────────────────────────────
function formatModelBadge(model) {
  if (!model) return "";
  let name = model.display_name || model.id || "";
  const effort = (model.effort || "").toLowerCase();

  if (effort) {
    const suffixRe = new RegExp(`\\s*\\(${effort}\\)\\s*$`, "i");
    name = name.replace(suffixRe, "").trim();
  }

  const effortIcon =
    effort === "low"
      ? "◔"
      : effort === "medium"
        ? "◑"
        : effort === "high"
          ? "◕"
          : effort === "max"
            ? "●"
            : "";

  const effortPart = effort ? ` ${C.cyan}${effortIcon} ${effort}` : "";
  return `${C.cyan}[${BOLD}${name}${R}${effortPart}${C.cyan}]${R}`;
}

function quotaPoolOf(key) {
  const lower = key.toLowerCase();
  if (
    lower.startsWith("3p") ||
    lower.includes("third_party") ||
    lower.includes("third-party") ||
    lower.includes("claude") ||
    lower.includes("gpt") ||
    lower.includes("openai") ||
    lower.includes("anthropic")
  ) {
    return "3p";
  }
  if (lower.startsWith("gemini")) return "gemini";
  return "other";
}

function isThirdPartyModel(model) {
  const id = `${model?.id ?? ""} ${model?.display_name ?? ""}`.toLowerCase().trim();
  if (!id || id.includes("gemini")) return false;
  return /\b(claude|opus|sonnet|haiku|gpt|o1|o3|o4|llama|deepseek|qwen|mistral)\b/.test(id);
}

function quotaSortOrder(bucketId) {
  const lower = bucketId.toLowerCase();
  if (lower.includes("5h") || lower.includes("five_hour")) return 1;
  if (lower.includes("24h") || lower.includes("daily")) return 2;
  if (lower.includes("7d") || lower.includes("weekly") || lower.includes("seven_day")) return 3;
  return 4;
}

function buildQuotaSegments(quota, model, quotaShowUsed, quotaFilter = "auto") {
  if (!quota || typeof quota !== "object") return [];
  const targetPool =
    quotaFilter === "auto" ? (isThirdPartyModel(model) ? "3p" : "gemini") : quotaFilter;

  const entries = Object.entries(quota)
    .filter(([bucketId, info]) => {
      if (!info || info.disabled) return false;
      if (quotaFilter === "all") return true;
      const pool = quotaPoolOf(bucketId);
      return pool === targetPool || pool === "other";
    })
    .sort(([a], [b]) => quotaSortOrder(a) - quotaSortOrder(b));

  const segments = [];

  for (const [bucketId, info] of entries) {
    const lower = bucketId.toLowerCase();

    let icon = "◔";
    let label = bucketId.replace(/^(gemini|antigravity|3p)[-_]/i, "");
    let color = C.green;

    if (lower.includes("5h") || lower.includes("five_hour") || lower.includes("hour") || lower.includes("short")) {
      icon = "◔";
      label = lower.includes("5h") || lower.includes("five_hour") ? "5h" : label;
      color = C.green;
    } else if (lower.includes("week") || lower.includes("7d") || lower.includes("seven_day")) {
      icon = "▦";
      label = "7d";
      color = C.magenta;
    } else if (lower.includes("day") || lower.includes("24h") || lower.includes("daily")) {
      icon = "◷";
      label = "24h";
      color = C.green;
    }

    let valPart = "";
    if (typeof info.remaining_fraction === "number") {
      const remPct = Math.max(0, Math.min(100, Math.round(info.remaining_fraction * 100)));
      const displayPct = quotaShowUsed ? 100 - remPct : remPct;
      if (remPct <= 15) color = C.red;
      else if (remPct <= 30) color = C.yellow;
      valPart = `${BOLD}${displayPct}%${R}`;
    } else if (typeof info.remaining_amount === "number") {
      valPart = `${BOLD}${info.remaining_amount}${R}`;
    } else {
      continue;
    }

    let resetSec = info.reset_in_seconds;
    if (typeof resetSec !== "number" && info.reset_time) {
      const ms = Date.parse(info.reset_time) - Date.now();
      if (ms > 0) resetSec = Math.floor(ms / 1000);
    }
    const resetPart =
      typeof resetSec === "number" && resetSec > 0
        ? ` ${DIM}${fmtDurationSec(resetSec)}${R}`
        : "";

    segments.push(`${color}${icon} ${label} ${valPart}${resetPart}`);
  }

  return segments;
}

// ─── Main Renderer ───────────────────────────────────────────────────────────
export function renderStatusline(payload, options = {}) {
  const cfg = options.config ?? loadPluginConfig(options.cliConfigDir);

  if ((cfg.disabled || process.env.AGY_STATUSLINE_DISABLE === "1") && !options.ignoreDisableEnv) {
    return "";
  }

  const quotaShowUsed = options.quotaShowUsed ?? cfg.quotaMode === "used";
  const quotaFilter = options.quotaFilter ?? cfg.quotaFilter;

  const cols = Math.max(60, Number(payload.terminal_width) || 120);
  const useCache = options.useCache !== false;
  const cache = useCache ? loadCache() : {};
  const tr = parseTranscript(payload.transcript_path, cache);
  const workDir = payload.workspace?.current_dir || payload.cwd || payload.workspace?.project_dir || "";
  const git = getGitBranch(workDir, payload.vcs, cache);
  if (useCache) saveCache(cache);

  const lines = [];
  const sep = ` ${C.muted}│${R} `;

  // ── ROW 1: Metrics Strip (pure 16-color ANSI, no hardcoded bg) ─────────────
  const metrics = [];

  // 1) Quotas (auto-filtered to active model's pool: Gemini vs 3p)
  metrics.push(...buildQuotaSegments(payload.quota, payload.model, quotaShowUsed, quotaFilter));

  // 2) Input & Output tokens
  const cw = payload.context_window || {};
  const cu = cw.current_usage || null;
  const totalIn = typeof cw.total_input_tokens === "number" ? cw.total_input_tokens : tr.totalInput;
  const totalOut = typeof cw.total_output_tokens === "number" ? cw.total_output_tokens : tr.totalOutput;
  if (totalIn > 0 || cu) {
    const inVal = cu && typeof cu.input_tokens === "number" && totalIn === 0 ? cu.input_tokens : totalIn;
    metrics.push(`${C.red}in ${BOLD}${fmtTokens(inVal)}${R}`);
  }
  if (totalOut > 0) {
    metrics.push(`${C.green}out ${BOLD}${fmtTokens(totalOut)}${R}`);
  }

  // 3) Output speed (t/s)
  if (tr.tokensPerSec) {
    metrics.push(`${C.cyan}⚡ ${BOLD}${tr.tokensPerSec} t/s${R}`);
  }

  // 4) Prompt Cache & Hit Rate
  const cacheRead = tr.totalCacheRead > 0 ? tr.totalCacheRead : cu?.cache_read_input_tokens || 0;
  const denom = (tr.totalInput > 0 ? tr.totalInput : cu?.input_tokens || 0) + cacheRead;
  if (cacheRead > 0) {
    const hitPct = denom > 0 ? Math.round((cacheRead / denom) * 100) : 0;
    metrics.push(`${C.blue}cache ${BOLD}${fmtTokens(cacheRead)}${R} ${DIM}${hitPct}% hit${R}`);
  }

  // 5) Estimated Cost (only shown when CLI reports cost)
  if (payload.cost && typeof payload.cost === "object") {
    const rawUsd =
      typeof payload.cost.total_usd === "number" && Number.isFinite(payload.cost.total_usd)
        ? payload.cost.total_usd
        : typeof payload.cost.total_cost_usd === "number" && Number.isFinite(payload.cost.total_cost_usd)
          ? payload.cost.total_cost_usd
          : null;
    if (rawUsd !== null && rawUsd >= 0) {
      const prefix = payload.cost.estimated ? "~$" : "$";
      const usd = rawUsd >= 0.01 ? rawUsd.toFixed(2) : rawUsd.toFixed(4);
      metrics.push(`${C.yellow}${BOLD}${prefix}${usd}${R}`);
    }
  }

  // 6) Context Window Usage (default fg when normal, yellow >= 65%, red >= 85%)
  if (typeof cw.used_percentage === "number" || cw.context_window_size > 0) {
    const pct = typeof cw.used_percentage === "number" ? Math.round(cw.used_percentage) : 0;
    const size = cw.context_window_size || 0;
    const usedTokens =
      size > 0 && typeof cw.used_percentage === "number"
        ? Math.round((size * cw.used_percentage) / 100)
        : cu
          ? (cu.input_tokens || 0) + (cu.cache_read_input_tokens || 0) + (cu.output_tokens || 0)
          : 0;
    const ctxColor = pct >= 85 ? C.red : pct >= 65 ? C.yellow : "";
    const ratio = size > 0 ? `${fmtTokens(usedTokens)}/${fmtCtxLimit(size)}` : fmtTokens(usedTokens);
    metrics.push(`${ctxColor}▤ ctx ${BOLD}${pct}%${R} ${DIM}${ratio}${R}`);
  }

  // 7) Urgent attention badges (ANSI reverse video — adapts to dark & light terminals)
  if (payload.tool_confirmation_pending) {
    metrics.push(`${REV}${C.yellow}${BOLD} 🔔 CONFIRM ${R}`);
  } else if (payload.agent_state === "error") {
    metrics.push(`${REV}${C.red}${BOLD} ✖ ERROR ${R}`);
  }

  if (metrics.length > 0) {
    let row1 = "";
    let usedW = 0;
    const sepW = visibleWidth(sep);
    for (const seg of metrics) {
      const sw = visibleWidth(seg);
      const addW = row1 ? sw + sepW : sw;
      if (usedW + addW > cols && row1) break;
      row1 += (row1 ? sep : "") + seg;
      usedW += addW;
    }
    lines.push(row1);
  }

  // ── ROW 2: [Model + effort] │ dir git:(branch) │ title │ elapsed ───────────
  const row2Parts = [];
  const modelBadge = formatModelBadge(payload.model);
  if (modelBadge) row2Parts.push(modelBadge);

  const dirName = workDir ? path.basename(workDir) : "";
  if (dirName || git) {
    let loc = dirName ? `${C.yellow}${dirName}${R}` : "";
    if (git) {
      const vcsLabel = payload.vcs?.type || "git";
      const dirtyMark = git.dirty ? `${C.yellow}*` : "";
      const branchStr = `${C.magenta}${vcsLabel}:(${C.cyan}${git.branch}${dirtyMark}${C.magenta})${R}`;
      loc = loc ? `${loc} ${branchStr}` : branchStr;
    }
    row2Parts.push(loc);
  }

  const elapsedSec = tr.startedAtMs
    ? Math.max(0, Math.floor((Date.now() - tr.startedAtMs) / 1000))
    : null;
  const elapsedStr = elapsedSec !== null ? `${DIM}⏱ ${fmtDurationSec(elapsedSec)}${R}` : "";

  const rightBadges = [];
  if (payload.artifact_count > 0) {
    rightBadges.push(`${C.blue}📄 ${payload.artifact_count}${R}`);
  }
  if (payload.pending_input_count > 0) {
    rightBadges.push(`${C.yellow}⏳ +${payload.pending_input_count} queued${R}`);
  }
  if (payload.sandbox?.enabled) {
    rightBadges.push(`${C.green}🔒 sandbox${R}`);
  }
  const rightStr = rightBadges.join(` ${C.muted}·${R} `);

  const baseLeft = row2Parts.join(sep);
  const fixedW =
    visibleWidth(baseLeft) +
    (elapsedStr ? visibleWidth(elapsedStr) + 3 : 0) +
    (rightStr ? visibleWidth(rightStr) + 3 : 0);

  const rawTitle = (payload.conversation_title || "").trim();
  if (rawTitle) {
    const availForTitle = cols - fixedW - 4;
    if (availForTitle >= 10) {
      row2Parts.push(`${DIM}${truncateText(rawTitle, availForTitle)}${R}`);
    }
  }
  if (elapsedStr) row2Parts.push(elapsedStr);

  let row2Left = row2Parts.join(sep);
  if (rightStr) {
    const gap = cols - visibleWidth(row2Left) - visibleWidth(rightStr);
    if (gap >= 2) {
      row2Left = `${row2Left}${" ".repeat(gap)}${rightStr}`;
    } else if (gap >= -20) {
      row2Left = `${row2Left}${sep}${rightStr}`;
    }
  }
  if (row2Left) lines.push(row2Left);

  // ── ROW 3: Tool Execution Summary ──────────────────────────────────────────
  const toolParts = [];
  const activeSet = new Set();
  if (payload.agent_state === "tool_use" && tr.runningTools.length > 0) {
    for (const t of tr.runningTools) {
      if (activeSet.has(t)) continue;
      activeSet.add(t);
      toolParts.push(`${C.yellow}◐ ${BOLD}${t}${R}`);
    }
  }

  const completedEntries = Object.entries(tr.toolCounts)
    .filter(([name]) => !activeSet.has(name))
    .sort((a, b) => b[1] - a[1]);

  for (const [name, count] of completedEntries.slice(0, MAX_VISIBLE_TOOLS)) {
    toolParts.push(`${C.green}✓${R} ${name} ${DIM}×${count}${R}`);
  }
  if (completedEntries.length > MAX_VISIBLE_TOOLS) {
    toolParts.push(`${DIM}+${completedEntries.length - MAX_VISIBLE_TOOLS} more${R}`);
  }
  if (toolParts.length > 0) {
    lines.push(toolParts.join(sep));
  }

  // ── ROW 4: Loaded Skills ───────────────────────────────────────────────────
  if (tr.skills.length > 0) {
    const shown = tr.skills.slice(0, MAX_VISIBLE_SKILLS);
    const skillList = shown.map((s) => `${C.cyan}${s}${R}`).join(`${DIM}, ${R}`);
    const overflow =
      tr.skills.length > MAX_VISIBLE_SKILLS
        ? `${DIM}, +${tr.skills.length - MAX_VISIBLE_SKILLS} more${R}`
        : "";
    lines.push(`${C.green}✓${R} ${DIM}Skills (${tr.skills.length}):${R} ${skillList}${overflow}`);
  }

  // ── ROW 5+: Running Subagents ──────────────────────────────────────────────
  const subagents = Array.isArray(payload.subagents) ? payload.subagents : [];
  const runningSubs = subagents.filter((s) => s && s.status === "running");
  const completedSubs = subagents.filter((s) => s && s.status === "completed");

  if (runningSubs.length > 0) {
    for (const sub of runningSubs) {
      const meta = tr.subagentMeta.find(
        (m) => (sub.role && m.role === sub.role) || (sub.name && m.typeName === sub.name)
      );
      const nameStr = `${C.magenta}${sub.name || "subagent"}${R}`;
      const modelPart = meta?.model ? ` ${DIM}[${meta.model}]${R}` : "";
      const rolePart = sub.role
        ? `: ${DIM}${truncateText(sub.role, Math.max(20, cols - 42))}${R}`
        : "";
      const durPart = meta?.startedAtMs
        ? ` ${DIM}(${fmtDurationSec(Math.max(0, (Date.now() - meta.startedAtMs) / 1000))})${R}`
        : "";
      lines.push(`${C.yellow}◐${R} ${nameStr}${modelPart}${rolePart}${durPart}`);
    }
  } else if (completedSubs.length > 0) {
    const names = completedSubs
      .slice(0, 4)
      .map((s) => s.role || s.name)
      .filter(Boolean)
      .join(", ");
    lines.push(
      `${C.green}✓${R} ${DIM}Subagents (${completedSubs.length} done)${names ? `: ${truncateText(names, Math.max(20, cols - 30))}` : ""}${R}`
    );
  }

  // ── ROW 6+: Running Background Tasks ───────────────────────────────────────
  const taskCount = typeof payload.task_count === "number" ? payload.task_count : 0;
  if (taskCount > 0) {
    const recentTasks = tr.bgTasks.slice(-taskCount);
    if (recentTasks.length > 0) {
      const taskItems = recentTasks.map((t) => {
        const dur = t.startedAtMs
          ? ` ${DIM}(${fmtDurationSec(Math.max(0, (Date.now() - t.startedAtMs) / 1000))})${R}`
          : "";
        return `${C.cyan}${truncateText(t.label, 38)}${R}${dur}`;
      });
      const extraCount = taskCount - recentTasks.length;
      if (extraCount > 0) taskItems.push(`${DIM}+${extraCount} more${R}`);
      lines.push(`${C.yellow}⚙ Tasks (${taskCount} running):${R} ${taskItems.join(sep)}`);
    } else {
      lines.push(`${C.yellow}⚙ Background tasks: ${BOLD}${taskCount} running${R}`);
    }
  }

  // ── LAST ROW: Execution Mode & Vim Mode ────────────────────────────────────
  const modeParts = [];
  if (payload.cycle_mode) {
    const modeColor =
      payload.cycle_mode === "auto"
        ? C.yellow
        : payload.cycle_mode === "plan"
          ? C.magenta
          : C.cyan;
    const modeLabel =
      payload.cycle_mode === "auto"
        ? "auto mode on"
        : payload.cycle_mode === "plan"
          ? "plan mode on"
          : "accept-edits on";
    modeParts.push(`${modeColor}▸▸ ${modeLabel}${R} ${DIM}(shift+tab to cycle)${R}`);
  } else if (payload.agent_state && payload.agent_state !== "idle") {
    const stateMap = {
      working: `${C.cyan}⚙ working`,
      tool_use: `${C.yellow}◐ running tool`,
      reviewing: `${C.magenta}◈ reviewing`,
      authenticating: `${C.yellow}🔑 authenticating`,
      initializing: `${DIM}⏳ initializing`,
      error: `${C.red}✖ error`,
    };
    const label = stateMap[payload.agent_state] || `${DIM}${payload.agent_state}`;
    modeParts.push(`${label}${R}`);
  }

  if (payload.vim?.mode) {
    modeParts.push(`${C.green}-- ${payload.vim.mode} --${R}`);
  }

  if (payload.tool_confirmation_pending) {
    modeParts.push(`${C.yellow}${BOLD}⚠ waiting for confirmation (y/n)${R}`);
  }

  if (modeParts.length > 0) {
    lines.push(modeParts.join(` ${C.muted}·${R} `));
  }

  return lines.join("\n");
}

// ─── CLI Entrypoint ──────────────────────────────────────────────────────────
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const stdin = fs.readFileSync(0, "utf8").trim();
    if (!stdin) process.exit(0);
    const payload = JSON.parse(stdin);
    const output = renderStatusline(payload);
    if (output) process.stdout.write(output + "\n");
  } catch {
    process.exit(0);
  }
}
