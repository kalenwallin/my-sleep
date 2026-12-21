import { inflateRawSync } from "node:zlib";
import { merge, normalize, tag, vitals, wake, type Night, type Segment } from "../mobile/src/sleep";

// Withings "Save my data" archives: a flat .zip of CSV files. Mat rows hold a start time
// plus JSON arrays of durations (seconds) and values, so each row covers one chunk of a night.
class Unreadable extends Error {}

export function unzip(zip: Buffer) {
  const files = new Map<string, () => string>();
  const floor = Math.max(0, zip.length - 65557);
  let end = zip.length - 22;
  while (end >= floor && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < floor) throw new Unreadable("Choose a Withings archive (.zip).");
  let p = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Unreadable("This archive is damaged.");
    const method = zip.readUInt16LE(p + 10),
      size = zip.readUInt32LE(p + 20),
      length = zip.readUInt16LE(p + 28),
      local = zip.readUInt32LE(p + 42);
    const name = zip
      .toString("utf8", p + 46, p + 46 + length)
      .split("/")
      .pop()!;
    const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(data, data + size);
    if (method === 0 || method === 8)
      files.set(name, () =>
        (method ? inflateRawSync(raw, { maxOutputLength: 2 ** 28 }) : raw).toString("utf8"),
      );
    p += 46 + length + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  return files;
}

export function table(text = "") {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const [head = [], ...body] = rows;
  return body
    .filter((r) => r.length > 1)
    .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

// Minute timestamp → value. Overlapping or repeated rows collapse onto the same minute.
function series(text: string | undefined, perSecond = false) {
  const out = new Map<number, number>();
  for (const r of table(text)) {
    let at = Date.parse(r.start) / 1000;
    const spans: unknown = JSON.parse(r.duration || "[]"),
      values: unknown = JSON.parse(r.value || "[]");
    if (!Number.isFinite(at) || !Array.isArray(spans) || !Array.isArray(values))
      throw new Unreadable("This archive has an unreadable sleep row.");
    spans.forEach((span, i) => {
      const v = values[i];
      if (typeof span !== "number" || !(span > 0) || span > 86400) return;
      if (typeof v === "number" && Number.isFinite(v))
        for (let s = 0; s < span; s += 60)
          out.set(Math.round((at + s) / 60) * 60, perSecond ? v * Math.min(60, span - s) : v);
      at += span;
    });
  }
  return out;
}

function clip(n: Night, windows: number[][]) {
  const end = wake(n),
    hits = windows.filter(([a, b]) => a < end && b > n.start);
  if (!hits.length) return n;
  const from = Math.max(0, Math.round((Math.min(...hits.map((w) => w[0])) - n.start) / 60)),
    to = Math.min(
      n.minutes.length,
      Math.round((Math.max(...hits.map((w) => w[1])) - n.start) / 60),
    );
  return { start: n.start + from * 60, minutes: n.minutes.slice(from, to) };
}

export function archive(file: (name: string) => string | undefined): Night[] {
  const stage = series(file("raw_bed_sleep-state.csv"));
  if (!stage.size) throw new Unreadable("This archive has no Withings mat sleep recordings.");
  // Archives leave respiratory-rate.csv empty and report breathing as chest movement rate.
  const rr = series(file("raw_bed_respiratory-rate.csv"));
  const chest = series(file("raw_bed_Chest Movement Rate.csv"));
  // Minutes with an HRV quality of 0 repeat stale or saturated SDNN values (up to 255).
  const quality = series(file("raw_bed_HRV Quality score.csv"));
  const sdnn = [...series(file("raw_bed_HR SD NN.csv"))].filter(
    ([t, v]) => (!quality.size || (quality.get(t) ?? 0) > 0) && v >= 5 && v <= 250,
  );
  const readings = {
    hr: series(file("raw_bed_hr.csv")),
    rr: rr.size ? rr : chest,
    chest,
    // Snoring is a 0/1 flag per chunk. Sleep v2 Get reports seconds per minute.
    snoring: series(file("raw_bed_snoring.csv"), true),
    mvt_score: series(file("raw_bed_Movement score.csv")),
    sdnn: new Map(sdnn),
  };
  const segments: Segment[] = [];
  for (const t of [...stage.keys()].sort((a, b) => a - b)) {
    const state = stage.get(t)!;
    let s = segments.at(-1);
    if (!s || s.enddate !== t || s.state !== state || t - s.startdate >= 3600)
      segments.push((s = { startdate: t, enddate: t, state }));
    s.enddate = t + 60;
    for (const k of vitals) {
      const v = readings[k].get(t);
      if (v != null) (s[k] ??= {})[t] = v;
    }
  }
  // sleep.csv holds Withings' own session bounds. Trim each night to them so awake time
  // logged after Withings closed the session doesn't count as time in bed.
  const windows = table(file("sleep.csv"))
    .filter((r) => ["light (s)", "deep (s)", "rem (s)"].some((k) => !(k in r) || +r[k] > 0))
    .map((r) => [Date.parse(r.from) / 1000, Date.parse(r.to) / 1000])
    .filter(([a, b]) => b > a);
  const nights = merge(
    normalize(segments)
      .flatMap(({ start, minutes, naps = [] }) => [{ start, minutes }, ...naps])
      .map((n) => clip(n, windows))
      .filter((n) => n.minutes.some((m) => m.stage >= 1 && m.stage <= 5)),
  );
  if (!nights.length) throw new Unreadable("This archive has no Withings mat sleep recordings.");
  return tag(nights, "Withings archive");
}

export function readArchive(zip: Buffer) {
  try {
    const files = unzip(zip);
    return archive((name) => files.get(name)?.());
  } catch (e) {
    // Keep messages from our checks and normalize(); hide buffer, JSON and zlib internals.
    const known = e instanceof Error && (e instanceof Unreadable || e.constructor === Error);
    throw known && !("code" in e) ? e : Error("This file is not a readable Withings archive.");
  }
}
