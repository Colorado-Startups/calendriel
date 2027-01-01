import { DUAL_SPEC_PROTOCOL_VERSIONS, LATEST_PROTOCOL_VERSION } from "@colorado-startups/character-kit/worker";
import { safeHoloceneLabel } from "../../src/lib/holocene-earth.ts";
import { validUrl } from "../../src/lib/ics-builder.ts";
import { endMsOf, isExpired } from "../../src/lib/rss-builder.ts";
import type { BuildDocument, EventRecord } from "../../src/lib/types.ts";

export const SUPPORTED_PROTOCOLS = DUAL_SPEC_PROTOCOL_VERSIONS;

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  annotations: ToolAnnotations;
  inputSchema: Record<string, unknown>;
}

const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const TOOLS: McpToolDefinition[] = [
  {
    name: "search_events",
    title: "Search Community Events",
    description: "Search upcoming events by topic, city, organizer, or category.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords to match in title, location, organizer, description, or category" },
        limit: { type: "number", description: "Max results (1 to 25, default 10)" },
      },
      required: ["query"],
    },
  },
  {
    name: "this_week",
    title: "Events This Week",
    description: "List events happening in the next 7 days.",
    annotations: READ_ONLY,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "events_by_region",
    title: "Events by Region",
    description: "Filter events by a configured community region slug.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        region: { type: "string", description: "Region slug (for example statewide or metro-core)" },
      },
      required: ["region"],
    },
  },
  {
    name: "calendar_subscribe_links",
    title: "Calendar Subscribe Links",
    description: "Return one-click Google, Apple, Outlook, and RFC 5545 ICS subscribe links.",
    annotations: READ_ONLY,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "event_details",
    title: "Event Details",
    description: "Fetch the full record for one event by its exact id.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Exact event id from a search result" } },
      required: ["id"],
    },
  },
  {
    name: "suggest_source_issue",
    title: "Suggest Feed or Event Issue",
    description: "Read-only helper returning a validated sources.yaml snippet and prefilled GitHub issue link (never submits forms).",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Organizer name" },
        feedUrl: { type: "string", description: "Public https:// ICS, RSS, or web URL" },
        kind: { type: "string", enum: ["ics", "rss", "atom", "jsonld", "web"], description: "Feed format (ics, rss, atom, jsonld, or web)" },
        region: { type: "string", description: "Target region slug" },
      },
      required: ["name", "feedUrl"],
    },
  },
];

export function negotiateProtocol(requested: unknown): string {
  return typeof requested === "string" && SUPPORTED_PROTOCOLS.includes(requested)
    ? requested
    : LATEST_PROTOCOL_VERSION;
}

export function subscribeLinksFor(icsUrl: string, calName: string): Record<string, string> {
  const webcalUrl = icsUrl.replace(/^https?:\/\//i, "webcal://");
  const encodedName = encodeURIComponent(calName);
  return {
    google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcalUrl)}`,
    apple: webcalUrl,
    outlook: `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(webcalUrl)}&name=${encodedName}`,
    outlook365: `https://outlook.office.com/calendar/0/addfromweb?url=${encodeURIComponent(webcalUrl)}&name=${encodedName}`,
    ics: icsUrl,
  };
}

function summaryOf(e: EventRecord): Record<string, unknown> {
  return {
    id: e.id,
    title: e.title,
    start: e.start,
    holoceneDate: safeHoloceneLabel(e.start),
    end: e.end,
    location: e.location,
    url: e.url,
    organizer: e.organizer,
    region: e.region,
    category: e.category,
    inPerson: e.inPerson,
  };
}

const asText = (obj: unknown): { content: Array<{ type: "text"; text: string }> } => ({
  content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
});

export function answerTool(
  name: string | undefined,
  args: Record<string, unknown>,
  doc: BuildDocument,
  meta: { origin: string; repoUrl: string },
  now: () => Date,
): { content: Array<{ type: "text"; text: string }>; isError?: boolean } {
  const events = doc.events;
  const tz = doc.timeZone || "America/Denver";
  switch (name) {
    case "search_events": {
      const q = String(args.query ?? "").toLowerCase().trim();
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 25);
      const nowMs = now().getTime();
      const hits = events
        .filter((e) => !isExpired(e, nowMs, tz))
        .filter((e) =>
          [e.title, e.location, e.organizer, e.description, e.category].some((f) => String(f ?? "").toLowerCase().includes(q)),
        )
        .slice(0, limit);
      return asText({ community: doc.community, generatedAt: doc.generatedAt, count: hits.length, events: hits.map(summaryOf) });
    }
    case "this_week": {
      const nowMs = now().getTime();
      const weekMs = nowMs + 7 * 86_400_000;
      const hits = events.filter((e) => {
        const startMs = Date.parse(e.startUtc ?? e.start ?? "");
        if (Number.isNaN(startMs) || startMs > weekMs) return false;
        const endMs = endMsOf(e, tz);
        return endMs === null || endMs >= nowMs;
      });
      return asText({ community: doc.community, generatedAt: doc.generatedAt, count: hits.length, events: hits.map(summaryOf) });
    }
    case "events_by_region": {
      const region = String(args.region ?? "").trim();
      const validSlugs = new Set(doc.regions.map((r) => r.slug));
      if (validSlugs.size > 0 && !validSlugs.has(region)) {
        return asText(`unknown region "${region}"; use one of ${[...validSlugs].join(", ")}`);
      }
      const hits = events.filter((e) => e.region === region);
      return asText({ community: doc.community, region, count: hits.length, events: hits.map(summaryOf) });
    }
    case "calendar_subscribe_links":
      return asText({
        links: subscribeLinksFor(`${meta.origin}/calendar.ics`, doc.community),
        note: "RFC 5545 calendar refreshes every 6 hours.",
      });
    case "event_details": {
      const hit = events.find((e) => e.id === args.id);
      return hit ? asText(hit) : asText(`no event with id "${String(args.id ?? "")}"; search first and copy id exactly`);
    }
    case "suggest_source_issue": {
      const orgName = String(args.name ?? "").trim();
      const feedUrl = validUrl(String(args.feedUrl ?? ""));
      const rawKind = String(args.kind ?? "ics").trim().toLowerCase();
      const allowedKinds = new Set(["ics", "rss", "atom", "jsonld", "web"]);
      if (!allowedKinds.has(rawKind)) {
        return { content: [{ type: "text", text: "kind must be ics, rss, atom, jsonld, or web" }], isError: true };
      }
      const region = String(args.region ?? "statewide").trim();
      if (!orgName || !feedUrl) {
        return { content: [{ type: "text", text: "name and a valid http(s) feedUrl are required" }], isError: true };
      }
      const slug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const yamlSnippet = `- id: ${slug}\n  name: ${orgName}\n  kind: ${rawKind}\n  url: ${feedUrl}\n  feed_url: ${feedUrl}\n  region: ${region}\n  trusted_org: false\n  default_category: community`;
      const issueUrl = `${meta.repoUrl}/issues/new?template=add-source.yml&name=${encodeURIComponent(orgName)}&feed_url=${encodeURIComponent(feedUrl)}&region=${encodeURIComponent(region)}`;
      return asText({
        readOnly: true,
        yamlSnippet,
        issueUrl,
        note: "Review the snippet and open the GitHub issue URL manually; Calendriel never submits forms automatically.",
      });
    }
    default:
      return { content: [{ type: "text", text: `unknown tool "${String(name ?? "")}"` }], isError: true };
  }
}

export function handleMcpPost(
  rawBody: string,
  doc: BuildDocument,
  meta: { origin: string; repoUrl: string; serverName: string; serverTitle: string; instructions: string },
  now: () => Date,
): { body: string | null; method?: string; toolName?: string } {
  let req: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } }) };
    }
    req = parsed as Record<string, unknown>;
  } catch {
    return { body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) };
  }

  const id = req.id;
  const method = typeof req.method === "string" ? req.method : "";
  const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>;

  switch (method) {
    case "initialize":
      return {
        method,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: negotiateProtocol(params.protocolVersion),
            capabilities: { tools: {} },
            serverInfo: { name: meta.serverName, version: "1.0.0", title: meta.serverTitle },
            instructions: meta.instructions,
          },
        }),
      };
    case "notifications/initialized":
    case "initialized":
    case "notifications/cancelled":
      return { method, body: null };
    case "ping":
      return { method, body: JSON.stringify({ jsonrpc: "2.0", id, result: {} }) };
    case "tools/list":
      return { method, body: JSON.stringify({ jsonrpc: "2.0", id, result: { tools: TOOLS } }) };
    case "tools/call": {
      const toolName = typeof params.name === "string" ? params.name : "";
      const toolArgs = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
      return {
        method,
        toolName,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: answerTool(toolName, toolArgs, doc, meta, now),
        }),
      };
    }
    default:
      if (id === undefined) return { method, body: null };
      return {
        method,
        body: JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } }),
      };
  }
}
