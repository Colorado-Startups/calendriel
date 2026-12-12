import { cleanText, cleanUrl, zonedToUtc } from "./ics-parser.ts";

const DAY = 86_400_000;

export interface ParsedFeedEvent {
  uid: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  startUtc: number;
  location: string;
  url: string;
  description: string;
  inPerson: boolean;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/<[^>]+>/g, " ");
}

function tagText(xml: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = re.exec(xml);
  return m ? decodeXmlEntities(m[1] ?? "").trim() : "";
}

function atomLink(xml: string): string {
  const href = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i.exec(xml);
  if (href?.[1]) return href[1];
  return tagText(xml, "link");
}

function parseEntryDate(raw: string, tz: string, isEnd = false): { iso: string; allDay: boolean; utc: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const base = Date.parse(`${trimmed}T00:00:00Z`);
    if (Number.isNaN(base)) return null;
    const utc = zonedToUtc(isEnd ? base + DAY : base, tz);
    return { iso: trimmed, allDay: true, utc };
  }
  const utc = Date.parse(trimmed);
  if (Number.isNaN(utc)) return null;
  return { iso: new Date(utc).toISOString(), allDay: false, utc };
}

export function parseRssOrAtom(
  xml: string,
  window: { fromMs: number; toMs: number; timeZone?: string },
): ParsedFeedEvent[] {
  const tz = window.timeZone ?? "America/Denver";
  const blocks: string[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    blocks.push(m[1] ?? "");
  }
  for (const m of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    blocks.push(m[1] ?? "");
  }

  const out: ParsedFeedEvent[] = [];
  for (const block of blocks) {
    const title = cleanText(tagText(block, "title"));
    if (!title) continue;
    const rawStart =
      tagText(block, "ev:startdate") ||
      tagText(block, "dtstart") ||
      tagText(block, "published") ||
      tagText(block, "pubDate") ||
      tagText(block, "updated");
    const parsedStart = parseEntryDate(rawStart, tz, false);
    if (!parsedStart) continue;

    const rawEnd = tagText(block, "ev:enddate") || tagText(block, "dtend");
    const parsedEnd = rawEnd ? parseEntryDate(rawEnd, tz, true) : null;
    const endUtc = parsedEnd
      ? parsedEnd.utc
      : (parsedStart.allDay ? zonedToUtc(Date.parse(`${parsedStart.iso}T00:00:00Z`) + DAY, tz) : parsedStart.utc);
    if (endUtc < window.fromMs || parsedStart.utc > window.toMs) continue;

    const location = cleanText(tagText(block, "ev:location") || tagText(block, "location"));
    const url = cleanUrl(atomLink(block)) ?? "";
    const description = cleanText(tagText(block, "description") || tagText(block, "summary") || tagText(block, "content")).slice(0, 1500);
    const uid = tagText(block, "guid") || tagText(block, "id") || url || `${title}#${parsedStart.iso}`;

    out.push({
      uid,
      title,
      start: parsedStart.iso,
      end: parsedEnd?.iso ?? parsedStart.iso,
      allDay: parsedStart.allDay,
      startUtc: parsedStart.utc,
      location,
      url,
      description,
      inPerson: Boolean(location) && !/\b(?:virtual|online|webinar|zoom)\b/i.test(location),
    });
  }
  return out;
}
