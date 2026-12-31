import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.document = { documentElement: { dataset: {} } };
const { block, crc32 } = await import("../ordi/web/js/aufnahme.js");

test("Blockformat wie chairside/live.py", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const b = block(7, 32000, new Int16Array([1, -2, 300, -400]));
  // Erzeugt mit chairside.live.baue_block(7, 32000, struct.pack("<4h", 1, -2, 300, -400))
  assert.equal(Buffer.from(b).toString("hex"), "4353413107000000007d000000000000020000004ebc68d20100feff2c0170fe");
});
