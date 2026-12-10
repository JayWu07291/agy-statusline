#!/usr/bin/env node
// Antigravity CLI custom terminal tab title script
// Outputs the active conversation title (plain text), falling back to the workspace folder name.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function renderTitle(payload) {
  if (!payload || typeof payload !== "object") return "";

  const rawTitle =
    typeof payload.conversation_title === "string"
      ? payload.conversation_title.replace(/[\r\n\t\x00-\x1f\x7f]/g, " ").trim()
      : "";

  if (rawTitle) return rawTitle;

  const dir = payload.workspace?.project_dir || payload.workspace?.current_dir || payload.cwd || "";
  return dir ? path.basename(dir) : "Antigravity";
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const stdin = fs.readFileSync(0, "utf8").trim();
    if (!stdin) process.exit(0);
    const payload = JSON.parse(stdin);
    const title = renderTitle(payload);
    if (title) process.stdout.write(title + "\n");
  } catch {
    process.exit(0);
  }
}
