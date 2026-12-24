import test from "node:test";
import assert from "node:assert/strict";

import { cidFromLezChunkHash, lezChunkHashFromCid, isEntryPinOk } from "../basecamp/qml/logic.mjs";

// 0.6.1 and older dropped a byte from every lez-chunk CID whose manifest tx hash ended in 00
// (about 1 in 256), so the app sent those CIDs to Logos Storage and the core refused them.
test("lez-chunk CIDs whose hash ends in 00 are recognised", () => {
  const root = "zz3MgqSM4wVK1kVsutNLR8KSurf1Zpt2rx11S5yfFWserc4ygn2cw";
  const hash = lezChunkHashFromCid(root);
  assert.equal(hash.length, 64);
  assert.ok(hash.endsWith("00"));
  assert.equal(cidFromLezChunkHash(hash), root);
  assert.ok(isEntryPinOk(root, ""));
});

test("every last byte and every first byte round-trips", () => {
  for (let v = 0; v < 256; v++) {
    const b = (v < 16 ? "0" : "") + v.toString(16);
    for (const hex of ["ab".repeat(31) + b, b + "cd".repeat(31), b.repeat(32)]) {
      assert.equal(lezChunkHashFromCid(cidFromLezChunkHash(hex)), hex, hex);
    }
  }
});

test("other CIDs and junk are not lez-chunk", () => {
  for (const c of ["zQmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG", "zdj7WWeQ43G6JJvLWQWZpyHuAMq6uYWRjkBXFad11vE2LHhQ7",
    "z", "z1", "z0", "zz3MgqSM4wVK1kVsutNLR8KSurf1Zpt2rx11S5yfFWserc4ygn2c0", "zz3MgqSM4wVK1kVsutNLR8KSurf1Zpt2rx11S5yfFWserc4ygn2cwA", "abc", ""]) {
    assert.equal(lezChunkHashFromCid(c), "", c);
  }
});
