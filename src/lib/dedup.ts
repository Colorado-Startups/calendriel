import type { CalendrielBlueprint, EventRecord } from "./types.ts";

const HALF_HOUR_MS = 30 * 60 * 1000;

export function normalizeTitle(title: string | undefined): string {
  return String(title ?? "")
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function canonicalUrl(url: string | undefined): string {
  try {
    const u = new URL(String(url ?? ""));
    if (!/^https?:$/.test(u.protocol)) return "";
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = u.pathname.replace(/\/+$/, "").toLowerCase();
    return `${host}${pathname}`;
  } catch {
    return "";
  }
}

export function meetupGroupMatch(ua: string, ub: string): boolean {
  for (const [shortUrl, longUrl] of [
    [ua, ub],
    [ub, ua],
  ] as const) {
    if (!shortUrl.startsWith("meetup.com/")) continue;
    const groupPath = shortUrl.slice("meetup.com".length);
    if (!/^\/[a-z0-9_-]+$/.test(groupPath)) continue;
    if (longUrl.startsWith(`${shortUrl}/events/`)) return true;
  }
  return false;
}

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsPlace(text: string, place: string): boolean {
  return new RegExp(`\\b${escapeRegex(place).replace(/\s+| +/g, "\\s+")}\\b`, "i").test(text);
}

export function createGeoResolver(blueprint: CalendrielBlueprint): {
  cityOf: (location: string | undefined) => string;
  regionOf: (location: string | undefined) => string;
} {
  const cities = [
    ...new Set([
      ...blueprint.geography.sub_regions.flatMap((r) => r.cities),
      ...blueprint.geography.places,
    ]),
  ].sort((a, b) => b.length - a.length);

  const cityOf = (location: string | undefined): string => {
    const text = String(location ?? "").toLowerCase();
    for (const city of cities) {
      if (mentionsPlace(text, city)) return city;
    }
    return "";
  };

  const regionOf = (location: string | undefined): string => {
    const text = String(location ?? "").toLowerCase();
    for (const region of blueprint.geography.sub_regions) {
      if ((region.places ?? []).some((place) => mentionsPlace(text, place))) return region.slug;
    }
    for (const region of blueprint.geography.sub_regions) {
      if (region.cities.some((city) => mentionsPlace(text, city))) return region.slug;
    }
    return "";
  };

  return { cityOf, regionOf };
}

function startMsOf(event: Partial<EventRecord>): number | null {
  const ms = Date.parse(event.startUtc ?? event.start ?? "");
  return Number.isNaN(ms) ? null : ms;
}

export function sameEvent(
  a: Partial<EventRecord>,
  b: Partial<EventRecord>,
  cityOf: (location: string | undefined) => string,
): boolean {
  const ta = normalizeTitle(a.title);
  const tb = normalizeTitle(b.title);
  if (!ta || ta !== tb) return false;

  const ma = startMsOf(a);
  const mb = startMsOf(b);
  if (ma === null || mb === null || Math.abs(ma - mb) > HALF_HOUR_MS) return false;

  const ca = cityOf(a.location);
  const cb = cityOf(b.location);
  if (ca && cb && ca !== cb) return false;
  if (ca && cb && ca === cb) return true;

  const ua = canonicalUrl(a.url);
  const ub = canonicalUrl(b.url);
  if (ua && ub && (ua === ub || meetupGroupMatch(ua, ub))) return true;
  return false;
}

function mergeInto(keeper: EventRecord, dup: EventRecord): EventRecord {
  const fillKeys = ["location", "url", "organizer", "category", "region", "description"] as const;
  for (const key of fillKeys) {
    if (!keeper[key] && dup[key]) keeper[key] = dup[key];
  }
  if (dup.description.length > keeper.description.length) keeper.description = dup.description;
  if (!keeper.inPerson && dup.inPerson) keeper.inPerson = true;

  const names = new Set(
    [keeper.source_name, ...(keeper.merged_sources ?? []), dup.source_name, ...(dup.merged_sources ?? [])].filter(Boolean),
  );
  if (names.size > 1) keeper.merged_sources = [...names].sort();
  return keeper;
}

export function dedupeEvents(
  events: EventRecord[],
  cityOf: (location: string | undefined) => string = () => "",
): EventRecord[] {
  const kept: EventRecord[] = [];
  for (const event of events) {
    const match = kept.find((existing) => sameEvent(existing, event, cityOf));
    if (match) mergeInto(match, event);
    else kept.push({ ...event });
  }
  kept.sort((a, b) => (startMsOf(a) ?? 0) - (startMsOf(b) ?? 0) || a.title.localeCompare(b.title));
  return kept;
}
