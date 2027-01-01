import { DUAL_SPEC_PROTOCOL_VERSIONS, LATEST_PROTOCOL_VERSION } from "@colorado-startups/character-kit/worker";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { emitWorker } from "../../scripts/emit-worker.ts";
import type { BuildDocument } from "../../src/lib/types.ts";
import { CalendrielMirror } from "../src/do.ts";
import { createWorkerApp } from "../src/index.ts";
import { SUPPORTED_PROTOCOLS } from "../src/mcp.ts";
import { MemoryEventStore, type EventStore } from "../src/store.ts";

const SAMPLE_DOC: BuildDocument = {
  schema: "colorado-startups.calendriel/v1",
  generatedAt: "2026-12-01T00:00:00.000Z",
  mode: "offline",
  community: "Example Local Builders",
  topic: "Startups & Tech",
  timeZone: "America/Denver",
  regions: [
    { slug: "metro-core", label: "Metro Core", cities: ["denver", "boulder"] },
    { slug: "statewide", label: "Statewide", cities: [] },
  ],
  counts: { events: 2, sources: 2, feedsRead: 2, feedsFailed: 0, blockedByNoiseShield: 4 },
  events: [
    {
      id: "ev-past",
      title: "Expired Demo Night",
      start: "2026-12-05T18:00:00-07:00",
      end: "2026-12-05T20:00:00-07:00",
      allDay: false,
      startUtc: "2026-12-06T01:00:00.000Z",
      location: "Denver, CO",
      url: "https://example.org/past",
      description: "Past event",
      inPerson: true,
      organizer: "Builders",
      source_name: "Meetup",
      category: "demo",
      region: "metro-core",
    },
    {
      id: "ev-live",
      title: "Boulder AI Founders Coffee",
      start: "2026-12-22T08:30:00-07:00",
      end: "2026-12-22T09:30:00-07:00",
      allDay: false,
      startUtc: "2026-12-22T15:30:00.000Z",
      location: "Boulder, CO 80302",
      url: "https://example.org/coffee",
      description: "Startup founder coffee",
      inPerson: true,
      organizer: "Builders",
      source_name: "Luma",
      category: "coffee",
      region: "metro-core",
    },
    {
      id: "ev-xss",
      title: "Statewide Pitch Q&A",
      start: "2026-12-24T12:00:00-07:00",
      end: "2026-12-24T13:00:00-07:00",
      allDay: false,
      startUtc: "2026-12-24T19:00:00.000Z",
      location: "Online",
      url: "javascript:alert(1)",
      description: "Online Q&A",
      inPerson: false,
      organizer: "Builders",
      source_name: "RSS",
      category: "pitch",
      region: "statewide",
    },
  ],
};

test("worker serves light-only Brand Navy calendar, <15 KB client JS, strict CSP, and regional ICS", async () => {
  const fixedNow = () => new Date("2026-12-20T12:00:00.000Z");
  const app = createWorkerApp(SAMPLE_DOC, { now: fixedNow });

  const htmlRes = await app.fetch(new Request("https://cal.example.org/"));
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  const html = await htmlRes.text();
  assert.match(html, /#001970/);
  assert.match(html, /data-cal-system="holocene"/);
  assert.match(html, /Holocene Earth/);
  assert.match(html, /Roman Empire/);
  assert.match(html, /Constellation Fog Map/);
  assert.match(html, /\.ev-row\[hidden\]\{display:none\}/);
  assert.ok(!html.includes("Expired Demo Night"));
  assert.ok(html.includes("Boulder AI Founders Coffee"));
  assert.ok(!html.includes("javascript:alert(1)"));
  assert.ok(html.includes("Decena 2, 11726"));

  const jsRes = await app.fetch(new Request("https://cal.example.org/app.js"));
  assert.equal(jsRes.status, 200);
  const jsText = await jsRes.text();
  assert.ok(Buffer.byteLength(jsText, "utf8") < 15 * 1024);

  const regionalRes = await app.fetch(new Request("https://cal.example.org/calendar/metro-core.ics"));
  assert.equal(regionalRes.status, 200);
  const regionalIcs = await regionalRes.text();
  assert.match(regionalIcs, /Boulder AI Founders Coffee/);
  assert.ok(!regionalIcs.includes("Statewide Pitch Q&A"));
});

test("worker serves MCP 2026-07-28 with tool titles & readOnlyHint annotations, SEP-2127 card, and ai-catalog", async () => {
  const fixedNow = () => new Date("2026-12-20T12:00:00.000Z");
  const app = createWorkerApp(SAMPLE_DOC, { now: fixedNow });

  const init = await app.fetch(
    new Request("https://cal.example.org/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28" } }),
    }),
  );
  assert.equal(init.status, 200);
  assert.equal(init.headers.get("Mcp-Method"), "initialize");
  const initJson = (await init.json()) as { result: { protocolVersion: string; instructions: string } };
  assert.equal(initJson.result.protocolVersion, "2026-07-28");
  assert.match(initJson.result.instructions, /open-source AI-powered Hero Agent/i);

  const list = await app.fetch(
    new Request("https://cal.example.org/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    }),
  );
  const listJson = (await list.json()) as {
    result: { tools: Array<{ name: string; title: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }> };
  };
  assert.equal(listJson.result.tools.length, 6);
  for (const t of listJson.result.tools) {
    assert.ok(t.title.length > 0);
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.destructiveHint, false);
  }

  const preflight = await app.fetch(new Request("https://cal.example.org/mcp", { method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /MCP-Protocol-Version/);

  const sseRes = await app.fetch(
    new Request("https://cal.example.org/mcp", { headers: { Accept: "text/event-stream" } }),
  );
  assert.equal(sseRes.status, 405);

  const searchRes = await app.fetch(
    new Request("https://cal.example.org/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 25,
        method: "tools/call",
        params: { name: "search_events", arguments: { query: "Builders" } },
      }),
    }),
  );
  const searchPayload = JSON.parse(((await searchRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]?.text ?? "{}") as {
    events: Array<{ id: string }>;
  };
  assert.ok(!searchPayload.events.some((e) => e.id === "ev-past"));
  assert.ok(searchPayload.events.some((e) => e.id === "ev-live"));

  const issueHelp = await app.fetch(
    new Request("https://cal.example.org/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "suggest_source_issue",
          arguments: { name: "Boulder AI", feedUrl: "https://example.org/feed.xml", kind: "rss", region: "metro-core" },
        },
      }),
    }),
  );
  assert.equal(issueHelp.headers.get("Mcp-Name"), "suggest_source_issue");
  const issueJson = (await issueHelp.json()) as { result: { content: Array<{ text: string }> } };
  const payload = JSON.parse(issueJson.result.content[0]?.text ?? "{}") as { readOnly: boolean; issueUrl: string; yamlSnippet: string };
  assert.equal(payload.readOnly, true);
  assert.match(payload.yamlSnippet, /kind: rss/);
  assert.match(payload.issueUrl, /template=add-source\.yml/);

  const card = await app.fetch(new Request("https://cal.example.org/mcp/server-card"));
  assert.equal(card.status, 200);
  const cardJson = (await card.json()) as Record<string, unknown>;
  assert.equal(cardJson.tools, undefined);
  assert.match(String(cardJson.$schema), /server-card\.schema\.json/);

  const catalog = await app.fetch(new Request("https://cal.example.org/.well-known/ai-catalog.json"));
  assert.equal(catalog.status, 200);

  assert.deepEqual([...SUPPORTED_PROTOCOLS], [...DUAL_SPEC_PROTOCOL_VERSIONS]);
  assert.equal(SUPPORTED_PROTOCOLS[0], LATEST_PROTOCOL_VERSION);
});

test("POST /api/sync enforces HMAC-SHA256 + replay window and persists to DO store", async () => {
  const fixedMs = Date.parse("2026-12-20T12:00:00.000Z");
  const store = new MemoryEventStore(SAMPLE_DOC);
  const app = createWorkerApp(SAMPLE_DOC, { store, now: () => new Date(fixedMs) });
  const secret = "test-sync-secret-32bytes-minimum";

  const nextDoc: BuildDocument = {
    ...SAMPLE_DOC,
    generatedAt: "2026-12-20T12:00:00.000Z",
    events: [SAMPLE_DOC.events[1]!],
    counts: { ...SAMPLE_DOC.counts, events: 1 },
  };
  const body = JSON.stringify(nextDoc);
  const ts = String(Math.floor(fixedMs / 1000));
  const sig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");

  const badSig = await app.fetch(
    new Request("https://cal.example.org/api/sync", {
      method: "POST",
      headers: { "X-Calendriel-Timestamp": ts, "X-Calendriel-Signature": "sha256=deadbeef" },
      body,
    }),
    { SYNC_WEBHOOK_SECRET: secret },
  );
  assert.equal(badSig.status, 401);

  const staleTs = String(Math.floor(fixedMs / 1000) - 900);
  const staleSig = createHmac("sha256", secret).update(`${staleTs}.${body}`).digest("hex");
  const staleRes = await app.fetch(
    new Request("https://cal.example.org/api/sync", {
      method: "POST",
      headers: { "X-Calendriel-Timestamp": staleTs, "X-Calendriel-Signature": `sha256=${staleSig}` },
      body,
    }),
    { SYNC_WEBHOOK_SECRET: secret },
  );
  assert.equal(staleRes.status, 401);

  const okRes = await app.fetch(
    new Request("https://cal.example.org/api/sync", {
      method: "POST",
      headers: { "X-Calendriel-Timestamp": ts, "X-Calendriel-Signature": `sha256=${sig}` },
      body,
    }),
    { SYNC_WEBHOOK_SECRET: secret },
  );
  assert.equal(okRes.status, 200);
  assert.equal((await store.getSnapshot())?.events.length, 1);

  // Verify CalendrielMirror SQLite DO class roundtrip
  let savedPayload = "";
  const mockDo = new CalendrielMirror({
    storage: {
      sql: {
        exec<T extends Record<string, unknown>>(q: string, ...args: unknown[]): Iterable<T> {
          if (q.startsWith("INSERT")) savedPayload = String(args[0] ?? "");
          if (q.startsWith("SELECT") && savedPayload) return [{ payload: savedPayload } as unknown as T];
          return [];
        },
      },
    },
  });
  const putRes = await mockDo.fetch(new Request("https://do/snapshot", { method: "PUT", body }));
  assert.equal(putRes.status, 200);
  const badJsonRes = await mockDo.fetch(new Request("https://do/snapshot", { method: "PUT", body: "{not-json" }));
  assert.equal(badJsonRes.status, 400);
  const getRes = await mockDo.fetch(new Request("https://do/snapshot"));
  assert.equal(getRes.status, 200);
  assert.equal(((await getRes.json()) as BuildDocument).events.length, 1);

  // Reject signed payload missing regions/counts and skip DO reads on /app.js and unauthorized /api/sync
  let getSnapshotCalls = 0;
  const spyStore: EventStore = {
    async getSnapshot() {
      getSnapshotCalls += 1;
      return SAMPLE_DOC;
    },
    async putSnapshot() {},
  };
  const spyApp = createWorkerApp(SAMPLE_DOC, { store: spyStore, now: () => new Date(fixedMs) });
  await spyApp.fetch(new Request("https://cal.example.org/app.js"));
  await spyApp.fetch(new Request("https://cal.example.org/api/sync", { method: "POST", body: "{}" }));
  assert.equal(getSnapshotCalls, 0);

  const partialBody = JSON.stringify({ ...SAMPLE_DOC, regions: undefined });
  const partialSig = createHmac("sha256", secret).update(`${ts}.${partialBody}`).digest("hex");
  const partialRes = await spyApp.fetch(
    new Request("https://cal.example.org/api/sync", {
      method: "POST",
      headers: { "X-Calendriel-Timestamp": ts, "X-Calendriel-Signature": `sha256=${partialSig}` },
      body: partialBody,
    }),
    { SYNC_WEBHOOK_SECRET: secret },
  );
  assert.equal(partialRes.status, 400);
});

test("emit-worker builds standalone dist/worker.mjs that imports and serves cleanly", async () => {
  const outPath = await emitWorker();
  const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
  assert.ok(outPath.startsWith(root));
  const mod = (await import(pathToFileURL(outPath).href)) as {
    default: { fetch: (req: Request) => Promise<Response>; scheduled: (ev: { cron?: string }) => Promise<void> };
    CalendrielMirror: unknown;
  };
  assert.equal(typeof mod.CalendrielMirror, "function");
  const res = await mod.default.fetch(new Request("https://emitted.example.org/mcp"));
  assert.equal(res.status, 200);
  const meta = (await res.json()) as { readOnly: boolean; transport: string };
  assert.equal(meta.readOnly, true);
  assert.equal(meta.transport, "streamable-http");

  const initRes = await mod.default.fetch(
    new Request("https://emitted.example.org/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: LATEST_PROTOCOL_VERSION },
      }),
    }),
  );
  assert.equal(initRes.status, 200);
  const initJson = (await initRes.json()) as { result: { protocolVersion: string } };
  assert.equal(initJson.result.protocolVersion, LATEST_PROTOCOL_VERSION);

  for (const params of [{}, { protocolVersion: "2020-01-01" }]) {
    const fallbackRes = await mod.default.fetch(
      new Request("https://emitted.example.org/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize", params }),
      }),
    );
    assert.equal(fallbackRes.status, 200);
    const fallbackJson = (await fallbackRes.json()) as { result: { protocolVersion: string } };
    assert.equal(fallbackJson.result.protocolVersion, LATEST_PROTOCOL_VERSION);
  }
});
