import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.mjs';
import { countConfigs } from './config-reader.mjs';
import { getGitStatus } from './git.mjs';
import { setLanguage, t } from './i18n.mjs';
import { render } from './render/index.mjs';
import { getEffectiveCwd, readStdin } from './stdin.mjs';
import { getOutputSpeed } from './speed.mjs';
import { enrichSubagents } from './subagent-activity.mjs';
import { emptyTranscript, parseTranscript } from './transcript.mjs';

const NO_COUNTS = { instructionDocsCount: 0, rulesCount: 0, mcpCount: 0, hooksCount: 0 };

export function isHudDisabled(env = process.env) {
  const value = env.AGY_STATUSLINE_DISABLE?.trim().toLowerCase();
  return Boolean(value) && !['0', 'false', 'off', 'no'].includes(value);
}

function needsTranscript(config, stdin) {
  const d = config.display;
  return d.showTools
    || d.showSkills
    || d.showMcp
    || d.showAgents
    || d.showTodos
    || d.showDuration
    || d.showSessionTokens
    || d.showSessionStartDate
    || d.showLastResponseAt
    || d.showCompactions
    || d.showContextBand
    || d.showCacheHitRate
    || d.modelSource !== 'stdin'
    || Boolean(stdin.transcript_path && !stdin.cost?.total_duration_ms);
}

export async function main() {
  try {
    if (isHudDisabled()) return;

    const config = loadConfig();
    setLanguage(config.language);

    const stdin = await readStdin();
    if (!stdin) {
      process.stdout.write(`${t('init.initializing')}\n`);
      return;
    }

    const cwd = getEffectiveCwd(stdin);
    const gitCfg = config.gitStatus;
    const branchOnly = gitCfg.enabled && !gitCfg.showDirty && !gitCfg.showAheadBehind && !gitCfg.showFileStats;

    const [transcript, gitStatus] = await Promise.all([
      needsTranscript(config, stdin) ? parseTranscript(stdin.transcript_path ?? '') : emptyTranscript(),
      gitCfg.enabled
        ? getGitStatus(cwd, {
          branchOnly,
          lineDiffs: config.lineLayout === 'expanded' && gitCfg.showFileStats,
          repo: stdin.workspace?.repo,
        })
        : null,
    ]);

    if ((config.display.showAgents || config.display.showSubagentFeed || config.display.showModeLine) && stdin.transcript_path) {
      enrichSubagents(transcript.agents, stdin.transcript_path);
    }

    const counts = config.display.showConfigCounts ? countConfigs(cwd) : NO_COUNTS;
    const outputSpeed = (config.display.showContextBand && config.display.contextBandShowSpeed !== false) || config.display.showSpeed
      ? getOutputSpeed(stdin)
      : null;

    render({
      stdin,
      transcript,
      ...counts,
      outputSpeed,
      gitStatus,
      config,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    process.stdout.write(`[agy-statusline] Error: ${message}\n`);
  }
}

const isSamePath = (a, b) => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
};

if (process.argv[1] && isSamePath(process.argv[1], fileURLToPath(import.meta.url))) {
  void main();
}
