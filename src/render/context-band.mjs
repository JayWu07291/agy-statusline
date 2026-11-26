import { t } from '../i18n.mjs';
import {
  getCacheHitRatio,
  getContextUsage,
  getQuotaWindows,
  getSessionCostUsd,
  stdinText,
} from '../stdin.mjs';
import {
  formatContextValue,
  formatResetTime,
  formatTokens,
  formatUsd,
  wallClock,
} from '../utils.mjs';
import {
  coloredBar,
  critical,
  formatQuotaPercent,
  getContextColor,
  label,
  magenta,
  quotaBar,
  RESET,
  warning,
} from './colors.mjs';

function thresholds(f) {
  return {
    warning: f.config?.display?.contextWarningThreshold,
    critical: f.config?.display?.contextCriticalThreshold,
  };
}

/**
 * Compact `context-band` inspired telemetry row:
 * `ctx ██░░░░░░░░ 14% (148k/1.0M) │ 5h 12% (3h 20m) · 7d 6% (6d 11h) │ cache 72% │ $0.42 │ plan`
 */
export function contextBandLine(f) {
  const display = f.config?.display;
  if (display?.showContextBand !== true) return null;

  const colors = f.config?.colors;
  const segments = [];

  // 1. Context window fill
  const ctx = getContextUsage(f.stdin, display.autoCompactWindow, f.transcript?.contextTokens);
  if (ctx.reported) {
    const color = getContextColor(ctx.percent, colors, thresholds(f));
    const bar = display.contextBandShowBar !== false
      ? `${coloredBar(ctx.percent, f.barWidth, colors, thresholds(f))} `
      : '';
    const ratio = display.contextBandShowTokens !== false && ctx.size > 0
      ? ` ${label(`(${formatTokens(ctx.tokens)}/${formatTokens(ctx.size)})`, colors)}`
      : '';
    segments.push(`${label('ctx', colors)} ${bar}${color}${ctx.percent}%${RESET}${ratio}`);
  }

  // 2. Rate limits / Antigravity quota buckets
  if (display.contextBandShowQuota !== false) {
    const windows = getQuotaWindows(f.stdin, f.now);
    const clock = wallClock(display);
    const mode = display.usageValue ?? 'percent';
    const timeFormat = display.timeFormat === 'absolute' ? 'absolute' : 'relative';
    const quotaParts = windows.map((w) => {
      const pct = formatQuotaPercent(w.usedPercent, colors, mode);
      const reset = formatResetTime(w.resetAt, timeFormat, clock, f.now);
      return reset
        ? `${label(w.label, colors)} ${pct} ${label(`(${reset})`, colors)}`
        : `${label(w.label, colors)} ${pct}`;
    });
    if (quotaParts.length > 0) {
      segments.push(quotaParts.join(label(' · ', colors)));
    }
  }

  // 3. Prompt cache hit ratio
  if (display.contextBandShowCache !== false) {
    const hit = getCacheHitRatio(f.stdin, f.transcript);
    if (hit !== null) {
      const pct = Math.round(hit * 100);
      segments.push(`${label('cache', colors)} ${label(`${pct}%`, colors)}`);
    }
  }

  // 4. Session cost
  if (display.contextBandShowCost !== false) {
    const cost = getSessionCostUsd(f.stdin);
    if (cost && cost.usd > 0) {
      const prefix = cost.estimated ? '~' : '';
      segments.push(label(`${prefix}${formatUsd(cost.usd)}`, colors));
    }
  }

  // 5. Notable mode / sandbox indicator (only when non-default)
  if (display.contextBandShowMode !== false) {
    const badges = [];
    const cycleMode = stdinText(f.stdin.cycle_mode, 24)?.toLowerCase();
    if (cycleMode && cycleMode !== 'default' && cycleMode !== 'auto' && cycleMode !== 'normal') {
      badges.push(magenta(cycleMode));
    }
    if (f.stdin.sandbox?.enabled === true) {
      badges.push(label('sandbox', colors));
    }
    if (badges.length > 0) {
      segments.push(badges.join(' '));
    }
  }

  return segments.length > 0 ? segments.join(label(' │ ', colors)) : null;
}

/** Classic claude-hud `Context █████░░░░░ 45%` bar & value (used when showContextBar: true or compact layout). */
export function contextBarAndValue(f) {
  const display = f.config?.display;
  const colors = f.config?.colors;
  const ctx = getContextUsage(f.stdin, display?.autoCompactWindow, f.transcript?.contextTokens);
  const value = `${getContextColor(ctx.percent, colors, thresholds(f))}${formatContextValue(ctx, display?.contextValue ?? 'percent')}${RESET}`;
  const bar = display?.showContextBar !== false
    ? coloredBar(ctx.percent, f.barWidth, colors, thresholds(f))
    : null;
  return { bar, value, reported: ctx.reported };
}

export function tokenBreakdown(f) {
  const display = f.config?.display;
  const usage = f.stdin.context_window?.current_usage;
  if (display?.showTokenBreakdown === false || !usage) return '';
  const ctx = getContextUsage(f.stdin, display?.autoCompactWindow, f.transcript?.contextTokens);
  if (ctx.percent < (display?.contextCriticalThreshold ?? 85)) return '';
  const input = formatTokens(usage.input_tokens ?? 0);
  const cache = formatTokens((usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0));
  return label(` (${t('format.in')}: ${input}, ${t('format.cache')}: ${cache})`, f.config?.colors);
}

export function contextLine(f) {
  if (f.config?.display?.showContextBar !== true) return null;
  const { bar, value, reported } = contextBarAndValue(f);
  if (!reported) return null;
  const prefix = label(t('label.context'), f.config?.colors);
  return `${prefix} ${bar ? `${bar} ` : ''}${value}${tokenBreakdown(f)}`;
}

/** Classic claude-hud `Usage` line (used when showUsage: true). */
export function usageLine(f) {
  const display = f.config?.display;
  if (display?.showUsage !== true) return null;
  const windows = getQuotaWindows(f.stdin, f.now);
  if (windows.length === 0) return null;

  const maxUsed = Math.max(...windows.map((w) => w.usedPercent));
  if (maxUsed < (display.usageThreshold ?? 0)) return null;

  const colors = f.config?.colors;
  const clock = wallClock(display);
  const mode = display.usageValue ?? 'percent';
  const timeFormat = display.timeFormat === 'absolute' ? 'absolute' : 'relative';

  if (maxUsed >= 100) {
    const maxed = windows.find((w) => w.usedPercent >= 100);
    const reset = formatResetTime(maxed?.resetAt ?? null, timeFormat, clock, f.now);
    const suffix = reset ? ` (${display.showResetLabel !== false ? `${t('format.resetsIn')} ` : ''}${reset})` : '';
    return `${label(t('label.usage'), colors)} ${critical(`⚠ ${t('status.limitReached')}${suffix}`, colors)}`;
  }

  const parts = windows.map((w) => {
    const pct = formatQuotaPercent(w.usedPercent, colors, mode);
    const reset = formatResetTime(w.resetAt, timeFormat, clock, f.now);
    if (display.usageCompact) {
      return reset ? `${label(`${w.label}:`, colors)} ${pct} ${label(`(${reset})`, colors)}` : `${label(`${w.label}:`, colors)} ${pct}`;
    }
    const resetText = reset
      ? (display.showResetLabel !== false ? `${t(timeFormat === 'absolute' ? 'format.resets' : 'format.resetsIn')} ${reset}` : reset)
      : '';
    if (display.usageBarEnabled) {
      return `${label(w.label, colors)} ${quotaBar(w.usedPercent, f.barWidth, colors)} ${pct}${resetText ? ` (${resetText})` : ''}`;
    }
    return `${label(w.label, colors)} ${pct}${resetText ? ` (${resetText})` : ''}`;
  });

  const prefix = display.usageCompact ? '' : `${label(t('label.usage'), colors)} `;
  return `${prefix}${parts.join(' | ')}`;
}

export function cacheHitRateLine(f) {
  if (f.config?.display?.showCacheHitRate !== true) return null;
  const ratio = getCacheHitRatio(f.stdin, f.transcript);
  if (ratio === null) return null;
  return `${label(t('label.cacheHitRate'), f.config?.colors)} ${(ratio * 100).toFixed(1)}%`;
}

export function promptCacheLine(f) {
  const display = f.config?.display;
  const cache = f.stdin.prompt_cache;
  if (!display?.showPromptCache || !cache?.caching_observed) return null;
  const colors = f.config?.colors;
  const expiresAtMs = typeof cache.expires_at === 'number' ? cache.expires_at * 1000 : 0;
  const remainingMs = cache.warm ? expiresAtMs - f.now : 0;
  if (remainingMs <= 0) {
    return `${label(t('label.promptCache'), colors)} ${label(`⏱ ${t('status.expired')}`, colors)}`;
  }
  const clock = wallClock(display);
  const reset = formatResetTime(new Date(expiresAtMs), 'relative', clock, f.now);
  const value = remainingMs <= 60_000 ? warning(`⏱ ${reset}`, colors) : `${getContextColor(0, colors)}⏱ ${reset}${RESET}`;
  return `${label(t('label.promptCache'), colors)} ${value}`;
}
