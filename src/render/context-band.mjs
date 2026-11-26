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

const BOLD = '\x1b[1m';

// Exact palettes from EricJamie/claude-code-mods context-band (v0.8.1).
const PALETTES = {
  dark: {
    text: '#E6E6E6',
    muted: '#9A9A9A',
    divider: '#4A4A4A',
    warn: '#F0B429',
    danger: '#FF6B6B',
    tones: {
      fiveHour: { bg: '#183B2F', accent: '#5BD1A3' },
      sevenDay: { bg: '#2B2550', accent: '#A996FF' },
      input: { bg: '#46231D', accent: '#FF8C76' },
      output: { bg: '#1F3A1E', accent: '#7FD77B' },
      speed: { bg: '#14353F', accent: '#5BC6E4' },
      cache: { bg: '#232A55', accent: '#8F9CFF' },
      cost: { bg: '#3D331A', accent: '#E9B949' },
      ctx: { bg: '#2C2F35', accent: '#A3AAB6' },
      mode: { bg: '#2F2242', accent: '#C69BFF' },
    },
  },
  light: {
    text: '#2B2B2B',
    muted: '#6E6E6E',
    divider: '#C4C4BE',
    warn: '#B7791F',
    danger: '#C53030',
    tones: {
      fiveHour: { bg: '#DCEFE6', accent: '#2E8B6A' },
      sevenDay: { bg: '#E5E0F8', accent: '#6D4AD6' },
      input: { bg: '#F6DCD6', accent: '#C2452F' },
      output: { bg: '#DDEFD8', accent: '#3C8B3A' },
      speed: { bg: '#D9EEF4', accent: '#2A8AA6' },
      cache: { bg: '#DEE3FA', accent: '#4A5BD4' },
      cost: { bg: '#F4EACB', accent: '#B07D12' },
      ctx: { bg: '#E3E5EA', accent: '#4B5563' },
      mode: { bg: '#ECE4FA', accent: '#6D4AD6' },
    },
  },
};

const GLYPHS = {
  gauge: '◔',
  calendar: '▦',
  bolt: 'ϟ',
  coin: '$',
  doc: '▤',
};

function hexRgb(hex) {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function fgHex(hex) {
  const [r, g, b] = hexRgb(hex);
  return `\x1b[38;2;${r};${g};${b}m`;
}

function bgHex(hex) {
  const [r, g, b] = hexRgb(hex);
  return `\x1b[48;2;${r};${g};${b}m`;
}

/** Context-band exact token formatting: `53.3k`, `1M` (treats 1048576 cleanly as `1M`). */
function fmtBandTokens(n) {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n === 1_048_576) return '1M';
  if (n < 1000) return `${Math.round(n)}`;
  if (n < 1e6) return `${Number((n / 1e3).toFixed(1))}k`;
  if (n < 1e9) return `${Number((n / 1e6).toFixed(n < 1e8 ? 2 : 1))}M`;
  return `${(n / 1e9).toFixed(2)}B`;
}

/** Three significant figures for `in` / `out` / `cache` pills: `2`, `30`, `53.3k`, `1.25M`. */
function fmtTok3(n) {
  if (!Number.isFinite(n) || n <= 0) return '0';
  for (const [div, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']]) {
    if (n >= div) {
      const x = n / div;
      const formatted = x < 10 ? x.toFixed(2) : x < 100 ? x.toFixed(1) : x.toFixed(0);
      return `${Number(formatted)}${suffix}`;
    }
  }
  return `${Math.round(n)}`;
}

function fmtPercent(p) {
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

function fmtUsdBand(v) {
  if (v >= 1000) return `$${String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
  if (v >= 100) return `$${Math.round(v)}`;
  return `$${v.toFixed(2)}`;
}

/** Exact context-band compact countdown: `2d20h`, `4h50m`, `12m`. */
function fmtLeft(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'now';
  const minutes = Math.ceil(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return `${days}d${hours}h`;
  if (hours > 0) return `${hours}h${mins}m`;
  return `${mins}m`;
}

function levelOf(percent) {
  if (percent >= 85) return 'danger';
  if (percent >= 60) return 'warn';
  return 'normal';
}

function levelColor(palette, level) {
  if (level === 'danger') return palette.danger;
  if (level === 'warn') return palette.warn;
  return palette.text;
}

function pillWidth(pill) {
  return 2
    + (pill.icon ? 2 : 0)
    + (pill.label ? pill.label.length + 1 : 0)
    + pill.value.length
    + (pill.sub ? pill.sub.length + 3 : 0);
}

/** Keeps the pill band on one single line: drops low-priority sub-details, then low-priority pills. */
function fitPills(pills, budget) {
  if (!budget || budget <= 0) return pills;
  const list = pills.map((p) => ({ ...p }));
  const total = () => list.reduce((sum, pill, i) => sum + pillWidth(pill) + (i > 0 ? 1 : 0), 0);
  while (list.length > 0 && total() > budget) {
    let worst = { index: 0, isSub: false, rank: -1 };
    list.forEach((pill, index) => {
      if (pill.sub && pill.subPriority !== undefined && pill.subPriority > worst.rank) {
        worst = { index, isSub: true, rank: pill.subPriority };
      }
      if (pill.priority > worst.rank) {
        worst = { index, isSub: false, rank: pill.priority };
      }
    });
    const target = list[worst.index];
    if (!target) break;
    if (worst.isSub) list[worst.index] = { ...target, sub: undefined };
    else list.splice(worst.index, 1);
  }
  return list;
}

function renderPill(pill, palette) {
  const tone = palette.tones[pill.tone] ?? palette.tones.ctx;
  const bg = bgHex(tone.bg);
  const parts = [];

  parts.push(`${bg}${fgHex(tone.accent)} ${pill.icon ? `${GLYPHS[pill.icon]} ` : ''}`);
  if (pill.label) {
    parts.push(`${fgHex(pill.labelIsAccent ? tone.accent : palette.muted)}${pill.label} `);
  }
  parts.push(`${fgHex(levelColor(palette, pill.level))}${pill.isBold ? BOLD : ''}${pill.value}${pill.isBold ? `${RESET}${bg}` : ''}`);
  if (pill.sub) {
    parts.push(`${fgHex(palette.divider)} │ ${fgHex(palette.muted)}${pill.sub}`);
  }
  parts.push(` ${RESET}`);
  return parts.join('');
}

function extractTokenStats(f) {
  const cw = f.stdin.context_window;
  const cur = cw?.current_usage;
  const st = f.transcript?.sessionTokens;

  const input = cw?.total_input_tokens ?? st?.inputTokens ?? cur?.input_tokens ?? 0;
  const output = cw?.total_output_tokens ?? st?.outputTokens ?? cur?.output_tokens ?? 0;
  const cacheRead = (st?.cacheReadTokens > 0 ? st.cacheReadTokens : null) ?? cur?.cache_read_input_tokens ?? 0;
  const cacheWrite = (st?.cacheCreationTokens > 0 ? st.cacheCreationTokens : null) ?? cur?.cache_creation_input_tokens ?? 0;
  const cached = cacheRead + cacheWrite;

  return { input, output, cacheRead, cacheWrite, cached };
}

function buildPills(f) {
  const display = f.config?.display;
  const pills = [];

  // 1. Quota pills (5h, 7d, etc.)
  if (display?.contextBandShowQuota !== false) {
    const windows = getQuotaWindows(f.stdin, f.now, display?.quotaFilter ?? 'auto');
    for (const w of windows) {
      const isFiveHour = w.label.includes('5h');
      const mode = display?.usageValue ?? 'percent';
      const shownPct = mode === 'remaining' ? w.remainingPercent : w.usedPercent;
      const sub = w.resetAt ? fmtLeft(w.resetAt.getTime() - f.now) : undefined;
      pills.push({
        id: `quota-${w.key}`,
        tone: isFiveHour ? 'fiveHour' : 'sevenDay',
        icon: isFiveHour ? 'gauge' : 'calendar',
        label: w.label,
        value: fmtPercent(shownPct),
        level: levelOf(w.usedPercent),
        isBold: true,
        sub,
        priority: isFiveHour ? 3 : 4,
        subPriority: isFiveHour ? 6 : 6.5,
      });
    }
  }

  // 2. Input / Output token pills
  const tok = extractTokenStats(f);
  if (display?.contextBandShowTokens !== false && (tok.input > 0 || tok.output > 0)) {
    pills.push({
      id: 'in',
      tone: 'input',
      label: 'in',
      labelIsAccent: true,
      value: fmtTok3(tok.input),
      priority: 10,
    });
    pills.push({
      id: 'out',
      tone: 'output',
      label: 'out',
      labelIsAccent: true,
      value: fmtTok3(tok.output),
      priority: 8,
    });
  }

  // 3. Generation speed pill (`ϟ 36 t/s`)
  if (display?.contextBandShowSpeed !== false && typeof f.outputSpeed === 'number' && f.outputSpeed > 0) {
    pills.push({
      id: 'speed',
      tone: 'speed',
      icon: 'bolt',
      value: `${Math.round(f.outputSpeed)} t/s`,
      priority: 5.5,
    });
  }

  // 4. Cache pill (`cache 53.3k │ 59% hit`)
  if (display?.contextBandShowCache !== false) {
    const hitRatio = getCacheHitRatio(f.stdin, f.transcript);
    if (tok.cached > 0 || hitRatio !== null) {
      pills.push({
        id: 'cache',
        tone: 'cache',
        label: 'cache',
        labelIsAccent: true,
        value: tok.cached > 0 ? fmtTok3(tok.cached) : `${Math.round((hitRatio ?? 0) * 100)}%`,
        sub: tok.cached > 0 && hitRatio !== null ? `${Math.round(hitRatio * 100)}% hit` : undefined,
        priority: 9,
        subPriority: 18,
      });
    }
  }

  // 5. Cost pill (`$ $0.18`)
  if (display?.contextBandShowCost !== false) {
    const cost = getSessionCostUsd(f.stdin);
    if (cost && cost.usd >= 0) {
      const prefix = cost.estimated ? '~' : '';
      pills.push({
        id: 'cost',
        tone: 'cost',
        icon: 'coin',
        value: `${prefix}${fmtUsdBand(cost.usd)}`,
        priority: 5,
      });
    }
  }

  // 6. Context window pill (`▤ ctx 5% │ 53.3k/1M`)
  const ctx = getContextUsage(f.stdin, display?.autoCompactWindow, f.transcript?.contextTokens);
  if (ctx.reported) {
    pills.push({
      id: 'ctx',
      tone: 'ctx',
      icon: 'doc',
      label: 'ctx',
      value: `${Math.round(ctx.percent)}%`,
      level: levelOf(ctx.percent),
      isBold: true,
      sub: ctx.size > 0 ? `${fmtBandTokens(ctx.tokens)}/${fmtBandTokens(ctx.size)}` : undefined,
      priority: 2,
      subPriority: 15,
    });
  }

  // 7. Non-default cycle mode pill (only when modeLine footer is turned off)
  if (display?.contextBandShowMode !== false && display?.showModeLine !== true) {
    const cycleMode = stdinText(f.stdin.cycle_mode, 24)?.toLowerCase();
    if (cycleMode && cycleMode !== 'default' && cycleMode !== 'auto' && cycleMode !== 'normal') {
      pills.push({
        id: 'mode',
        tone: 'mode',
        label: 'mode',
        labelIsAccent: true,
        value: cycleMode,
        priority: 12,
      });
    }
  }

  return pills;
}

function thresholds(f) {
  return {
    warning: f.config?.display?.contextWarningThreshold,
    critical: f.config?.display?.contextCriticalThreshold,
  };
}

/**
 * Renders the context-band row.
 * Default style (`pills`): exact Claude Code `context-band` colored pill strip:
 * ` ◔ 5h 0% │ 4h50m  ▦ 7d 12% │ 2d20h  in 2  out 30  ϟ 36 t/s  cache 53.3k │ 59% hit  $ $0.18  ▤ ctx 5% │ 53.3k/1M `
 */
export function contextBandLine(f) {
  const display = f.config?.display;
  if (display?.showContextBand !== true) return null;

  if ((display.contextBandStyle ?? 'pills') === 'bar') {
    return contextBandBarLine(f);
  }

  const palette = display.contextBandTheme === 'light' ? PALETTES.light : PALETTES.dark;
  const pills = buildPills(f);
  if (pills.length === 0) return null;

  const shown = fitPills(pills, f.width);
  return shown.map((pill) => renderPill(pill, palette)).join(' ');
}

function contextBandBarLine(f) {
  const display = f.config?.display;
  const colors = f.config?.colors;
  const segments = [];

  const ctx = getContextUsage(f.stdin, display.autoCompactWindow, f.transcript?.contextTokens);
  if (ctx.reported) {
    const color = getContextColor(ctx.percent, colors, thresholds(f));
    const bar = display.contextBandShowBar !== false
      ? `${coloredBar(ctx.percent, f.barWidth, colors, thresholds(f))} `
      : '';
    const ratio = display.contextBandShowTokens !== false && ctx.size > 0
      ? ` ${label(`(${fmtBandTokens(ctx.tokens)}/${fmtBandTokens(ctx.size)})`, colors)}`
      : '';
    segments.push(`${label('ctx', colors)} ${bar}${color}${ctx.percent}%${RESET}${ratio}`);
  }

  if (display.contextBandShowQuota !== false) {
    const windows = getQuotaWindows(f.stdin, f.now, display?.quotaFilter ?? 'auto');
    const mode = display.usageValue ?? 'percent';
    const quotaParts = windows.map((w) => {
      const pct = formatQuotaPercent(w.usedPercent, colors, mode);
      const reset = w.resetAt ? fmtLeft(w.resetAt.getTime() - f.now) : '';
      return reset ? `${label(w.label, colors)} ${pct} ${label(`(${reset})`, colors)}` : `${label(w.label, colors)} ${pct}`;
    });
    if (quotaParts.length > 0) segments.push(quotaParts.join(label(' · ', colors)));
  }

  if (display.contextBandShowCache !== false) {
    const hit = getCacheHitRatio(f.stdin, f.transcript);
    if (hit !== null) segments.push(`${label('cache', colors)} ${label(`${Math.round(hit * 100)}%`, colors)}`);
  }

  if (display.contextBandShowCost !== false) {
    const cost = getSessionCostUsd(f.stdin);
    if (cost && cost.usd > 0) segments.push(label(`${cost.estimated ? '~' : ''}${fmtUsdBand(cost.usd)}`, colors));
  }

  if (display.contextBandShowMode !== false) {
    const cycleMode = stdinText(f.stdin.cycle_mode, 24)?.toLowerCase();
    if (cycleMode && cycleMode !== 'default' && cycleMode !== 'auto' && cycleMode !== 'normal') {
      segments.push(magenta(cycleMode));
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
  const windows = getQuotaWindows(f.stdin, f.now, display?.quotaFilter ?? 'auto');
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
