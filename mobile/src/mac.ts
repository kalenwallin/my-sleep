import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { cleanSettings, type Night, type Settings } from "./sleep";

/** Saved nights, settings and last Mac sync time, shared by the app and its background check. */
export const store = new File(Paths.document, "sleep.json");
export const host = process.env.EXPO_PUBLIC_MY_SLEEP_URL;

export async function macRequest(path: string, code = "", send?: object) {
  if (!host) throw Error("No Mac URL configured for this build.");
  const auth = code.trim() || (await SecureStore.getItemAsync("mac"));
  if (!auth) throw Error("Enter the pairing code shown on your Mac.");
  const res = await fetch(host + "/" + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + auth,
      ...(send ? { "Content-Type": "application/json" } : {}),
    },
    ...(send ? { body: JSON.stringify(send) } : {}),
  });
  if (res.status === 403) throw Error("Check the pairing code on your Mac.");
  if (!res.ok) throw Error("Could not complete the request on your Mac.");
  const { token, ...body } = await res.json();
  if (token) await SecureStore.setItemAsync("mac", token);
  return body;
}

/** What the phone sends the Mac on each sync. */
export type Outgoing = {
  /** Nights the Mac may not have yet, from Health Connect or a file. */
  nights: Night[];
  settings: Settings;
};

/**
 * Settings and unsent nights from the saved file. Builds before two-way sync saved the goal,
 * edits and approvals unstamped and never sent the Mac anything, so they send every night once.
 */
export function savedSync(v: {
  nights?: Night[];
  pending?: Night[];
  settings?: unknown;
  goal?: number;
  edits?: unknown;
  approvals?: unknown;
}): Outgoing {
  return {
    nights: v.pending ?? v.nights ?? [],
    settings: cleanSettings(v.settings ?? { goal: v.goal, edits: v.edits, approvals: v.approvals }),
  };
}

/**
 * Send the Mac this phone's unsent nights and settings. Returns every night the Mac has, plus
 * the settings merged across devices. A Mac running an older MySleep ignores what was sent and
 * returns no settings, so the caller keeps the nights to send again.
 */
export async function exchange(path: "sleep" | "pad-nights", out: Outgoing, code = "") {
  const body = await macRequest(path, code, out);
  return {
    nights: body.nights as unknown,
    settings: body.settings === undefined ? undefined : cleanSettings(body.settings),
  };
}
