import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useEffect, useState, createContext, useContext, type ReactNode } from "react";
import {
  Image,
  Text,
  View,
  ScrollView,
  Pressable,
  StyleSheet,
  TextInput,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { File, Paths } from "expo-file-system";
import * as Picker from "expo-document-picker";
import * as SecureStore from "expo-secure-store";
import Svg, { Path, Rect, Circle, Line } from "react-native-svg";
import {
  type Night,
  clock,
  wake,
  date,
  demo,
  merge,
  parse,
  report,
  trends,
  colors,
  stages,
  order,
  duration,
  line,
  reading,
  formula,
} from "./sleep";

const blue = "#84baff",
  muted = "#9cb1d2",
  white = "#eef5ff";
const store = new File(Paths.document, "sleep.json");
const host = process.env.EXPO_PUBLIC_MY_SLEEP_URL;
const initial: Night[] = demo();
const State = createContext({ nights: initial, goal: 480, save: (_n: Night[], _g: number) => {} });
export function Provider({ children }: { children: ReactNode }) {
  const [nights, setNights] = useState(initial),
    [goal, setGoal] = useState(480);
  useEffect(() => {
    if (store.exists)
      store
        .text()
        .then((t) => {
          const v = JSON.parse(t);
          setNights(v.nights.length ? parse(v.nights) : initial);
          setGoal(v.goal);
        })
        .catch(() => Alert.alert("Could not open saved nights"));
  }, []);
  function save(ns: Night[], g: number) {
    store.write(JSON.stringify({ nights: ns === initial ? [] : ns, goal: g }));
    setGoal(g);
    setNights(ns);
  }
  return <State.Provider value={{ nights, goal, save }}>{children}</State.Provider>;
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
function B({ label, press, on = false }: { label: string; press: () => void; on?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={press}
      style={[css.btn, on && { backgroundColor: "#285bd2" }]}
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
type Inspection = {
  night: Night;
  format: (minute: Night["minutes"][number]) => string;
};

function Inspectable({ night, format, children }: Inspection & { children: ReactNode }) {
  const length = night.minutes.length;
  const [selected, select] = useState(() => Math.floor(length / 2));
  const [inspecting, setInspecting] = useState(false);
  const index = Math.min(selected, length - 1);
  const label = clock(night.start + index * 60) + " · " + format(night.minutes[index]);
  const [width, resize] = useState(1);
  const seek = (x: number) =>
    select(Math.round(Math.max(0, Math.min(1, x / width)) * (length - 1)));
  // Each chart owns its native gesture, even when the finger moves outside the plot.
  const inspect = usePanGesture({
    minDistance: 0,
    shouldCancelWhenOutside: false,
    runOnJS: true,
    onBegin: (event) => {
      seek(event.x);
      setInspecting(true);
    },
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

function Graph({
  data,
  color,
  inspection,
}: {
  data: number[];
  color: string;
  inspection?: Inspection;
}) {
  if (!data.some(Number.isFinite)) return <T color={muted}>Unavailable</T>;
  const v = data.filter(Number.isFinite);
  const plot = (
    <Svg width="100%" height={90} viewBox="0 0 1000 100" preserveAspectRatio="none">
      {[10, 50, 90].map((y) => (
        <Line key={y} x1="0" x2="1000" y1={y} y2={y} stroke="#264169" />
      ))}
      <Path
        d={line(data)}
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
      {inspection ? <Inspectable {...inspection}>{plot}</Inspectable> : plot}
      <T color={muted} size={12}>
        Range {Math.min(...v).toFixed(1)} – {Math.max(...v).toFixed(1)}
      </T>
    </>
  );
}
function NightView({ ns, goal }: { ns: Night[]; goal: number }) {
  const { s, score, parts, avg, count } = report(ns, goal),
    n = ns[0],
    a = n.minutes;
  const [open, toggle] = useState(false);
  const sample = (value: number | undefined, unit: string) =>
    value == null ? "No reading" : value + " " + unit;
  return (
    <>
      <Card>
        <Row>
          <View style={{ width: 108, height: 108, alignItems: "center", justifyContent: "center" }}>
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
          <View style={{ gap: 5 }}>
            <T color={muted}>Time asleep</T>
            <T size={30} bold>
              {duration(s.total)}
            </T>
            <T size={12}>
              {clock(n.start)} – {clock(wake(n))}
            </T>
            <T color={colors[3]}>{reading(s.efficiency, "%")} efficient</T>
          </View>
        </Row>
        <B label={open ? "Hide calculation" : "How was I scored?"} press={() => toggle(!open)} />
        {open && (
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
      <Card>
        <T size={18} bold>
          Sleep stages
        </T>
        <Inspectable
          night={n}
          format={(m) =>
            [
              stages[m.stage] ?? (m.stage === 15 ? "Out of bed" : "Unclassified"),
              reading(m.hr!, "bpm"),
              reading(m.rr!, "br/min"),
            ].join(" · ")
          }
        >
          <Svg
            width="100%"
            height={126}
            viewBox={"0 0 " + a.length + " 120"}
            preserveAspectRatio="none"
          >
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
        </Inspectable>
        <Row>
          <T color={muted}>{clock(n.start)}</T>
          <T color={muted}>Drag to inspect</T>
          <T color={muted}>{clock(wake(n))}</T>
        </Row>
        {order.map((k) => (
          <Row key={k}>
            <T color={colors[k]}>● {stages[k]}</T>
            <T bold>{duration(s.counts[k])}</T>
          </Row>
        ))}
      </Card>
      {(["hr", "rr"] as const).map((k, i) => (
        <Card key={k}>
          <Row>
            <T bold size={17}>
              {i ? "Respiratory rate" : "Heart rate"}
            </T>
            <T color={blue}>Avg {reading(s[k], i ? "br/min" : "bpm")}</T>
          </Row>
          <Graph
            data={a.map((m) => m[k]!)}
            color={i ? colors[3] : "#ff839f"}
            inspection={{ night: n, format: (m) => sample(m[k], i ? "br/min" : "bpm") }}
          />
          <Row>
            <T color={muted}>{clock(n.start)}</T>
            <T color={muted}>{clock(wake(n))}</T>
          </Row>
        </Card>
      ))}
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
                        m[k] ? "M" + j + " 32v-" + (4 + (28 * m[k]!) / (i ? 255 : 60)) : "",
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
      <Card>
        <T bold size={18}>
          30-day comparison
        </T>
        <T color={muted}>Night / average of {count} prior nights</T>
        {(["total", "efficiency", "hr", "rr", "snore"] as const).map((k, i) => {
          const fmt = (v: number) =>
            i === 0 || i === 4 ? duration(v) : reading(v, ["", "%", "bpm", "br/min"][i]);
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
    </>
  );
}
export default function Screen({ trend = false }: { trend?: boolean }) {
  const { nights, goal, save } = useContext(State);
  const [i, select] = useState(0),
    [days, range] = useState(30),
    [settings, show] = useState(false),
    [code, type] = useState(""),
    [busy, loading] = useState(false);
  const sample = nights === initial,
    idx = Math.min(i, nights.length - 1),
    n = nights[idx];
  const { metrics, groups, recent } = trends(nights, days, goal);
  async function sync(file = false) {
    loading(true);
    try {
      let data;
      if (file) {
        const pick = await Picker.getDocumentAsync({ copyToCacheDirectory: true });
        if (pick.canceled) return;
        const f = new File(pick.assets[0].uri);
        try {
          data = JSON.parse(await f.text());
        } finally {
          f.delete();
        }
      } else {
        if (!host) throw Error("No Mac URL configured for this build.");
        const token = await SecureStore.getItemAsync("mac");
        if (!code && !token) throw Error("Enter the pairing code shown on your Mac.");
        const res = await fetch(host + "/sleep", {
          method: "POST",
          headers: { Authorization: "Bearer " + (code.trim() || token) },
        });
        if (!res.ok) throw Error("Check the pairing code and Withings connection on your Mac.");
        const body = await res.json();
        if (body.token) await SecureStore.setItemAsync("mac", body.token);
        data = body.nights;
        type("");
      }
      save(merge([...(sample ? [] : nights), ...parse(data)]), goal);
      select(0);
      show(false);
    } catch (e) {
      Alert.alert("Could not load nights", String(e));
    } finally {
      loading(false);
    }
  }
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
      <ScrollView contentContainerStyle={{ gap: 14, padding: 16, paddingTop: 6 }}>
        {settings && (
          <Card>
            <T size={18} bold>
              Withings on your Mac
            </T>
            <T color={muted}>
              Connect Withings in MySleep on your Mac. Enable phone sync there and enter the code
              once. Keep Tailscale connected to sync.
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
            {busy ? (
              <T>Loading nights…</T>
            ) : (
              <>
                <B label="Sync from Mac" on press={() => sync()} />
                <B label="Import sleep JSON" press={() => sync(true)} />
              </>
            )}
            <Row>
              <B label="−" press={() => save(nights, Math.max(240, goal - 15))} />
              <T>Goal {duration(goal)}</T>
              <B label="+" press={() => save(nights, Math.min(720, goal + 15))} />
            </Row>
            {!sample && (
              <B
                label="Clear phone data"
                press={() =>
                  Alert.alert("Remove saved nights and unpair?", undefined, [
                    { text: "Cancel" },
                    {
                      text: "Clear",
                      onPress: () => {
                        save(initial, goal);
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
              {[7, 30, 90].map((d) => (
                <B key={d} label={d + "d"} on={days === d} press={() => range(d)} />
              ))}
            </Row>
            <T color={muted}>
              {recent.length} nights · {date(recent[0])} – {date(n)}
            </T>
            {metrics.map((m, j) => (
              <Card key={m.name}>
                <T bold size={17}>
                  {m.name}
                </T>
                <T size={26} color={m.color} bold>
                  {m.value}
                </T>
                <T color={muted}>{m.note}</T>
                <Graph data={m.data} color={m.color} />
                <T color={muted}>
                  {
                    [
                      "Minutes short",
                      "Minutes from midnight",
                      "Percent",
                      "Beats per minute",
                      "Minutes",
                      "Minutes",
                    ][j]
                  }
                </T>
              </Card>
            ))}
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
            </Card>
          </>
        ) : (
          <>
            <Row>
              <B label="‹" press={() => select(Math.min(idx + 1, nights.length - 1))} />
              <T bold size={18}>
                {date(n)}
              </T>
              <B label="›" press={() => select(Math.max(0, idx - 1))} />
            </Row>
            <NightView key={n.start} ns={nights.slice(idx)} goal={goal} />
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
});
