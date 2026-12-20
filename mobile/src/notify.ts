import * as BackgroundTask from "expo-background-task";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { macRequest, store } from "./mac";
import {
  duration,
  approvedNights,
  editedNights,
  merge,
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

/** The newest wake time among these nights, or 0 when there are none. */
const newest = (ns: Night[]) => Math.max(0, ...ns.map(wake));

/**
 * Pull the Mac's nights into the saved file. Returns the night to announce when a recording
 * newer than everything saved before arrived. The first sync on a phone announces nothing.
 */
export async function checkForNewNight() {
  if (!store.exists) return;
  const snapshot = await store.text();
  const saved = JSON.parse(snapshot);
  // Unpaired phones and demo data have nothing to pull.
  if (saved.synced == null || !saved.nights.length) return;
  const before = parse(saved.nights);
  const { nights: data } = await macRequest("pad-nights");
  // A foreground edit or sync during the request takes precedence.
  if (!store.exists || store.textSync() !== snapshot) return;
  const nights = merge([...before, ...parse(data)]);
  store.write(JSON.stringify({ ...saved, nights, synced: Date.now() }));
  if (newest(nights) <= newest(before)) return;
  const { s, score } = report(
    editedNights(approvedNights(nights, saved.approvals ?? {}), saved.edits ?? {}),
    saved.goal,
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
  try {
    await checkForNewNight();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Ask for notification permission and start the periodic check once the phone is paired. */
export async function enableNotifications() {
  await Notifications.setNotificationChannelAsync(channel, {
    name: "New sleep reports",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted && !(await Notifications.requestPermissionsAsync()).granted) return;
  if (!(await TaskManager.isTaskRegisteredAsync(task)))
    await BackgroundTask.registerTaskAsync(task, { minimumInterval: 15 });
}
