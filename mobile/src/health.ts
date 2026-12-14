import {
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  openHealthConnectSettings,
  readRecords,
  requestPermission,
  SdkAvailabilityStatus,
  type RecordType,
} from "react-native-health-connect";
import { normalize, tag, type Night, type Segment } from "./sleep";

const types = ["SleepSession", "HeartRate", "RespiratoryRate"] as const;

/** Sources named after the app that wrote the sleep session to Health Connect. */
const apps: Record<string, string> = {
  "com.gdjztech.ringconn": "RingConn",
  "com.withings.wiscale2": "Withings via Health Connect",
  "com.sec.android.app.shealth": "Samsung Health",
};

/**
 * Health Connect stage types as MySleep states: 0 awake, 1 light, 2 deep, 3 REM,
 * 5 asleep without a stage, 15 out of bed. Unknown stages stay unscored.
 */
const states: Record<number, number> = { 1: 0, 2: 5, 3: 15, 4: 1, 5: 2, 6: 3, 7: 0 };

async function ready() {
  const status = await getSdkStatus();
  if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED)
    throw Error("Update Health Connect from the Play Store, then try again.");
  if (status !== SdkAvailabilityStatus.SDK_AVAILABLE || !(await initialize()))
    throw Error("Health Connect isn't available on this phone.");
}

const reads = (granted: { accessType: string; recordType: string }[], type: RecordType) =>
  granted.some((p) => p.accessType === "read" && p.recordType === type);

/**
 * Ask for sleep, heart rate, breathing and history access, unless all three record types
 * are already allowed. Returns whether sleep can be read.
 */
export async function connectHealth() {
  await ready();
  const current = await getGrantedPermissions();
  if (types.every((t) => reads(current, t))) return true;
  const granted = await requestPermission([
    ...types.map((recordType) => ({ accessType: "read" as const, recordType })),
    { accessType: "read", recordType: "ReadHealthDataHistory" },
  ]);
  return reads(granted, "SleepSession");
}

/** Opens Health Connect, where people review or change what MySleep may read. */
export const openHealthSettings = () => openHealthConnectSettings();

async function all<T extends RecordType>(type: T, startTime: string, endTime: string, app = "") {
  const records = [];
  let pageToken: string | undefined;
  do {
    const page = await readRecords(type, {
      timeRangeFilter: { operator: "between", startTime, endTime },
      ...(app ? { dataOriginFilter: [app] } : {}),
      pageSize: 1000,
      pageToken,
    });
    records.push(...page.records);
    pageToken = page.pageToken;
  } while (pageToken);
  return records;
}

const seconds = (iso: string) => Math.round(Date.parse(iso) / 1000);

/**
 * Read sleep sessions that end after `since` (unix seconds), with the heart rate and
 * breathing the same app wrote during each one. Sessions from each app become nights
 * labeled with that app.
 */
export async function readHealth(since: number) {
  await ready();
  const permissions = await getGrantedPermissions();
  const can = (t: RecordType) => reads(permissions, t);
  if (!can("SleepSession")) throw Error("Allow MySleep to read sleep in Health Connect.");
  const now = new Date().toISOString();
  const sessions = await all("SleepSession", new Date(since * 1000).toISOString(), now);
  const byApp = new Map<string, Segment[]>();
  for (const session of sessions) {
    const app = session.metadata?.dataOrigin ?? "";
    // Some apps write sessions without stages. Those count as sleep throughout.
    const segments: Segment[] = (
      session.stages?.length
        ? session.stages
        : [{ startTime: session.startTime, endTime: session.endTime, stage: 2 }]
    )
      .map((s) => ({
        startdate: seconds(s.startTime),
        enddate: seconds(s.endTime),
        state: states[s.stage] ?? -1,
      }))
      .filter((s) => s.state >= 0 && s.enddate > s.startdate && s.enddate - s.startdate <= 86400);
    if (!segments.length) continue;
    const [hr, rr] = await Promise.all([
      can("HeartRate") ? all("HeartRate", session.startTime, session.endTime, app) : [],
      can("RespiratoryRate") ? all("RespiratoryRate", session.startTime, session.endTime, app) : [],
    ]);
    const readings = [
      ...hr.flatMap((r) =>
        r.samples.map((s) => ({ key: "hr" as const, t: seconds(s.time), v: s.beatsPerMinute })),
      ),
      ...rr.map((r) => ({ key: "rr" as const, t: seconds(r.time), v: r.rate })),
    ];
    // Each reading goes with the stage it falls in, the way Withings intervals carry theirs.
    for (const { key, t, v } of readings) {
      const segment = segments.find((s) => s.startdate <= t && t < s.enddate);
      if (segment) (segment[key] ??= {})[t] = v;
    }
    byApp.set(app, [...(byApp.get(app) ?? []), ...segments]);
  }
  const nights: Night[] = [];
  for (const [app, segments] of byApp) {
    try {
      nights.push(...tag(normalize(segments), apps[app] ?? "Health Connect"));
    } catch {
      // A source with only awake or out-of-bed time has no nights to add.
    }
  }
  return nights;
}
