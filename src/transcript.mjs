import * as fs from 'node:fs';
import * as readline from 'node:readline';
import { sanitizeDisplayText } from './utils.mjs';

const TOOLS_KEPT = 24;
const AGENTS_KEPT = 10;
const NAME_MAX_LEN = 64;
const MCP_TOOL_RE = /^mcp__(.+?)__(.+)$/;
const SKILL_PATH_RE = /[\\/]skills[\\/]([^\\/]+)[\\/]SKILL\.md$/i;
const META_ONLY_TOOLS = new Set(['update_focus', 'update_steps', 'invoke_subagent', 'swarm', 'Task', 'Agent', 'TodoWrite', 'TaskCreate', 'TaskUpdate']);

export function emptyTranscript() {
  return {
    tools: [],
    skills: [],
    mcpServers: [],
    mcpErrors: [],
    agents: [],
    todos: [],
    mainFocus: undefined,
    compactionCount: 0,
    sessionTokens: {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    },
  };
}

function cleanName(value) {
  if (typeof value !== 'string') return undefined;
  const text = sanitizeDisplayText(value).trim();
  if (!text) return undefined;
  return text.length <= NAME_MAX_LEN ? text : `${text.slice(0, NAME_MAX_LEN - 1)}…`;
}

function cleanText(value) {
  return typeof value === 'string' ? sanitizeDisplayText(value).trim() || undefined : undefined;
}

/**
 * Antigravity compact `transcript.jsonl` often JSON-encodes values inside `tool_calls[].args`
 * (e.g. `"\"C:\\\\Users\\\\foo.ts\""` or `"[{\"status\":\"done\",\"title\":\"...\"}]"`).
 */
export function unwrapArg(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  const first = trimmed[0];
  if (first === '"' || first === '[' || first === '{' || trimmed === 'true' || trimmed === 'false') {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

function unwrapArgsObject(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  const out = {};
  for (const [key, val] of Object.entries(args)) {
    out[key] = unwrapArg(val);
  }
  return out;
}

function extractSkillNameFromPath(filePath) {
  if (typeof filePath !== 'string') return undefined;
  const match = SKILL_PATH_RE.exec(filePath);
  return match ? cleanName(match[1]) : undefined;
}

function extractToolTarget(toolName, args) {
  if (!args) return undefined;
  switch (toolName) {
    case 'read_file':
    case 'write_file':
    case 'edit_file':
    case 'view_file':
    case 'Read':
    case 'Write':
    case 'Edit':
      return cleanText(args.Path ?? args.file_path ?? args.path ?? args.TargetFile);
    case 'run_command':
    case 'Bash': {
      const cmd = cleanText(args.toolSummary ?? args.CommandLine ?? args.command)?.replace(/\s+/g, ' ');
      if (!cmd) return undefined;
      return cmd.length > 30 ? `${cmd.slice(0, 30).trimEnd()}...` : cmd;
    }
    case 'search_web':
      return cleanText(args.query);
    case 'grep_search':
    case 'Grep':
    case 'Glob':
    case 'find_by_name':
      return cleanText(args.Query ?? args.Pattern ?? args.pattern);
    case 'call_mcp_tool':
      return cleanText(args.ToolName ? (args.ServerName ? `${args.ServerName}/${args.ToolName}` : args.ToolName) : args.ServerName);
    case 'Skill':
      return cleanName(args.skill);
    default:
      return undefined;
  }
}

function normalizeTodoStatus(status) {
  switch (status) {
    case 'pending':
    case 'not_started':
    case 'failed':
      return 'pending';
    case 'in_progress':
    case 'running':
      return 'in_progress';
    case 'completed':
    case 'complete':
    case 'done':
    case 'skipped':
      return 'completed';
    default:
      return null;
  }
}

function parseTimestamp(raw) {
  if (typeof raw !== 'string') return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

class TranscriptParser {
  constructor() {
    this.tools = [];
    this.toolsById = new Map();
    this.pendingAgyQueue = [];
    this.agents = new Map();
    this.agentIdByConvId = new Map();
    this.skills = new Set();
    this.mcpServers = new Set();
    this.mcpErrors = new Set();
    this.todos = [];
    this.mainFocus = undefined;
    this.sessionStart = undefined;
    this.lastAssistantResponseAt = undefined;
    this.lastAssistantModel = undefined;
    this.contextTokens = undefined;
    this.compactionCount = 0;
    this.sessionTokens = {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    };
    this.syntheticId = 0;
  }

  nextId(prefix) {
    this.syntheticId += 1;
    return `${prefix}_${this.syntheticId}`;
  }

  line(raw) {
    if (!raw || !raw.trim()) return;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      return;
    }
    if (!entry || typeof entry !== 'object') return;

    const at = parseTimestamp(entry.created_at ?? entry.timestamp);
    if (at && !this.sessionStart) this.sessionStart = at;

    // Antigravity format detection (`step_index` or uppercase step `type`)
    if ('step_index' in entry || entry.type === 'PLANNER_RESPONSE' || entry.type === 'USER_INPUT' || entry.type === 'GENERIC' || entry.type === 'SYSTEM_MESSAGE') {
      this.handleAntigravityEntry(entry, at);
      return;
    }

    // Claude Code format fallback
    this.handleClaudeEntry(entry, at);
  }

  handleAntigravityEntry(entry, at) {
    const type = entry.type;

    if (type === 'COMPACTION' || type === 'SUMMARIZATION') {
      this.compactionCount += 1;
      return;
    }

    if (type === 'PLANNER_RESPONSE') {
      if (typeof entry.model === 'string' && entry.model.trim()) {
        this.lastAssistantModel = cleanName(entry.model);
      }
      const inTok = typeof entry.input_tokens === 'number' ? entry.input_tokens : 0;
      const outTok = typeof entry.output_tokens === 'number' ? entry.output_tokens : 0;
      const cacheRead = typeof entry.cache_read_tokens === 'number' ? entry.cache_read_tokens : 0;
      const cacheCreate = typeof entry.cache_creation_tokens === 'number' ? entry.cache_creation_tokens : 0;
      if (inTok || outTok || cacheRead || cacheCreate) {
        this.sessionTokens.inputTokens += inTok;
        this.sessionTokens.outputTokens += outTok;
        this.sessionTokens.cacheReadTokens += cacheRead;
        this.sessionTokens.cacheCreationTokens += cacheCreate;
        this.contextTokens = inTok + cacheRead + cacheCreate;
      }
      if (at && typeof entry.content === 'string' && entry.content.trim()) {
        this.lastAssistantResponseAt = at;
      }

      // Any unresolved tool calls from a previous turn are now effectively complete once the model plans again.
      while (this.pendingAgyQueue.length > 0) {
        const leftover = this.pendingAgyQueue.shift();
        if (leftover.kind === 'tool' && leftover.entry.status === 'running') {
          leftover.entry.status = 'completed';
          leftover.entry.endTime = at ?? new Date();
        }
      }

      if (Array.isArray(entry.tool_calls)) {
        for (const call of entry.tool_calls) {
          if (!call || typeof call.name !== 'string') continue;
          const toolName = call.name;
          const args = unwrapArgsObject(call.args);

          // Main agent live focus via update_focus
          if (toolName === 'update_focus') {
            const focus = cleanText(args.focus);
            if (focus) this.mainFocus = focus;
            this.pendingAgyQueue.push({ kind: 'meta', toolName });
            continue;
          }

          // Todos via update_steps
          if (toolName === 'update_steps' && Array.isArray(args.steps)) {
            const parsedTodos = [];
            for (const step of args.steps) {
              if (!step || typeof step !== 'object') continue;
              const content = cleanText(step.title ?? step.content);
              const status = normalizeTodoStatus(step.status);
              if (content && status) parsedTodos.push({ content, status });
            }
            if (parsedTodos.length > 0) this.todos = parsedTodos;
            this.pendingAgyQueue.push({ kind: 'meta', toolName });
            continue;
          }

          // Subagents via invoke_subagent
          if (toolName === 'invoke_subagent') {
            const id = this.nextId('agent');
            const explicitModel = cleanName(args.Model === 'inherit' ? undefined : args.Model);
            const agent = {
              id,
              conversationId: undefined,
              type: cleanName(args.TypeName) ?? 'subagent',
              model: explicitModel ?? this.lastAssistantModel,
              description: cleanText(args.Role ?? args.Prompt),
              liveActivity: undefined,
              status: 'running',
              startTime: at ?? new Date(),
              endTime: undefined,
            };
            this.agents.set(id, agent);
            this.pendingAgyQueue.push({ kind: 'agent', entry: agent, toolName });
            continue;
          }

          // Swarm workers via swarm(action: "add")
          if (toolName === 'swarm' && args.action === 'add') {
            const id = this.nextId('agent');
            const agent = {
              id,
              conversationId: undefined,
              type: cleanName(args.name) ?? 'worker',
              model: cleanName(args.model) ?? this.lastAssistantModel,
              description: cleanText(args.brief),
              liveActivity: undefined,
              status: 'running',
              startTime: at ?? new Date(),
              endTime: undefined,
            };
            this.agents.set(id, agent);
            this.pendingAgyQueue.push({ kind: 'agent', entry: agent, toolName });
            continue;
          }

          // Skills via read_file on .../skills/<name>/SKILL.md
          if (toolName === 'read_file' || toolName === 'view_file') {
            const skillName = extractSkillNameFromPath(args.Path ?? args.path ?? args.file_path);
            if (skillName) this.skills.add(skillName);
          } else if (toolName === 'Skill') {
            const skillName = cleanName(args.skill);
            if (skillName) this.skills.add(skillName);
          }

          // MCP server detection
          let mcpServerName;
          if (toolName === 'call_mcp_tool' || toolName === 'list_resources' || toolName === 'read_resource') {
            mcpServerName = cleanName(args.ServerName);
          } else {
            const mcpMatch = MCP_TOOL_RE.exec(toolName);
            if (mcpMatch) mcpServerName = cleanName(mcpMatch[1]);
          }
          if (mcpServerName) this.mcpServers.add(mcpServerName);

          if (META_ONLY_TOOLS.has(toolName)) {
            this.pendingAgyQueue.push({ kind: 'meta', toolName });
            continue;
          }

          const toolEntry = {
            id: this.nextId('tool'),
            name: toolName,
            target: extractToolTarget(toolName, args),
            status: 'running',
            startTime: at ?? new Date(),
            endTime: undefined,
            mcpServer: mcpServerName,
          };
          this.tools.push(toolEntry);
          this.pendingAgyQueue.push({ kind: 'tool', entry: toolEntry, toolName });
        }
      }
      return;
    }

    // Check if a subagent completion message arrived
    if (type === 'SYSTEM_MESSAGE' || type === 'USER_INPUT' || type === 'GENERIC') {
      const contentStr = typeof entry.content === 'string' ? entry.content : '';
      if (contentStr && this.agentIdByConvId.size > 0) {
        for (const [convId, agentId] of this.agentIdByConvId.entries()) {
          if (contentStr.includes(convId) && /completed|finished|returned|reply|message from/i.test(contentStr)) {
            const agent = this.agents.get(agentId);
            if (agent && agent.status === 'running') {
              agent.status = 'completed';
              agent.endTime = at ?? new Date();
            }
          }
        }
      }
    }

    // Match tool result step to the FIFO pending tool queue
    if (type !== 'USER_INPUT' && type !== 'SYSTEM_MESSAGE' && this.pendingAgyQueue.length > 0) {
      const item = this.pendingAgyQueue.shift();
      const isError = entry.status === 'ERROR' || Boolean(entry.error);
      const isStillRunning = entry.status === 'RUNNING' || entry.status === 'PENDING';

      if (item.kind === 'tool') {
        if (!isStillRunning) {
          item.entry.status = isError ? 'error' : 'completed';
          item.entry.endTime = at ?? new Date();
        }
        if (isError && item.entry.mcpServer) {
          this.mcpErrors.add(item.entry.mcpServer);
        }
      } else if (item.kind === 'agent') {
        const contentStr = typeof entry.content === 'string' ? entry.content : '';
        const convMatch = /conversationId["']?\s*[:=]\s*["']?([A-Za-z0-9_-]{6,})/i.exec(contentStr);
        if (convMatch) {
          item.entry.conversationId = convMatch[1];
          this.agentIdByConvId.set(convMatch[1], item.entry.id);
        }
        if (isError) {
          item.entry.status = 'completed';
          item.entry.endTime = at ?? new Date();
        } else if (!convMatch && !isStillRunning) {
          item.entry.status = 'completed';
          item.entry.endTime = at ?? new Date();
        }
      }
    }
  }

  handleClaudeEntry(entry, at) {
    if (entry.type === 'system' && entry.subtype === 'compact_boundary') {
      this.compactionCount += 1;
      return;
    }

    if (entry.type === 'assistant' && entry.message) {
      if (at) this.lastAssistantResponseAt = at;
      if (typeof entry.message.model === 'string') {
        this.lastAssistantModel = cleanName(entry.message.model);
      }
      const usage = entry.message.usage;
      if (usage && typeof usage === 'object') {
        const inTok = typeof usage.input_tokens === 'number' ? usage.input_tokens : 0;
        const outTok = typeof usage.output_tokens === 'number' ? usage.output_tokens : 0;
        const cacheCreate = typeof usage.cache_creation_input_tokens === 'number' ? usage.cache_creation_input_tokens : 0;
        const cacheRead = typeof usage.cache_read_input_tokens === 'number' ? usage.cache_read_input_tokens : 0;
        this.sessionTokens.inputTokens += inTok;
        this.sessionTokens.outputTokens += outTok;
        this.sessionTokens.cacheCreationTokens += cacheCreate;
        this.sessionTokens.cacheReadTokens += cacheRead;
        this.contextTokens = inTok + cacheCreate + cacheRead;
      }

      if (Array.isArray(entry.message.content)) {
        for (const block of entry.message.content) {
          if (block?.type !== 'tool_use' || !block.name) continue;
          const id = block.id ?? this.nextId('cc');
          const input = block.input && typeof block.input === 'object' ? block.input : {};

          if (block.name === 'TodoWrite' && Array.isArray(input.todos)) {
            this.todos = input.todos
              .map((item) => ({ content: cleanText(item?.content), status: normalizeTodoStatus(item?.status) }))
              .filter((item) => item.content && item.status);
            continue;
          }
          if (block.name === 'Task' || block.name === 'Agent') {
            this.agents.set(id, {
              id,
              type: cleanName(input.subagent_type) ?? 'agent',
              model: cleanName(input.model),
              description: cleanText(input.description),
              status: 'running',
              startTime: at ?? new Date(),
              endTime: undefined,
            });
            continue;
          }
          if (block.name === 'Skill') {
            const s = cleanName(input.skill);
            if (s) this.skills.add(s);
          }
          const mcpMatch = MCP_TOOL_RE.exec(block.name);
          const mcpServer = mcpMatch ? cleanName(mcpMatch[1]) : undefined;
          if (mcpServer) this.mcpServers.add(mcpServer);

          const toolEntry = {
            id,
            name: block.name,
            target: extractToolTarget(block.name, input),
            status: 'running',
            startTime: at ?? new Date(),
            endTime: undefined,
            mcpServer,
          };
          this.tools.push(toolEntry);
          this.toolsById.set(id, toolEntry);
        }
      }
      return;
    }

    if (entry.type === 'user' && Array.isArray(entry.message?.content)) {
      for (const block of entry.message.content) {
        if (block?.type !== 'tool_result' || !block.tool_use_id) continue;
        const tool = this.toolsById.get(block.tool_use_id);
        if (tool) {
          tool.status = block.is_error ? 'error' : 'completed';
          tool.endTime = at ?? new Date();
          if (block.is_error && tool.mcpServer) this.mcpErrors.add(tool.mcpServer);
        }
        const agent = this.agents.get(block.tool_use_id);
        if (agent) {
          agent.status = 'completed';
          agent.endTime = at ?? new Date();
        }
      }
    }
  }

  finish() {
    return {
      tools: this.tools.slice(-TOOLS_KEPT),
      agents: [...this.agents.values()].slice(-AGENTS_KEPT),
      skills: [...this.skills],
      mcpServers: [...this.mcpServers],
      mcpErrors: [...this.mcpErrors],
      todos: this.todos,
      mainFocus: this.mainFocus,
      sessionStart: this.sessionStart,
      lastAssistantResponseAt: this.lastAssistantResponseAt,
      lastAssistantModel: this.lastAssistantModel,
      contextTokens: this.contextTokens,
      compactionCount: this.compactionCount,
      sessionTokens: this.sessionTokens,
    };
  }
}

export function parseTranscriptText(text) {
  const parser = new TranscriptParser();
  if (typeof text === 'string') {
    for (const line of text.split(/\r?\n/)) {
      parser.line(line);
    }
  }
  return parser.finish();
}

export async function parseTranscript(transcriptPath) {
  try {
    if (!transcriptPath || !fs.statSync(transcriptPath).isFile()) return emptyTranscript();
  } catch {
    return emptyTranscript();
  }
  const parser = new TranscriptParser();
  try {
    const input = fs.createReadStream(transcriptPath, { encoding: 'utf8' });
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const raw of rl) {
      parser.line(raw);
    }
  } catch {
    // Return partial results on truncated/concurrent writes.
  }
  return parser.finish();
}
