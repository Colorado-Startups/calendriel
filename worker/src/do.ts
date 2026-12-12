import type { BuildDocument } from "../../src/lib/types.ts";

export interface SqlStorageLike {
  exec: <T extends Record<string, unknown>>(query: string, ...bindings: unknown[]) => Iterable<T>;
}

export interface DurableObjectStateLike {
  storage: {
    sql: SqlStorageLike;
  };
}

export class CalendrielMirror {
  private readonly sql: SqlStorageLike;
  private initialized = false;

  constructor(state: DurableObjectStateLike) {
    this.sql = state.storage.sql;
  }

  private ensureSchema(): void {
    if (this.initialized) return;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL, updated_at TEXT NOT NULL)",
    );
    this.initialized = true;
  }

  async fetch(request: Request): Promise<Response> {
    this.ensureSchema();
    const url = new URL(request.url);
    if (url.pathname === "/snapshot" && request.method === "GET") {
      for (const row of this.sql.exec<{ payload: string }>("SELECT payload FROM snapshots WHERE id = 1")) {
        return new Response(row.payload, {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      return new Response("null", { status: 404 });
    }

    if (url.pathname === "/snapshot" && request.method === "PUT") {
      const payload = await request.text();
      let doc: BuildDocument;
      try {
        doc = JSON.parse(payload) as BuildDocument;
      } catch {
        return new Response("invalid snapshot", { status: 400 });
      }
      if (
        !doc ||
        typeof doc !== "object" ||
        !Array.isArray(doc.events) ||
        !Array.isArray(doc.regions) ||
        !doc.counts ||
        typeof doc.counts !== "object" ||
        Array.isArray(doc.counts)
      ) {
        return new Response("invalid snapshot", { status: 400 });
      }
      const now = new Date().toISOString();
      this.sql.exec(
        "INSERT INTO snapshots (id, payload, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
        payload,
        now,
      );
      return new Response(JSON.stringify({ ok: true, updatedAt: now, events: doc.events.length }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    return new Response("Not Found", { status: 404 });
  }
}
