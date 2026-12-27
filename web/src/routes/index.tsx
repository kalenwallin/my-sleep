import { NightPicker } from "../NightPicker";
import { createFileRoute } from "@tanstack/react-router";
import { memo, type PointerEvent, useState, useEffect, useRef, type ReactNode } from "react";
import Dexie from "dexie";
import {
  Moon,
  CalendarClock,
  ChartNoAxesCombined,
  HeartPulse,
  Wind,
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
  asleepColor,
  sleepRange,
  sleepLimits,
  heartColor,
  clock,
  wake,
  reading,
  breaths,
  respiratoryRate,
  stats,
  sleepGuide,
  type SleepGuide,
  trendReading,
  chartIndex,
  minuteAt,
  stageMinute,
  stageRun,
  trends,
  regularity,
  timeOfDay,
  bedColor,
  riseColor,
  order,
  colors,
  stages,
  line,
  recordingOptions,
  type Night,
  type WakeEditor,
  approvedNights,
  approvedIndex,
  editedNights,
  type Settings,
  noSettings,
  cleanSettings,
  mergeSettings,
  changeApproval,
  changeEdit,
  changeGoal,
  draftFor,
  editorState,
  enterTime,
  timeDigits,
  moveHandle,
  nearestHandle,
  type TrimSide,
  snapTrim,
  type SleepRange,
  isEstimate,
  isAdded,
  isCombined,
  joinSleep,
  combineSleep,
  splitSleep,
  timesOnly,
  withAdded,
  removeSleep,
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
  matPaired?: boolean;
  matLast?: number;
  nights: number;
  last?: { file: string; nights: number; at: number };
  problem?: string;
};
/** Goal, edits and approvals saved in this browser, including those saved before syncing. */
function storedSettings() {
  const saved = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
  return cleanSettings(
    saved("settings") ?? {
      goal: saved("goal") ?? undefined,
      edits: saved("wakeEdits"),
      approvals: saved("approvals"),
    },
  );
}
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
  function inspect(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    set(chartIndex(e.clientX - r.left, r.width, data.length));
  }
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
        onPointerDown={inspect}
        onPointerMove={inspect}
        onPointerCancel={() => set(-1)}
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
        {i >= 0 && i < data.length && (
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
function Cursor({
  pos,
  line = true,
  children,
}: {
  pos: number;
  line?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={line ? "cursor" : "cursor label-only"} style={{ left: pos * 100 + "%" }}>
      <span style={{ transform: "translateX(-" + pos * 100 + "%)" }}>{children}</span>
    </div>
  );
}
const StagePlot = memo(function StagePlot({ night }: { night: Night }) {
  const a = night.minutes;
  return (
    <svg viewBox={"0 0 " + a.length + " 120"} preserveAspectRatio="none">
      {/* Sleep without a stage belongs to no row, so it fills the height. */}
      <path
        d={a.map((v, j) => (v.stage === 5 ? "M" + j + " 60h1.1" : "")).join("")}
        stroke="#285bd2"
        strokeWidth="112"
      />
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
/**
 * Hovering reads the whole stage; pressing or dragging reads one minute, which stays until the
 * pointer moves to another stage. On touch, a tap reads the stage and a hold reads one minute.
 */
function StageTimeline({ night, children }: { night: Night; children: ReactNode }) {
  const length = night.minutes.length;
  const [i, set] = useState(-1);
  const [single, setSingle] = useState(false);
  const press = useRef<{ x: number; timer?: number }>(null);
  const run = i >= 0 ? stageRun(night, i) : null;
  const row = run ? order.indexOf(night.minutes[i].stage) : -1;
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return minuteAt(e.clientX - r.left, r.width, length);
  };
  const show = (minute: number, one: boolean) => {
    set(minute);
    setSingle(one);
  };
  const release = () => {
    clearTimeout(press.current?.timer);
    press.current = null;
  };
  const clear = () => {
    release();
    show(-1, false);
  };
  return (
    <div
      className="timeline inspect"
      role="slider"
      aria-label="Minute of sleep"
      aria-valuemin={0}
      aria-valuemax={length - 1}
      aria-valuenow={Math.max(0, i)}
      aria-valuetext={run && !single ? run.text : stageMinute(night, Math.max(0, i))}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          show(Math.min(length - 1, Math.max(0, i + (e.key === "ArrowLeft" ? -1 : 1))), true);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          show(Math.max(0, i), !single);
        }
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) show(0, true);
      }}
      onBlur={clear}
      onPointerDown={(e) => {
        if (e.button || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const j = at(e);
        press.current = { x: e.clientX };
        if (e.pointerType === "touch")
          press.current.timer = window.setTimeout(() => show(j, true), 250);
        else show(j, true);
      }}
      onPointerMove={(e) => {
        const j = at(e);
        if (press.current) {
          const touch = e.pointerType === "touch";
          if (touch && !single && Math.abs(e.clientX - press.current.x) < 6) return;
          clearTimeout(press.current.timer);
          show(j, true);
        } else if (!single || !run || j < run.from || j >= run.to) show(j, false);
      }}
      onPointerUp={(e) => {
        if (press.current && e.pointerType === "touch") show(at(e), false);
        release();
      }}
      onPointerCancel={release}
      onPointerLeave={(e) => {
        if (!press.current && e.pointerType !== "touch") clear();
      }}
    >
      <StagePlot night={night} />
      {run && !single && row >= 0 && (
        <div
          className="stage-run"
          style={{
            left: (run.from * 100) / length + "%",
            width: ((run.to - run.from) * 100) / length + "%",
            // Matches the bars in StagePlot: 20 of every 30 units, in a plot 120 units high.
            top: ((row * 30 + 5) * 100) / 120 + "%",
            height: (20 * 100) / 120 + "%",
          }}
        />
      )}
      {run && (
        <Cursor pos={(single ? i : (run.from + run.to) / 2) / length} line={single || row < 0}>
          {single ? stageMinute(night, i) : run.text}
        </Cursor>
      )}
      {children}
    </div>
  );
}
function SleepEditor({
  original,
  change,
  current,
  children,
}: WakeEditor & { current: Night; children: ReactNode }) {
  const [editing, edit] = useState(false);
  const [draft, update] = useState(() => draftFor(current));
  const { full, min, maxStart, from, length, valid, changed, canRestore, range, preview, end } =
    editorState(original, current, draft);
  const active = useRef<TrimSide>("end");
  const set = (side: TrimSide, value: number) =>
    update((d) => moveHandle(original, d, side, value));
  if (!editing || full < 2)
    return (
      <>
        <h3>
          <Layers /> {timesOnly(original) ? "Sleep times" : "Sleep stages"}{" "}
          <small>Hover for a stage, click or drag for one minute</small>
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
  const seek = (e: PointerEvent<HTMLDivElement>, begin = false) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    const position = ((e.clientX - left) * full) / width;
    if (begin) active.current = nearestHandle(position, from, length);
    const side = active.current;
    set(
      side,
      snapTrim(original, side, side === "start" ? maxStart : min, position, (8 * full) / width),
    );
  };

  return (
    <div className="end-editor">
      <h3>
        <Layers /> {timesOnly(original) ? "Sleep times" : "Sleep stages"}{" "}
        <b>
          {clock(draft.start)} – {clock(end)}
        </b>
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
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            seek(e, true);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e);
          }}
        >
          <StagePlot night={original} />
          {(["start", "end"] as const).map((side) => {
            const start = side === "start";
            const now = start ? from : length;
            const low = start ? 0 : min;
            const high = start ? maxStart : full;
            const position = (100 * now) / full + "%";
            return (
              <div
                key={side}
                className={start ? "removed before-start" : "removed"}
                style={start ? { width: position } : { left: position }}
              >
                <div
                  className="trim-handle"
                  role="slider"
                  tabIndex={0}
                  aria-label={start ? "Start time" : "Wake time"}
                  aria-valuemin={low}
                  aria-valuemax={high}
                  aria-valuenow={now}
                  aria-valuetext={clock(original.start + now * 60)}
                  onKeyDown={(e) => {
                    const values: Record<string, number> = {
                      ArrowLeft: now - 1,
                      ArrowRight: now + 1,
                      ArrowUp: now + 1,
                      ArrowDown: now - 1,
                      Home: low,
                      End: high,
                    };
                    if (Object.hasOwn(values, e.key)) {
                      e.preventDefault();
                      set(side, Math.max(low, Math.min(high, values[e.key])));
                    }
                  }}
                />
              </div>
            );
          })}
          <div className="ticks">
            <span>{clock(original.start)}</span>
            <span>Drag either line</span>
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
function Last({
  ns,
  goal,
  original,
  change,
  approved,
  approve,
  remove,
  combine,
  split,
}: WakeEditor & {
  combine: (pieces: { original: Night; night: Night }[]) => void;
  split: (start: number) => void;
  approved: boolean;
  remove: (start: number) => void;
  approve: (recording: Night) => void;
  ns: Night[];
  goal: number;
}) {
  const options = recordingOptions(original, ns[0]),
    [selection, setPick] = useState(0),
    pick = selection < options.length ? selection : 0,
    selected = options[pick];
  // While combining, the options ticked to join. Only times from phone use can be combined.
  const [ticked, setTicked] = useState<number[] | null>(null);
  const joinable = options.flatMap((o, i) => (timesOnly(o.night) ? [i] : []));
  const combining = ticked !== null && joinable.length > 1;
  const pieces = combining ? options.filter((_, i) => ticked.includes(i)) : [];
  const joined = joinSleep(pieces.map((p) => p.night));
  const View = timesOnly(selected.night) ? EstimateReport : Report;
  return (
    <>
      {options.length > 1 && (
        <div className="switch recordings">
          <span>
            <Layers /> {combining ? "Choose times to combine" : options.length + " recordings"}
          </span>
          {!combining && joinable.length > 1 && (
            <button className="approve" onClick={() => setTicked(joinable)}>
              Combine
            </button>
          )}
          {!combining &&
            !!original.alternatives?.length &&
            !selected.isNap &&
            !isEstimate(selected.night) &&
            (approved && pick === 0 ? (
              <strong>✓ Approved for Trends</strong>
            ) : (
              <button className="approve" onClick={() => approve(selected.original)}>
                Approve for Trends
              </button>
            ))}
          <div
            className="options"
            role={combining ? "group" : "radiogroup"}
            aria-label="Recordings for this date"
          >
            {options.map(({ night: o, label }, i) => {
              const on = combining ? ticked.includes(i) : i === pick;
              const disabled = combining && !joinable.includes(i);
              return (
                <button
                  key={i}
                  role={combining ? "checkbox" : "radio"}
                  aria-checked={on}
                  disabled={disabled}
                  className={on ? "active" : ""}
                  onClick={() =>
                    combining
                      ? setTicked(on ? ticked.filter((t) => t !== i) : [...ticked, i])
                      : setPick(i)
                  }
                >
                  <b>
                    {(combining && !disabled ? (on ? "☑ " : "☐ ") : "") + label}
                    {!combining && i === 0 && !isEstimate(o) && (!approved || pick !== 0) && (
                      <small>{approved ? "✓ Approved" : "In Trends"}</small>
                    )}
                  </b>
                  <small>
                    {clock(o.start)} – {clock(wake(o))} · {duration(stats(o).total)} asleep
                  </small>
                </button>
              );
            })}
          </div>
          {combining && (
            <>
              <span>
                {joined
                  ? `${clock(joined.start)} – ${clock(wake(joined))} · ${duration(stats(joined).total)} asleep · ${duration(stats(joined).awake)} awake`
                  : pieces.length < 2
                    ? "Choose at least two."
                    : "Combined sleep can’t be longer than 24 hours."}
              </span>
              <div className="actions">
                <button onClick={() => setTicked(null)}>Cancel</button>
                <button
                  className="active"
                  disabled={!joined}
                  onClick={() => {
                    combine(pieces);
                    setTicked(null);
                    setPick(0);
                  }}
                >
                  Combine
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <View
        original={selected.original}
        change={change}
        remove={remove}
        split={split}
        key={pick}
        isNap={selected.isNap}
        ns={[selected.night, ...ns.slice(1)]}
        goal={goal}
      />
    </>
  );
}
type ReportProps = WakeEditor & {
  isNap: boolean;
  ns: Night[];
  goal: number;
  remove: (start: number) => void;
  split: (start: number) => void;
};
/** Sleep taken from phone use has only times, so there are no scores or sensor charts. */
function EstimateReport({ ns, original, change, remove, split, isNap }: ReportProps) {
  const n = ns[0];
  const added = isAdded(n),
    combined = isCombined(n);
  const s = stats(n);
  return (
    <div className="layout">
      <article className="score">
        <h3>
          {isNap ? <Sun /> : <Moon />}{" "}
          {added
            ? (combined ? "Combined " : "Added ") + (isNap ? "nap" : "sleep")
            : "Phone estimate"}
        </h3>
        <div className="summary">
          <div>
            <small>Time asleep</small>
            <h2 style={isNap ? undefined : { color: asleepColor(s.total) }}>{duration(s.total)}</h2>
            <small>
              {clock(n.start)} – {clock(wake(n))}
            </small>
          </div>
        </div>
        {!added && <SleepRangeBar minutes={s.total} />}
        <small>
          {combined
            ? "You combined times your phone was locked. Time between them counts as awake. It has no stages, so it isn’t scored."
            : added
              ? "You added this from a time your phone was locked. It has no stages, so it isn’t scored."
              : "Based on when you put your phone down and next unlocked it. It isn’t scored or counted in Trends. A recording of this night replaces it."}
        </small>
        {combined && (
          <div className="actions">
            <button onClick={() => split(original.start)}>Split</button>
          </div>
        )}
        {added && !combined && (
          <div className="actions">
            <button
              onClick={() => {
                if (confirm(`Remove this added ${isNap ? "nap" : "sleep"}?`))
                  remove(original.start);
              }}
            >
              Remove
            </button>
          </div>
        )}
      </article>
      <article className="stages">
        <SleepEditor key={wake(n)} original={original} change={change} current={n}>
          <StageTimeline night={n}>
            <div className="ticks">
              <span>{clock(n.start)}</span>
              <span>{clock(wake(n))}</span>
            </div>
          </StageTimeline>
          {s.awake > 0 && (
            <div className="legend below-ticks">
              <span>
                <i style={{ background: colors[0] }} />
                {combined ? "Awake" : "Checked phone"} <b>{duration(s.awake)}</b>
              </span>
            </div>
          )}
        </SleepEditor>
      </article>
      {!isNap && <Regularity key={n.start} ns={ns} />}
    </div>
  );
}
function Report({ ns, goal, original, change, isNap }: ReportProps) {
  const { s, avg, count, parts, score } = report(ns, goal);
  const n = ns[0],
    a = n.minutes,
    times = a.map((_, i) => clock(n.start + i * 60));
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
          {isNap ? (
            <>
              <Sun /> Nap
            </>
          ) : (
            <>
              <Moon /> Sleep score
            </>
          )}
        </h3>
        <div className="summary">
          {!isNap && (
            <div
              className="ring"
              style={{ background: "conic-gradient(#79e5dc,#6597ff " + score + "%,#243e65 0)" }}
            >
              <div>
                <strong>{score}</strong>
                <small>out of 100</small>
              </div>
            </div>
          )}
          <div>
            <small>Time asleep</small>
            <h2 style={isNap ? undefined : { color: asleepColor(s.total) }}>{duration(s.total)}</h2>
            <small>
              {clock(n.start)} – {clock(wake(n))}
            </small>
            <p>{reading(s.efficiency, "%")} efficient</p>
          </div>
        </div>
        {!isNap && <SleepRangeBar minutes={s.total} />}
        {!isNap && (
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
        )}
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
            <StageTimeline night={n}>{ticks}</StageTimeline>
          </div>
          <div className="legend">
            {order.map((k) => (
              <span key={k}>
                <i style={{ background: colors[k] }} />
                {stages[k]} <b>{duration(s.counts[k])}</b>
              </span>
            ))}
          </div>
          <div className="sleep-facts">
            <div>
              Longest uninterrupted sleep <b>{duration(s.longest)}</b>
            </div>
          </div>
        </SleepEditor>
      </article>
      {!isNap && <Regularity key={n.start} ns={ns} />}
      <article className="half">
        <h3>
          <HeartPulse color={heartColor} />
          Heart rate
          <b>
            {reading(s.hr, "bpm")} <small>avg asleep</small>
          </b>
        </h3>
        <Chart
          data={a.map((v) => v.hr!)}
          color={heartColor}
          labels={times}
          format={(v) => reading(v, "bpm")}
        />
      </article>
      <article className="half">
        <h3>
          <Wind color="#47decd" />{" "}
          {a.some((m) => m.chest != null) && !a.some((m) => m.rr != null)
            ? "Chest movement rate"
            : "Respiratory rate"}
          <b>
            {breaths(s.rr)} <small>avg asleep</small>
          </b>
        </h3>
        <Chart data={a.map(respiratoryRate)} color="#47decd" labels={times} format={breaths} />
      </article>
      {s.separateChest && (
        <article className="half">
          <h3>
            <Wind color="#47decd" /> Chest movement rate
            <b>
              {breaths(s.chest)} <small>avg asleep</small>
            </b>
          </h3>
          <Chart data={a.map((m) => m.chest!)} color="#47decd" labels={times} format={breaths} />
        </article>
      )}
      {a.some((m) => m.sdnn != null) && (
        <article className="half">
          <h3>
            <HeartPulse color="#b694ff" /> HRV (SDNN)
            <b>
              {reading(s.sdnn, "ms")} <small>avg asleep</small>
            </b>
          </h3>
          <Chart
            data={a.map((m) => m.sdnn!)}
            color="#b694ff"
            labels={times}
            format={(v) => reading(v, "ms")}
          />
        </article>
      )}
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
            Naps count toward estimated sleep debt across the selected period. Only main sleep
            affects your score.
          </small>
        </article>
      )}
      {!isNap && (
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
                      {
                        ["Time asleep", "Efficiency", "Heart rate", "Respiratory rate", "Snoring"][
                          j
                        ]
                      }
                    </td>
                    <td>{fmt(s[k])}</td>
                    <td>{fmt(avg(k))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </article>
      )}
    </div>
  );
}
function SleepRangeBar({ minutes }: { minutes: number }) {
  const r = sleepRange(minutes);
  return (
    <div className="sleep-range">
      <p>{r.text}</p>
      <div
        className="range-bar"
        role="img"
        aria-label={duration(minutes) + " asleep. Sweet spot is 7 to 9 hours."}
      >
        {[0, 1, 2, 3].map((band) => (
          <i key={band} style={band === r.band ? { background: r.color } : undefined} />
        ))}
        <span className="range-marker" style={{ left: r.at + "%" }} />
      </div>
      <div className="range-labels" aria-hidden="true">
        {sleepLimits.map((h, i) => (
          <span key={h} style={{ left: (i + 1) * 25 + "%" }}>
            {h}h
          </span>
        ))}
        <b>Sweet spot</b>
      </div>
    </div>
  );
}
function Regularity({ ns }: { ns: Night[] }) {
  const r = regularity(ns);
  const [i, select] = useState(6);
  const { date: label, night } = r.slots[i];
  return (
    <article className="full">
      <h3>
        <CalendarClock /> Regularity <small>Last 7 days · {r.count} recorded</small>
      </h3>
      <div className="regularity">
        <div>
          <h2 style={{ color: r.rating.color }}>{r.rating.label}</h2>
          <p>{r.rating.text}</p>
          <div className="sleep-facts">
            {(
              [
                ["Avg. bedtime", r.bed, bedColor],
                ["Avg. rise time", r.rise, riseColor],
                ["Avg. time asleep", r.asleep, undefined],
              ] as const
            ).map(([name, v, color]) => (
              <div key={name}>
                <span>
                  {color && <i style={{ borderColor: color }} />}
                  {name}
                </span>
                <span>
                  {r.count ? (
                    <>
                      <b>{color ? timeOfDay(v.avg) : duration(v.avg)}</b> ±{duration(v.spread)}
                    </>
                  ) : (
                    "—"
                  )}
                </span>
              </div>
            ))}
          </div>
          <Guidance guide={r.guide} />
          <small>{r.note}</small>
        </div>
        <div>
          <div className="week-readout" aria-live="polite">
            <b>
              {label}
              {night && " · " + night.times + " · " + duration(night.asleep) + " asleep"}
            </b>
            <small>
              {night?.estimate && "Phone estimate · "}
              {!night
                ? "No recording"
                : night.versus
                  ? night.versus + " (vs. 7-day average)"
                  : "No recorded nights to compare with"}
            </small>
          </div>
          <div className="week">
            <div className="week-lines" aria-hidden="true">
              {r.ticks.map((t) => (
                <div key={t} style={{ top: r.at(t) + "%" }}>
                  <span>{timeOfDay(t, true)}</span>
                </div>
              ))}
              {r.count > 0 && (
                <>
                  <div
                    className="avg"
                    style={{ top: r.at(r.bed.avg) + "%", borderColor: bedColor }}
                  />
                  <div
                    className="avg"
                    style={{ top: r.at(r.rise.avg) + "%", borderColor: riseColor }}
                  />
                </>
              )}
            </div>
            {r.slots.map((v, j) => (
              <button
                key={v.date}
                disabled={!v.night}
                aria-pressed={i === j}
                aria-label={
                  v.date +
                  (v.night
                    ? ", " +
                      v.night.times +
                      ", " +
                      duration(v.night.asleep) +
                      " asleep" +
                      (v.night.estimate ? ", phone estimate" : "")
                    : ", no recording")
                }
                onClick={() => select(j)}
                onFocus={() => select(j)}
                onPointerEnter={() => v.night && select(j)}
              >
                <span className="week-track">
                  {v.night && (
                    <i
                      className={v.night.estimate ? "estimate" : undefined}
                      style={{
                        top: r.at(v.night.bed) + "%",
                        height: r.at(v.night.rise) - r.at(v.night.bed) + "%",
                        color: asleepColor(v.night.asleep),
                      }}
                    />
                  )}
                </span>
                <b>{v.weekday}</b>
                <small>{v.night ? duration(v.night.asleep) : "—"}</small>
              </button>
            ))}
          </div>
          <small className="week-caption">
            Time asleep is under each day and sets the bar color: teal 7–9h, orange 6–7h or over 9h,
            red under 6h
          </small>
        </div>
      </div>
    </article>
  );
}
function Guidance({ guide }: { guide: SleepGuide }) {
  return (
    <a className="guidance" href={guide.url} target="_blank" rel="noreferrer" title="Open source">
      {guide.text}
      <span aria-hidden="true">↗</span>
    </a>
  );
}
function Trends({ ns, goal }: { ns: Night[]; goal: number }) {
  const [days, set] = useState(30);
  const { metrics, groups, recent } = trends(ns, days, goal);
  return (
    <>
      <div className="between">
        <p>
          {recent.length
            ? `${recent.length} recorded nights ending ${date(recent[recent.length - 1])}`
            : "No recorded nights yet. Phone estimates aren’t counted here."}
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
        <article className="full">
          <h3>
            By wake-up day <small>Nightly averages</small>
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
          <Guidance guide={sleepGuide} />
          <small>
            U.S. adult guidance for age 26. Typical values describe adult averages and ranges.
          </small>
        </article>
        {metrics.map((m) => (
          <article key={m.name} className="third">
            <h3>{m.name}</h3>
            <h2 style={{ color: m.color }}>{m.value}</h2>
            <small>{m.note}</small>
            <Guidance guide={m.guide} />
            <Chart
              data={m.data}
              color={m.color}
              labels={recent.map((n) => date(n).slice(5))}
              format={(v) => trendReading(m.unit, v)}
            />
            <small>{m.unit}</small>
          </article>
        ))}
      </div>
    </>
  );
}
function App() {
  const [raw, set] = useState(samples),
    [settings, setSettings] = useState<Settings>(noSettings),
    [idx, select] = useState(0),
    [trend, tab] = useState(false),
    [busy, working] = useState(false),
    [mac, update] = useState<Status>({ connected: false, paired: false, nights: 0 }),
    [error, warn] = useState(""),
    [code, pair] = useState(""),
    [matCode, setMatCode] = useState(""),
    [copied, copy] = useState(false),
    [pad, setPad] = useState<PadStatus>({ status: "idle", stage: "" });
  const modal = useRef<HTMLDialogElement>(null),
    padModal = useRef<HTMLDialogElement>(null),
    seen = useRef(0),
    // What this browser saved. Unlike `settings`, it never holds changes to sample data.
    saved = useRef<Settings>(noSettings);
  const { approvals, edits } = settings,
    goal = settings.goal ?? 480;
  function keep(next: Settings) {
    saved.current = next;
    localStorage.setItem("settings", JSON.stringify(next));
    for (const key of ["goal", "wakeEdits", "approvals"]) localStorage.removeItem(key);
    setSettings(next);
  }
  /** Swap settings with the Mac, where the phone's changes meet this browser's. */
  async function share() {
    const remote = cleanSettings(await api("settings", saved.current));
    // A change made during the request is newer than the Mac's copy.
    keep(mergeSettings(remote, saved.current));
  }
  function adjust(next: Settings) {
    if (raw === samples) return setSettings(next);
    keep(next);
    void share().catch(() => {});
  }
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
    await share();
  }
  async function upload(f: File) {
    // JSON files go through the Mac too, so the phone gets their nights.
    const route = /\.zip$/i.test(f.name) ? "import?" : "merge?";
    await load(await api(route + new URLSearchParams({ name: f.name }), f));
    update(await api("status"));
  }
  useEffect(() => {
    if (!matCode) return;
    const expires = Date.now() + 300000;
    let active = true;
    const timer = setInterval(async () => {
      if (Date.now() >= expires) return setMatCode("");
      if (!modal.current?.open) return;
      const status: Status | null = await api("status").catch(() => null);
      if (!active || !status) return;
      update(status);
      if (status.matLast && status.matLast !== mac.matLast) {
        setMatCode("");
        void run(() => refresh("nights"));
      }
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [matCode]);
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
      saved.current = storedSettings();
      setSettings(saved.current);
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
      // Settings changed on the phone don't count as an import, so check them each time.
      else void share().catch(() => {});
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  const sample = raw === samples;
  const nights = withAdded(raw, settings);
  const ordered = approvedNights(nights, approvals);
  const ns = editedNights(ordered, edits);
  function change(start: number, range?: SleepRange) {
    adjust(changeEdit(settings, start, range));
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
            <button
              onClick={() => {
                modal.current?.showModal();
                void api("status")
                  .then(update)
                  .catch(() => {});
              }}
            >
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
          {!trend && <NightPicker nights={ns} index={idx} select={select} goal={goal} />}
        </div>
        {trend ? (
          <Trends ns={ns} goal={goal} />
        ) : (
          <Last
            original={ordered[idx]}
            change={change}
            key={JSON.stringify([nights[idx].start, approvedIndex(nights[idx], approvals)])}
            approved={approvedIndex(nights[idx], approvals) >= 0}
            approve={(recording) => adjust(changeApproval(settings, recording))}
            remove={(start) => adjust(removeSleep(settings, start))}
            combine={(pieces) => adjust(combineSleep(settings, pieces))}
            split={(start) => adjust(splitSleep(settings, start))}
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
            onChange={(e) => adjust(changeGoal(settings, +e.target.value))}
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
          <div className="row">
            <span className="tile">
              <Smartphone />
            </span>
            <div>
              <b>Withings Android</b>
              <small>
                {mac.matLast
                  ? "Last sync · " + new Date(mac.matLast).toLocaleString()
                  : mac.matPaired
                    ? "Paired · Waiting for sleep data"
                    : "Upload sleep data from the patched app over Tailscale"}
              </small>
            </div>
            <button
              disabled={busy}
              onClick={() => run(async () => setMatCode((await api("mat-pair")).code))}
            >
              {matCode ? "New code" : mac.matPaired ? "Pair again" : "Pair Withings"}
            </button>
          </div>
          {mac.matPaired && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("mat-unpair");
                  setMatCode("");
                  update(await api("status"));
                })
              }
            >
              Revoke Withings access
            </button>
          )}
          {matCode && (
            <p className="pin">
              <strong>{matCode}</strong>Enter in Sleep → Sync to MySleep within 5 minutes
            </p>
          )}
        </section>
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
                    // The Mac cleared its copy too. Keep only the goal.
                    const { goal: kept, changed } = saved.current;
                    keep({
                      ...noSettings,
                      goal: kept,
                      changed: changed.goal ? { goal: changed.goal } : {},
                    });
                    set(samples);
                    select(0);
                    pair("");
                    setMatCode("");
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
