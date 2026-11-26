import { t } from '../i18n.mjs';
import { stdinText } from '../stdin.mjs';
import { sanitizeDisplayText, truncateString } from '../utils.mjs';
import { textWidth } from './ansi.mjs';
import { cyan, dim, green, label, magenta, RESET, yellow } from './colors.mjs';

const ACTIVITY_NAME_MAX = 64;
const MAX_AGENTS = 3;
const MAX_SUBAGENT_FEED = 4;
const MAX_RECENT_COMPLETED = 2;
const COMPLETED_RETENTION_MS = 60_000;
const BOLD = '\x1b[1m';
const AMBER = '\x1b[38;2;233;185;73m';

function shortenToolName(rawName, maxLength) {
  const name = sanitizeDisplayText(rawName);
  if (!maxLength) return name;
  const shown = /^mcp__.+__.+$/.test(name) ? (name.split('__').pop() ?? name) : name;
  return shown.length <= maxLength ? shown : `${shown.slice(0, Math.max(0, maxLength - 1))}…`;
}

function shortenPath(target, maxLength = 24) {
  const normalized = sanitizeDisplayText(target).replace(/\\/g, '/');
  if (normalized.length <= maxLength) return normalized;
  const filename = normalized.split('/').pop() || normalized;
  return filename.length >= maxLength ? `${filename.slice(0, maxLength - 3)}...` : `.../${filename}`;
}

const FILE_PATH_TOOLS = new Set(['read_file', 'write_file', 'edit_file', 'view_file', 'Read', 'Write', 'Edit']);

function formatToolTarget(toolName, target) {
  if (!target) return '';
  if (FILE_PATH_TOOLS.has(toolName)) return shortenPath(target);
  return truncateString(sanitizeDisplayText(target), 28);
}

/** `◐ read_file: config.mjs | ✓ run_command ×3 | +2 more` */
function toolsLine(f) {
  const display = f.config?.display;
  const colors = f.config?.colors;
  const tools = display?.showSkills === true
    ? f.transcript.tools.filter((tool) => tool.name !== 'Skill')
    : f.transcript.tools;
  const maxLength = display?.toolNameMaxLength ?? 0;
  const maxVisible = display?.toolsMaxVisible ?? 4;

  const parts = tools
    .filter((tool) => tool.status === 'running')
    .slice(-2)
    .map((tool) => {
      const formatted = formatToolTarget(tool.name, tool.target);
      const target = formatted ? label(`: ${formatted}`, colors) : '';
      return `${yellow('◐')} ${cyan(shortenToolName(tool.name, maxLength))}${target}`;
    });

  const counts = new Map();
  for (const tool of tools) {
    if (tool.status !== 'running') counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const visible = maxVisible === 0 ? sorted : sorted.slice(0, maxVisible);
  for (const [name, count] of visible) {
    parts.push(`${green('✓')} ${shortenToolName(name, maxLength)} ${label(`×${count}`, colors)}`);
  }
  if (sorted.length > visible.length) parts.push(label(`+${sorted.length - visible.length} more`, colors));
  return parts.length > 0 ? parts.join(' | ') : null;
}

/** `✓ Skills (2): plugin, agy-customizations` */
function namesLine(f, title, names, maxVisible) {
  const colors = f.config?.colors;
  const safe = names
    .map((n) => sanitizeDisplayText(n).trim())
    .filter(Boolean)
    .map((n) => (n.length <= ACTIVITY_NAME_MAX ? n : `${n.slice(0, ACTIVITY_NAME_MAX - 1)}…`));
  if (safe.length === 0) return null;
  const shown = (maxVisible === 0 ? safe : safe.slice(0, maxVisible)).map((n) => cyan(n));
  if (safe.length > shown.length) shown.push(label(`+${safe.length - shown.length} more`, colors));
  return `${green('✓')} ${title} ${label(`(${safe.length})`, colors)}: ${shown.join(', ')}`;
}

function shortModel(model) {
  const cleaned = model ? sanitizeDisplayText(model).trim() : '';
  if (!cleaned) return undefined;
  const id = cleaned.replace(/\[[^\]]*\]$/, '');
  const claude = id.match(/^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d+))?(?:-\d{8})?$/i);
  if (claude) return `${claude[1].toLowerCase()}-${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`;
  const gemini = id.match(/^(gemini-[\w.-]+?)-(?:low|medium|high|xhigh|max)$/i);
  if (gemini) return gemini[1].toLowerCase();
  return cleaned;
}

function formatElapsed(agent, now) {
  const startMs = agent.startTime instanceof Date ? agent.startTime.getTime() : now;
  const endMs = agent.endTime instanceof Date ? agent.endTime.getTime() : now;
  const ms = Math.max(0, endMs - startMs);
  if (ms < 1000) return '<1s';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  const totalSeconds = Math.floor(ms / 1000);
  const mins = Math.floor(totalSeconds / 60);
  if (mins < 60) return `${mins}m ${totalSeconds % 60}s`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function agentsLine(f) {
  const colors = f.config?.colors;
  const seen = new Set();
  const firstSighting = (agent) => !seen.has(agent.id) && Boolean(seen.add(agent.id));
  const running = f.transcript.agents.filter((a) => a.status === 'running').filter(firstSighting).slice(-MAX_AGENTS);
  const slots = Math.min(MAX_RECENT_COMPLETED, MAX_AGENTS - running.length);
  const recent = f.transcript.agents
    .filter((a) => {
      const endedAt = a.endTime instanceof Date ? a.endTime.getTime() : undefined;
      return a.status === 'completed' && endedAt !== undefined && Number.isFinite(endedAt)
        && endedAt <= f.now && f.now - endedAt <= COMPLETED_RETENTION_MS;
    })
    .filter(firstSighting);

  const shown = [...running, ...(slots > 0 ? recent.slice(-slots) : [])];
  if (shown.length === 0) return null;

  const clean = (val, max) => (typeof val === 'string' ? truncateString(sanitizeDisplayText(val).trim(), max) : '');
  return shown.map((agent) => {
    const icon = agent.status === 'running' ? yellow('◐') : green('✓');
    const model = shortModel(agent.model);
    const description = clean(agent.description, 40);
    return `${icon} ${magenta(clean(agent.type, 24) || 'agent')}${model ? ` ${label(`[${model}]`, colors)}` : ''}`
      + `${description ? label(`: ${description}`, colors) : ''} ${label(`(${formatElapsed(agent, f.now)})`, colors)}`;
  }).join('\n');
}

/** `▸ Build renderer, skills, and setup script (2/6)` or `✓ All todos complete (6/6)`. */
function todosLine(f) {
  const todos = f.transcript.todos;
  if (!todos || todos.length === 0) return null;
  const colors = f.config?.colors;
  const completed = todos.filter((item) => item.status === 'completed').length;
  const progress = label(`(${completed}/${todos.length})`, colors);
  const current = todos.find((item) => item.status === 'in_progress');
  if (current) return `${yellow('▸')} ${truncateString(sanitizeDisplayText(current.content), 50)} ${progress}`;
  return completed === todos.length ? `${green('✓')} ${t('status.allTodosComplete')} ${progress}` : null;
}

/** `▶▶ auto mode on · 2 background agents · sandbox` */
function modeLine(f) {
  const display = f.config?.display;
  if (display?.showModeLine !== true) return null;
  const colors = f.config?.colors;

  const rawMode = stdinText(f.stdin.cycle_mode, 24)?.toLowerCase();
  const runningAgents = (f.transcript?.agents ?? []).filter((a) => a.status === 'running').length;
  const taskCount = typeof f.stdin.task_count === 'number' && f.stdin.task_count > 0 ? f.stdin.task_count : 0;
  const sandboxOn = f.stdin.sandbox?.enabled === true;

  if (!rawMode && runningAgents === 0 && taskCount === 0 && !sandboxOn) return null;

  let modeText = '';
  if (rawMode === 'auto') modeText = 'auto mode on';
  else if (rawMode === 'plan') modeText = 'plan mode';
  else if (rawMode === 'default') modeText = 'default mode';
  else if (rawMode) modeText = `${rawMode} mode`;
  else if (sandboxOn) modeText = 'sandbox';
  else modeText = 'running';

  const meta = [];
  if (runningAgents > 0) {
    meta.push(`${runningAgents} background ${runningAgents === 1 ? 'agent' : 'agents'}`);
  }
  if (taskCount > 0) {
    meta.push(`${taskCount} ${taskCount === 1 ? 'task' : 'tasks'}`);
  }
  if (sandboxOn && modeText !== 'sandbox') {
    meta.push('sandbox');
  }

  const head = `${AMBER}▶▶ ${modeText}${RESET}`;
  return meta.length > 0 ? `${head}${label(` · ${meta.join(' · ')}`, colors)}` : head;
}

/**
 * Live subagent activity tree (only shown while background subagents are running):
 * `● main`
 * `○ research         Inspecting auth token refresh flow`
 */
function subagentFeedLine(f) {
  const display = f.config?.display;
  if (display?.showSubagentFeed !== true) return null;
  const colors = f.config?.colors;

  const running = (f.transcript?.agents ?? [])
    .filter((a) => a.status === 'running')
    .slice(-MAX_SUBAGENT_FEED);
  if (running.length === 0) return null;

  const rows = running.map((agent) => {
    const name = truncateString(sanitizeDisplayText(agent.type || 'subagent').trim() || 'subagent', 24);
    const activity = truncateString(
      sanitizeDisplayText((agent.liveActivity || agent.description || 'working...').trim()),
      60,
    );
    return { name, activity };
  });

  const maxNameWidth = Math.max(...rows.map((r) => textWidth(r.name)));
  const lines = [`${BOLD}● main${RESET}`];
  for (const row of rows) {
    const pad = ' '.repeat(Math.max(0, maxNameWidth - textWidth(row.name)));
    lines.push(`${label('○', colors)} ${dim(`${row.name}${pad}`)}  ${label(row.activity, colors)}`);
  }
  return lines.join('\n');
}

export function activityLine(f, element) {
  const display = f.config?.display;
  switch (element) {
    case 'tools':
      return display?.showTools === false ? null : toolsLine(f);
    case 'skills':
      return display?.showSkills === true ? namesLine(f, 'Skills', f.transcript.skills ?? [], display.skillsMaxVisible ?? 4) : null;
    case 'mcp':
      return display?.showMcp === true ? namesLine(f, 'MCPs', f.transcript.mcpServers ?? [], 4) : null;
    case 'agents':
      return display?.showAgents === false ? null : agentsLine(f);
    case 'todos':
      return display?.showTodos === false ? null : todosLine(f);
    case 'modeLine':
      return modeLine(f);
    case 'subagentFeed':
      return subagentFeedLine(f);
    default:
      return null;
  }
}
