// Names answers a read from its last value while it reads again (served.rs): {success, value, read_at, updating: true}.
// The Browser asks again while `updating` is true (Main.qml runPendingResolve), so a re-pointed name opens its new record.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as Logic from "../basecamp/qml/logic.mjs"

test("an answer from an older read that Names is reading again", () => {
  assert.equal(Logic.isUpdatingReply(JSON.stringify({ success: true, value: { name: "web" }, read_at: 1, updating: true })), true)
  assert.equal(Logic.isUpdatingReply({ success: true, value: null, updating: true }), true, "objects too")
  assert.equal(Logic.isUpdatingReply(JSON.stringify(JSON.stringify({ success: true, value: 1, updating: true }))), true, "twice-encoded")
})

test("a fresh answer, a failed one and a busy one are not 'updating'", () => {
  assert.equal(Logic.isUpdatingReply(JSON.stringify({ success: true, value: 1, read_at: 1, updating: false })), false)
  assert.equal(Logic.isUpdatingReply(JSON.stringify({ success: true, value: 1 })), false, "older Names: no field")
  assert.equal(Logic.isUpdatingReply(JSON.stringify({ success: false, value: null, error: "x", updating: true })), false)
  assert.equal(Logic.isUpdatingReply(JSON.stringify({ success: false, busy: true, value: null })), false)
  assert.equal(Logic.isUpdatingReply("not json"), false)
  assert.equal(Logic.isUpdatingReply(null), false)
  assert.ok(Logic.FRESH_READ_TRIES >= 4 && Logic.FRESH_READ_TRIES <= 12)
})
