import { File, Paths } from "expo-file-system";
import phone from "../modules/phone-usage";
import { day, merge, parse, phoneNights, wake, type Night } from "./sleep";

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
export function clearEstimates() {
  if (file.exists) file.delete();
}
