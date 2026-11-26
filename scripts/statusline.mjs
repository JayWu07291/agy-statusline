// Resilient launcher for agy-statusline.
// Copied to ~/.gemini/antigravity-cli/plugins/agy-statusline/statusline.mjs by setup.mjs
// so the configured statusLine command survives plugin updates automatically.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function resolveEntryFromDir(dir) {
  if (!dir) return null;
  const candidate = path.join(dir, 'src', 'index.mjs');
  return fs.existsSync(candidate) ? candidate : null;
}

function findPluginEntry() {
  // 1. Explicit env override (useful during development or custom installs)
  const envDir = process.env.AGY_STATUSLINE_PLUGIN_DIR?.trim();
  const fromEnv = resolveEntryFromDir(envDir);
  if (fromEnv) return fromEnv;

  // 2. Installed Antigravity global plugins directory (~/.gemini/config/plugins/)
  const pluginsRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins');
  const direct = resolveEntryFromDir(path.join(pluginsRoot, 'agy-statusline'));
  if (direct) return direct;

  // Scan sibling plugin folders in case installed under a different directory name
  try {
    for (const dirName of fs.readdirSync(pluginsRoot)) {
      const pluginDir = path.join(pluginsRoot, dirName);
      const manifestPath = path.join(pluginDir, 'plugin.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (manifest?.name === 'agy-statusline') {
          const entry = resolveEntryFromDir(pluginDir);
          if (entry) return entry;
        }
      } catch {
        // ignore unreadable manifests
      }
    }
  } catch {
    // ~/.gemini/config/plugins may not exist yet
  }

  // 3. Fallback: launcher running directly inside the plugin repository
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const fromRepo = resolveEntryFromDir(path.resolve(selfDir, '..'));
  if (fromRepo) return fromRepo;

  // 4. Optional fallback pointer written by setup.mjs when installed from a local path
  const pointerFile = path.join(selfDir, 'plugin-root.txt');
  try {
    const savedRoot = fs.readFileSync(pointerFile, 'utf8').trim();
    const fromPointer = resolveEntryFromDir(savedRoot);
    if (fromPointer) return fromPointer;
  } catch {
    // ignore
  }

  return null;
}

const entry = findPluginEntry();
if (entry) {
  const hud = await import(pathToFileURL(entry).href);
  await hud.main();
}
