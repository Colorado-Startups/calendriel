import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { aggregate, extractEventsFromText } from "../aggregate.ts";
import { parseBlueprintYaml, parseSourcesYaml } from "../lib/config.ts";
import { createGeoResolver, dedupeEvents, normalizeTitle } from "../lib/dedup.ts";
import { buildIcs, foldLine, validUrl } from "../lib/ics-builder.ts";
import { parseCalendar, readFeed } from "../lib/ics-parser.ts";
import { parseJsonLdEvents } from "../lib/jsonld-parser.ts";
import { compileRelevanceFilter } from "../lib/relevance.ts";
import { buildRss, isExpired } from "../lib/rss-builder.ts";
import { parseRssOrAtom } from "../lib/rss-parser.ts";
import type { EventRecord, EventSource } from "../lib/types.ts";

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

async function loadBlueprint() {
  return parseBlueprintYaml(await readFile(path.join(ROOT, "blueprints", "calendriel.yaml"), "utf8"));
}

test("config: parses blueprints/calendriel.yaml and sources.yaml cleanly", async () => {
  const bp = await loadBlueprint();
  assert.equal(bp.slug, "calendriel");
  assert.equal(bp.community.time_zone, "America/Denver");
  assert.ok(bp.relevance.topic_signals.includes("startup"));
  assert.ok(bp.relevance.noise_shield_blocklist.includes("yoga"));

  const sources = parseSourcesYaml(await readFile(path.join(ROOT, "sources.yaml"), "utf8"));
  assert.ok(sources.length >= 2);
  assert.equal(sources[0]?.trusted_org, true);
});

test("relevance: Noise Shield blocks spam even on trusted feeds and adapts to custom blueprints", async () => {
  const bp = await loadBlueprint();
  const filter = compileRelevanceFilter(bp);

  assert.equal(filter.evaluate({ title: "Yoga for Founders", location: "Denver, CO" }, { trusted: true }).accept, false);
  assert.equal(filter.evaluate({ title: "Speed Dating Night", location: "Boulder, CO" }, { trusted: true }).accept, false);
  assert.equal(filter.evaluate({ title: "Startup Pitch Night", location: "Denver, CO 80202" }).accept, true);
  assert.equal(filter.evaluate({ title: "Startup Pitch Night", location: "New York, NY" }).accept, false);

  const roboticsBp = parseBlueprintYaml(`
schema: colorado-startups.calendriel/v1
community:
  name: Austin Robotics
  topic: Robotics & Hardware
  time_zone: America/Chicago
geography:
  places: [austin, round rock]
  zip_ranges:
    - min: 78701
      max: 78799
  out_of_region_terms: [boston]
relevance:
  topic_signals: [robotics, hardware, drone]
  noise_shield_blocklist: [yoga, bingo]
`);
  const robFilter = compileRelevanceFilter(roboticsBp);
  assert.equal(robFilter.evaluate({ title: "Austin Drone Hardware Jam", location: "Austin, TX 78701" }).accept, true);
  assert.equal(robFilter.evaluate({ title: "Austin Pottery & Yoga", location: "Austin, TX" }).accept, false);
  assert.equal(robFilter.evaluate({ title: "Boston Robotics Demo", location: "Boston, MA" }).accept, false);
});

test("ics-parser: expands weekly RRULE with RDATE and EXDATE accurately", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:coffee-1",
    "DTSTART;TZID=America/Denver:20261201T083000",
    "DURATION:PT1H",
    "RRULE:FREQ=WEEKLY;COUNT=3",
    "RDATE;TZID=America/Denver:20261203T083000",
    "EXDATE;TZID=America/Denver:20261208T083000",
    "SUMMARY:Boulder Open Coffee",
    "LOCATION:Boulder, CO 80302",
    "URL:https://example.org/coffee",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const { occurrences, notes } = readFeed(ics, {
    fromMs: Date.parse("2026-11-30T00:00:00Z"),
    toMs: Date.parse("2026-12-31T00:00:00Z"),
    timeZone: "America/Denver",
  });
  assert.equal(notes.length, 0);
  assert.equal(occurrences.length, 3);
});

test("rss-parser and jsonld-parser extract multi-format events and pass relevance filter", async () => {
  const bp = await loadBlueprint();
  const window = {
    fromMs: Date.parse("2026-12-01T00:00:00Z"),
    toMs: Date.parse("2026-12-31T23:59:59Z"),
  };

  const rssXml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item><title>Denver Developer AI Meetup</title><link>https://example.org/ai</link><pubDate>Thu, 10 Dec 2026 18:00:00 -0700</pubDate><description>AI coding night in Denver, CO</description></item>
    <item><title>Bingo Night</title><link>https://example.org/bingo</link><pubDate>Thu, 10 Dec 2026 19:00:00 -0700</pubDate><description>Denver, CO</description></item>
  </channel></rss>`;
  assert.equal(parseRssOrAtom(rssXml, window).length, 2);

  const rssSource: EventSource = {
    id: "rss-test",
    name: "Test RSS",
    kind: "rss",
    url: "https://example.org/rss",
    region: "metro-core",
    trusted_org: false,
    default_category: "tech",
  };
  const rssFiltered = extractEventsFromText(rssXml, rssSource, bp, window);
  assert.equal(rssFiltered.accepted.length, 1);
  assert.equal(rssFiltered.blockedCount, 1);

  const html = `<html><head><script type="application/ld+json">${JSON.stringify([
    {
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Boulder Founder Hackathon",
      startDate: "2026-12-19",
      url: "https://example.org/hack",
      location: { "@type": "Place", name: "Galvanize", address: { addressLocality: "Boulder", addressRegion: "CO" } },
    },
    {
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Cancelled Boulder Pitch",
      eventStatus: "https://schema.org/EventCancelled",
      startDate: "2026-12-20T18:00:00-07:00",
      location: { "@type": "Place", name: "Boulder, CO" },
    },
  ])}</script></head></html>`;
  const jsonLdSource: EventSource = {
    id: "ld-test",
    name: "Test Web",
    kind: "jsonld",
    url: "https://example.org/hack",
    region: "metro-core",
    trusted_org: false,
    default_category: "hackathon",
  };
  assert.equal(parseJsonLdEvents(html, window).length, 1);
  const ldFiltered = extractEventsFromText(html, jsonLdSource, bp, window);
  assert.equal(ldFiltered.accepted.length, 1);
  assert.equal(ldFiltered.accepted[0]?.inPerson, true);
});

test("dedup: merges cross-feed duplicates and distinguishes different cities", async () => {
  const bp = await loadBlueprint();
  const geo = createGeoResolver(bp);
  assert.equal(normalizeTitle("Denver's AI Demo Night!"), "denvers ai demo night");

  const base: EventRecord = {
    id: "1",
    title: "AI Demo Night",
    start: "2026-12-15T18:00:00-07:00",
    end: "2026-12-15T20:00:00-07:00",
    allDay: false,
    location: "Denver, CO",
    url: "https://meetup.com/co-ai",
    description: "Short",
    inPerson: true,
    organizer: "CO AI",
    source_name: "Meetup",
    category: "demo",
    region: "metro-core",
  };
  const dup: EventRecord = {
    ...base,
    id: "2",
    start: "2026-12-15T18:15:00-07:00",
    url: "https://www.meetup.com/co-ai/events/12345/",
    description: "Longer description with full agenda",
    source_name: "Luma",
  };
  const merged = dedupeEvents([base, dup], geo.cityOf);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0]?.merged_sources, ["Luma", "Meetup"]);
  assert.equal(merged[0]?.description, "Longer description with full agenda");

  const boulderCopy: EventRecord = { ...base, id: "3", location: "Boulder, CO" };
  assert.equal(dedupeEvents([base, boulderCopy], geo.cityOf).length, 2);
});

test("ics-builder & rss-builder emit valid RFC 5545 and expire past events cleanly", () => {
  const folded = foldLine("DESCRIPTION:" + "a".repeat(120));
  for (const seg of folded.split("\r\n")) {
    assert.ok(new TextEncoder().encode(seg).length <= 75);
  }
  assert.equal(validUrl("javascript:alert(1)"), "");
  assert.equal(validUrl("https://example.org/events"), "https://example.org/events");

  const ev: EventRecord = {
    id: "ev-1",
    title: "Founder Pitch, Live",
    start: "2026-12-20T18:00:00-07:00",
    end: "2026-12-20T20:00:00-07:00",
    allDay: false,
    location: "Denver, CO",
    url: "https://example.org/pitch",
    description: "Pitch night",
    inPerson: true,
    organizer: "Builders",
    source_name: "Example",
    category: "pitch",
    region: "metro-core",
  };
  const ics = buildIcs([ev], { now: new Date("2026-12-01T00:00:00Z") });
  assert.equal(parseCalendar(ics).events.length, 1);
  assert.equal(isExpired(ev, Date.parse("2026-12-21T05:00:00Z")), true);
  assert.equal(isExpired(ev, Date.parse("2026-12-20T19:00:00-07:00")), false);

  const rss = buildRss([ev], { now: new Date("2026-12-10T00:00:00Z") });
  assert.match(rss, /<rss version="2\.0">/);
  assert.match(rss, /Founder Pitch, Live/);
});

test("offline aggregate build produces deterministic BuildDocument", async () => {
  const { doc, events } = await aggregate({ offline: true });
  assert.equal(doc.mode, "offline");
  assert.equal(doc.generatedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(events.length, 3);
});
