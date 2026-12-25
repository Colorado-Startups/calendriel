import { zonedToUtc } from "./ics-parser.ts";
import { validUrl } from "./ics-builder.ts";
import type { EventRecord } from "./types.ts";

const DAY = 86_400_000;

export interface RssOptions {
  now?: Date;
  timeZone?: string;
  channelTitle?: string;
  channelLink?: string;
  channelDescription?: string;
  guidPrefix?: string;
}

export function escapeXml(text: string | undefined | null): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function endMsOf(event: Partial<EventRecord>, timeZone = "America/Denver"): number | null {
  if (event.allDay && /^\d{4}-\d{2}-\d{2}$/.test(event.end ?? "")) {
    return zonedToUtc(Date.parse(`${event.end}T00:00:00Z`) + DAY, timeZone);
  }
  const end = Date.parse(event.end ?? "");
  if (!Number.isNaN(end)) return end;
  if (event.allDay && /^\d{4}-\d{2}-\d{2}$/.test(event.start ?? "")) {
    return zonedToUtc(Date.parse(`${event.start}T00:00:00Z`) + DAY, timeZone);
  }
  const start = Date.parse(event.startUtc ?? event.start ?? "");
  return Number.isNaN(start) ? null : start;
}

export function isExpired(event: Partial<EventRecord>, nowMs: number, timeZone = "America/Denver"): boolean {
  const endMs = endMsOf(event, timeZone);
  return endMs !== null && endMs < nowMs;
}

function itemXml(event: EventRecord, nowMs: number, channelLink: string, guidPrefix: string): string {
  const link = validUrl(event.url) || channelLink;
  const guid = `${guidPrefix}:${String(event.id ?? `${event.title}#${event.start}`).replace(/[^A-Za-z0-9._#-]+/g, "-")}`;
  const startMs = Date.parse(event.startUtc ?? event.start ?? "");
  const pubDate = !Number.isNaN(startMs) && startMs <= nowMs ? `<pubDate>${new Date(startMs).toUTCString()}</pubDate>` : "";
  const bits: string[] = [];
  if (event.location) bits.push(`Where: ${event.location}`);
  if (event.start) bits.push(`When: ${event.start}`);
  if (event.organizer) bits.push(`Organizer: ${event.organizer}`);
  const description = escapeXml(bits.join(" | ") || event.title);

  return [
    "    <item>",
    `      <title>${escapeXml(event.title)}</title>`,
    `      <link>${escapeXml(link)}</link>`,
    `      <guid isPermaLink="false">${escapeXml(guid)}</guid>`,
    pubDate ? `      ${pubDate}` : "",
    `      <description>${description}</description>`,
    event.category ? `      <category>${escapeXml(event.category)}</category>` : "",
    "    </item>",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildRss(events: EventRecord[], opts: RssOptions = {}): string {
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const timeZone = opts.timeZone ?? "America/Denver";
  const channelTitle = opts.channelTitle ?? "Calendriel Community Events";
  const channelLink = opts.channelLink ?? "https://example.org/calendar";
  const channelDescription =
    opts.channelDescription ??
    "Community events aggregated and deduplicated by Calendriel, an open-source AI-powered Hero Agent from Colorado Startups.";
  const guidPrefix = opts.guidPrefix ?? "calendriel";

  const live = events.filter((e) => !isExpired(e, nowMs, timeZone));
  const items = live.slice(0, 100).map((e) => itemXml(e, nowMs, channelLink, guidPrefix)).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(channelTitle)}</title>
    <link>${escapeXml(channelLink)}</link>
    <description>${escapeXml(channelDescription)}</description>
    <language>en-us</language>
    <lastBuildDate>${new Date(nowMs).toUTCString()}</lastBuildDate>
    <ttl>360</ttl>
${items}
  </channel>
</rss>
`;
}
