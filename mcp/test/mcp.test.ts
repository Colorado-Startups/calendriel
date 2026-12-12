import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { handleSetupJsonRpc } from "../setup-server.ts";
import { createStdioHandler, loadOfflineSnapshot } from "../stdio-server.ts";

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

test("stdio-server serves offline MCP 2026-07-28 events search with annotations", async () => {
  const doc = await loadOfflineSnapshot(path.join(ROOT, "nonexistent-triggers-offline.json"));
  const handle = createStdioHandler(doc, () => new Date("2026-12-20T12:00:00.000Z"));

  const initRaw = handle(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28" } }));
  assert.ok(initRaw);
  const initJson = JSON.parse(initRaw) as { result: { protocolVersion: string; serverInfo: { name: string } } };
  assert.equal(initJson.result.protocolVersion, "2026-07-28");
  assert.equal(initJson.result.serverInfo.name, "calendriel");

  const listRaw = handle(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
  assert.ok(listRaw);
  const listJson = JSON.parse(listRaw) as {
    result: { tools: Array<{ name: string; title: string; annotations: { readOnlyHint: boolean } }> };
  };
  assert.equal(listJson.result.tools.length, 6);
  for (const t of listJson.result.tools) {
    assert.ok(t.title.length > 0);
    assert.equal(t.annotations.readOnlyHint, true);
  }
});

test("setup-server supports MCP 2026-07-28 initialize, tools/list annotations, propose_blueprint, and quest status", async () => {
  const initRaw = await handleSetupJsonRpc(
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28" } }),
    ROOT,
  );
  assert.ok(initRaw);
  const initJson = JSON.parse(initRaw) as { result: { protocolVersion: string; serverInfo: { name: string } } };
  assert.equal(initJson.result.protocolVersion, "2026-07-28");
  assert.equal(initJson.result.serverInfo.name, "calendriel-setup");

  const listRaw = await handleSetupJsonRpc(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }), ROOT);
  assert.ok(listRaw);
  const listJson = JSON.parse(listRaw) as {
    result: { tools: Array<{ name: string; title: string; annotations: { readOnlyHint: boolean } }> };
  };
  assert.equal(listJson.result.tools.length, 4);
  for (const t of listJson.result.tools) {
    assert.ok(t.title.length > 0);
    assert.equal(t.annotations.readOnlyHint, true);
  }

  const bpRaw = await handleSetupJsonRpc(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "propose_blueprint", arguments: { community: "Denver Climate: #1\nevil: true", topic: "clean tech" } },
    }),
    ROOT,
  );
  assert.ok(bpRaw);
  const bpJson = JSON.parse(bpRaw) as { result: { content: Array<{ text: string }> } };
  const bpPayload = JSON.parse(bpJson.result.content[0]?.text ?? "{}") as { slug: string; yaml: string };
  assert.match(bpPayload.yaml, /slug: denver-climate-1-evil-true/);
  assert.ok(!bpPayload.yaml.includes("\nevil: true"));

  const errRaw = await handleSetupJsonRpc(
    JSON.stringify({ jsonrpc: "2.0", id: 35, method: "tools/call", params: { name: "discover_local_feeds", arguments: {} } }),
    path.join(ROOT, "missing-root-dir"),
  );
  assert.ok(errRaw);
  const errJson = JSON.parse(errRaw) as { result: { isError: boolean } };
  assert.equal(errJson.result.isError, true);

  const questRaw = await handleSetupJsonRpc(
    JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_quest_status", arguments: {} } }),
    ROOT,
  );
  assert.ok(questRaw);
  const questJson = JSON.parse(questRaw) as { result: { content: Array<{ text: string }> } };
  const questData = JSON.parse(questJson.result.content[0]?.text ?? "{}") as { endowedFloorPercent: number; totalXp: number };
  assert.equal(questData.endowedFloorPercent, 20);
  assert.equal(questData.totalXp, 750);
});

test("server.json and plugin metadata avoid banned AI names and commercial terms", async () => {
  const files = [
    "server.json",
    ".claude-plugin/marketplace.json",
    "plugins/calendriel/.claude-plugin/plugin.json",
    "plugins/calendriel/.mcp.json",
    "plugins/calendriel/skills/calendriel/SKILL.md",
  ];
  const commercialBanned = /\b(calendriel-pro|App Store|Microsoft Store|\$99)\b/i;
  const bannedAiPattern = new RegExp(
    `\\b(${Buffer.from("Q3Vyc29yfENoYXRHUFR8T3BlbkFJfEdQVHxCYXJkfEFJIFN0dWRpb3xHcm9rfHhBSXxNZXRhIEFJ", "base64").toString("utf8")})\\b`,
    "i",
  );
  for (const rel of files) {
    const body = await readFile(path.join(ROOT, rel), "utf8");
    assert.ok(!commercialBanned.test(body) && !bannedAiPattern.test(body), `banned term in ${rel}`);
    assert.ok(!body.includes("\u2014") && !body.includes("\u2013"), `dash in ${rel}`);
  }
  const serverJson = JSON.parse(await readFile(path.join(ROOT, "server.json"), "utf8")) as {
    name: string;
    description: string;
    remotes: Array<{ url: string }>;
  };
  assert.equal(serverJson.name, "io.github.Colorado-Startups/calendriel");
  assert.ok(serverJson.description.length > 0 && serverJson.description.length <= 100);
  assert.equal(serverJson.remotes[0]?.url, "https://coloradostartups.org/mcp/calendriel");
});
