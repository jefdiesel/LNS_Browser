// The Map tab: which Logos Map core can show the map, what a link asks it to show, and which tab holds it.
import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../basecamp/qml/logic.mjs";

test("the core's version decides whether the map can be shown (0.1.12 or later)", () => {
  assert.equal(L.mapCoreState({ version: "0.1.13" }), "ok");
  assert.equal(L.mapCoreState('{"version":"0.1.12"}'), "ok");
  assert.equal(L.mapCoreState({ version: "0.2.0" }), "ok");
  assert.equal(L.mapCoreState({ version: "1.0.0" }), "ok");
  assert.equal(L.mapCoreState({ version: "0.1.11" }), "old");
  assert.equal(L.mapCoreState("0.0.9"), "old");
  assert.equal(L.mapCoreState(null), "missing");
  assert.equal(L.mapCoreState({}), "missing");
  assert.equal(L.mapCoreState("not a version"), "missing");
  assert.equal(L.mapCoreLine("missing"), "Install Logos Map to see the map.");
  assert.match(L.mapCoreLine("old"), /^Update Logos Map to 0\.1\.12 or later/);
  assert.equal(L.mapCoreLine("ok"), "");
});

test("what a place page or link asks the map to show", () => {
  assert.deepEqual(L.mapAsk({ name: "newyorkcity-ny" }), { name: "newyorkcity-ny", at: "" });
  assert.deepEqual(L.mapAsk({ name: "NYC-NY", at: "1,2" }), { name: "nyc-ny", at: "" });
  assert.deepEqual(L.mapAsk({ at: "40.7, -74.0" }), { name: "", at: "40.7,-74.0" });
  assert.equal(L.mapAsk({ name: "bad name!" }), null);
  assert.equal(L.mapAsk({ at: "javascript:alert(1)" }), null);
  assert.equal(L.mapAsk(null), null);
  assert.equal(L.mapAsk("newyorkcity-ny"), null);
});

test("one tab holds the map", () => {
  const tabs = [{ kind: "", url: "lns://vest" }, { kind: "internal", internalPage: "history" }, { kind: "internal", internalPage: "map" }];
  assert.equal(L.mapTabIndex(tabs), 2);
  assert.equal(L.mapTabIndex(tabs.slice(0, 2)), -1);
  assert.equal(L.mapTabIndex(null), -1);
  assert.equal(L.siteNameForUrl(L.INTERNAL_MAP_URL, ""), "");
});
