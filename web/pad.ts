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
};

type PadProcess = Pick<ChildProcess, "stdout" | "stderr" | "once" | "kill" | "killed">;
type Launch = (command: string, args: string[]) => PadProcess;
const script = fileURLToPath(new URL("../scripts/wsm02_sync.py", import.meta.url));
const virtualenv = homedir() + "/.config/mysleep/wsm02-venv/bin/python";
const interpreter =
  process.env.MYSLEEP_WSM02_PYTHON || (existsSync(virtualenv) ? virtualenv : "python3");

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
    };
    this.process = child;
    // Only publish recognized progress messages, never raw diagnostics.
    if (child.stdout)
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (this.process === child) this.progress(line);
      });
    let failure = "Check Sleep Pad setup and Bluetooth on your Mac, then try again.";
    if (child.stderr)
      createInterface({ input: child.stderr }).on("line", (line) => {
        if (line.startsWith("Provide --peer"))
          failure = "Configure the Sleep Pad on your Mac first.";
        if (line === "The capture contained no sleep sessions") failure = line;
      });
    child.once("error", () => {
      if (this.process === child)
        this.finish("error", "Could not run the Sleep Pad script on your Mac.");
    });
    child.once("close", (code) => {
      if (this.process !== child) return;
      this.finish(
        code === 0 ? "complete" : "error",
        code === 0 ? "Sleep data imported." : child.killed ? "Sleep Pad sync cancelled." : failure,
      );
    });
    return this.status();
  }

  cancel() {
    if (!this.process) return false;
    return this.process.kill();
  }

  close() {
    this.cancel();
  }

  private finish(status: PadStatus["status"], stage: string) {
    this.current = { ...this.current, status, stage, finishedAt: Date.now() };
    this.process = undefined;
  }

  private progress(line: string) {
    if (line.includes("Waiting for the Sleep Pad advertisement"))
      this.current.stage = "Power cycle the pad now: unplug for 5 seconds, then plug back in.";
    else if (line.startsWith("Connected;")) this.current.stage = "Connected. Authenticating…";
    else if (line.startsWith("Answering association challenge"))
      this.current.stage = "Authenticating with the pad…";
    else if (line.startsWith("Authenticated;"))
      this.current.stage = "Authenticated. Requesting intervals…";
    else if (/^Requesting up to \d+ intervals$/.test(line)) this.current.stage = line;
    else if (/^Received \d+ interval responses$/.test(line)) this.current.stage = line;
    else if (line.startsWith("Imported capture")) this.current.stage = "Sleep data imported.";
  }
}
