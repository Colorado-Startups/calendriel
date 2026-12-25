import type { CalendrielBlueprint, EventSource, SourceKind, SubRegionConfig, ZipRange } from "./types.ts";

function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1] ?? ""))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquote(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseScalar(raw: string): string | number | boolean | string[] {
  const s = raw.trim();
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((part) => unquote(part)).filter(Boolean);
  }
  return unquote(s);
}

interface ParsedLine {
  indent: number;
  text: string;
}

function tokenizeYaml(text: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const cleaned = stripComment(raw);
    if (!cleaned.trim()) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    out.push({ indent, text: cleaned.trim() });
  }
  return out;
}

function parseBlock(lines: ParsedLine[], startIdx: number, minIndent: number): { value: unknown; nextIdx: number } {
  if (startIdx >= lines.length) return { value: {}, nextIdx: startIdx };
  const first = lines[startIdx];
  if (!first || first.indent < minIndent) return { value: {}, nextIdx: startIdx };

  if (first.text.startsWith("- ")) {
    const arr: unknown[] = [];
    let i = startIdx;
    while (i < lines.length) {
      const cur = lines[i];
      if (!cur || cur.indent < first.indent) break;
      if (cur.indent > first.indent) break;
      if (!cur.text.startsWith("- ")) break;
      const rest = cur.text.slice(2).trim();
      const kv = /^([a-zA-Z0-9_]+):\s*(.*)$/.exec(rest);
      if (kv) {
        const obj: Record<string, unknown> = {};
        const key = kv[1] ?? "";
        const valRaw = (kv[2] ?? "").trim();
        i += 1;
        if (valRaw) {
          obj[key] = parseScalar(valRaw);
        } else {
          const nested = parseBlock(lines, i, first.indent + 2);
          obj[key] = nested.value;
          i = nested.nextIdx;
        }
        while (i < lines.length) {
          const prop = lines[i];
          if (!prop || prop.indent <= first.indent) break;
          const pkv = /^([a-zA-Z0-9_]+):\s*(.*)$/.exec(prop.text);
          if (!pkv) break;
          const pk = pkv[1] ?? "";
          const pv = (pkv[2] ?? "").trim();
          i += 1;
          if (pv) {
            obj[pk] = parseScalar(pv);
          } else {
            const nested = parseBlock(lines, i, prop.indent + 1);
            obj[pk] = nested.value;
            i = nested.nextIdx;
          }
        }
        arr.push(obj);
      } else {
        arr.push(parseScalar(rest));
        i += 1;
      }
    }
    return { value: arr, nextIdx: i };
  }

  const obj: Record<string, unknown> = {};
  let i = startIdx;
  while (i < lines.length) {
    const cur = lines[i];
    if (!cur || cur.indent < minIndent) break;
    if (cur.indent > first.indent) break;
    const kv = /^([a-zA-Z0-9_]+):\s*(.*)$/.exec(cur.text);
    if (!kv) {
      i += 1;
      continue;
    }
    const key = kv[1] ?? "";
    const valRaw = (kv[2] ?? "").trim();
    i += 1;
    if (valRaw) {
      obj[key] = parseScalar(valRaw);
    } else {
      const next = lines[i];
      if (next && next.indent > cur.indent) {
        const nested = parseBlock(lines, i, cur.indent + 1);
        obj[key] = nested.value;
        i = nested.nextIdx;
      } else {
        obj[key] = {};
      }
    }
  }
  return { value: obj, nextIdx: i };
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((item) => String(item).trim()).filter(Boolean);
}

export function parseBlueprintYaml(text: string): CalendrielBlueprint {
  const tokens = tokenizeYaml(text);
  const root = asRecord(parseBlock(tokens, 0, 0).value);
  const community = asRecord(root.community);
  const brand = asRecord(root.brand);
  const palette = asRecord(brand.palette);
  const geography = asRecord(root.geography);
  const relevance = asRecord(root.relevance);

  const zipRanges: ZipRange[] = Array.isArray(geography.zip_ranges)
    ? geography.zip_ranges
        .map(asRecord)
        .map((r) => ({ min: Number(r.min ?? 0), max: Number(r.max ?? 0) }))
        .filter((r) => Number.isFinite(r.min) && Number.isFinite(r.max) && r.max >= r.min && r.max > 0)
    : [];

  const subRegions: SubRegionConfig[] = Array.isArray(geography.sub_regions)
    ? geography.sub_regions
        .map(asRecord)
        .map((r) => ({
          slug: String(r.slug ?? "statewide"),
          label: String(r.label ?? r.slug ?? "Statewide"),
          cities: asStringArray(r.cities).map((c) => c.toLowerCase()),
          places: asStringArray(r.places).map((p) => p.toLowerCase()),
          domain: typeof r.domain === "string" ? r.domain : undefined,
        }))
        .filter((r) => Boolean(r.slug))
    : [];

  return {
    schema: String(root.schema ?? "colorado-startups.calendriel/v1"),
    name: String(root.name ?? "Calendriel Blueprint"),
    slug: String(root.slug ?? "calendriel"),
    disclosure: String(
      root.disclosure ??
        "Calendriel is an open-source AI-powered Hero Agent from Colorado Startups. It reads public feeds and never registers people for events.",
    ),
    community: {
      name: String(community.name ?? "Local Builders"),
      topic: String(community.topic ?? "Startups & Tech"),
      time_zone: String(community.time_zone ?? "America/Denver"),
      window_days: Number(community.window_days ?? 90) || 90,
      refresh_cron: String(community.refresh_cron ?? "0 */6 * * *"),
      site_url: typeof community.site_url === "string" ? community.site_url : undefined,
    },
    brand: {
      mode: "light-only",
      background: String(palette.background ?? "#FFFFFF"),
      surface: String(palette.surface ?? "#F2F4F8"),
      navy: String(palette.navy ?? "#001970"),
      gold: String(palette.gold ?? "#FFD100"),
      max_startup_js_kb: Number(brand.max_startup_js_kb ?? 15) || 15,
    },
    geography: {
      places: asStringArray(geography.places).map((p) => p.toLowerCase()),
      zip_ranges: zipRanges,
      out_of_region_terms: asStringArray(geography.out_of_region_terms).map((p) => p.toLowerCase()),
      sub_regions: subRegions,
    },
    relevance: {
      topic_signals: asStringArray(relevance.topic_signals).map((s) => s.toLowerCase()),
      noise_shield_blocklist: asStringArray(relevance.noise_shield_blocklist).map((s) => s.toLowerCase()),
    },
  };
}

export function parseSourcesYaml(text: string): EventSource[] {
  const tokens = tokenizeYaml(text);
  const parsed = parseBlock(tokens, 0, 0).value;
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map(asRecord)
    .map((item) => ({
      id: String(item.id ?? "").trim(),
      name: String(item.name ?? "").trim(),
      kind: String(item.kind ?? "web").trim() as SourceKind,
      url: String(item.url ?? "").trim(),
      feed_url: typeof item.feed_url === "string" && item.feed_url.trim() ? item.feed_url.trim() : undefined,
      region: String(item.region ?? "statewide").trim(),
      trusted_org: Boolean(item.trusted_org ?? item.trusted_startup_org),
      default_category: String(item.default_category ?? "community").trim(),
    }))
    .filter((s) => Boolean(s.id) && Boolean(s.name));
}
