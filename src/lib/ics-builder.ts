import type { EventRecord } from "./types.ts";

export interface IcsOptions {
  now?: Date;
  calName?: string;
  prodId?: string;
  timeZone?: string;
  uidDomain?: string;
}

export function escapeText(text: string | undefined | null): string {
  return String(text ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

export function foldLine(line: string): string {
  const utf8 = new TextEncoder();
  if (utf8.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let width = 0;
  for (const ch of line) {
    const len = utf8.encode(ch).length;
    const cap = out.length === 0 ? 75 : 74;
    if (width + len > cap) {
      out.push(current);
      current = "";
      width = 0;
    }
    current += ch;
    width += len;
  }
  out.push(current);
  return out.join("\r\n ");
}

export function utcStamp(value: string | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export function validUrl(url: string | undefined | null): string {
  const text = String(url ?? "").trim();
  if (!text || text.length > 500 || /[\u0000-\u0020]/.test(text)) return "";
  try {
    const u = new URL(text);
    return /^https?:$/.test(u.protocol) ? u.toString() : "";
  } catch {
    return "";
  }
}

function uidOf(event: EventRecord, domain: string): string {
  const base = String(event.id || `${event.title}#${event.start}`);
  const safe = base.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 180);
  return `${safe}@${domain}`;
}

function descriptionOf(event: EventRecord): string {
  const bits: string[] = [];
  if (event.organizer) bits.push(`Organizer: ${event.organizer}`);
  if (event.source_name) bits.push(`Source: ${event.source_name}`);
  const body = String(event.description ?? "").trim().slice(0, 1500);
  if (body) bits.push(body);
  return bits.join("\n\n");
}

function veventLines(event: EventRecord, nowStamp: string, domain: string): string[] {
  const dtstart = utcStamp(event.start);
  if (!dtstart) return [];
  const lines = ["BEGIN:VEVENT", `UID:${uidOf(event, domain)}`, `DTSTAMP:${nowStamp}`];
  if (event.allDay && /^\d{4}-\d{2}-\d{2}$/.test(event.start)) {
    lines.push(`DTSTART;VALUE=DATE:${event.start.replace(/-/g, "")}`);
    if (event.end && /^\d{4}-\d{2}-\d{2}$/.test(event.end)) {
      const endMs = Date.parse(event.end) + 86_400_000;
      lines.push(`DTEND;VALUE=DATE:${new Date(endMs).toISOString().slice(0, 10).replace(/-/g, "")}`);
    }
  } else {
    lines.push(`DTSTART:${dtstart}`);
    const dtend = utcStamp(event.end);
    const endMs = Date.parse(event.end ?? "");
    if (dtend && !Number.isNaN(endMs) && endMs > Date.parse(event.start)) {
      lines.push(`DTEND:${dtend}`);
    }
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  const safeUrl = validUrl(event.url);
  if (safeUrl) lines.push(`URL:${safeUrl}`);
  const desc = descriptionOf(event);
  if (desc) lines.push(`DESCRIPTION:${escapeText(desc)}`);
  if (event.category) lines.push(`CATEGORIES:${escapeText(event.category)}`);
  lines.push("END:VEVENT");
  return lines;
}

export function buildIcs(events: EventRecord[], opts: IcsOptions = {}): string {
  const now = opts.now ?? new Date();
  const calName = opts.calName ?? "Calendriel Community Events";
  const prodId = opts.prodId ?? "-//Colorado Startups//Calendriel//EN";
  const timeZone = opts.timeZone ?? "America/Denver";
  const uidDomain = opts.uidDomain ?? "calendriel.example.org";
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

  const head = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${prodId}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(calName)}`,
    `X-WR-TIMEZONE:${escapeText(timeZone)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
  ];
  const body = events.flatMap((e) => veventLines(e, stamp, uidDomain));
  return [...head, ...body, "END:VCALENDAR"].map(foldLine).join("\r\n") + "\r\n";
}
