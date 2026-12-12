#!/usr/bin/env node
/**
 * mcp/stdio-server.ts: offline read-only MCP (2026-07-28) over stdio JSON-RPC.
 * Reads dist/events.json or falls back to offline aggregate(), with zero network calls.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { aggregate } from "../src/aggregate.ts";
import type { BuildDocument } from "../src/lib/types.ts";
import { handleMcpPost } from "../worker/src/mcp.ts";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export async function loadOfflineSnapshot(eventsJsonPath = path.join(ROOT, "dist", "events.json")): Promise<BuildDocument> {
  try {
    const raw = await readFile(eventsJsonPath, "utf8");
    const parsed = JSON.parse(raw) as BuildDocument;
    if (parsed && Array.isArray(parsed.events) && Array.isArray(parsed.regions)) {
      return parsed;
    }
  } catch {
    // Fall back to deterministic offline build below.
  }
  const built = await aggregate({ offline: true });
  return built.doc;
}

export function createStdioHandler(doc: BuildDocument, now: () => Date = () => new Date()) {
  const origin = process.env.CALENDRIEL_SITE_URL || "https://coloradostartups.org";
  const repoUrl = process.env.CALENDRIEL_REPO_URL || "https://github.com/Colorado-Startups/calendriel";
  const slug = process.env.CALENDRIEL_SLUG || "calendriel";
  return (line: string): string | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    const res = handleMcpPost(
      trimmed,
      doc,
      {
        origin,
        repoUrl,
        serverName: slug,
        serverTitle: `${doc.community} (Calendriel)`,
        instructions: "Calendriel is an open-source AI agent project from Colorado Startups. Offline read-only events MCP.",
      },
      now,
    );
    return res.body;
  };
}

async function main(): Promise<void> {
  const doc = await loadOfflineSnapshot();
  const handleLine = createStdioHandler(doc);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const reply = handleLine(line);
    if (reply !== null) {
      process.stdout.write(`${reply}\n`);
    }
  });
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await main();
}
