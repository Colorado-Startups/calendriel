import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CALENDAR_SYSTEM, safeHoloceneLabel, toHoloceneEarth } from "../lib/holocene-earth.ts";

test("Calendriel Holocene Earth Calendar v2 anchors Pure Kepler Wave, UTC, and leap year 11727", () => {
  assert.equal(DEFAULT_CALENDAR_SYSTEM, "holocene");
  assert.equal(toHoloceneEarth("2026-03-19").formattedFull, "New, Dodena 30, 11725");
  assert.equal(toHoloceneEarth("2026-03-20").formattedFull, "Seed 1, Monena 1, 11726");
  assert.equal(toHoloceneEarth("2026-06-20").formattedFull, "Seed 5, Tetrena 1, 11726");
  assert.equal(toHoloceneEarth("2026-07-21").formattedFull, "First, Tetrena 32, 11726");
  assert.equal(toHoloceneEarth("2026-09-22").formattedFull, "Glow 4, Heptena 1, 11726");
  assert.equal(toHoloceneEarth("2026-12-21").formattedFull, "Glow 4, Decena 1, 11726");
  assert.equal(toHoloceneEarth("2026-12-31").formattedFull, "Still 1, Decena 11, 11726");
  assert.equal(toHoloceneEarth("2027-03-20").monthLength, 31);
  assert.equal(toHoloceneEarth("2027-04-19").formattedCompact, "Monena 31, 11727");
  assert.equal(toHoloceneEarth("2028-03-19").formattedCompact, "Dodena 30, 11727");
  assert.equal(toHoloceneEarth("2027-01-01T00:00:00Z").formattedFull, "Still 2, Decena 12, 11726");
  assert.equal(toHoloceneEarth("2026-03-19T23:30:00Z").formattedCompact, "Dodena 30, 11725");
  assert.equal(safeHoloceneLabel("invalid"), null);
});
