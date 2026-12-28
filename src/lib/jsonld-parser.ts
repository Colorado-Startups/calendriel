import { cleanText, cleanUrl, zonedToUtc } from "./ics-parser.ts";
import type { ParsedFeedEvent } from "./rss-parser.ts";

const DAY = 86_400_000;

function parseDateOnlyToUtc(
  value: string,
  tz: string,
  dayOffset = 0,
): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const civil = new Date(0);
  civil.setUTCFullYear(year, month - 1, day);
  civil.setUTCHours(0, 0, 0, 0);

  if (
    civil.getUTCFullYear() !== year ||
    civil.getUTCMonth() !== month - 1 ||
    civil.getUTCDate() !== day
  ) {
    return null;
  }

  return zonedToUtc(civil.getTime() + dayOffset * DAY, tz);
}

function isEventType(rawType: unknown): boolean {
  if (typeof rawType === "string") return /Event$/i.test(rawType);
  if (Array.isArray(rawType)) return rawType.some((t) => typeof t === "string" && /Event$/i.test(t));
  return false;
}

function collectEventNodes(node: unknown, acc: Record<string, unknown>[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectEventNodes(item, acc);
    return;
  }
  if (node === null || typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  if (isEventType(obj["@type"])) acc.push(obj);
  if (Array.isArray(obj["@graph"])) collectEventNodes(obj["@graph"], acc);
}

function extractLocation(raw: unknown): { text: string; virtual: boolean } {
  if (typeof raw === "string") {
    const clean = cleanText(raw);
    return { text: clean, virtual: /\b(?:virtual|online|zoom|webinar)\b/i.test(clean) };
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const res = extractLocation(item);
      if (res.text) return res;
    }
    return { text: "", virtual: false };
  }
  if (raw !== null && typeof raw === "object") {
    const loc = raw as Record<string, unknown>;
    const type = String(loc["@type"] ?? "");
    if (/VirtualLocation/i.test(type)) {
      return { text: cleanText(String(loc.name ?? "Online")), virtual: true };
    }
    const addr = loc.address;
    const addrParts: string[] = [];
    if (typeof loc.name === "string") addrParts.push(loc.name);
    if (typeof addr === "string") {
      addrParts.push(addr);
    } else if (addr !== null && typeof addr === "object") {
      const a = addr as Record<string, unknown>;
      for (const k of ["streetAddress", "addressLocality", "addressRegion", "postalCode"]) {
        if (typeof a[k] === "string" && a[k]) addrParts.push(String(a[k]));
      }
    }
    return { text: cleanText(addrParts.join(", ")), virtual: false };
  }
  return { text: "", virtual: false };
}

export function parseJsonLdEvents(
  html: string,
  window: { fromMs: number; toMs: number; timeZone?: string },
): ParsedFeedEvent[] {
  const tz = window.timeZone ?? "America/Denver";
  const out: ParsedFeedEvent[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const rawJson = (m[1] ?? "").trim();
    if (!rawJson) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }
    const nodes: Record<string, unknown>[] = [];
    collectEventNodes(parsed, nodes);
    for (const ev of nodes) {
      if (/EventCancelled/i.test(String(ev.eventStatus ?? ""))) continue;
      const title = cleanText(String(ev.name ?? ""));
      const startStr = String(ev.startDate ?? "").trim();
      if (!title || !startStr) continue;
      const allDay = /^\d{4}-\d{2}-\d{2}$/.test(startStr);
      const startUtc = allDay
        ? parseDateOnlyToUtc(startStr, tz)
        : Date.parse(startStr);
      if (startUtc === null || !Number.isFinite(startUtc)) continue;

      const endStr = String(ev.endDate ?? "").trim();
      const endAllDay = /^\d{4}-\d{2}-\d{2}$/.test(endStr);
      let effectiveEnd = startUtc;
      if (endStr) {
        const parsedEnd = endAllDay
          ? parseDateOnlyToUtc(endStr, tz, 1)
          : Date.parse(endStr);
        if (parsedEnd === null || !Number.isFinite(parsedEnd)) continue;
        effectiveEnd = parsedEnd;
      } else if (allDay) {
        const nextDayEnd = parseDateOnlyToUtc(startStr, tz, 1);
        if (nextDayEnd === null) continue;
        effectiveEnd = nextDayEnd;
      }

      if (effectiveEnd < window.fromMs || startUtc > window.toMs) continue;

      const loc = extractLocation(ev.location);
      const attendance = String(ev.eventAttendanceMode ?? "");
      const isOnlineMode = /OnlineEventAttendanceMode/i.test(attendance);
      const url = cleanUrl(String(ev.url ?? "")) ?? "";
      const description = cleanText(String(ev.description ?? "")).slice(0, 1500);
      const uid = String(ev["@id"] ?? (url || `${title}#${startStr}`));

      out.push({
        uid,
        title,
        start: allDay ? startStr : new Date(startUtc).toISOString(),
        end: endStr ? ( /^\d{4}-\d{2}-\d{2}$/.test(endStr) ? endStr : new Date(effectiveEnd).toISOString() ) : (allDay ? startStr : new Date(startUtc).toISOString()),
        allDay,
        startUtc,
        location: loc.text,
        url,
        description,
        inPerson: Boolean(loc.text) && !loc.virtual && !isOnlineMode,
      });
    }
  }
  return out;
}
