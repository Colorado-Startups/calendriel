#!/usr/bin/env node
/**
 * mcp/setup-server.ts: local open-source setup assistant over stdio MCP (2026-07-28).
 * Read-only blueprint drafting, feed formatting, offline build previews, and quest status.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { aggregate } from "../src/aggregate.ts";
import { parseBlueprintYaml, parseSourcesYaml } from "../src/lib/config.ts";
import { SUPPORTED_PROTOCOLS, negotiateProtocol, type McpToolDefinition } from "../worker/src/mcp.ts";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const SETUP_TOOLS: McpToolDefinition[] = [
  {
    name: "propose_blueprint",
    title: "Propose Community Blueprint",
    description: "Draft a validated blueprints/calendriel.yaml snippet for a topic, time zone, and list of regions without writing files.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        community: { type: "string", description: "Community title (for example Colorado Startups Events)" },
        topic: { type: "string", description: "Event topic keywords" },
        timeZone: { type: "string", description: "IANA time zone (default America/Denver)" },
        regions: {
          type: "array",
          items: { type: "string" },
          description: "Region names (for example Metro Core, Northern Front)",
        },
      },
      required: ["community", "topic"],
    },
  },
  {
    name: "discover_local_feeds",
    title: "Inspect Configured Feeds",
    description: "List public sources configured in sources.yaml grouped by region.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        region: { type: "string", description: "Optional region slug filter" },
      },
    },
  },
  {
    name: "preview_calendar_build",
    title: "Preview Offline Calendar Build",
    description: "Run an in-memory offline harvest and return event counts, region distribution, and Noise Shield stats.",
    annotations: READ_ONLY,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_quest_status",
    title: "Mirror of Events Quest Status",
    description: "Compute Loop A 5-Quest setup milestones and 20% Endowed Progress XP from the current local workspace.",
    annotations: READ_ONLY,
    inputSchema: { type: "object", properties: {} },
  },
];

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "community";
}

function asText(obj: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }] };
}

function yamlScalar(text: string): string {
  const clean = text.replace(/[\r\n]+/g, " ").trim().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${clean}"`;
}

function validTimeZone(raw: string): string {
  const candidate = raw.replace(/[\r\n]+/g, "").trim() || "America/Denver";
  try {
    Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "America/Denver";
  }
}

export async function handleSetupTool(
  name: string,
  args: Record<string, unknown>,
  rootDir = ROOT,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  switch (name) {
    case "propose_blueprint": {
      const community = String(args.community ?? "").replace(/[\r\n]+/g, " ").trim();
      const topic = String(args.topic ?? "").replace(/[\r\n]+/g, " ").trim();
      if (!community || !topic) {
        return { content: [{ type: "text", text: "community and topic are required" }], isError: true };
      }
      const timeZone = validTimeZone(String(args.timeZone ?? "America/Denver"));
      const slug = slugify(community);
      const rawRegions = Array.isArray(args.regions) && args.regions.length > 0 ? args.regions.map(String) : ["Statewide"];
      const subRegions = rawRegions.map((label) => {
        const cleanLabel = label.replace(/[\r\n]+/g, " ").trim() || "Region";
        return { slug: slugify(cleanLabel), label: cleanLabel };
      });
      const yaml = [
        `schema: colorado-startups.calendriel/v1`,
        `name: ${yamlScalar(community)}`,
        `slug: ${slug}`,
        `disclosure: "Calendriel is an open-source AI agent project from Colorado Startups."`,
        `community:`,
        `  name: ${yamlScalar(community)}`,
        `  topic: ${yamlScalar(topic)}`,
        `  time_zone: ${yamlScalar(timeZone)}`,
        `  window_days: 90`,
        `  refresh_cron: "0 */6 * * *"`,
        `geography:`,
        `  sub_regions:`,
        ...subRegions.map((r) => `    - slug: ${r.slug}\n      label: ${yamlScalar(r.label)}\n      cities: []`),
      ].join("\n");
      const parsed = parseBlueprintYaml(yaml);
      return asText({ readOnly: true, slug: parsed.slug, subRegions: parsed.geography.sub_regions, yaml });
    }
    case "discover_local_feeds": {
      const filterRegion = String(args.region ?? "").trim();
      const sources = parseSourcesYaml(await readFile(path.join(rootDir, "sources.yaml"), "utf8"));
      const matched = filterRegion ? sources.filter((s) => s.region === filterRegion) : sources;
      return asText({ count: matched.length, sources: matched });
    }
    case "preview_calendar_build": {
      const { doc } = await aggregate({
        offline: true,
        blueprintPath: path.join(rootDir, "blueprints", "calendriel.yaml"),
        sourcesPath: path.join(rootDir, "sources.yaml"),
        communityPath: path.join(rootDir, "data", "community-events.json"),
      });
      return asText({
        community: doc.community,
        topic: doc.topic,
        counts: doc.counts,
        regions: doc.regions.map((r) => r.slug),
      });
    }
    case "get_quest_status": {
      const bp = parseBlueprintYaml(await readFile(path.join(rootDir, "blueprints", "calendriel.yaml"), "utf8"));
      const sources = parseSourcesYaml(await readFile(path.join(rootDir, "sources.yaml"), "utf8"));
      const quests = [
        { id: "q1-frame", title: "Choose Topic & Region", done: Boolean(bp.community.topic && bp.geography.sub_regions.length > 0), xp: 150 },
        { id: "q2-shield", title: "Calibrate Noise Shield", done: bp.relevance.noise_shield_blocklist.length > 0, xp: 150 },
        { id: "q3-feeds", title: "Gather First-Party Feeds", done: sources.length > 0, xp: 150 },
        { id: "q4-edge", title: "Test Edge Mirror & /mcp", done: false, xp: 150 },
        { id: "q5-ai", title: "Connect AI Desktop Clients", done: false, xp: 150 },
      ];
      const earnedXp = quests.reduce((sum, q) => sum + (q.done ? q.xp : 0), 0);
      return asText({
        endowedFloorPercent: 20,
        earnedXp: Math.max(earnedXp, 150),
        totalXp: 750,
        quests,
      });
    }
    default:
      return { content: [{ type: "text", text: `unknown tool "${name}"` }], isError: true };
  }
}

export async function handleSetupJsonRpc(rawLine: string, rootDir = ROOT): Promise<string | null> {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  let req: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } });
    }
    req = parsed as Record<string, unknown>;
  } catch {
    return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
  }

  const id = req.id;
  const method = typeof req.method === "string" ? req.method : "";
  const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>;

  switch (method) {
    case "initialize":
      return JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiateProtocol(params.protocolVersion ?? SUPPORTED_PROTOCOLS[0]),
          capabilities: { tools: {} },
          serverInfo: { name: "calendriel-setup", version: "1.0.0", title: "Calendriel Local Setup" },
          instructions: "Calendriel is an open-source AI agent project from Colorado Startups. Read-only local setup assistant.",
        },
      });
    case "notifications/initialized":
    case "initialized":
    case "notifications/cancelled":
      return null;
    case "ping":
      return JSON.stringify({ jsonrpc: "2.0", id, result: {} });
    case "tools/list":
      return JSON.stringify({ jsonrpc: "2.0", id, result: { tools: SETUP_TOOLS } });
    case "tools/call": {
      const toolName = typeof params.name === "string" ? params.name : "";
      const toolArgs = (params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {}) as Record<string, unknown>;
      try {
        const result = await handleSetupTool(toolName, toolArgs, rootDir);
        return JSON.stringify({ jsonrpc: "2.0", id, result });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "setup tool execution failed";
        return JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: msg }], isError: true },
        });
      }
    }
    default:
      if (id === undefined) return null;
      return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
  }
}

async function main(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain: Promise<void> = Promise.resolve();
  rl.on("line", (line) => {
    chain = chain
      .then(async () => {
        const reply = await handleSetupJsonRpc(line);
        if (reply !== null) process.stdout.write(`${reply}\n`);
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : "stdio error";
        process.stderr.write(`calendriel-setup: ${msg}\n`);
      });
  });
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await main();
}
