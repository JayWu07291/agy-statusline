import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function countMarkdownFiles(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).length;
  } catch {
    return 0;
  }
}

/** Counts Antigravity instruction docs (AGENTS.md / GEMINI.md), rules, MCP servers, and hooks. */
export function countConfigs(cwd, homeDir = os.homedir()) {
  let instructionDocsCount = 0;
  let rulesCount = 0;
  let mcpCount = 0;
  let hooksCount = 0;

  if (cwd) {
    for (const file of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md']) {
      if (fs.existsSync(path.join(cwd, file))) instructionDocsCount += 1;
    }
    rulesCount += countMarkdownFiles(path.join(cwd, '.agents', 'rules'));
    const projectHooks = safeReadJson(path.join(cwd, '.agents', 'hooks.json'));
    if (projectHooks && typeof projectHooks === 'object') hooksCount += Object.keys(projectHooks).length;
    const projectMcp = safeReadJson(path.join(cwd, '.agents', 'mcp_config.json'));
    if (projectMcp?.mcpServers && typeof projectMcp.mcpServers === 'object') {
      mcpCount += Object.keys(projectMcp.mcpServers).length;
    }
  }

  const globalConfigDir = path.join(homeDir, '.gemini', 'config');
  rulesCount += countMarkdownFiles(path.join(globalConfigDir, 'rules'));
  const globalHooks = safeReadJson(path.join(globalConfigDir, 'hooks.json'));
  if (globalHooks && typeof globalHooks === 'object') hooksCount += Object.keys(globalHooks).length;
  const globalMcp = safeReadJson(path.join(globalConfigDir, 'mcp_config.json'));
  if (globalMcp?.mcpServers && typeof globalMcp.mcpServers === 'object') {
    mcpCount += Object.keys(globalMcp.mcpServers).length;
  }

  return { instructionDocsCount, rulesCount, mcpCount, hooksCount };
}
