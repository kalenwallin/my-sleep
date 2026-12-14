import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export type PadStatus = {
  status: "idle" | "running" | "complete" | "error";
  stage: string;
  startedAt?: number;
  finishedAt?: number;
  // A sync can be stopped until the pad connects, so a transfer is never cut short.
  cancellable?: boolean;
};

type PadProcess = Pick<ChildProcess, "stdout" | "stderr" | "once" | "kill" | "killed">;
type Launch = (command: string, args: string[]) => PadProcess;
const script = fileURLToPath(new URL("../scripts/wsm02_sync.py", import.meta.url));
const virtualenv = homedir() + "/.config/mysleep/wsm02-venv/bin/python";
const interpreter =
  process.env.MYSLEEP_WSM02_PYTHON || (existsSync(virtualenv) ? virtualenv : "python3");

const generic = "Check Sleep Pad setup and Bluetooth on your Mac, then try again.";
const nearby = "Couldn't connect to the pad. Keep it near your Mac and try again.";
const stalled = "The pad stopped responding during the transfer. Power cycle it and try again.";
const partial =
  "Sleep data imported, but the pad hit the transfer limit, so the latest minutes may be missing. Sync again to fetch the rest.";
// Translate the script's failure details into guidance; raw details are never published.
const reasons: [RegExp, string][] = [
  [
    /No module named '?bleak/,
    "Bleak, the Bluetooth library, is missing on your Mac. Install it in ~/.config/mysleep/wsm02-venv as the README describes, then restart MySleep.",
  ],
  [
    /No module named/,
    "A Python module is missing on your Mac. Reinstall the Sleep Pad environment as the README describes.",
  ],
  [/Provide --peer/, "Configure the Sleep Pad on your Mac first."],
  [/Bluetooth device is turned off/, "Bluetooth is off on your Mac. Turn it on and try again."],
  [
    /Bluetooth access is (denied|restricted)|not authorized/,
    "Your Mac blocked Bluetooth access for MySleep. Allow it in System Settings › Privacy & Security › Bluetooth, then try again.",
  ],
  [
    /Bluetooth is unsupported|Bluetooth state is unknown|Bluetooth system service/,
    "Bluetooth isn't available on your Mac right now. Try again in a moment.",
  ],
  [
    /did not advertise in time/,
    "The pad didn't appear within 10 minutes. Power cycle it after the prompt appears, keep it near your Mac, and try again.",
  ],
  [/Device with address .* was not found/, nearby],
  [
    /Mutual authentication failed|association key must/,
    "The pad rejected the saved pairing key. Check the association key in ~/.config/mysleep/wsm02.json.",
  ],
  [
    /association challenge|omitted device information|WPP error/,
    "The pad refused the request. Power cycle it and try again.",
  ],
  [/Timed out waiting for WPP response/, stalled],
  [/no sleep sessions/i, "The pad sent no sleep sessions from the last 24 hours."],
  [
    /urlopen error|rejected the local import/,
    "The pad's data was captured, but MySleep couldn't import it. Make sure MySleep is running and try again.",
  ],
];

export function explain(details: string[], connected: boolean) {
  for (const [pattern, message] of reasons)
    if (details.some((line) => pattern.test(line))) return message;
  // A bare timeout means the connection or transfer stalled.
  if (details.includes("")) return connected ? stalled : nearby;
  return generic;
}

export class PadJob {
  private process?: PadProcess;
  private current: PadStatus = { status: "idle", stage: "" };

  constructor(private readonly launch: Launch = spawn) {}

  status() {
    return { ...this.current };
  }

  start() {
    if (this.process) throw Error("Sleep Pad sync is already running.");
    const child = this.launch(interpreter, [script]);
    this.current = {
      status: "running",
      stage: "Starting Bluetooth scan…",
      startedAt: Date.now(),
      cancellable: true,
    };
    this.process = child;
    // Only publish recognized progress messages, never raw diagnostics.
    if (child.stdout)
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (this.process === child) this.progress(line);
      });
    const details: string[] = [];
    let connected = false,
      truncated = false;
    const note = (line: string) => {
      if (details.length < 50) details.push(line);
    };
    if (child.stdout)
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (line.startsWith("Connected;")) connected = true;
        if (line.startsWith("Warning: received all")) truncated = true;
        if (line.startsWith("Stopped:")) note(line.slice("Stopped:".length).trim());
      });
    if (child.stderr)
      createInterface({ input: child.stderr }).on("line", (line) => {
        if (line.trim()) note(line);
      });
    child.once("error", () => {
      if (this.process === child)
        this.finish("error", "Could not run the Sleep Pad script on your Mac.");
    });
    child.once("close", (code) => {
      if (this.process !== child) return;
      this.finish(
        code === 0 ? "complete" : "error",
        code === 0
          ? truncated
            ? partial
            : "Sleep data imported."
          : child.killed
            ? "Sleep Pad sync cancelled."
            : explain(details, connected),
      );
    });
    return this.status();
  }

  cancel() {
    if (!this.process || !this.current.cancellable || !this.process.kill()) return false;
    // Detach now so the stopped script's exit isn't reported as a failure.
    this.finish("idle", "Sleep Pad sync stopped.");
    return true;
  }

  close() {
    this.process?.kill();
  }

  private finish(status: PadStatus["status"], stage: string) {
    this.current = { ...this.current, status, stage, finishedAt: Date.now(), cancellable: false };
    this.process = undefined;
  }

  private progress(line: string) {
    if (line.includes("Waiting for the Sleep Pad advertisement"))
      this.current.stage = "Power cycle the pad now: unplug for 5 seconds, then plug back in.";
    else if (line.startsWith("Connected;")) {
      this.current.stage = "Connected. Authenticating…";
      this.current.cancellable = false;
    } else if (line.startsWith("Answering association challenge"))
      this.current.stage = "Authenticating with the pad…";
    else if (line.startsWith("Authenticated;"))
      this.current.stage = "Authenticated. Requesting intervals…";
    else if (/^Requesting up to \d+ intervals$/.test(line)) this.current.stage = line;
    else if (/^Received \d+ interval responses$/.test(line)) this.current.stage = line;
    else if (line.startsWith("Imported capture")) this.current.stage = "Sleep data imported.";
  }
}
