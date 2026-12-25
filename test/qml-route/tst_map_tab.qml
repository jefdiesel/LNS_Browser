import QtQuick
import QtTest
import "qml"
import "qml/logic.mjs" as Logic

// The Map tab through the Browser (Main.qml), with a fake Basecamp bridge: logos_map_core's version() decides
// between "install", "update" and Logos Map's own screen (qml/map/MapScreen.qml, made once, embedded); one tab holds
// the map; a place page's "Show on map" lands there; a page the map wants opens in a tab (or the tab showing it).
Item {
    id: top
    width: 1200; height: 800
    property string mapVersion: ""     // "" = no logos_map_core
    property var calls: []
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function request(intent, params, cb) { Qt.callLater(function() { cb({ ok: false, error: "unavailable" }) }) }
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method)
            var r = { success: false, error: "not in fake" }
            if (mod === "logos_map_core" && method === "version")
                r = top.mapVersion === "" ? { success: false, error: "module logos_map_core is not loaded" } : { success: true, value: { version: top.mapVersion } }
            else if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "lns_browser_core" && method === "cache_get_verified") r = { success: true, value: { hit: false } }
            else if (mod === "storage_module" && method === "isRunning") r = true
            else if (mod === "storage_module" && method === "loadConfigOrDefault") r = "{}"
            else if (mod === "storage_module" && method === "init") r = true
            else if (mod === "storage_module" && method === "start") r = true
            else if (mod === "storage_module" && method === "peerId") r = { success: true, value: "16Ufakepeer" }
            else if (mod === "storage_module" && method === "network") r = { success: true, value: "logos.test" }
            var s = typeof r === "string" ? r : JSON.stringify(r)
            Qt.callLater(function() { cb(s) })
        }
    }
    Main { id: main; anchors.fill: parent }

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        return null
    }
    function mapTabs() { var n = 0; for (var i = 0; i < main.tabs.length; i++) if (main.tabs[i].internalPage === "map") n++; return n }

    TestCase {
        name: "MapTab"
        when: windowShown

        function initTestCase() { tryCompare(main, "basecampStorageReady", true, 8000) }

        function test_1_no_logos_map_says_install() {
            top.mapVersion = ""
            main.openMapTab(null)
            verify(main.activeTabIsMap, "the map has its tab")
            compare(main.activeTab.title, "Map")
            verify(findByName(main, "lnsb.map").visible)
            tryCompare(main, "mapCore", "missing", 3000)
            var line = findByName(main, "lnsb.map.line")
            verify(line.visible)
            compare(line.text, "Install Logos Map to see the map.")
            compare(findByName(main, "lnsb.map.screen").item, null, "no screen without the core")
            verify(!main.activeTabIsNewTab && !main.activeTabNoSite && !main.activeTabCanRead, "nothing else paints over the map")
        }

        function test_2_an_old_core_says_update() {
            top.mapVersion = "0.1.11"
            main.mapCore = ""
            main.openMapTab(null)
            compare(mapTabs(), 1, "the tab already showing the map is used again")
            tryCompare(main, "mapCore", "old", 3000)
            compare(findByName(main, "lnsb.map.line").text, "Update Logos Map to 0.1.12 or later to see the map.")
        }

        function test_3_the_screen_is_made_once_embedded_and_shown_where_asked() {
            top.mapVersion = "0.1.12"
            main.mapCore = ""
            main.openMapTab({ name: "NewYorkCity-NY" })
            tryCompare(main, "mapCore", "ok", 3000)
            var ld = findByName(main, "lnsb.map.screen")
            tryVerify(function() { return ld.item !== null }, 5000, "Logos Map's screen loads")
            verify(ld.item.embedded === true, "embedded: pages come back through pageWanted")
            verify(ld.visible)
            verify(!findByName(main, "lnsb.map.line").visible)
            tryVerify(function() { return main.mapPending === null }, 3000, "the place is handed to the screen")
            verify(ld.item.wanted && ld.item.wanted.name === "newyorkcity-ny", "asked for before its map is open: it waits")
            var first = ld.item
            main.openMapTab({ at: "40.7,-74.0" })
            compare(ld.item, first, "one screen for every opening")
            compare(mapTabs(), 1)
        }

        function test_4_show_on_map_from_a_place_page_lands_in_the_map_tab() {
            main.openNewTab("", false)
            verify(!main.activeTabIsMap)
            var answer = null
            main.openMap({ name: "brooklyn-nyc-ny" }, function(r) { answer = r })
            compare(answer.ok, true)
            verify(main.activeTabIsMap, "switched to the map's tab")
            compare(mapTabs(), 1)
        }

        function test_5_a_page_the_map_wants_opens_in_a_tab() {
            var ld = findByName(main, "lnsb.map.screen")
            var n = main.tabs.length
            ld.item.pageWanted("lns://newyorkcity-ny")
            compare(main.tabs.length, n + 1, "a new tab for the page")
            compare(main.activeTab.url.indexOf("lns://newyorkcity-ny"), 0)
            main.openMapTab(null)
            ld.item.pageWanted("lns://newyorkcity-ny")
            compare(main.tabs.length, n + 1, "the tab already showing it is used")
            ld.item.pageWanted("https://example.com/")
            compare(main.tabs.length, n + 1, "only lns:// pages")
        }

        function test_6_back_and_forward_come_back_to_the_map() {
            main.openMapTab(null)
            var hist = main.activeTab.history
            compare(hist[main.activeTab.historyIdx], Logic.INTERNAL_MAP_URL)
            compare(Logic.siteNameForUrl(Logic.INTERNAL_MAP_URL, ""), "")
        }
    }
}
