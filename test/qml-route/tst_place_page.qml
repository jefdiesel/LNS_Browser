import QtQuick
import QtTest
import "qml"
import "qml/logic.mjs" as Logic

// The Logos Map place page with a fake host standing for Main.qml + logos_map_core (answers shaped like the live
// chain's, 12-24): text first, the map after "busy", trusted photos at once, the others only after a press, and a
// name that is not a place (or no Logos Map at all) leaves the no-site page alone.
Item {
    id: top
    width: 1000; height: 800
    property var calls: []
    property var released: []
    property var opened: []
    property int mapBusy: 2
    property bool noCore: false
    readonly property string png: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    readonly property string trustedHash: "ab".repeat(32)
    readonly property string strangerHash: "cd".repeat(32)
    property int srcN: 0

    QtObject {
        id: host
        function callMap(method, args, done, failed, timeoutMs) {
            top.calls.push(method + "(" + args.join(",") + ")")
            Qt.callLater(function() {
                if (top.noCore) { failed("module logos_map_core is not loaded"); return }
                var n = args[0]
                if (method === "place") {
                    if (n === "brooklyn-nyc-ny") {
                        done({ name: "brooklyn-nyc-ny", title: "Brooklyn", kind: "borough", lat: null, lon: null,
                            card: { text: "Brooklyn is a borough.", pics: [{ role: "photo", src: top.png, by: "Someone", license: "CC BY 2.0" }] } })
                        return
                    }
                    if (n !== "newyorkcity-ny") { done(null); return }
                    done({ name: "newyorkcity-ny", title: "New York City", kind: "city", lat: 40.7128, lon: -74.006,
                        card: { text: "New York is the most populous city.", facts: [["Founded", "1624"]], sections: [["History", "Lenape land."]],
                            population: 8804190, population_year: "2020", area_km2: 1213.4,
                            pics: [{ role: "flag", src: top.png, by: "Zscout370", license: "CC BY-SA 3.0" }],
                            source: { text: "https://en.wikipedia.org/wiki/New_York_City", text_license: "CC BY-SA 4.0" } } })
                } else if (method === "posts") {
                    done([{ by: "HmVUq8wP2xyz", name: "alice", at: 1798129031, text: "Lovely park.", photos: [top.trustedHash], trusted: true },
                          { by: "Zz9yX8wV7uT6", name: "", at: 1798129000, text: "Look at this", photos: [top.strangerHash], trusted: false }])
                } else if (method === "place_map") {
                    if (top.mapBusy > 0) { top.mapBusy -= 1; done({ busy: true }); return }
                    done({ busy: false, map: { src: top.png, width: 1280, height: 720, credit: "© OpenStreetMap contributors",
                        words: [{ t: "Jersey City", x: 0.12, y: 0.31, k: "place", a: 0 }] } })
                } else if (method === "place_photos") {
                    done({ busy: false, photos: [] })
                } else if (method === "post_photo") {
                    done({ src: top.png })
                } else failed("no such method")
            })
        }
        function placeImageSource(d) { top.srcN += 1; return "image://sandbox-media/" + top.srcN }
        function releaseRasterImage(u) { top.released.push(u) }
        function openMap(params, done) { top.opened.push(JSON.stringify(params)); Qt.callLater(function() { done({ ok: true, message: "Opened in Logos Map." }) }) }
    }

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        if (item.contentItem && item.contentItem !== item) { var g = findByName(item.contentItem, name); if (g) return g }
        return null
    }
    function count(prefix) { var n = 0; for (var i = 0; i < calls.length; i++) if (calls[i].indexOf(prefix) === 0) n++; return n }

    Component { id: pageC; PlacePage { width: 900; height: 700 } }

    TestCase {
        name: "PlacePage"
        when: windowShown

        function init() { top.calls = []; top.released = []; top.opened = []; top.mapBusy = 2; top.noCore = false }

        function test_1_a_place_shows_text_first_then_the_map_and_photos() {
            var p = pageC.createObject(top, { host: host, name: "newyorkcity-ny" })
            tryVerify(function() { return p.hasPlace }, 3000)
            compare(findByName(p, "lnsb.place.title").text, "New York City")
            compare(findByName(p, "lnsb.place.kind").text, "City · on Logos Map")
            compare(findByName(p, "lnsb.place.text").text, "New York is the most populous city.")
            compare(findByName(p, "lnsb.place.text").textFormat, Text.PlainText)
            verify(findByName(p, "lnsb.place.facts").visible)
            compare(p.place.numbers[0].value, "8,804,190 (2020)")
            verify(findByName(p, "lnsb.place.flag").visible, "the flag sits by the title")
            verify(!findByName(p, "lnsb.place.hero").visible, "no photo: the text starts at the top")
            verify(!findByName(p, "lnsb.place.pics").visible, "nothing else to show below the facts")
            compare(p.place.pics[0].source.indexOf("image://sandbox-media/"), 0, "the flag goes through the sandbox")
            compare(findByName(p, "lnsb.place.credits").text, "Flag: By Zscout370 · CC BY-SA 3.0")
            compare(findByName(p, "lnsb.place.facts").rows.map(function(f) { return f.label }).join(","), "Coordinates,Population,Area,Founded")
            compare(findByName(p, "lnsb.place.source").text, "Text: https://en.wikipedia.org/wiki/New_York_City (CC BY-SA 4.0)")
            // the map: busy twice (a second apart), then the picture with its credit
            tryVerify(function() { return p.mapWaiting }, 3000)
            verify(findByName(p, "lnsb.place.mapWait").visible)
            tryVerify(function() { return p.mapView !== null }, 5000, "the map comes after busy")
            compare(count("place_map("), 3)
            verify(!findByName(p, "lnsb.place.mapWait").visible)
            compare(findByName(p, "lnsb.place.credits").text, "Map: © OpenStreetMap contributors\nFlag: By Zscout370 · CC BY-SA 3.0", "the map's credit is at the bottom")
            // posts: the trusted writer's photo loads at once, the other waits behind "Show the photo"
            tryCompare(p.posts, "length", 2)
            tryVerify(function() { return p.photoUrl(top.trustedHash) !== "" }, 3000)
            compare(p.photoUrl(top.strangerHash), "")
            compare(count("post_photo(" + top.strangerHash), 0, "not asked before the press")
            var gate = findByName(p, "lnsb.place.photo." + top.strangerHash.slice(0, 8))
            verify(gate.gated)
            compare(gate.Accessible.name, "Show the photo")
            gate.press() // below the fold in this window: pressed as Enter / the screen reader would
            tryVerify(function() { return p.photoUrl(top.strangerHash) !== "" }, 3000)
            compare(count("post_photo(" + top.strangerHash), 1)
            verify(!gate.gated)
            p.destroy()
        }

        function test_2_open_in_logos_map_says_what_happens() {
            var p = pageC.createObject(top, { host: host, name: "newyorkcity-ny" })
            tryVerify(function() { return p.hasPlace }, 3000)
            var btn = findByName(p, "lnsb.place.open")
            mouseClick(btn)
            verify(p.opening, "the button answers at once")
            tryCompare(p, "opening", false)
            compare(top.opened, ['{"name":"newyorkcity-ny"}'])
            compare(findByName(p, "lnsb.place.openMessage").text, "Opened in Logos Map.")
            p.destroy()
        }

        function test_3_not_a_place_or_no_logos_map_leaves_the_no_site_page() {
            var p = pageC.createObject(top, { host: host, name: "nobody-has-this-name-xq" })
            tryVerify(function() { return p.asked }, 3000)
            verify(!p.hasPlace)
            compare(count("posts("), 0, "nothing more is asked")
            p.destroy()
            top.noCore = true
            var q = pageC.createObject(top, { host: host, name: "newyorkcity-ny" })
            tryVerify(function() { return q.asked }, 3000)
            verify(!q.hasPlace)
            q.destroy()
        }

        function test_5_two_columns_when_wide_one_when_narrow() {
            var p = pageC.createObject(top, { host: host, name: "newyorkcity-ny" })
            tryVerify(function() { return p.hasPlace }, 3000)
            tryVerify(function() { return p.mapView !== null }, 5000)
            var card = findByName(p, "lnsb.place.card"), body = findByName(p, "lnsb.place.body")
            verify(p.twoColumns, "900 wide: two columns")
            compare(card.x, 0)
            verify(body.x >= card.width + 10, "the map and text are right of the card: " + body.x + " / " + card.width)
            compare(body.y, card.y, "both columns start at the top")
            verify(body.width <= p.sPx(720) && body.width > p.sPx(400), "text lines capped: " + body.width)
            var map = findByName(p, "lnsb.place.map")
            verify(map.visible && map.width < card.width, "the small map sits in the card")
            verify(map.y < findByName(p, "lnsb.place.title").parent.y, "the map is on top of the card")
            verify(findByName(p, "lnsb.place.text").width > card.width, "the text gets the wide column")
            p.width = 600
            tryVerify(function() { return !p.twoColumns }, 2000, "600 wide: one column")
            compare(body.x, 0)
            verify(body.y >= card.height, "the card first, the rest below: " + body.y + " / " + card.height)
            compare(body.width, card.width)
            p.destroy()
        }

        function test_6_a_photo_on_top_and_few_facts() {
            var p = pageC.createObject(top, { host: host, name: "brooklyn-nyc-ny" })
            tryVerify(function() { return p.hasPlace }, 3000)
            var photo = findByName(p, "lnsb.place.hero")
            verify(photo.visible, "the photo is the large picture above the text")
            var text = findByName(p, "lnsb.place.text")
            tryVerify(function() { return photo.y < text.y }, 3000, "the photo above the text once laid out")
            compare(photo.source.toString().indexOf("image://sandbox-media/"), 0)
            verify(!findByName(p, "lnsb.place.flag").visible)
            compare(findByName(p, "lnsb.place.kind").text, "Borough · on Logos Map")
            verify(!findByName(p, "lnsb.place.facts").visible, "no point and no facts: no Quick facts")
            tryVerify(function() { return p.mapView !== null }, 5000)
            compare(findByName(p, "lnsb.place.credits").text, "Map: © OpenStreetMap contributors\nPhoto: By Someone · CC BY 2.0")
            verify(findByName(p, "lnsb.place.open").visible)
            p.destroy()
        }

        function test_4_another_name_lets_go_and_drops_late_answers() {
            var p = pageC.createObject(top, { host: host, name: "newyorkcity-ny" })
            tryVerify(function() { return p.hasPlace }, 3000)
            tryVerify(function() { return p.photoUrl(top.trustedHash) !== "" }, 3000)
            var held = p.heldSources.length
            verify(held >= 2, "flag + photo held: " + held)
            p.name = "nobody-has-this-name-xq"
            compare(top.released.length, held, "every picture let go")
            verify(!p.hasPlace)
            wait(1500) // the old name's map answers would land here
            compare(p.mapView, null)
            p.destroy()
        }
    }
}
