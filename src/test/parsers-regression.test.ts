import assert from "node:assert/strict";
import test from "node:test";
import { cleanUrl, readFeed } from "../lib/ics-parser.ts";
import { parseJsonLdEvents } from "../lib/jsonld-parser.ts";
import { parseRssOrAtom } from "../lib/rss-parser.ts";

test("ics-parser regression: handles multi-day all-day, America/Denver DST, and malformed URLs", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:multi-day-all-day",
    "DTSTART;VALUE=DATE:20260307",
    "DTEND;VALUE=DATE:20260310",
    "SUMMARY:Colorado Tech Summit",
    "LOCATION:Boulder, CO",
    "URL:javascript:alert(1)",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:dst-spring",
    "DTSTART;TZID=America/Denver:20260308T090000",
    "DURATION:PT1H",
    "SUMMARY:Spring Forward Coffee",
    "URL:not-a-valid-url",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:dst-fall",
    "DTSTART;TZID=America/Denver:20261101T090000",
    "DURATION:PT1H",
    "SUMMARY:Fall Back Sync",
    "URL:https://coloradostartups.org/events/",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const { sources, occurrences, notes } = readFeed(ics, {
    fromMs: Date.parse("2026-03-01T00:00:00Z"),
    toMs: Date.parse("2026-11-10T00:00:00Z"),
    timeZone: "America/Denver",
  });

  assert.equal(notes.length, 0);
  assert.equal(occurrences.length, 3);

  const multiDay = occurrences.find((o) => sources[o.sourceIndex]?.uid === "multi-day-all-day");
  assert.ok(multiDay);
  assert.equal(multiDay.allDay, true);
  assert.equal(multiDay.start, "2026-03-07");
  assert.equal(multiDay.end, "2026-03-09");

  // 2026-03-08 is MDT (UTC-6), 2026-11-01 09:00 is MST (UTC-7)
  const springOcc = occurrences.find((o) => sources[o.sourceIndex]?.uid === "dst-spring");
  const fallOcc = occurrences.find((o) => sources[o.sourceIndex]?.uid === "dst-fall");
  assert.equal(springOcc?.startUtc, Date.parse("2026-03-08T15:00:00Z"));
  assert.equal(fallOcc?.startUtc, Date.parse("2026-11-01T16:00:00Z"));

  assert.equal(cleanUrl("javascript:alert(1)"), null);
  assert.equal(cleanUrl("not-a-valid-url"), null);
  assert.equal(sources[multiDay.sourceIndex]?.url, null);
  assert.equal(sources[fallOcc!.sourceIndex]?.url, "https://coloradostartups.org/events/");
});

test("rss-parser regression: handles RFC 2822 dates, XML entities, and empty locations", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:ev="http://purl.org/rss/2.0/modules/event/">
  <channel>
    <item>
      <guid>rss-ent-1</guid>
      <title>Founders &amp; &quot;Friends&quot; Demo &#39;26</title>
      <pubDate>Tue, 15 Dec 2026 18:30:00 -0700</pubDate>
      <link>https://coloradostartups.org/events/demo</link>
      <description><![CDATA[<p>Startup meetup &amp; pitch.</p>]]></description>
    </item>
  </channel>
</rss>`;

  const events = parseRssOrAtom(xml, {
    fromMs: Date.parse("2026-12-01T00:00:00Z"),
    toMs: Date.parse("2026-12-31T23:59:59Z"),
    timeZone: "America/Denver",
  });

  assert.equal(events.length, 1);
  assert.equal(events[0]?.title, 'Founders & "Friends" Demo \'26');
  assert.equal(events[0]?.location, "");
  assert.equal(events[0]?.inPerson, false);
  assert.equal(events[0]?.startUtc, Date.parse("2026-12-16T01:30:00Z"));
});

test("jsonld-parser regression: handles @graph arrays, nested PostalAddress, ISO offsets, and cancellations", () => {
  const html = `<!doctype html><html><head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "name": "Colorado Startups" },
    {
      "@type": "Event",
      "@id": "ev-graph-1",
      "name": "Denver Hardware Demo",
      "startDate": "2026-12-18T17:00:00-07:00",
      "endDate": "2026-12-18T19:00:00-07:00",
      "url": "https://coloradostartups.org/events/hardware",
      "location": {
        "@type": "Place",
        "name": "Catalyst HTI",
        "address": {
          "@type": "PostalAddress",
          "streetAddress": "3513 Brighton Blvd",
          "addressLocality": "Denver",
          "addressRegion": "CO",
          "postalCode": "80216"
        }
      }
    },
    {
      "@type": "Event",
      "name": "Cancelled Meetup",
      "eventStatus": "https://schema.org/EventCancelled",
      "startDate": "2026-12-19T12:00:00-07:00"
    }
  ]
}
</script></head></html>`;

  const events = parseJsonLdEvents(html, {
    fromMs: Date.parse("2026-12-01T00:00:00Z"),
    toMs: Date.parse("2026-12-31T23:59:59Z"),
    timeZone: "America/Denver",
  });

  assert.equal(events.length, 1);
  assert.equal(events[0]?.uid, "ev-graph-1");
  assert.equal(events[0]?.startUtc, Date.parse("2026-12-19T00:00:00Z"));
  assert.equal(events[0]?.location, "Catalyst HTI, 3513 Brighton Blvd, Denver, CO, 80216");
  assert.equal(events[0]?.inPerson, true);
});

test("jsonld-parser regression: skips malformed date-only events without dropping valid neighbors", () => {
  const eventsJson = JSON.stringify([
    { "@type": "Event", name: "Valid event before", startDate: "2026-12-18", endDate: "2026-12-19" },
    { "@type": "Event", name: "Invalid start date", startDate: "2026-02-30" },
    { "@type": "Event", name: "Invalid end date", startDate: "2026-12-19", endDate: "2026-02-30" },
    { "@type": "Event", name: "Malformed start date", startDate: "not-a-date" },
    { "@type": "Event", name: "Valid event after", startDate: "2026-12-20" },
  ]);
  const html = `<html><head><script type="application/ld+json">${eventsJson}</script></head></html>`;

  const events = parseJsonLdEvents(html, {
    fromMs: Date.parse("2026-12-01T00:00:00Z"),
    toMs: Date.parse("2026-12-31T23:59:59Z"),
    timeZone: "America/Denver",
  });

  assert.deepEqual(
    events.map((event) => event.title),
    ["Valid event before", "Valid event after"],
  );
  assert.equal(events[0]?.startUtc, Date.parse("2026-12-18T07:00:00Z"));
  assert.equal(events[0]?.end, "2026-12-19");
  assert.equal(events[1]?.startUtc, Date.parse("2026-12-20T07:00:00Z"));
});
