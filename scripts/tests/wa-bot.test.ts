import assert from "node:assert/strict";
import { extractSensus, formatSummary, parseCommand, summarize, trustedSenders, type TripRow } from "../../src/lib/wa/bot";

const today = "2026-12-30";
assert.deepEqual(parseCommand("181", today), { kind: "train", number: "181" });
assert.deepEqual(parseCommand("KA 181", today), { kind: "train", number: "181" });
assert.deepEqual(parseCommand("posisi 7B", today), { kind: "train", number: "7B" });
assert.equal(parseCommand("SENSUS 181 CC 206 13 63 YK", today).kind, "sensus");
assert.equal(parseCommand("*CC206 13 63 YK🌧️ - KA 181 Madiun Jaya*", today).kind, "sensus");
assert.equal(parseCommand("halo", today).kind, "help");
assert.equal(parseCommand("", today).kind, "help");

const r = (seq: number, id: string, name: string, arr: number | null, dep: number | null, pass = false): TripRow => ({ trip_id: "t1", train_number: "181", train_name: "Madiun Jaya", category: "KA", operating_days: 127, valid_from: null, valid_until: null, seq, station_public_id: id, station_name: name, station_code: null, arrival_s: arr, departure_s: dep, is_pass: pass });
const rows = [r(1, "STA-1", "Madiun", null, 8 * 3600), r(2, "STA-2", "Walikukun", 8.5 * 3600, 8.5 * 3600 + 120), r(3, "STA-3", "Pasar Senen", 20 * 3600, null)];
// 08:20 WIB = 01:20 UTC
const at = Date.UTC(2026, 11, 30, 1, 20);
const s = summarize(rows, null, at)!;
assert.equal(s.label, "Antara Madiun dan Walikukun");
assert.equal(s.next?.name, "Walikukun");
assert.ok(formatSummary(s).includes("bukan GPS"));
const late = summarize(rows, { kind: "delayed", minutes: 30, note: null }, at)!;
assert.equal(late.label, "Belum berangkat dari Madiun"); // geser 30 mnt: 07:50 setara belum berangkat
assert.equal(late.delay, "Terlambat 30 menit");
const canc = summarize(rows, { kind: "cancelled", minutes: 0, note: "gangguan" }, at)!;
assert.equal(canc.label, "Dibatalkan hari ini");
assert.equal(canc.next, null);
assert.equal(summarize([], null, at), null);
// pengirim tepercaya: hanya angka yang dibandingkan; nomor pendek/kosong diabaikan
const ts = trustedSenders("+62 812-3456-7890, 6281299998888 ,123,");
assert.equal(ts.has("6281234567890"), true);
assert.equal(ts.has("6281299998888"), true);
assert.equal(ts.size, 2);
assert.equal(trustedSenders(undefined).size, 0);
// ekstraksi sensus konsisten dengan parseCommand
const ex = extractSensus("SENSUS 181 CC 206 13 63 YK", today);
assert.equal(ex.length, 1);
assert.equal(ex[0].trainNumber, "181");
assert.equal(ex[0].unit, "CC 206 13 63");
assert.equal(extractSensus("halo", today).length, 0);
console.log("PASS wa-bot (19/19)");
