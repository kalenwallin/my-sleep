import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { PadJob } from "../web/pad";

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

test("failed and cancelled jobs preserve existing status semantics", () => {
  const child = fakeProcess();
  const job = new PadJob(() => child);
  job.start();
  child.stderr.write("Private diagnostic\n");
  expect(job.status().stage).not.toContain("Private diagnostic");
  child.emit("close", 1);
  expect(job.status().status).toBe("error");
  expect(job.status().stage).toContain("Bluetooth");

  const other = fakeProcess();
  const second = new PadJob(() => other);
  second.start();
  expect(second.cancel()).toBe(true);
  other.emit("close", null, "SIGTERM");
  expect(second.status().stage).toContain("cancelled");
  expect(second.status().status).toBe("error");
  expect(second.cancel()).toBe(false);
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
