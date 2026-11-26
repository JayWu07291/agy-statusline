import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MAX_TERMINAL_WIDTH, sanitizeDisplayText } from './utils.mjs';

const MAX_CONFIG_FILE_BYTES = 64 * 1024;
const MAX_CONFIG_NESTING_DEPTH = 8;
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

const LANGUAGES = ['en', 'zh', 'zh-Hans', 'zh-Hant', 'zh-TW'];
const LINE_LAYOUTS = ['compact', 'expanded'];
const PATH_LEVELS = [1, 2, 3, 'full'];
const CONTEXT_VALUE_MODES = ['percent', 'tokens', 'remaining', 'both'];
const USAGE_VALUE_MODES = ['percent', 'remaining'];
const GIT_BRANCH_OVERFLOW_MODES = ['truncate', 'wrap'];
const MODEL_FORMATS = ['full', 'compact', 'short'];
const MODEL_SOURCES = ['auto', 'stdin', 'transcript'];
const EFFORT_FORMATS = ['full', 'symbol', 'text'];
const TIME_FORMATS = ['relative', 'absolute', 'both', 'elapsed', 'elapsedAndAbsolute'];
const HOUR_CYCLES = ['auto', 'h11', 'h12', 'h23', 'h24'];
const CUSTOM_LINE_POSITIONS = ['first', 'last'];
const ADDED_DIRS_LAYOUTS = ['inline', 'line'];
const COLOR_NAMES = ['dim', 'red', 'green', 'yellow', 'magenta', 'cyan', 'brightBlue', 'brightMagenta'];

const CONTEXT_BAND_STYLES = ['pills', 'bar'];
const CONTEXT_BAND_THEMES = ['dark', 'light'];
const QUOTA_FILTERS = ['auto', 'all', 'gemini', '3p'];

export const ELEMENTS = [
  'contextBand',
  'project',
  'addedDirs',
  'context',
  'usage',
  'promptCache',
  'cacheHitRate',
  'memory',
  'environment',
  'tools',
  'skills',
  'mcp',
  'agents',
  'todos',
  'modeLine',
  'subagentFeed',
  'sessionTime',
  'sessionTokens',
];

export const FIRST_LINE_SEGMENTS = [
  'model',
  'project',
  'sessionName',
  'version',
  'extra',
  'duration',
  'cost',
  'speed',
  'auth',
];

export const DEFAULT_ELEMENT_ORDER = [
  'contextBand',
  'project',
  'addedDirs',
  'memory',
  'environment',
  'tools',
  'skills',
  'mcp',
  'agents',
  'todos',
  'modeLine',
  'subagentFeed',
  'sessionTime',
];

export const DEFAULT_MERGE_GROUPS = [];
export const DEFAULT_PROJECT_LINE_ORDER = [];

/**
 * Default configuration mirrors the user's Claude Code setup:
 * - claude-hud visual grammar (expanded layout, branch-only git, effort badge,
 *   session title, duration, tools, skills, mcp, agents, todos)
 * - plus a compact contextBand row (context fill, quota limits, cache hit, cost)
 *   replacing Claude Code's context-band / cache-timer TUI mods.
 */
export const DEFAULT_CONFIG = {
  language: 'en',
  lineLayout: 'expanded',
  showSeparators: false,
  pathLevels: 1,
  maxWidth: null,
  forceMaxWidth: false,
  elementOrder: [...DEFAULT_ELEMENT_ORDER],
  projectLineOrder: [...DEFAULT_PROJECT_LINE_ORDER],
  gitStatus: {
    enabled: true,
    showDirty: false,
    showAheadBehind: false,
    showFileStats: false,
    showWorktree: false,
    branchOverflow: 'truncate',
    pushWarningThreshold: 0,
    pushCriticalThreshold: 0,
  },
  display: {
    showModel: true,
    showProject: true,
    showAddedDirs: true,
    addedDirsLayout: 'inline',
    // Colored context-band pill row (matches Claude Code context-band mod)
    showContextBand: true,
    contextBandStyle: 'pills',
    contextBandTheme: 'dark',
    quotaFilter: 'auto',
    contextBandShowBar: true,
    contextBandShowTokens: true,
    contextBandShowQuota: true,
    contextBandShowSpeed: true,
    contextBandShowCache: true,
    contextBandShowCost: true,
    contextBandShowMode: true,
    // Classic claude-hud separate context / usage / cost / cache rows (off by default when contextBand is on)
    showContextBar: false,
    contextValue: 'percent',
    showConfigCounts: false,
    showCost: false,
    showDuration: true,
    showSpeed: false,
    showTokenBreakdown: true,
    showUsage: false,
    usageValue: 'percent',
    usageBarEnabled: false,
    showResetLabel: true,
    usageCompact: false,
    showTools: true,
    showSkills: true,
    showMcp: true,
    toolNameMaxLength: 0,
    toolsMaxVisible: 4,
    skillsMaxVisible: 4,
    showAgents: true,
    showTodos: true,
    showModeLine: true,
    showSubagentFeed: true,
    showSessionName: true,
    showAuth: false,
    showAuthUser: false,
    authUserLength: 16,
    showCliVersion: false,
    showEffortLevel: true,
    effortFormat: 'full',
    showMemoryUsage: false,
    showPromptCache: false,
    showCacheHitRate: false,
    showSessionTokens: false,
    showSessionStartDate: false,
    showLastResponseAt: false,
    showCompactions: false,
    mergeGroups: [],
    rightAlign: [],
    contextWarningThreshold: 70,
    contextCriticalThreshold: 85,
    usageThreshold: 0,
    environmentThreshold: 0,
    modelFormat: 'full',
    modelOverride: '',
    modelSource: 'stdin',
    showProvider: false,
    providerName: '',
    customLine: '',
    customLinePosition: 'last',
    timeFormat: 'relative',
    hourCycle: 'auto',
    showClockSeconds: false,
    autoCompactWindow: null,
  },
  colors: {
    context: 'green',
    usage: 'brightBlue',
    warning: 'yellow',
    usageWarning: 'brightMagenta',
    critical: 'red',
    model: 'cyan',
    project: 'yellow',
    git: 'magenta',
    gitBranch: 'cyan',
    label: 'dim',
    custom: 208,
    barFilled: '█',
    barEmpty: '░',
  },
};

export function getAgyCliConfigDir(homeDir = os.homedir()) {
  const envDir = process.env.AGY_CLI_CONFIG_DIR?.trim();
  if (!envDir) return path.join(homeDir, '.gemini', 'antigravity-cli');
  if (envDir === '~') return homeDir;
  if (envDir.startsWith('~/') || envDir.startsWith('~\\')) return path.join(homeDir, envDir.slice(2));
  return envDir;
}

export function getStatuslinePluginDataDir(homeDir = os.homedir()) {
  return path.join(getAgyCliConfigDir(homeDir), 'plugins', 'agy-statusline');
}

export function getConfigPath(homeDir = os.homedir()) {
  const customPath = process.env.AGY_STATUSLINE_CONFIG?.trim();
  if (customPath) return customPath;
  return path.join(getStatuslinePluginDataDir(homeDir), 'config.json');
}

export function getConfigOverridePath(homeDir = os.homedir()) {
  return path.join(getAgyCliConfigDir(homeDir), 'agy-statusline.json');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasSafeShape(value, depth = 0) {
  if (depth > MAX_CONFIG_NESTING_DEPTH) return false;
  if (Array.isArray(value)) return value.every((item) => hasSafeShape(item, depth + 1));
  if (!isPlainObject(value)) return true;
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key)) return false;
    if (!hasSafeShape(value[key], depth + 1)) return false;
  }
  return true;
}

function readConfigFile(configPath) {
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    const fd = fs.openSync(configPath, flags);
    try {
      if (!fs.fstatSync(fd).isFile()) return null;
      const buf = Buffer.alloc(MAX_CONFIG_FILE_BYTES + 1);
      let length = 0;
      let bytesRead = 0;
      do {
        bytesRead = fs.readSync(fd, buf, length, buf.length - length, length);
        length += bytesRead;
      } while (bytesRead > 0 && length < buf.length);
      if (length > MAX_CONFIG_FILE_BYTES) return null;
      const parsed = JSON.parse(buf.subarray(0, length).toString('utf8').replace(/^\uFEFF/, ''));
      if (!isPlainObject(parsed) || !hasSafeShape(parsed)) return null;
      return parsed;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function mergeOverrides(base, override) {
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (UNSAFE_KEYS.has(key)) continue;
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = mergeOverrides(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isBool = (v) => typeof v === 'boolean';
const oneOf = (allowed, value, fallback) => (allowed.includes(value) ? value : fallback);
const clamp = (min, max, value, fallback) => (isNum(value) ? Math.max(min, Math.min(max, value)) : fallback);
const nonNegInt = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback);
const cleanStr = (maxLen, value, fallback) => (typeof value === 'string' ? sanitizeDisplayText(value).slice(0, maxLen) : fallback);

function validColor(value, fallback) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255) return value;
  if (typeof value === 'string') {
    if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
    if (COLOR_NAMES.includes(value)) return value;
  }
  return fallback;
}

function validUniqueList(raw, allowed, fallback, nonEmpty = false) {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string' && allowed.includes(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return nonEmpty && out.length === 0 ? [...fallback] : out;
}

function validMergeGroups(raw, fallback) {
  if (!Array.isArray(raw)) return fallback.map((g) => [...g]);
  const out = [];
  for (const group of raw) {
    if (!Array.isArray(group)) continue;
    const valid = validUniqueList(group, ELEMENTS, [], false);
    if (valid.length >= 2) out.push(valid);
  }
  return out;
}

export function mergeConfig(raw = {}) {
  const g = isPlainObject(raw.gitStatus) ? raw.gitStatus : {};
  const d = isPlainObject(raw.display) ? raw.display : {};
  const c = isPlainObject(raw.colors) ? raw.colors : {};
  const def = DEFAULT_CONFIG;

  const display = { ...def.display };
  for (const key of Object.keys(def.display)) {
    if (typeof def.display[key] === 'boolean' && isBool(d[key])) {
      display[key] = d[key];
    }
  }

  display.addedDirsLayout = oneOf(ADDED_DIRS_LAYOUTS, d.addedDirsLayout, def.display.addedDirsLayout);
  display.contextBandStyle = oneOf(CONTEXT_BAND_STYLES, d.contextBandStyle, def.display.contextBandStyle);
  display.contextBandTheme = oneOf(CONTEXT_BAND_THEMES, d.contextBandTheme, def.display.contextBandTheme);
  display.quotaFilter = oneOf(QUOTA_FILTERS, d.quotaFilter, def.display.quotaFilter);
  display.contextValue = oneOf(CONTEXT_VALUE_MODES, d.contextValue, def.display.contextValue);
  display.usageValue = oneOf(USAGE_VALUE_MODES, d.usageValue, def.display.usageValue);
  display.effortFormat = oneOf(EFFORT_FORMATS, d.effortFormat, def.display.effortFormat);
  display.modelFormat = oneOf(MODEL_FORMATS, d.modelFormat, def.display.modelFormat);
  display.modelSource = oneOf(MODEL_SOURCES, d.modelSource, def.display.modelSource);
  display.customLinePosition = oneOf(CUSTOM_LINE_POSITIONS, d.customLinePosition, def.display.customLinePosition);
  display.timeFormat = oneOf(TIME_FORMATS, d.timeFormat, def.display.timeFormat);
  display.hourCycle = oneOf(HOUR_CYCLES, d.hourCycle, def.display.hourCycle);

  display.toolNameMaxLength = nonNegInt(d.toolNameMaxLength, def.display.toolNameMaxLength);
  display.toolsMaxVisible = nonNegInt(d.toolsMaxVisible, def.display.toolsMaxVisible);
  display.skillsMaxVisible = nonNegInt(d.skillsMaxVisible, def.display.skillsMaxVisible);
  display.authUserLength = nonNegInt(d.authUserLength, def.display.authUserLength);
  display.contextWarningThreshold = clamp(1, 100, d.contextWarningThreshold, def.display.contextWarningThreshold);
  display.contextCriticalThreshold = clamp(1, 100, d.contextCriticalThreshold, def.display.contextCriticalThreshold);
  display.usageThreshold = clamp(0, 100, d.usageThreshold, def.display.usageThreshold);
  display.environmentThreshold = nonNegInt(d.environmentThreshold, def.display.environmentThreshold);

  display.modelOverride = cleanStr(64, d.modelOverride, def.display.modelOverride);
  display.providerName = cleanStr(40, d.providerName, def.display.providerName);
  display.customLine = cleanStr(80, d.customLine, def.display.customLine);
  display.mergeGroups = validMergeGroups(d.mergeGroups, def.display.mergeGroups);
  display.rightAlign = validUniqueList(d.rightAlign, ELEMENTS, def.display.rightAlign, false);
  display.autoCompactWindow = d.autoCompactWindow === null
    ? null
    : (isNum(d.autoCompactWindow) && d.autoCompactWindow > 0 ? Math.floor(d.autoCompactWindow) : def.display.autoCompactWindow);

  // Preserve compatibility with claude-hud's `showClaudeCodeVersion` key if someone copies their config over.
  if (isBool(d.showClaudeCodeVersion) && !isBool(d.showCliVersion)) {
    display.showCliVersion = d.showClaudeCodeVersion;
  }

  const colors = {
    context: validColor(c.context, def.colors.context),
    usage: validColor(c.usage, def.colors.usage),
    warning: validColor(c.warning, def.colors.warning),
    usageWarning: validColor(c.usageWarning, def.colors.usageWarning),
    critical: validColor(c.critical, def.colors.critical),
    model: validColor(c.model, def.colors.model),
    project: validColor(c.project, def.colors.project),
    git: validColor(c.git, def.colors.git),
    gitBranch: validColor(c.gitBranch, def.colors.gitBranch),
    label: validColor(c.label, def.colors.label),
    custom: validColor(c.custom, def.colors.custom),
    barFilled: typeof c.barFilled === 'string' && c.barFilled.length > 0 ? sanitizeDisplayText(c.barFilled).slice(0, 2) || def.colors.barFilled : def.colors.barFilled,
    barEmpty: typeof c.barEmpty === 'string' && c.barEmpty.length > 0 ? sanitizeDisplayText(c.barEmpty).slice(0, 2) || def.colors.barEmpty : def.colors.barEmpty,
  };

  return {
    language: oneOf(LANGUAGES, raw.language, def.language),
    lineLayout: oneOf(LINE_LAYOUTS, raw.lineLayout, def.lineLayout),
    showSeparators: isBool(raw.showSeparators) ? raw.showSeparators : def.showSeparators,
    pathLevels: oneOf(PATH_LEVELS, raw.pathLevels, def.pathLevels),
    maxWidth: raw.maxWidth === null ? null : (isNum(raw.maxWidth) && raw.maxWidth >= 20 ? Math.min(Math.floor(raw.maxWidth), MAX_TERMINAL_WIDTH) : def.maxWidth),
    forceMaxWidth: isBool(raw.forceMaxWidth) ? raw.forceMaxWidth : def.forceMaxWidth,
    elementOrder: validUniqueList(raw.elementOrder, ELEMENTS, def.elementOrder, true),
    projectLineOrder: validUniqueList(raw.projectLineOrder, FIRST_LINE_SEGMENTS, def.projectLineOrder, false),
    gitStatus: {
      enabled: isBool(g.enabled) ? g.enabled : def.gitStatus.enabled,
      showDirty: isBool(g.showDirty) ? g.showDirty : def.gitStatus.showDirty,
      showAheadBehind: isBool(g.showAheadBehind) ? g.showAheadBehind : def.gitStatus.showAheadBehind,
      showFileStats: isBool(g.showFileStats) ? g.showFileStats : def.gitStatus.showFileStats,
      showWorktree: isBool(g.showWorktree) ? g.showWorktree : def.gitStatus.showWorktree,
      branchOverflow: oneOf(GIT_BRANCH_OVERFLOW_MODES, g.branchOverflow, def.gitStatus.branchOverflow),
      pushWarningThreshold: nonNegInt(g.pushWarningThreshold, def.gitStatus.pushWarningThreshold),
      pushCriticalThreshold: nonNegInt(g.pushCriticalThreshold, def.gitStatus.pushCriticalThreshold),
    },
    display,
    colors,
  };
}

export function loadConfig(homeDir = os.homedir()) {
  const base = readConfigFile(getConfigPath(homeDir)) ?? {};
  const override = readConfigFile(getConfigOverridePath(homeDir));
  return mergeConfig(override ? mergeOverrides(base, override) : base);
}
