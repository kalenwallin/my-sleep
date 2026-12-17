export type Minute = {
  stage: number;
  hr?: number;
  rr?: number;
  snoring?: number;
  mvt_score?: number;
  /** Heart rate variability (SDNN, ms). Only archives provide it. */
  sdnn?: number;
};
export type Session = {
  start: number;
  minutes: Minute[];
  /** Where the recording came from, such as "Sleep Pad" or "Withings archive". */
  sources?: string[];
};
/** alternatives: other recordings of the main sleep that disagree with it. */
export type Night = Session & { naps?: Session[]; alternatives?: Session[] };
export const vitals = ["hr", "rr", "snoring", "mvt_score", "sdnn"] as const;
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
// Keep one calendar entry per wake date, with separate, non-overlapping sessions.
// Prefer the longest recording, breaking ties in favor of the latest import. Copies of the
// same sleep are combined, including a copy cut short. Differing recordings of main sleep
// are kept as alternatives; differing copies of a nap are dropped.
export function merge(ns: Night[]): Night[] {
  const byDate = new Map<number, Session[]>();
  for (const { naps = [], alternatives = [], ...main } of ns) {
    for (const session of [main, ...alternatives, ...naps]) {
      const n = trim(session);
      if (!n.minutes.some(isSleep)) continue;
      const key = calendar(n);
      const bucket = byDate.get(key) ?? [];
      bucket.push(n);
      byDate.set(key, bucket);
    }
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
  return m.rr != null && m.rr > 0 ? m.rr : NaN;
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
    rr,
    counts,
    snore,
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
    .filter((v) => calendar(n) - calendar(v) <= 30)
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
export function trends(ns: Night[], days: number, goal = 480) {
  const recent = ns.filter((n) => calendar(ns[0]) - calendar(n) < days).reverse();
  const rows = recent.map(stats);
  const beds = mean(rows.map((r) => r.bed));
  const debt = rows.reduce((sum, r) => sum + Math.max(0, goal - r.total), 0);
  const metrics = [
    {
      name: "Sleep debt",
      unit: "Minutes short",
      value: duration(debt),
      data: rows.map((r) => Math.max(0, goal - r.total)),
      note: "Total nightly shortfall · " + duration(goal) + " goal",
      color: colors[0],
    },
    {
      name: "Bedtime consistency",
      unit: "Minutes from midnight",
      value: "±" + duration(Math.sqrt(mean(rows.map((r) => (r.bed - beds) ** 2)))),
      data: rows.map((r) => r.bed),
      note: "Standard deviation of bedtimes",
      color: colors[3],
    },
    {
      name: "Sleep efficiency",
      unit: "Percent",
      value: Math.round(mean(rows.map((r) => r.efficiency))) + "%",
      data: rows.map((r) => r.efficiency),
      note: "Asleep / time in bed",
      color: colors[1],
    },
    {
      name: "Resting heart rate",
      unit: "Beats per minute",
      value: reading(mean(rows.map((r) => r.hr)), "bpm"),
      data: rows.map((r) => r.hr),
      note: "Estimated by mean sleeping pulse",
      color: "#ff839f",
    },
    ...(["deep", "rem"] as const).map((k, i) => ({
      unit: "Minutes",
      name: i ? "REM sleep" : "Deep sleep",
      value: duration(mean(rows.map((r) => r[k]))),
      data: rows.map((r) => r[k]),
      note: "Average per recorded night",
      color: colors[i + 2],
    })),
    {
      name: "Respiratory rate",
      unit: "Breaths per minute",
      value: breaths(mean(rows.map((r) => r.rr))),
      data: rows.map((r) => r.rr),
      note: "Mean sleeping rate · nights with readings",
      color: "#47decd",
    },
    {
      name: "Awakenings",
      unit: "Awakenings",
      value: mean(rows.map((r) => r.awakenings)).toFixed(1),
      data: rows.map((r) => r.awakenings),
      note: "Average per main sleep session",
      color: colors[0],
    },
    {
      name: "Naps",
      unit: "Minutes",
      value: duration(rows.reduce((sum, r) => sum + r.napMinutes, 0)),
      data: rows.map((r) => r.napMinutes),
      note: "Total sleep outside the main session",
      color: colors[1],
    },
  ];
  const groups = [false, true].map((w) => {
    const a = rows.filter((v) => v.weekend === w);
    return {
      name: w ? "Weekend" : "Weekday",
      count: a.length,
      total: duration(mean(a.map((v) => v.total))),
      eff: reading(mean(a.map((v) => v.efficiency)), "%"),
    };
  });
  return { metrics, groups, recent };
}
export function trendReading(unit: string, v: number) {
  if (!Number.isFinite(v)) return "—";
  switch (unit) {
    case "Minutes from midnight":
      return duration(v) + " from midnight";
    case "Percent":
      return reading(v, "%");
    case "Beats per minute":
      return reading(v, "bpm");
    case "Breaths per minute":
      return breaths(v);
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
    valid,
    preview: stats(selected),
    end,
    changed: start !== current.start || end !== wake(current),
    canRestore: !valid || from !== 0 || length !== full,
    range: from === 0 && length === full ? undefined : { start, end },
  };
}

// A block ends at the first minute of the next stage. Include the recording's right edge.
export function snapEnd(n: Night, min: number, position: number) {
  let closest = n.minutes.length;
  for (let i = min; i < n.minutes.length; i++) {
    if (
      n.minutes[i - 1].stage !== n.minutes[i].stage &&
      Math.abs(position - i) < Math.abs(position - closest)
    )
      closest = i;
  }
  return closest;
}
export function moveEnd(n: Night, d: Draft, length: number) {
  const end = n.start + length * 60;
  return { ...d, end, endText: timeField(end) };
}

export function editedNights(raw: Night[], edits: WakeEdits) {
  return raw.map((n) => {
    const apply = (r: Night) => withWake(r, edits[r.start]);
    const main = apply(n);
    return n.alternatives ? { ...main, alternatives: n.alternatives.map(apply) } : main;
  });
}
export type WakeEditor = {
  original: Night;
  change: (start: number, range?: SleepRange) => void;
};
