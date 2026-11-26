import * as fs from 'node:fs';
import * as path from 'node:path';
import { DEFAULT_CONFIG } from '../config.mjs';
import { t } from '../i18n.mjs';
import {
  formatModelName,
  getEffectiveCwd,
  getProviderLabel,
  getSessionCostUsd,
  getSessionDurationMs,
  getSessionTitle,
  resolveEffortLevel,
  resolveModelName,
  stdinText,
} from '../stdin.mjs';
import {
  formatSessionDuration,
  formatTokens,
  formatUsd,
  getFileHref,
  safeHyperlink,
  sanitizeDisplayText,
} from '../utils.mjs';
import {
  critical,
  custom,
  dim,
  git as gitColor,
  gitBranch,
  green,
  label,
  model as modelColor,
  project as projectColor,
  red,
  warning,
  yellow,
} from './colors.mjs';

export function orderParts(parts, order) {
  if (!order || order.length === 0) return parts.map((p) => p.text);
  const slots = [];
  const byKey = new Map();
  parts.forEach((part, index) => {
    if (part.key === null) return;
    slots.push(index);
    byKey.set(part.key, [...(byKey.get(part.key) ?? []), part.text]);
  });

  const reordered = [];
  for (const key of order) {
    reordered.push(...(byKey.get(key) ?? []));
    byKey.delete(key);
  }
  for (const texts of byKey.values()) reordered.push(...texts);

  const result = parts.map((part) => part.text);
  slots.forEach((slot, index) => {
    result[slot] = reordered[index];
  });
  return result;
}

function effortSuffix(f) {
  const display = f.config?.display;
  const info = display?.showEffortLevel ? resolveEffortLevel(f.stdin) : null;
  if (!info) return { text: '', hasEffort: false };
  if (display?.effortFormat === 'symbol' && info.symbol) return { text: ` ${info.symbol}`, hasEffort: true };
  if (display?.effortFormat === 'text' || !info.symbol) return { text: ` ${info.level}`, hasEffort: true };
  return { text: ` ${info.symbol} ${info.level}`, hasEffort: true };
}

/** `[Gemini 4 Neon ◑ high]`, styled identically to claude-hud's cyan model badge. */
export function modelBadge(f) {
  const display = f.config?.display;
  const { text: suffix, hasEffort } = effortSuffix(f);
  const rawName = resolveModelName(f.stdin, f.transcript, display?.modelSource);
  const formatted = sanitizeDisplayText(formatModelName(rawName, display?.modelFormat, display?.modelOverride, hasEffort));
  const core = `${formatted}${suffix}`;
  const provider = getProviderLabel(f.stdin);
  let text = core;
  if (display?.showProvider) {
    const shown = display.providerName?.trim() || provider;
    text = shown ? `${shown} | ${core}` : core;
  }
  return modelColor(`[${text}]`, f.config?.colors);
}

function formatProjectPath(cwd, pathLevels) {
  const safe = sanitizeDisplayText(cwd);
  const segments = safe.split(/[/\\]/).filter(Boolean);
  if (pathLevels !== 'full') {
    return segments.slice(-pathLevels).join('/') || (/^[/\\]/.test(safe) ? '/' : safe);
  }
  if (/^[\\/]{2}/.test(safe)) return segments.length > 0 ? `//${segments.join('/')}` : '//';
  if (/^[A-Za-z]:[\\/]/.test(safe)) return segments.length === 1 ? `${segments[0]}/` : segments.join('/');
  if (/^[\\/]/.test(safe)) return segments.length > 0 ? `/${segments.join('/')}` : '/';
  return segments.join('/') || safe;
}

const MAX_ADDED_DIRS = 5;
const ADDED_DIR_NAME_MAX = 24;

export function addedDirs(f, prefix, joiner) {
  const raw = f.stdin.workspace?.added_dirs;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const dirs = raw
    .filter((d) => typeof d === 'string' && d.length > 0)
    .map((dir) => {
      const segs = dir.split(/[/\\]/).filter(Boolean);
      const name = sanitizeDisplayText(segs[segs.length - 1] ?? dir);
      return { dir, name: name.length > ADDED_DIR_NAME_MAX ? `${name.slice(0, ADDED_DIR_NAME_MAX - 1)}…` : name };
    })
    .filter((d) => d.name.length > 0);
  if (dirs.length === 0) return null;
  const shown = dirs.slice(0, MAX_ADDED_DIRS).map(({ dir, name }) => safeHyperlink(getFileHref(dir), dim(`${prefix}${name}`)));
  if (dirs.length > MAX_ADDED_DIRS) shown.push(dim(`+${dirs.length - MAX_ADDED_DIRS} more`));
  return shown.join(joiner);
}

function aheadCount(f, ahead) {
  const cfg = f.config.gitStatus ?? DEFAULT_CONFIG.gitStatus;
  const colors = f.config?.colors;
  const value = `↑${ahead}`;
  if (cfg.pushCriticalThreshold > 0 && ahead >= cfg.pushCriticalThreshold) return critical(value, colors);
  if (cfg.pushWarningThreshold > 0 && ahead >= cfg.pushWarningThreshold) return warning(value, colors);
  return gitBranch(value, colors);
}

export function vcsPart(f, layout) {
  const status = f.gitStatus;
  const cfg = f.config.gitStatus ?? DEFAULT_CONFIG.gitStatus;
  if (!status || !cfg.enabled) return null;

  const colors = f.config?.colors;
  const dirty = cfg.showDirty && status.isDirty;
  const branch = safeHyperlink(status.branchUrl, gitBranch(`${sanitizeDisplayText(status.branch)}${dirty ? '*' : ''}`, colors));
  const inner = [branch];

  if (cfg.showAheadBehind) {
    if (status.ahead > 0) inner.push(aheadCount(f, status.ahead));
    if (status.behind > 0) inner.push(gitBranch(`↓${status.behind}`, colors));
  }
  if (cfg.showFileStats) {
    if (layout === 'expanded' && status.lineDiff) {
      const diff = [
        status.lineDiff.added > 0 ? green(`+${status.lineDiff.added}`) : '',
        status.lineDiff.deleted > 0 ? red(`-${status.lineDiff.deleted}`) : '',
      ].filter(Boolean);
      if (diff.length > 0) inner.push(`[${diff.join(' ')}]`);
    }
    if (layout === 'compact' && status.fileStats) {
      const { modified, added, deleted, untracked } = status.fileStats;
      const counts = [[modified, '!'], [added, '+'], [deleted, '✘'], [untracked, '?']]
        .filter(([n]) => n > 0)
        .map(([n, sym]) => `${sym}${n}`);
      if (counts.length > 0) inner.push(gitBranch(counts.join(' '), colors));
    }
  }

  const worktreeName = cfg.showWorktree ? sanitizeDisplayText(f.stdin.workspace?.git_worktree ?? '').trim() : '';
  const worktree = worktreeName ? ` ${gitColor(`⎇ ${worktreeName}`, colors)}` : '';
  return `${gitColor('git:(', colors)}${inner.join(' ')}${gitColor(')', colors)}${worktree}`;
}

export function projectParts(f, layout) {
  const display = f.config?.display;
  const colors = f.config?.colors;
  const cwd = getEffectiveCwd(f.stdin);
  let proj = null;
  if (display?.showProject !== false && cwd) {
    const text = projectColor(formatProjectPath(cwd, f.config?.pathLevels ?? 1), colors);
    proj = layout === 'expanded' ? safeHyperlink(getFileHref(cwd), text) : text;
  }
  if (layout === 'expanded' && display?.showAddedDirs !== false && (display?.addedDirsLayout ?? 'inline') === 'inline') {
    const dirs = addedDirs(f, '+', ' ');
    if (dirs) proj = proj ? `${proj} ${dirs}` : dirs;
  }
  const vcs = vcsPart(f, layout);
  if (proj && vcs) {
    const overflow = f.config.gitStatus?.branchOverflow ?? DEFAULT_CONFIG.gitStatus.branchOverflow;
    return overflow === 'wrap' ? [proj, vcs] : [`${proj} ${vcs}`];
  }
  return [proj ?? vcs].filter(Boolean);
}

export function gitFilesLine(f) {
  const stats = f.gitStatus?.fileStats;
  if (!(f.config?.gitStatus?.showFileStats ?? false) || !stats) return null;
  if (stats.trackedFiles.length === 0 && stats.untracked === 0) return null;
  if (f.width !== null && f.width < 60) return null;

  const cwd = getEffectiveCwd(f.stdin);
  const inside = (candidate) => {
    if (!cwd) return null;
    const resolved = path.resolve(cwd, candidate);
    const rel = path.relative(path.resolve(cwd), resolved);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) ? resolved : null;
  };

  const sorted = [...stats.trackedFiles].sort((a, b) => {
    try {
      const ma = inside(a.fullPath) ? fs.statSync(inside(a.fullPath)).mtimeMs : 0;
      const mb = inside(b.fullPath) ? fs.statSync(inside(b.fullPath)).mtimeMs : 0;
      return mb - ma;
    } catch {
      return 0;
    }
  });

  const colorFor = { added: green, deleted: red, modified: yellow };
  const prefix = { added: '+', deleted: '-', modified: '~' };
  const entries = sorted.slice(0, 6).map((file) => {
    const color = colorFor[file.type];
    const resolved = inside(file.fullPath);
    const name = color(sanitizeDisplayText(file.basename));
    let entry = `${color(prefix[file.type])}${resolved ? safeHyperlink(getFileHref(resolved), name) : name}`;
    const diff = file.lineDiff;
    const diffParts = diff
      ? [diff.added > 0 ? green(`+${diff.added}`) : '', diff.deleted > 0 ? red(`-${diff.deleted}`) : ''].filter(Boolean)
      : [];
    if (diffParts.length > 0) entry += dim(`(${diffParts.join(' ')})`);
    return entry;
  });

  if (sorted.length > 6) entries.push(dim(`+${sorted.length - 6} more`));
  if (stats.untracked > 0) entries.push(dim(`?${stats.untracked}`));
  return entries.join('  ');
}

const labeled = (f, text) => (text ? label(text, f.config?.colors) : null);

export function sessionNamePart(f) {
  return f.config?.display?.showSessionName ? labeled(f, getSessionTitle(f.stdin)) : null;
}

export function versionPart(f) {
  const version = f.config?.display?.showCliVersion ? stdinText(f.stdin.version, 32) : undefined;
  return labeled(f, version && `AGY v${version}`);
}

export function durationPart(f) {
  if (f.config?.display?.showDuration !== true) return null;
  const ms = getSessionDurationMs(f.stdin, f.transcript, f.now);
  const duration = formatSessionDuration(ms);
  return labeled(f, duration && `⏱️  ${duration}`);
}

export function costPart(f) {
  if (f.config?.display?.showCost !== true) return null;
  const cost = getSessionCostUsd(f.stdin);
  if (!cost) return null;
  const prefix = cost.estimated ? '~' : '';
  return labeled(f, `${t('label.cost')} ${prefix}${formatUsd(cost.usd)}`);
}

export function authPart(f) {
  const display = f.config?.display;
  if (!display?.showAuth && !display?.showAuthUser) return null;
  const parts = [];
  if (display.showAuth) {
    const tier = getProviderLabel(f.stdin);
    if (tier) parts.push(tier);
  }
  if (display.showAuthUser) {
    const email = stdinText(f.stdin.email, 64);
    if (email) {
      const max = display.authUserLength ?? 16;
      const user = email.split('@')[0] || email;
      parts.push(max > 0 && user.length > max ? `${user.slice(0, max - 1)}…` : user);
    }
  }
  return labeled(f, parts.join(' '));
}

export function customLinePart(f, position) {
  const display = f.config?.display;
  if (!display?.customLine || (display.customLinePosition ?? 'last') !== position) return null;
  return custom(display.customLine, f.config?.colors);
}

export function configCountParts(f, mcpSuffix = '') {
  const display = f.config?.display;
  const total = f.instructionDocsCount + f.rulesCount + f.mcpCount + f.hooksCount;
  if (display?.showConfigCounts !== true || total === 0 || total < (display?.environmentThreshold ?? 0)) return [];
  const colors = f.config?.colors;
  return [
    f.instructionDocsCount > 0 ? label(`${f.instructionDocsCount} AGENTS.md`, colors) : null,
    f.rulesCount > 0 ? label(`${f.rulesCount} ${t('label.rules')}`, colors) : null,
    f.mcpCount > 0 ? `${label(`${f.mcpCount} MCPs`, colors)}${mcpSuffix}` : null,
    f.hooksCount > 0 ? label(`${f.hooksCount} ${t('label.hooks')}`, colors) : null,
  ].filter(Boolean);
}

export function sessionTokensSummary(f, prefix) {
  const cw = f.stdin.context_window;
  const st = f.transcript.sessionTokens;
  const inTok = cw?.total_input_tokens ?? st?.inputTokens ?? 0;
  const outTok = cw?.total_output_tokens ?? st?.outputTokens ?? 0;
  const cache = (st?.cacheCreationTokens ?? 0) + (st?.cacheReadTokens ?? 0);
  const total = inTok + outTok + cache;
  if (total === 0) return null;
  const parts = [`${t('format.in')}: ${formatTokens(inTok)}`, `${t('format.out')}: ${formatTokens(outTok)}`];
  if (cache > 0) parts.push(`${t('format.cache')}: ${formatTokens(cache)}`);
  return label(`${prefix} ${formatTokens(total)} (${parts.join(', ')})`, f.config?.colors);
}

export function compactionsPart(f) {
  const count = f.transcript.compactionCount ?? 0;
  return f.config?.display?.showCompactions === true && count > 0
    ? label(`${t('label.compactions')}: ${count}`, f.config?.colors)
    : null;
}
