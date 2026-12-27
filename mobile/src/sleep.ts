export type Minute = {
  stage: number;
  hr?: number;
  rr?: number;
  snoring?: number;
  mvt_score?: number;
  /** Heart rate variability (SDNN, ms). Filtered by recording quality. */
  sdnn?: number;
  /** Chest movement rate in breaths per minute. */
  chest?: number;
};
export type Session = {
  start: number;
  minutes: Minute[];
  /** Where the recording came from, such as "Sleep Pad" or "Withings archive". */
  sources?: string[];
};
/** alternatives: other recordings of the main sleep that disagree with it. */
export type Night = Session & { naps?: Session[]; alternatives?: Session[] };
export const vitals = ["hr", "rr", "snoring", "mvt_score", "sdnn", "chest"] as const;
export type Segment = {
  startdate: number;
  enddate: number;
  state: number;
  model_id?: number;
} & Partial<Record<(typeof vitals)[number], Record<string, number>>>;
export const stages = ["Awake", "Light", "Deep", "REM"];
export const colors = ["#ffb171", "#548dff", "#6158ec", "#47decd"];
export const order = [0, 3, 1, 2];
export const day = 86400;
export const mean = (a: number[]) => {
  const v = a.filter(Number.isFinite);
  return v.reduce((s, n) => s + n, 0) / v.length;
};
export function duration(n: number) {
  if (!Number.isFinite(n)) return "—";
  const m = Math.round(Math.abs(n));
  return (n < 0 ? "−" : "") + (m >= 60 ? Math.floor(m / 60) + "h " : "") + (m % 60) + "m";
}
export const heartColor = "#ff839f";
/** Color for a night's time asleep and its range bar: red under 6h, orange under 7h or over 9h, else teal. */
export function asleepColor(minutes: number) {
  const h = Math.round(minutes) / 60;
  return h < 6 ? heartColor : h < 7 || h > 9 ? colors[0] : colors[3];
}
export const timeAsleep = (n: Session) => n.minutes.filter(isSleep).length;
/** Fill of a night's calendar bar, from 0 to 100. A full bar means the goal was met. */
export const goalShare = (minutes: number, goal: number) =>
  Math.min(100, Math.max(0, (100 * minutes) / goal));
/** What each calendar bar color means, matching asleepColor. */
export const asleepKey = [
  { color: colors[3], text: "7–9h" },
  { color: colors[0], text: "6–7h or over 9h" },
  { color: heartColor, text: "Under 6h" },
];
/** Hours that split the sleep range bar. The third band is the recommended 7–9 hours. */
export const sleepLimits = [6, 7, 9];
/** Where a night's time asleep falls on a bar of four equal-width bands. */
export function sleepRange(minutes: number) {
  const m = Math.round(minutes);
  const band = m < 360 ? 0 : m < 420 ? 1 : m <= 540 ? 2 : 3;
  // The outer bands run from 0 hours and to 12 hours.
  const edges = [0, ...sleepLimits, 12].map((h) => h * 60);
  const within = Math.min(1, (m - edges[band]) / (edges[band + 1] - edges[band]));
  return {
    band,
    /** Marker position along the whole bar, from 0 to 100. */
    at: (band + within) * 25,
    color: asleepColor(m),
    text:
      band < 2
        ? "Try getting to bed earlier or getting up later."
        : band === 2
          ? "You slept within the recommended 7–9 hours."
          : "You slept longer than the recommended 7–9 hours.",
  };
}
export function clock(t: number) {
  return new Date(t * 1000).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}
export function wake(n: Night) {
  return n.start + n.minutes.length * 60;
}
export function date(n: Night) {
  return new Date(wake(n) * 1000).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}
function calendar(n: Night) {
  const d = new Date(wake(n) * 1000);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
}
const isSleep = (m: Minute) => m.stage >= 1 && m.stage <= 5;
/** Drop the awake or unscored minutes before falling asleep and after the final wake. */
export function trim(n: Night): Night {
  const first = n.minutes.findIndex(isSleep);
  if (first < 0) return n;
  let last = n.minutes.length - 1;
  while (last > first && !isSleep(n.minutes[last])) last--;
  if (first === 0 && last === n.minutes.length - 1) return n;
  return { ...n, start: n.start + first * 60, minutes: n.minutes.slice(first, last + 1) };
}
/** Label every session in these nights with a source. */
export function tag(ns: Night[], source: string): Night[] {
  const label = <T extends Session>(n: T): T => ({
    ...n,
    sources: [...new Set([...(n.sources ?? []), source])],
  });
  return ns.map((n) => ({
    ...label(n),
    ...(n.naps ? { naps: n.naps.map(label) } : {}),
    ...(n.alternatives ? { alternatives: n.alternatives.map(label) } : {}),
  }));
}
/**
 * Two recordings are the same sleep when one lies within the other and, on every minute
 * they share, the stages match and every reading both have agrees. So a pad transfer cut
 * short is the same sleep as the full night. Archives truncate HR and RR to whole numbers
 * while the pad keeps a decimal, so readings within 1 of each other agree.
 */
export function same(a: Session, b: Session) {
  const [outer, inner] = a.minutes.length < b.minutes.length ? [b, a] : [a, b];
  const offset = (inner.start - outer.start) / 60;
  return (
    Number.isInteger(offset) &&
    offset >= 0 &&
    offset + inner.minutes.length <= outer.minutes.length &&
    inner.minutes.every((m, i) => {
      const o = outer.minutes[offset + i];
      return (
        m.stage === o.stage &&
        vitals.every((k) => m[k] == null || o[k] == null || Math.abs(m[k] - o[k]) < 1)
      );
    })
  );
}
/** The main sleep and each differing recording of it, each viewable as the night. */
export function recordings(n: Night): Night[] {
  const { alternatives = [], ...main } = n;
  return [main, ...alternatives.map((alt) => ({ ...alt, ...(n.naps ? { naps: n.naps } : {}) }))];
}
// Keep raw sessions paired with their edited views even when a trim moves the start.
export function recordingOptions(original: Night, current: Night) {
  const raw = recordings(original);
  const options = recordings(current).map((night, i) => ({
    original: raw[i],
    night,
    // A nap you added can be the only sleep on its date.
    isNap: isAddedNap(night),
    label: night.sources?.length || raw.length > 1 ? source(night, i) : "Main sleep",
  }));
  const naps = current.naps ?? [];
  naps.forEach((night, i) => {
    const name = naps.length > 1 ? "Nap " + (i + 1) : "Nap";
    options.push({
      original: original.naps![i],
      night,
      isNap: true,
      label: isAddedNap(night)
        ? name + (isCombined(night) ? " · Combined" : " · Added")
        : night.sources?.length
          ? name + " · " + source(night, i)
          : name,
    });
  });
  return options;
}
export function source(n: Session, i: number) {
  return n.sources?.length ? n.sources.join(" + ") : "Recording " + (i + 1);
}
/**
 * Fold two copies of the same sleep together over the longer one's span, keeping every
 * reading and the finer value. Where both have a reading, a's wins unless only b's is decimal.
 */
function combine(a: Session, b: Session): Session {
  const start = Math.min(a.start, b.start);
  const at = (n: Session, i: number) => n.minutes[i - (n.start - start) / 60];
  const minutes = Array.from({ length: (Math.max(wake(a), wake(b)) - start) / 60 }, (_, i) => {
    const m = at(a, i),
      o = at(b, i);
    if (!m || !o) return { ...(m ?? o)! };
    const out: Minute = { ...o, ...m };
    for (const k of vitals)
      if (Number.isInteger(m[k]) && o[k] != null && !Number.isInteger(o[k])) out[k] = o[k];
    return out;
  });
  const sources = [...new Set([...(a.sources ?? []), ...(b.sources ?? [])])];
  return { start, minutes, ...(sources.length ? { sources } : {}) };
}
/** Source of a night guessed from when the phone was put down and picked up. */
export const phoneEstimate = "Phone estimate";
export const isEstimate = (n: Session) => n.sources?.length === 1 && n.sources[0] === phoneEstimate;
const addedSources = { nap: "Added nap", sleep: "Added sleep" };
const combinedSources = { nap: "Combined nap", sleep: "Combined sleep" };
const from = (n: Session, ...names: string[]) => names.includes(n.sources?.[0] ?? "");
export const isAddedNap = (n: Session) => from(n, addedSources.nap, combinedSources.nap);
/** Added sleep that joins two or more times taken from phone use. */
export const isCombined = (n: Session) => from(n, ...Object.values(combinedSources));
/** A phone estimate, alone or combined with other times. */
const hasEstimate = (n: Session) =>
  isEstimate(n) || (isCombined(n) && !!n.sources?.includes(phoneEstimate));
export const isAdded = (n: Session) => isCombined(n) || from(n, ...Object.values(addedSources));
/** Sleep taken from phone use has times but no stages or readings. */
export const timesOnly = (n: Session) => isEstimate(n) || isAdded(n);
/** Whether a night's main sleep can count in Trends and averages. */
const counted = (n: Session) => !isEstimate(n) && !isAddedNap(n);
// Keep one calendar entry per wake date, with separate, non-overlapping sessions.
// Prefer the longest recording, breaking ties in favor of the latest import. Copies of the
// same sleep are combined, including a copy cut short. Differing recordings of main sleep
// are kept as alternatives; differing copies of a nap are dropped.
// A phone estimate only stands in for a missing night: the longest one for a wake date is kept
// until a recording overlaps it or that date has a recording of at least three hours.
export function merge(ns: Night[]): Night[] {
  const byDate = new Map<number, Session[]>();
  const estimates: Session[] = [];
  for (const { naps = [], alternatives = [], ...main } of ns) {
    for (const session of [main, ...alternatives, ...naps]) {
      const n = trim(session);
      if (!n.minutes.some(isSleep)) continue;
      if (isEstimate(n)) {
        estimates.push(n);
        continue;
      }
      const key = calendar(n);
      const bucket = byDate.get(key) ?? [];
      bucket.push(n);
      byDate.set(key, bucket);
    }
  }
  const recorded = [...byDate.values()].flat();
  for (const n of estimates.sort((a, b) => b.minutes.length - a.minutes.length)) {
    const key = calendar(n);
    const bucket = byDate.get(key) ?? [];
    if (
      recorded.some((o) => o.start < wake(n) && n.start < wake(o)) ||
      bucket.some((o) => isEstimate(o) || o.minutes.length >= Math.min(180, n.minutes.length))
    )
      continue;
    byDate.set(key, [...bucket, n]);
  }
  const result: Night[] = [];
  for (const bucket of byDate.values()) {
    const groups: Session[][] = [];
    for (const n of bucket.reverse().sort((a, b) => b.minutes.length - a.minutes.length)) {
      const group = groups.find((g) => g.some((o) => o.start < wake(n) && n.start < wake(o)));
      if (!group) groups.push([n]);
      else {
        const i = group.findIndex((o) => same(o, n));
        if (i < 0) group.push(n);
        else group[i] = combine(group[i], n);
      }
    }
    const [[main, ...alternatives], ...rest] = groups;
    const naps = rest.map((g) => g[0]).sort((a, b) => a.start - b.start);
    result.push({
      ...main,
      ...(naps.length ? { naps } : {}),
      ...(alternatives.length ? { alternatives } : {}),
    });
  }
  return result.sort((a, b) => b.start - a.start);
}
/** Android usage events: screen on and off, lock screen shown and hidden, shutdown and startup. */
const usage = { on: 15, off: 16, locked: 17, unlocked: 18, shutdown: 26, startup: 27 };
/** A time the phone stayed locked, in unix seconds. */
export type Lock = { from: number; to: number };
/**
 * Every stretch between putting the phone down and next unlocking it, from [time in ms, event
 * type] pairs, oldest first. Waking the screen without unlocking doesn't end a stretch.
 */
export function phoneLocks(events: [number, number][]): Lock[] {
  let screen = false,
    // Without any lock events the phone has no lock screen, so a lit screen means use.
    locked = events.some(([, type]) => type === usage.locked || type === usage.unlocked),
    using = false,
    // Unknown until the first use seen ends, so a stretch cut off by the oldest event is skipped.
    down: number | undefined;
  const idle: Lock[] = [];
  for (const [ms, type] of events) {
    if (type === usage.on) screen = true;
    else if (type === usage.locked) locked = true;
    else if (type === usage.unlocked) locked = false;
    else if (type === usage.off || type === usage.shutdown || type === usage.startup)
      screen = false;
    const next = screen && !locked;
    if (next === using) continue;
    using = next;
    const at = Math.round(ms / 60000) * 60;
    if (!next) down = at;
    else if (down !== undefined) {
      idle.push({ from: down, to: at });
      down = undefined;
    }
  }
  return idle;
}
/**
 * Guess nights from the same events. Each is an overnight stretch of 3 to 14 hours with the
 * phone locked. One check of up to 3 minutes between midnight and 6 AM with 90 minutes idle on
 * each side doesn't end a night; it counts as awake.
 */
export function phoneNights(events: [number, number][]): Night[] {
  const idle = phoneLocks(events);
  const nights: { from: number; to: number; checks: [number, number][] }[] = [];
  for (const [i, { from, to }] of idle.entries()) {
    const last = nights.at(-1),
      before = idle[i - 1];
    if (
      last &&
      from - before.to <= 180 &&
      new Date(before.to * 1000).getHours() < 6 &&
      before.to - before.from >= 5400 &&
      to - from >= 5400
    ) {
      last.checks.push([before.to, from]);
      last.to = to;
    } else nights.push({ from, to, checks: [] });
  }
  return nights.flatMap(({ from, to, checks }) => {
    const middle = new Date(((from + to) / 2) * 1000).getHours();
    if (to - from < 3 * 3600 || to - from > 14 * 3600 || (middle >= 10 && middle < 22)) return [];
    const minutes = Array.from({ length: (to - from) / 60 }, (_, i) => {
      const t = from + i * 60;
      return { stage: checks.some(([a, b]) => t >= a && t < b) ? 0 : 5 };
    });
    return [{ start: from, minutes, sources: [phoneEstimate] }];
  });
}
/** Combine saved lock times with newly read ones, dropping those that ended before `since`. */
export function mergeLocks(saved: Lock[], found: Lock[], since: number) {
  return [...new Map([...saved, ...found].map((l) => [l.from, l])).values()]
    .filter((l) => l.to > since)
    .sort((a, b) => a.from - b.from);
}
/** Lock times of at least `min` minutes that ended on this local date, as sessions to trim. */
export function lockBlocks(locks: Lock[], on: Date, min: number): Session[] {
  return locks
    .filter(
      ({ from, to }) =>
        to - from >= Math.max(1, min) * 60 &&
        to - from <= day &&
        new Date(to * 1000).toDateString() === on.toDateString(),
    )
    .map(({ from, to }) => stretch(from, to));
}
const stretch = (start: number, end: number): Session => ({
  start,
  minutes: Array.from({ length: (end - start) / 60 }, () => ({ stage: 5 })),
});
export const overlaps = (a: Session, b: Session) => a.start < wake(b) && b.start < wake(a);
/** Sleep added by hand, keyed by start. It lives with the settings, apart from recordings. */
export type AddedSleep = {
  end: number;
  nap: boolean;
  /** For combined sleep, the times asleep and what each came from. The rest is awake. */
  parts?: SleepPart[];
};
const partKinds = ["estimate", "nap", "sleep"] as const;
export type SleepPart = { start: number; end: number; from: (typeof partKinds)[number] };
type Span = { start: number; end: number };
/** Every unbroken stretch asleep. */
function asleepSpans(n: Session): Span[] {
  const spans: Span[] = [];
  n.minutes.forEach((m, i) => {
    if (!isSleep(m)) return;
    const start = n.start + i * 60,
      last = spans.at(-1);
    if (last?.end === start) last.end += 60;
    else spans.push({ start, end: start + 60 });
  });
  return spans;
}
/** One session covering all the spans, awake between them. */
function joinSpans(spans: Span[]): Session {
  const start = Math.min(...spans.map((p) => p.start)),
    end = Math.max(...spans.map((p) => p.end));
  const minutes = Array.from({ length: (end - start) / 60 }, (_, i) => {
    const t = start + i * 60;
    return { stage: spans.some((p) => t >= p.start && t < p.end) ? 5 : 0 };
  });
  return { start, minutes };
}
/** What combining these would give, or null for fewer than two or a span over 24 hours. */
export function joinSleep(ns: Session[]): Session | null {
  if (ns.length < 2) return null;
  const joined = joinSpans(ns.flatMap(asleepSpans));
  return joined.minutes.length * 60 <= day ? joined : null;
}
/**
 * Show added sleep alongside the recordings without changing any of them. An added nap joins
 * its date's naps. Added sleep becomes another recording to approve, or the main sleep if its
 * date has nothing else; the first one added that day stays first. Combined sleep takes the
 * place of the phone estimate it includes.
 */
export function withAdded(nights: Night[], { added, changed }: Settings): Night[] {
  const list = Object.entries(added);
  if (!list.length) return nights;
  const when = (start: string) => changed["added:" + start] ?? 0;
  list.sort(([a, x], [b, y]) => +x.nap - +y.nap || when(a) - when(b));
  const byDate = new Map(nights.map((n) => [calendar(n), n]));
  for (const [start, { end, nap, parts }] of list) {
    const guessed = !!parts?.some((p) => p.from === "estimate");
    const session = {
      ...(parts ? joinSpans(parts) : stretch(+start, end)),
      sources: [
        (parts ? combinedSources : addedSources)[nap ? "nap" : "sleep"],
        ...(guessed ? [phoneEstimate] : []),
      ],
    };
    const key = calendar(session);
    const n = byDate.get(key);
    if (!n) byDate.set(key, session);
    else if (isEstimate(n) && overlaps(n, session) && guessed)
      byDate.set(key, { ...n, ...session });
    else if (nap)
      byDate.set(key, {
        ...n,
        naps: [...(n.naps ?? []), session].sort((a, b) => a.start - b.start),
      });
    else byDate.set(key, { ...n, alternatives: [...(n.alternatives ?? []), session] });
  }
  return [...byDate.values()].sort((a, b) => b.start - a.start);
}
/**
 * Add estimates for nights nothing recorded. `added` lists the ones that were new and kept.
 * A date where you added sleep isn't missing, so it gets no new estimate.
 */
export function addEstimates(nights: Night[], found: Night[], byHand: Settings["added"] = {}) {
  const saved = new Set(nights.map(calendar));
  const taken = new Set(
    Object.entries(byHand)
      .filter(([, a]) => !a.nap)
      .map(([start, a]) => calendar(stretch(+start, a.end))),
  );
  const estimates = found.filter((n) => saved.has(calendar(n)) || !taken.has(calendar(n)));
  const has = (ns: Night[], n: Night) =>
    ns.some((o) => isEstimate(o) && o.start === n.start && o.minutes.length === n.minutes.length);
  const merged = merge([...nights, ...estimates]);
  const added = estimates.filter((n) => has(merged, n) && !has(nights, n));
  return { nights: added.length ? merged : nights, added };
}
export function parse(data: unknown): Night[] {
  const raw = data as { body?: { series?: Segment[] }; series?: Segment[] };
  const series = raw?.body?.series ?? raw?.series;
  if (Array.isArray(series)) return normalize(series);
  const valid = (n: Session) =>
    (n?.sources === undefined ||
      (Array.isArray(n.sources) &&
        n.sources.length <= 10 &&
        n.sources.every((s) => typeof s === "string" && s.length <= 40))) &&
    Number.isSafeInteger(n?.start) &&
    n.start > 0 &&
    n.start < 1e10 &&
    Array.isArray(n.minutes) &&
    n.minutes.length > 0 &&
    n.minutes.length <= 1440 &&
    n.minutes.every(
      (m) =>
        Number.isInteger(m?.stage) &&
        m.stage >= -1 &&
        m.stage <= 15 &&
        vitals.every((k) => !(k in m) || Number.isFinite(m[k])),
    );
  if (
    !Array.isArray(data) ||
    !data.length ||
    !data.every(
      (n: Night) =>
        valid(n) &&
        [n.naps, n.alternatives].every(
          (list) => list === undefined || (Array.isArray(list) && list.every(valid)),
        ),
    )
  )
    throw Error("Choose a MySleep export or Withings Sleep v2 Get JSON.");
  const result = merge(data);
  if (!result.length) throw Error("No sleep sessions found.");
  return result;
}
export function normalize(series: Segment[]) {
  const nights: Night[] = [];
  for (const s of [...series].sort((a, b) => a.startdate - b.startdate)) {
    if (
      !Number.isSafeInteger(s.startdate) ||
      !Number.isSafeInteger(s.enddate) ||
      s.startdate <= 0 ||
      s.enddate <= s.startdate ||
      s.enddate - s.startdate > day ||
      !Number.isInteger(s.state)
    )
      throw Error("Invalid Withings sleep interval.");
    if (s.model_id && ![60, 61, 63].includes(s.model_id)) continue;
    let n = nights.at(-1);
    if (!n || s.startdate - wake(n) > 3600 || s.enddate - n.start > day) {
      n = { start: s.startdate, minutes: [] };
      nights.push(n);
    }
    const start = n.start;
    while (n.minutes.length < Math.round((s.enddate - start) / 60)) n.minutes.push({ stage: -1 });
    for (let j = Math.round((s.startdate - start) / 60); j < n.minutes.length; j++)
      n.minutes[j].stage = s.state;
    for (const key of vitals) {
      for (const [t, v] of Object.entries(s[key] ?? {})) {
        const m = n.minutes[Math.floor((+t - start) / 60)];
        // Zero is a real snoring or movement value but a missing reading for the rest.
        if (
          m &&
          Number.isFinite(v) &&
          v >= 0 &&
          (key === "snoring" || key === "mvt_score" || v > 0)
        )
          m[key] = v;
      }
    }
  }
  const result = merge(nights).filter((n) => n.minutes.some((m) => isSleep(m)));
  if (!result.length) throw Error("No recorded mat sleep found in this file or date range.");
  return result;
}
export function respiratoryRate(m: Minute) {
  return m.rr != null && m.rr > 0 ? m.rr : m.chest != null && m.chest > 0 ? m.chest : NaN;
}
export function breaths(value: number) {
  return Number.isFinite(value) ? value.toFixed(1) + " br/min" : "—";
}
export function stats(n: Night) {
  let awakenings = 0,
    longest = 0,
    run = 0,
    awake = 0,
    awakeSinceSleep = false;
  // Only explicitly awake minutes between sleep periods count. Gaps break a
  // continuous stretch but are not evidence of an awakening.
  for (const m of trim(n).minutes) {
    if (isSleep(m)) {
      awakeSinceSleep = false;
      longest = Math.max(longest, ++run);
      continue;
    }
    if (m.stage === 0) {
      if (!awakeSinceSleep && longest) awakenings++;
      awakeSinceSleep = true;
      awake++;
    }
    run = 0;
  }
  const napMinutes = (n.naps ?? []).reduce(
    (sum, nap) => sum + nap.minutes.filter(isSleep).length,
    0,
  );

  const asleep = n.minutes.filter(isSleep);
  const total = asleep.length,
    efficiency = (100 * total) / n.minutes.length;
  const time = new Date(n.start * 1000);
  const bed = ((time.getHours() + 12) % 24) * 60 + time.getMinutes() - 720;
  const hr = mean(asleep.map((m) => m.hr!)),
    sdnn = mean(asleep.map((m) => m.sdnn!)),
    rr = mean(asleep.map(respiratoryRate));
  const counts = stages.map((_, i) => n.minutes.filter((m) => m.stage === i).length);
  const snore = n.minutes.some((m) => m.snoring != null)
    ? n.minutes.reduce((s, m) => s + (m.snoring ?? 0), 0) / 60
    : NaN;
  return {
    total,
    awakenings,
    awake,
    longest,
    napMinutes,
    efficiency,
    bed,
    hr,
    sdnn,
    chest: mean(asleep.map((m) => m.chest!)),
    separateChest: n.minutes.some((m) => m.chest != null && m.rr != null && m.rr !== m.chest),
    rr,
    counts,
    snore,
    /** Mean movement score (0–255) per sleeping minute. */
    movement: mean(asleep.map((m) => m.mvt_score!)),
    deep: counts[2],
    rem: counts[3],
    weekend: [0, 6].includes(new Date(wake(n) * 1000).getDay()),
  };
}
export function report(nights: Night[], goal = 480) {
  const n = nights[0],
    s = stats(n);
  const past = nights
    .slice(1)
    .filter((v) => counted(v) && calendar(n) - calendar(v) <= 30)
    .map(stats);
  const avg = (key: "total" | "efficiency" | "hr" | "rr" | "bed" | "snore") =>
    mean(past.map((v) => v[key]));
  const diff = Math.abs(s.bed - avg("bed"));
  const parts = [
    {
      label: "Duration",
      value: Math.round(60 * Math.min(1, s.total / goal)),
      max: 60,
      detail: duration(s.total) + " of " + duration(goal) + " goal",
    },
    {
      label: "Efficiency",
      value: Math.round((25 * s.efficiency) / 100),
      max: 25,
      detail: s.efficiency.toFixed(1) + "% of time in bed asleep",
    },
    {
      label: "Timing",
      value: past.length ? Math.round(15 * Math.max(0, 1 - diff / 120)) : 0,
      max: past.length ? 15 : 0,
      detail: past.length ? duration(diff) + " from usual bedtime" : "Needs an earlier night",
    },
  ];
  const score = Math.round(
    (100 * parts.reduce((a, p) => a + p.value, 0)) / parts.reduce((a, p) => a + p.max, 0),
  );
  return { s, avg, score, parts, count: past.length };
}
export const formula =
  "Points scale linearly with your sleep goal (60) and efficiency (25). Timing starts at 15 and loses one point every 8 minutes from your prior 30-day mean bedtime, down to zero. Each part is rounded. Without history the first 85 points are scaled to 100.";
const habits = "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits";
const quality =
  "https://www.thensf.org/wp-content/uploads/2025/03/ANSI-CTA-NSF-2110-FINAL.pdf#page=12";
const breathing = {
  text: "Typical during sleep · 12–20 breaths/min",
  url: "https://www.sleepfoundation.org/sleep-apnea/sleep-respiratory-rate",
};
export const sleepGuide = {
  text: "Recommended for adults · 7–9 hours a night",
  url: "https://www.nhlbi.nih.gov/health/sleep/how-much-sleep",
};
export type SleepGuide = typeof sleepGuide;
/**
 * Phone estimates and days with only an added nap are left out, so `recent` is empty when
 * nothing else was recorded.
 */
export function trends(all: Night[], days: number, goal = 480) {
  const ns = all.filter(counted);
  const recent = ns.filter((n) => calendar(ns[0]) - calendar(n) < days).reverse();
  const rows = recent.map(stats);
  const averageSleep = mean(rows.map((r) => r.total));
  const beds = mean(rows.map((r) => r.bed));
  const dailyBalances = rows.map((r) => r.total + r.napMinutes - goal);
  const balance = dailyBalances.reduce((sum, minutes) => sum + minutes, 0);
  const metrics = [
    {
      name: "Estimated Sleep Debt",
      guide: {
        text: "Extra sleep and naps offset shorter nights across the selected period. Only recorded days count.",
        url: sleepGuide.url,
      },
      unit: "Minutes above (+) or below (−) goal",
      value: duration(Math.max(0, -balance)),
      data: dailyBalances,
      note: "Net shortfall · " + duration(goal) + " daily goal",
      color: colors[0],
    },
    {
      name: "Bedtime consistency",
      guide: {
        text: "Aim for the same bedtime daily, within about 1 hour on weekends.",
        url: habits,
      },
      unit: "Minutes from midnight",
      value: "±" + duration(Math.sqrt(mean(rows.map((r) => (r.bed - beds) ** 2)))),
      data: rows.map((r) => r.bed),
      note: "Standard deviation of bedtimes",
      color: colors[3],
    },
    {
      name: "Resting heart rate",
      guide: {
        text: "Typical during sleep · 50–75 bpm",
        url: "https://health.clevelandclinic.org/sleeping-heart-rate",
      },
      unit: "Beats per minute",
      value: reading(mean(rows.map((r) => r.hr)), "bpm"),
      data: rows.map((r) => r.hr),
      note: "Estimated by mean sleeping pulse",
      color: heartColor,
    },
    ...[2, 1, 3].map((stage) => {
      const data = rows.map((r) => r.counts[stage]);
      // Light sleep combines N1 and N2. These are illustrative adult proportions.
      const percent = stage === 1 ? 50 : 25;
      return {
        unit: "Minutes",
        name: stages[stage] + " sleep",
        guide: {
          text: `Typical · About ${percent}% of sleep (≈${duration((averageSleep * percent) / 100)} at your average sleep duration)`,
          url: "https://my.clevelandclinic.org/health/body/12148-sleep-basics",
        },
        value: duration(mean(data)),
        data,
        note: "Average per recorded night",
        color: colors[stage],
      };
    }),
    {
      name: "Sleep efficiency",
      guide: { text: "Good sleep quality · 85% or more of time in bed asleep", url: quality },
      unit: "Percent",
      value: Math.round(mean(rows.map((r) => r.efficiency))) + "%",
      data: rows.map((r) => r.efficiency),
      note: "Asleep / time in bed",
      color: colors[1],
    },
    {
      name: "Respiratory rate",
      guide: breathing,
      unit: "Breaths per minute",
      value: breaths(mean(rows.map((r) => r.rr))),
      data: rows.map((r) => r.rr),
      note: "Mean sleeping rate · nights with readings",
      color: "#47decd",
    },
    {
      name: "Chest movement rate",
      guide: breathing,
      unit: "Breaths per minute",
      value: breaths(mean(rows.map((r) => r.chest))),
      data: rows.map((r) => r.chest),
      note: "Mean sleeping rate · nights with readings",
      color: "#47decd",
    },
    {
      name: "HRV (SDNN)",
      guide: {
        text: "Personal measure · Aging, stress and too little sleep lower it. Compare with your own nights.",
        url: "https://my.clevelandclinic.org/health/symptoms/21773-heart-rate-variability-hrv",
      },
      unit: "Milliseconds",
      value: trendReading("Milliseconds", mean(rows.map((r) => r.sdnn))),
      data: rows.map((r) => r.sdnn),
      note: "Mean sleeping HRV · nights with readings",
      color: "#b694ff",
    },
    {
      name: "Snoring",
      guide: {
        text: "Light, occasional snoring is usually harmless. Frequent snoring can signal a breathing disorder.",
        url: "https://www.sleepfoundation.org/snoring",
      },
      unit: "Minutes",
      value: duration(mean(rows.map((r) => r.snore))),
      data: rows.map((r) => r.snore),
      note: "Average per night · nights with readings",
      color: colors[0],
    },
    {
      name: "Movement",
      guide: {
        text: "Moving in your sleep is normal · Adults average about 1.6 position shifts an hour in bed",
        url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5677378/",
      },
      unit: "Movement score",
      value: trendReading("Movement score", mean(rows.map((r) => r.movement))),
      data: rows.map((r) => r.movement),
      note: "Mean score per sleeping minute (0–255) · nights with readings",
      color: "#89aaff",
    },
    {
      name: "Awakenings",
      guide: {
        text: "Quality benchmark · 0–1 wake periods over 5 minutes per night. This chart also counts shorter ones.",
        url: quality,
      },
      unit: "Awakenings",
      value: mean(rows.map((r) => r.awakenings)).toFixed(1),
      data: rows.map((r) => r.awakenings),
      note: "Average per main sleep session",
      color: colors[0],
    },
    {
      name: "Naps",
      guide: { text: "If you nap, aim for 20 minutes or less per nap.", url: habits },
      unit: "Minutes",
      value: duration(rows.reduce((sum, r) => sum + r.napMinutes, 0)),
      data: rows.map((r) => r.napMinutes),
      note: "Total sleep outside the main session",
      color: colors[1],
    },
  ];
  const summarize = (name: string, nights: typeof rows) => ({
    name,
    count: nights.length,
    total: duration(mean(nights.map((v) => v.total))),
    eff: reading(mean(nights.map((v) => v.efficiency)), "%"),
  });
  const groups = [
    summarize("All days", rows),
    summarize(
      "Weekday",
      rows.filter((v) => !v.weekend),
    ),
    summarize(
      "Weekend",
      rows.filter((v) => v.weekend),
    ),
  ];
  // A source without a sensor, such as a ring without HRV, leaves no line to draw.
  return { metrics: metrics.filter((m) => m.data.some(Number.isFinite)), groups, recent };
}
/** Match the evenly spaced samples in line(), including drags past either edge. */
/** A time on the axis, in minutes from midnight. Evenings before it are negative. */
export function timeOfDay(minutes: number, short = false) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(m / 60);
  return (
    (hour % 12 || 12) +
    (short ? "" : ":" + String(m % 60).padStart(2, "0")) +
    (hour < 12 ? " AM" : " PM")
  );
}
export const bedColor = "#b694ff";
export const riseColor = colors[0];
/**
 * Main sleep on the seven wake dates ending with the first night, placed on one clock so
 * bedtimes, rise times and lengths line up. Phone estimates, combined or not, are placed too, but only recordings
 * set the rating and averages, which are NaN without any. Days with nothing else, or only an
 * added nap, stay as gaps. The first night can't be an added nap.
 */
export function regularity(all: Night[]) {
  const ns = all.filter((n) => !isAddedNap(n));
  const last = calendar(ns[0]);
  const slots = Array.from({ length: 7 }, (_, i) => {
    const key = last - 6 + i;
    const on = (options: Intl.DateTimeFormatOptions) =>
      new Date(key * day * 1000).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
    const labels = {
      weekday: on({ weekday: "short" }),
      date: on({ weekday: "short", month: "short", day: "numeric" }),
    };
    const n = ns.find((v) => calendar(v) === key);
    if (!n) return { ...labels, night: null };
    const from = new Date(n.start * 1000),
      to = new Date(wake(n) * 1000);
    const before = key - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate()) / 86400000;
    const night = {
      start: n.start,
      bed: from.getHours() * 60 + from.getMinutes() - before * 1440,
      rise: to.getHours() * 60 + to.getMinutes(),
      asleep: n.minutes.filter(isSleep).length,
      estimate: hasEstimate(n),
    };
    return { ...labels, night };
  });
  const placed = slots.flatMap((v) => v.night ?? []);
  const nights = placed.filter((v) => !v.estimate);
  const summarize = (key: "bed" | "rise" | "asleep") => {
    const values = nights.map((v) => v[key]);
    const avg = mean(values);
    return { avg, spread: Math.sqrt(mean(values.map((v) => (v - avg) ** 2))) };
  };
  const bed = summarize("bed"),
    rise = summarize("rise"),
    asleep = summarize("asleep");
  const lo = Math.floor(Math.min(...placed.map((v) => v.bed)) / 60) * 60,
    hi = Math.ceil(Math.max(...placed.map((v) => v.rise)) / 60) * 60;
  const step = hi - lo > 900 ? 360 : 180;
  const ticks: number[] = [];
  // Adding 0 turns a negative zero into midnight.
  for (let t = Math.ceil(lo / step) * step + 0; t <= hi; t += step) ticks.push(t);
  const spread = Math.max(bed.spread, rise.spread);
  const rating =
    nights.length < 3
      ? { label: "Not enough nights", color: undefined, text: "Needs 3 recorded nights to rate." }
      : spread <= 30
        ? {
            label: "Good",
            color: colors[3],
            text: "Your bed and rise times were consistent.",
          }
        : spread <= 60
          ? { label: "Fair", color: colors[0], text: "Your bed or rise times shifted somewhat." }
          : {
              label: "Irregular",
              color: heartColor,
              text: "Your bed or rise times shifted a lot.",
            };
  const compare = (value: number, avg: number, more: string, less: string) => {
    const d = Math.round(value - avg);
    return d ? duration(Math.abs(d)) + " " + (d > 0 ? more : less) : "average";
  };
  return {
    rating,
    count: nights.length,
    bed,
    rise,
    asleep,
    ticks,
    /** Vertical position of a time on the chart, from 0 at the top to 100. */
    at: (minutes: number) => (100 * (minutes - lo)) / (hi - lo),
    slots: slots.map(({ night, ...labels }) => ({
      ...labels,
      night: night && {
        ...night,
        times: timeOfDay(night.bed) + " – " + timeOfDay(night.rise),
        /** Null when no recording in the week gives an average to compare with. */
        versus: nights.length
          ? [
              "Bed " + compare(night.bed, bed.avg, "later", "earlier"),
              "Rise " + compare(night.rise, rise.avg, "later", "earlier"),
              "Sleep " + compare(night.asleep, asleep.avg, "longer", "shorter"),
            ].join(" · ")
          : null,
      },
    })),
    guide: {
      text: "Aim for the same bed and rise times daily, within about 1 hour on weekends.",
      url: habits,
    },
    note: "Rated by how far bed and rise times typically fall from their 7-day averages: Good within 30m, Fair within 1h. Main sleep only. Phone estimates are outlined and don’t count.",
  };
}
export function chartIndex(x: number, width: number, length: number) {
  if (width <= 0 || length <= 1) return 0;
  return Math.round(Math.max(0, Math.min(1, x / width)) * (length - 1));
}
/** The minute under a position on the stage timeline, where every minute has equal width. */
export function minuteAt(x: number, width: number, length: number) {
  if (width <= 0) return 0;
  return Math.max(0, Math.min(length - 1, Math.floor((x * length) / width)));
}
const stageName = (stage: number) =>
  stages[stage] ?? (stage === 15 ? "Out of bed" : stage === 5 ? "Asleep" : "Unclassified");
/** One recorded minute: its time, stage and heart rate. */
export function stageMinute(n: Session, i: number) {
  const m = n.minutes[i];
  return [clock(n.start + i * 60), stageName(m.stage), reading(m.hr!, "bpm")].join(" · ");
}
/** The unbroken stretch of one stage around a minute. `to` is the first minute after it. */
export function stageRun(n: Session, i: number) {
  const { stage } = n.minutes[i];
  let from = i,
    to = i + 1;
  while (from > 0 && n.minutes[from - 1].stage === stage) from--;
  while (to < n.minutes.length && n.minutes[to].stage === stage) to++;
  const hr = mean(n.minutes.slice(from, to).map((m) => m.hr!));
  return {
    from,
    to,
    hr,
    text: [
      clock(n.start + from * 60) + " – " + clock(n.start + to * 60),
      stageName(stage),
      duration(to - from),
      Number.isFinite(hr) ? "avg " + reading(hr, "bpm") : "no heart rate",
    ].join(" · "),
  };
}
export function trendReading(unit: string, v: number) {
  if (!Number.isFinite(v)) return "—";
  switch (unit) {
    case "Minutes from midnight":
      return v === 0
        ? "Midnight"
        : duration(Math.abs(v)) + (v < 0 ? " before midnight" : " after midnight");
    case "Minutes above (+) or below (−) goal":
      return v === 0 ? "At goal" : duration(Math.abs(v)) + (v < 0 ? " short" : " extra");
    case "Percent":
      return reading(v, "%");
    case "Beats per minute":
      return reading(v, "bpm");
    case "Breaths per minute":
      return breaths(v);
    case "Milliseconds":
      return reading(v, "ms");
    case "Movement score":
      return v.toFixed(1);
    case "Awakenings":
      return String(v);
    default:
      return duration(v);
  }
}
export const reading = (v: number, u: string) =>
  Number.isFinite(v) ? Math.round(v) + " " + u : "—";
/** Readings up to `bridge` positions apart are joined; wider gaps break the line. */
export function line(a: number[], h = 100, bridge = 1) {
  const valid = a.filter(Number.isFinite);
  const min = Math.min(...valid),
    max = Math.max(...valid);
  const y = (v: number) => (max === min ? h / 2 : h - 6 - ((h - 12) * (v - min)) / (max - min));
  let last = -Infinity;
  return a
    .map((v, i) => {
      if (!Number.isFinite(v)) return "";
      const joined = i - last <= bridge;
      last = i;
      return (
        (joined ? "L" : "M") +
        ((1000 * i) / Math.max(1, a.length - 1)).toFixed(2) +
        " " +
        y(v).toFixed(2) +
        "h0.1"
      );
    })
    .join("");
}
/**
 * How far apart readings may be and still join: one minute for a per-minute source, and
 * three of its usual intervals for one that samples less often, such as a ring.
 */
export function bridge(a: number[]) {
  const at = a.flatMap((v, i) => (Number.isFinite(v) ? [i] : []));
  const gaps = at
    .slice(1)
    .map((i, k) => i - at[k])
    .sort((x, y) => x - y);
  const usual = gaps[Math.floor(gaps.length / 2)] ?? 1;
  return usual > 1 ? 3 * usual : 1;
}
export function demo() {
  let seed = 124;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 31 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - 1 - i);
    d.setHours(22, Math.floor(i ? 30 + rand() * 95 : 54), 0, 0);
    const length = i ? Math.round(400 + rand() * 135) : 502;
    const minutes = Array.from({ length }, (_, j) => {
      const cycle = j % 96;
      const stage =
        j < 12 || j > length - 5 || cycle === 91 || (j >= 291 && j < 304)
          ? 0
          : cycle > 70 - j / 35
            ? 3
            : cycle > 18 && cycle < 48 - j / 18
              ? 2
              : 1;
      return {
        stage,
        hr: Math.round(
          57 +
            Math.sin(j / 13) * 3 +
            rand() * 4 +
            (stage === 0 ? 9 : stage === 2 ? -4 : 0) +
            (i % 5),
        ),
        rr: +(14 + Math.sin(j / 22) + rand() * 2 + (i % 3)).toFixed(1),
        snoring: cycle > 34 && cycle < 43 && rand() > 0.3 ? 50 : 0,
        mvt_score: rand() > (stage === 0 ? 0.58 : 0.94) ? Math.floor(rand() * 220) : 0,
      };
    });
    const start = d.getTime() / 1000;
    return {
      start,
      minutes,
      ...(i % 5 === 0
        ? { naps: [{ start: start + 15 * 3600, minutes: minutes.slice(14, 39) }] }
        : {}),
    };
  });
}

// Keep edits separate from imports so a fresh sync can still match the full recording.
// Earlier versions stored only the end timestamp.
export type SleepRange = { start: number; end: number };
export type WakeEdits = Record<number, number | SleepRange>;
export function earliestEnd(n: Night) {
  // The calendar groups nights by wake date. Keep the edited night on that date.
  const midnight = new Date(wake(n) * 1000);
  midnight.setHours(0, 0, 0, 0);
  return Math.max(
    n.minutes.findIndex(isSleep) + 1,
    1,
    Math.ceil((midnight.getTime() / 1000 - n.start) / 60),
  );
}
export function withWake(n: Night, edit?: number | SleepRange): Night {
  if (!edit) return n;
  const { start, end } = typeof edit === "number" ? { start: n.start, end: edit } : edit;
  const from = (start - n.start) / 60,
    to = (end - n.start) / 60;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= to ||
    to > n.minutes.length ||
    to < earliestEnd(n)
  )
    return n;
  if (from === 0 && to === n.minutes.length) return n;
  const minutes = n.minutes.slice(from, to);
  return minutes.some(isSleep) ? { ...n, start, minutes } : n;
}

export function timeField(timestamp: number) {
  const d = new Date(timestamp * 1000);
  const h = d.getHours();
  return (h % 12 || 12) + ":" + String(d.getMinutes()).padStart(2, "0") + (h < 12 ? " AM" : " PM");
}

export function timeDigits(text: string) {
  const digits = text.replace(/\D/g, "").slice(0, 4);
  if (digits.length < 3) return digits;
  return digits.slice(0, -2) + ":" + digits.slice(-2);
}
export function draftFor(n: Night) {
  return {
    start: n.start,
    end: wake(n),
    startText: timeField(n.start),
    endText: timeField(wake(n)),
  };
}
type Draft = ReturnType<typeof draftFor>;

// Resolve a wall time against the actual recording, including midnight and DST transitions.
export function enterTime(n: Night, d: Draft, side: "start" | "end", text: string): Draft {
  const match = /^(0?[1-9]|1[0-2]):([0-5]\d) (AM|PM)$/.exec(text);
  const next = { ...d, [side + "Text"]: match ? text.replace(/^0/, "") : text };
  if (!match) return next;
  const h = (Number(match[1]) % 12) + (match[3] === "PM" ? 12 : 0),
    m = Number(match[2]);
  let best = Infinity;
  for (let t = n.start; t <= wake(n); t += 60) {
    const date = new Date(t * 1000);
    if (date.getHours() === h && date.getMinutes() === m && Math.abs(t - d[side]) < best) {
      best = Math.abs(t - d[side]);
      next[side] = t;
    }
  }
  return next;
}

export function editorState(original: Night, current: Night, d: Draft) {
  const { start, end } = d;
  const full = original.minutes.length;
  const from = (start - original.start) / 60,
    length = (end - original.start) / 60;
  const first = original.minutes.findIndex((m, i) => i >= from && isSleep(m));
  const min = Math.max(earliestEnd(original), first < 0 ? full : first + 1);
  let maxStart = Math.max(0, length - 1);
  while (maxStart > 0 && !isSleep(original.minutes[maxStart])) maxStart--;
  const selected = withWake(original, { start, end });
  const valid =
    timeField(start) === d.startText &&
    timeField(end) === d.endText &&
    selected.start === start &&
    wake(selected) === end;
  return {
    full,
    from,
    length,
    min,
    maxStart,
    valid,
    preview: stats(selected),
    end,
    changed: start !== current.start || end !== wake(current),
    canRestore: !valid || from !== 0 || length !== full,
    range: from === 0 && length === full ? undefined : { start, end },
  };
}

export type TrimSide = "start" | "end";

export function nearestHandle(position: number, from: number, length: number): TrimSide {
  return Math.abs(position - from) < Math.abs(position - length) ? "start" : "end";
}

// Snap near stage transitions, but allow minute-level trimming inside long blocks.
export function snapTrim(
  n: Night,
  side: TrimSide,
  limit: number,
  position: number,
  radius: number,
) {
  const full = n.minutes.length;
  const low = side === "start" ? 0 : limit;
  const high = side === "start" ? limit : full;
  const target = Math.max(low, Math.min(high, position));
  let closest = Math.round(target);
  let distance = radius;
  for (
    let i = Math.max(low, Math.ceil(target - radius));
    i <= Math.min(high, target + radius);
    i++
  ) {
    if (i !== 0 && i !== full && n.minutes[i - 1].stage === n.minutes[i].stage) continue;
    if (Math.abs(target - i) <= distance) {
      closest = i;
      distance = Math.abs(target - i);
    }
  }
  return closest;
}

export function moveHandle(n: Night, d: Draft, side: TrimSide, offset: number) {
  const time = n.start + offset * 60;
  return { ...d, [side]: time, [side + "Text"]: timeField(time) };
}

// Match the original recording before applying time edits. Imports can reorder
// alternatives, and two devices can start recording in the same minute.
export type Approvals = Record<number, { start: number; fingerprint: number }>;
function fingerprint(r: Session) {
  let hash = 17;
  for (const m of r.minutes) {
    hash = Math.imul(hash, 31) + m.stage;
    // Keep fingerprints for recordings approved before chest rate was added.
    for (const k of vitals) {
      if (k === "chest" && m.chest == null) continue;
      hash = Math.imul(hash, 31) + Math.round((m[k] ?? -1) * 100);
    }
  }
  return hash;
}
export function approveRecording(choices: Approvals, recording: Night) {
  return {
    ...choices,
    [calendar(recording)]: { start: recording.start, fingerprint: fingerprint(recording) },
  };
}
export function approvedIndex(n: Night, choices: Approvals) {
  const choice = choices[calendar(n)];
  if (!choice) return -1;
  const options = recordings(n);
  const matches = options.filter((r) => r.start === choice.start);
  const match =
    matches.length === 1 ? matches[0] : matches.find((r) => fingerprint(r) === choice.fingerprint);
  return match ? options.indexOf(match) : -1;
}
export function approvedNights(raw: Night[], choices: Approvals) {
  return raw.map((n) => {
    if (!n.alternatives) return n;
    const index = approvedIndex(n, choices);
    if (index <= 0) return n;
    const { alternatives, naps, ...main } = n;
    const others = [main, ...alternatives];
    const [chosen] = others.splice(index, 1);
    return { ...chosen, alternatives: others, ...(naps ? { naps } : {}) };
  });
}

export function editedNights(raw: Night[], edits: WakeEdits) {
  return raw.map((n) => {
    const apply = (r: Night) => withWake(r, edits[r.start]);
    const main = apply(n);
    if (!n.alternatives && !n.naps) return main;
    return {
      ...main,
      ...(n.alternatives ? { alternatives: n.alternatives.map(apply) } : {}),
      ...(n.naps ? { naps: n.naps.map(apply) } : {}),
    };
  });
}
/**
 * The goal, time edits, approvals and added sleep, shared by the phone, the Mac and the website.
 * `changed` holds when each setting last changed, keyed "goal", "edit:<recording start>",
 * "approval:<wake day>" or "added:<start>". A stamp without a value is a removed edit. Settings saved before
 * syncing existed have no stamp, so any stamped change beats them.
 */
export type Settings = {
  goal?: number;
  edits: WakeEdits;
  approvals: Approvals;
  added: Record<number, AddedSleep>;
  changed: Record<string, number>;
};
export const noSettings: Settings = { edits: {}, approvals: {}, added: {}, changed: {} };
function entries(s: Settings) {
  const all = new Map<string, unknown>();
  if (s.goal !== undefined) all.set("goal", s.goal);
  for (const [k, v] of Object.entries(s.edits)) all.set("edit:" + k, v);
  for (const [k, v] of Object.entries(s.approvals)) all.set("approval:" + k, v);
  for (const [k, v] of Object.entries(s.added)) all.set("added:" + k, v);
  return all;
}
/** Keep the later change to each setting. Ties keep `base`. */
export function mergeSettings(base: Settings, incoming: Settings): Settings {
  const a = entries(base),
    b = entries(incoming);
  const out: Settings = { edits: {}, approvals: {}, added: {}, changed: {} };
  const keys = new Set([
    ...a.keys(),
    ...b.keys(),
    ...Object.keys(base.changed),
    ...Object.keys(incoming.changed),
  ]);
  for (const key of keys) {
    // -1: never set here. 0: set before syncing existed.
    const time = (s: Settings, all: Map<string, unknown>) =>
      s.changed[key] ?? (all.has(key) ? 0 : -1);
    const [from, all] = time(incoming, b) > time(base, a) ? [incoming, b] : [base, a];
    if (from.changed[key] !== undefined) out.changed[key] = from.changed[key];
    const value = all.get(key);
    if (value === undefined) continue;
    const [kind, id] = key.split(":");
    if (kind === "goal") out.goal = value as number;
    else if (kind === "edit") out.edits[+id] = value as WakeEdits[number];
    else if (kind === "added") out.added[+id] = value as AddedSleep;
    else out.approvals[+id] = value as Approvals[number];
  }
  return out;
}
const whole = (v: unknown): v is number => Number.isSafeInteger(v);
/** Keep only well-formed settings, so a bad copy from another device can't break this one. */
export function cleanSettings(data: unknown): Settings {
  const v = (data ?? {}) as Partial<Record<keyof Settings, unknown>>;
  const record = (x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x) : [];
  const out: Settings = { edits: {}, approvals: {}, added: {}, changed: {} };
  if (whole(v.goal) && v.goal >= 240 && v.goal <= 720) out.goal = v.goal;
  for (const [k, e] of record(v.edits)) {
    const range = e as SleepRange;
    if (whole(+k) && (whole(e) || (whole(range?.start) && whole(range?.end))))
      out.edits[+k] = whole(e) ? e : { start: range.start, end: range.end };
  }
  for (const [k, c] of record(v.approvals)) {
    const choice = c as Approvals[number];
    if (whole(+k) && whole(choice?.start) && whole(choice?.fingerprint))
      out.approvals[+k] = { start: choice.start, fingerprint: choice.fingerprint };
  }
  for (const [k, a] of record(v.added)) {
    const { end, nap, parts } = (a ?? {}) as AddedSleep;
    const length = end - +k;
    if (!(whole(+k) && +k > 0 && whole(end) && length > 0 && length <= day && length % 60 === 0))
      continue;
    if (parts === undefined) out.added[+k] = { end, nap: nap === true };
    else if (
      Array.isArray(parts) &&
      parts.length > 0 &&
      parts.length <= 100 &&
      parts.every(
        (p) =>
          whole(p?.start) &&
          whole(p.end) &&
          p.start < p.end &&
          (p.start - +k) % 60 === 0 &&
          (p.end - +k) % 60 === 0 &&
          partKinds.includes(p.from),
      ) &&
      Math.min(...parts.map((p) => p.start)) === +k &&
      Math.max(...parts.map((p) => p.end)) === end
    )
      out.added[+k] = {
        end,
        nap: nap === true,
        parts: parts.map((p) => ({ start: p.start, end: p.end, from: p.from })),
      };
  }
  for (const [k, t] of record(v.changed))
    if (/^(goal|(edit|approval|added):\d+)$/.test(k) && whole(t) && t > 0) out.changed[k] = t;
  return out;
}
// A change made within the same millisecond as the last one still counts as newer.
function stamp(s: Settings, key: string, next: Partial<Settings>, now: number): Settings {
  return {
    ...s,
    ...next,
    changed: { ...s.changed, [key]: Math.max(now, (s.changed[key] ?? 0) + 1) },
  };
}
export function changeGoal(s: Settings, goal: number, now = Date.now()) {
  return stamp(s, "goal", { goal }, now);
}
export function changeEdit(s: Settings, start: number, range?: SleepRange, now = Date.now()) {
  const edits = { ...s.edits };
  if (range === undefined) delete edits[start];
  else edits[start] = range;
  return stamp(s, "edit:" + start, { edits }, now);
}
export function changeApproval(s: Settings, recording: Night, now = Date.now()) {
  const approvals = approveRecording(s.approvals, recording);
  return stamp(s, "approval:" + calendar(recording), { approvals }, now);
}
/** Forget the trim and approval of added sleep, so adding it again starts fresh. */
function resetAdded(s: Settings, start: number, end: number, now: number) {
  if (s.edits[start] !== undefined) s = changeEdit(s, start, undefined, now);
  const key = calendar(stretch(start, end));
  if (s.approvals[key]?.start !== start) return s;
  const approvals = { ...s.approvals };
  delete approvals[key];
  return stamp(s, "approval:" + key, { approvals }, now);
}
/** Add sleep by hand. It is never approved for Trends on its own. */
export function addSleep(s: Settings, start: number, sleep: AddedSleep, now = Date.now()) {
  const added = { ...s.added, [start]: sleep };
  return stamp(resetAdded(s, start, sleep.end, now), "added:" + start, { added }, now);
}
export function removeSleep(s: Settings, start: number, now = Date.now()) {
  if (!s.added[start]) return s;
  const { [start]: gone, ...added } = s.added;
  return stamp(resetAdded(s, start, gone.end, now), "added:" + start, { added }, now);
}
/**
 * Combine times taken from phone use into one sleep record, awake between them. `original` is
 * each one before its time edits. Only naps combine into a nap; anything else makes sleep.
 */
export function combineSleep(
  s: Settings,
  pieces: { original: Session; night: Session }[],
  now = Date.now(),
) {
  const joined = joinSleep(pieces.map((p) => p.night));
  if (!joined) return s;
  const parts = pieces
    .flatMap(({ original, night }) => {
      const before = s.added[original.start]?.parts;
      const kind = isEstimate(night) ? "estimate" : isAddedNap(night) ? "nap" : "sleep";
      // Combining again keeps what each part first came from.
      if (isCombined(night) && before)
        return before.flatMap((p) => {
          const start = Math.max(p.start, night.start),
            end = Math.min(p.end, wake(night));
          return start < end ? [{ ...p, start, end }] : [];
        });
      return asleepSpans(night).map((span): SleepPart => ({ ...span, from: kind }));
    })
    .sort((a, b) => a.start - b.start);
  const nap = pieces.every((p) => isAddedNap(p.night));
  for (const { original, night } of pieces)
    if (isAdded(night)) s = removeSleep(s, original.start, now);
  return addSleep(s, joined.start, { end: wake(joined), nap, parts }, now);
}
/** Undo combineSleep. The phone estimate is still saved, so it shows again by itself. */
export function splitSleep(s: Settings, start: number, now = Date.now()) {
  const parts = s.added[start]?.parts;
  if (!parts) return s;
  s = removeSleep(s, start, now);
  for (const p of parts)
    if (p.from !== "estimate") s = addSleep(s, p.start, { end: p.end, nap: p.from === "nap" }, now);
  return s;
}
export type WakeEditor = {
  original: Night;
  change: (start: number, range?: SleepRange) => void;
};
