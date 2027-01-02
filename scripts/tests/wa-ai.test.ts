import assert from "node:assert/strict";
import { parseWaAiOutput } from "../../src/lib/wa-ai";

const today = "2027-01-02";
const src = "02/01/2027\nKA 181 Madiun Jaya cc206 13 63 YK\nPcc : Merapat Walikukun";
const ok = JSON.stringify({ items: [{ trainNumber: "181", unit: "CC 206 13 63", depot: "yk", observedOn: "2027-01-02", position: "Merapat Walikukun", evidence: "KA 181 Madiun Jaya cc206 13 63 YK" }] });
const r = parseWaAiOutput("```json\n" + ok + "\n```", src, today)!;
assert.equal(r.items.length, 1);
assert.equal(r.items[0].unit, "CC 206 13 63");
assert.equal(r.items[0].depot, "YK");
assert.equal(r.items[0].cls, "CC 206");
// halusinasi: unit tidak ada di teks -> dibuang
const bad = JSON.stringify({ items: [{ trainNumber: "181", unit: "CC 201 99 99" }, { trainNumber: "999", unit: "CC 206 13 63" }, { trainNumber: "181", unit: "XX 1", observedOn: "2027-01-02" }, { trainNumber: "181", unit: "CC 206 13 63", observedOn: "2027-02-01" }] });
const b = parseWaAiOutput(bad, src, today)!;
assert.equal(b.items.length, 0);
assert.equal(b.rejected, 4);
assert.equal(parseWaAiOutput("bukan json", src, today), null);
console.log("wa-ai.test OK");
