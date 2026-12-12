export interface ZipRange {
  min: number;
  max: number;
}

export interface SubRegionConfig {
  slug: string;
  label: string;
  cities: string[];
  places?: string[];
  domain?: string;
}

export interface CalendrielBlueprint {
  schema: string;
  name: string;
  slug: string;
  disclosure: string;
  community: {
    name: string;
    topic: string;
    time_zone: string;
    window_days: number;
    refresh_cron: string;
    site_url?: string;
  };
  brand: {
    mode: "light-only";
    background: string;
    surface: string;
    navy: string;
    gold: string;
    max_startup_js_kb: number;
  };
  geography: {
    places: string[];
    zip_ranges: ZipRange[];
    out_of_region_terms: string[];
    sub_regions: SubRegionConfig[];
  };
  relevance: {
    topic_signals: string[];
    noise_shield_blocklist: string[];
  };
}

export type SourceKind = "ics" | "rss" | "atom" | "jsonld" | "luma" | "meetup" | "eventbrite" | "web";

export interface EventSource {
  id: string;
  name: string;
  kind: SourceKind;
  url: string;
  feed_url?: string;
  region: string;
  trusted_org: boolean;
  default_category: string;
}

export interface EventRecord {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  startUtc?: string;
  location: string;
  url: string;
  description: string;
  inPerson: boolean;
  organizer: string;
  source_name: string;
  category: string;
  region: string;
  merged_sources?: string[];
}

export interface BuildCounts {
  events: number;
  sources: number;
  feedsRead: number;
  feedsFailed: number;
  blockedByNoiseShield: number;
}

export interface BuildDocument {
  schema: string;
  generatedAt: string;
  mode: "offline" | "live";
  community: string;
  topic: string;
  timeZone: string;
  regions: SubRegionConfig[];
  counts: BuildCounts;
  events: EventRecord[];
}
