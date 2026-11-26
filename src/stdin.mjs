import { sanitizeDisplayText } from './utils.mjs';

const NO_DATA_TIMEOUT_MS = 250;
const IDLE_TIMEOUT_MS = 250;
const MAX_STDIN_BYTES = 256 * 1024;

const EFFORT_SYMBOLS = {
  low: '○',
  medium: '◔',
  high: '◑',
  xhigh: '◕',
  max: '●',
};

const PAREN_EFFORT_RE = /\s*\((low|medium|high|xhigh|max)\)\s*$/i;

/** Non-blocking JSON reader for stdin; returns null on TTY, empty input, timeout, or invalid JSON. */
export function readStdin(stream = process.stdin) {
  if (stream.isTTY) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    let idleTimer;

    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(noDataTimer);
      clearTimeout(idleTimer);
      if (typeof stream.pause === 'function') stream.pause();
      resolve(value);
    };

    const parse = () => {
      try {
        const value = JSON.parse(raw.replace(/^\uFEFF/, ''));
        return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
      } catch {
        return null;
      }
    };

    const noDataTimer = setTimeout(() => {
      if (!raw) finish(null);
    }, NO_DATA_TIMEOUT_MS);

    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > MAX_STDIN_BYTES) {
        finish(null);
        return;
      }
      clearTimeout(noDataTimer);
      clearTimeout(idleTimer);
      const parsed = parse();
      if (parsed) {
        finish(parsed);
        return;
      }
      idleTimer = setTimeout(() => finish(parse()), IDLE_TIMEOUT_MS);
    });
    stream.on('end', () => finish(parse()));
    stream.on('error', () => finish(null));
  });
}

export function stdinText(value, maxLength = 80) {
  if (typeof value !== 'string') return undefined;
  return sanitizeDisplayText(value).trim().slice(0, maxLength) || undefined;
}

export function stripContextSuffix(name) {
  return name.replace(/\s*\([^)]*\bcontext\b[^)]*\)/i, '').trim();
}

export function stripEffortSuffix(name) {
  return name.replace(PAREN_EFFORT_RE, '').trim();
}

export function resolveEffortLevel(stdin) {
  const raw = stdinText(stdin?.model?.effort, 32)
    ?? stdinText(stdin?.effort?.level, 32)
    ?? stdinText(stdin?.model?.display_name, 80)?.match(PAREN_EFFORT_RE)?.[1];
  if (!raw) return null;
  const level = raw.toLowerCase();
  return {
    level,
    symbol: EFFORT_SYMBOLS[level] ?? '',
  };
}

export function resolveModelName(stdin, transcript, modelSource = 'stdin') {
  const fromStdin = stdinText(stdin?.model?.display_name, 80) ?? stdinText(stdin?.model?.id, 80);
  const fromTranscript = stdinText(transcript?.lastAssistantModel, 80);
  if (modelSource === 'transcript' && fromTranscript) return fromTranscript;
  if (modelSource === 'auto' && fromTranscript && !fromStdin) return fromTranscript;
  return fromStdin ?? fromTranscript ?? 'Antigravity';
}

export function formatModelName(name, format = 'full', override = '', hasEffortBadge = false) {
  if (override) return override;
  // Avoid redundant "(High) ◑ high" when effort badge is already rendered.
  const base = hasEffortBadge ? stripEffortSuffix(name) : name;
  if (!format || format === 'full') return base;
  const compact = stripContextSuffix(base);
  if (format === 'short') {
    return compact.replace(/^(?:Gemini|Claude)\s+/i, '');
  }
  return compact;
}

export function getProviderLabel(stdin) {
  const planTier = stdinText(stdin?.plan_tier, 32);
  return planTier ?? null;
}

export function getSessionTitle(stdin) {
  return stdinText(stdin?.conversation_title, 80) ?? stdinText(stdin?.session_name, 80);
}

export function getEffectiveCwd(stdin) {
  return stdinText(stdin?.workspace?.current_dir, 512)
    ?? stdinText(stdin?.cwd, 512)
    ?? stdinText(stdin?.workspace?.project_dir, 512);
}

function clampPercent(value) {
  return Math.round(Math.min(100, Math.max(0, value)));
}

export function getContextUsage(stdin, autoCompactWindow = null, transcriptContextTokens = null) {
  const cw = stdin?.context_window;
  const rawSize = typeof cw?.context_window_size === 'number' && cw.context_window_size > 0
    ? cw.context_window_size
    : 0;
  const effectiveSize = autoCompactWindow && rawSize > 0
    ? Math.min(autoCompactWindow, rawSize)
    : (autoCompactWindow || rawSize);

  const cur = cw?.current_usage;
  let currentTokens = 0;
  if (cur && typeof cur === 'object') {
    currentTokens = (cur.input_tokens ?? 0)
      + (cur.cache_creation_input_tokens ?? 0)
      + (cur.cache_read_input_tokens ?? 0);
  } else if (typeof transcriptContextTokens === 'number' && transcriptContextTokens > 0) {
    currentTokens = transcriptContextTokens;
  }

  let percent = 0;
  if (effectiveSize > 0 && currentTokens > 0 && autoCompactWindow) {
    percent = clampPercent((currentTokens / effectiveSize) * 100);
  } else if (typeof cw?.used_percentage === 'number' && Number.isFinite(cw.used_percentage)) {
    percent = clampPercent(cw.used_percentage);
  } else if (effectiveSize > 0 && currentTokens > 0) {
    percent = clampPercent((currentTokens / effectiveSize) * 100);
  }

  const tokens = currentTokens > 0
    ? currentTokens
    : (effectiveSize > 0 && percent > 0 ? Math.round((percent / 100) * effectiveSize) : 0);

  return {
    percent,
    tokens,
    size: effectiveSize,
    reported: typeof cw?.used_percentage === 'number' || currentTokens > 0 || rawSize > 0,
  };
}

function quotaPoolOf(key) {
  const lower = key.toLowerCase();
  if (lower.startsWith('3p') || lower.includes('third_party')) return '3p';
  if (lower.startsWith('gemini')) return 'gemini';
  return 'other';
}

function isThirdPartyModel(stdin) {
  const id = `${stdin?.model?.id ?? ''} ${stdin?.model?.display_name ?? ''}`.toLowerCase().trim();
  if (!id) return false;
  if (id.includes('gemini')) return false;
  return /\b(claude|opus|sonnet|haiku|gpt|o1|o3|o4|llama|deepseek|qwen|mistral)\b/.test(id);
}

function shortenQuotaKey(key, keepPoolPrefix) {
  const lower = key.toLowerCase();
  const prefix = keepPoolPrefix && quotaPoolOf(key) === '3p' ? '3p-' : '';
  if (lower.includes('5h') || lower.includes('five_hour')) return `${prefix}5h`;
  if (lower.includes('weekly') || lower.includes('7d') || lower.includes('seven_day')) return `${prefix}7d`;
  if (lower.includes('daily') || lower.includes('24h')) return `${prefix}24h`;
  return key.replace(/^(?:gemini|3p)[-_]/i, prefix);
}

/**
 * Normalizes Antigravity `stdin.quota` (remaining_fraction / reset_time / reset_in_seconds)
 * and Claude Code `stdin.rate_limits` (used_percentage / resets_at) into unified quota windows.
 * `quotaFilter`: 'auto' (active model's pool), 'all', 'gemini', or '3p'.
 */
export function getQuotaWindows(stdin, now = Date.now(), quotaFilter = 'auto') {
  const rawWindows = [];

  if (stdin?.quota && typeof stdin.quota === 'object') {
    for (const [key, bucket] of Object.entries(stdin.quota)) {
      if (!bucket || typeof bucket !== 'object') continue;
      let usedPercent = null;
      if (typeof bucket.remaining_fraction === 'number' && Number.isFinite(bucket.remaining_fraction)) {
        usedPercent = clampPercent((1 - bucket.remaining_fraction) * 100);
      } else if (typeof bucket.used_percentage === 'number' && Number.isFinite(bucket.used_percentage)) {
        usedPercent = clampPercent(bucket.used_percentage);
      }
      if (usedPercent === null) continue;

      let resetAt = null;
      if (typeof bucket.reset_time === 'string') {
        const parsed = new Date(bucket.reset_time);
        if (!Number.isNaN(parsed.getTime())) resetAt = parsed;
      } else if (typeof bucket.reset_in_seconds === 'number' && Number.isFinite(bucket.reset_in_seconds) && bucket.reset_in_seconds > 0) {
        resetAt = new Date(now + bucket.reset_in_seconds * 1000);
      }

      rawWindows.push({
        key,
        pool: quotaPoolOf(key),
        usedPercent,
        remainingPercent: Math.max(0, 100 - usedPercent),
        resetAt,
      });
    }
  }

  let filtered = rawWindows;
  if (rawWindows.length > 0 && quotaFilter !== 'all') {
    const targetPool = quotaFilter === 'auto'
      ? (isThirdPartyModel(stdin) ? '3p' : 'gemini')
      : quotaFilter;
    const matched = rawWindows.filter((w) => w.pool === targetPool || w.pool === 'other');
    if (matched.length > 0) filtered = matched;
  }

  const keepPoolPrefix = quotaFilter === 'all';
  const windows = filtered.map((w) => ({
    ...w,
    label: shortenQuotaKey(w.key, keepPoolPrefix),
  }));

  if (windows.length === 0 && stdin?.rate_limits && typeof stdin.rate_limits === 'object') {
    const entries = [
      ['5h', stdin.rate_limits.five_hour],
      ['7d', stdin.rate_limits.seven_day],
    ];
    for (const [label, limit] of entries) {
      if (!limit || typeof limit.used_percentage !== 'number' || !Number.isFinite(limit.used_percentage)) continue;
      const usedPercent = clampPercent(limit.used_percentage);
      const resetAt = typeof limit.resets_at === 'number' && limit.resets_at > 0
        ? new Date(limit.resets_at * 1000)
        : null;
      windows.push({
        key: label,
        pool: 'other',
        label,
        usedPercent,
        remainingPercent: Math.max(0, 100 - usedPercent),
        resetAt,
      });
    }
  }

  // Sort 5h before 7d for clean predictable display.
  windows.sort((a, b) => {
    const rank = (label) => (label.includes('5h') ? 0 : label.includes('24h') ? 1 : label.includes('7d') ? 2 : 3);
    return rank(a.label) - rank(b.label) || a.label.localeCompare(b.label);
  });

  return windows;
}

export function getSessionCostUsd(stdin) {
  const cost = stdin?.cost;
  if (!cost || typeof cost !== 'object') return null;
  if (typeof cost.total_usd === 'number' && Number.isFinite(cost.total_usd)) {
    return { usd: cost.total_usd, estimated: cost.estimated === true };
  }
  if (typeof cost.total_cost_usd === 'number' && Number.isFinite(cost.total_cost_usd)) {
    return { usd: cost.total_cost_usd, estimated: false };
  }
  return null;
}

export function getSessionDurationMs(stdin, transcript, now = Date.now()) {
  const direct = stdin?.cost?.total_duration_ms;
  if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) {
    return direct;
  }
  if (transcript?.sessionStart instanceof Date) {
    return Math.max(0, now - transcript.sessionStart.getTime());
  }
  return null;
}

export function getCacheHitRatio(stdin, transcript) {
  const direct = stdin?.prompt_cache?.hit_ratio;
  if (typeof direct === 'number' && Number.isFinite(direct)) {
    return Math.min(1, Math.max(0, direct));
  }
  const cur = stdin?.context_window?.current_usage;
  if (cur && typeof cur === 'object') {
    const read = cur.cache_read_input_tokens ?? 0;
    const input = cur.input_tokens ?? 0;
    const creation = cur.cache_creation_input_tokens ?? 0;
    const denom = read + input + creation;
    if (read > 0 && denom > 0) return Math.min(1, Math.max(0, read / denom));
  }
  const st = transcript?.sessionTokens;
  if (st) {
    const denom = st.cacheReadTokens + st.inputTokens + st.cacheCreationTokens;
    if (st.cacheReadTokens > 0 && denom > 0) return Math.min(1, Math.max(0, st.cacheReadTokens / denom));
  }
  return null;
}
