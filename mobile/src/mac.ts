import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";

/** Saved nights, goal and last Mac sync time, shared by the app and its background check. */
export const store = new File(Paths.document, "sleep.json");
export const host = process.env.EXPO_PUBLIC_MY_SLEEP_URL;

export async function macRequest(path: string, code = "") {
  if (!host) throw Error("No Mac URL configured for this build.");
  const auth = code.trim() || (await SecureStore.getItemAsync("mac"));
  if (!auth) throw Error("Enter the pairing code shown on your Mac.");
  const res = await fetch(host + "/" + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + auth },
  });
  if (res.status === 403) throw Error("Check the pairing code on your Mac.");
  if (!res.ok) throw Error("Could not complete the request on your Mac.");
  const { token, ...body } = await res.json();
  if (token) await SecureStore.setItemAsync("mac", token);
  return body;
}
