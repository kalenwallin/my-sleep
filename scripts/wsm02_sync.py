#!/usr/bin/env python3
"""Read an owned Withings WSM02 over authenticated BLE and import MySleep nights.

Requires Bleak. The pad currently needs a power cycle before it advertises. No
firmware, account, Wi-Fi, deletion, or acknowledgment commands are sent.
"""

import argparse
import asyncio
import hashlib
import json
import os
import secrets
import struct
import time
import urllib.request
from pathlib import Path

WPP_CHAR = "00000004-0000-5749-5448-494e47530000"
PROBE = bytes.fromhex("010101000a012a0006010100000001")
DEFAULT_CONFIG = Path.home() / ".config" / "mysleep" / "wsm02.json"


def tlv(kind, value):
    return struct.pack(">HH", kind, len(value)) + value


def wpp(command, payload=b""):
    return struct.pack(">BHH", 1, command, len(payload)) + payload


def pstr(value):
    return bytes([len(value)]) + value


def parse_tlvs(payload):
    out = []
    offset = 0
    while offset < len(payload):
        if offset + 4 > len(payload):
            raise ValueError("Truncated TLV")
        kind, length = struct.unpack_from(">HH", payload, offset)
        offset += 4
        if offset + length > len(payload):
            raise ValueError("Truncated TLV value")
        out.append((kind, payload[offset : offset + length]))
        offset += length
    return out


def parse_challenge(value):
    mac_len = value[0]
    mac = value[1 : 1 + mac_len]
    pos = 1 + mac_len
    challenge_len = value[pos]
    challenge = value[pos + 1 : pos + 1 + challenge_len]
    if len(challenge) != challenge_len:
        raise ValueError("Truncated device challenge")
    return mac, challenge


def parse_probe(value):
    vid, pid = struct.unpack_from(">HH", value, 0)
    offset = 4

    def text():
        nonlocal offset
        length = value[offset]
        offset += 1
        result = value[offset : offset + length]
        offset += length
        return result

    def u32():
        nonlocal offset
        result = struct.unpack_from(">I", value, offset)[0]
        offset += 4
        return result

    text()
    text()
    text()
    u32()
    text()
    bootloader = u32()
    firmware = u32()
    u32()
    return {"vid": vid, "pid": pid, "bootloader": bootloader, "firmware": firmware}


def interval_values(frames):
    """Yield the 62-byte interval payloads without persisting raw frames."""
    for raw in frames:
        frame = bytes.fromhex(raw) if isinstance(raw, str) else bytes(raw)
        if len(frame) < 9:
            continue
        version, command, length = struct.unpack_from(">BHH", frame, 0)
        if version != 1 or command != 0x0808 or len(frame) != length + 5:
            raise ValueError("Unexpected interval frame")
        values = parse_tlvs(frame[5:])
        for kind, value in values:
            if kind != 0x0813 or len(value) != 62:
                continue
            yield value


def decode_intervals(frames):
    """HR/RR scaling is validated only by plausibility so far."""
    return sorted(struct.unpack_from(">IHHH", value) for value in interval_values(frames))


def ends_reply(tlvs):
    """The pad closes every 0x0808 reply with an empty 0x0100 TLV."""
    return any(kind == 0x0100 and not value for kind, value in tlvs)


def incomplete(frames, count, finished):
    """Explain why a capture may lack newer intervals, or return None.

    The pad sends one record past the requested count when more remain, and fewer when
    it runs out, so a reply holding more than count records was cut off by the limit.
    """
    if not finished:
        return "the pad stopped before finishing its reply; some sleep may be missing."
    if sum(1 for _ in interval_values(frames)) > count:
        return (
            f"the pad's reply hit the {count}-interval limit; newer sleep may be missing. "
            "Sync again with a larger --count."
        )
    return None


def inspect_intervals(frames):
    """Aggregate every payload, including repeat timestamps, without disclosing readings."""
    timestamps = set()
    offsets = set()
    records = nonzero = 0
    for value in interval_values(frames):
        records += 1
        timestamps.add(value[:4])
        if any(value[10:]):
            nonzero += 1
            offsets.update(i for i in range(10, 62) if value[i])
    return {"records": records, "distinct_timestamps": len(timestamps),
            "nonzero_tails": nonzero, "nonzero_offsets": sorted(offsets)}


def nights_from_rows(rows):
    """Split sessions after >60 empty minutes and emit MySleep's Night JSON shape."""
    sessions = []
    current = []
    for row in rows:
        if row[1] == 15:
            current.append(row)
            continue
        if current and current[-1][1] == 15:
            empty_run = 0
            for previous in reversed(current):
                if previous[1] != 15:
                    break
                empty_run += 1
            if empty_run > 60:
                while current and current[-1][1] == 15:
                    current.pop()
                if current:
                    sessions.append(current)
                current = []
        current.append(row)
    if current:
        while current and current[-1][1] == 15:
            current.pop()
        if current:
            sessions.append(current)
    nights = []
    for session in sessions:
        while session and session[0][1] == 15:
            session.pop(0)
        while session and session[-1][1] == 15:
            session.pop()
        if not session:
            continue
        minutes = []
        for _timestamp, stage, hr10, rr10 in session:
            if stage == 15:
                minutes.append({"stage": -1})
            else:
                minutes.append({"stage": stage, "hr": hr10 / 10, "rr": rr10 / 10})
        if any(1 <= minute["stage"] <= 3 for minute in minutes):
            nights.append({"start": session[0][0], "minutes": minutes})
    return nights


def nights_from_capture(path):
    capture = json.loads(Path(path).read_text())
    return nights_from_rows(decode_intervals(capture["frames"]))


class Reader:
    def __init__(self, kl):
        self.kl = kl
        self.buffer = bytearray()
        self.frames = asyncio.Queue()

    def auth_hash(self, challenge, mac):
        return hashlib.sha1(challenge + mac + self.kl).digest()

    def notify(self, _characteristic, data):
        self.buffer.extend(data)
        while len(self.buffer) >= 5:
            version, command, length = struct.unpack_from(">BHH", self.buffer, 0)
            total = 5 + length
            if version != 1:
                raise ValueError("Unexpected WPP version")
            if len(self.buffer) < total:
                return
            frame = bytes(self.buffer[:total])
            del self.buffer[:total]
            self.frames.put_nowait((command, parse_tlvs(frame[5:]), frame))

    async def read(self, expected, timeout=20):
        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Timed out waiting for WPP response")
            command, tlvs, frame = await asyncio.wait_for(self.frames.get(), remaining)
            if command == 0x0100:
                for kind, value in tlvs:
                    if kind == 0x0110 and len(value) == 6:
                        failed_command, error = struct.unpack(">Hi", value)
                        raise RuntimeError(
                            f"WPP error {error} for command 0x{failed_command:04x}"
                        )
            if command in expected:
                return command, tlvs, frame

    async def request(self, client, command, payload=b"", expected=None, timeout=20):
        await client.write_gatt_char(WPP_CHAR, wpp(command, payload), response=True)
        return await self.read(expected or {command}, timeout)

    async def run(self, device, count, hours):
        from bleak import BleakClient

        async with BleakClient(device, timeout=30) as client:
            await client.start_notify(WPP_CHAR, self.notify)
            print("Connected; sending identification request", flush=True)
            await client.write_gatt_char(WPP_CHAR, PROBE, response=True)
            command, tlvs, _frame = await self.read({0x0101, 0x0128})
            if command != 0x0128:
                raise RuntimeError("The pad did not return the expected association challenge")
            challenge_value = next((v for k, v in tlvs if k == 0x0122), None)
            if challenge_value is None:
                raise RuntimeError("Missing association challenge")
            mac, device_challenge = parse_challenge(challenge_value)
            host_challenge = secrets.token_bytes(16)
            expected_device_answer = self.auth_hash(host_challenge, mac)
            response = tlv(0x0123, pstr(self.auth_hash(device_challenge, mac))) + tlv(
                0x0122, pstr(mac) + pstr(host_challenge)
            )
            print("Answering association challenge", flush=True)
            command, tlvs, _frame = await self.request(
                client, 0x0128, response, expected={0x0101, 0x0128}
            )
            for kind, value in tlvs:
                if kind == 0x0123 and value and not secrets.compare_digest(
                    value[1:], expected_device_answer
                ):
                    raise RuntimeError("Mutual authentication failed")
            while command != 0x0101:
                command, tlvs, _frame = await self.read({0x0101})
            probe_value = next((v for k, v in tlvs if k == 0x0101), None)
            if probe_value is None:
                raise RuntimeError("Authenticated probe omitted device information")
            info = parse_probe(probe_value)
            print(
                f"Authenticated; bootloader={info['bootloader']} firmware={info['firmware']}",
                flush=True,
            )
            await self.request(
                client, 0x0155, tlv(0x0990, struct.pack(">H", 512)), timeout=10
            )
            start = int(time.time()) - hours * 3600
            payload = tlv(0x0808, struct.pack(">IH", start, count))
            print(f"Requesting up to {count} intervals", flush=True)
            await client.write_gatt_char(WPP_CHAR, wpp(0x0808, payload), response=True)
            frames = []
            finished = False
            # Read until the end-of-reply marker. The cap only guards against a pad that
            # never sends one; a full reply is count + 1 records.
            while not finished and len(frames) <= count + 1:
                try:
                    _command, tlvs, frame = await self.read({0x0808}, timeout=30)
                except TimeoutError:
                    if not frames:
                        raise
                    break
                frames.append(frame)
                finished = ends_reply(tlvs)
                if len(frames) == 1 or len(frames) % 50 == 0:
                    print(f"Received {len(frames)} interval responses", flush=True)
            await client.stop_notify(WPP_CHAR)
            return frames, finished


def power_settings(value):
    if not isinstance(value, dict):
        raise ValueError("Power control must be a JSON object")
    off, on = value.get("off"), value.get("on")
    if not isinstance(off, str) or not isinstance(on, str):
        raise ValueError("Power control needs off and on URLs")
    if not off.startswith(("http://", "https://")) or not on.startswith(("http://", "https://")):
        raise ValueError("Power control URLs must use HTTP or HTTPS")
    seconds = value.get("seconds", 5)
    if isinstance(seconds, bool) or not isinstance(seconds, (int, float)) or not 3 <= seconds <= 60:
        raise ValueError("Power-off seconds must be between 3 and 60")
    return off, on, seconds


def power_call(url):
    with urllib.request.urlopen(url, timeout=20) as response:
        response.read(4096)


async def capture(peer, kl, count, hours, wait, power=None):
    from bleak import BleakScanner

    found = asyncio.Event()
    selected = None

    def detected(device, _advertisement):
        nonlocal selected
        if device.address == peer and selected is None:
            selected = device
            found.set()

    scanner = BleakScanner(detection_callback=detected)
    await scanner.start()
    try:
        if power:
            off, on, seconds = power_settings(power)
            print("Turning the Sleep Pad off", flush=True)
            power_call(off)
            await asyncio.sleep(seconds)
            print("Turning the Sleep Pad on", flush=True)
            power_call(on)
        else:
            print("Waiting for the Sleep Pad advertisement; power cycle it now", flush=True)
        try:
            await asyncio.wait_for(found.wait(), timeout=wait)
        except TimeoutError:
            raise TimeoutError("The Sleep Pad did not advertise in time") from None
    finally:
        await scanner.stop()
    return await Reader(kl).run(selected, count, hours)


def write_private(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w") as handle:
        handle.write(text)
    os.chmod(path, 0o600)


def import_nights(url, nights):
    request = urllib.request.Request(
        url,
        data=json.dumps(nights).encode(),
        headers={
            "Content-Type": "application/json",
            "Origin": url.split("/withings/", 1)[0],
            "X-MySleep": "1",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        result = json.loads(response.read())
    if not isinstance(result, list):
        raise RuntimeError("MySleep rejected the local import")
    return len(result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--peer", help="macOS CoreBluetooth UUID for the pad")
    parser.add_argument("--association", type=Path, help='JSON file containing "kl"')
    parser.add_argument(
        "--count",
        type=int,
        help="Most intervals to request (default: one per minute of --hours, plus margin)",
    )
    parser.add_argument("--hours", type=int, default=24)
    parser.add_argument("--wait", type=int, default=600)
    parser.add_argument(
        "--power-cycle",
        action="store_true",
        help="Use the config's power off/on URLs before waiting for BLE",
    )
    parser.add_argument("--output", type=Path, help="Also write a MySleep JSON export")
    parser.add_argument("--inspect", type=Path, nargs="+",
                        help="Summarize unused bytes in saved interval batches offline")
    parser.add_argument("--convert", type=Path, help="Convert an existing raw batch without BLE")
    parser.add_argument("--no-import", action="store_true")
    parser.add_argument(
        "--import-url", default="http://localhost:3014/withings/local-import"
    )
    args = parser.parse_args()
    if args.inspect:
        summary = inspect_intervals(
            frame for path in args.inspect for frame in json.loads(path.read_text())["frames"]
        )
        if not summary["records"]:
            raise SystemExit("No supported interval records found")
        print(json.dumps(summary))
        return
    if args.convert:
        nights = nights_from_capture(args.convert)
        if not nights:
            raise SystemExit("No sleep sessions found")
        if args.output:
            write_private(args.output, json.dumps(nights, indent=2) + "\n")
        if not args.no_import:
            print(f"Imported capture; MySleep now has {import_nights(args.import_url, nights)} nights")
        return

    config = json.loads(args.config.read_text()) if args.config.exists() else {}
    association = args.association or config.get("association")
    kl = config.get("kl")
    if association:
        kl = json.loads(Path(association).read_text())["kl"]
    peer = args.peer or config.get("peer")
    if not peer or not kl:
        raise SystemExit("Provide --peer and --association once to configure the pad")
    if args.count is None:
        args.count = min(65535, args.hours * 60 + 60)
    if not 1 <= args.count <= 65535 or not 1 <= args.hours <= 24 * 365:
        raise SystemExit("Invalid capture range")
    key = kl.encode("ascii")
    if len(key) != 32:
        raise SystemExit("The association key must contain 32 ASCII characters")
    power = config.get("power") if args.power_cycle else None
    if args.power_cycle:
        power_settings(power)
    frames, finished = asyncio.run(
        capture(peer, key, args.count, args.hours, args.wait, power)
    )
    problem = incomplete(frames, args.count, finished)
    if problem:
        print(f"Warning: {problem}", flush=True)
    nights = nights_from_rows(decode_intervals(frames))
    if not nights:
        raise SystemExit("The capture contained no sleep sessions")
    write_private(
        args.config,
        json.dumps({**config, "peer": peer, "kl": kl}, indent=2) + "\n",
    )
    if args.output:
        write_private(args.output, json.dumps(nights, indent=2) + "\n")
        print(f"Wrote {len(nights)} sleep session(s) to {args.output}")
    if not args.no_import:
        print(f"Imported capture; MySleep now has {import_nights(args.import_url, nights)} nights")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Stopped: {error}", flush=True)
        raise SystemExit(1) from None
