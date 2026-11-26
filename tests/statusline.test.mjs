import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG, mergeConfig } from '../src/config.mjs';
import { setLanguage } from '../src/i18n.mjs';
import { stripAnsi, visibleWidth } from '../src/render/ansi.mjs';
import { renderLines } from '../src/render/index.mjs';
import {
  formatModelName,
  getCacheHitRatio,
  getContextUsage,
  getQuotaWindows,
  resolveEffortLevel,
} from '../src/stdin.mjs';
import { parseTranscriptText, unwrapArg } from '../src/transcript.mjs';
import { enrichSubagents, resolveSubagentTranscriptPath } from '../src/subagent-activity.mjs';
import { runSetup } from '../scripts/setup.mjs';

test('unwrapArg decodes Antigravity compact JSON-encoded arg strings safely', () => {
  assert.equal(unwrapArg('"C:\\\\Users\\\\dev\\\\file.ts"'), 'C:\\Users\\dev\\file.ts');
  assert.deepEqual(unwrapArg('[{"title":"Step 1","status":"done"}]'), [{ title: 'Step 1', status: 'done' }]);
  assert.equal(unwrapArg('plain text'), 'plain text');
});

test('model effort badge deduplicates trailing parenthetical effort', () => {
  const stdin = {
    model: { id: 'gemini-4-neon-high', display_name: 'Gemini 4 Neon (High)', effort: 'high' },
  };
  const effort = resolveEffortLevel(stdin);
  assert.deepEqual(effort, { level: 'high', symbol: '◑' });
  assert.equal(formatModelName('Gemini 4 Neon (High)', 'full', '', true), 'Gemini 4 Neon');
});

test('quota normalization maps Antigravity remaining_fraction, filters by active model pool, and sorts 5h before 7d', () => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  const quota = {
    'gemini-weekly': { remaining_fraction: 0.94, reset_in_seconds: 560580 },
    'gemini-5h': { remaining_fraction: 0.88, reset_in_seconds: 7200 },
    '3p-weekly': { remaining_fraction: 0.50, reset_in_seconds: 400000 },
    '3p-5h': { remaining_fraction: 0.75, reset_in_seconds: 3600 },
  };

  // Auto on Gemini model shows only Gemini 5h & 7d
  const gemini = getQuotaWindows({ model: { display_name: 'Gemini 4 Neon (High)' }, quota }, now, 'auto');
  assert.deepEqual(gemini.map((w) => [w.label, w.usedPercent]), [['5h', 12], ['7d', 6]]);

  // Auto on Claude (3P) model shows only 3P 5h & 7d
  const claude = getQuotaWindows({ model: { display_name: 'Claude Opus 4.6' }, quota }, now, 'auto');
  assert.deepEqual(claude.map((w) => [w.label, w.usedPercent]), [['5h', 25], ['7d', 50]]);

  // Explicit 'all' keeps all 4 buckets with 3p- prefix
  const all = getQuotaWindows({ model: { display_name: 'Gemini 4 Neon (High)' }, quota }, now, 'all');
  assert.deepEqual(all.map((w) => w.label), ['3p-5h', '5h', '3p-7d', '7d']);
});

test('context usage and cache hit ratio compute accurately', () => {
  const stdin = {
    context_window: {
      context_window_size: 1048576,
      used_percentage: 14.3,
      current_usage: {
        input_tokens: 42000,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 108000,
      },
    },
  };
  const ctx = getContextUsage(stdin, null, null);
  assert.equal(ctx.percent, 14);
  assert.equal(ctx.tokens, 150000);
  assert.equal(ctx.size, 1048576);
  assert.equal(Math.round(getCacheHitRatio(stdin, null) * 100), 72);
});

test('Antigravity transcript parser extracts tools, skills, MCPs, MCP errors, subagents, todos, and duration', () => {
  const jsonl = [
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-26T10:00:00Z', content: 'hi' }),
    JSON.stringify({
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-11-26T10:00:02Z',
      model: 'gemini-4-neon-high',
      input_tokens: 10000,
      cache_read_tokens: 30000,
      output_tokens: 500,
      tool_calls: [
        { name: 'read_file', args: { Path: '"C:\\\\Users\\\\dev\\\\.gemini\\\\skills\\\\plugin\\\\SKILL.md"' } },
        { name: 'call_mcp_tool', args: { ServerName: '"cloudflare_cloudflare"', ToolName: '"docs"' } },
        { name: 'call_mcp_tool', args: { ServerName: '"broken_mcp"', ToolName: '"ping"' } },
        { name: 'update_steps', args: { steps: JSON.stringify([{ title: 'Step A', status: 'done' }, { title: 'Step B', status: 'in_progress' }]) } },
        { name: 'invoke_subagent', args: { TypeName: '"research"', Role: '"Check docs"', Model: '"flash"' } },
        { name: 'edit_file', args: { Path: '"e:\\\\GitHub\\\\agy-statusline\\\\src\\\\index.mjs"' } },
      ],
    }),
    JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:03Z', content: 'ok' }),
    JSON.stringify({ step_index: 3, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:04Z', content: 'ok' }),
    JSON.stringify({ step_index: 4, type: 'GENERIC', status: 'ERROR', error: 'timeout', created_at: '2026-11-26T10:00:05Z', content: 'err' }),
    JSON.stringify({ step_index: 5, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:06Z', content: 'ok' }),
    JSON.stringify({ step_index: 6, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:07Z', content: '{"conversationId":"sub-abcdef12"}' }),
  ].join('\n');

  const data = parseTranscriptText(jsonl);
  assert.equal(data.sessionStart?.toISOString(), '2026-11-26T10:00:00.000Z');
  assert.deepEqual(data.skills, ['plugin']);
  assert.deepEqual(data.mcpServers, ['cloudflare_cloudflare', 'broken_mcp']);
  assert.deepEqual(data.mcpErrors, ['broken_mcp']);
  assert.equal(data.todos.length, 2);
  assert.equal(data.todos[1].status, 'in_progress');
  assert.equal(data.agents.length, 1);
  assert.equal(data.agents[0].status, 'running');
  assert.equal(data.agents[0].type, 'research');
  // edit_file has no GENERIC result yet so it remains running
  const editTool = data.tools.find((tool) => tool.name === 'edit_file');
  assert.equal(editTool?.status, 'running');
});

test('expanded renderer outputs claude-hud + contextBand lines and respects terminal width', () => {
  setLanguage('en');
  const now = Date.parse('2026-11-26T10:12:00Z');
  const config = mergeConfig(DEFAULT_CONFIG);
  const transcript = parseTranscriptText([
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-26T10:00:00Z', content: 'test' }),
    JSON.stringify({
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-11-26T10:00:05Z',
      tool_calls: [
        { name: 'read_file', args: { Path: '"C:\\\\Users\\\\dev\\\\.agents\\\\skills\\\\tdd\\\\SKILL.md"' } },
        { name: 'update_steps', args: { steps: JSON.stringify([{ title: 'Ship plugin', status: 'done' }, { title: 'Verify', status: 'in_progress' }]) } },
      ],
    }),
    JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:06Z', content: 'ok' }),
    JSON.stringify({ step_index: 3, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:07Z', content: 'ok' }),
  ].join('\n'));

  const lines = renderLines({
    stdin: {
      cwd: 'e:\\GitHub\\agy-statusline',
      conversation_title: 'My Session',
      model: { display_name: 'Gemini 4 Neon (High)', effort: 'high' },
      context_window: {
        total_input_tokens: 42000,
        total_output_tokens: 1850,
        context_window_size: 1048576,
        used_percentage: 14,
        current_usage: { input_tokens: 42000, cache_read_input_tokens: 108000 },
      },
      quota: {
        'gemini-5h': { remaining_fraction: 1.0, reset_in_seconds: 17400 },
        'gemini-weekly': { remaining_fraction: 0.88, reset_in_seconds: 244800 },
      },
      cost: { total_usd: 0.18 },
    },
    transcript,
    instructionDocsCount: 0,
    rulesCount: 0,
    mcpCount: 0,
    hooksCount: 0,
    outputSpeed: 36,
    gitStatus: { branch: 'main', isDirty: true, ahead: 0, behind: 0 },
    config,
  }, 130, now);

  // Row 0: truecolor context-band pill bar
  assert.ok(lines[0].includes('\x1b[48;2;24;59;47m'), '5h pill uses dark teal bg #183B2F');
  assert.ok(lines[0].includes('\x1b[48;2;43;37;80m'), '7d pill uses dark indigo bg #2B2550');
  assert.ok(lines[0].includes('\x1b[48;2;44;47;53m'), 'ctx pill uses dark slate bg #2C2F35');

  const plain = lines.map(stripAnsi);
  assert.equal(
    plain[0],
    ' ◔ 5h 0% │ 4h50m   ▦ 7d 12% │ 2d20h   in 42k   out 1.85k   ϟ 36 t/s   cache 108k │ 72% hit   $ $0.18   ▤ ctx 14% │ 150k/1M ',
  );
  assert.match(plain[1], /^\[Gemini 4 Neon ◑ high\] │ agy-statusline git:\(main\) │ My Session │ ⏱️  12m$/);
  assert.match(plain[2], /^✓ read_file ×1$/);
  assert.match(plain[3], /^✓ Skills \(1\): tdd$/);
  assert.match(plain[4], /^▸ Verify \(1\/2\)$/);

  // Narrow width keeps pill band on 1 line by dropping low-priority details/pills instead of splitting pills
  const narrow = renderLines({
    stdin: {
      cwd: 'e:\\GitHub\\agy-statusline',
      conversation_title: 'A Very Long Conversation Title For Wrapping Test',
      model: { display_name: 'Gemini 4 Neon (High)', effort: 'high' },
      context_window: {
        total_input_tokens: 42000,
        total_output_tokens: 1850,
        context_window_size: 1048576,
        used_percentage: 14,
        current_usage: { input_tokens: 42000, cache_read_input_tokens: 108000 },
      },
      quota: {
        'gemini-5h': { remaining_fraction: 1.0, reset_in_seconds: 17400 },
        'gemini-weekly': { remaining_fraction: 0.88, reset_in_seconds: 244800 },
      },
      cost: { total_usd: 0.18 },
    },
    transcript,
    instructionDocsCount: 0,
    rulesCount: 0,
    mcpCount: 0,
    hooksCount: 0,
    outputSpeed: 36,
    gitStatus: { branch: 'main', isDirty: false, ahead: 0, behind: 0 },
    config,
  }, 56, now);
  for (const line of narrow) {
    assert.ok(visibleWidth(line) <= 56, `Expected line width <= 56, got ${visibleWidth(line)}: ${stripAnsi(line)}`);
  }
  assert.ok(stripAnsi(narrow[0]).includes('▤ ctx 14%'), 'highest-priority ctx pill is retained on narrow terminals');
});

test('setup.mjs inspect, install, config preservation, and uninstall work cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-statusline-test-'));
  try {
    const settingsPath = path.join(tmpDir, 'settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify({ colorScheme: 'tokyo night' }, null, 2));

    const inspectBefore = runSetup(['inspect', '--config-dir', tmpDir]);
    assert.equal(inspectBefore.existing, 'none');

    const installed = runSetup(['install', '--config-dir', tmpDir]);
    assert.equal(installed.configWritten, true);
    assert.ok(fs.existsSync(installed.backupPath));
    assert.ok(fs.existsSync(installed.configPath));

    const settingsAfter = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.equal(settingsAfter.colorScheme, 'tokyo night');
    assert.equal(settingsAfter.statusLine.type, 'command');
    assert.equal(settingsAfter.statusLine.enabled, true);
    assert.equal(settingsAfter.statusLine.stack_with_default, false);

    // Re-install must preserve customized config.json
    fs.writeFileSync(installed.configPath, JSON.stringify({ language: 'zh-Hant' }, null, 2));
    const reinstalled = runSetup(['install', '--config-dir', tmpDir]);
    assert.equal(reinstalled.configWritten, false);
    assert.equal(JSON.parse(fs.readFileSync(installed.configPath, 'utf8')).language, 'zh-Hant');

    // Uninstall removes statusLine while keeping other settings
    runSetup(['uninstall', '--config-dir', tmpDir]);
    const settingsRemoved = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.equal(settingsRemoved.colorScheme, 'tokyo night');
    assert.equal(settingsRemoved.statusLine, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('subagent transcript tailing enriches live focus/tool activity, modeLine, and subagentFeed', () => {
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-brain-test-'));
  try {
    const parentTranscript = path.join(brainDir, 'parent-111111', '.system_generated', 'logs', 'transcript.jsonl');
    const sub1Transcript = path.join(brainDir, 'sub-aaaaaa11', '.system_generated', 'logs', 'transcript.jsonl');
    const sub2Transcript = path.join(brainDir, 'sub-bbbbbb22', '.system_generated', 'logs', 'transcript.jsonl');
    fs.mkdirSync(path.dirname(parentTranscript), { recursive: true });
    fs.mkdirSync(path.dirname(sub1Transcript), { recursive: true });
    fs.mkdirSync(path.dirname(sub2Transcript), { recursive: true });

    assert.equal(resolveSubagentTranscriptPath(parentTranscript, 'sub-aaaaaa11'), sub1Transcript);
    assert.equal(resolveSubagentTranscriptPath(parentTranscript, '../escape'), null);

    // Subagent 1 reports live focus via update_focus
    fs.writeFileSync(sub1Transcript, [
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-26T10:01:00Z',
        model: 'gemini-4-neon-high',
        tool_calls: [
          { name: 'update_focus', args: { focus: '"正在讀取舊版 web icon 對應檔"' } },
          { name: 'read_file', args: { Path: '"e:\\\\repo\\\\icons.json"' } },
        ],
      }),
    ].join('\n'), 'utf8');

    // Subagent 2 has no update_focus, so it falls back to latest tool call description
    fs.writeFileSync(sub2Transcript, [
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-26T10:01:10Z',
        tool_calls: [
          { name: 'grep_search', args: { Query: '"dev.vars"' } },
        ],
      }),
    ].join('\n'), 'utf8');

    const parentJsonl = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-26T10:00:00Z', content: 'review' }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-26T10:00:10Z',
        model: 'gemini-4-neon-high',
        tool_calls: [
          { name: 'invoke_subagent', args: { TypeName: '"research"', Role: '"Standards review"', Model: '"inherit"' } },
          { name: 'invoke_subagent', args: { TypeName: '"general-purpose"', Role: '"Spec review"', Model: '"flash"' } },
        ],
      }),
      JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:11Z', content: '{"conversationId":"sub-aaaaaa11"}' }),
      JSON.stringify({ step_index: 3, type: 'GENERIC', status: 'DONE', created_at: '2026-11-26T10:00:12Z', content: '{"conversationId":"sub-bbbbbb22"}' }),
    ].join('\n');

    const transcript = parseTranscriptText(parentJsonl);
    enrichSubagents(transcript.agents, parentTranscript);

    assert.equal(transcript.agents[0].liveActivity, '正在讀取舊版 web icon 對應檔');
    assert.equal(transcript.agents[1].liveActivity, 'Searching dev.vars');

    const now = Date.parse('2026-11-26T10:02:00Z');
    const lines = renderLines({
      stdin: {
        cwd: 'e:\\GitHub\\agy-statusline',
        model: { display_name: 'Gemini 4 Neon (High)', effort: 'high' },
        cycle_mode: 'auto',
      },
      transcript,
      instructionDocsCount: 0,
      rulesCount: 0,
      mcpCount: 0,
      hooksCount: 0,
      gitStatus: { branch: 'main', isDirty: false, ahead: 0, behind: 0 },
      config: mergeConfig(DEFAULT_CONFIG),
    }, 120, now).map(stripAnsi);

    assert.ok(lines.some((l) => l === '◐ research [gemini-4-neon]: Standards review (1m 50s)'), `Expected inherited model agent line, got:\n${lines.join('\n')}`);
    assert.ok(lines.some((l) => l === '▶▶ auto mode on · 2 background agents'), `Expected modeLine, got:\n${lines.join('\n')}`);
    assert.ok(lines.some((l) => l === '● main'), `Expected ● main line, got:\n${lines.join('\n')}`);
    assert.ok(lines.some((l) => l.includes('○ research') && l.includes('正在讀取舊版 web icon 對應檔')));
    assert.ok(lines.some((l) => l.includes('○ general-purpose') && l.includes('Searching dev.vars')));
  } finally {
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});
