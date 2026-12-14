import json
import struct
import tempfile
import unittest
from pathlib import Path

from wsm02_sync import (
    decode_intervals,
    ends_reply,
    incomplete,
    inspect_intervals,
    nights_from_capture,
    nights_from_rows,
    parse_challenge,
    parse_tlvs,
    tlv,
    wpp,
)


def interval_frame(timestamp, stage, hr10=450, rr10=150, last=False):
    value = struct.pack(">IHHH", timestamp, stage, hr10, rr10) + bytes(52)
    return wpp(0x0808, tlv(0x0813, value) + (tlv(0x0100, b"") if last else b"")).hex()


class Wsm02SyncTest(unittest.TestCase):
    def test_wpp_and_challenge_parsing(self):
        frame = wpp(0x0808, tlv(0x0808, struct.pack(">IH", 123, 4)))
        self.assertEqual(frame[0], 1)
        self.assertEqual(struct.unpack_from(">H", frame, 3)[0], len(frame) - 5)
        self.assertEqual(parse_tlvs(frame[5:])[0][0], 0x0808)
        mac = b"00:11:22:33:44:55"
        challenge = bytes(range(16))
        mac_out, challenge_out = parse_challenge(bytes([len(mac)]) + mac + bytes([16]) + challenge)
        self.assertEqual(mac_out, mac)
        self.assertEqual(challenge_out, challenge)

    def test_inspection_checks_repeated_intervals_and_both_ends_of_tail(self):
        frame = bytes.fromhex(interval_frame(1_800_000_000, 2))
        changed = bytearray(frame)
        changed[-52] = changed[-1] = 1
        self.assertEqual(inspect_intervals([frame, changed]), {
            "records": 2, "distinct_timestamps": 1, "nonzero_tails": 1,
            "nonzero_offsets": [10, 61],
        })
        self.assertEqual(decode_intervals([frame]), decode_intervals([changed]))

    def test_interval_decode_and_hr_rr_scaling(self):
        rows = decode_intervals([interval_frame(1_800_000_000, 2, 453, 153)])
        self.assertEqual(rows, [(1_800_000_000, 2, 453, 153)])
        nights = nights_from_rows(rows)
        self.assertEqual(nights[0]["minutes"], [{"stage": 2, "hr": 45.3, "rr": 15.3}])

    def test_empty_minutes_are_gaps_and_long_empty_runs_split_sessions(self):
        start = 1_800_000_000
        rows = [(start, 1, 450, 150)]
        rows += [(start + 60, 15, 900, 300)]
        rows += [(start + 120, 1, 450, 150)]
        nights = nights_from_rows(rows)
        self.assertEqual(len(nights), 1)
        self.assertEqual(nights[0]["minutes"][1], {"stage": -1})

        rows = [(start, 1, 450, 150)]
        rows += [(start + (i + 1) * 60, 15, 900, 300) for i in range(61)]
        rows += [(start + 62 * 60, 1, 450, 150)]
        self.assertEqual(len(nights_from_rows(rows)), 2)

    def test_reply_end_and_truncation(self):
        def reply(records):
            return [interval_frame(60 * i, 1, last=i == records - 1) for i in range(records)]

        last = bytes.fromhex(reply(2)[-1])
        self.assertTrue(ends_reply(parse_tlvs(last[5:])))
        self.assertFalse(ends_reply(parse_tlvs(bytes.fromhex(reply(2)[0])[5:])))
        # Fewer records than requested: the pad ran out of data.
        self.assertIsNone(incomplete(reply(4), 5, True))
        self.assertIsNone(incomplete(reply(5), 5, True))
        # count + 1 records: the limit cut the reply short.
        self.assertIn("limit", incomplete(reply(6), 5, True))
        self.assertIn("stopped", incomplete(reply(3)[:2], 5, False))

    def test_capture_conversion(self):
        capture = {"frames": [interval_frame(1_800_000_000, 1)]}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "capture.json"
            path.write_text(json.dumps(capture))
            nights = nights_from_capture(path)
        self.assertEqual(nights[0]["start"], 1_800_000_000)
        self.assertEqual(nights[0]["minutes"][0]["stage"], 1)


if __name__ == "__main__":
    unittest.main()
