import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getStatuslinePluginDataDir } from './config.mjs';

const MIN_DELTA_MS = 250;
const MAX_DELTA_MS = 120_000;

const isCount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function statePath(homeDir, sessionKey) {
  const key = createHash('sha256').update(sessionKey).digest('hex').slice(0, 32);
  return path.join(getStatuslinePluginDataDir(homeDir), 'speed-cache', `${key}.json`);
}

function readState(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!state || typeof state !== 'object') return null;
    if (!isCount(state.totalOutputTokens) || !isCount(state.updatedAt)) return null;
    const speed = state.speed === null || isCount(state.speed) ? state.speed : null;
    return { totalOutputTokens: state.totalOutputTokens, updatedAt: state.updatedAt, speed };
  } catch {
    return null;
  }
}

function writeState(file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    // Speed cache is best-effort.
  }
}

/**
 * Estimates output generation speed (tokens/sec) for the current session:
 * 1. Direct `stdin.output_speed` / `stdin.speed_tps` if provided.
 * 2. Stateful delta of `context_window.total_output_tokens` across refreshes (cached per session).
 */
export function getOutputSpeed(stdin, now = Date.now(), homeDir = os.homedir()) {
  const direct = stdin?.output_speed ?? stdin?.speed_tps;
  if (isCount(direct) && direct > 0) return direct;

  const totalOut = stdin?.context_window?.total_output_tokens;
  const sessionKey = stdin?.session_id || stdin?.conversation_id || stdin?.transcript_path;
  if (!sessionKey || !isCount(totalOut)) return null;

  const file = statePath(homeDir, String(sessionKey));
  const prev = readState(file);
  if (!prev || totalOut < prev.totalOutputTokens) {
    writeState(file, { totalOutputTokens: totalOut, updatedAt: now, speed: null });
    return null;
  }

  if (totalOut === prev.totalOutputTokens) {
    return prev.speed;
  }

  const deltaTokens = totalOut - prev.totalOutputTokens;
  const deltaMs = now - prev.updatedAt;
  const speed = deltaMs >= MIN_DELTA_MS && deltaMs <= MAX_DELTA_MS
    ? (deltaTokens * 1000) / deltaMs
    : prev.speed;

  writeState(file, { totalOutputTokens: totalOut, updatedAt: now, speed });
  return speed;
}
