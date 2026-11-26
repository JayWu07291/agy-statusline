import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { interpolate, t } from './i18n.mjs';

export const MAX_TERMINAL_WIDTH = 1000;

// C0/C1 controls, DEL, and Unicode bidi overrides/isolates.
const CONTROL_AND_BIDI = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\u206A-\u206F]/g;

/** Strip escape sequences, control chars, and bidi overrides from untrusted terminal text. */
export function sanitizeDisplayText(input) {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, '')
    .replace(/\x1B[@-Z\\-_]/g, '')
    .replace(CONTROL_AND_BIDI, '');
}

export function truncateString(text, maxLen, suffix = '...') {
  if (!text) return '';
  return text.length <= maxLen ? text : text.slice(0, Math.max(0, maxLen - suffix.length)) + suffix;
}

const LINK_PROTOCOLS = new Set(['https:', 'file:']);

export function getFileHref(filePath) {
  try {
    return pathToFileURL(path.resolve(filePath)).toString();
  } catch {
    return null;
  }
}

export function safeHyperlink(uri, text) {
  if (!uri) return text;
  try {
    const url = new URL(sanitizeDisplayText(uri));
    return LINK_PROTOCOLS.has(url.protocol) ? `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\` : text;
  } catch {
    return text;
  }
}

function parseColumns(value) {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed > 0
    ? Math.min(Math.floor(parsed), MAX_TERMINAL_WIDTH)
    : null;
}

export function getTerminalWidth(stdinWidth) {
  return parseColumns(stdinWidth)
    ?? parseColumns(process.env.COLUMNS)
    ?? parseColumns(process.stdout?.columns)
    ?? parseColumns(process.stderr?.columns);
}

/** `1.0M`, `45k`, or `800`. */
export function formatTokens(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

export function formatContextValue(context, mode = 'percent') {
  const { percent, tokens, size } = context;
  const ratio = size > 0 ? `${formatTokens(tokens)}/${formatTokens(size)}` : formatTokens(tokens);
  if (mode === 'tokens') return ratio;
  if (mode === 'both') return size > 0 ? `${percent}% (${ratio})` : `${percent}%`;
  if (mode === 'remaining') return `${Math.max(0, 100 - percent)}%`;
  return `${percent}%`;
}

export function formatSessionDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return '<1m';
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export function formatUsd(usd) {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return '$0.00';
  if (usd > 0 && usd < 0.01) return '<$0.01';
  return `$${usd.toFixed(2)}`;
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 B';
  const gb = bytes / (1024 ** 3);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 ** 2);
  return `${Math.round(mb)} MB`;
}

export function formatDurationShort(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  const totalMins = Math.ceil(ms / 60_000);
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return hours % 24 > 0 ? `${days}d ${hours % 24}h` : `${days}d`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function wallClock(display) {
  return {
    hourCycle: display?.hourCycle ?? 'auto',
    showSeconds: display?.showClockSeconds ?? false,
  };
}

export function formatAbsoluteTime(at, now, opts, pattern = 'format.absoluteTime') {
  const timeOpts = { hour: '2-digit', minute: '2-digit' };
  if (opts?.showSeconds) timeOpts.second = '2-digit';
  if (opts?.hourCycle && opts.hourCycle !== 'auto') timeOpts.hourCycle = opts.hourCycle;
  const time = at.toLocaleTimeString([], timeOpts);
  const sameDay = at.toDateString() === now.toDateString();
  const value = sameDay ? time : `${at.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
  return interpolate(t(pattern), { time: value });
}

export function formatResetTime(resetAt, mode, opts, now) {
  if (!resetAt) return '';
  const remainingMs = resetAt.getTime() - now;
  if (remainingMs <= 0) return '';
  if (mode === 'relative' || !mode) return formatDurationShort(remainingMs);
  const absolute = formatAbsoluteTime(resetAt, new Date(now), opts);
  return mode === 'absolute' ? absolute : `${formatDurationShort(remainingMs)}, ${absolute}`;
}

export function formatAgo(ms) {
  if (ms < 0) return t('format.justNow');
  const ago = (value) => interpolate(t('format.relativeTime'), { value });
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return ago(`${seconds}s`);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return ago(`${minutes}m`);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return ago(minutes % 60 > 0 ? `${hours}h ${minutes % 60}m` : `${hours}h`);
  const days = Math.floor(hours / 24);
  return ago(hours % 24 > 0 ? `${days}d ${hours % 24}h` : `${days}d`);
}
