// Prints a live preview of agy-statusline using a realistic Antigravity CLI payload and transcript.
import { loadConfig } from '../src/config.mjs';
import { setLanguage } from '../src/i18n.mjs';
import { renderLines } from '../src/render/index.mjs';
import { parseTranscriptText } from '../src/transcript.mjs';

const now = Date.parse('2026-11-26T13:30:00Z');
const config = loadConfig();
setLanguage(config.language);

const sampleTranscript = [
  JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-26T13:18:00Z', content: 'Build statusline plugin' }),
  JSON.stringify({
    step_index: 1,
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    created_at: '2026-11-26T13:18:05Z',
    model: 'gemini-4-neon-high',
    input_tokens: 42000,
    cache_read_tokens: 108000,
    output_tokens: 1850,
    tool_calls: [
      { name: 'read_file', args: { Path: '"C:\\\\Users\\\\dev\\\\.gemini\\\\skills\\\\plugin\\\\SKILL.md"' } },
      { name: 'read_file', args: { Path: '"e:\\\\GitHub\\\\agy-statusline\\\\src\\\\config.mjs"' } },
      { name: 'call_mcp_tool', args: { ServerName: '"cloudflare_cloudflare"', ToolName: '"docs"' } },
      {
        name: 'update_steps',
        args: {
          steps: JSON.stringify([
            { title: 'Design plugin layout', status: 'done' },
            { title: 'Build HUD renderer', status: 'done' },
            { title: 'Run verification tests', status: 'in_progress' },
            { title: 'Publish private repo', status: 'pending' },
          ]),
        },
      },
      { name: 'invoke_subagent', args: { TypeName: '"research"', Role: '"Standards review of #335 branch"', Model: '"inherit"' } },
      { name: 'invoke_subagent', args: { TypeName: '"research"', Role: '"Spec review of #335 branch"', Model: '"flash"' } },
    ],
  }),
  JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T13:18:07Z', content: 'OK' }),
  JSON.stringify({ step_index: 3, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T13:18:08Z', content: 'OK' }),
  JSON.stringify({ step_index: 4, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T13:18:09Z', content: 'OK' }),
  JSON.stringify({ step_index: 5, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T13:18:10Z', content: 'OK' }),
  JSON.stringify({ step_index: 6, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T13:28:18Z', content: '{"conversationId":"sub-12345678"}' }),
  JSON.stringify({ step_index: 7, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T13:28:28Z', content: '{"conversationId":"sub-87654321"}' }),
  JSON.stringify({
    step_index: 8,
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    created_at: '2026-11-26T13:29:50Z',
    model: 'gemini-4-neon-high',
    tool_calls: [
      { name: 'edit_file', args: { Path: '"e:\\\\GitHub\\\\agy-statusline\\\\src\\\\render\\\\context-band.mjs"' } },
    ],
  }),
].join('\n');

const transcript = parseTranscriptText(sampleTranscript);
if (transcript.agents[0]) transcript.agents[0].liveActivity = '正在讀取舊版 web icon 對應檔';
if (transcript.agents[1]) transcript.agents[1].liveActivity = '正在搜尋 dev.vars 等殘留引用';

const sampleStdin = {
  cwd: 'e:\\GitHub\\agy-statusline',
  session_id: '493488a6-3c90-4c7e-8898-38553d922309',
  conversation_title: 'Build AGY statusline plugin',
  version: '1.5.17',
  model: {
    id: 'gemini-4-neon-high',
    display_name: 'Gemini 4 Neon (High)',
    effort: 'high',
  },
  workspace: {
    current_dir: 'e:\\GitHub\\agy-statusline',
    project_dir: 'e:\\GitHub\\agy-statusline',
  },
  context_window: {
    total_input_tokens: 42000,
    total_output_tokens: 1850,
    context_window_size: 1048576,
    used_percentage: 14.3,
    remaining_percentage: 85.7,
    current_usage: {
      input_tokens: 42000,
      output_tokens: 1850,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 108000,
    },
  },
  quota: {
    'gemini-5h': { remaining_fraction: 0.88, reset_in_seconds: 17400 },
    'gemini-weekly': { remaining_fraction: 0.88, reset_in_seconds: 244800 },
  },
  cost: {
    total_usd: 0.18,
    estimated: false,
  },
  cycle_mode: 'auto',
  sandbox: { enabled: false },
  terminal_width: 132,
};

const lines = renderLines({
  stdin: sampleStdin,
  transcript,
  instructionDocsCount: 1,
  rulesCount: 0,
  mcpCount: 1,
  hooksCount: 0,
  outputSpeed: 36,
  gitStatus: { branch: 'main', isDirty: false, ahead: 0, behind: 0 },
  config,
}, sampleStdin.terminal_width, now);

for (const line of lines) {
  process.stdout.write(`${line}\n`);
}
