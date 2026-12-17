import { NightPicker } from "../NightPicker";
import { createFileRoute } from "@tanstack/react-router";
import { memo, type PointerEvent, useState, useEffect, useRef, type ReactNode } from "react";
import Dexie from "dexie";
import {
  Moon,
  ChartNoAxesCombined,
  HeartPulse,
  Wind,
  AlarmClock,
  Sun,
  Activity,
  ChevronDown,
  Settings2,
  RefreshCw,
  X,
  Layers,
  ArrowDownToLine,
  Smartphone,
  FileArchive,
  Power,
  Target,
  Upload,
  CircleCheck,
  Link2,
  Copy,
  Check,
  Trash2,
  LoaderCircle,
  CircleStop,
} from "lucide-react";
import type { PadStatus } from "../../pad";
import {
  demo,
  parse,
  merge,
  report,
  formula,
  date,
  duration,
  clock,
  wake,
  reading,
  breaths,
  respiratoryRate,
  stats,
  trendReading,
  trends,
  order,
  colors,
  stages,
  line,
  recordings,
  source,
  type Night,
  type WakeEditor,
  type WakeEdits,
  editedNights,
  draftFor,
  editorState,
  enterTime,
  timeDigits,
  moveEnd,
  snapEnd,
  type SleepRange,
} from "../../../mobile/src/sleep";
export const Route = createFileRoute("/")({ component: App, ssr: false });
const db = new Dexie("MySleep");
db.version(1).stores({ recordings: "start" });
const records = db.table<Night, number>("recordings");
const samples: Night[] = demo();
const callback = "http://localhost:3014/withings/callback";
type Status = {
  connected: boolean;
  paired: boolean;
  nights: number;
  last?: { file: string; nights: number; at: number };
  problem?: string;
};
async function api(path: string, body: Blob | object = {}) {
  const raw = body instanceof Blob;
  const res = await fetch("/withings/" + path, {
    method: "POST",
    headers: { "X-MySleep": "1", "Content-Type": raw ? "application/zip" : "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "Failed to reach MySleep");
  return data;
}
function Chart({
  data,
  color,
  labels,
  format,
}: {
  data: number[];
  color: string;
  labels: string[];
  format: (v: number) => string;
}) {
  const [i, set] = useState(-1);
  const valid = data.filter(Number.isFinite);
  if (!valid.length) return <p>No readings available</p>;
  const lo = Math.min(...valid),
    hi = Math.max(...valid);
  return (
    <div className="graph">
      <div className="axis">
        <span>{+hi.toFixed(1)}</span>
        <span>{+((lo + hi) / 2).toFixed(1)}</span>
        <span>{+lo.toFixed(1)}</span>
      </div>
      <div
        className="plot"
        onPointerLeave={() => set(-1)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          set(Math.round(((e.clientX - r.left) / r.width) * (data.length - 1)));
        }}
      >
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
          <path
            d={line(data)}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            stroke={color}
          />
        </svg>
        {i >= 0 && (
          <Cursor pos={i / Math.max(1, data.length - 1)}>
            {labels[i]} · {format(data[i])}
          </Cursor>
        )}
        <div className="ticks">
          <span>{labels[0]}</span>
          <span>{labels.length > 2 ? labels[Math.floor(data.length / 2)] : ""}</span>
          <span>{labels.at(-1)}</span>
        </div>
      </div>
    </div>
  );
}
function Cursor({ pos, children }: { pos: number; children: ReactNode }) {
  return (
    <div className="cursor" style={{ left: pos * 100 + "%" }}>
      <span style={{ transform: "translateX(-" + pos * 100 + "%)" }}>{children}</span>
    </div>
  );
}
const StagePlot = memo(function StagePlot({ night }: { night: Night }) {
  const a = night.minutes;
  return (
    <svg viewBox={"0 0 " + a.length + " 120"} preserveAspectRatio="none">
      {a.map((v, j) =>
        j &&
        v.stage !== a[j - 1].stage &&
        order.includes(v.stage) &&
        order.includes(a[j - 1].stage) ? (
          <path
            key={j}
            stroke="#5474a9"
            strokeWidth="1.3"
            d={
              "M" +
              j +
              " " +
              (order.indexOf(a[j - 1].stage) * 30 + 15) +
              "V" +
              (order.indexOf(v.stage) * 30 + 15)
            }
          />
        ) : null,
      )}
      {order.map((k, row) => (
        <path
          key={k}
          d={a
            .map((v, j) => (v.stage === k ? "M" + j + " " + (row * 30 + 15) + "h1.1" : ""))
            .join("")}
          stroke={colors[k]}
          strokeWidth="20"
        />
      ))}
    </svg>
  );
});
function SleepEditor({
  original,
  change,
  current,
  children,
}: WakeEditor & { current: Night; children: ReactNode }) {
  const [editing, edit] = useState(false);
  const [draft, update] = useState(() => draftFor(current));
  const { full, min, from, length, valid, changed, canRestore, range, preview, end } = editorState(
    original,
    current,
    draft,
  );
  const set = (value: number) => update((d) => moveEnd(original, d, value));
  if (!editing || full < 2)
    return (
      <>
        <h3>
          <Layers /> Sleep stages <small>Hover or use arrow keys</small>
          {full > 1 && (
            <button
              onClick={() => {
                update(draftFor(current));
                edit(true);
              }}
            >
              Edit
            </button>
          )}
        </h3>
        {children}
      </>
    );
  const seek = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    set(snapEnd(original, min, ((e.clientX - left) * full) / width));
  };

  return (
    <div className="end-editor">
      <h3>
        <Layers /> Sleep stages <b>Wake time · {clock(end)}</b>
      </h3>
      <div className="stageBody">
        <div>
          {order.map((k) => (
            <div className="label" key={k}>
              {stages[k]}
            </div>
          ))}
        </div>
        <div
          className="timeline trim"
          role="slider"
          tabIndex={0}
          aria-label="Wake time"
          aria-valuemin={min}
          aria-valuemax={full}
          aria-valuenow={length}
          aria-valuetext={clock(end)}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            seek(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e);
          }}
          onKeyDown={(e) => {
            const values: Record<string, number> = {
              ArrowLeft: length - 1,
              ArrowRight: length + 1,
              ArrowUp: length + 1,
              ArrowDown: length - 1,
              Home: min,
              End: full,
            };
            if (Object.hasOwn(values, e.key)) {
              e.preventDefault();
              set(Math.max(min, Math.min(full, values[e.key])));
            }
          }}
        >
          <StagePlot night={original} />
          {from > 0 && (
            <div className="removed before-start" style={{ width: (100 * from) / full + "%" }} />
          )}
          <div className="removed" style={{ left: (100 * length) / full + "%" }} />
          <div className="ticks">
            <span>{clock(original.start)}</span>
            <span>Drag to trim</span>
            <span>{clock(wake(original))}</span>
          </div>
        </div>
      </div>
      <div className="edit-times">
        {(["start", "end"] as const).map((side) => {
          const label = side === "start" ? "Start" : "End";
          const [time, period] = (side === "start" ? draft.startText : draft.endText).split(" ");
          return (
            <div key={side}>
              <label htmlFor={side + "-time"}>{label}</label>
              <input
                id={side + "-time"}
                type="text"
                inputMode="numeric"
                placeholder="H:MM"
                value={time}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const value = timeDigits(e.target.value);
                  update((d) => enterTime(original, d, side, value + " " + period));
                }}
              />
              <select
                aria-label={label + " AM or PM"}
                value={period}
                onChange={(e) => {
                  const value = e.target.value;
                  update((d) => enterTime(original, d, side, time + " " + value));
                }}
              >
                <option>AM</option>
                <option>PM</option>
              </select>
            </div>
          );
        })}
      </div>
      {valid ? (
        <span>
          {duration(full - length + from)} removed · {duration(preview.total)} asleep ·{" "}
          {reading(preview.efficiency, "%")} efficient
        </span>
      ) : (
        <span role="alert">
          Choose times within the recording. Keep some sleep and end on the original wake date.
        </span>
      )}
      <div className="actions">
        <button onClick={() => edit(false)}>Cancel</button>
        <button
          className="active"
          disabled={!valid || !changed}
          onClick={() => {
            change(original.start, range);
            edit(false);
          }}
        >
          Save
        </button>
        {canRestore && <button onClick={() => update(draftFor(original))}>Restore original</button>}
      </div>
    </div>
  );
}
function Last({ ns, goal, original, change }: WakeEditor & { ns: Night[]; goal: number }) {
  const options = recordings(ns[0]),
    [pick, setPick] = useState(0);
  return (
    <>
      {options.length > 1 && (
        <div className="switch recordings" role="radiogroup" aria-label="Recordings of this night">
          <span>
            <Layers /> {options.length} recordings
          </span>
          {options.map((o, i) => (
            <button
              key={i}
              role="radio"
              aria-checked={i === pick}
              className={i === pick ? "active" : ""}
              onClick={() => setPick(i)}
            >
              <b>{source(o, i)}</b>
              <small>
                {clock(o.start)} – {clock(wake(o))} · {duration(stats(o).total)} asleep
              </small>
            </button>
          ))}
        </div>
      )}
      <Report
        original={recordings(original)[pick]}
        change={change}
        key={pick}
        ns={[options[pick], ...ns.slice(1)]}
        goal={goal}
      />
    </>
  );
}
function Report({ ns, goal, original, change }: WakeEditor & { ns: Night[]; goal: number }) {
  const { s, avg, count, parts, score } = report(ns, goal);
  const n = ns[0],
    a = n.minutes,
    times = a.map((_, i) => clock(n.start + i * 60)),
    [i, set] = useState(-1);
  const m = a[i];
  const ticks = (
    <div className="ticks">
      {[0, 1, 2, 3, 4].map((t) => (
        <span key={t}>{clock(n.start + a.length * 15 * t)}</span>
      ))}
    </div>
  );
  return (
    <div className="layout">
      <article className="score">
        <h3>
          <Moon /> Sleep score
        </h3>
        <div className="summary">
          <div
            className="ring"
            style={{ background: "conic-gradient(#79e5dc,#6597ff " + score + "%,#243e65 0)" }}
          >
            <div>
              <strong>{score}</strong>
              <small>out of 100</small>
            </div>
          </div>
          <div>
            <small>Time asleep</small>
            <h2>{duration(s.total)}</h2>
            <small>
              {clock(n.start)} – {clock(wake(n))}
            </small>
            <p>{reading(s.efficiency, "%")} efficient</p>
          </div>
        </div>
        <details>
          <summary>
            How your score works <ChevronDown />
          </summary>
          {parts.map((p) => (
            <p key={p.label}>
              <b>
                {p.label} · {p.value}/{p.max}
              </b>
              <br />
              {p.detail}
            </p>
          ))}
          <small>{formula}</small>
        </details>
      </article>
      <article className="stages">
        <SleepEditor key={wake(n)} original={original} change={change} current={n}>
          <div className="stageBody">
            <div>
              {order.map((k) => (
                <div key={k} className="label">
                  {stages[k]}
                </div>
              ))}
            </div>
            <div
              className="timeline"
              role="slider"
              aria-label="Minute of sleep"
              aria-valuemin={0}
              aria-valuemax={a.length - 1}
              aria-valuenow={Math.max(0, i)}
              aria-valuetext={times[i] ?? times[0]}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  set(Math.min(a.length - 1, Math.max(0, i + (e.key === "ArrowLeft" ? -1 : 1))));
                }
              }}
              onFocus={() => set(0)}
              onBlur={() => set(-1)}
              onPointerLeave={() => set(-1)}
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                set(
                  Math.min(a.length - 1, Math.floor(((e.clientX - r.left) * a.length) / r.width)),
                );
              }}
            >
              <StagePlot night={n} />
              {m && (
                <Cursor pos={i / a.length}>
                  {times[i]} · {stages[m.stage] ?? (m.stage === 15 ? "Out of bed" : "Unclassified")}{" "}
                  · {reading(m.hr!, "bpm")}
                </Cursor>
              )}
              {ticks}
            </div>
          </div>
          <div className="legend">
            {order.map((k) => (
              <span key={k}>
                <i style={{ background: colors[k] }} />
                {stages[k]} <b>{duration(s.counts[k])}</b>
              </span>
            ))}
          </div>
        </SleepEditor>
      </article>
      <article className="half">
        <h3>
          <HeartPulse color="#ff89a9" />
          Heart rate
          <b>
            {reading(s.hr, "bpm")} <small>avg asleep</small>
          </b>
        </h3>
        <Chart
          data={a.map((v) => v.hr!)}
          color="#ff89a9"
          labels={times}
          format={(v) => reading(v, "bpm")}
        />
      </article>
      <article className="half">
        <h3>
          <Wind color="#47decd" /> Respiratory rate
          <b>
            {breaths(s.rr)} <small>avg asleep</small>
          </b>
        </h3>
        <Chart data={a.map(respiratoryRate)} color="#47decd" labels={times} format={breaths} />
      </article>
      <article className="half">
        <h3>
          <AlarmClock /> Sleep interruptions
        </h3>
        <div className="sleep-facts">
          <div>
            Awakenings <b>{s.awakenings}</b>
          </div>
          <div>
            Time awake during sleep <b>{duration(s.awake)}</b>
          </div>
          <div>
            Longest uninterrupted sleep <b>{duration(s.longest)}</b>
          </div>
        </div>
      </article>
      <article className="half">
        <h3>
          <Activity />
          Snoring & movement
        </h3>
        {(["snoring", "mvt_score"] as const).map((k, j) => (
          <div key={k} className="events">
            <div>{j ? "Movement" : "Snoring · " + duration(s.snore)}</div>
            {a.some((v) => v[k] != null) ? (
              <svg viewBox={"0 0 " + a.length + " 32"} preserveAspectRatio="none">
                <path
                  d={a
                    .map((v, jj) =>
                      v[k] ? "M" + jj + " 32v-" + (4 + (28 * v[k]) / (j ? 255 : 60)) : "",
                    )
                    .join("")}
                  stroke={j ? "#89aaff" : colors[0]}
                  strokeWidth="1.5"
                />
              </svg>
            ) : (
              <small>Unavailable for this recording</small>
            )}
          </div>
        ))}
        {ticks}
      </article>
      {!!n.naps?.length && (
        <article className="full">
          <h3>
            <Sun /> Naps{" "}
            <b>
              {duration(s.napMinutes)} <small>asleep</small>
            </b>
          </h3>
          <div className="sleep-facts">
            {n.naps.map((nap) => (
              <div key={nap.start}>
                {clock(nap.start)} – {clock(wake(nap))}
                <b>{duration(stats(nap).total)}</b>
              </div>
            ))}
          </div>
          <small>
            Separate sessions on this wake date. The score and sleep debt use main sleep only.
          </small>
        </article>
      )}
      <article className="full">
        <h3>
          <ChartNoAxesCombined />
          30-day comparison <small>{count} prior nights</small>
        </h3>
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th>This night</th>
              <th>Average</th>
            </tr>
          </thead>
          <tbody>
            {(["total", "efficiency", "hr", "rr", "snore"] as const).map((k, j) => {
              const fmt = (v: number) =>
                k === "rr"
                  ? breaths(v)
                  : k === "total" || k === "snore"
                    ? duration(v)
                    : reading(v, ["", "%", "bpm"][j]);
              return (
                <tr key={k}>
                  <td>
                    {["Time asleep", "Efficiency", "Heart rate", "Respiratory rate", "Snoring"][j]}
                  </td>
                  <td>{fmt(s[k])}</td>
                  <td>{fmt(avg(k))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </article>
    </div>
  );
}
function Trends({ ns, goal }: { ns: Night[]; goal: number }) {
  const [days, set] = useState(30);
  const { metrics, groups, recent } = trends(ns, days, goal);
  return (
    <>
      <div className="between">
        <p>
          {recent.length} recorded nights ending {date(ns[0])}
        </p>
        <div className="switch">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              aria-pressed={d === days}
              className={d === days ? "active" : ""}
              onClick={() => set(d)}
            >
              {d} days
            </button>
          ))}
        </div>
      </div>
      <div className="layout">
        {metrics.map((m) => (
          <article key={m.name} className="third">
            <h3>{m.name}</h3>
            <h2 style={{ color: m.color }}>{m.value}</h2>
            <small>{m.note}</small>
            <Chart
              data={m.data}
              color={m.color}
              labels={recent.map((n) => date(n).slice(5))}
              format={(v) => trendReading(m.unit, v)}
            />
            <small>{m.unit}</small>
          </article>
        ))}
        <article className="full">
          <h3>
            Weekday vs weekend <small>Grouped by wake-up day</small>
          </h3>
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th>Nights</th>
                <th>Time asleep</th>
                <th>Efficiency</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.name}>
                  <td>{g.name}</td>
                  <td>{g.count}</td>
                  <td>{g.total}</td>
                  <td>{g.eff}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      </div>
    </>
  );
}
function App() {
  const [raw, set] = useState(samples),
    [edits, setEdits] = useState<WakeEdits>({}),
    [idx, select] = useState(0),
    [trend, tab] = useState(false),
    [busy, working] = useState(false),
    [mac, update] = useState<Status>({ connected: false, paired: false, nights: 0 }),
    [error, warn] = useState(""),
    [code, pair] = useState(""),
    [goal, target] = useState(480),
    [copied, copy] = useState(false),
    [pad, setPad] = useState<PadStatus>({ status: "idle", stage: "" });
  const modal = useRef<HTMLDialogElement>(null),
    padModal = useRef<HTMLDialogElement>(null),
    seen = useRef(0);
  const connected = mac.connected,
    linked = connected || mac.nights > 0;
  async function run(fn: () => Promise<void>) {
    working(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Unable to load data");
      modal.current?.showModal();
    } finally {
      working(false);
    }
  }
  async function load(data: unknown) {
    const nights = merge([...(await records.toArray()), ...parse(data)]);
    await db.transaction("rw", records, async () => {
      await records.clear();
      await records.bulkPut(nights);
    });
    set(nights);
    select(0);
    modal.current?.close();
  }
  async function refresh(path = "sync") {
    const nights: Night[] = await api(path);
    const status: Status = await api("status");
    seen.current = status.last?.at ?? 0;
    update(status);
    if (nights.length) await load(nights);
  }
  async function upload(f: File) {
    if (!/\.zip$/i.test(f.name)) return load(JSON.parse(await f.text()));
    await load(await api("import?" + new URLSearchParams({ name: f.name }), f));
    update(await api("status"));
  }
  useEffect(() => {
    if (pad.status !== "running" || !pad.startedAt) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const status: PadStatus = await api("pad-status");
        if (!active) return;
        if (status.status === "complete") {
          await refresh("nights");
          padModal.current?.close();
        }
        setPad(status);
      } catch (e) {
        if (active)
          setPad({
            status: "error",
            stage: e instanceof Error ? e.message : "Sleep Pad sync failed",
          });
      }
    }, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pad]);
  async function openPad() {
    padModal.current?.showModal();
    if (pad.status === "running") return;
    setPad({ status: "running", stage: "Starting Sleep Pad sync…" });
    try {
      const status: PadStatus = await api("pad-sync");
      setPad(status);
    } catch (e) {
      setPad({ status: "error", stage: e instanceof Error ? e.message : "Could not start sync" });
    }
  }
  async function stopPad() {
    try {
      const status: PadStatus = await api("pad-cancel");
      setPad(status);
    } catch (e) {
      setPad({ status: "error", stage: e instanceof Error ? e.message : "Could not stop sync" });
    }
  }
  useEffect(() => {
    void run(async () => {
      setEdits(JSON.parse(localStorage.getItem("wakeEdits") ?? "{}"));
      target(Number(localStorage.getItem("goal")) || 480);
      const nights = await records.toArray();
      if (nights.length) set(merge(nights));
      if (location.search) history.replaceState(null, "", "/");
      const currentPad: PadStatus = await api("pad-status").catch(() => ({
        status: "idle",
        stage: "",
      }));
      if (currentPad.status === "running")
        setPad((prev) => (prev.status === "idle" ? currentPad : prev));
      await refresh();
    });
    // The Mac imports archives from Downloads on its own; pick them up on return to the tab.
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const status: Status | null = await api("status").catch(() => null);
      if (status && (status.last?.at ?? 0) !== seen.current) void run(() => refresh("nights"));
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  const sample = raw === samples;
  const ns = editedNights(raw, edits);
  function change(start: number, range?: SleepRange) {
    const next = { ...edits };
    if (range === undefined) delete next[start];
    else next[start] = range;
    if (!sample) localStorage.setItem("wakeEdits", JSON.stringify(next));
    setEdits(next);
  }
  return (
    <>
      <header>
        <div className="bar">
          <div className="brand">
            <img src="/moon.svg" alt="" />
            MySleep
          </div>
          <nav>
            <button className={!trend ? "active" : ""} onClick={() => tab(false)}>
              <Moon />
              Last Night
            </button>
            <button className={trend ? "active" : ""} onClick={() => tab(true)}>
              <ChartNoAxesCombined />
              Trends
            </button>
          </nav>
          <div className="actions">
            {connected && (
              <button
                title="Sync Withings"
                aria-label="Sync Withings"
                disabled={busy}
                onClick={() => run(() => refresh())}
              >
                <RefreshCw />
              </button>
            )}
            <button onClick={() => modal.current?.showModal()}>
              <Settings2 />
              {connected ? "Withings" : sample ? "Connect Withings" : "Data & goal"}
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="between">
          <h1>
            {trend ? "Trends" : idx ? "Sleep details" : "Last Night"}
            {sample && <em>Sample data</em>}
            {busy && <small> Syncing…</small>}
          </h1>
          {!trend && <NightPicker nights={ns} index={idx} select={select} />}
        </div>
        {trend ? (
          <Trends ns={ns} goal={goal} />
        ) : (
          <Last
            original={raw[idx]}
            change={change}
            key={ns[idx].start}
            ns={ns.slice(idx)}
            goal={goal}
          />
        )}
      </main>
      <dialog ref={modal} className="data">
        <div className="between">
          <div>
            <h2>Sleep data</h2>
            <small>Goal, imports, and connected devices</small>
          </div>
          <button className="close" aria-label="Close" onClick={() => modal.current?.close()}>
            <X />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <section className="row">
          <span className="tile">
            <Target />
          </span>
          <label htmlFor="goal">
            <b>Nightly goal</b>
            <small>Used for your sleep score and trends</small>
          </label>
          <select
            id="goal"
            value={goal}
            onChange={(e) => {
              target(+e.target.value);
              localStorage.setItem("goal", e.target.value);
            }}
          >
            {Array.from({ length: 33 }, (_, j) => (
              <option key={j} value={240 + j * 15}>
                {duration(240 + j * 15)}
              </option>
            ))}
          </select>
        </section>
        <section className="row">
          <span className="tile">
            <Power />
          </span>
          <div>
            <b>Sleep Pad</b>
            <small>Unplug the pad only when prompted.</small>
          </div>
          <button onClick={() => void openPad()}>
            {pad.status === "running" ? (
              <>
                <LoaderCircle className="spin" />
                View progress
              </>
            ) : (
              "Sync Sleep Pad"
            )}
          </button>
        </section>
        <section>
          <div className="row">
            <span className="tile">
              <FileArchive />
            </span>
            <div>
              <b>Import data</b>
              <small>Withings archive or MySleep JSON</small>
            </div>
            <label className="upload">
              <Upload />
              Choose file
              <input
                type="file"
                accept=".zip,.json,application/zip,application/json"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void run(() => upload(f));
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          <p>
            Request a copy in{" "}
            <a
              href="https://account.withings.com/export/user_select"
              target="_blank"
              rel="noreferrer"
            >
              Withings → Save my data
            </a>{" "}
            and download it from the email. While MySleep runs, it imports <code>data_….zip</code>{" "}
            archives from Downloads on this Mac.
          </p>
          {linked && !connected && (
            <button
              className="check-downloads"
              disabled={busy}
              onClick={() => run(() => refresh())}
            >
              <RefreshCw />
              Check Downloads for new archives
            </button>
          )}
          {mac.last && (
            <div className="status">
              <CircleCheck />
              <div>
                <b>{mac.last.file}</b>
                <small>
                  Last import · {mac.last.nights} {mac.last.nights === 1 ? "night" : "nights"} ·{" "}
                  <span>
                    {new Date(mac.last.at).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </small>
              </div>
            </div>
          )}
          {mac.problem && <p role="alert">{mac.problem}</p>}
        </section>
        {linked && (
          <section>
            <div className="row">
              <span className="tile">
                <Smartphone />
              </span>
              <div>
                <b>Android phone</b>
                <small>Private access over Tailscale on port 8454 while this server runs</small>
              </div>
              <button
                disabled={busy}
                onClick={() => run(async () => pair((await api("pair")).code))}
              >
                {code ? "New code" : "Pair"}
              </button>
            </div>
            {code && (
              <p className="pin">
                <strong>{code}</strong>
                Enter on your phone within 5 minutes
              </p>
            )}
          </section>
        )}
        <section>
          {connected ? (
            <div className="row">
              <span className="tile">
                <Link2 />
              </span>
              <div>
                <b>Withings API</b>
                <small>Your Mac also syncs when you open MySleep</small>
              </div>
              <span className="badge">Connected</span>
            </div>
          ) : (
            <details>
              <summary className="row">
                <span className="tile">
                  <Link2 />
                </span>
                <div>
                  <b>Withings API</b>
                  <small>Automatic sync · requires Withings+</small>
                </div>
                <ChevronDown />
              </summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const keys = Object.fromEntries(new FormData(e.currentTarget));
                  void run(async () => {
                    location.assign((await api("connect", keys)).url);
                  });
                }}
              >
                <p>
                  Create a personal app in the{" "}
                  <a
                    href="https://developer.withings.com/dashboard/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Withings developer dashboard
                  </a>{" "}
                  and register this callback URL.
                </p>
                <div className="copy">
                  <code>{callback}</code>
                  <button
                    type="button"
                    aria-label="Copy callback URL"
                    title="Copy"
                    onClick={() =>
                      void navigator.clipboard.writeText(callback).then(() => {
                        copy(true);
                        setTimeout(() => copy(false), 1500);
                      })
                    }
                  >
                    {copied ? <Check /> : <Copy />}
                  </button>
                </div>
                <input required name="client_id" placeholder="Client ID" aria-label="Client ID" />
                <input
                  required
                  type="password"
                  name="client_secret"
                  autoComplete="off"
                  placeholder="Client secret"
                  aria-label="Client secret"
                />
                <small>
                  Credentials stay on this Mac. MySleep requests activity access for sleep data.
                </small>
                <button className="active" disabled={busy}>
                  Continue to Withings
                </button>
              </form>
            </details>
          )}
        </section>
        {(!sample || connected) && (
          <footer>
            {!sample && (
              <button
                onClick={() => {
                  const a = document.createElement("a");
                  a.download = "mysleep.json";
                  a.href = URL.createObjectURL(
                    new Blob([JSON.stringify(raw)], { type: "application/json" }),
                  );
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                }}
              >
                <ArrowDownToLine />
                Export nights
              </button>
            )}
            <button
              className="danger"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    (connected ? "Disconnect Withings, revoke" : "Revoke") +
                      " phone pairing and clear all MySleep nights on this Mac and browser?",
                  )
                )
                  void run(async () => {
                    await api("disconnect");
                    await records.clear();
                    update({ connected: false, paired: false, nights: 0 });
                    localStorage.removeItem("wakeEdits");
                    setEdits({});
                    set(samples);
                    select(0);
                    pair("");
                    modal.current?.close();
                  });
              }}
            >
              <Trash2 />
              {connected ? "Disconnect & clear data" : "Clear data"}
            </button>
          </footer>
        )}
      </dialog>
      <dialog ref={padModal}>
        <div className="between">
          <h2>Sleep Pad sync</h2>
          <button className="close" aria-label="Close" onClick={() => padModal.current?.close()}>
            <X />
          </button>
        </div>
        <p aria-live="polite">
          {pad.stage || "Start a sync, then power cycle the pad when prompted."}
        </p>
        {pad.status === "running" && (
          <p>Keep the pad and Mac nearby. The display updates when the import completes.</p>
        )}
        {pad.status === "error" && <p role="alert">Sleep Pad sync could not be confirmed.</p>}
        {pad.status === "running" && pad.cancellable && (
          <button onClick={() => void stopPad()}>
            <CircleStop /> Stop sync
          </button>
        )}
        {pad.status !== "running" && (
          <button onClick={() => void openPad()}>
            <Power /> {pad.status === "error" ? "Try again" : "Sync Sleep Pad"}
          </button>
        )}
      </dialog>
    </>
  );
}
