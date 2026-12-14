import { expect, test } from "bun:test";
import {
  normalize,
  report,
  trends,
  stats,
  parse,
  merge,
  trim,
  day,
  demo,
  recordings,
  tag,
  line,
  bridge,
} from "../mobile/src/sleep";
import { download } from "../web/bridge";
import { readArchive } from "../web/archive";
import { deflateRawSync } from "node:zlib";
const start = new Date(2026, 11, 11, 23, 50).valueOf() / 1000;
function night(t: number, length = 480) {
  return { start: t, minutes: Array.from({ length }, () => ({ stage: 1 })) };
}
test("duration, missing readings and awake time", () => {
  const [n] = normalize([
    { state: 0, startdate: start, enddate: start + 60, hr: { [start]: 97 } },
    {
      state: 2,
      startdate: start + 60,
      enddate: start + 180,
      hr: { [start + 60]: 51 },
      rr: { [start + 120]: 15 },
    },
  ]);
  const s = stats(n);
  expect(s.total).toBe(2);
  expect(s.deep).toBe(2);
  expect(s.hr).toBe(51);
  expect(s.rr).toBe(15);
  expect(s.snore).toBeNaN();
  // The awake minute before sleep onset is trimmed away.
  expect(n.start).toBe(start + 60);
  expect(s.efficiency).toBe(100);
});
test("calendar window excludes selected night and days before the baseline", () => {
  const ns = [night(start), night(start - 30 * day + 1200), night(start - 31 * day)];
  const r = report(ns);
  expect(r.count).toBe(1);
  expect(r.parts[2].value).toBe(13);
  expect(report(ns.slice(0, 1)).score).toBe(100);
  expect(report(demo()).count).toBe(30);
});
test("debt counts recorded shortfalls without crediting long nights", () => {
  const t = trends([night(start, 460), night(start - day, 520), night(start - 8 * day, 240)], 7);
  expect(t.metrics[0].value).toBe("20m");
  expect(t.groups.map((g) => g.count)).toEqual([1, 1]);
});
test("same-day nap does not replace main sleep and invalid imports fail", () => {
  expect(merge([night(start), night(start + 12 * 3600, 30)])).toHaveLength(1);
  expect(() => parse({ body: { series: [] } })).toThrow();
  expect(() => parse([{ start, minutes: [{ stage: 99 }] }])).toThrow();
  expect(() => parse([{ start, minutes: [{ stage: 1, sdnn: "48" }] }])).toThrow();
});
test("initial sync uses 24 hour windows, repeat sync deduplicates", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (url, options) => {
      expect(String(url)).toBe("https://wbsapi.withings.net/v2/sleep");
      const args = options!.body as URLSearchParams;
      const end = Number(args.get("enddate")),
        begin = Number(args.get("startdate"));
      expect(end - begin).toBeLessThanOrEqual(day);
      calls++;
      const series =
        begin <= start && end > start
          ? [{ startdate: start, enddate: start + 3600, state: 3, model_id: 63 }]
          : [];
      return Response.json({ status: 0, body: { series } });
    };
    const ns = await download("test", [], start + 40000);
    expect(calls).toBe(32);
    expect(stats(ns[0]).rem).toBe(60);
    expect(await download("test", ns, start + 40000)).toHaveLength(1);
    expect(calls).toBe(34);
  } finally {
    globalThis.fetch = original;
  }
});
function zip(files: Record<string, string>) {
  const local: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  Object.entries(files).forEach(([name, text], i) => {
    const raw = Buffer.from(text),
      method = i % 2 ? 0 : 8,
      data = method ? deflateRawSync(raw) : raw,
      file = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(method, 8);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(file.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(file.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(head, file, data);
    central.push(entry, file);
    offset += 30 + file.length + data.length;
  });
  const dir = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}
function rows(chunks: [number, number[]][]) {
  const at = (m: number) => new Date((start + m * 60) * 1000).toISOString();
  return (
    "start,duration,value\n" +
    chunks
      .map(([m, v]) => `${at(m)},"${JSON.stringify(v.map(() => 60))}","${JSON.stringify(v)}"`)
      .join("\n")
  );
}
test("Withings archive import matches session bounds and fills mat vitals", () => {
  const at = (m: number) => new Date((start + m * 60) * 1000).toISOString();
  const stage = rows([
    [0, [0, 1, 2, 3]],
    [0, [0, 1, 2, 3]],
    [14, [3, 0]],
    [30, [0, 0, 0]],
  ]);
  const [n, ...rest] = readArchive(
    zip({
      "raw_bed_sleep-state.csv": stage,
      "raw_bed_hr.csv": rows([
        [0, [70, 60, 55, 50]],
        [14, [52, 0]],
      ]),
      "raw_bed_respiratory-rate.csv": "start,duration,value\n",
      "raw_bed_Chest Movement Rate.csv": rows([[0, [14, 15, 16, 17]]]),
      "raw_bed_snoring.csv": rows([[0, [0, 1, 1, 0]]]),
      "raw_bed_Movement score.csv": rows([[0, [5, 0, 0, 2]]]),
      "raw_bed_HR SD NN.csv": rows([[0, [134, 48, 255, 60]]]),
      "raw_bed_HRV Quality score.csv": rows([[0, [0, 90, 80, 70]]]),
      "sleep.csv":
        '﻿from,to,"light (s)","deep (s)","rem (s)","Night events"\n' +
        `${at(0)},${at(16)},60,60,120,"{""1"":[0]}"\n` +
        `${at(-900)},${at(-500)},0,0,0,\n`,
    }),
  );
  expect(rest).toHaveLength(0);
  // Awake minutes 0 and 15 fall outside sleep onset and the final wake.
  expect(n.start).toBe(start + 60);
  expect(n.minutes).toHaveLength(14);
  const s = stats(n);
  expect(s.counts).toEqual([0, 1, 1, 2]);
  expect(n.minutes.filter((m) => m.stage === -1)).toHaveLength(10);
  expect(s.total).toBe(4);
  expect(s.hr).toBe(54.25);
  expect(s.rr).toBe(16);
  expect(s.snore).toBe(2);
  expect(n.minutes[2].mvt_score).toBe(2);
  // Saturated 255 readings are dropped.
  expect(n.minutes.slice(0, 3).map((m) => m.sdnn)).toEqual([48, undefined, 60]);
  expect(() => readArchive(zip({ "raw_bed_sleep-state.csv": stage.split("\n")[0] }))).toThrow(
    "no Withings mat sleep",
  );
  expect(() => readArchive(Buffer.from("not a zip"))).toThrow("Choose a Withings archive");
  expect(() =>
    readArchive(zip({ "raw_bed_sleep-state.csv": "start,duration,value\nx,[,[" })),
  ).toThrow("not a readable Withings archive");
});

test("nights drop awake minutes before sleep onset and after the final wake", () => {
  const stage = (s: number) => ({ stage: s });
  const night = { start: 1_700_000_000, minutes: [0, 0, -1, 1, 0, 2, 3, 0, 0].map(stage) };
  const [trimmed] = merge([night]);
  expect(trimmed.start).toBe(night.start + 3 * 60);
  expect(trimmed.minutes.map((m) => m.stage)).toEqual([1, 0, 2, 3]);
  expect(trim(trimmed)).toBe(trimmed);
  const awake = { start: 1_700_000_000, minutes: [0, 0].map(stage) };
  expect(trim(awake)).toBe(awake);
});

test("interruptions count awake spells between sleep, excluding edges and unknown minutes", () => {
  const s = stats({
    start,
    minutes: [0, 1, 2, 3, 0, 0, 1, -1, 2, 15, 0, 3, 0].map((stage) => ({ stage })),
  });
  expect([s.awakenings, s.awake, s.longest]).toEqual([2, 3, 3]);
  const gap = stats({ start, minutes: [1, -1, 1, 2].map((stage) => ({ stage })) });
  expect([gap.awakenings, gap.awake, gap.longest]).toEqual([0, 0, 2]);
});
test("respiratory averages exclude awake, zero and missing samples and missing nights", () => {
  const n = {
    start,
    minutes: [
      { stage: 1, rr: 14.2 },
      { stage: 0, rr: 20 },
      { stage: 1, rr: 0 },
      { stage: 1 },
      { stage: 2, rr: 15.4 },
    ],
  };
  expect(stats(n).rr).toBeCloseTo(14.8);
  const m = trends([n, night(start - day)], 7).metrics.find((m) => m.name === "Respiratory rate")!;
  expect(m.value).toBe("14.8 br/min");
  expect(m.data[0]).toBeNaN();
  expect(stats(night(start)).rr).toBeNaN();
});
test("naps survive export and repeated sync without duplicating sessions or changing score or debt", () => {
  const main = night(start, 420),
    nap = night(start + 12 * 3600, 30),
    second = night(start + 16 * 3600, 20);
  const ns = merge([nap, main, second, night(start + 3600, 60)]);
  expect(ns[0].naps).toEqual([nap, second]);
  const restored = parse(JSON.parse(JSON.stringify(ns)));
  expect(merge([...restored, ...ns, nap])).toEqual(ns);
  expect(stats(ns[0]).napMinutes).toBe(50);
  expect(report(ns).score).toBe(report([main]).score);
  expect(trends(ns, 7).metrics[0].value).toBe("1h 0m");
  expect(trends(ns, 7).metrics.find((m) => m.name === "Naps")?.value).toBe("50m");
  expect(() => parse([{ ...main, naps: [{ start, minutes: [{ stage: 42 }] }] }])).toThrow();
});
test("shorter session becomes a nap when main sleep arrives later", () => {
  const main = night(start),
    nap = night(start + 13 * 3600, 30);
  expect(merge([...merge([nap]), main])[0].naps).toEqual([nap]);
  const [n] = normalize(
    [main, nap].map((n) => ({
      state: 1,
      startdate: n.start,
      enddate: n.start + n.minutes.length * 60,
    })),
  );
  expect(n.naps).toEqual([nap]);
});
test("pad and archive copies of one sleep merge into a single record with every reading", () => {
  const pad = {
    start,
    minutes: [1, 2, 3].map((stage, i) => ({ stage, hr: 42.9 + i, rr: 14.7 })),
  };
  const archived = {
    start,
    minutes: [1, 2, 3].map((stage, i) => ({ stage, hr: 42 + i, rr: 14, mvt_score: 5 * i })),
  };
  const [n] = merge([...tag([pad], "Sleep Pad"), ...tag([archived], "Withings archive")]);
  expect(n.alternatives).toBeUndefined();
  expect(n.sources).toEqual(["Withings archive", "Sleep Pad"]);
  expect(n.minutes[1]).toEqual({ stage: 2, hr: 43.9, rr: 14.7, mvt_score: 5 });
  // Importing the same archive again changes nothing.
  expect(merge([n, ...tag([archived], "Withings archive")])).toEqual([n]);
});
test("a recording cut short folds into the full copy of that sleep", () => {
  const stage = (i: number) => (i % 90 < 20 ? 2 : i % 90 > 70 ? 3 : 1);
  const archived = {
    start,
    minutes: Array.from({ length: 480 }, (_, i) => ({
      stage: stage(i),
      hr: 50,
      rr: 14,
      mvt_score: i % 7,
    })),
  };
  // A pad transfer that stopped early holds the first minutes, with decimal readings.
  const pad = {
    start,
    minutes: archived.minutes.slice(0, 400).map((m) => ({ stage: m.stage, hr: 50.4, rr: 14.6 })),
  };
  const [n] = merge([...tag([pad], "Sleep Pad"), ...tag([archived], "Withings archive")]);
  expect(n.alternatives).toBeUndefined();
  expect(n.minutes).toHaveLength(480);
  expect(n.sources).toEqual(["Withings archive", "Sleep Pad"]);
  expect(n.minutes[10]).toEqual({ stage: 2, hr: 50.4, rr: 14.6, mvt_score: 3 });
  expect(n.minutes[450]).toEqual(archived.minutes[450]);
  // A copy missing its first hour folds in without changing anything.
  expect(merge([n, { start: start + 3600, minutes: archived.minutes.slice(60) }])).toEqual([n]);
  // A device that saved the cut copy as a separate recording folds it when it loads.
  const saved = JSON.parse(JSON.stringify([{ ...archived, alternatives: [pad] }]));
  expect(parse(saved)[0].alternatives).toBeUndefined();
  // A shorter recording that disagrees on any minute stays separate.
  const differs = { start, minutes: pad.minutes.map((m, i) => (i === 100 ? { stage: 0 } : m)) };
  expect(merge([archived, differs])[0].alternatives).toEqual([differs]);
});
test("differing recordings of one night stay selectable without duplicating", () => {
  const full = night(start),
    cut = { start, minutes: night(start, 400).minutes.map((m, i) => (i < 30 ? { stage: 3 } : m)) },
    nap = night(start + 13 * 3600, 30),
    restaged = { start, minutes: full.minutes.map((m, i) => ({ stage: i < 60 ? 2 : m.stage })) };
  const ns = merge([...tag([cut], "Sleep Pad"), full, restaged, nap]);
  expect(ns).toHaveLength(1);
  const [n] = ns;
  expect(n.minutes).toHaveLength(480);
  expect(n.alternatives).toHaveLength(2);
  expect(n.naps).toEqual([nap]);
  const options = recordings(n);
  expect(options.map((o) => o.minutes.length).sort()).toEqual([400, 480, 480]);
  expect(options.every((o) => o.naps?.length === 1 && !o.alternatives)).toBe(true);
  expect(stats(options.find((o) => o.minutes.length === 400)!).total).toBe(400);
  const restored = parse(JSON.parse(JSON.stringify(ns)));
  expect(merge([...restored, full, cut])).toEqual(merge(ns));
  expect(() => parse([{ ...full, alternatives: [{ start, minutes: [] }] }])).toThrow();
});
test("charts join a ring's sparse readings but keep per-minute gaps", () => {
  const minute = [60, 61, NaN, 62, 63];
  expect(bridge(minute)).toBe(1);
  expect(line(minute).match(/M/g)).toHaveLength(2);
  const ring = Array.from({ length: 41 }, (_, i) => (i % 10 ? NaN : 50 + i / 10));
  expect(bridge(ring)).toBe(30);
  expect(line(ring, 100, bridge(ring)).match(/M/g)).toHaveLength(1);
  expect(line([...ring.slice(0, 11), ...Array(40).fill(NaN), 55], 100, 30).match(/M/g)).toHaveLength(2);
});
