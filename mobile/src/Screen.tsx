import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import {
  memo,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  createContext,
  useContext,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  AppState,
  Switch,
  Linking,
  Image,
  Modal,
  Text,
  View,
  ScrollView,
  Pressable,
  StyleSheet,
  TextInput,
  Alert,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { File } from "expo-file-system";
import * as Picker from "expo-document-picker";
import * as SecureStore from "expo-secure-store";
import Svg, { Path, Rect, Circle, Line } from "react-native-svg";
import { exchange, host, macRequest, savedSync, store } from "./mac";
import { directSync, incoming } from "./inbox";
import { enableNotifications, startChecks } from "./notify";
import {
  clearPhoneUse,
  openUsageSettings,
  readEstimates,
  readLocks,
  shortestLock,
  usageAccess,
} from "./usage";
import { connectHealth, openHealthSettings, readHealth } from "./health";
import {
  type Night,
  type Approvals,
  type Settings,
  noSettings,
  mergeSettings,
  changeApproval,
  changeEdit,
  changeGoal,
  approvedNights,
  approvedIndex,
  addEstimates,
  isEstimate,
  isAdded,
  isCombined,
  joinSleep,
  combineSleep,
  splitSleep,
  timesOnly,
  withAdded,
  addSleep,
  removeSleep,
  lockBlocks,
  overlaps,
  type AddedSleep,
  type Lock,
  type WakeEdits,
  type WakeEditor,
  editedNights,
  draftFor,
  editorState,
  enterTime,
  timeDigits,
  moveHandle,
  nearestHandle,
  type TrimSide,
  snapTrim,
  type SleepRange,
  day,
  clock,
  wake,
  date,
  demo,
  merge,
  parse,
  report,
  trends,
  regularity,
  timeOfDay,
  bedColor,
  riseColor,
  sleepGuide,
  type SleepGuide,
  trendReading,
  chartIndex,
  minuteAt,
  stageMinute,
  stageRun,
  colors,
  stages,
  order,
  duration,
  asleepColor,
  asleepKey,
  goalShare,
  timeAsleep,
  sleepRange,
  sleepLimits,
  heartColor,
  line,
  bridge,
  reading,
  breaths,
  respiratoryRate,
  stats,
  formula,
  recordingOptions,
  source,
} from "./sleep";

const blue = "#84baff",
  muted = "#9cb1d2",
  white = "#eef5ff";
const initial: Night[] = demo();
/** When nights last came from the Mac: null if never, 0 if before sync times were saved. */
type Synced = number | null;
type Data = {
  nights: Night[];
  settings: Settings;
  autoMac: boolean;
  direct: Synced;
  synced: Synced;
  /** When nights were last read from Health Connect, or null before it is connected. */
  health: Synced;
  /** Whether to estimate missing nights from phone use. */
  phone: boolean;
  /** Shortest lock time offered when adding sleep, in minutes. */
  minLock: number;
  /** Nights the Mac may not have yet, from Health Connect, a file or phone use. */
  pending: Night[];
};
const empty: Data = {
  nights: initial,
  settings: noSettings,
  autoMac: true,
  direct: null,
  synced: null,
  health: null,
  phone: false,
  minLock: 15,
  pending: [],
};
type MacPath = "sleep" | "pad-nights";
const State = createContext({
  nights: initial,
  edits: {} as WakeEdits,
  approvals: {} as Approvals,
  goal: 480,
  autoMac: true,
  toggleMac: (_on: boolean) => {},
  direct: null as Synced,
  synced: null as Synced,
  health: null as Synced,
  phone: false,
  /** Whether Android lets MySleep read phone use. */
  phoneAccess: false,
  togglePhone: (_on: boolean) => {},
  minLock: 15,
  setMinLock: (_minutes: number) => {},
  addByHand: (_start: number, _sleep: AddedSleep) => {},
  removeByHand: (_start: number) => {},
  /** Join times taken from phone use into one sleep record. */
  combine: (_pieces: { original: Night; night: Night }[]) => {},
  split: (_start: number) => {},
  /** Why the last automatic Mac sync failed, or "" after a successful one. */
  problem: "",
  /** Why the last automatic Health Connect read failed, or "" after a successful one. */
  healthProblem: "",
  approve: (_recording: Night) => {},
  change: (_start: number, _range?: SleepRange) => {},
  setGoal: (_goal: number) => {},
  /** Remove saved nights and unpair, keeping the goal. */
  clear: () => {},
  /** Merge nights from a file. They go to the Mac on the next sync. */
  add: (_data: unknown) => {},
  /** Send the Mac unsent nights and settings, then merge back what it has. */
  syncMac: async (_path: MacPath, _code?: string, _auto?: boolean) => {},
  readHealthNow: async (): Promise<Night[]> => [],
});
export function Provider({ children }: { children: ReactNode }) {
  const [data, setData] = useState(empty),
    [problem, setProblem] = useState(""),
    [healthProblem, setHealthProblem] = useState(""),
    [phoneAccess, setPhoneAccess] = useState(false),
    [ready, setReady] = useState(false);
  // Syncs finish after later renders, so they merge into what was saved last, not a stale copy.
  const latest = useRef(empty),
    pulling = useRef(false),
    reading = useRef(false),
    pushing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!store.exists) {
      setReady(true);
      return;
    }
    store
      .text()
      .then(async (t) => {
        const v = JSON.parse(t);
        // Older builds saved no sync time, but saved nights plus a Mac pairing mean a past sync.
        const paired =
          v.synced === undefined &&
          v.nights.length &&
          (await SecureStore.getItemAsync("mac").catch(() => null));
        const { nights: pending, settings } = savedSync(v);
        latest.current = {
          nights: v.nights.length ? parse(v.nights) : initial,
          settings,
          autoMac: v.autoMac ?? true,
          direct: v.direct ?? null,
          synced: v.synced ?? (paired ? 0 : null),
          health: v.health ?? null,
          phone: v.phone ?? false,
          minLock: v.minLock ?? empty.minLock,
          pending,
        };
        setData(latest.current);
      })
      .catch(() => Alert.alert("Could not open saved nights"))
      .finally(() => setReady(true));
  }, []);
  function save(patch: Partial<Data>) {
    const next = { ...latest.current, ...patch };
    store.write(JSON.stringify({ ...next, nights: next.nights === initial ? [] : next.nights }));
    latest.current = next;
    setData(next);
  }
  const real = (ns: Night[]) => (ns === initial ? [] : ns);
  function add(found: unknown) {
    const { nights, pending } = latest.current,
      parsed = parse(found);
    save({ nights: merge([...real(nights), ...parsed]), pending: merge([...pending, ...parsed]) });
  }
  async function syncMac(path: MacPath, code = "", auto = false) {
    if (auto && !latest.current.autoMac) return;
    const out = { nights: latest.current.pending, settings: latest.current.settings };
    const { nights: found, settings: shared } = await exchange(path, out, code);
    // Clearing phone data during an automatic sync unpairs the phone, so drop the result.
    if (auto && (!latest.current.autoMac || latest.current.synced === null)) return;
    const { nights, pending, settings } = latest.current;
    save({
      nights:
        Array.isArray(found) && found.length ? merge([...real(nights), ...parse(found)]) : nights,
      // Changes made during the request are newer than the Mac's copy.
      settings: shared ? mergeSettings(shared, settings) : settings,
      // Nights found during the request still need sending.
      pending: shared ? pending.filter((n) => !out.nights.includes(n)) : pending,
      synced: Date.now(),
    });
    setProblem("");
  }
  /**
   * Save a settings change and send it to a paired Mac a moment later, so the website sees it
   * without waiting for the next sync. A failed send is retried by the next sync.
   */
  function adjust(settings: Settings) {
    save({ settings });
    if (!host || latest.current.synced === null) return;
    clearTimeout(pushing.current);
    // The pad-nights route returns the Mac's saved nights without asking Withings again.
    pushing.current = setTimeout(() => void syncMac("pad-nights", "", true).catch(() => {}), 1000);
  }
  /**
   * Merge sleep from Health Connect into the saved nights. The first read takes everything
   * Health Connect allows. Later reads go back two days, so sessions an app finishes
   * writing after a read still arrive; unchanged copies fold into the saved ones.
   */
  async function readHealthNow() {
    if (reading.current) return [];
    reading.current = true;
    try {
      const last = latest.current.health;
      const found = await readHealth(last ? last / 1000 - 2 * day : 0);
      const { nights, pending } = latest.current;
      save({
        ...(found.length
          ? { nights: merge([...real(nights), ...found]), pending: merge([...pending, ...found]) }
          : {}),
        health: Date.now(),
      });
      setHealthProblem("");
      return found;
    } finally {
      reading.current = false;
    }
  }
  // A paired phone syncs with the Mac on launch and whenever it returns to the foreground,
  // at most every 30 seconds, so archives the Mac imports reach the phone like the website.
  const pull = useEffectEvent(async () => {
    const last = latest.current.synced;
    if (!host || pulling.current || last === null || Date.now() - last < 30000) return;
    pulling.current = true;
    try {
      await syncMac("sleep", "", true);
    } catch (e) {
      setProblem(
        e instanceof TypeError
          ? "Couldn't reach your Mac. Keep it awake with MySleep and Tailscale running."
          : e instanceof Error
            ? e.message
            : String(e),
      );
    } finally {
      pulling.current = false;
    }
  });
  // Once connected, Health Connect is read on the same schedule. It lives on the phone, so
  // this works without the Mac. Reading first lets the Mac sync carry what it found.
  const pullHealth = useEffectEvent(async () => {
    const last = latest.current.health;
    if (last === null || Date.now() - last < 30000) return;
    try {
      await readHealthNow();
    } catch (e) {
      setHealthProblem(e instanceof Error ? e.message : String(e));
    }
  });
  // Estimates fill nights nothing else recorded. Reading them after Health Connect avoids
  // showing one for a night that has a recording.
  const pullPhone = useEffectEvent(async () => {
    setPhoneAccess(usageAccess());
    if (!latest.current.phone) return;
    const found = await readEstimates();
    // It may have been turned off or cleared during the read.
    if (!latest.current.phone) return;
    const { nights, pending } = latest.current;
    const next = addEstimates(real(nights), found, latest.current.settings.added);
    if (next.added.length)
      save({ nights: next.nights, pending: merge([...pending, ...next.added]) });
  });
  useEffect(() => {
    if (!ready) return;
    const ingest = () => {
      if (AppState.currentState !== "active") return;
      try {
        const files = incoming();
        if (!files.length) return;
        const { nights, pending } = latest.current;
        save(directSync(real(nights), pending, files));
        for (const f of files) if (f.exists) f.delete();
      } catch {
        setProblem("Could not import the Withings transfer. It will be retried.");
      }
    };
    const timer = setInterval(ingest, 15000);
    const both = () => {
      ingest();
      void pullHealth()
        .then(pullPhone)
        .catch(() => {})
        .finally(() => void pull());
    };
    both();
    const subscription = AppState.addEventListener("change", (s) => {
      if (s === "active") both();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [ready]);
  // Paired phones check the Mac in the background and announce each new night.
  const paired = ready && (data.synced !== null || data.direct !== null);
  useEffect(() => {
    if (paired) void enableNotifications().catch(() => {});
  }, [paired]);
  // The check also saves lock times, so they stay available for adding sleep later.
  const readable = ready && phoneAccess;
  useEffect(() => {
    if (readable) void startChecks().catch(() => {});
  }, [readable]);
  const estimating = readable && data.phone;
  useEffect(() => {
    if (estimating) void pullPhone().catch(() => {});
  }, [estimating]);
  // Without added sleep this is the saved list itself, which marks sample data.
  const nights = useMemo(
    () =>
      Object.keys(data.settings.added).length
        ? withAdded(real(data.nights), data.settings)
        : data.nights,
    [data.nights, data.settings],
  );
  if (!ready) return null;
  const { settings } = data;
  return (
    <State.Provider
      value={{
        nights,
        edits: settings.edits,
        approvals: settings.approvals,
        goal: settings.goal ?? 480,
        autoMac: data.autoMac,
        toggleMac(on) {
          save({ autoMac: on });
          setProblem("");
        },
        direct: data.direct,
        synced: data.synced,
        health: data.health,
        phone: data.phone,
        phoneAccess,
        togglePhone(on) {
          save({ phone: on });
          const allowed = usageAccess();
          setPhoneAccess(allowed);
          if (on && !allowed) openUsageSettings();
        },
        minLock: data.minLock,
        setMinLock(minutes) {
          save({ minLock: minutes });
        },
        addByHand(start, sleep) {
          adjust(addSleep(latest.current.settings, start, sleep));
        },
        removeByHand(start) {
          adjust(removeSleep(latest.current.settings, start));
        },
        combine(pieces) {
          adjust(combineSleep(latest.current.settings, pieces));
        },
        split(start) {
          adjust(splitSleep(latest.current.settings, start));
        },
        problem,
        healthProblem,
        approve(recording) {
          adjust(changeApproval(latest.current.settings, recording));
        },
        change(start, range) {
          adjust(changeEdit(latest.current.settings, start, range));
        },
        setGoal(goal) {
          adjust(changeGoal(latest.current.settings, goal));
        },
        clear() {
          for (const f of incoming()) f.delete();
          clearPhoneUse();
          const { goal, changed } = latest.current.settings;
          save({
            ...empty,
            minLock: latest.current.minLock,
            settings: {
              ...noSettings,
              goal,
              changed: changed.goal ? { goal: changed.goal } : {},
            },
          });
        },
        add,
        syncMac,
        readHealthNow,
      }}
    >
      {children}
    </State.Provider>
  );
}
function T({
  children,
  size = 14,
  color = white,
  bold = false,
  medium = false,
}: {
  children: ReactNode;
  size?: number;
  color?: string;
  bold?: boolean;
  medium?: boolean;
}) {
  return (
    <Text
      style={{
        fontSize: size,
        color,
        fontFamily: bold ? "Ubuntu_700Bold" : medium ? "Ubuntu_500Medium" : "Ubuntu_400Regular",
        fontVariant: ["tabular-nums"],
      }}
    >
      {children}
    </Text>
  );
}
function B({
  label,
  press,
  on = false,
  disabled = false,
  accessibilityLabel,
}: {
  accessibilityLabel?: string;
  label: string;
  press: () => void;
  on?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      style={[css.btn, on && { backgroundColor: "#285bd2" }, disabled && css.disabled]}
    >
      <T medium>{label}</T>
    </Pressable>
  );
}
function Row({ children }: { children: ReactNode }) {
  return <View style={css.row}>{children}</View>;
}
function Card({ children }: { children: ReactNode }) {
  return <View style={css.card}>{children}</View>;
}
type Inspection =
  | { recent: Night[]; data: number[]; unit: string }
  | {
      night: Night;
      format: (minute: Night["minutes"][number]) => string;
    };
type PadStatus = {
  status: "idle" | "running" | "complete" | "error";
  stage: string;
  startedAt?: number;
  finishedAt?: number;
  cancellable?: boolean;
};

function Inspectable(props: Inspection & { children: ReactNode }) {
  const { children } = props;
  const trend = "recent" in props;
  const length = trend ? props.recent.length : props.night.minutes.length;
  const [selected, select] = useState(() => (trend ? length - 1 : Math.floor(length / 2)));
  const [inspecting, setInspecting] = useState(false);
  const index = Math.min(selected, length - 1);
  const label = trend
    ? date(props.recent[index]) + " · " + trendReading(props.unit, props.data[index])
    : clock(props.night.start + index * 60) + " · " + props.format(props.night.minutes[index]);
  const [width, resize] = useState(1);
  const seek = (x: number) => select(chartIndex(x, width, length));
  const begin = (event: { x: number }) => {
    seek(event.x);
    setInspecting(true);
  };
  // Each chart owns its native gesture, even when the finger moves outside the plot.
  const inspect = usePanGesture({
    // A swipe before the hold completes should scroll the list of trend cards.
    activateAfterLongPress: trend ? 250 : 0,
    minDistance: trend ? 12 : 0,
    onBegin: (event) => {
      if (!trend) begin(event);
    },
    onActivate: (event) => {
      if (trend) begin(event);
    },
    shouldCancelWhenOutside: false,
    runOnJS: true,
    onUpdate: (event) => seek(event.x),
    onFinalize: () => setInspecting(false),
  });
  return (
    <View style={{ gap: 8 }}>
      <T color={blue}>{label}</T>
      <GestureDetector gesture={inspect}>
        <View onLayout={(e) => resize(e.nativeEvent.layout.width)}>
          <View pointerEvents="none">
            {children}
            {inspecting && (
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  width: 1.5,
                  backgroundColor: white,
                  left: ((width - 1.5) * index) / Math.max(1, length - 1),
                }}
              />
            )}
          </View>
        </View>
      </GestureDetector>
    </View>
  );
}

function Guidance({ guide }: { guide: SleepGuide }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={guide.text + ". Open source"}
      onPress={() => Linking.openURL(guide.url).catch(() => Alert.alert("Unable to open source"))}
      style={({ pressed }) => [css.guidance, pressed && css.pressed]}
    >
      <View style={{ flex: 1 }}>
        <T size={13} color={blue}>
          {guide.text}
        </T>
      </View>
      <T color={blue}>↗</T>
    </Pressable>
  );
}
function Graph({
  data,
  color,
  inspection,
}: {
  data: number[];
  color: string;
  inspection: Inspection;
}) {
  if (!data.some(Number.isFinite)) return <T color={muted}>Unavailable</T>;
  const v = data.filter(Number.isFinite);
  // Night charts join a ring's sparse readings. Trend charts break at nights without data.
  const plot = (
    <Svg width="100%" height={90} viewBox="0 0 1000 100" preserveAspectRatio="none">
      {[10, 50, 90].map((y) => (
        <Line key={y} x1="0" x2="1000" y1={y} y2={y} stroke="#264169" />
      ))}
      <Path
        d={line(data, 100, "night" in inspection ? bridge(data) : 1)}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </Svg>
  );
  return (
    <>
      <Inspectable {...inspection}>{plot}</Inspectable>
      <T color={muted} size={12}>
        Range {Math.min(...v).toFixed(1)} – {Math.max(...v).toFixed(1)}
      </T>
    </>
  );
}
const stageHeight = 126;
const StagePlot = memo(function StagePlot({ night }: { night: Night }) {
  const a = night.minutes;
  return (
    <Svg
      width="100%"
      height={stageHeight}
      viewBox={"0 0 " + a.length + " 120"}
      preserveAspectRatio="none"
    >
      {/* Sleep without a stage belongs to no row, so it fills the height. */}
      <Path
        d={a.map((m, j) => (m.stage === 5 ? "M" + j + " 60h1.1" : "")).join("")}
        stroke="#285bd2"
        strokeWidth={112}
      />
      {order.map((k, i) => (
        <Path
          key={k}
          d={a
            .map((m, j) => (m.stage === k ? "M" + j + " " + (i * 30 + 14) + "h1.1" : ""))
            .join("")}
          stroke={colors[k]}
          strokeWidth={22}
        />
      ))}
    </Svg>
  );
});

/** Tapping selects a stage's whole range. Holding reads the minute under the finger. */
function StageTimeline({ night }: { night: Night }) {
  const length = night.minutes.length;
  const [selected, select] = useState(-1);
  const [holding, hold] = useState(false);
  const [width, resize] = useState(1);
  const i = Math.min(selected, length - 1);
  const run = i >= 0 && !holding ? stageRun(night, i) : null;
  const row = i >= 0 ? order.indexOf(night.minutes[i].stage) : -1;
  const at = (x: number) => minuteAt(x, width, length);
  const tap = useTapGesture({
    maxDuration: 250,
    runOnJS: true,
    onActivate: (event) => {
      const j = at(event.x);
      // Tapping the selected stage again clears it.
      select(run && j >= run.from && j < run.to ? -1 : j);
    },
  });
  // A swipe before the hold completes should scroll the page.
  const inspect = usePanGesture({
    activateAfterLongPress: 250,
    shouldCancelWhenOutside: false,
    runOnJS: true,
    onActivate: (event) => {
      select(at(event.x));
      hold(true);
    },
    onUpdate: (event) => select(at(event.x)),
    onFinalize: () => hold(false),
  });
  const gesture = useCompetingGestures(tap, inspect);
  return (
    <View style={{ gap: 8 }}>
      <T color={blue}>
        {run?.text ??
          (i >= 0 ? stageMinute(night, i) : "Tap for a stage’s range, hold for one minute")}
      </T>
      <GestureDetector gesture={gesture}>
        <View onLayout={(e) => resize(e.nativeEvent.layout.width)}>
          <View pointerEvents="none">
            <StagePlot night={night} />
            {i >= 0 && (!run || row >= 0) && (
              <View
                style={[
                  { position: "absolute" },
                  run
                    ? {
                        // The border sits outside the bar so short stages keep their color.
                        left: (width * run.from) / length - 1.5,
                        width: (width * (run.to - run.from)) / length + 3,
                        // Matches the bars in StagePlot: 22 of every 30 units, 120 units high.
                        top: ((row * 30 + 3) * stageHeight) / 120 - 1.5,
                        height: (22 * stageHeight) / 120 + 3,
                        borderWidth: 1.5,
                        borderRadius: 2,
                        borderColor: white,
                      }
                    : {
                        top: 0,
                        bottom: 0,
                        left: (width * i) / length,
                        width: 1.5,
                        backgroundColor: white,
                      },
                ]}
              />
            )}
          </View>
        </View>
      </GestureDetector>
    </View>
  );
}

function TrimTimeline({
  night,
  from,
  min,
  maxStart,
  length,
  set,
}: {
  night: Night;
  length: number;
  from: number;
  min: number;
  maxStart: number;
  set: (side: TrimSide, value: number) => void;
}) {
  const width = useRef(0);
  const active = useRef<TrimSide>("end");
  const full = night.minutes.length;
  const seek = (x: number, begin = false) => {
    if (!width.current) return;
    const scale = full / width.current;
    if (begin) active.current = nearestHandle(x * scale, from, length);
    const side = active.current;
    set(side, snapTrim(night, side, side === "start" ? maxStart : min, x * scale, 8 * scale));
  };
  const drag = usePanGesture({
    minDistance: 0,
    shouldCancelWhenOutside: false,
    runOnJS: true,
    onBegin: (e) => seek(e.x, true),
    onUpdate: (e) => seek(e.x),
  });
  return (
    <>
      <GestureDetector gesture={drag}>
        <View
          onLayout={(e) => {
            width.current = e.nativeEvent.layout.width;
          }}
          style={{ paddingVertical: 12 }}
        >
          <View>
            <StagePlot night={night} />
            {(["start", "end"] as const).map((side) => {
              const start = side === "start";
              const now = start ? from : length;
              const low = start ? 0 : min;
              const high = start ? maxStart : full;
              return (
                <View key={side} style={StyleSheet.absoluteFill} pointerEvents="box-none">
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: start ? 0 : `${(100 * now) / full}%`,
                      right: start ? `${(100 * (full - now)) / full}%` : 0,
                      backgroundColor: "rgba(5,18,40,0.78)",
                    }}
                  />
                  <View
                    accessible
                    accessibilityRole="adjustable"
                    accessibilityLabel={start ? "Start time" : "Wake time"}
                    accessibilityValue={{
                      min: low,
                      max: high,
                      now,
                      text: clock(night.start + now * 60),
                    }}
                    accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                    onAccessibilityAction={(e) =>
                      set(
                        side,
                        Math.max(
                          low,
                          Math.min(high, now + (e.nativeEvent.actionName === "increment" ? 1 : -1)),
                        ),
                      )
                    }
                    style={{
                      position: "absolute",
                      left: `${(100 * now) / full}%`,
                      top: 0,
                      bottom: 0,
                      width: 20,
                      marginLeft: -10,
                    }}
                  >
                    <View
                      style={{
                        position: "absolute",
                        left: 8.5,
                        width: 3,
                        top: 0,
                        bottom: 0,
                        backgroundColor: colors[3],
                      }}
                    />
                    {[0, 1].map((i) => (
                      <View
                        key={i}
                        style={{
                          position: "absolute",
                          left: 0,
                          top: i ? "100%" : 0,
                          marginTop: -10,
                          width: 20,
                          height: 20,
                          borderRadius: 10,
                          backgroundColor: colors[3],
                          borderWidth: 2,
                          borderColor: white,
                        }}
                      />
                    ))}
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      </GestureDetector>
      <Row>
        <T size={12} color={muted}>
          {clock(night.start)}
        </T>
        <T size={12} color={colors[3]}>
          Drag either line
        </T>
        <T size={12} color={muted}>
          {clock(wake(night))}
        </T>
      </Row>
    </>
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
  const set = (side: TrimSide, value: number) =>
    update((d) => moveHandle(original, d, side, value));
  if (!editing || full < 2)
    return (
      <>
        <Row>
          <T size={18} bold>
            {timesOnly(original) ? "Sleep times" : "Sleep stages"}
          </T>
          {full > 1 && (
            <B
              label="Edit"
              press={() => {
                update(draftFor(current));
                edit(true);
              }}
            />
          )}
        </Row>
        {children}
      </>
    );
  return (
    <>
      <View style={[css.row, { flexWrap: "wrap" }]}>
        <T bold size={18}>
          {timesOnly(original) ? "Sleep times" : "Sleep stages"}
        </T>
        <T color={colors[3]} bold>
          {clock(draft.start)} – {clock(end)}
        </T>
      </View>
      <TrimTimeline
        night={original}
        length={length}
        from={from}
        maxStart={maxStart}
        min={min}
        set={set}
      />
      <View style={{ flexDirection: "row", gap: 10 }}>
        {(["start", "end"] as const).map((side) => {
          const label = side === "start" ? "Start" : "End";
          const [time, period] = (side === "start" ? draft.startText : draft.endText).split(" ");
          return (
            <View key={side} style={{ flex: 1, gap: 5 }}>
              <T color={muted}>{label}</T>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  backgroundColor: "#182f54",
                  borderRadius: 12,
                }}
              >
                <TextInput
                  accessibilityLabel={label + " time"}
                  selectTextOnFocus
                  keyboardType="number-pad"
                  placeholder="H:MM"
                  placeholderTextColor={muted}
                  style={{
                    flex: 1,
                    fontSize: 18,
                    color: white,
                    textAlign: "center",
                    minHeight: 48,
                    paddingHorizontal: 0,
                  }}
                  value={time}
                  onChangeText={(text) =>
                    update((d) => enterTime(original, d, side, timeDigits(text) + " " + period))
                  }
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    label + " " + period + ", switch to " + (period === "AM" ? "PM" : "AM")
                  }
                  style={{
                    minWidth: 44,
                    minHeight: 48,
                    alignItems: "center",
                    justifyContent: "center",
                    borderLeftWidth: 1,
                    borderColor: "#345079",
                  }}
                  onPress={() =>
                    update((d) =>
                      enterTime(original, d, side, time + (period === "AM" ? " PM" : " AM")),
                    )
                  }
                >
                  <T bold color={blue}>
                    {period}
                  </T>
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>
      {valid ? (
        <>
          <T color={muted}>{duration(full - length + from)} removed</T>
          <T>
            {duration(preview.total)} asleep · {reading(preview.efficiency, "%")} efficient
          </T>
        </>
      ) : (
        <T color={colors[0]}>
          Enter a time within the recording and check AM/PM. Keep some sleep and end on the original
          wake date.
        </T>
      )}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <View style={{ flex: 1 }}>
          <B label="Cancel" press={() => edit(false)} />
        </View>
        <View style={{ flex: 1 }}>
          <B
            label="Save"
            on
            disabled={!valid || !changed}
            press={() => {
              change(original.start, range);
              edit(false);
            }}
          />
        </View>
      </View>
      {canRestore && <B label="Restore original" press={() => update(draftFor(original))} />}
    </>
  );
}
function NightView({
  ns,
  goal,
  original,
  children,
}: {
  ns: Night[];
  goal: number;
  original: Night;
  children: ReactNode;
}) {
  const { approvals, approve, combine } = useContext(State);
  const approved = approvedIndex(original, approvals) === 0;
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
  const Report = timesOnly(selected.night) ? EstimateReport : NightReport;
  return (
    <>
      {options.length > 1 && (
        <View style={css.recordings}>
          <View style={css.recordingHeader}>
            <T medium color={muted} size={13}>
              {combining ? "Choose times to combine" : options.length + " recordings"}
            </T>
            {!combining && joinable.length > 1 && (
              <Pressable
                accessibilityRole="button"
                onPress={() => setTicked(joinable)}
                style={({ pressed }) => [css.approve, pressed && css.pressed]}
              >
                <T medium color={blue} size={13}>
                  Combine
                </T>
              </Pressable>
            )}
            {!combining &&
              !!original.alternatives?.length &&
              !selected.isNap &&
              !isEstimate(selected.night) &&
              (approved && pick === 0 ? (
                <T medium color={colors[3]} size={13}>
                  ✓ Approved for Trends
                </T>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => approve(selected.original)}
                  style={({ pressed }) => [css.approve, pressed && css.pressed]}
                >
                  <T medium color={blue} size={13}>
                    Approve for Trends
                  </T>
                </Pressable>
              ))}
          </View>
          <View accessibilityRole={combining ? undefined : "radiogroup"} style={{ gap: 4 }}>
            {options.map(({ night: o, label }, i) => {
              const on = combining ? ticked.includes(i) : i === pick;
              const disabled = combining && !joinable.includes(i);
              return (
                <Pressable
                  key={i}
                  accessibilityRole={combining ? "checkbox" : "radio"}
                  accessibilityState={{ checked: on, disabled }}
                  disabled={disabled}
                  onPress={() =>
                    combining
                      ? setTicked(on ? ticked.filter((t) => t !== i) : [...ticked, i])
                      : setPick(i)
                  }
                  style={({ pressed }) => [
                    css.recording,
                    pressed && css.pressed,
                    on && css.selected,
                    disabled && css.disabled,
                  ]}
                >
                  <Row>
                    <View style={{ flex: 1 }}>
                      <T bold>{(combining && !disabled ? (on ? "☑ " : "☐ ") : "") + label}</T>
                    </View>
                    {!combining && i === 0 && !isEstimate(o) && (!approved || pick !== 0) && (
                      <T size={12} color={pick === 0 ? white : colors[3]}>
                        {approved ? "✓ Approved" : "In Trends"}
                      </T>
                    )}
                  </Row>
                  <T size={12} color={on ? white : muted}>
                    {clock(o.start)} – {clock(wake(o))} · {duration(stats(o).total)} asleep
                  </T>
                </Pressable>
              );
            })}
          </View>
          {combining && (
            <View style={{ gap: 8, paddingTop: 8 }}>
              <T size={12} color={muted}>
                {joined
                  ? `${clock(joined.start)} – ${clock(wake(joined))} · ${duration(stats(joined).total)} asleep · ${duration(stats(joined).awake)} awake`
                  : pieces.length < 2
                    ? "Choose at least two."
                    : "Combined sleep can’t be longer than 24 hours."}
              </T>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <View style={{ flex: 1 }}>
                  <B label="Cancel" press={() => setTicked(null)} />
                </View>
                <View style={{ flex: 1 }}>
                  <B
                    label="Combine"
                    on
                    disabled={!joined}
                    press={() => {
                      combine(pieces);
                      setTicked(null);
                      setPick(0);
                    }}
                  />
                </View>
              </View>
            </View>
          )}
        </View>
      )}
      <Report
        original={selected.original}
        key={pick}
        isNap={selected.isNap}
        ns={[selected.night, ...ns.slice(1)]}
        goal={goal}
      >
        {children}
      </Report>
    </>
  );
}
function SleepRangeBar({ minutes }: { minutes: number }) {
  const r = sleepRange(minutes);
  return (
    <View
      accessible
      accessibilityLabel={duration(minutes) + " asleep. " + r.text + " Sweet spot is 7 to 9 hours."}
      style={{ gap: 6 }}
    >
      <T color={muted}>{r.text}</T>
      <View style={{ height: 28, justifyContent: "flex-end" }}>
        <View style={{ flexDirection: "row", gap: 3 }}>
          {[0, 1, 2, 3].map((band) => (
            <View
              key={band}
              style={{
                flex: 1,
                height: 7,
                backgroundColor: band === r.band ? r.color : "#34547e",
                borderTopLeftRadius: band ? 0 : 4,
                borderBottomLeftRadius: band ? 0 : 4,
                borderTopRightRadius: band === 3 ? 4 : 0,
                borderBottomRightRadius: band === 3 ? 4 : 0,
              }}
            />
          ))}
        </View>
        <View
          style={{
            position: "absolute",
            bottom: 0,
            left: `${r.at}%`,
            width: 10,
            marginLeft: -5,
            alignItems: "center",
          }}
        >
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: white }} />
          <View style={{ width: 2, height: 14, backgroundColor: white }} />
        </View>
      </View>
      <View style={{ flexDirection: "row", marginHorizontal: "12.5%" }}>
        {sleepLimits.map((h) => (
          <View key={h} style={{ flex: 1, alignItems: "center" }}>
            <T size={12} color={muted}>
              {h}h
            </T>
          </View>
        ))}
      </View>
      <View style={{ marginLeft: "50%", width: "25%", alignItems: "center" }}>
        <T size={12} medium>
          Sweet spot
        </T>
      </View>
    </View>
  );
}
const weekHeight = 220;
function Regularity({ ns }: { ns: Night[] }) {
  const r = regularity(ns);
  const [i, select] = useState(6);
  const { date: label, night } = r.slots[i];
  return (
    <Card>
      <Row>
        <T bold size={17}>
          Regularity
        </T>
        <T color={muted}>Last 7 days</T>
      </Row>
      <View style={{ gap: 4 }}>
        <T bold size={26} color={r.rating.color}>
          {r.rating.label}
        </T>
        <T color={muted}>{r.rating.text}</T>
      </View>
      <View style={{ gap: 4 }}>
        <T medium color={blue}>
          {label}
          {night ? " · " + night.times : " · No recording"}
        </T>
        {night && (
          <T size={12} color={muted}>
            {night.estimate && "Phone estimate · "}
            {night.versus ?? "No recorded nights to compare with"}
          </T>
        )}
      </View>
      <View style={{ flexDirection: "row" }}>
        <View style={{ width: 44, height: weekHeight, marginTop: 10 }}>
          {r.ticks.map((t) => (
            <View
              key={t}
              style={{
                position: "absolute",
                top: (r.at(t) * weekHeight) / 100 - 10,
                height: 20,
                justifyContent: "center",
              }}
            >
              <T size={11} color={muted}>
                {timeOfDay(t, true)}
              </T>
            </View>
          ))}
        </View>
        <View style={{ flex: 1, flexDirection: "row" }}>
          <View
            pointerEvents="none"
            style={{ position: "absolute", top: 10, left: 0, right: 0, height: weekHeight }}
          >
            <Svg width="100%" height={weekHeight} style={{ overflow: "visible" }}>
              {r.ticks.map((t) => (
                <Line
                  key={t}
                  x1="0"
                  x2="100%"
                  y1={(r.at(t) * weekHeight) / 100}
                  y2={(r.at(t) * weekHeight) / 100}
                  stroke="#264169"
                />
              ))}
              {r.count > 0 &&
                [[r.bed.avg, bedColor] as const, [r.rise.avg, riseColor] as const].map(
                  ([avg, color]) => (
                    <Line
                      key={color}
                      x1="0"
                      x2="100%"
                      y1={(r.at(avg) * weekHeight) / 100}
                      y2={(r.at(avg) * weekHeight) / 100}
                      stroke={color}
                      strokeWidth={1.5}
                      strokeDasharray={[5, 5]}
                    />
                  ),
                )}
            </Svg>
          </View>
          {r.slots.map((v, j) => (
            <Pressable
              key={v.date}
              accessibilityRole="button"
              accessibilityState={{ selected: i === j, disabled: !v.night }}
              accessibilityLabel={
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
              disabled={!v.night}
              onPress={() => select(j)}
              style={[css.weekNight, i === j && { backgroundColor: "#84baff1c" }]}
            >
              <View style={{ width: 12, height: weekHeight }}>
                {v.night && (
                  <View
                    style={{
                      position: "absolute",
                      width: 12,
                      top: (r.at(v.night.bed) * weekHeight) / 100,
                      height: ((r.at(v.night.rise) - r.at(v.night.bed)) * weekHeight) / 100,
                      borderRadius: 6,
                      borderWidth: v.night.estimate ? 2 : 0,
                      borderColor: asleepColor(v.night.asleep),
                      backgroundColor: v.night.estimate
                        ? "transparent"
                        : asleepColor(v.night.asleep),
                    }}
                  />
                )}
              </View>
              <T size={12} medium>
                {v.weekday}
              </T>
              {(v.night ? duration(v.night.asleep).split(" ") : ["—"]).map((part) => (
                <T key={part} size={11} color={muted}>
                  {part}
                </T>
              ))}
            </Pressable>
          ))}
        </View>
      </View>
      <T size={12} color={muted}>
        Tap a day to compare it with the 7-day average. Time asleep is under each day and sets the
        bar color: teal 7–9h, orange 6–7h or over 9h, red under 6h.
      </T>
      {(
        [
          ["Avg. bedtime", r.bed, bedColor],
          ["Avg. rise time", r.rise, riseColor],
          ["Avg. time asleep", r.asleep, undefined],
        ] as const
      ).map(([name, v, color]) => (
        <Row key={name}>
          <T color={color}>{(color ? "┅ " : "") + name}</T>
          <T bold>
            {r.count
              ? (color ? timeOfDay(v.avg) : duration(v.avg)) + " ±" + duration(v.spread)
              : "—"}
          </T>
        </Row>
      ))}
      <Guidance guide={r.guide} />
      <T size={12} color={muted}>
        {r.note}
      </T>
    </Card>
  );
}
type ReportProps = {
  isNap: boolean;
  ns: Night[];
  goal: number;
  original: Night;
  /** Shown under the summary card. */
  children: ReactNode;
};
/** Sleep taken from phone use has only times, so there are no scores or sensor charts. */
function EstimateReport({ ns, original, isNap, children }: ReportProps) {
  const n = ns[0];
  const { change, removeByHand, split } = useContext(State);
  const added = isAdded(n),
    combined = isCombined(n);
  const kind = isNap ? "nap" : "sleep";
  const s = stats(n);
  return (
    <>
      <Card>
        <T color={muted}>
          {combined ? "Combined " + kind : added ? "Added " + kind : "Phone estimate"} · Time asleep
        </T>
        <T size={30} bold color={isNap ? undefined : asleepColor(s.total)}>
          {duration(s.total)}
        </T>
        <T>
          {clock(n.start)} – {clock(wake(n))}
        </T>
        <T color={muted}>
          {combined
            ? "You combined times your phone was locked. Time between them counts as awake. It has no stages, so it isn’t scored."
            : added
              ? "You added this from a time your phone was locked. It has no stages, so it isn’t scored."
              : "Based on when you put your phone down and next unlocked it. It isn’t scored or counted in Trends. A recording of this night replaces it."}
        </T>
        {!added && <SleepRangeBar minutes={s.total} />}
        {combined && <B label="Split" press={() => split(original.start)} />}
        {added && !combined && (
          <B
            label={"Remove added " + kind}
            press={() =>
              Alert.alert(`Remove this added ${kind}?`, "Your recordings aren’t affected.", [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Remove",
                  style: "destructive",
                  onPress: () => removeByHand(original.start),
                },
              ])
            }
          />
        )}
      </Card>
      {children}
      <Card>
        <SleepEditor key={wake(n)} original={original} change={change} current={n}>
          <StageTimeline night={n} />
          <Row>
            <T color={muted}>{clock(n.start)}</T>
            <T color={muted}>{clock(wake(n))}</T>
          </Row>
          {s.awake > 0 && (
            <Row>
              <T color={colors[0]}>● {combined ? "Awake" : "Checked phone"}</T>
              <T bold>{duration(s.awake)}</T>
            </Row>
          )}
        </SleepEditor>
      </Card>
      {!isNap && <Regularity key={n.start} ns={ns} />}
    </>
  );
}
function NightReport({ ns, goal, original, isNap, children }: ReportProps) {
  const { s, score, parts, avg, count } = report(ns, goal),
    n = ns[0],
    a = n.minutes;
  const { change } = useContext(State);
  const [open, toggle] = useState(false);
  const sample = (value: number | undefined, unit: string) =>
    value == null ? "No reading" : value + " " + unit;
  return (
    <>
      <Card>
        <Row>
          {!isNap && (
            <View
              style={{ width: 108, height: 108, alignItems: "center", justifyContent: "center" }}
            >
              <Svg style={StyleSheet.absoluteFill} viewBox="0 0 108 108" width={108} height={108}>
                <Circle cx="54" cy="54" r="48" stroke="#203a63" strokeWidth="9" fill="none" />
                <Circle
                  cx="54"
                  cy="54"
                  r="48"
                  fill="none"
                  stroke={blue}
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray={[score * 3.016, 302]}
                  rotation="-90"
                  origin="54,54"
                />
              </Svg>
              <T size={33} bold>
                {score}
              </T>
              <T size={11} color={muted}>
                Sleep score
              </T>
            </View>
          )}
          <View style={{ gap: 5 }}>
            <T color={muted}>{isNap ? "Nap · Time asleep" : "Time asleep"}</T>
            <T size={30} bold color={isNap ? undefined : asleepColor(s.total)}>
              {duration(s.total)}
            </T>
            <T size={12}>
              {clock(n.start)} – {clock(wake(n))}
            </T>
            <T color={colors[3]}>{reading(s.efficiency, "%")} efficient</T>
          </View>
        </Row>
        {!isNap && <SleepRangeBar minutes={s.total} />}
        {!isNap && (
          <B label={open ? "Hide calculation" : "How was I scored?"} press={() => toggle(!open)} />
        )}
        {!isNap && open && (
          <>
            {parts.map((p) => (
              <View key={p.label}>
                <T bold>
                  {p.label} {p.value} / {p.max}
                </T>
                <T color={muted}>{p.detail}</T>
              </View>
            ))}
            <T color={muted}>{formula}</T>
          </>
        )}
      </Card>
      {children}
      <Card>
        <SleepEditor key={wake(n)} original={original} change={change} current={n}>
          <StageTimeline night={n} />
          <Row>
            <T color={muted}>{clock(n.start)}</T>
            <T color={muted}>{clock(wake(n))}</T>
          </Row>
          {order.map((k) => (
            <Row key={k}>
              <T color={colors[k]}>● {stages[k]}</T>
              <T bold>{duration(s.counts[k])}</T>
            </Row>
          ))}
          <Row>
            <T>Longest uninterrupted sleep</T>
            <T bold>{duration(s.longest)}</T>
          </Row>
        </SleepEditor>
      </Card>
      {!isNap && <Regularity key={n.start} ns={ns} />}
      <Card>
        <Row>
          <T bold size={17}>
            Heart rate
          </T>
          <T color={blue}>Avg {reading(s.hr, "bpm")}</T>
        </Row>
        <Graph
          data={a.map((m) => m.hr!)}
          color={heartColor}
          inspection={{ night: n, format: (m) => sample(m.hr, "bpm") }}
        />
        <Row>
          <T color={muted}>{clock(n.start)}</T>
          <T color={muted}>{clock(wake(n))}</T>
        </Row>
      </Card>
      <Card>
        <Row>
          <T bold size={17}>
            {a.some((m) => m.chest != null) && !a.some((m) => m.rr != null)
              ? "Chest movement rate"
              : "Respiratory rate"}
          </T>
          <T color={colors[3]}>{breaths(s.rr)} avg asleep</T>
        </Row>
        <Graph
          data={a.map(respiratoryRate)}
          color={colors[3]}
          inspection={{ night: n, format: (m) => breaths(respiratoryRate(m)) }}
        />
        <Row>
          <T color={muted}>{clock(n.start)}</T>
          <T color={muted}>{clock(wake(n))}</T>
        </Row>
      </Card>
      {s.separateChest && (
        <Card>
          <Row>
            <T bold size={15}>
              Chest movement rate
            </T>
            <T color={colors[3]}>{breaths(s.chest)}</T>
          </Row>
          <Graph
            data={a.map((m) => m.chest!)}
            color="#47decd"
            inspection={{ night: n, format: (m) => breaths(m.chest ?? NaN) }}
          />
          <Row>
            <T color={muted}>{clock(n.start)}</T>
            <T color={muted}>{clock(wake(n))}</T>
          </Row>
        </Card>
      )}
      {a.some((m) => m.sdnn != null) && (
        <Card>
          <Row>
            <T bold size={17}>
              HRV (SDNN)
            </T>
            <T color={blue}>{reading(s.sdnn, "ms")} avg asleep</T>
          </Row>
          <Graph
            data={a.map((m) => m.sdnn!)}
            color="#b694ff"
            inspection={{ night: n, format: (m) => sample(m.sdnn, "ms") }}
          />
          <Row>
            <T color={muted}>{clock(n.start)}</T>
            <T color={muted}>{clock(wake(n))}</T>
          </Row>
        </Card>
      )}
      {!!n.naps?.length && (
        <Card>
          <Row>
            <T bold size={17}>
              Naps
            </T>
            <T color={blue}>{duration(s.napMinutes)} asleep</T>
          </Row>
          {n.naps.map((nap) => (
            <Row key={nap.start}>
              <T>
                {clock(nap.start)} – {clock(wake(nap))}
              </T>
              <T bold>{duration(stats(nap).total)}</T>
            </Row>
          ))}
          <T color={muted}>
            Naps count toward estimated sleep debt across the selected period. Only main sleep
            affects your score.
          </T>
        </Card>
      )}
      <Card>
        <T size={17} bold>
          Snoring & movement
        </T>
        {(["snoring", "mvt_score"] as const).map((k, i) => (
          <View key={k} style={{ gap: 6 }}>
            <T color={muted}>{i ? "Movement" : "Snoring  " + duration(s.snore)}</T>
            {a.some((m) => m[k] != null) ? (
              <Inspectable night={n} format={(m) => sample(m[k], i ? "/ 255" : "sec of 60")}>
                <Svg
                  width="100%"
                  height={48}
                  viewBox={"0 0 " + a.length + " 32"}
                  preserveAspectRatio="none"
                >
                  <Rect width={a.length} height="32" fill="#0b1b36" />
                  <Path
                    d={a
                      .map((m, j) =>
                        m[k] ? "M" + j + " 32v-" + (4 + (28 * m[k]) / (i ? 255 : 60)) : "",
                      )
                      .join("")}
                    stroke={i ? blue : colors[0]}
                    strokeWidth={2}
                  />
                </Svg>
              </Inspectable>
            ) : (
              <T>Unavailable on this recording</T>
            )}
          </View>
        ))}
        <Row>
          <T color={muted}>{clock(n.start)}</T>
          <T color={muted}>{clock(wake(n))}</T>
        </Row>
      </Card>
      {!isNap && (
        <Card>
          <T bold size={18}>
            30-day comparison
          </T>
          <T color={muted}>Night / average of {count} prior nights</T>
          {(["total", "efficiency", "hr", "rr", "snore"] as const).map((k, i) => {
            const fmt = (v: number) =>
              k === "rr"
                ? breaths(v)
                : k === "total" || k === "snore"
                  ? duration(v)
                  : reading(v, ["", "%", "bpm"][i]);
            return (
              <Row key={k}>
                <T>{["Asleep", "Efficiency", "Heart", "Breathing", "Snoring"][i]}</T>
                <T color={blue}>
                  {fmt(s[k])} / {fmt(avg(k))}
                </T>
              </Row>
            );
          })}
        </Card>
      )}
    </>
  );
}
const icons = {
  calendar:
    "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 2v4M16 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01",
  close: "M18 6 6 18M6 6l12 12",
  left: "m15 18-6-6 6-6",
  right: "m9 18 6-6-6-6",
  down: "m6 9 6 6 6-6",
};
function Icon({ d, size = 20, color = white }: { d: string; size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
const weekdays = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const wakeDay = (n: Night) => new Date(wake(n) * 1000);
const monthOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
function NightPicker({
  nights,
  index,
  select,
  goal,
}: {
  nights: Night[];
  index: number;
  select: (index: number) => void;
  goal: number;
}) {
  const [open, setOpen] = useState(false);
  const selected = wakeDay(nights[index]);
  const [view, setView] = useState(() => monthOf(selected));
  // Use the same local wake-up day as the nightly report, including across DST.
  const dates = new Map(nights.map((n, i) => [wakeDay(n).toDateString(), i]));
  const first = monthOf(wakeDay(nights[nights.length - 1])).getTime(),
    last = monthOf(wakeDay(nights[0])).getTime();
  const y = view.getFullYear(),
    m = view.getMonth(),
    offset = view.getDay(),
    count = new Date(y, m + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((offset + count) / 7) * 7 }, (_, k) =>
    k >= offset && k < offset + count ? new Date(y, m, k - offset + 1) : null,
  );
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const step = (label: string, d: string, disabled: boolean, press: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [css.step, pressed && css.pressed, disabled && css.disabled]}
    >
      <Icon d={d} />
    </Pressable>
  );
  return (
    <View style={css.switch}>
      {step("Older night", icons.left, index === nights.length - 1, () => select(index + 1))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={"Choose a recorded night, " + date(nights[index])}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          setView(monthOf(selected));
          setOpen(true);
        }}
        style={({ pressed }) => [css.trigger, pressed && css.pressed]}
      >
        <Icon d={icons.calendar} color={blue} />
        <T bold size={17}>
          {date(nights[index])}
        </T>
        <Icon d={icons.down} size={15} />
      </Pressable>
      {step("Newer night", icons.right, !index, () => select(index - 1))}
      <Modal
        visible={open}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setOpen(false)}
      >
        <View style={css.overlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close calendar"
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
          />
          <View style={css.calendar} accessibilityViewIsModal>
            <View style={css.caption}>
              {step("Previous month", icons.left, view.getTime() <= first, () =>
                setView(new Date(y, m - 1, 1)),
              )}
              <T bold size={16}>
                {view.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
              </T>
              {step("Next month", icons.right, view.getTime() >= last, () =>
                setView(new Date(y, m + 1, 1)),
              )}
            </View>
            <View style={css.week}>
              {weekdays.map((w) => (
                <View key={w} style={css.weekday}>
                  <T size={12} color={muted} medium>
                    {w}
                  </T>
                </View>
              ))}
            </View>
            {weeks.map((week, w) => (
              <View key={w} style={css.week}>
                {week.map((d, k) => {
                  if (!d) return <View key={k} style={css.day} />;
                  const night = dates.get(d.toDateString());
                  const on = d.toDateString() === selected.toDateString();
                  const asleep = night === undefined ? undefined : timeAsleep(nights[night]);
                  return (
                    <Pressable
                      key={k}
                      accessibilityRole="button"
                      accessibilityLabel={
                        d.toLocaleDateString("en-US", {
                          weekday: "long",
                          month: "long",
                          day: "numeric",
                        }) + (asleep === undefined ? "" : ", " + duration(asleep) + " asleep")
                      }
                      accessibilityState={{ disabled: night === undefined, selected: on }}
                      disabled={night === undefined}
                      onPress={() => {
                        select(night!);
                        setOpen(false);
                      }}
                      style={({ pressed }) => [
                        css.day,
                        pressed && css.pressed,
                        on && css.selectedDay,
                        night === undefined && css.disabled,
                      ]}
                    >
                      <T medium={on}>{d.getDate()}</T>
                      {asleep !== undefined && (
                        <View style={css.sleepBar}>
                          <View
                            style={{
                              width: `${goalShare(asleep, goal)}%`,
                              height: 4,
                              borderRadius: 2,
                              backgroundColor: asleepColor(asleep),
                            }}
                          />
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ))}
            <View style={css.calendarFoot}>
              <T color={muted}>{date(nights[index])}</T>
              <T bold>{duration(timeAsleep(nights[index]))} asleep</T>
            </View>
            <View style={css.calendarKey}>
              {asleepKey.map((k) => (
                <View key={k.text} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <View
                    style={{ width: 10, height: 4, borderRadius: 2, backgroundColor: k.color }}
                  />
                  <T size={12} color={muted}>
                    {k.text}
                  </T>
                </View>
              ))}
              <T size={12} color={muted}>
                Full bar = {duration(goal)} goal
              </T>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
/** One end of the time to add. Tap to move five minutes, or hold to keep going. */
function TimeStep({
  label,
  time,
  move,
}: {
  label: string;
  time: number;
  move: (minutes: number) => void;
}) {
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  const stop = () => clearInterval(timer.current);
  useEffect(() => stop, []);
  const step = (by: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} 5 minutes ${by < 0 ? "earlier" : "later"}`}
      onPress={() => move(by)}
      onLongPress={() => {
        stop();
        timer.current = setInterval(() => move(by), 120);
      }}
      delayLongPress={350}
      onPressOut={stop}
      style={({ pressed }) => [css.timeStep, pressed && css.pressed]}
    >
      <T size={20} color={blue}>
        {by < 0 ? "−" : "+"}
      </T>
    </Pressable>
  );
  return (
    <View style={{ flex: 1, gap: 5 }}>
      <T color={muted}>{label}</T>
      <View style={css.time}>
        {step(-5)}
        <T medium>{clock(time)}</T>
        {step(5)}
      </View>
    </View>
  );
}
/** Add a nap or sleep from a time the phone was locked. Recordings are never changed. */
function AddSleep({
  shown,
  recorded,
  added,
}: {
  /** The day to open on. */
  shown: Date;
  recorded: Night[];
  added: (start: number) => void;
}) {
  const { minLock, phoneAccess, addByHand } = useContext(State);
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false),
    [on, setOn] = useState(shown),
    [locks, setLocks] = useState<Lock[] | null>(null),
    [nap, setNap] = useState(true),
    [range, setRange] = useState<{ block: number; start: number; end: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    readLocks()
      .catch(() => [])
      .then((found) => {
        if (active) setLocks(found);
      });
    return () => {
      active = false;
    };
  }, [open, phoneAccess]);
  const sessions = recorded.flatMap((n) => [n, ...(n.alternatives ?? []), ...(n.naps ?? [])]);
  const blocks = lockBlocks(locks ?? [], on, minLock).filter(
    (b) => !sessions.some((s) => isAdded(s) && overlaps(s, b)),
  );
  const known = (b: Night) => sessions.some((s) => overlaps(s, b));
  // Start on the longest time nothing recorded, which is the likeliest one to add.
  const longest = (list: Night[]) =>
    list.reduce<Night | undefined>(
      (a, b) => (a && a.minutes.length >= b.minutes.length ? a : b),
      undefined,
    );
  const block =
    blocks.find((b) => b.start === range?.block) ??
    longest(blocks.filter((b) => !known(b))) ??
    longest(blocks);
  const { start, end } =
    block && range?.block === block.start
      ? range
      : { start: block?.start ?? 0, end: block ? wake(block) : 0 };
  const move = (side: TrimSide, minutes: number) => {
    if (!block) return;
    setRange((r) => {
      const now = r?.block === block.start ? r : { block: block.start, start, end };
      const to = now[side] + minutes * 60;
      return side === "start"
        ? { ...now, start: Math.min(now.end - 60, Math.max(block.start, to)) }
        : { ...now, end: Math.max(now.start + 60, Math.min(wake(block), to)) };
    });
  };
  const shift = (days: number) => {
    setOn(new Date(on.getFullYear(), on.getMonth(), on.getDate() + days));
    setRange(null);
  };
  const today = on.toDateString() === new Date().toDateString();
  const first = locks?.length ? new Date(locks[0].to * 1000).setHours(0, 0, 0, 0) : Infinity;
  const name = on.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const arrow = (label: string, d: string, disabled: boolean, press: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [css.step, pressed && css.pressed, disabled && css.disabled]}
    >
      <Icon d={d} />
    </Pressable>
  );
  return (
    <>
      <B
        label="+ Add sleep"
        press={() => {
          setOn(shown);
          setRange(null);
          setNap(true);
          setOpen(true);
        }}
      />
      <Modal
        visible={open}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setOpen(false)}
      >
        <View style={[css.sheetOverlay, { paddingTop: insets.top + 8 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close add sleep"
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
          />
          <View style={[css.sheet, { paddingBottom: 16 + insets.bottom }]} accessibilityViewIsModal>
            <Row>
              <T size={18} bold>
                Add sleep
              </T>
              {arrow("Close", icons.close, false, () => setOpen(false))}
            </Row>
            {!phoneAccess ? (
              <>
                <T color={muted}>
                  MySleep needs Usage access to see when your phone was locked. It reads screen and
                  lock times, not which apps you use.
                </T>
                <B label="Open Usage access" on press={openUsageSettings} />
              </>
            ) : (
              <>
                <View style={css.switch}>
                  {arrow("Earlier day", icons.left, on.getTime() < first + day * 1000, () =>
                    shift(-1),
                  )}
                  <View style={{ flex: 1, alignItems: "center" }}>
                    <T bold size={16}>
                      {today ? "Today, " + name.split(", ")[1] : name}
                    </T>
                  </View>
                  {arrow("Later day", icons.right, today, () => shift(1))}
                </View>
                {!block ? (
                  <T color={muted}>
                    {locks === null
                      ? "Reading lock times…"
                      : `No lock times of ${duration(minLock)} or longer to add on this day. Change the shortest time in Data & goal.`}
                  </T>
                ) : (
                  <>
                    <T size={12} color={muted}>
                      Times your phone was locked, by the day you unlocked it
                    </T>
                    <ScrollView
                      key={on.toDateString()}
                      style={css.blocks}
                      contentContainerStyle={{ padding: 5, gap: 4 }}
                      contentOffset={{ x: 0, y: Math.max(0, blocks.indexOf(block) - 1) * 56 }}
                      accessibilityRole="radiogroup"
                    >
                      {blocks.map((b) => {
                        const picked = b === block;
                        return (
                          <Pressable
                            key={b.start}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: picked }}
                            onPress={() =>
                              setRange({ block: b.start, start: b.start, end: wake(b) })
                            }
                            style={({ pressed }) => [
                              css.block,
                              pressed && css.pressed,
                              picked && css.selected,
                            ]}
                          >
                            <View>
                              <T>
                                {clock(b.start)} – {clock(wake(b))}
                              </T>
                              {known(b) && (
                                <T size={12} color={picked ? white : muted}>
                                  Overlaps a recording
                                </T>
                              )}
                            </View>
                            <T bold>{duration(b.minutes.length)}</T>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                    <View style={{ flexDirection: "row", gap: 10 }}>
                      <TimeStep label="Start" time={start} move={(m) => move("start", m)} />
                      <TimeStep label="End" time={end} move={(m) => move("end", m)} />
                    </View>
                    <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 10 }}>
                      {[true, false].map((v) => (
                        <Pressable
                          key={String(v)}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: nap === v }}
                          onPress={() => setNap(v)}
                          style={[css.btn, { flex: 1 }, nap === v && css.selected]}
                        >
                          <T medium>{v ? "Nap" : "Sleep"}</T>
                        </Pressable>
                      ))}
                    </View>
                    {!nap && (
                      <T size={12} color={muted}>
                        If this day already has a recording, yours is added beside it and stays out
                        of Trends until you approve it.
                      </T>
                    )}
                    <B
                      label={`Add ${nap ? "nap" : "sleep"} · ${duration((end - start) / 60)}`}
                      on
                      press={() => {
                        addByHand(start, { end, nap });
                        added(start);
                        setOpen(false);
                      }}
                    />
                  </>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}
export default function Screen({ trend = false }: { trend?: boolean }) {
  const {
    nights: raw,
    approvals,
    edits,
    goal,
    autoMac,
    toggleMac,
    direct,
    synced,
    health,
    phone,
    phoneAccess,
    togglePhone,
    minLock,
    setMinLock,
    problem,
    healthProblem,
    setGoal,
    clear,
    add,
    syncMac,
    readHealthNow,
  } = useContext(State);
  const [i, select] = useState(0),
    [days, range] = useState(30),
    [settings, show] = useState(false),
    [code, type] = useState(""),
    [busy, loading] = useState(false),
    [healthNote, note] = useState(""),
    [pad, setPad] = useState<PadStatus>({ status: "idle", stage: "" }),
    // A failed Mac request brings back the pairing code field, in case the Mac was re-paired.
    [failed, fail] = useState(false);
  const ordered = approvedNights(raw, approvals);
  const nights = editedNights(ordered, edits);
  // When a sync brings a newer night, show it, as the website does, instead of whichever
  // night has moved into the selected position.
  const [newest, setNewest] = useState(raw[0].start);
  if (newest !== raw[0].start) {
    setNewest(raw[0].start);
    select(0);
  }
  const page = useRef<ComponentRef<typeof ScrollView>>(null);
  // After adding sleep, show the day it landed on.
  const [jump, setJump] = useState<number | null>(null);
  if (jump !== null) {
    const at = ordered.findIndex((n) =>
      [n, ...(n.alternatives ?? []), ...(n.naps ?? [])].some((s) => isAdded(s) && s.start === jump),
    );
    if (at >= 0) {
      setJump(null);
      select(at);
    }
  }
  const sample = raw === initial,
    idx = Math.min(i, nights.length - 1);
  const { metrics, groups, recent } = trends(nights, days, goal);
  async function sync(source: "sleep" | "file" | "pad-nights" = "sleep") {
    loading(true);
    try {
      if (source === "file") {
        const pick = await Picker.getDocumentAsync({ copyToCacheDirectory: true });
        if (pick.canceled) return;
        const f = new File(pick.assets[0].uri);
        try {
          add(JSON.parse(await f.text()));
        } finally {
          f.delete();
        }
      } else {
        await syncMac(source, source === "sleep" ? code : "");
        type("");
        fail(false);
      }
      select(0);
      show(false);
    } catch (e) {
      if (source !== "file") fail(true);
      Alert.alert("Could not load nights", String(e));
    } finally {
      loading(false);
    }
  }
  async function importHealth() {
    loading(true);
    try {
      if (!(await connectHealth()))
        throw Error("MySleep needs access to sleep. Allow it in Health Connect, then try again.");
      const counts = new Map<string, number>();
      for (const n of await readHealthNow())
        for (const s of [n, ...(n.naps ?? [])])
          counts.set(source(s, 0), (counts.get(source(s, 0)) ?? 0) + 1);
      note(
        counts.size
          ? "Read " +
              [...counts]
                .map(([app, c]) => `${c} sleep session${c === 1 ? "" : "s"} from ${app}`)
                .join(", ")
          : "No new sleep sessions in Health Connect.",
      );
      select(0);
    } catch (e) {
      Alert.alert("Could not read Health Connect", e instanceof Error ? e.message : String(e));
    } finally {
      loading(false);
    }
  }
  async function startPad() {
    setPad({ status: "running", stage: "Contacting your Mac…" });
    try {
      const status = await macRequest("pad-sync", code);
      type("");
      setPad(status);
    } catch (e) {
      fail(true);
      setPad({ status: "error", stage: String(e) });
      Alert.alert("Could not start Sleep Pad sync", String(e));
    }
  }
  async function stopPad() {
    try {
      setPad(await macRequest("pad-cancel"));
    } catch (e) {
      Alert.alert("Could not stop Sleep Pad sync", String(e));
    }
  }
  const loadPadNights = useEffectEvent(() => sync("pad-nights"));
  useEffect(() => {
    if (pad.status !== "running" || !pad.startedAt) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const status: PadStatus = await macRequest("pad-status");
        if (!active) return;
        setPad(status);
        if (status.status === "complete") await loadPadNights();
        if (status.status === "error")
          Alert.alert("Sleep Pad sync failed", status.stage || "Existing nights are unchanged.");
      } catch (e) {
        if (active) setPad({ status: "error", stage: String(e) });
      }
    }, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pad]);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#07142b" }}>
      <View style={{ paddingHorizontal: 17, paddingVertical: 8 }}>
        <Row>
          <View style={css.brand}>
            <Image source={require("../assets/moon.png")} style={css.logo} accessible={false} />
            <T size={23} bold>
              MySleep
            </T>
          </View>
          <B label={sample ? "Demo · Connect" : "Data & goal"} press={() => show(!settings)} />
        </Row>
      </View>
      <ScrollView
        ref={page}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 14, padding: 16, paddingTop: 6 }}
      >
        {settings && (
          <Card>
            {direct !== null && (
              <>
                <T size={18} bold>
                  Withings on this phone
                </T>
                <T color={blue}>Direct sync · {new Date(direct).toLocaleString()}</T>
              </>
            )}
            <T size={18} bold>
              Withings on your Mac
            </T>
            {synced !== null && (
              <T color={blue}>
                Synced with Mac{synced ? ` · ${new Date(synced).toLocaleString()}` : ""}
              </T>
            )}
            {synced !== null && (
              <Row>
                <T>Automatic Mac sync</T>
                <Switch
                  accessibilityLabel="Automatic Mac sync"
                  value={autoMac}
                  onValueChange={toggleMac}
                />
              </Row>
            )}
            {!!problem && synced !== null && <T color={muted}>Automatic sync failed: {problem}</T>}
            {(synced === null || failed) && (
              <>
                <T color={muted}>
                  Connect Withings in MySleep on your Mac. Enable phone sync there and enter the
                  code once. Keep Tailscale connected to sync.
                </T>
                <TextInput
                  value={code}
                  onChangeText={type}
                  placeholder="Pairing code"
                  placeholderTextColor={muted}
                  keyboardType="number-pad"
                  style={{
                    fontFamily: "Ubuntu_400Regular",
                    color: white,
                    padding: 12,
                    backgroundColor: "#07142b",
                    borderRadius: 12,
                  }}
                />
              </>
            )}
            {busy ? (
              <T>Loading nights…</T>
            ) : (
              <>
                <B
                  label={synced === null ? "Sync from Mac" : "Sync Again"}
                  on
                  disabled={pad.status === "running"}
                  press={() => {
                    if (synced === null) return void sync();
                    Alert.alert("Sync Again", "Choose a source", [
                      { text: "Cancel", style: "cancel" },
                      { text: "Sync Sleep Pad", onPress: () => void startPad() },
                      { text: "Sync from Mac", onPress: () => void sync() },
                    ]);
                  }}
                />
                <B
                  label="Import sleep JSON"
                  disabled={pad.status === "running"}
                  press={() => sync("file")}
                />
                {synced === null && (
                  <B
                    label={pad.status === "running" ? "Syncing Sleep Pad…" : "Sync Sleep Pad"}
                    disabled={pad.status === "running"}
                    press={() => void startPad()}
                  />
                )}
                {pad.status === "running" && pad.cancellable && (
                  <B label="Stop Sleep Pad sync" press={() => void stopPad()} />
                )}
                {pad.status === "running" && <T color={blue}>{pad.stage}</T>}
                {pad.status === "idle" && !!pad.stage && <T color={muted}>{pad.stage}</T>}
                {pad.status === "error" && <T color={colors[0]}>{pad.stage}</T>}
              </>
            )}
            <T size={18} bold>
              Health Connect on this phone
            </T>
            {health === null ? (
              <T color={muted}>
                Import sleep that RingConn and other apps save to Health Connect, with heart rate
                and breathing when they record it. Works without the Mac.
              </T>
            ) : (
              <T color={blue}>Read Health Connect · {new Date(health).toLocaleString()}</T>
            )}
            {!!healthNote && <T color={muted}>{healthNote}</T>}
            {!!healthProblem && health !== null && (
              <T color={muted}>Automatic read failed: {healthProblem}</T>
            )}
            <B
              label={health === null ? "Import from Health Connect" : "Read Health Connect again"}
              on={health === null}
              disabled={busy || pad.status === "running"}
              press={() => void importHealth()}
            />
            {health !== null && (
              <B label="Health Connect access" press={() => openHealthSettings()} />
            )}
            <T size={18} bold>
              Phone estimate
            </T>
            <Row>
              <T>Estimate missing nights</T>
              <Switch
                accessibilityLabel="Estimate missing nights from phone use"
                value={phone}
                onValueChange={togglePhone}
              />
            </Row>
            <T color={muted}>
              When nothing else records a night, MySleep uses the time between putting your phone
              down and next unlocking it. It reads screen and lock times, not which apps you use.
            </T>
            {phone && !phoneAccess && (
              <>
                <T color={colors[0]}>Turn on Usage access for MySleep to start.</T>
                <B label="Open Usage access" on press={openUsageSettings} />
              </>
            )}
            <T size={18} bold>
              Add sleep
            </T>
            <Row>
              <B
                label="−"
                accessibilityLabel="Shorter minimum lock time"
                disabled={minLock <= shortestLock}
                press={() => setMinLock(Math.max(shortestLock, minLock - 5))}
              />
              <T>At least {duration(minLock)}</T>
              <B
                label="+"
                accessibilityLabel="Longer minimum lock time"
                disabled={minLock >= 180}
                press={() => setMinLock(Math.min(180, minLock + 5))}
              />
            </Row>
            <T color={muted}>
              The shortest time your phone was locked to offer when you add a nap or sleep.
            </T>
            <T size={18} bold>
              Goal
            </T>
            <Row>
              <B label="−" press={() => setGoal(Math.max(240, goal - 15))} />
              <T>Goal {duration(goal)}</T>
              <B label="+" press={() => setGoal(Math.min(720, goal + 15))} />
            </Row>
            {!sample && (
              <B
                label="Clear phone data"
                disabled={busy || pad.status === "running"}
                press={() =>
                  Alert.alert("Remove saved nights and unpair?", undefined, [
                    { text: "Cancel" },
                    {
                      text: "Clear",
                      onPress: () => {
                        clear();
                        note("");
                        fail(false);
                        type("");
                        setPad({ status: "idle", stage: "" });
                        select(0);
                        void SecureStore.deleteItemAsync("mac");
                      },
                    },
                  ])
                }
              />
            )}
          </Card>
        )}
        {sample && <T color={colors[0]}>Sample data · No mat connected</T>}
        {trend ? (
          <>
            <Row>
              <T size={25} bold>
                Trends
              </T>
              <View style={{ flexDirection: "row", gap: 6, marginLeft: "auto" }}>
                {[7, 30, 90].map((d) => (
                  <B key={d} label={d + "d"} on={days === d} press={() => range(d)} />
                ))}
              </View>
            </Row>
            <T color={muted}>
              {recent.length
                ? `${recent.length} nights · ${date(recent[0])} – ${date(recent[recent.length - 1])}`
                : "No recorded nights yet. Phone estimates aren’t counted here."}
            </T>
            <Card>
              <T bold size={17}>
                By wake-up day
              </T>
              {groups.map((g) => (
                <Row key={g.name}>
                  <T>
                    {g.name} ({g.count})
                  </T>
                  <T>
                    {g.total} · {g.eff}
                  </T>
                </Row>
              ))}
              <Guidance guide={sleepGuide} />
              <T size={12} color={muted}>
                U.S. adult guidance for age 26. Typical values describe adult averages and ranges.
              </T>
            </Card>
            <T size={12} color={muted}>
              Hold a chart and drag to see each night.
            </T>
            {metrics.map((m) => (
              <Card key={m.name}>
                <T bold size={17}>
                  {m.name}
                </T>
                <T size={26} color={m.color} bold>
                  {m.value}
                </T>
                <T color={muted}>{m.note}</T>
                <Guidance guide={m.guide} />
                <Graph
                  key={days + "-" + recent[recent.length - 1].start}
                  data={m.data}
                  color={m.color}
                  inspection={{ recent, data: m.data, unit: m.unit }}
                />
                <T color={muted}>{m.unit}</T>
              </Card>
            ))}
          </>
        ) : (
          <>
            <NightPicker nights={nights} index={idx} select={select} goal={goal} />
            <NightView
              original={ordered[idx]}
              key={JSON.stringify([raw[idx].start, approvedIndex(raw[idx], approvals)])}
              ns={nights.slice(idx)}
              goal={goal}
            >
              <AddSleep
                shown={idx ? wakeDay(nights[idx]) : new Date()}
                recorded={sample ? [] : ordered}
                added={(start) => {
                  setJump(start);
                  // The day's recordings, including the new one, are listed at the top.
                  page.current?.scrollTo({ y: 0 });
                }}
              />
            </NightView>
          </>
        )}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: 8, padding: 12 }}>
        {["Last Night", "Trends"].map((l, j) => (
          <View key={l} style={{ flex: 1 }}>
            <B
              label={l}
              on={!!j === trend}
              press={() => {
                if (!!j !== trend) router.replace(j ? "/trends" : "/");
              }}
            />
          </View>
        ))}
      </View>
    </SafeAreaView>
  );
}
const css = StyleSheet.create({
  brand: { flexDirection: "row", alignItems: "center", gap: 6 },
  logo: { width: 40, height: 40, borderRadius: 10 },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#1d365c",
    backgroundColor: "#0e2242",
    padding: 18,
    gap: 13,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    flexWrap: "wrap",
  },
  btn: {
    paddingHorizontal: 16,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#182f54",
    borderRadius: 14,
  },
  switch: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    padding: 5,
    borderWidth: 1,
    borderColor: "#20395b",
    borderRadius: 15,
    backgroundColor: "#0a1b37",
  },
  step: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
  },
  trigger: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    minHeight: 44,
    borderRadius: 11,
  },
  recordings: {
    gap: 4,
    padding: 5,
    borderWidth: 1,
    borderColor: "#20395b",
    borderRadius: 15,
    backgroundColor: "#0a1b37",
  },
  guidance: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 9,
    backgroundColor: "#182f52",
    borderRadius: 10,
  },
  recordingHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignContent: "center",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    minHeight: 44,
    columnGap: 8,
  },
  approve: { minHeight: 44, justifyContent: "center", borderRadius: 8 },
  recording: { gap: 2, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 11 },
  pressed: { backgroundColor: "#224371" },
  selected: { backgroundColor: "#2d60cb" },
  disabled: { opacity: 0.32 },
  overlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "#010918b3",
  },
  sheetOverlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#010918b3" },
  sheet: {
    // On a small screen the list shrinks so the rest stays visible.
    flexShrink: 1,
    gap: 12,
    padding: 16,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: "#34547e",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: "#0e2343",
  },
  blocks: {
    // Four and a half rows, so a longer list shows that it scrolls.
    maxHeight: 250,
    minHeight: 64,
    flexGrow: 0,
    flexShrink: 1,
    borderWidth: 1,
    borderColor: "#20395b",
    borderRadius: 15,
    backgroundColor: "#0a1b37",
  },
  block: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 52,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 11,
  },
  time: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#182f54",
    borderRadius: 12,
  },
  timeStep: {
    width: 44,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  calendar: {
    width: "100%",
    maxWidth: 360,
    gap: 3,
    padding: 14,
    borderWidth: 1,
    borderColor: "#34547e",
    borderRadius: 18,
    backgroundColor: "#0e2343",
  },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  weekNight: { flex: 1, alignItems: "center", gap: 2, paddingVertical: 10, borderRadius: 10 },
  week: { flexDirection: "row", gap: 3 },
  weekday: { flex: 1, alignItems: "center", paddingVertical: 5 },
  selectedDay: { borderWidth: 2, borderColor: white },
  sleepBar: {
    position: "absolute",
    left: 7,
    right: 7,
    bottom: 6,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#243e65",
    overflow: "hidden",
  },
  calendarFoot: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: "#20395b",
  },
  calendarKey: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 4, marginTop: 4 },
  day: {
    flex: 1,
    height: 46,
    paddingBottom: 8,
    borderWidth: 2,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
});
