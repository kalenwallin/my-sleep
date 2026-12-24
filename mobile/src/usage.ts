import { File, Paths } from "expo-file-system";
import phone from "../modules/phone-usage";
import {
  day,
  merge,
  mergeLocks,
  parse,
  phoneLocks,
  phoneNights,
  wake,
  type Lock,
  type Night,
} from "./sleep";

/**
 * Estimates wait here until the app folds them into its saved nights. Android keeps usage
 * events for only a few days, and the background check must not write the app's own file.
 */
const file = new File(Paths.document, "estimates.json");

export const usageAccess = () => phone?.hasAccess() ?? false;
export const openUsageSettings = () => phone?.openSettings();

/** Estimate recent nights from phone use, keeping those from the last 60 days on disk. */
export async function readEstimates(): Promise<Night[]> {
  if (!phone || !usageAccess()) return [];
  const now = Date.now();
  const found = phoneNights(await phone.events(now - 10 * day * 1000));
  let before = "",
    saved: Night[] = [];
  try {
    if (file.exists) {
      before = file.textSync();
      saved = parse(JSON.parse(before));
    }
  } catch {
    // A damaged file is replaced below.
  }
  const nights = merge([...saved, ...found]).filter((n) => wake(n) > now / 1000 - 60 * day);
  const text = JSON.stringify(nights);
  if (nights.length && text !== before) file.write(text);
  return nights;
}
/** Lock times to add sleep from, kept because Android drops its events after a few days. */
const lockFile = new File(Paths.document, "locks.json");
/** The shortest lock time worth keeping, in minutes, and so the lowest limit you can choose. */
export const shortestLock = 5;

/** Read recent lock times, keeping those from the last 60 days on disk. */
export async function readLocks(): Promise<Lock[]> {
  let before = "",
    saved: Lock[] = [];
  try {
    if (lockFile.exists) {
      before = lockFile.textSync();
      saved = JSON.parse(before);
    }
  } catch {
    // A damaged file is replaced below.
  }
  if (!phone || !usageAccess()) return saved;
  const now = Date.now();
  const found = phoneLocks(await phone.events(now - 10 * day * 1000)).filter(
    (l) => l.to - l.from >= shortestLock * 60,
  );
  const locks = mergeLocks(saved, found, now / 1000 - 60 * day);
  const text = JSON.stringify(locks);
  if (locks.length && text !== before) lockFile.write(text);
  return locks;
}
export function clearPhoneUse() {
  for (const f of [file, lockFile]) if (f.exists) f.delete();
}
