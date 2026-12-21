import { Directory, File, Paths } from "expo-file-system";
import { merge, parse, tag, type Night } from "./sleep";

const dir = new Directory(Paths.document, "withings");

export function incoming() {
  if (!dir.exists) return [];
  return dir
    .list()
    .filter((f): f is File => f instanceof File && f.name.endsWith(".json"))
    .sort((a, b) => (a.modificationTime ?? 0) - (b.modificationTime ?? 0));
}

export function directSync(nights: Night[], pending: Night[], files: File[]) {
  const arrived = files.flatMap((f) => tag(parse(JSON.parse(f.textSync())), "Withings Android"));
  return {
    nights: merge([...nights, ...arrived]),
    pending: merge([...pending, ...arrived]),
    direct: files.at(-1)?.modificationTime ?? Date.now(),
  };
}
