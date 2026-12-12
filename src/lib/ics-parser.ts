const DAY = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const SUPPORTED_RULE_PARTS = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"]);
const FREQS = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;

export class IcsError extends Error {}

export interface IcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

export type VEventProps = Record<string, IcsProperty[]>;

export function unfold(text: string): string {
  return String(text).replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "");
}

function readParamValue(line: string, start: number): { value: string; end: number } | null {
  let value = "";
  let i = start;
  for (;;) {
    if (line[i] === '"') {
      const close = line.indexOf('"', i + 1);
      if (close < 0) return null;
      value += line.slice(i + 1, close);
      i = close + 1;
    } else {
      while (i < line.length && line[i] !== ";" && line[i] !== ":" && line[i] !== ",") {
        value += line[i] ?? "";
        i += 1;
      }
    }
    if (line[i] !== ",") return { value, end: i };
    value += ",";
    i += 1;
  }
}

export function parseLine(line: string): IcsProperty | null {
  const head = /^[A-Za-z0-9-]+/.exec(line);
  if (!head) return null;
  const name = head[0].toUpperCase();
  const params: Record<string, string> = {};
  let i = head[0].length;
  while (line[i] === ";") {
    const eq = line.indexOf("=", i + 1);
    if (eq < 0) return null;
    const read = readParamValue(line, eq + 1);
    if (!read) return null;
    params[line.slice(i + 1, eq).toUpperCase()] = read.value;
    i = read.end;
  }
  if (line[i] !== ":") return null;
  return { name, params, value: line.slice(i + 1) };
}

export function unescapeText(value: string): string {
  return String(value).replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

interface ParseState {
  stack: string[];
  props: VEventProps;
  events: VEventProps[];
  current: VEventProps | null;
  sawCalendar: boolean;
}

export function parseCalendar(text: string): { props: VEventProps; events: VEventProps[] } {
  const state: ParseState = { stack: [], props: {}, events: [], current: null, sawCalendar: false };
  for (const raw of unfold(text).split("\n")) {
    const line = raw.trim() ? parseLine(raw) : null;
    if (!line) continue;
    if (line.name === "BEGIN") {
      const kind = line.value.trim().toUpperCase();
      state.stack.push(kind);
      if (kind === "VCALENDAR") state.sawCalendar = true;
      if (kind === "VEVENT" && state.stack.length === 2 && state.stack[0] === "VCALENDAR") {
        state.current = {};
      }
    } else if (line.name === "END") {
      const kind = state.stack.pop();
      if (kind === "VEVENT" && state.current && state.stack.length === 1) {
        state.events.push(state.current);
        state.current = null;
      }
    } else {
      const top = state.stack.at(-1);
      if (top === "VEVENT" && state.current && state.stack.length === 2) {
        (state.current[line.name] ??= []).push(line);
      } else if (top === "VCALENDAR" && state.stack.length === 1) {
        (state.props[line.name] ??= []).push(line);
      }
    }
  }
  if (!state.sawCalendar) throw new IcsError("not an iCalendar feed (no BEGIN:VCALENDAR)");
  return { props: state.props, events: state.events };
}

export function firstProp(event: VEventProps, name: string): IcsProperty | undefined {
  return event[name]?.[0];
}

export function textOf(event: VEventProps, name: string): string {
  const p = firstProp(event, name);
  return p ? unescapeText(p.value).trim() : "";
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function isKnownZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

export function civilInZone(utcMs: number, tz: string): number {
  if (tz === "UTC") return utcMs;
  const parts: Record<string, string> = {};
  for (const p of formatterFor(tz).formatToParts(new Date(utcMs))) {
    parts[p.type] = p.value;
  }
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
}

export function zonedToUtc(civilMs: number, tz: string): number {
  if (tz === "UTC") return civilMs;
  let utc = civilMs - (civilInZone(civilMs, tz) - civilMs);
  const again = civilMs - (civilInZone(utc, tz) - utc);
  if (again !== utc) utc = again;
  return utc;
}

export function offsetText(utcMs: number, tz: string): string {
  const minutes = Math.round((civilInZone(utcMs, tz) - utcMs) / 60_000);
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

const DATE_TIME = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/;

export interface ParsedDateValue {
  civil: number;
  tz: string;
  allDay: boolean;
  utc: number;
  unknownZone?: string;
}

function zoneOf(
  z: string | undefined,
  tzid: string | undefined,
  allDay: boolean,
  defaultTz: string,
): { tz: string; unknownZone?: string } {
  if (allDay) return { tz: defaultTz };
  if (z) return { tz: "UTC" };
  if (!tzid) return { tz: defaultTz };
  return isKnownZone(tzid) ? { tz: tzid } : { tz: defaultTz, unknownZone: tzid };
}

export function parseDateValue(
  value: string,
  params: Record<string, string> = {},
  defaultTz = "America/Denver",
): ParsedDateValue | null {
  const m = DATE_TIME.exec(String(value).trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const allDay = params.VALUE === "DATE" || h === undefined;
  const [hh, mm, ss] = allDay ? [0, 0, 0] : [Number(h), Number(mi), Number(s)];
  const civil = Date.UTC(Number(y), Number(mo) - 1, Number(d), hh, mm, ss);
  if (Number.isNaN(civil)) return null;
  const { tz, unknownZone } = zoneOf(z, params.TZID, allDay, defaultTz);
  const out: ParsedDateValue = { civil, tz, allDay, utc: zonedToUtc(civil, tz) };
  if (unknownZone) out.unknownZone = unknownZone;
  return out;
}

export function parseDateList(props: IcsProperty[] = [], defaultTz = "America/Denver"): ParsedDateValue[] {
  const out: ParsedDateValue[] = [];
  for (const p of props) {
    for (const v of p.value.split(",")) {
      const d = parseDateValue(v, p.params, defaultTz);
      if (d) out.push(d);
    }
  }
  return out;
}

export function parseDuration(value: string): number | null {
  const trimmed = String(value).trim();
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(trimmed);
  if (!m || trimmed === "P" || /T$/.test(trimmed)) return null;
  const [, sign, w, d, h, mi, s] = m;
  const ms =
    ((Number(w) || 0) * 7 + (Number(d) || 0)) * DAY +
    ((Number(h) || 0) * 3600 + (Number(mi) || 0) * 60 + (Number(s) || 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

export interface ByDayRule {
  n: number;
  wd: number;
}

export interface ParsedRrule {
  freq: string;
  interval: number;
  count: number | undefined;
  until: string | undefined;
  byday: ByDayRule[];
  bymonthday: number[];
  bymonth: number[];
  wkst: number;
  unsupported: string[];
}

function ruleParts(value: string): Record<string, string> {
  const parts: Record<string, string> = {};
  for (const piece of String(value).split(";")) {
    const [k, v] = piece.split("=");
    if (k) parts[k.trim().toUpperCase()] = (v ?? "").trim();
  }
  return parts;
}

function parseByday(text: string | undefined, unsupported: string[]): ByDayRule[] {
  const byday: ByDayRule[] = [];
  for (const item of text ? text.split(",") : []) {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item.trim().toUpperCase());
    if (!m || !m[2]) {
      unsupported.push(`BYDAY=${item}`);
    } else {
      byday.push({ n: m[1] ? Number(m[1]) : 0, wd: WEEKDAYS.indexOf(m[2] as (typeof WEEKDAYS)[number]) });
    }
  }
  return byday;
}

export function parseRrule(value: string): ParsedRrule {
  const parts = ruleParts(value);
  const unsupported = Object.keys(parts).filter((k) => !SUPPORTED_RULE_PARTS.has(k));
  const freq = parts.FREQ ?? "";
  if (!FREQS.includes(freq as (typeof FREQS)[number])) unsupported.push(`FREQ=${freq}`);
  const ints = (txt: string | undefined): number[] => (txt ? txt.split(",").map((x) => Number(x.trim())) : []);
  const rule: ParsedRrule = {
    freq,
    interval: parts.INTERVAL ? Number(parts.INTERVAL) : 1,
    count: parts.COUNT ? Number(parts.COUNT) : undefined,
    until: parts.UNTIL,
    byday: parseByday(parts.BYDAY, unsupported),
    bymonthday: ints(parts.BYMONTHDAY),
    bymonth: ints(parts.BYMONTH),
    wkst: parts.WKST ? WEEKDAYS.indexOf(parts.WKST.toUpperCase() as (typeof WEEKDAYS)[number]) : 1,
    unsupported,
  };
  if (rule.byday.some((b) => b.n !== 0) && freq !== "MONTHLY" && freq !== "YEARLY") {
    unsupported.push("BYDAY with an ordinal");
  }
  if (freq === "YEARLY" && rule.byday.length > 0 && !parts.BYMONTH) {
    unsupported.push("YEARLY BYDAY without BYMONTH");
  }
  if (rule.bymonthday.some((x) => !Number.isInteger(x) || x === 0 || Math.abs(x) > 31)) {
    unsupported.push("BYMONTHDAY");
  }
  if (rule.bymonth.some((x) => !Number.isInteger(x) || x < 1 || x > 12)) {
    unsupported.push("BYMONTH");
  }
  if (!Number.isInteger(rule.interval) || rule.interval < 1) unsupported.push("INTERVAL");
  if (rule.count !== undefined && (!Number.isInteger(rule.count) || rule.count < 1)) unsupported.push("COUNT");
  if (rule.wkst < 0) unsupported.push("WKST");
  return rule;
}

const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

export function nthWeekday(y: number, m: number, wd: number, n: number): number | null {
  const dim = daysInMonth(y, m);
  if (n > 0) {
    const firstWd = new Date(Date.UTC(y, m, 1)).getUTCDay();
    const day = 1 + ((wd - firstWd + 7) % 7) + (n - 1) * 7;
    return day <= dim ? day : null;
  }
  const lastWd = new Date(Date.UTC(y, m, dim)).getUTCDay();
  const day = dim - ((lastWd - wd + 7) % 7) + (n + 1) * 7;
  return day >= 1 ? day : null;
}

function daysInPeriodMonth(rule: ParsedRrule, y: number, m: number, startDay: number): number[] {
  const dim = daysInMonth(y, m);
  const monthDays = rule.bymonthday.map((d) => (d > 0 ? d : dim + d + 1)).filter((d) => d >= 1 && d <= dim);
  let days: number[];
  if (rule.byday.length > 0) {
    days = [];
    for (const { n, wd } of rule.byday) {
      if (n !== 0) {
        const d = nthWeekday(y, m, wd, n);
        if (d) days.push(d);
      } else {
        for (let d = 1; d <= dim; d += 1) {
          if (new Date(Date.UTC(y, m, d)).getUTCDay() === wd) days.push(d);
        }
      }
    }
    if (rule.bymonthday.length > 0) days = days.filter((d) => monthDays.includes(d));
  } else if (rule.bymonthday.length > 0) {
    days = monthDays;
  } else {
    days = startDay <= dim ? [startDay] : [];
  }
  return [...new Set(days)].sort((a, b) => a - b);
}

interface PeriodContext {
  start: Date;
  startDayMs: number;
  horizonCivil: number;
}

function dailyDays(rule: ParsedRrule, p: number, { startDayMs, horizonCivil }: PeriodContext): number[] | null {
  const day = startDayMs + p * rule.interval * DAY;
  if (day > horizonCivil) return null;
  const at = new Date(day);
  const dom = at.getUTCDate();
  const dim = daysInMonth(at.getUTCFullYear(), at.getUTCMonth());
  const domOk = rule.bymonthday.length === 0 || rule.bymonthday.some((d) => (d > 0 ? d : dim + d + 1) === dom);
  const wdOk = rule.byday.length === 0 || rule.byday.some((b) => b.wd === at.getUTCDay());
  return wdOk && domOk ? [day] : [];
}

function weeklyDays(rule: ParsedRrule, p: number, { start, startDayMs, horizonCivil }: PeriodContext): number[] | null {
  const wd0 = start.getUTCDay();
  const weekStart = startDayMs - ((wd0 - rule.wkst + 7) % 7) * DAY + p * rule.interval * 7 * DAY;
  if (weekStart > horizonCivil) return null;
  const wds = rule.byday.length > 0 ? rule.byday.map((b) => b.wd) : [wd0];
  return wds.map((wd) => weekStart + ((wd - rule.wkst + 7) % 7) * DAY).sort((a, b) => a - b);
}

function monthlyDays(rule: ParsedRrule, p: number, { start, horizonCivil }: PeriodContext): number[] | null {
  const y = start.getUTCFullYear() + Math.floor((start.getUTCMonth() + p * rule.interval) / 12);
  const m = (start.getUTCMonth() + p * rule.interval) % 12;
  if (Date.UTC(y, m, 1) > horizonCivil) return null;
  return daysInPeriodMonth(rule, y, m, start.getUTCDate()).map((d) => Date.UTC(y, m, d));
}

function yearlyDays(rule: ParsedRrule, p: number, { start, horizonCivil }: PeriodContext): number[] | null {
  const y = start.getUTCFullYear() + p * rule.interval;
  if (Date.UTC(y, 0, 1) > horizonCivil) return null;
  const months = rule.bymonth.length > 0
    ? [...rule.bymonth].sort((a, b) => a - b).map((x) => x - 1)
    : [start.getUTCMonth()];
  return months.flatMap((m) => daysInPeriodMonth(rule, y, m, start.getUTCDate()).map((d) => Date.UTC(y, m, d)));
}

const PERIOD_DAYS: Record<string, (r: ParsedRrule, p: number, c: PeriodContext) => number[] | null> = {
  DAILY: dailyDays,
  WEEKLY: weeklyDays,
  MONTHLY: monthlyDays,
  YEARLY: yearlyDays,
};

export function expandRrule(
  rule: ParsedRrule,
  {
    startCivil,
    horizonCivil,
    untilUtc,
    toUtc,
    maxPeriods = 20_000,
  }: {
    startCivil: number;
    horizonCivil: number;
    untilUtc?: number;
    toUtc: (civil: number) => number;
    maxPeriods?: number;
  },
): number[] {
  const out: number[] = [];
  const start = new Date(startCivil);
  const timeOfDay = startCivil - Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const done = (civil: number): boolean =>
    civil > horizonCivil ||
    (untilUtc !== undefined && toUtc(civil) > untilUtc) ||
    (rule.count !== undefined && out.length >= rule.count);

  const accept = (civil: number): boolean => {
    if (civil < startCivil) return true;
    if (rule.bymonth.length > 0 && !rule.bymonth.includes(new Date(civil).getUTCMonth() + 1)) return true;
    if (done(civil)) return false;
    if (out.at(-1) !== civil) out.push(civil);
    return true;
  };

  if (!done(startCivil)) out.push(startCivil);
  const period: PeriodContext = { start, startDayMs: startCivil - timeOfDay, horizonCivil };
  const daysOf = PERIOD_DAYS[rule.freq] ?? yearlyDays;
  for (let p = 0; p < maxPeriods; p += 1) {
    const days = daysOf(rule, p, period);
    if (days === null) return out;
    for (const day of days) {
      if (!accept(day + timeOfDay)) return out;
    }
  }
  throw new IcsError(`recurrence ran past ${maxPeriods} periods`);
}

export function cleanText(text: string | undefined | null): string {
  return String(text ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .replace(/\s*\u2014\s*/g, ", ")
    .replace(/\s+\u2013\s+/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/^[,\s]+|[,\s]+$/g, "");
}

const URL_ONLY = /^(?:https?:\/\/|www\.)\S+$/i;
export const VIRTUAL = /\b(?:virtual(?:ly)?|online|zoom|webinar|livestream(?:ed)?|live\s+stream|google\s+meet|(?:ms|microsoft)\s+teams)\b/i;
export const IN_PERSON = /\bin[\s-]?person\b|\bhybrid\b/i;

export function isInPerson(location: string | null): boolean {
  if (!location || URL_ONLY.test(location)) return false;
  if (VIRTUAL.test(location) && !IN_PERSON.test(location)) return false;
  return /\b\d{5}(?:-\d{4})?\b|,\s*[A-Za-z]{2,}\b/.test(location);
}

const EVENT_HOSTS = ["lu.ma", "luma.com", "eventbrite.com", "meetup.com", "partiful.com"];
const NOT_EVENT_PAGES = [
  "meet.google.com",
  "zoom.us",
  "teams.microsoft.com",
  "teams.live.com",
  "maps.google.com",
  "maps.app.goo.gl",
  "goo.gl",
  "calendar.google.com",
];

const onHost = (host: string, list: string[]): boolean => list.some((h) => host === h || host.endsWith(`.${h}`));

function urlOf(raw: string): URL | null {
  let text = String(raw).replace(/&amp;/g, "&").replace(/[).,;:!?'"\]]+$/, "");
  if (/^www\./i.test(text)) text = `https://${text}`;
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

export function cleanUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const url = urlOf(raw);
  if (!url) return null;
  if (/^(?:www\.)?google\.com$/.test(url.hostname) && url.pathname === "/url") {
    const target = url.searchParams.get("q");
    return target && /^https?:\/\//i.test(target) ? cleanUrl(target) : null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  const out = url.toString();
  return out.length <= 500 ? out : null;
}

function findLinks(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(/(?:https?:\/\/|\bwww\.)[^\s"'<>]+/gi)) {
    const url = cleanUrl(m[0]);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

export function pickUrl({
  urlProp,
  description,
  location,
}: {
  urlProp: string | null;
  description: string;
  location: string;
}): string | null {
  const candidates = [urlProp, ...findLinks(description), URL_ONLY.test(location) ? location : null]
    .map((u) => (u ? cleanUrl(u) : null))
    .filter((u): u is string => Boolean(u));
  if (urlProp && candidates[0] === cleanUrl(urlProp)) return candidates[0] ?? null;
  const hostOf = (u: string): string => new URL(u).hostname.toLowerCase();
  const isPage = (u: string): boolean => !onHost(hostOf(u), NOT_EVENT_PAGES) && !/^\/maps\b/.test(new URL(u).pathname);
  return candidates.find((u) => onHost(hostOf(u), EVENT_HOSTS)) ?? candidates.find(isPage) ?? null;
}

export interface FeedSourceRecord {
  uid: string;
  title: string;
  location: string | null;
  url: string | null;
  description: string;
  inPerson: boolean;
  recurring: boolean;
}

export interface FeedOccurrence {
  sourceIndex: number;
  startUtc: number;
  endUtc: number;
  allDay: boolean;
  start: string;
  end: string;
}

export interface FeedReadResult {
  sources: FeedSourceRecord[];
  occurrences: FeedOccurrence[];
  notes: Array<{ uid: string; reason: string }>;
}

interface ReadContext {
  fromMs: number;
  toMs: number;
  timeZone: string;
  horizonCivil: number;
  sources: FeedSourceRecord[];
  occurrences: FeedOccurrence[];
  notes: Array<{ uid: string; reason: string }>;
}

const uidOf = (ev: VEventProps): string => firstProp(ev, "UID")?.value.trim() || "";
const isoDate = (civilMs: number): string => new Date(civilMs).toISOString().slice(0, 10);
function isoInZone(utcMs: number, tz: string): string {
  const civil = new Date(civilInZone(utcMs, tz)).toISOString().slice(0, 19);
  return `${civil}${offsetText(utcMs, tz)}`;
}

const isHidden = (ev: VEventProps): boolean =>
  /^CANCELLED$/i.test(firstProp(ev, "STATUS")?.value.trim() ?? "") ||
  /^(?:PRIVATE|CONFIDENTIAL)$/i.test(firstProp(ev, "CLASS")?.value.trim() ?? "");

function startOf(ctx: ReadContext, ev: VEventProps, uid: string): ParsedDateValue | null {
  const dt = firstProp(ev, "DTSTART");
  const start = dt ? parseDateValue(dt.value, dt.params, ctx.timeZone) : null;
  if (!start) ctx.notes.push({ uid, reason: "missing or unreadable DTSTART" });
  else if (start.unknownZone) ctx.notes.push({ uid, reason: `unknown TZID ${start.unknownZone}; read as ${ctx.timeZone}` });
  return start;
}

function durationOf(ctx: ReadContext, ev: VEventProps, start: ParsedDateValue, uid: string): number {
  const dtend = firstProp(ev, "DTEND");
  if (dtend) {
    const end = parseDateValue(dtend.value, dtend.params, ctx.timeZone);
    if (end) {
      const ms = start.allDay ? end.civil - start.civil : end.utc - start.utc;
      if (ms > 0) return ms;
      if (ms === 0) return start.allDay ? DAY : 0;
    }
    ctx.notes.push({ uid, reason: "DTEND before DTSTART; treated as no end" });
  }
  const dur = firstProp(ev, "DURATION");
  const ms = dur ? parseDuration(dur.value) : null;
  if (ms !== null && ms >= 0) return ms;
  return start.allDay ? DAY : 0;
}

function emitOccurrence(ctx: ReadContext, sourceIndex: number, start: ParsedDateValue, durationMs: number): void {
  const { timeZone } = ctx;
  const startUtc = start.allDay ? zonedToUtc(start.civil, timeZone) : start.utc;
  const endUtc = start.allDay ? zonedToUtc(start.civil + durationMs, timeZone) : start.utc + durationMs;
  if (endUtc <= ctx.fromMs || startUtc >= ctx.toMs) return;
  ctx.occurrences.push({
    sourceIndex,
    startUtc,
    endUtc,
    allDay: start.allDay,
    start: start.allDay ? isoDate(start.civil) : isoInZone(startUtc, timeZone),
    end: start.allDay ? isoDate(start.civil + durationMs - DAY) : isoInZone(endUtc, timeZone),
  });
}

function addSource(ctx: ReadContext, ev: VEventProps): number {
  const rawLocation = cleanText(textOf(ev, "LOCATION"));
  const description = textOf(ev, "DESCRIPTION");
  const urlProp = firstProp(ev, "URL")?.value.trim() || null;
  const url = pickUrl({ urlProp, description, location: rawLocation });
  const location = rawLocation && !URL_ONLY.test(rawLocation) ? rawLocation : null;
  ctx.sources.push({
    uid: uidOf(ev),
    title: cleanText(textOf(ev, "SUMMARY")),
    location,
    url,
    description,
    inPerson: isInPerson(location),
    recurring: Boolean(firstProp(ev, "RRULE")),
  });
  return ctx.sources.length - 1;
}

function recurrenceSet(
  ctx: ReadContext,
  ev: VEventProps,
  start: ParsedDateValue,
  own: Map<string | number, VEventProps>,
): ParsedDateValue[] | null {
  const tz = start.allDay ? ctx.timeZone : start.tz;
  const toUtc = (civil: number): number => zonedToUtc(civil, tz);
  const candidates: ParsedDateValue[] = [
    start.allDay ? { civil: start.civil, tz, allDay: true, utc: start.civil } : { civil: start.civil, tz: start.tz, allDay: false, utc: start.utc },
  ];
  const rruleProp = firstProp(ev, "RRULE");
  if (rruleProp) {
    const uid = uidOf(ev);
    const rule = parseRrule(rruleProp.value);
    if (rule.unsupported.length > 0) {
      ctx.notes.push({ uid, reason: `recurrence not expanded (${rule.unsupported.join(", ")}); series skipped` });
      return null;
    }
    let untilUtc: number | undefined;
    if (rule.until) {
      const until = parseDateValue(rule.until, {}, start.tz);
      if (!until) {
        ctx.notes.push({ uid, reason: `unreadable UNTIL ${rule.until}` });
        return null;
      }
      untilUtc = until.allDay ? zonedToUtc(until.civil + DAY - 1, start.tz) : until.utc;
    }
    try {
      const civils = expandRrule(rule, { startCivil: start.civil, horizonCivil: ctx.horizonCivil, untilUtc, toUtc });
      for (const civil of civils) {
        candidates.push(start.allDay ? { civil, tz, allDay: true, utc: civil } : { civil, tz, allDay: false, utc: toUtc(civil) });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      ctx.notes.push({ uid, reason: `recurrence not expanded (${msg}); series skipped` });
      return null;
    }
  }
  for (const d of parseDateList(ev.RDATE, start.tz)) {
    candidates.push(start.allDay ? { civil: d.civil, tz, allDay: true, utc: d.civil } : { civil: d.civil, tz: d.tz, allDay: false, utc: d.utc });
  }

  const exdates = parseDateList(ev.EXDATE, start.tz);
  const exUtc = new Set(exdates.filter((d) => !d.allDay).map((d) => d.utc));
  const exDays = new Set(exdates.filter((d) => d.allDay).map((d) => isoDate(d.civil)));
  const seen = new Set<string>();
  const instances: ParsedDateValue[] = [];
  for (const inst of candidates) {
    const day = isoDate(inst.civil);
    const key = start.allDay ? `d:${day}` : `t:${inst.utc}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (exUtc.has(inst.utc) || exDays.has(day)) continue;
    if (own.has(start.allDay ? day : inst.utc)) continue;
    instances.push(inst);
  }
  instances.sort((a, b) => a.utc - b.utc);
  return instances;
}

export function readFeed(
  text: string,
  { fromMs, toMs, timeZone }: { fromMs: number; toMs: number; timeZone: string },
): FeedReadResult {
  const cal = parseCalendar(text);
  const ctx: ReadContext = {
    fromMs,
    toMs,
    timeZone,
    horizonCivil: civilInZone(toMs, timeZone) + 2 * DAY,
    sources: [],
    occurrences: [],
    notes: [],
  };

  const overrides = new Map<string, Map<string | number, VEventProps>>();
  const masters: VEventProps[] = [];
  for (const ev of cal.events) {
    const rid = firstProp(ev, "RECURRENCE-ID");
    const uid = uidOf(ev);
    if (rid && uid) {
      const at = parseDateValue(rid.value, rid.params, ctx.timeZone);
      if (!at) {
        ctx.notes.push({ uid, reason: `unreadable RECURRENCE-ID ${rid.value}` });
        continue;
      }
      if (!overrides.has(uid)) overrides.set(uid, new Map());
      overrides.get(uid)?.set(at.allDay ? isoDate(at.civil) : at.utc, ev);
    } else {
      masters.push(ev);
    }
  }

  for (const ev of masters) {
    const uid = uidOf(ev);
    const start = startOf(ctx, ev, uid);
    if (!start) continue;
    const duration = durationOf(ctx, ev, start, uid);
    const instances = recurrenceSet(ctx, ev, start, overrides.get(uid) ?? new Map());
    if (!instances || instances.length === 0 || isHidden(ev)) continue;
    const sourceIndex = addSource(ctx, ev);
    for (const at of instances) emitOccurrence(ctx, sourceIndex, at, duration);
  }

  const masterUids = new Set(masters.map(uidOf));
  for (const [uid, byKey] of overrides) {
    if (!masterUids.has(uid)) ctx.notes.push({ uid, reason: "override without its series; listed on its own" });
    for (const ev of byKey.values()) {
      if (isHidden(ev)) continue;
      const start = startOf(ctx, ev, uid);
      if (!start) continue;
      emitOccurrence(ctx, addSource(ctx, ev), start, durationOf(ctx, ev, start, uid));
    }
  }

  ctx.occurrences.sort(
    (a, b) =>
      a.startUtc - b.startUtc ||
      (ctx.sources[a.sourceIndex]?.title ?? "").localeCompare(ctx.sources[b.sourceIndex]?.title ?? ""),
  );
  return { sources: ctx.sources, occurrences: ctx.occurrences, notes: ctx.notes };
}
