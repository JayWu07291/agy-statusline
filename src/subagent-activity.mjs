import * as fs from 'node:fs';
import * as path from 'node:path';
import { unwrapArg } from './transcript.mjs';
import { sanitizeDisplayText, truncateString } from './utils.mjs';

const TAIL_BYTES = 32 * 1024;
const SAFE_CONV_ID_RE = /^[A-Za-z0-9_-]{6,128}$/;

function basenameOf(filePath) {
  if (typeof filePath !== 'string') return '';
  const normalized = sanitizeDisplayText(filePath).replace(/\\/g, '/');
  return normalized.split('/').pop() || normalized;
}

function describeToolCall(toolName, rawArgs) {
  const args = {};
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    for (const [k, v] of Object.entries(rawArgs)) args[k] = unwrapArg(v);
  }
  switch (toolName) {
    case 'read_file':
    case 'view_file':
    case 'Read': {
      const file = basenameOf(args.Path ?? args.file_path ?? args.path);
      return file ? `Reading ${file}` : 'Reading file';
    }
    case 'edit_file':
    case 'write_file':
    case 'Edit':
    case 'Write': {
      const file = basenameOf(args.Path ?? args.file_path ?? args.path ?? args.TargetFile);
      return file ? `Editing ${file}` : 'Editing file';
    }
    case 'run_command':
    case 'Bash': {
      const label = sanitizeDisplayText(String(args.toolSummary ?? args.CommandLine ?? args.command ?? '')).replace(/\s+/g, ' ').trim();
      return label ? truncateString(label, 48) : 'Running command';
    }
    case 'grep_search':
    case 'Grep': {
      const q = sanitizeDisplayText(String(args.Query ?? args.pattern ?? '')).trim();
      return q ? `Searching ${truncateString(q, 36)}` : 'Searching codebase';
    }
    case 'find_by_name':
    case 'Glob': {
      const p = sanitizeDisplayText(String(args.Pattern ?? args.pattern ?? '')).trim();
      return p ? `Finding ${truncateString(p, 36)}` : 'Finding files';
    }
    case 'search_web': {
      const q = sanitizeDisplayText(String(args.query ?? '')).trim();
      return q ? `Web search: ${truncateString(q, 36)}` : 'Searching web';
    }
    case 'call_mcp_tool': {
      const target = [args.ServerName, args.ToolName].filter(Boolean).join('/');
      return target ? `MCP ${sanitizeDisplayText(target)}` : 'Calling MCP tool';
    }
    default:
      return sanitizeDisplayText(toolName);
  }
}

function readTailText(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size === 0) return '';
    const start = Math.max(0, stat.size - TAIL_BYTES);
    const len = stat.size - start;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    let text = buf.toString('utf8');
    // If we sliced mid-line, discard the partial first line.
    if (start > 0) {
      const nl = text.indexOf('\n');
      text = nl === -1 ? '' : text.slice(nl + 1);
    }
    return text;
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

/**
 * Resolves a sibling subagent's `transcript.jsonl` path from the parent's `transcript_path`:
 * `<brainDir>/<parentId>/.system_generated/logs/transcript.jsonl`
 *   -> `<brainDir>/<subagentId>/.system_generated/logs/transcript.jsonl`
 */
export function resolveSubagentTranscriptPath(parentTranscriptPath, conversationId) {
  if (!parentTranscriptPath || typeof conversationId !== 'string' || !SAFE_CONV_ID_RE.test(conversationId)) {
    return null;
  }
  const normalized = path.resolve(parentTranscriptPath);
  const logsDir = path.dirname(normalized);
  const sysGenDir = path.dirname(logsDir);
  if (path.basename(logsDir) !== 'logs' || path.basename(sysGenDir) !== '.system_generated') {
    return null;
  }
  const brainDir = path.dirname(path.dirname(sysGenDir));
  return path.join(brainDir, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
}

/**
 * Reads the tail of a subagent's transcript and returns its latest live activity text
 * (preferring `update_focus`, falling back to its latest tool call) plus whether it appears finished.
 */
export function inspectSubagentTranscript(transcriptPath) {
  const text = readTailText(transcriptPath);
  if (!text) return null;

  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  let latestFocus = null;
  let latestTool = null;
  let latestModel = null;
  let finishedAt = null;

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;

    if (entry.type === 'PLANNER_RESPONSE') {
      if (!latestModel && typeof entry.model === 'string' && entry.model.trim()) {
        latestModel = sanitizeDisplayText(entry.model.trim());
      }
      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];

      // If the very newest PLANNER_RESPONSE completed with final text and zero tool calls, the subagent is done.
      if (i === lines.length - 1 && entry.status === 'DONE' && calls.length === 0 && typeof entry.content === 'string' && entry.content.trim()) {
        const parsed = entry.created_at ? new Date(entry.created_at) : null;
        finishedAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date();
      }

      for (let j = calls.length - 1; j >= 0; j -= 1) {
        const call = calls[j];
        if (!call || typeof call.name !== 'string') continue;
        if (call.name === 'update_focus' && !latestFocus) {
          const focusVal = unwrapArg(call.args?.focus);
          if (typeof focusVal === 'string' && focusVal.trim()) {
            latestFocus = sanitizeDisplayText(focusVal.trim());
          }
        } else if (call.name !== 'update_focus' && call.name !== 'update_steps' && !latestTool) {
          latestTool = describeToolCall(call.name, call.args);
        }
      }
      if (latestFocus && latestTool) break;
    }
  }

  return {
    activity: latestFocus ?? latestTool,
    model: latestModel,
    finishedAt,
  };
}

/**
 * Enriches running subagent entries in-place with live focus/tool activity from their sibling transcripts.
 */
export function enrichSubagents(agents, parentTranscriptPath) {
  if (!Array.isArray(agents) || agents.length === 0 || !parentTranscriptPath) return;

  for (const agent of agents) {
    if (agent.status !== 'running' || !agent.conversationId) continue;
    const subPath = resolveSubagentTranscriptPath(parentTranscriptPath, agent.conversationId);
    if (!subPath) continue;
    const info = inspectSubagentTranscript(subPath);
    if (!info) continue;

    if (info.activity) agent.liveActivity = info.activity;
    if (!agent.model && info.model) agent.model = info.model;
    if (info.finishedAt && !agent.endTime) {
      agent.status = 'completed';
      agent.endTime = info.finishedAt;
    }
  }
}
