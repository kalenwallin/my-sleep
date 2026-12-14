import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { PadJob, explain } from "../web/pad";

function fakeProcess() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    killed: false,
    kill() {
      this.killed = true;
      return true;
    },
  });
}

test("manual pad job reports progress, imports, and can run again", () => {
  const child = fakeProcess();
  const job = new PadJob(() => child);
  const started = job.start();
  expect(started.status).toBe("running");
  expect(started.stage).toContain("Starting");
  expect(() => job.start()).toThrow("already running");

  child.stdout.write("Waiting for the Sleep ");
  child.stdout.write("Pad advertisement\n");
  expect(job.status().stage).toContain("Power cycle");
  child.stdout.write(
    "Connected; sending identification request\nAnswering association challenge\n",
  );
  expect(job.status().stage).toContain("Authenticating");
  child.stdout.write(
    "Authenticated; bootloader=6 firmware=6201\nRequesting up to 1000 intervals\n",
  );
  child.stdout.write("Received 50 interval responses\n");
  expect(job.status().stage).toBe("Received 50 interval responses");
  child.stdout.write("Imported capture; MySleep now has 2 nights\n");
  child.emit("close", 0);

  expect(job.status().status).toBe("complete");
  expect(job.status().stage).toBe("Sleep data imported.");
  expect(job.status().finishedAt).toBeNumber();
  expect(job.start().status).toBe("running");
});

test("a full transfer batch warns that newer minutes may be missing", () => {
  const child = fakeProcess();
  const job = new PadJob(() => child);
  job.start();
  child.stdout.write("Connected; sending identification request\n");
  child.stdout.write(
    "Warning: the pad's reply hit the 1500-interval limit; newer sleep may be missing.\n",
  );
  child.stdout.write("Imported capture; MySleep now has 2 nights\n");
  child.emit("close", 0);
  expect(job.status().status).toBe("complete");
  expect(job.status().stage).toContain("some minutes may be missing");
});

test("failed jobs report an error without raw details", () => {
  const child = fakeProcess();
  const job = new PadJob(() => child);
  job.start();
  child.stderr.write("Private diagnostic\n");
  expect(job.status().stage).not.toContain("Private diagnostic");
  child.emit("close", 1);
  expect(job.status().status).toBe("error");
  expect(job.status().stage).toContain("Bluetooth");
});

test("a sync can be stopped while waiting for the power cycle", () => {
  const child = fakeProcess();
  const next = fakeProcess();
  const children = [child, next];
  const job = new PadJob(() => children.shift()!);
  expect(job.start().cancellable).toBe(true);
  child.stdout.write("Waiting for the Sleep Pad advertisement; power cycle it now\n");
  expect(job.status().cancellable).toBe(true);

  expect(job.cancel()).toBe(true);
  expect(child.killed).toBe(true);
  expect(job.status()).toMatchObject({
    status: "idle",
    stage: "Sleep Pad sync stopped.",
    cancellable: false,
  });
  // The stopped process exiting later must not turn the stop into a failure.
  child.emit("close", null, "SIGTERM");
  expect(job.status().status).toBe("idle");
  expect(job.cancel()).toBe(false);
  expect(job.start().status).toBe("running");
});

test("a sync cannot be stopped once the pad connects", () => {
  const child = fakeProcess();
  const job = new PadJob(() => child);
  job.start();
  child.stdout.write("Connected; sending identification request\n");
  expect(job.status().cancellable).toBe(false);
  expect(job.cancel()).toBe(false);
  expect(child.killed).toBe(false);
  expect(job.status().status).toBe("running");
  // Shutting down the server still stops the script.
  job.close();
  expect(child.killed).toBe(true);
});

test("a failed launch cannot overwrite a subsequent job on close", () => {
  const first = fakeProcess();
  const next = fakeProcess();
  const children = [first, next];
  const job = new PadJob(() => children.shift()!);
  job.start();
  first.emit("error", Error("launch failed"));
  expect(job.status().status).toBe("error");
  job.start();
  first.emit("close", -1);
  expect(job.status().status).toBe("running");
});

test("failures explain the likely cause without exposing raw details", async () => {
  expect(explain(["No module named 'bleak'"], false)).toContain("Bleak");
  expect(explain(["Bluetooth device is turned off"], false)).toContain("Bluetooth is off");
  expect(
    explain(["Bluetooth access is denied by the user for the current application."], false),
  ).toContain("Privacy & Security");
  expect(explain(["The Sleep Pad did not advertise in time"], false)).toContain("10 minutes");
  expect(explain(["Mutual authentication failed"], true)).toContain("pairing key");
  expect(explain(["The capture contained no sleep sessions"], true)).toContain("no sleep");
  expect(explain(["<urlopen error [Errno 61] Connection refused>"], true)).toContain("import");
  expect(explain([""], false)).toContain("connect");
  expect(explain([""], true)).toContain("stopped responding");
  expect(explain(["Private diagnostic"], true)).toContain("Check Sleep Pad setup");

  const child = fakeProcess();
  const job = new PadJob(() => child);
  job.start();
  child.stdout.write("Stopped: No module named 'bleak'\n");
  await new Promise((resolve) => setImmediate(resolve));
  child.emit("close", 1);
  expect(job.status().stage).toContain("Bleak");
  expect(job.status().stage).not.toContain("No module");
});
