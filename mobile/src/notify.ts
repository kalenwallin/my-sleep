import * as BackgroundTask from "expo-background-task";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { directSync, incoming } from "./inbox";
import { readEstimates, readLocks } from "./usage";
import { exchange, savedSync, store } from "./mac";
import {
  duration,
  approvedNights,
  editedNights,
  isEstimate,
  merge,
  mergeSettings,
  parse,
  report,
  wake,
  type Night,
} from "./sleep";

// Loaded from the bundle entry so the task exists when Android starts the app headless.
const task = "mysleep-new-night";
const channel = "new-sleep";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

const recorded = (ns: Night[]) => ns.filter((n) => !isEstimate(n));
/** The newest wake time among these recordings, or 0 when there are none. */
const newest = (ns: Night[]) => Math.max(0, ...recorded(ns).map(wake));

/** Save lock times and estimates before Android drops the events. The app reads them later. */
async function keepPhoneUse() {
  await readLocks();
  if (store.exists && JSON.parse(await store.text()).phone) await readEstimates();
}

/**
 * Pull the Mac's nights into the saved file. Returns the night to announce when a recording
 * newer than everything saved before arrived. The first sync on a phone announces nothing.
 */
export async function checkForNewNight() {
  if (!store.exists) return;
  const snapshot = await store.text();
  const saved = JSON.parse(snapshot);
  const before: Night[] = saved.nights.length ? parse(saved.nights) : [];
  const out = savedSync(saved);
  const files = incoming();
  let nights: Night[];
  let settings = out.settings;
  if (files.length) {
    // Keep the inbox until the foreground state has also caught up.
    const next = directSync(before, out.nights, files);
    if (next.direct <= (saved.direct ?? 0)) return;
    nights = next.nights;
    store.write(JSON.stringify({ ...saved, ...next }));
  } else {
    if (saved.autoMac === false || saved.synced == null || !recorded(before).length)
      return;
    const { nights: data, settings: shared } = await exchange("pad-nights", out);
    if (!store.exists || store.textSync() !== snapshot) return;
    nights = merge([...before, ...parse(data)]);
    if (shared) settings = mergeSettings(shared, settings);
    store.write(
      JSON.stringify({
        ...saved,
        nights,
        settings,
        pending: shared ? [] : out.nights,
        synced: Date.now(),
      }),
    );
  }
  if (newest(nights) <= newest(before)) return;
  const { s, score } = report(
    editedNights(approvedNights(recorded(nights), settings.approvals), settings.edits),
    settings.goal,
  );
  await Notifications.scheduleNotificationAsync({
    content: {
      title: "Your sleep report is ready",
      body: `${duration(s.total)} asleep · sleep score ${score}`,
    },
    trigger: { channelId: channel },
  });
}

TaskManager.defineTask(task, async () => {
  // Phone use that can't be read shouldn't stop the check, which needs the network.
  await keepPhoneUse().catch(() => {});
  try {
    await checkForNewNight();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Start the periodic check. Phone use is saved by it without a paired Mac or notifications. */
export async function startChecks() {
  if (!(await TaskManager.isTaskRegisteredAsync(task)))
    await BackgroundTask.registerTaskAsync(task, { minimumInterval: 15 });
}

/** Ask for notification permission and start the periodic check once the phone is paired. */
export async function enableNotifications() {
  await Notifications.setNotificationChannelAsync(channel, {
    name: "New sleep reports",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted && !(await Notifications.requestPermissionsAsync()).granted) return;
  await startChecks();
}
