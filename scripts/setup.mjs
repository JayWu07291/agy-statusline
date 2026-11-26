// Configures Antigravity CLI (~/.gemini/antigravity-cli/settings.json) to use agy-statusline.
// Usage:
//   node scripts/setup.mjs inspect [--config-dir <dir>]
//   node scripts/setup.mjs install [--config-dir <dir>] [--stack-with-default] [--reset-config]
//   node scripts/setup.mjs uninstall [--config-dir <dir>]
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../src/config.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(SCRIPT_DIR, '..');

function resolveCliConfigDir(flagDir) {
  const raw = flagDir?.trim() || process.env.AGY_CLI_CONFIG_DIR?.trim();
  if (!raw) return path.join(os.homedir(), '.gemini', 'antigravity-cli');
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2));
  return path.resolve(raw);
}

const quotePosix = (value) => `'${value.replaceAll("'", `'\\''`)}'`;

function buildCommand(launcherDir, launcherMjs, platform = process.platform) {
  if (platform === 'win32') {
    const cmdPath = path.win32.join(launcherDir, 'statusline.cmd');
    return /\s/.test(cmdPath) ? `"${cmdPath}"` : cmdPath;
  }
  return `${quotePosix(process.execPath)} ${quotePosix(launcherMjs)}`;
}

function readSettings(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (text.trim() === '') return {};
  const parsed = JSON.parse(text);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} does not contain a JSON object`);
  }
  return parsed;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const target = fs.existsSync(filePath) ? fs.realpathSync(filePath) : filePath;
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, target);
}

function redact(command) {
  const preview = command
    .replace(/\b(Bearer)\s+["']?[^"'\s]+/gi, '$1 [REDACTED]')
    .replace(/\b(Authorization\s*:\s*)["']?[^"'\s]+/gi, '$1[REDACTED]')
    .replace(/\b(token|api[_-]?key|secret|password|pass|auth)(=|:)\s*["']?[^"'\s]+/gi, '$1$2[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{8,}\b/g, '[GITHUB_TOKEN_REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
  return preview.length > 160 ? `${preview.slice(0, 157)}...` : preview;
}

function defaultUserConfig() {
  return {
    language: DEFAULT_CONFIG.language,
    lineLayout: DEFAULT_CONFIG.lineLayout,
    gitStatus: {
      enabled: DEFAULT_CONFIG.gitStatus.enabled,
      showDirty: DEFAULT_CONFIG.gitStatus.showDirty,
      showAheadBehind: DEFAULT_CONFIG.gitStatus.showAheadBehind,
      showFileStats: DEFAULT_CONFIG.gitStatus.showFileStats,
    },
    display: {
      showContextBand: DEFAULT_CONFIG.display.showContextBand,
      contextBandStyle: DEFAULT_CONFIG.display.contextBandStyle,
      contextBandTheme: DEFAULT_CONFIG.display.contextBandTheme,
      quotaFilter: DEFAULT_CONFIG.display.quotaFilter,
      contextBandShowTokens: DEFAULT_CONFIG.display.contextBandShowTokens,
      contextBandShowQuota: DEFAULT_CONFIG.display.contextBandShowQuota,
      contextBandShowSpeed: DEFAULT_CONFIG.display.contextBandShowSpeed,
      contextBandShowCache: DEFAULT_CONFIG.display.contextBandShowCache,
      contextBandShowCost: DEFAULT_CONFIG.display.contextBandShowCost,
      contextBandShowMode: DEFAULT_CONFIG.display.contextBandShowMode,
      showContextBar: DEFAULT_CONFIG.display.showContextBar,
      showUsage: DEFAULT_CONFIG.display.showUsage,
      showTools: DEFAULT_CONFIG.display.showTools,
      showSkills: DEFAULT_CONFIG.display.showSkills,
      showMcp: DEFAULT_CONFIG.display.showMcp,
      showAgents: DEFAULT_CONFIG.display.showAgents,
      showTodos: DEFAULT_CONFIG.display.showTodos,
      showModeLine: DEFAULT_CONFIG.display.showModeLine,
      showSubagentFeed: DEFAULT_CONFIG.display.showSubagentFeed,
      showCost: DEFAULT_CONFIG.display.showCost,
      showDuration: DEFAULT_CONFIG.display.showDuration,
      showSessionName: DEFAULT_CONFIG.display.showSessionName,
      showEffortLevel: DEFAULT_CONFIG.display.showEffortLevel,
    },
    elementOrder: [...DEFAULT_CONFIG.elementOrder],
  };
}

export function runSetup(argv = process.argv.slice(2)) {
  const [action, ...rest] = argv;
  const hasFlag = (name) => rest.includes(name);
  const flagValue = (name) => {
    const i = rest.indexOf(name);
    return i === -1 ? undefined : rest[i + 1];
  };

  if (!['inspect', 'install', 'uninstall'].includes(action)) {
    throw new Error('Usage: setup.mjs inspect|install|uninstall [--config-dir <dir>] [--stack-with-default] [--reset-config]');
  }

  const cliConfigDir = resolveCliConfigDir(flagValue('--config-dir'));
  const dataDir = path.join(cliConfigDir, 'plugins', 'agy-statusline');
  const launcherMjs = path.join(dataDir, 'statusline.mjs');
  const configPath = path.join(dataDir, 'config.json');
  const settingsPath = path.join(cliConfigDir, 'settings.json');
  const settings = readSettings(settingsPath);
  const command = buildCommand(dataDir, launcherMjs);

  const existing = typeof settings.statusLine?.command === 'string' ? settings.statusLine.command : '';
  const existingKind = existing === '' ? 'none' : existing.includes('agy-statusline') ? 'agy-statusline' : 'other';

  const report = {
    action,
    settingsPath,
    configPath,
    command,
    existing: existingKind,
    existingPreview: existing ? redact(existing) : '',
  };

  if (action === 'inspect') return report;

  if (action === 'uninstall') {
    if (fs.existsSync(settingsPath)) {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
      report.backupPath = `${settingsPath}.bak.${stamp}`;
      fs.copyFileSync(settingsPath, report.backupPath);
    }
    const nextSettings = { ...settings };
    delete nextSettings.statusLine;
    writeJsonAtomic(settingsPath, nextSettings);
    return report;
  }

  // Install
  fs.mkdirSync(dataDir, { recursive: true });
  fs.copyFileSync(path.join(SCRIPT_DIR, 'statusline.mjs'), launcherMjs);
  fs.writeFileSync(path.join(dataDir, 'plugin-root.txt'), `${PLUGIN_ROOT}\n`, 'utf8');

  if (process.platform === 'win32') {
    const cmdPath = path.join(dataDir, 'statusline.cmd');
    fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "%~dp0statusline.mjs"\r\n`, 'utf8');
    report.cmdPath = cmdPath;
  }

  if (!fs.existsSync(configPath) || hasFlag('--reset-config')) {
    writeJsonAtomic(configPath, defaultUserConfig());
    report.configWritten = true;
  } else {
    report.configWritten = false;
  }

  if (fs.existsSync(settingsPath)) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
    report.backupPath = `${settingsPath}.bak.${stamp}`;
    fs.copyFileSync(settingsPath, report.backupPath);
  }

  if (existingKind === 'other') {
    report.previousCommandPath = path.join(dataDir, 'previous-statusline.txt');
    fs.writeFileSync(report.previousCommandPath, existing, 'utf8');
  }

  const stackWithDefault = hasFlag('--stack-with-default');
  const statusLine = {
    ...(existingKind === 'agy-statusline' && settings.statusLine && typeof settings.statusLine === 'object' ? settings.statusLine : {}),
    type: 'command',
    command,
    enabled: true,
    padding: 0,
    stack_with_default: stackWithDefault,
  };

  writeJsonAtomic(settingsPath, { ...settings, statusLine });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const report = runSetup();
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`agy-statusline setup: ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  }
}
