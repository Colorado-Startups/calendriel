#!/usr/bin/env node
/**
 * src/aggregate.ts: the Calendriel harvester pipeline.
 * Reads blueprint (calendriel.yaml) + feed registry (sources.yaml) + curated events,
 * parses ICS, RSS/Atom, and JSON-LD schema.org/Event feeds fail-open, filters by
 * topic + region + Noise Shield, deduplicates, and writes dist/ outputs.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseBlueprintYaml, parseSourcesYaml } from "./lib/config.ts";
import { createGeoResolver, dedupeEvents } from "./lib/dedup.ts";
import { buildIcs } from "./lib/ics-builder.ts";
import { readFeed } from "./lib/ics-parser.ts";
import { parseJsonLdEvents } from "./lib/jsonld-parser.ts";
import { compileRelevanceFilter } from "./lib/relevance.ts";
import { buildRss } from "./lib/rss-builder.ts";
import { parseRssOrAtom, type ParsedFeedEvent } from "./lib/rss-parser.ts";
import type { BuildDocument, CalendrielBlueprint, EventRecord, EventSource } from "./lib/types.ts";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OFFLINE_NOW = new Date("2026-01-01T00:00:00.000Z");

interface CuratedInput {
  id?: string;
  title?: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  location?: string;
  url?: string;
  description?: string;
  inPerson?: boolean;
  organizer?: string;
  source_name?: string;
  category?: string;
  region?: string;
}

function recordFromParsed(ev: ParsedFeedEvent, source: EventSource): EventRecord {
  return {
    id: `${source.id}:${ev.uid}#${ev.start}`,
    title: ev.title,
    start: ev.start,
    end: ev.end,
    allDay: ev.allDay,
    startUtc: new Date(ev.startUtc).toISOString(),
    location: ev.location,
    url: ev.url || source.url,
    description: ev.description.slice(0, 1500),
    inPerson: ev.inPerson,
    organizer: source.name,
    source_name: source.name,
    category: source.default_category || "community",
    region: source.region || "statewide",
  };
}

function recordFromCommunity(ev: CuratedInput, seq: number): EventRecord {
  const start = String(ev.start ?? "");
  return {
    id: ev.id ?? `community:${seq}`,
    title: String(ev.title ?? ""),
    start,
    end: String(ev.end ?? start),
    allDay: Boolean(ev.allDay),
    startUtc: Number.isNaN(Date.parse(start)) ? undefined : new Date(start).toISOString(),
    location: String(ev.location ?? ""),
    url: String(ev.url ?? ""),
    description: String(ev.description ?? "").slice(0, 1500),
    inPerson: Boolean(ev.inPerson),
    organizer: String(ev.organizer ?? ""),
    source_name: String(ev.source_name ?? "community"),
    category: String(ev.category ?? "community"),
    region: String(ev.region ?? "statewide"),
  };
}

async function fetchFeed(source: EventSource): Promise<string | null> {
  if (!source.feed_url) return null;
  try {
    const res = await fetch(source.feed_url, {
      headers: { "user-agent": "calendriel/1.0 (open-source event aggregator)" },
      signal: AbortSignal.timeout(20_000),
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "fetch error";
    console.error(`aggregate: warn: ${source.id}: fetch failed (${msg}); skipped`);
    return null;
  }
}

export function extractEventsFromText(
  rawText: string,
  source: EventSource,
  blueprint: CalendrielBlueprint,
  window: { fromMs: number; toMs: number },
): { accepted: EventRecord[]; blockedCount: number } {
  const filter = compileRelevanceFilter(blueprint);
  const candidates: EventRecord[] = [];
  if (source.kind === "rss" || source.kind === "atom") {
    for (const item of parseRssOrAtom(rawText, window)) {
      candidates.push(recordFromParsed(item, source));
    }
  } else if (source.kind === "jsonld") {
    for (const item of parseJsonLdEvents(rawText, window)) {
      candidates.push(recordFromParsed(item, source));
    }
  } else {
    const { sources, occurrences, notes } = readFeed(rawText, {
      ...window,
      timeZone: blueprint.community.time_zone,
    });
    for (const note of notes) console.error(`aggregate: note: ${source.id}: ${note.uid}: ${note.reason}`);
    for (const occ of occurrences) {
      const src = sources[occ.sourceIndex];
      if (!src) continue;
      candidates.push({
        id: `${src.uid}#${occ.start}`,
        title: src.title,
        start: occ.start,
        end: occ.end,
        allDay: occ.allDay,
        startUtc: new Date(occ.startUtc).toISOString(),
        location: src.location ?? "",
        url: src.url ?? "",
        description: src.description.slice(0, 1500),
        inPerson: src.inPerson,
        organizer: source.name,
        source_name: source.name,
        category: source.default_category || "community",
        region: source.region || "statewide",
      });
    }
  }

  const accepted: EventRecord[] = [];
  let blockedCount = 0;
  for (const record of candidates) {
    const verdict = filter.evaluate(record, { trusted: source.trusted_org });
    if (verdict.accept) accepted.push(record);
    else blockedCount += 1;
  }
  return { accepted, blockedCount };
}

export interface AggregateOptions {
  offline?: boolean;
  now?: Date;
  blueprintPath?: string;
  sourcesPath?: string;
  communityPath?: string;
}

export async function aggregate(opts: AggregateOptions = {}): Promise<{
  doc: BuildDocument;
  events: EventRecord[];
  blueprint: CalendrielBlueprint;
  buildNow: Date;
}> {
  const offline = Boolean(opts.offline);
  const buildNow = offline ? OFFLINE_NOW : (opts.now ?? new Date());
  const bpPath = opts.blueprintPath ?? path.join(ROOT, "blueprints", "calendriel.yaml");
  const srcPath = opts.sourcesPath ?? path.join(ROOT, "sources.yaml");
  const commPath = opts.communityPath ?? path.join(ROOT, "data", "community-events.json");

  const blueprint = parseBlueprintYaml(await readFile(bpPath, "utf8"));
  const sources = parseSourcesYaml(await readFile(srcPath, "utf8"));
  const filter = compileRelevanceFilter(blueprint);
  const geo = createGeoResolver(blueprint);

  let rawCommunity: CuratedInput[] = [];
  try {
    const parsed = JSON.parse(await readFile(commPath, "utf8")) as { events?: CuratedInput[] };
    rawCommunity = parsed.events ?? [];
  } catch {
    rawCommunity = [];
  }

  const all: EventRecord[] = [];
  let blockedByNoiseShield = 0;
  rawCommunity.forEach((ev, idx) => {
    const rec = recordFromCommunity(ev, idx + 1);
    const verdict = filter.evaluate(rec, { trusted: true });
    if (verdict.accept) all.push(rec);
    else blockedByNoiseShield += 1;
  });

  const stats = { feedsRead: 0, feedsFailed: 0 };
  if (!offline) {
    const fromMs = buildNow.getTime();
    const toMs = fromMs + blueprint.community.window_days * 86_400_000;
    const window = { fromMs, toMs };
    for (const source of sources.filter((s) => Boolean(s.feed_url))) {
      const text = await fetchFeed(source);
      if (text === null) {
        stats.feedsFailed += 1;
        continue;
      }
      try {
        const res = extractEventsFromText(text, source, blueprint, window);
        all.push(...res.accepted);
        blockedByNoiseShield += res.blockedCount;
        stats.feedsRead += 1;
      } catch (err) {
        stats.feedsFailed += 1;
        const msg = err instanceof Error ? err.message : "parse error";
        console.error(`aggregate: warn: ${source.id}: unreadable feed (${msg}); skipped`);
      }
    }
  }

  for (const e of all) {
    const inferred = geo.regionOf(e.location);
    if (inferred) e.region = inferred;
  }

  const events = dedupeEvents(all.filter((e) => e.title && e.start), geo.cityOf);
  const doc: BuildDocument = {
    schema: blueprint.schema,
    generatedAt: buildNow.toISOString(),
    mode: offline ? "offline" : "live",
    community: blueprint.community.name,
    topic: blueprint.community.topic,
    timeZone: blueprint.community.time_zone,
    regions: blueprint.geography.sub_regions,
    counts: {
      events: events.length,
      sources: sources.length,
      feedsRead: stats.feedsRead,
      feedsFailed: stats.feedsFailed,
      blockedByNoiseShield,
    },
    events,
  };

  return { doc, events, blueprint, buildNow };
}

async function main(argv: string[]): Promise<void> {
  const offline = argv.includes("--offline");
  const { doc, events, blueprint, buildNow } = await aggregate({ offline });
  const dist = path.join(ROOT, "dist");
  await mkdir(path.join(dist, "calendars"), { recursive: true });
  await writeFile(path.join(dist, "events.json"), `${JSON.stringify(doc, null, 2)}\n`);
  await writeFile(
    path.join(dist, "calendar.ics"),
    buildIcs(events, {
      now: buildNow,
      calName: blueprint.community.name,
      timeZone: blueprint.community.time_zone,
      uidDomain: `${blueprint.slug}.example.org`,
    }),
  );
  await writeFile(
    path.join(dist, "feed.xml"),
    buildRss(events, {
      now: buildNow,
      timeZone: blueprint.community.time_zone,
      channelTitle: blueprint.community.name,
      channelLink: blueprint.community.site_url ?? "https://example.org/calendar",
      guidPrefix: blueprint.slug,
    }),
  );
  for (const sub of blueprint.geography.sub_regions) {
    const regional = events.filter((e) => e.region === sub.slug);
    await writeFile(
      path.join(dist, "calendars", `${sub.slug}.ics`),
      buildIcs(regional, {
        now: buildNow,
        calName: `${blueprint.community.name} (${sub.label})`,
        timeZone: blueprint.community.time_zone,
        uidDomain: `${blueprint.slug}.example.org`,
      }),
    );
  }
  console.log(
    `aggregate: ${doc.mode}: ${doc.counts.events} events from ${doc.counts.sources} sources` +
      (offline ? "" : ` (${doc.counts.feedsRead} feeds read, ${doc.counts.feedsFailed} failed)`),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`aggregate: failed: ${msg}`);
    process.exit(1);
  });
}
