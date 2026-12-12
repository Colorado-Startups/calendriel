import type { CalendrielBlueprint, EventRecord } from "./types.ts";

export interface RelevanceVerdict {
  accept: boolean;
  reason: string;
}

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function phrasePattern(terms: string[]): RegExp | null {
  const clean = terms.map((t) => t.trim()).filter(Boolean);
  if (clean.length === 0) return null;
  const parts = clean.map((t) => `\\b${escapeRegex(t).replace(/\\s+| +/g, "[\\s-]+")}\\b`);
  return new RegExp(parts.join("|"), "i");
}

export interface CompiledRelevanceFilter {
  evaluate: (event: Partial<EventRecord>, opts?: { trusted?: boolean }) => RelevanceVerdict;
  isGeoMatch: (text: string) => boolean;
}

export function compileRelevanceFilter(blueprint: CalendrielBlueprint): CompiledRelevanceFilter {
  const blocklistRe = phrasePattern(blueprint.relevance.noise_shield_blocklist);
  const placesRe = phrasePattern(blueprint.geography.places);
  const outOfRegionRe = phrasePattern(blueprint.geography.out_of_region_terms);
  const signalsRe = phrasePattern(blueprint.relevance.topic_signals);
  const zipRanges = blueprint.geography.zip_ranges;

  const hasZipInRange = (text: string): boolean => {
    if (zipRanges.length === 0) return false;
    for (const m of text.matchAll(/\b(\d{5})(?:-\d{4})?\b/g)) {
      const zip = Number(m[1]);
      if (zipRanges.some((r) => zip >= r.min && zip <= r.max)) return true;
    }
    return false;
  };

  const isGeoMatch = (text: string): boolean => {
    if (hasZipInRange(text)) return true;
    return placesRe ? placesRe.test(text) : false;
  };

  const evaluate = (event: Partial<EventRecord>, { trusted = false } = {}): RelevanceVerdict => {
    const title = String(event.title ?? "").trim();
    if (!title) return { accept: false, reason: "no title" };

    const haystack = [event.title, event.location, String(event.description ?? "").slice(0, 2000)]
      .filter(Boolean)
      .join("\n");

    const blocked = blocklistRe?.exec(haystack);
    if (blocked) return { accept: false, reason: `noise shield (${blocked[0].toLowerCase()})` };

    if (trusted) return { accept: true, reason: "trusted org feed" };

    const geoRequired = blueprint.geography.places.length > 0 || zipRanges.length > 0;
    if (geoRequired) {
      const geo = isGeoMatch(haystack);
      const out = outOfRegionRe ? outOfRegionRe.test(haystack) : false;
      if (out && !geo) return { accept: false, reason: "outside configured region" };
      if (!geo) return { accept: false, reason: "no target geography match" };
    }

    if (signalsRe && !signalsRe.test(haystack)) {
      return { accept: false, reason: "no topic signal match" };
    }

    return { accept: true, reason: "topic and region signals match" };
  };

  return { evaluate, isGeoMatch };
}
