import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CALENDAR_SYSTEM, safeHoloceneLabel, toHoloceneEarth } from "../lib/holocene-earth.ts";

test("Calendriel Holocene Earth Calendar anchors equinoxes, solstices, and leap year 11728", () => {
  assert.equal(DEFAULT_CALENDAR_SYSTEM, "holocene");
  assert.equal(toHoloceneEarth("2026-03-20").formattedFull, "Seed 2, Dawn 1, 11726");
  assert.equal(toHoloceneEarth("2026-06-21").formattedFull, "First, Zenith 1, 11726");
  assert.equal(toHoloceneEarth("2026-09-22").formattedFull, "Glow 4, Balance 1, 11726");
  assert.equal(toHoloceneEarth("2026-12-21").formattedFull, "Glow 5, Core 1, 11726");
  assert.equal(toHoloceneEarth("2026-12-31").formattedFull, "Still 1, Core 11, 11726");
  assert.equal(toHoloceneEarth("2029-03-19").formattedCompact, "Spark 30, 11728");
  assert.equal(toHoloceneEarth("2027-01-01T00:00:00Z").formattedFull, "Still 1, Core 11, 11726");
  assert.equal(toHoloceneEarth("2026-03-20T03:00:00Z").formattedCompact, "Spark 29, 11725");
  assert.equal(safeHoloceneLabel("invalid"), null);
});
