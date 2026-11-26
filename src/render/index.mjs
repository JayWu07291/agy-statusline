import * as os from 'node:os';
import { DEFAULT_ELEMENT_ORDER, DEFAULT_MERGE_GROUPS, DEFAULT_PROJECT_LINE_ORDER } from '../config.mjs';
import { t } from '../i18n.mjs';
import { formatAgo, formatBytes, getTerminalWidth, sanitizeDisplayText } from '../utils.mjs';
import { activityLine } from './activity.mjs';
import { separatorLine, visibleWidth, wrapToWidth } from './ansi.mjs';
import { critical, dim, getQuotaColor, label, quotaBar, RESET } from './colors.mjs';
import { cacheHitRateLine, contextBandLine, contextBarAndValue, contextLine, promptCacheLine, tokenBreakdown, usageLine } from './context-band.mjs';
import {
  addedDirs,
  authPart,
  compactionsPart,
  configCountParts,
  costPart,
  customLinePart,
  durationPart,
  gitFilesLine,
  modelBadge,
  orderParts,
  projectParts,
  sessionNamePart,
  sessionTokensSummary,
  versionPart,
} from './parts.mjs';

const ACTIVITY = new Set(['tools', 'skills', 'mcp', 'agents', 'todos', 'modeLine', 'subagentFeed']);

function createFrame(ctx, columns, now) {
  const maxWidth = ctx.config?.maxWidth ?? null;
  const width = ctx.config?.forceMaxWidth && maxWidth !== null ? maxWidth : (columns ?? maxWidth);
  const barWidth = columns === null || columns >= 100 ? 10 : columns >= 60 ? 6 : 4;
  return { ...ctx, now, width, barWidth };
}

function mcpErrorsBadge(f, names) {
  const safe = names.map((n) => sanitizeDisplayText(n).trim().slice(0, 64)).filter(Boolean);
  if (safe.length === 0) return '';
  const overflow = safe.length > 3 ? ` +${safe.length - 3}` : '';
  return critical(`⚠ ${safe.slice(0, 3).join(', ')}${overflow}`, f.config?.colors);
}

function environmentLine(f) {
  const display = f.config?.display;
  const showErrors = display?.showConfigCounts === true || display?.showMcp === true;
  const failing = showErrors ? (f.transcript?.mcpErrors ?? []) : [];
  const errors = failing.length > 0 ? mcpErrorsBadge(f, failing) : '';
  const parts = configCountParts(f, errors ? ` ${errors}` : '');
  const countedMcp = parts.length > 0 && f.mcpCount > 0;
  if (errors && !countedMcp) parts.push(errors);
  return parts.length > 0 ? parts.join(' | ') : null;
}

function addedDirsLine(f) {
  const display = f.config?.display;
  if (display?.showAddedDirs === false || (display?.addedDirsLayout ?? 'inline') !== 'line') return null;
  const dirs = addedDirs(f, '', dim(', '));
  return dirs ? `${label('Added dirs:', f.config?.colors)} ${dirs}` : null;
}

const pad2 = (n) => String(n).padStart(2, '0');

function sessionTimeLine(f) {
  const display = f.config?.display;
  const colors = f.config?.colors;
  const parts = [];
  const start = f.transcript.sessionStart;
  if (display?.showSessionStartDate === true && start instanceof Date) {
    const date = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} ${pad2(start.getHours())}:${pad2(start.getMinutes())}`;
    parts.push(`${label(`${t('label.sessionStarted')}:`, colors)} ${date}`);
  }
  const lastReply = f.transcript.lastAssistantResponseAt;
  if (display?.showLastResponseAt === true && lastReply instanceof Date) {
    parts.push(`${label(`${t('label.lastReply')}:`, colors)} ${formatAgo(f.now - lastReply.getTime())}`);
  }
  return parts.length > 0 ? parts.join(` ${label('│', colors)} `) : null;
}

function memoryLine(f) {
  if (f.config?.lineLayout !== 'expanded' || f.config?.display?.showMemoryUsage !== true) return null;
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  if (!totalBytes) return null;
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPercent = Math.round((usedBytes / totalBytes) * 100);
  const colors = f.config?.colors;
  const percent = `${getQuotaColor(usedPercent, colors)}${usedPercent}%${RESET}`;
  const bar = quotaBar(usedPercent, f.barWidth, colors);
  return `${label(t('label.approxRam'), colors)} ${bar} ${formatBytes(usedBytes)} / ${formatBytes(totalBytes)} (${percent})`;
}

function projectLine(f) {
  const display = f.config?.display;
  const parts = [];
  const add = (text, key = null) => {
    if (text) parts.push({ key, text });
  };
  add(customLinePart(f, 'first'));
  if (display?.showModel !== false) add(modelBadge(f), 'model');
  for (const part of projectParts(f, 'expanded')) add(part, 'project');
  add(sessionNamePart(f), 'sessionName');
  add(versionPart(f), 'version');
  add(durationPart(f), 'duration');
  add(costPart(f), 'cost');
  add(authPart(f), 'auth');
  add(customLinePart(f, 'last'));
  if (parts.length === 0) return null;
  const sep = label(' │ ', f.config?.colors);
  return orderParts(parts, f.config?.projectLineOrder ?? DEFAULT_PROJECT_LINE_ORDER).join(sep);
}

function elementLine(f, element) {
  switch (element) {
    case 'project': return projectLine(f);
    case 'contextBand': return contextBandLine(f);
    case 'addedDirs': return addedDirsLine(f);
    case 'context': return contextLine(f);
    case 'usage': return usageLine(f);
    case 'promptCache': return promptCacheLine(f);
    case 'cacheHitRate': return cacheHitRateLine(f);
    case 'memory': return memoryLine(f);
    case 'environment': return environmentLine(f);
    case 'sessionTime': return sessionTimeLine(f);
    case 'sessionTokens': return f.config?.display?.showSessionTokens ? sessionTokensSummary(f, t('label.tokens')) : null;
    default: return activityLine(f, element);
  }
}

function alignRight(entries, rightAlign, width) {
  const split = entries.findIndex(({ element }) => rightAlign.has(element));
  if (split <= 0) return null;
  const left = entries.slice(0, split).map(({ line }) => line).join(' │ ');
  const right = entries.slice(split).map(({ line }) => line).join(' │ ');
  const gap = width - visibleWidth(left) - visibleWidth(right);
  return gap >= 1 ? `${left}${' '.repeat(gap)}${right}` : null;
}

function expandedLines(f) {
  const order = f.config?.elementOrder ?? DEFAULT_ELEMENT_ORDER;
  const groups = new Map();
  for (const group of f.config?.display?.mergeGroups ?? DEFAULT_MERGE_GROUPS) {
    const members = new Set(group);
    for (const el of group) if (!groups.has(el)) groups.set(el, members);
  }
  const rightAlign = new Set(f.config?.display?.rightAlign ?? []);

  const rows = [];
  const seen = new Set();
  for (let index = 0; index < order.length; index += 1) {
    const element = order[index];
    if (seen.has(element)) continue;

    const group = groups.get(element);
    const sequence = [];
    for (let next = index; group && next < order.length && group.has(order[next]) && !seen.has(order[next]); next += 1) {
      sequence.push(order[next]);
    }

    if (sequence.length <= 1) {
      seen.add(element);
      const line = elementLine(f, element);
      if (line) rows.push({ line, activity: ACTIVITY.has(element) });
      continue;
    }

    index += sequence.length - 1;
    sequence.forEach((m) => seen.add(m));
    const entries = sequence
      .map((member) => ({ element: member, line: elementLine(f, member) }))
      .filter((entry) => Boolean(entry.line));

    if (entries.length === 0) continue;
    if (entries.length === 1) {
      rows.push({ line: entries[0].line, activity: ACTIVITY.has(entries[0].element) });
      continue;
    }

    const combined = entries.map(({ line }) => line).join(' │ ');
    if (f.width === null || visibleWidth(combined) <= f.width) {
      const aligned = f.width === null ? null : alignRight(entries, rightAlign, f.width);
      rows.push({ line: aligned ?? combined, activity: entries.some((e) => ACTIVITY.has(e.element)) });
    } else {
      for (const entry of entries) {
        rows.push({ line: entry.line, activity: ACTIVITY.has(entry.element) });
      }
    }
  }

  const lines = rows.map(({ line }) => line);
  const gitFiles = gitFilesLine(f);
  if (gitFiles) lines.push(gitFiles);
  if (!order.includes('sessionTokens')) {
    const tokens = elementLine(f, 'sessionTokens');
    if (tokens) lines.push(tokens);
  }
  const compactions = compactionsPart(f);
  if (compactions) lines.push(compactions);

  const firstActivity = rows.findIndex(({ activity }) => activity);
  if (f.config?.showSeparators && firstActivity > 0) {
    const widest = Math.max(...rows.slice(0, firstActivity).map(({ line }) => visibleWidth(line)), 20);
    lines.splice(firstActivity, 0, separatorLine(f.width ? Math.min(widest, f.width) : widest));
  }
  return lines;
}

function compactLines(f) {
  const display = f.config?.display;
  const parts = [];
  const add = (text, key = null) => {
    if (text) parts.push({ key, text });
  };
  add(customLinePart(f, 'first'));

  const ctxBar = contextBarAndValue(f);
  const cluster = [
    display?.showModel !== false ? modelBadge(f) : null,
    ctxBar.reported && display?.showContextBar ? ctxBar.bar : null,
    ctxBar.reported && (display?.showContextBar || display?.showContextBand) ? ctxBar.value : null,
  ].filter(Boolean).join(' ');
  add(cluster, 'model');

  for (const part of projectParts(f, 'compact')) add(part, 'project');
  add(sessionNamePart(f), 'sessionName');
  add(versionPart(f), 'version');
  configCountParts(f).forEach((part) => add(part));
  if (display?.showSessionTokens) add(sessionTokensSummary(f, `${t('format.tok')}:`));
  add(compactionsPart(f));
  add(durationPart(f), 'duration');
  add(sessionTimeLine(f));
  add(promptCacheLine(f));
  add(cacheHitRateLine(f));
  add(costPart(f), 'cost');
  add(authPart(f), 'auth');
  add(customLinePart(f, 'last'));

  const header = orderParts(parts, f.config?.projectLineOrder ?? DEFAULT_PROJECT_LINE_ORDER).join(' | ') + tokenBreakdown(f);
  const band = display?.showContextBand ? contextBandLine(f) : null;
  const activity = ['tools', 'skills', 'mcp', 'agents', 'todos', 'modeLine', 'subagentFeed']
    .map((el) => activityLine(f, el))
    .filter(Boolean);

  const lines = [];
  if (band) lines.push(band);
  lines.push(header);
  if (f.config?.showSeparators && activity.length > 0) {
    const widest = Math.max(...lines.map((l) => visibleWidth(l)), 20);
    lines.push(separatorLine(f.width ? Math.min(widest, f.width) : widest));
  }
  return [...lines, ...activity];
}

export function renderLines(ctx, columns, now = Date.now()) {
  const frame = createFrame(ctx, columns, now);
  const lines = (ctx.config?.lineLayout ?? 'expanded') === 'expanded'
    ? expandedLines(frame)
    : compactLines(frame);
  return lines
    .flatMap((line) => line.split('\n'))
    .flatMap((line) => wrapToWidth(line, frame.width ?? 0))
    .map((line) => `${RESET}${line}`);
}

export function render(ctx, now = Date.now()) {
  const columns = getTerminalWidth(ctx.stdin?.terminal_width);
  for (const line of renderLines(ctx, columns, now)) {
    process.stdout.write(`${line}\n`);
  }
}
