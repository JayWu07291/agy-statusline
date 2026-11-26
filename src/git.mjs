import { execFile, spawn } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const GIT_MAX_OUTPUT_BYTES = 1024 * 1024;
const TREE_KILL_TIMEOUT_MS = 1000;
const WORKER_STARTUP_MS = 1500;
const WORKER_PATH = fileURLToPath(new URL('./windows-git-worker.mjs', import.meta.url));
const QUIET = ['-c', 'core.quotePath=false', '--no-optional-locks'];
const GITHUB_NAME_RE = /^[A-Za-z0-9_.-]+$/;
const PATH_FIELD = { '1': 8, '2': 9, u: 10 };

export class GitTimeoutError extends Error {}

export function createGitEnvironment(base = process.env) {
  return {
    ...base,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never',
  };
}

export function resolveTaskkillPath(environment = process.env) {
  const systemRoot = environment.SystemRoot ?? environment.SYSTEMROOT;
  if (!systemRoot || systemRoot.includes('\0')) return null;
  if (!/^[A-Za-z]:[\\/]/.test(systemRoot) || !path.win32.isAbsolute(systemRoot)) return null;
  return path.win32.join(path.win32.normalize(systemRoot), 'System32', 'taskkill.exe');
}

export async function terminateWindowsProcessTree(child, spawnImpl = spawn, environment = process.env) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const pid = child.pid;
  const taskkillPath = resolveTaskkillPath(environment);
  if (!pid || !Number.isSafeInteger(pid) || pid <= 0 || !taskkillPath) {
    child.kill();
    return;
  }

  await new Promise((resolve) => {
    let settled = false;
    let timer;
    const finish = (fallback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (fallback && child.exitCode === null && child.signalCode === null) child.kill();
      resolve();
    };

    let killer;
    try {
      killer = spawnImpl(taskkillPath, ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        shell: false,
        stdio: 'ignore',
      });
    } catch {
      child.kill();
      resolve();
      return;
    }

    timer = setTimeout(() => {
      killer.kill();
      finish(true);
    }, TREE_KILL_TIMEOUT_MS);
    killer.once('error', () => finish(true));
    killer.once('exit', (code) => finish(code !== 0));
  });
}

export function resolveWindowsGitExecutable(environment = process.env) {
  const pathValue = Object.entries(environment).find(([key]) => key.toLowerCase() === 'path')?.[1];
  if (!pathValue) return null;

  for (const rawEntry of pathValue.split(path.win32.delimiter)) {
    const entry = rawEntry.trim().replace(/^"(.*)"$/, '$1');
    if (!entry || entry.includes('\0') || !path.win32.isAbsolute(entry)) continue;
    try {
      const resolved = realpathSync(path.win32.join(entry, 'git.exe'));
      if (statSync(resolved).isFile() && path.win32.isAbsolute(resolved)) return resolved;
    } catch {
      // keep scanning PATH
    }
  }
  return null;
}

function runGitInWorker(gitExecutable, cwd, args, timeout) {
  return new Promise((resolve, reject) => {
    const worker = spawn(process.execPath, [WORKER_PATH, gitExecutable, cwd, ...args], {
      env: createGitEnvironment(),
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore', 'ipc'],
    });
    const chunks = [];
    let bytes = 0;
    let settled = false;

    const settle = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!error) {
        resolve(Buffer.concat(chunks).toString('utf8'));
        return;
      }
      if (worker.connected) worker.disconnect();
      worker.stdout?.destroy();
      worker.unref();
      reject(error);
    };

    const timer = setTimeout(
      () => settle(new GitTimeoutError(`git ${args.join(' ')} timed out`)),
      timeout + WORKER_STARTUP_MS,
    );
    worker.stdout?.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > GIT_MAX_OUTPUT_BYTES) settle(new Error(`git output exceeded ${GIT_MAX_OUTPUT_BYTES} bytes`));
      else chunks.push(chunk);
    });
    worker.once('error', (error) => settle(error));
    worker.once('close', (code) => settle(code === 0 ? null : new Error(`git exited with code ${code}`)));
  });
}

function runGit(cwd, args, timeout) {
  if (process.platform === 'win32') {
    const gitExe = resolveWindowsGitExecutable();
    if (!gitExe) return Promise.reject(new Error('git.exe not found on PATH'));
    return runGitInWorker(gitExe, cwd, args, timeout);
  }
  return new Promise((resolve, reject) => {
    execFile('git', [...args], {
      cwd,
      timeout,
      maxBuffer: GIT_MAX_OUTPUT_BYTES,
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      env: createGitEnvironment(),
    }, (error, stdout) => {
      if (!error) resolve(stdout);
      else reject(error.killed ? new GitTimeoutError(`git ${args.join(' ')} timed out`) : error);
    });
  });
}

async function untrustedConfigOverrides(cwd) {
  const overrides = ['-c', 'core.fsmonitor=false'];
  let listed;
  try {
    listed = await runGit(cwd, ['config', '--show-scope', '-z', '--get-regexp', '^filter\\.'], 1000);
  } catch {
    return overrides;
  }
  const drivers = new Set();
  const fields = listed.split('\0');
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [scope, entry] = [fields[i], fields[i + 1]];
    if (scope === 'global' || scope === 'system') continue;
    const key = entry.split('\n', 1)[0];
    const name = key.slice('filter.'.length, key.lastIndexOf('.'));
    if (name) drivers.add(name);
  }
  for (const name of drivers) {
    overrides.push('-c', `filter.${name}.clean=`, '-c', `filter.${name}.process=`, '-c', `filter.${name}.required=false`);
  }
  return overrides;
}

function githubRefUrl(repo, ref) {
  if (repo?.host !== 'github.com' || !GITHUB_NAME_RE.test(repo.owner ?? '') || !GITHUB_NAME_RE.test(repo.name ?? '')) {
    return undefined;
  }
  const base = `https://github.com/${repo.owner}/${repo.name}`;
  const sha = /^detached:([0-9a-f]+)$/.exec(ref)?.[1];
  return sha ? `${base}/commit/${sha}` : `${base}/tree/${ref.split('/').map(encodeURIComponent).join('/')}`;
}

function pathAfterFields(record, fields) {
  let index = 0;
  for (let field = 0; field < fields; field += 1) index = record.indexOf(' ', index) + 1;
  return record.slice(index);
}

function classify(x, y) {
  if (x === 'A' || (x === 'U' && y === 'A')) return 'added';
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'M' || y === 'M' || x === 'R' || x === 'C' || x === 'U') return 'modified';
  return null;
}

export function parseGitStatus(output) {
  const parsed = {
    oid: null,
    head: null,
    ahead: 0,
    behind: 0,
    dirty: false,
    fileStats: { modified: 0, added: 0, deleted: 0, untracked: 0, trackedFiles: [] },
  };
  const records = output.split('\0');
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (record.startsWith('# branch.oid ')) {
      parsed.oid = record.slice('# branch.oid '.length);
    } else if (record.startsWith('# branch.head ')) {
      const head = record.slice('# branch.head '.length);
      parsed.head = head === '(detached)' ? null : head;
    } else if (record.startsWith('# branch.ab ')) {
      const match = /^\+(\d+) -(\d+)$/.exec(record.slice('# branch.ab '.length));
      if (match) {
        parsed.ahead = Number(match[1]);
        parsed.behind = Number(match[2]);
      }
    } else if (record.startsWith('? ')) {
      parsed.dirty = true;
      parsed.fileStats.untracked += 1;
    } else if (record[1] === ' ' && record[0] in PATH_FIELD) {
      parsed.dirty = true;
      const fullPath = pathAfterFields(record, PATH_FIELD[record[0]]);
      if (record[0] === '2') i += 1;
      const type = classify(record[2], record[3]);
      if (!type) continue;
      parsed.fileStats[type] += 1;
      parsed.fileStats.trackedFiles.push({ basename: fullPath.split('/').pop() ?? fullPath, fullPath, type });
    }
  }
  return parsed;
}

export function parseNumstat(output) {
  const diffs = new Map();
  const records = output.split('\0');
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const first = record.indexOf('\t');
    const second = record.indexOf('\t', first + 1);
    if (first === -1 || second === -1) continue;
    let filePath = record.slice(second + 1);
    if (filePath === '') {
      filePath = records[i + 2] ?? '';
      i += 2;
    }
    const added = Number.parseInt(record.slice(0, first), 10);
    const deleted = Number.parseInt(record.slice(first + 1, second), 10);
    if (Number.isNaN(added) || Number.isNaN(deleted)) continue;
    diffs.set(filePath, { added, deleted });
  }
  return diffs;
}

async function getBranchOnly(cwd, repo) {
  try {
    const branch = (await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], 1000)).trim();
    if (!branch || branch === 'HEAD') return null;
    return { branch, isDirty: false, ahead: 0, behind: 0, branchUrl: githubRefUrl(repo, branch) };
  } catch {
    return null;
  }
}

async function describeDetachedHead(cwd, oid) {
  try {
    const tag = (await runGit(cwd, ['describe', '--tags', '--exact-match', 'HEAD'], 1000)).trim();
    if (tag) return tag;
  } catch {
    // ignore
  }
  return oid && /^[0-9a-f]{7,}$/.test(oid) ? `detached:${oid.slice(0, 7)}` : null;
}

export async function getGitStatus(cwd, options = {}) {
  if (!cwd) return null;

  // Fast path: when user only wants the branch name (no dirty, ahead/behind, or file stats).
  if (options.branchOnly) {
    return getBranchOnly(cwd, options.repo);
  }

  const safe = [...QUIET, ...(await untrustedConfigOverrides(cwd))];
  let output;
  try {
    output = await runGit(cwd, [...safe, 'status', '--porcelain=v2', '--branch', '-z', '--ignore-submodules=dirty'], 1000);
  } catch (err) {
    return err instanceof GitTimeoutError ? getBranchOnly(cwd, options.repo) : null;
  }

  const parsed = parseGitStatus(output);
  const branch = parsed.head ?? (await describeDetachedHead(cwd, parsed.oid));
  if (!branch) return null;

  const status = {
    branch,
    isDirty: parsed.dirty,
    ahead: parsed.ahead,
    behind: parsed.behind,
    branchUrl: githubRefUrl(options.repo, branch),
  };

  if (!parsed.dirty) return status;
  status.fileStats = parsed.fileStats;

  if (options.lineDiffs) {
    try {
      const diffs = parseNumstat(await runGit(cwd, [...safe, 'diff-index', '-M', '--numstat', '-z', '--ignore-submodules=dirty', 'HEAD'], 1500));
      status.lineDiff = { added: 0, deleted: 0 };
      for (const diff of diffs.values()) {
        status.lineDiff.added += diff.added;
        status.lineDiff.deleted += diff.deleted;
      }
      for (const file of parsed.fileStats.trackedFiles) {
        const diff = diffs.get(file.fullPath);
        if (diff) file.lineDiff = diff;
      }
    } catch {
      // ignore diff timeout
    }
  }
  return status;
}
