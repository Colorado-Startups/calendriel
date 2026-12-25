import { buildIcs } from "../../src/lib/ics-builder.ts";
import { buildRss } from "../../src/lib/rss-builder.ts";
import type { BuildDocument } from "../../src/lib/types.ts";
import { APP_CLIENT_JS, renderCalendarHtml } from "./html.ts";
import { handleMcpPost } from "./mcp.ts";
import { buildAiCatalog, buildServerCard } from "./server-card.ts";
import { MemoryEventStore, verifyHmacSignature, type EventStore } from "./store.ts";

export { CalendrielMirror } from "./do.ts";

export interface WorkerEnv {
  MIRROR?: {
    idFromName: (name: string) => unknown;
    get: (id: unknown) => { fetch: (input: Request | string, init?: RequestInit) => Promise<Response> };
  };
  SYNC_WEBHOOK_SECRET?: string;
  CALENDRIEL_REPO_URL?: string;
  CALENDRIEL_SLUG?: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Method, Mcp-Name, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Method, Mcp-Name",
};

const CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'";

function durableObjectStore(env: WorkerEnv | undefined, fallback: EventStore): EventStore {
  const ns = env?.MIRROR;
  if (!ns) return fallback;
  const stub = ns.get(ns.idFromName("primary"));
  return {
    async getSnapshot() {
      const res = await stub.fetch("https://do/snapshot");
      if (!res.ok) return fallback.getSnapshot();
      return (await res.json()) as BuildDocument;
    },
    async putSnapshot(doc) {
      const res = await stub.fetch("https://do/snapshot", {
        method: "PUT",
        body: JSON.stringify(doc),
      });
      if (!res.ok) throw new Error(`DO snapshot write failed: HTTP ${res.status}`);
    },
  };
}

export function createWorkerApp(
  initialBundle: BuildDocument,
  { store = new MemoryEventStore(initialBundle), now = () => new Date() }: { store?: EventStore; now?: () => Date } = {},
) {
  return {
    async fetch(request: Request, env?: WorkerEnv): Promise<Response> {
      const url = new URL(request.url);
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (url.pathname === "/app.js" && request.method === "GET") {
        return new Response(APP_CLIENT_JS, {
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=300",
          },
        });
      }

      const activeStore = durableObjectStore(env, store);

      if (url.pathname === "/api/sync" && request.method === "POST") {
        const secret = env?.SYNC_WEBHOOK_SECRET ?? "";
        const timestampHeader = request.headers.get("X-Calendriel-Timestamp");
        const signatureHeader = request.headers.get("X-Calendriel-Signature");
        if (!secret || !timestampHeader || !signatureHeader) {
          return new Response(JSON.stringify({ ok: false, error: !secret ? "sync secret not configured" : "missing signature headers" }), {
            status: 401,
            headers: { "Content-Type": "application/json; charset=utf-8" },
          });
        }
        const rawBody = await request.text();
        const sigCheck = await verifyHmacSignature({
          secret,
          timestampHeader,
          signatureHeader,
          rawBody,
          nowMs: now().getTime(),
        });
        if (!sigCheck.ok) {
          return new Response(JSON.stringify({ ok: false, error: sigCheck.reason }), {
            status: 401,
            headers: { "Content-Type": "application/json; charset=utf-8" },
          });
        }
        let nextDoc: BuildDocument;
        try {
          nextDoc = JSON.parse(rawBody) as BuildDocument;
          if (
            !nextDoc ||
            typeof nextDoc !== "object" ||
            !Array.isArray(nextDoc.events) ||
            !Array.isArray(nextDoc.regions) ||
            !nextDoc.counts ||
            typeof nextDoc.counts !== "object" ||
            Array.isArray(nextDoc.counts)
          ) {
            throw new Error("missing required snapshot fields");
          }
        } catch {
          return new Response(JSON.stringify({ ok: false, error: "invalid snapshot payload" }), {
            status: 400,
            headers: { "Content-Type": "application/json; charset=utf-8" },
          });
        }
        await activeStore.putSnapshot(nextDoc);
        return new Response(JSON.stringify({ ok: true, events: nextDoc.events.length }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      const doc = (await activeStore.getSnapshot()) ?? initialBundle;
      const events = doc.events ?? [];
      const generatedAt = doc.generatedAt ? new Date(doc.generatedAt) : new Date("2026-01-01T00:00:00.000Z");
      const slug = env?.CALENDRIEL_SLUG || "calendriel";
      const repoUrl = env?.CALENDRIEL_REPO_URL || "https://github.com/Colorado-Startups/calendriel";

      if (url.pathname === "/" && request.method === "GET") {
        return new Response(renderCalendarHtml(doc, url.origin, now().getTime()), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy": CSP_HEADER,
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      if (url.pathname === "/events.json" && request.method === "GET") {
        return new Response(JSON.stringify(doc, null, 2), {
          headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
        });
      }

      if (url.pathname === "/calendar.ics" && request.method === "GET") {
        return new Response(
          buildIcs(events, {
            now: generatedAt,
            calName: doc.community,
            timeZone: doc.timeZone,
            uidDomain: `${slug}.example.org`,
          }),
          { headers: { "Content-Type": "text/calendar; charset=utf-8", ...CORS_HEADERS } },
        );
      }

      const regionMatch = /^\/calendar\/([a-z0-9-]+)\.ics$/.exec(url.pathname);
      if (regionMatch && request.method === "GET") {
        const regionSlug = regionMatch[1] ?? "";
        const regional = events.filter((ev) => ev.region === regionSlug);
        return new Response(
          buildIcs(regional, {
            now: generatedAt,
            calName: `${doc.community} (${regionSlug})`,
            timeZone: doc.timeZone,
            uidDomain: `${slug}.example.org`,
          }),
          { headers: { "Content-Type": "text/calendar; charset=utf-8", ...CORS_HEADERS } },
        );
      }

      if (url.pathname === "/feed.xml" && request.method === "GET") {
        return new Response(
          buildRss(events, {
            now: now(),
            timeZone: doc.timeZone,
            channelTitle: doc.community,
            channelLink: url.origin,
            guidPrefix: slug,
          }),
          { headers: { "Content-Type": "application/rss+xml; charset=utf-8", ...CORS_HEADERS } },
        );
      }

      if (url.pathname === "/mcp/server-card" && request.method === "GET") {
        return new Response(
          JSON.stringify(
            buildServerCard({
              origin: url.origin,
              name: `io.github.Colorado-Startups/${slug}`,
              title: `${doc.community} (Calendriel)`,
              description: "Calendriel is an open-source AI-powered Hero Agent from Colorado Startups. Read-only community events MCP.",
            }),
          ),
          {
            headers: {
              "Content-Type": "application/mcp-server-card+json; charset=utf-8",
              "Cache-Control": "public, max-age=3600",
              ...CORS_HEADERS,
            },
          },
        );
      }

      if (url.pathname === "/.well-known/ai-catalog.json" && request.method === "GET") {
        return new Response(JSON.stringify(buildAiCatalog(url.origin, slug)), {
          headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
        });
      }

      if (url.pathname === "/mcp") {
        if (request.method === "GET") {
          if ((request.headers.get("Accept") ?? "").toLowerCase().includes("text/event-stream")) {
            return new Response("SSE stream not offered; use POST /mcp", {
              status: 405,
              headers: { Allow: "POST", "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS },
            });
          }
          return new Response(
            JSON.stringify({
              name: slug,
              title: `${doc.community} (Calendriel)`,
              transport: "streamable-http",
              mcp: `${url.origin}/mcp`,
              serverCard: `${url.origin}/mcp/server-card`,
              readOnly: true,
            }),
            { headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS } },
          );
        }
        if (request.method === "POST") {
          const res = handleMcpPost(
            await request.text(),
            doc,
            {
              origin: url.origin,
              repoUrl,
              serverName: slug,
              serverTitle: `${doc.community} (Calendriel)`,
              instructions: "Calendriel is an open-source AI-powered Hero Agent from Colorado Startups. Read-only community events.",
            },
            now,
          );
          const extra: Record<string, string> = {};
          if (res.method) extra["Mcp-Method"] = res.method;
          if (res.toolName) extra["Mcp-Name"] = res.toolName;
          if (res.body === null) {
            return new Response(null, { status: 202, headers: { ...CORS_HEADERS, ...extra } });
          }
          return new Response(res.body, {
            headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extra },
          });
        }
      }

      return new Response("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    },

    async scheduled(_event: { cron?: string }, env?: WorkerEnv, ctx?: { waitUntil?: (p: Promise<unknown>) => void }): Promise<void> {
      const run = (async () => {
        const activeStore = durableObjectStore(env, store);
        const doc = (await activeStore.getSnapshot()) ?? initialBundle;
        console.log(JSON.stringify({ heartbeat: "ok", events: doc.events?.length ?? 0 }));
      })();
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run);
      await run;
    },
  };
}
