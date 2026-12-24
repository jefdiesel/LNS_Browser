// Logos Map place page: what the Browser shows from logos_map_core (shapes from the live chain, 12-24).
import { test } from "node:test"
import assert from "node:assert/strict"
import * as L from "../basecamp/qml/logic.mjs"

const PNG = "data:image/png;base64," + "iVBORw0KGgo".padEnd(400, "A")
const JPG = "data:image/jpeg;base64," + "/9j/4AAQ".padEnd(800, "B")
const NYC = { name: "newyorkcity-ny", title: "New York City", kind: "city", x: 316167000, y: 403620000, lat: 40.7128, lon: -74.006, by: "HmVU", id: "x",
  card: { text: "New York, often called NYC, is the most populous city.\n\nIt lies at the mouth of the Hudson.", facts: [["Founded", "1624"], ["Mayor", "Someone"], ["bad"], ["", "x"]],
    sections: [["History", "In the pre-Columbian era the area was home to the Lenape."], ["Empty", ""]], population: 8804190, population_year: "2020", area_km2: 1213.4,
    pics: [{ role: "flag", src: PNG, by: "Zscout370", license: "CC BY-SA 3.0", file: "Flag.svg", bytes: 2533 }, { role: "photo", src: "data:image/svg+xml;base64,AAAA", by: "x" },
      { role: "photo", src: JPG, by: "", license: "CC BY-SA 4.0" }],
    source: { text: "https://en.wikipedia.org/wiki/New_York_City", text_license: "CC BY-SA 4.0", facts: "https://www.wikidata.org/wiki/Q60" } } }

test("place(): a city card, shown as plain data", () => {
  const v = L.placeView({ success: true, value: NYC }.value)
  assert.equal(v.title, "New York City")
  assert.equal(v.kindLabel, "City")
  assert.equal(v.pointText, "40.7128° N, 74.0060° W")
  assert.equal(v.text, "New York, often called NYC, is the most populous city.\n\nIt lies at the mouth of the Hudson.")
  assert.deepEqual(v.numbers, [{ label: "Population", value: "8,804,190 (2020)" }, { label: "Area", value: "1,213 km²" }])
  assert.deepEqual(v.facts, [{ label: "Founded", value: "1624" }, { label: "Mayor", value: "Someone" }])
  assert.deepEqual(v.sections, [{ title: "History", text: "In the pre-Columbian era the area was home to the Lenape." }])
  assert.equal(v.pics.length, 2, "the SVG is not drawn")
  assert.deepEqual(v.pics.map((p) => [p.role, p.credit]), [["Flag", "By Zscout370 · CC BY-SA 3.0"], ["Photo", "CC BY-SA 4.0"]])
  assert.equal(v.sourceText, "Text: https://en.wikipedia.org/wiki/New_York_City (CC BY-SA 4.0)\nFacts: https://www.wikidata.org/wiki/Q60")
  assert.equal(L.placeView(JSON.stringify(NYC)).title, "New York City", "a JSON string works too")
})

test("place(): null, junk and a bare place", () => {
  assert.equal(L.placeView(null), null)
  assert.equal(L.placeView("null"), null)
  assert.equal(L.placeView([]), null)
  assert.equal(L.placeView({ kind: "city" }), null, "no title and no name")
  const bare = L.placeView({ name: "somewhere", title: "", kind: "volcano", lat: 999, lon: 0, card: null })
  assert.equal(bare.title, "somewhere")
  assert.equal(bare.kindLabel, "Place")
  assert.equal(bare.pointText, "")
  assert.deepEqual([bare.text, bare.facts.length, bare.sections.length, bare.pics.length], ["", 0, 0, 0])
})

test("place(): text is cleaned and capped; caps hold", () => {
  const long = "a".repeat(5000)
  const v = L.placeView({ title: "T\u202Eevil\u0007", card: { text: long, facts: Array.from({ length: 60 }, (_, i) => ["k" + i, "v"]), sections: Array.from({ length: 30 }, (_, i) => ["s" + i, "t"]) } })
  assert.equal(v.title, "Tevil", "bidi and control characters dropped")
  assert.ok(v.text.length <= L.PLACE_TEXT_MAX + 1)
  assert.ok(v.text.endsWith("…"))
  assert.equal(v.facts.length, L.PLACE_FACTS_MAX)
  assert.equal(v.sections.length, L.PLACE_SECTIONS_MAX)
})

test("pictures: PNG / JPEG data: URLs within the cap only", () => {
  assert.equal(L.placeImageSrc(PNG, 1000), PNG)
  assert.equal(L.placeImageSrc(JPG, 1000), JPG)
  assert.equal(L.placeImageSrc(PNG, 100), "", "over the cap")
  assert.equal(L.placeImageSrc("data:image/gif;base64,R0lG", 1000), "")
  assert.equal(L.placeImageSrc("https://example.com/a.png", 1000), "")
  assert.equal(L.placeImageSrc("data:image/png;base64,AA AA", 1000), "", "no spaces or line breaks")
  assert.equal(L.placeImageSrc("file:///etc/passwd", 1000), "")
})

test("posts(): newest first as given, who / when / photos / trusted", () => {
  const h = "ab".repeat(32)
  const posts = L.placePostsView([
    { by: "HmVUq8wP2xyzAbCdEf", name: "alice", at: 1798129031, text: "Lovely park.", photos: [h, h, "nothex"], trusted: true },
    { by: "Zz9yX8wV7uT6sR5qP4", name: "", at: 0, text: "", photos: [h.toUpperCase()], trusted: false },
    { by: "x", name: "bob", at: 1, text: "", photos: [] },
  ])
  assert.equal(posts.length, 2, "a post with no text and no photos is skipped")
  assert.deepEqual(posts[0], { who: "alice", when: "24 Dec 2026", text: "Lovely park.", photos: [h], trusted: true })
  assert.equal(posts[1].who, "Zz9yX8…5qP4", "no name: a short key")
  assert.equal(posts[1].when, "")
  assert.deepEqual(posts[1].photos, [h])
  assert.equal(posts[1].trusted, false)
  assert.deepEqual(L.placePostsView("[]"), [])
  assert.deepEqual(L.placePostsView({ nope: 1 }), [])
})

test("place_map(): busy, then a picture with words and the credit", () => {
  assert.equal(L.placeBusy({ busy: true }), true)
  assert.equal(L.placeBusy('{"busy":false,"map":null}'), false)
  assert.equal(L.placeMapView({ busy: false, map: null }), null)
  const m = L.placeMapView({ busy: false, map: { src: JPG, width: 1280, height: 720, x: 0.5, y: 0.5, credit: "© OpenStreetMap contributors",
    words: [{ t: "Jersey City", x: 0.12, y: 0.31, k: "place", a: 0 }, { t: "Off", x: 1.4, y: 0.2 }, { t: "Broadway", x: 0.5, y: 0.5, k: "street", a: 200 }] } })
  assert.equal(m.width, 1280)
  assert.equal(m.credit, "© OpenStreetMap contributors")
  assert.deepEqual(m.words, [{ t: "Jersey City", x: 0.12, y: 0.31, k: "place", a: 0 }, { t: "Broadway", x: 0.5, y: 0.5, k: "street", a: 90 }])
  assert.equal(L.placeMapView({ map: { src: JPG, width: 9000, height: 720 } }), null, "too big a side")
  assert.equal(L.placeMapView({ map: { src: JPG, width: 1280, height: 720, credit: "" } }).credit, "© OpenStreetMap contributors", "the credit is always shown")
})

test("place_photos() and post_photo()", () => {
  const h = "cd".repeat(32)
  const ph = L.placePhotosView({ busy: false, photos: [{ file: h, by: "Qq1", name: "carol", x: 0, y: 0, at: 1798129031, caption: "Bridge at dusk", trusted: false }, { file: "x" }] })
  assert.deepEqual(ph, [{ file: h, who: "carol", when: "24 Dec 2026", caption: "Bridge at dusk", trusted: false }])
  assert.equal(L.placePhotoSrc({ src: JPG }), JPG)
  assert.equal(L.placePhotoSrc('{"src":"data:image/svg+xml;base64,AA"}'), "")
})

test("map.open: by name, or at a point", () => {
  assert.deepEqual(L.mapOpenParams("newyorkcity-ny"), { name: "newyorkcity-ny" })
  assert.deepEqual(L.mapOpenParams("", 40.7128, -74.006), { at: "40.7128,-74.0060" })
  assert.equal(L.mapOpenParams("Not a name!"), null)
  assert.equal(L.MAP_OPEN_INTENT, "map.open")
  assert.equal(L.MAP_CORE_MODULE, "logos_map_core")
})

test("map.open answers", () => {
  assert.deepEqual(L.mapOpenAnswer({ ok: true, data: {} }), { ok: true, message: "Opened in Logos Map." })
  assert.match(L.mapOpenAnswer({ ok: false, error: "unavailable" }).message, /Install or update Logos Map/)
  assert.match(L.mapOpenAnswer(false, null, "timeout").message, /did not answer in time/)
  assert.equal(L.mapOpenAnswer({ ok: false, error: "boom" }).message, "Logos Map could not open it (boom).")
})

test("the card's pictures: photo on top, flag by the title, the rest below; credits for what is shown", () => {
  const v = L.placeView(NYC)
  const drawn = v.pics.map((p, i) => Object.assign({}, p, { source: "image://sandbox-media/" + (i + 1) }))
  const c = L.placeCardPics(drawn)
  assert.equal(c.photo.role, "Photo")
  assert.equal(c.flag.role, "Flag")
  assert.deepEqual(c.more, [])
  assert.deepEqual(L.placeCreditLines(drawn), ["Photo: CC BY-SA 4.0", "Flag: By Zscout370 · CC BY-SA 3.0"])
  assert.deepEqual(L.placeCreditLines(drawn, { credit: "© OpenStreetMap contributors" })[0], "Map: © OpenStreetMap contributors", "the map's credit first")
  // a picture the sandbox left out is not shown and not credited; a second photo and a seal go below the facts
  const more = [{ role: "Photo", credit: "", source: "" }, { role: "Photo", credit: "By A", source: "image://sandbox-media/7" },
    { role: "Seal", credit: "By B", source: "image://sandbox-media/8" }, { role: "Photo", credit: "By C", source: "image://sandbox-media/9" }]
  const d = L.placeCardPics(more)
  assert.equal(d.photo.credit, "By A")
  assert.equal(d.flag, null)
  assert.deepEqual(d.more.map((p) => p.credit), ["By B", "By C"])
  assert.deepEqual(L.placeCreditLines(more), ["Photo: By A", "Seal: By B", "Photo: By C"])
  assert.deepEqual(L.placeCardPics(null), { photo: null, flag: null, more: [] })
  assert.deepEqual(L.placeCreditLines("junk"), [])
})

test("map words at thumbnail size: places only, inside, never touching each other or the pin", () => {
  const m = L.placeMapView({ busy: false, map: { src: PNG, width: 1280, height: 720, x: 0.5, y: 0.5, words: [
    { t: "New York", x: 0.5, y: 0.47, k: "place" },           // on the pin: left out
    { t: "Jersey City", x: 0.25, y: 0.3, k: "place" },
    { t: "Hoboken", x: 0.27, y: 0.32, k: "place" },           // touches Jersey City: left out
    { t: "Broadway", x: 0.7, y: 0.7, k: "street" },           // a street: left out
    { t: "Far Away Town", x: 0.98, y: 0.5, k: "place" },      // over the edge: left out
    { t: "Queens", x: 0.8, y: 0.25, k: "place" }] } })
  assert.equal(m.pinX, 0.5)
  assert.deepEqual(L.placeMapWords(m, 320, 180, 11).map((w) => w.t), ["Jersey City", "Queens"])
  assert.deepEqual(L.placeMapWords(m, 120, 68, 11).map((w) => w.t), ["Queens"], "a smaller picture fits fewer")
  assert.deepEqual(L.placeMapWords(null, 320, 180, 11), [])
  const noPin = L.placeMapView({ busy: false, map: { src: PNG, width: 1280, height: 720, x: "junk", y: 7 } })
  assert.deepEqual([noPin.pinX, noPin.pinY], [0.5, 0.5])
})

test("quick facts: coordinates, population, area, then the card's facts", () => {
  const v = L.placeView(NYC)
  assert.deepEqual(L.placeQuickFacts(v).map((f) => f.label), ["Coordinates", "Population", "Area", "Founded", "Mayor"])
  assert.equal(L.placeQuickFacts(v)[0].value, "40.7128° N, 74.0060° W")
  const bare = L.placeView({ name: "somewhere", title: "", kind: "volcano", lat: 999, lon: 0, card: null })
  assert.deepEqual(L.placeQuickFacts(bare), [], "no point and no facts: no Quick facts")
  assert.deepEqual(L.placeQuickFacts(null), [])
})
