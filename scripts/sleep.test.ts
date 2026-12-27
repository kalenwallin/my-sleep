import { expect, test } from "bun:test";
import {
  draftFor,
  timeDigits,
  enterTime,
  editorState,
  snapTrim,
  nearestHandle,
  moveHandle,
  approveRecording,
  approvedNights,
  editedNights,
  withWake,
  wake,
  normalize,
  report,
  trends,
  regularity,
  timeOfDay,
  sleepRange,
  asleepColor,
  asleepKey,
  goalShare,
  timeAsleep,
  colors,
  heartColor,
  chartIndex,
  minuteAt,
  stageMinute,
  stageRun,
  trendReading,
  stats,
  parse,
  merge,
  trim,
  day,
  demo,
  recordings,
  recordingOptions,
  tag,
  line,
  bridge,
  mergeSettings,
  cleanSettings,
  changeApproval,
  changeEdit,
  changeGoal,
  noSettings,
  addEstimates,
  combineSleep,
  splitSleep,
  joinSleep,
  isEstimate,
  phoneEstimate,
  phoneNights,
  phoneLocks,
  mergeLocks,
  lockBlocks,
  withAdded,
  addSleep,
  removeSleep,
  isAdded,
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
test("a stage run spans its unbroken minutes and averages the heart rates it has", () => {
  const n = {
    start,
    minutes: [
      { stage: 1, hr: 90 },
      { stage: 2, hr: 50 },
      { stage: 2 },
      { stage: 2, hr: 54 },
      { stage: 1 },
      { stage: 2, hr: 80 },
    ],
  };
  for (const i of [1, 2, 3]) expect(stageRun(n, i)).toMatchObject({ from: 1, to: 4, hr: 52 });
  expect(stageRun(n, 2).text).toBe("11:51 PM – 11:54 PM · Deep · 3m · avg 52 bpm");
  expect(stageRun(n, 0)).toMatchObject({ from: 0, to: 1, hr: 90 });
  expect(stageRun(n, 5)).toMatchObject({ from: 5, to: 6, hr: 80 });
  expect(stageRun(n, 4).text).toEndWith("Light · 1m · no heart rate");
  expect(stageMinute(n, 3)).toBe("11:53 PM · Deep · 54 bpm");
  expect([-5, 0, 99, 100, 599, 700].map((x) => minuteAt(x, 600, 6))).toEqual([0, 0, 0, 1, 5, 5]);
});
test("calendar window excludes selected night and days before the baseline", () => {
  const ns = [night(start), night(start - 30 * day + 1200), night(start - 31 * day)];
  const r = report(ns);
  expect(r.count).toBe(1);
  expect(r.parts[2].value).toBe(13);
  expect(report(ns.slice(0, 1)).score).toBe(100);
  expect(report(demo()).count).toBe(30);
});
test("debt excludes out-of-window nights and never goes below zero", () => {
  const t = trends([night(start, 460), night(start - day, 520), night(start - 8 * day, 240)], 7);
  expect(t.metrics[0].value).toBe("0m");
  expect(t.groups.map((g) => g.count)).toEqual([2, 1, 1]);
  expect(t.groups[0].total).toBe("8h 10m");
});
test("ten and six hours balance in either order within the selected period", () => {
  for (const [first, second] of [
    [600, 360],
    [360, 600],
  ]) {
    const ns = [night(start, second), night(start - day, first)];
    const debt = trends(ns, 7).metrics[0];
    expect(debt.value).toBe("0m");
    expect(debt.data).toEqual([first - 480, second - 480]);
    expect(trends(ns, 7, 510).metrics[0].value).toBe("1h 0m");
  }
  expect(trends([night(start, 360), night(start - 7 * day, 600)], 7).metrics[0].value).toBe(
    "2h 0m",
  );
});
test("sleeping nap minutes can offset another day’s shortfall", () => {
  const nap = night(start + 12 * 3600, 17);
  nap.minutes[5].stage = 0;
  nap.minutes[6].stage = -1;
  const ns = [
    { ...night(start, 450), naps: [nap] },
    { ...night(start - day, 480), naps: [night(start - day + 12 * 3600, 30)] },
    { ...night(start - 2 * day, 420), naps: [night(start - 2 * day + 12 * 3600, 60)] },
    { ...night(start - 3 * day, 360), naps: [night(start - 3 * day + 12 * 3600, 30)] },
  ];
  const debt = trends(ns, 7).metrics[0];
  expect(debt.data).toEqual([-90, 0, 30, -15]);
  expect(debt.value).toBe("1h 15m");
  expect(trends(ns, 7, 450).metrics[0].data).toEqual([-60, 30, 60, 15]);
});
test("all days weights each recorded night equally across weekdays and weekends", () => {
  const { groups } = trends(
    [night(start, 360), night(start - day, 540), night(start - 2 * day, 540)],
    7,
  );
  expect(groups[0]).toEqual({ name: "All days", count: 3, total: "8h 0m", eff: "100 %" });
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
test("naps survive export and repeated sync without duplicating sessions or changing score", () => {
  const main = night(start, 420),
    nap = night(start + 12 * 3600, 30),
    second = night(start + 16 * 3600, 20);
  const ns = merge([nap, main, second, night(start + 3600, 60)]);
  expect(ns[0].naps).toEqual([nap, second]);
  const restored = parse(JSON.parse(JSON.stringify(ns)));
  expect(merge([...restored, ...ns, nap])).toEqual(ns);
  expect(stats(ns[0]).napMinutes).toBe(50);
  expect(report(ns).score).toBe(report([main]).score);
  expect(trends(ns, 7).metrics[0].value).toBe("10m");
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
  expect(
    line([...ring.slice(0, 11), ...Array(40).fill(NaN), 55], 100, 30).match(/M/g),
  ).toHaveLength(2);
});

test("wake edits survive a repeated import without losing the recorded tail", () => {
  const raw = night(start, 450);
  for (let i = 360; i < 448; i++) raw.minutes[i].stage = 0;
  const end = start + 360 * 60;
  const edits = JSON.parse(JSON.stringify({ [start]: end }));
  const synced = merge([...parse(JSON.parse(JSON.stringify([raw]))), raw]);
  const [edited] = editedNights(synced, edits);
  expect(wake(edited)).toBe(end);
  expect(report([edited], 480).s.efficiency).toBe(100);
  expect(stats(edited).total).toBe(360);
  expect(trends([edited], 7, 480).recent[0].minutes.length).toBe(360);
  expect(editedNights(synced, {})[0].minutes.length).toBe(450);
});

test("wake edits preserve naps and reject empty, previous-day or extended results", () => {
  const n = { ...night(start), naps: [night(start + 54000, 30)] };
  expect(withWake(n, start)).toBe(n);
  expect(withWake(n, start + 60)).toBe(n);
  expect(withWake(n, wake(n) + 60)).toBe(n);
  expect(withWake(n, start + 3600).naps).toBe(n.naps);
});

test("dragging snaps to a stage end while a typed time stays exact", () => {
  const n = night(start, 80);
  n.minutes.forEach((m, i) => {
    m.stage = i < 25 ? 1 : i < 60 ? 2 : 3;
  });
  expect(snapTrim(n, "end", 10, 30.5, 80)).toBe(25);
  expect(snapTrim(n, "end", 10, 52, 80)).toBe(60);
  expect(snapTrim(n, "end", 26, 23, 80)).toBe(60);
  expect(snapTrim(n, "end", 10, 79, 80)).toBe(80);
  const draft = moveHandle(n, draftFor(n), "end", snapTrim(n, "end", 10, 52, 80));
  expect(draft.endText).toBe("12:50 AM");
  const typed = enterTime(n, draft, "end", "12:47 AM");
  expect(editorState(n, n, typed).preview.total).toBe(57);
});

test("both endpoints persist across midnight and invalid time edits cannot save", () => {
  const n = night(start);
  const d = enterTime(n, enterTime(n, draftFor(n), "start", "11:58 PM"), "end", "6:06 AM");
  const state = editorState(n, n, d);
  expect(state.valid).toBe(true);
  const [saved] = editedNights(merge([n, n]), JSON.parse(JSON.stringify({ [start]: state.range })));
  expect(saved.start).toBe(start + 8 * 60);
  expect(saved.minutes.length).toBe(368);
  expect(draftFor(saved)).toEqual(d);
  for (const text of ["23:54", "11:58 PM", "08:30", "24:10", "12:", ""]) {
    expect(editorState(n, n, enterTime(n, d, "end", text)).valid).toBe(false);
  }
  expect(editedNights([n], {})[0]).toBe(n);
});

test("12-hour entry distinguishes midnight, noon and changes of period", () => {
  const n = night(start, 800);
  const d = draftFor(n);
  expect(d.startText).toBe("11:50 PM");
  expect(timeDigits("705")).toBe("7:05");
  expect(timeDigits("10:58")).toBe("10:58");
  for (const [text, minutes] of [
    ["12:00 AM", 10],
    ["12:00 PM", 730],
    ["1:00 AM", 70],
    ["1:00 PM", 790],
  ] as const) {
    const entered = enterTime(n, d, "end", text);
    expect(entered.end).toBe(start + minutes * 60);
    expect(editorState(n, n, entered).valid).toBe(true);
  }
  for (const text of ["00:00 PM", "13:30 AM", "2:60 PM", "1:00"]) {
    expect(editorState(n, n, enterTime(n, d, "end", text)).valid).toBe(false);
  }
  expect(moveHandle(n, d, "end", 730).endText).toBe("12:00 PM");
});

test("Restore original follows unsaved changes and only previews the full recording", () => {
  const original = night(start);
  const full = draftFor(original);
  const trimmed = moveHandle(original, full, "end", 360);
  expect(editorState(original, original, full).canRestore).toBe(false);
  for (const draft of [
    trimmed,
    enterTime(original, full, "start", "11:58 PM"),
    enterTime(original, full, "end", "1 AM"),
  ]) {
    expect(editorState(original, original, draft).canRestore).toBe(true);
  }
  const saved = withWake(original, { start: start + 600, end: trimmed.end });
  expect(editorState(original, saved, draftFor(saved)).canRestore).toBe(true);
  const restored = editorState(original, saved, draftFor(original));
  expect(restored.preview.total).toBe(480);
  expect(restored.canRestore).toBe(false);
  expect(restored.valid && restored.changed).toBe(true);
  expect(restored.range).toBeUndefined();
  expect(saved.minutes.length).toBe(350);
  expect(editorState(original, original, full).changed).toBe(false);
});

test("an approved recording stays first after import and counts once in Trends", () => {
  const mat = night(start);
  const ring = tag([night(start - 60, 400)], "RingConn")[0];
  const nap = night(start + 13 * 3600, 30);
  const raw = merge([mat, ring, nap]);
  const choices = JSON.parse(JSON.stringify(approveRecording({}, ring)));
  const ordered = approvedNights(merge([...raw, mat, ring]), choices);
  expect(recordings(ordered[0]).map((r) => r.start)).toEqual([ring.start, mat.start]);
  expect(ordered[0].naps).toEqual([nap]);
  expect(trends(ordered, 30).metrics[0].data).toEqual([-50]);
  expect(approvedNights(raw, approveRecording(choices, mat))).toEqual(raw);
  expect(approvedNights([mat], choices)).toEqual([mat]);
  expect(raw[0].start).toBe(mat.start);
});
test("approval distinguishes recordings with identical start and end times", () => {
  const a = night(start),
    b = night(start);
  b.minutes[30].stage = 2;
  const choices = approveRecording({}, b);
  for (const input of [
    [a, b],
    [b, a],
  ])
    expect(approvedNights(merge(input), choices)[0].minutes[30].stage).toBe(2);
});

test("chart inspection snaps to nights, clamps drags and keeps missing readings in place", () => {
  expect([-10, 0, 70, 160, 233, 320, 380].map((x) => chartIndex(x, 320, 5))).toEqual([
    0, 0, 1, 2, 3, 4, 4,
  ]);
  expect(chartIndex(240, 320, 1)).toBe(0);
  expect(chartIndex(320, 320, 90)).toBe(89);
  expect(trendReading("Beats per minute", NaN)).toBe("—");
  const unit = trends([night(start)], 7).metrics[0].unit;
  expect(trendReading(unit, -86)).toBe("1h 26m short");
  expect(trendReading(unit, 120)).toBe("2h 0m extra");
  expect(trendReading(unit, 0)).toBe("At goal");
  expect(trendReading("Minutes from midnight", -125)).toBe("2h 5m before midnight");
  expect(trendReading("Minutes from midnight", 18)).toBe("18m after midnight");
});

test("light sleep sits between deep and REM and averages only light minutes", () => {
  const latest = night(start, 180);
  latest.minutes[0].stage = 2;
  latest.minutes[1].stage = 3;
  const { metrics } = trends([latest, night(start - day, 122)], 7);
  const i = metrics.findIndex((m) => m.name === "Light sleep");
  expect(metrics[i - 1].name).toBe("Deep sleep");
  expect(metrics[i + 1].name).toBe("REM sleep");
  expect(metrics[i].data).toEqual([122, 178]);
  expect(metrics[i].value).toBe("2h 30m");
});

test("every trend has sourced guidance and stage examples scale to recorded sleep", () => {
  const { metrics } = trends([night(start, 420), night(start - day, 540)], 7);
  for (const metric of metrics) {
    expect(metric.guide.url).toStartWith("https://");
    expect(metric.guide.text.length).toBeGreaterThan(0);
  }
  expect(metrics.find((m) => m.name === "Deep sleep")?.guide.text).toContain("2h 0m");
  expect(metrics.find((m) => m.name === "Light sleep")?.guide.text).toContain("4h 0m");
  expect(metrics.find((m) => m.name === "REM sleep")?.guide.text).toContain("2h 0m");
});

test("nap selection and edits preserve sensor samples and main sleep", () => {
  const [main] = demo();
  const nap = main.naps![0];
  const second = night(nap.start + 7200, 15);
  const raw = { ...main, naps: [nap, second], alternatives: [night(main.start, 400)] };
  const range = { start: nap.start + 60, end: wake(nap) - 120 };
  const [edited] = editedNights([raw], { [nap.start]: range });
  const options = recordingOptions(raw, edited);
  expect(options.map((o) => o.isNap)).toEqual([false, false, true, true]);
  expect(options[2].label).toBe("Nap 1");
  expect(options[2].original).toBe(nap);
  expect(options[2].night.minutes).toEqual(nap.minutes.slice(1, -2));
  expect(options[2].night.naps).toBeUndefined();
  expect(options[3].night).toBe(second);
  expect(stats(edited).napMinutes).toBe(37);
  expect(report([edited], 480).score).toBe(report([raw], 480).score);
  expect(editedNights([raw], {})[0].naps![0].minutes).toHaveLength(25);
});

test("start and end handles preserve each other across midnight and keep sleep", () => {
  const n = night(start, 80);
  n.minutes.forEach((m, i) => {
    m.stage = i < 25 ? 1 : i < 60 ? 2 : 0;
  });
  const draft = draftFor(n);
  expect(nearestHandle(2, 0, 80)).toBe("start");
  expect(nearestHandle(78, 0, 80)).toBe("end");
  const { maxStart } = editorState(n, n, draft);
  const invalid = editorState(n, n, moveHandle(n, draft, "end", 0));
  expect(invalid.valid).toBe(false);
  expect(invalid.maxStart).toBe(0);
  expect(maxStart).toBe(59);
  expect(snapTrim(n, "start", maxStart, 90, 3)).toBe(59);
  expect(snapTrim(n, "start", maxStart, 12, 3)).toBe(12);
  const moved = moveHandle(n, draft, "start", snapTrim(n, "start", maxStart, 26, 3));
  expect(moved.startText).toBe("12:15 AM");
  expect(moved.end).toBe(draft.end);
  const { min } = editorState(n, n, moved);
  expect(min).toBe(26);
  const both = moveHandle(n, moved, "end", snapTrim(n, "end", min, -1, 3));
  expect(both.start).toBe(moved.start);
  expect(editorState(n, n, both).valid).toBe(true);
  expect(editorState(n, n, both).preview.total).toBe(1);
});
test("settings keep the later change to each one and carry removals", () => {
  const legacy = cleanSettings({ goal: 495, edits: { 100: 160 }, approvals: {} });
  // Settings saved before syncing beat a device that never set them...
  expect(mergeSettings(noSettings, legacy)).toEqual(legacy);
  // ...but a tie keeps the base copy, so the Mac's copy wins over another unstamped one.
  expect(mergeSettings(legacy, cleanSettings({ goal: 450 })).goal).toBe(495);
  const later = changeGoal(legacy, 420, 2000);
  expect(mergeSettings(later, legacy).goal).toBe(420);
  expect(mergeSettings(legacy, later).goal).toBe(420);
  // Removing an edit is a stamped change, so it beats the older edit wherever it is merged.
  const removed = changeEdit(legacy, 100, undefined, 3000);
  expect(removed.edits).toEqual({});
  expect(mergeSettings(legacy, removed).edits).toEqual({});
  expect(mergeSettings(removed, legacy)).toEqual(removed);
  // A newer edit after the removal comes back.
  const again = changeEdit(removed, 100, { start: 40, end: 160 }, 4000);
  expect(mergeSettings(removed, again).edits).toEqual({ 100: { start: 40, end: 160 } });
  // Two changes in the same millisecond still order.
  const twice = changeGoal(changeGoal(noSettings, 450, 5000), 465, 5000);
  expect(mergeSettings(changeGoal(noSettings, 480, 5000), twice).goal).toBe(465);
});
test("settings from another device are cleaned before they are used", () => {
  expect(
    cleanSettings({
      goal: 10,
      edits: { 5: 9, x: 3, 6: { start: 1 }, 7: { start: 1, end: 2, extra: true } },
      approvals: { 8: { start: 1, fingerprint: -4 }, 9: { start: "1", fingerprint: 2 } },
      added: {
        60: { end: 660, nap: true, extra: 1 },
        120: { end: 60, nap: true },
        180: { end: 200, nap: false },
        240: { end: 240 + day + 60, nap: false },
        300: null,
      },
      changed: { goal: 7, "edit:5": -1, "approval:8": 3, "added:60": 5, other: 4 },
    }),
  ).toEqual({
    edits: { 5: 9, 7: { start: 1, end: 2 } },
    approvals: { 8: { start: 1, fingerprint: -4 } },
    added: { 60: { end: 660, nap: true } },
    changed: { goal: 7, "approval:8": 3, "added:60": 5 },
  });
  expect(cleanSettings(null)).toEqual(noSettings);
  expect(cleanSettings([1])).toEqual(noSettings);
});
test("phone, Mac and website end with the same settings and score", () => {
  const prior = night(start - day + 3600, 420);
  const mat = night(start, 480);
  const ring = { start: start - 600, minutes: night(0, 470).minutes, sources: ["RingConn"] };
  const ns = merge([prior, mat, ring]);
  // The phone approved the ring and trimmed the prior night before syncing existed.
  let phone = cleanSettings({
    goal: 480,
    edits: { [prior.start]: { start: prior.start, end: prior.start + 300 * 60 } },
    approvals: changeApproval(noSettings, ring).approvals,
  });
  let web = cleanSettings({ goal: 450 });
  let mac = noSettings;
  // Each sync sends the device's copy, then merges the Mac's reply under local changes.
  const sync = (local: typeof mac) => {
    mac = mergeSettings(mac, local);
    return mergeSettings(mac, local);
  };
  phone = sync(phone);
  web = sync(web);
  phone = sync(phone);
  expect(web).toEqual(phone);
  expect(web.goal).toBe(480);
  // A later change on the website reaches the phone, including a removed edit.
  web = sync(changeEdit(changeGoal(web, 510), prior.start));
  phone = sync(phone);
  expect(phone).toEqual(web);
  expect(phone.goal).toBe(510);
  expect(phone.edits).toEqual({});
  const score = (s: typeof mac) =>
    report(editedNights(approvedNights(ns, s.approvals), s.edits), s.goal).score;
  expect(score(phone)).toBe(score(web));
  expect(approvedNights(ns, phone.approvals)[0].sources).toEqual(["RingConn"]);
});

test("Withings Android preserves chest rate, prefers direct RR and excludes awake HRV", () => {
  const [n] = normalize([
    {
      startdate: start,
      enddate: start + 120,
      state: 1,
      chest: { [start]: 12, [start + 60]: 14 },
      rr: { [start]: 16 },
      sdnn: { [start]: 48 },
      snoring: { [start]: 60, [start + 60]: 0 },
    },
    { startdate: start + 120, enddate: start + 180, state: 0, sdnn: { [start + 120]: 70 } },
  ]);
  expect(n.minutes[0].chest).toBe(12);
  expect(stats(n).rr).toBe(15);
  expect(stats(n).sdnn).toBe(48);
  expect(stats(n).snore).toBe(1);
});
test("mat vitals trend below respiratory rate and hide without readings", () => {
  const latest = {
    start,
    minutes: [
      { stage: 1, rr: 15, chest: 13, sdnn: 50, snoring: 30, mvt_score: 4 },
      { stage: 2, rr: 16, chest: 14, sdnn: 70, snoring: 30, mvt_score: 0 },
      { stage: 0, rr: 22, chest: 20, sdnn: 90, snoring: 0, mvt_score: 200 },
      { stage: 3, rr: 14, chest: 12, sdnn: 60, snoring: 0, mvt_score: 2 },
    ],
  };
  const { metrics } = trends([latest, night(start - day)], 7);
  const names = metrics.map((m) => m.name);
  expect(names.slice(names.indexOf("REM sleep"))).toEqual([
    "REM sleep",
    "Sleep efficiency",
    "Respiratory rate",
    "Chest movement rate",
    "HRV (SDNN)",
    "Snoring",
    "Movement",
    "Awakenings",
    "Naps",
  ]);
  const metric = (name: string) => metrics.find((m) => m.name === name)!;
  expect(metric("Chest movement rate").value).toBe("13.0 br/min");
  expect(metric("HRV (SDNN)").value).toBe("60 ms");
  expect(metric("Snoring").value).toBe("1m");
  // Awake movement stays out of the sleeping average, and nights without readings break the line.
  expect(metric("Movement").value).toBe("2.0");
  expect(metric("Movement").data[0]).toBeNaN();
  for (const m of metrics) {
    expect(m.guide.url).toStartWith("https://");
    expect(trendReading(m.unit, m.data[1])).not.toContain("NaN");
  }
  const bare = trends([night(start)], 7).metrics.map((m) => m.name);
  for (const name of ["Chest movement rate", "HRV (SDNN)", "Snoring", "Movement"])
    expect(bare).not.toContain(name);
  expect(bare).toContain("Sleep efficiency");
});

test("regularity lines up seven wake dates on one clock and leaves gaps", () => {
  // Wake dates June 4–10. Local times, so the test holds in any time zone.
  const sleep = (d: number, hour: number, minutes: number) => ({
    start: new Date(2026, 5, d, hour).getTime() / 1000,
    minutes: Array.from({ length: minutes }, () => ({ stage: 1 })),
  });
  // 11 PM–7 AM, except June 9, which starts after midnight: 1 AM–7 AM.
  const week = [sleep(9, 23, 480), sleep(9, 1, 360), sleep(7, 23, 480), sleep(4, 23, 480)];
  const r = regularity([...week, sleep(1, 23, 480)]);
  expect(r.slots.map((v) => v.night?.bed)).toEqual([
    undefined,
    -60,
    undefined,
    undefined,
    -60,
    60,
    -60,
  ]);
  expect(r.slots[6].date).toBe("Wed, Jun 10");
  expect(r.count).toBe(4);
  expect(timeOfDay(r.bed.avg)).toBe("11:30 PM");
  expect(timeOfDay(r.rise.avg)).toBe("7:00 AM");
  expect(r.rise.spread).toBe(0);
  expect(r.rating.label).toBe("Fair");
  expect(r.slots[5].night!.versus).toBe("Bed 1h 30m later · Rise average · Sleep 1h 30m shorter");
  expect([r.at(-60), r.at(420)]).toEqual([0, 100]);
  expect(r.ticks).toEqual([0, 180, 360]);
  expect(regularity(week.slice(2)).rating.label).toBe("Not enough nights");
  // A main sleep within one day is not pushed back to the evening before.
  expect(regularity([sleep(10, 13, 300)]).slots[6].night!.bed).toBe(780);
});

test("sleep range places time asleep in equal-width bands around 7–9 hours", () => {
  const place = (m: number) => [sleepRange(m).band, sleepRange(m).at];
  expect(place(0)).toEqual([0, 0]);
  expect(place(359)[0]).toBe(0);
  expect(place(360)).toEqual([1, 25]);
  expect(place(390)).toEqual([1, 37.5]);
  expect(place(420)).toEqual([2, 50]);
  // Nine hours is still recommended.
  expect(place(540)).toEqual([2, 75]);
  expect(place(541)[0]).toBe(3);
  expect(place(900)).toEqual([3, 100]);
  // The time asleep always has the same color as its band.
  for (const m of [0, 299, 359, 360, 419, 420, 540, 541, 600])
    expect(asleepColor(m)).toBe(sleepRange(m).color);
  for (const m of [0, 301, 359]) expect(asleepColor(m)).toBe(heartColor);
  for (const m of [360, 419, 541]) expect(asleepColor(m)).toBe(colors[0]);
  for (const m of [420, 540]) expect(asleepColor(m)).toBe(colors[3]);
});

test("calendar bars show main sleep against the goal", () => {
  const nap = { start: 200000, minutes: Array.from({ length: 30 }, () => ({ stage: 1 })) };
  const minutes = [0, 1, 2, 3, 5, -1, 15].map((stage) => ({ stage }));
  // Awake, missing and out-of-bed minutes don't count, and neither do naps.
  expect(timeAsleep({ start: 100000, minutes, naps: [nap] } as Parameters<typeof wake>[0])).toBe(4);
  expect([0, 240, 480, 600].map((m) => goalShare(m, 480))).toEqual([0, 50, 100, 100]);
  // The key's hours sit on the edges where the color changes.
  expect(asleepKey.map((k) => k.text)).toEqual(["7–9h", "6–7h or over 9h", "Under 6h"]);
  const [good, off, low] = asleepKey.map((k) => k.color);
  expect([420, 540, 360, 419, 541, 359].map(asleepColor)).toEqual([good, good, off, off, off, low]);
});

// Usage events for each stretch of phone use, given as local [day, hour, minute] ends.
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).valueOf();
const use = (from: number, to: number): [number, number][] => [
  [from - 1000, 15],
  [from, 18],
  [to, 16],
  [to + 500, 17],
];
const glance = (t: number): [number, number][] => [
  [t, 15],
  [t + 8000, 16],
];
test("phone nights run from the last use to the next unlock", () => {
  const events = [
    ...use(at(23, 21), at(24, 0, 30)),
    // Six minutes of use is a real wake-up, so the stretch before it stays separate.
    ...use(at(24, 3), at(24, 3, 6)),
    ...glance(at(24, 7, 35)),
    ...glance(at(24, 7, 43)),
    ...use(at(24, 8, 16), at(24, 9)),
    // A daytime stretch, and one still open, are not nights.
    ...use(at(24, 15), at(24, 23)),
  ];
  const [n, ...rest] = phoneNights(events);
  expect(rest).toEqual([]);
  expect([n.start * 1000, wake(n) * 1000]).toEqual([at(24, 3, 6), at(24, 8, 16)]);
  expect(isEstimate(n)).toBe(true);
  expect(stats(n).total).toBe(310);
  expect(parse([n])).toEqual([n]);
});
test("a brief overnight check is awake time, not the end of the night", () => {
  const [n, ...rest] = phoneNights([
    ...use(at(23, 22), at(23, 23)),
    ...use(at(24, 3), at(24, 3, 2)),
    ...use(at(24, 7), at(24, 8)),
  ]);
  expect(rest).toEqual([]);
  expect(n.minutes.length).toBe(480);
  expect(stats(n)).toMatchObject({ awake: 2, awakenings: 1, total: 478 });
});
test("phone nights skip an unseen start, a powered-off screen and a missing lock screen", () => {
  expect(phoneNights([])).toEqual([]);
  expect(phoneNights(use(at(24, 7), at(24, 8)))).toEqual([]);
  // Shutting down ends use even without a screen-off event.
  const off = phoneNights([
    [at(23, 22), 15],
    [at(23, 22), 18],
    [at(23, 23), 26],
    [at(24, 6), 27],
    ...use(at(24, 7), at(24, 8)),
  ]);
  expect(off.map((n) => n.minutes.length)).toEqual([480]);
  const unlockedPhone = phoneNights([
    [at(23, 22), 15],
    [at(23, 23), 16],
    [at(24, 7), 15],
  ]);
  expect(unlockedPhone.map((n) => n.minutes.length)).toEqual([480]);
});
test("recordings replace phone estimates", () => {
  const guess = (s: number, length: number) => ({
    ...night(s, length),
    sources: [phoneEstimate],
  });
  const only = merge([guess(start, 200), guess(start + 300 * 60, 240)]);
  expect(only).toHaveLength(1);
  expect(only[0].minutes.length).toBe(240);
  expect(only[0].alternatives ?? only[0].naps).toBeUndefined();
  // A shorter overlapping recording wins, in either order, without keeping the estimate.
  const ring = { ...night(start + 3600, 300), sources: ["RingConn"] };
  for (const ns of [
    [guess(start, 480), ring],
    [ring, guess(start, 480)],
  ])
    expect(merge(ns)).toEqual([ring]);
  // So does a full night elsewhere on the date. A separate nap does not.
  const later = { ...night(start + 500 * 60, 200), sources: ["RingConn"] };
  expect(merge([guess(start, 480), later])).toEqual([later]);
  const nap = night(start + 14 * 3600, 30);
  expect(merge([guess(start, 480), nap])).toEqual([{ ...guess(start, 480), naps: [nap] }]);

  const first = addEstimates([ring], [guess(start, 480), guess(start - day, 400)]);
  expect(first.added.map((n) => n.start)).toEqual([start - day]);
  expect(first.nights).toHaveLength(2);
  const again = addEstimates(first.nights, [guess(start, 480), guess(start - day, 400)]);
  expect(again.added).toEqual([]);
  expect(again.nights).toBe(first.nights);
});
test("phone estimates stay out of scores and trends", () => {
  const guess = { ...night(start, 200), sources: [phoneEstimate] };
  const real = [night(start - day, 480), night(start - 2 * day, 480)];
  const { score, count } = report(real);
  expect(report([real[0], guess, real[1]])).toMatchObject({ score, count });
  expect(trends([guess, ...real], 30)).toEqual(trends(real, 30));
  expect(regularity([guess, ...real]).count).toBe(2);
  expect(trends([guess], 30)).toMatchObject({ recent: [], metrics: [] });
});
test("regularity places a phone estimate without counting it", () => {
  const sleep = (d: number, hour: number, minutes: number) => ({
    start: new Date(2026, 5, d, hour).getTime() / 1000,
    minutes: Array.from({ length: minutes }, () => ({ stage: 1 })),
  });
  const guess = { ...sleep(10, 2, 300), sources: [phoneEstimate] };
  const real = [sleep(8, 23, 480), sleep(7, 23, 480), sleep(6, 23, 480)];
  const r = regularity([guess, ...real]);
  // The week ends on the estimate's day, and its times fit on the chart.
  expect(r.slots[6]).toMatchObject({ date: "Wed, Jun 10", night: { estimate: true, bed: 120 } });
  expect(r.slots[6].night!.versus).toBe("Bed 3h 0m later · Rise average · Sleep 3h 0m shorter");
  expect(r.slots[5].night!.estimate).toBe(false);
  expect(r.count).toBe(3);
  expect(r.bed).toEqual({ avg: -60, spread: 0 });
  expect(r.rating.label).toBe("Good");
  // With no recordings that week, there is no average to compare with.
  const alone = regularity([guess, sleep(1, 23, 480)]);
  expect(alone.count).toBe(0);
  expect(alone.rating.label).toBe("Not enough nights");
  expect(alone.slots[6].night!.versus).toBeNull();
  expect([alone.at(120), alone.at(420)]).toEqual([0, 100]);
});

test("lock times are listed by unlock day and minimum length", () => {
  const locks = phoneLocks([
    ...use(at(23, 21), at(23, 23)),
    ...use(at(24, 7), at(24, 14)),
    // Waking the screen without unlocking doesn't end a lock.
    ...glance(at(24, 15)),
    ...use(at(24, 16), at(24, 17)),
    ...use(at(24, 17, 15), at(24, 18)),
    ...use(at(24, 18, 14), at(24, 19)),
  ]);
  const list = (d: number, min: number) =>
    lockBlocks(locks, new Date(at(d, 12)), min).map((b) => [b.start * 1000, wake(b) * 1000]);
  const night = [at(23, 23), at(24, 7)],
    nap = [at(24, 14), at(24, 16)],
    quarter = [at(24, 17), at(24, 17, 15)];
  expect(list(24, 15)).toEqual([night, nap, quarter]);
  expect(list(24, 10)).toHaveLength(4);
  expect(list(24, 60)).toEqual([night, nap]);
  expect(list(23, 15)).toEqual([]);
  // Saved lock times survive once Android drops their events, without duplicates.
  expect(mergeLocks(locks, locks.slice(2), 0)).toEqual(locks);
  expect(mergeLocks(locks, [], at(24, 12) / 1000)).toEqual(locks.slice(1));
});
test("added sleep joins a recorded day without replacing or being approved", () => {
  const mat = { ...night(start, 420), sources: ["Sleep Pad"], naps: [night(start + 9 * 3600, 20)] };
  const raw = [mat, night(start - day, 480)];
  const from = start + 14 * 3600;
  // Longer than the recording, and still not the main sleep.
  const s = addSleep(noSettings, from, { end: from + 500 * 60, nap: false }, 1000);
  const [n] = withAdded(raw, s);
  expect(n).toMatchObject(mat);
  expect(n.alternatives).toHaveLength(1);
  expect(isAdded(n.alternatives![0])).toBe(true);
  expect(raw[0]).toBe(mat);
  expect(approvedNights(withAdded(raw, s), s.approvals)[0].start).toBe(start);
  const { metrics, groups } = trends(withAdded(raw, s), 30);
  expect({ metrics, groups }).toEqual(
    (({ metrics, groups }) => ({ metrics, groups }))(trends(raw, 30)),
  );

  // Approving it works like any other recording. Removing and adding it again starts over.
  const approved = changeApproval(s, n.alternatives![0], 2000);
  expect(approvedNights(withAdded(raw, approved), approved.approvals)[0].start).toBe(from);
  const trimmed = changeEdit(approved, from, { start: from + 60, end: from + 6000 }, 2500);
  const removed = removeSleep(trimmed, from, 3000);
  expect(withAdded(raw, removed)).toBe(raw);
  expect(removed).toMatchObject({ added: {}, approvals: {}, edits: {} });
  // The removal reaches a device that still has it.
  expect(mergeSettings(trimmed, removed)).toEqual(removed);
  expect(mergeSettings(removed, s).added).toEqual({});
});
test("added naps join the day's naps, and the only sleep on a day leads it", () => {
  const raw = [night(start, 420)];
  const nap = start + 14 * 3600;
  const s = addSleep(noSettings, nap, { end: nap + 7200, nap: true }, 1000);
  const [n] = withAdded(raw, s);
  expect(n.alternatives).toBeUndefined();
  expect(stats(n).napMinutes).toBe(120);
  expect(recordingOptions(n, n).map((o) => [o.label, o.isNap])).toEqual([
    ["Main sleep", false],
    ["Nap · Added", true],
  ]);
  // A nap alone is still a nap, so it stays out of Trends.
  const alone = withAdded([], s);
  expect(recordingOptions(alone[0], alone[0])[0].isNap).toBe(true);
  expect(trends(alone, 30).recent).toEqual([]);
  // Sleep added to an empty day leads it. The first one added stays first.
  const later = addSleep(s, nap + 4 * 3600, { end: nap + 5 * 3600, nap: false }, 2000);
  const both = addSleep(later, nap - 4 * 3600, { end: nap - 3600, nap: false }, 3000);
  const [empty] = withAdded([], both);
  expect(empty.start).toBe(nap + 4 * 3600);
  expect([empty.alternatives?.length, empty.naps?.length]).toEqual([1, 1]);
  expect(trends([empty], 30).recent).toHaveLength(1);
  // A phone estimate that turns up later doesn't take its place, but one already saved stays.
  const guess = { ...night(start, 420), sources: [phoneEstimate] };
  expect(addEstimates([], [guess], both.added).nights).toEqual([]);
  expect(addEstimates([], [guess], s.added).nights).toEqual([guess]);
  expect(withAdded([guess], both)[0]).toMatchObject(guess);
});
test("combining a phone estimate and an added nap makes one sleep, and splitting undoes it", () => {
  const bed = start,
    nap = bed + 330 * 60;
  const guess = {
    start: bed,
    minutes: Array.from({ length: 230 }, (_, i) => ({ stage: i === 100 ? 0 : 5 })),
    sources: ["Phone estimate"],
  };
  const before = addSleep(noSettings, nap, { end: nap + 170 * 60, nap: true }, 1);
  const pieces = (s: typeof before) => {
    const [n] = withAdded([guess], s);
    return recordingOptions(n, editedNights([n], s.edits)[0]);
  };
  const s = combineSleep(before, pieces(before), 2);
  expect(Object.keys(s.added)).toEqual([String(bed)]);
  // The parts survive a sync.
  expect(cleanSettings(JSON.parse(JSON.stringify(s)))).toEqual(s);
  expect(mergeSettings(before, s).added).toEqual(s.added);
  const [n, ...others] = withAdded([guess], s);
  expect(others).toEqual([]);
  expect(n.sources).toEqual(["Combined sleep", "Phone estimate"]);
  // The Regularity card still outlines it and leaves it out of the averages.
  const week = regularity([n]);
  expect(week.count).toBe(0);
  expect(week.slots[6].night).toMatchObject({ asleep: 399, estimate: true });
  expect(n.naps).toBeUndefined();
  expect(n.alternatives).toBeUndefined();
  expect(wake(n)).toBe(nap + 170 * 60);
  expect(stats(n)).toMatchObject({ total: 399, awake: 101, napMinutes: 0 });
  expect(trends([n], 7).recent).toHaveLength(1);

  // Combining again keeps where each part came from.
  const later = wake(n) + 1800;
  const more = addSleep(s, later, { end: later + 1200, nap: true }, 3);
  const again = combineSleep(more, pieces(more), 4);
  expect(again.added[bed].parts?.map((p) => p.from)).toEqual([
    "estimate",
    "estimate",
    "nap",
    "nap",
  ]);

  const split = splitSleep(s, bed, 5);
  expect(split.added).toEqual(before.added);
  expect(withAdded([guess], split)).toEqual(withAdded([guess], before));

  // A real recording leads the day, with the combined sleep beside it.
  const [real] = withAdded([{ ...night(bed, 400), sources: ["Pad"] }], s);
  expect(real.sources).toEqual(["Pad"]);
  expect(real.alternatives).toHaveLength(1);
});
test("only naps combine into a nap, and bad or overlong combinations are rejected", () => {
  let s = addSleep(noSettings, start, { end: start + 1800, nap: true }, 1);
  s = addSleep(s, start + 3600, { end: start + 5400, nap: true }, 1);
  const [n] = withAdded([], s);
  const both = combineSleep(s, recordingOptions(n, n), 2);
  expect(both.added[start].nap).toBe(true);
  // Combined sleep without a phone estimate counts like other added sleep.
  const added = addSleep(s, start, { end: start + 1800, nap: false }, 2);
  const [day1] = withAdded([], added);
  const [whole] = withAdded([], combineSleep(added, recordingOptions(day1, day1), 3));
  expect(whole.sources).toEqual(["Combined sleep"]);
  expect(regularity([whole]).count).toBe(1);
  expect(joinSleep([n])).toBeNull();
  expect(joinSleep([n, { ...n, start: n.start + day }])).toBeNull();
  expect(
    cleanSettings({
      added: { 60: { end: 660, nap: false, parts: [{ start: 60, end: 600, from: "nap" }] } },
    }).added,
  ).toEqual({});
});
