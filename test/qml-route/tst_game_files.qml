import QtQuick
import QtTest
import "qml"
import "qml/logic.mjs" as Logic
import "qml/game/hpk.mjs" as Hpk
import "../qml-game/testsplit3.mjs" as T3

// A split game's files fetched by the Browser itself (Main.qml), with a fake Basecamp bridge: the level
// loader (levels/<key>.hpk) and the split v3 art loader (art/<first 16 hex>.hpk) find the file in the
// page's pinned manifest, download it through Storage, check the manifest's SHA-256 and hand the bytes to
// the player. A file the manifest lacks, a bad hash, a mismatch, and a download past the cap (512 KiB for
// a level, 2 MiB for an art bundle) answer with a reason instead.
Item {
    id: top
    width: 1200; height: 800
    property var calls: []
    readonly property string fx: "two-bundles"
    readonly property string bundleSha: "61e273936fe99f8c" // the lambda coin bundle (2528 B)
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method + "(" + JSON.stringify(args) + ")")
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "lns_browser_core" && method === "storage_download_manifest") r = { success: true, value: true }
            else if (mod === "lns_browser_core" && method === "storage_download_chunks") r = { success: true, value: args[0] }
            else if (mod === "lns_browser_core" && method === "cache_get_verified") r = { success: true, value: { hit: false } }
            else if (mod === "storage_module" && method === "isRunning") r = true
            else if (mod === "storage_module" && method === "downloadCancel") r = { success: true }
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
    function called(prefix) { return top.calls.filter(function(c) { return c.indexOf(prefix) === 0 }) }
    function ev(name, obj) { logos.moduleEventReceived("storage_module", name, [JSON.stringify(obj)]) }
    property int seq: 900
    function freshNav() {
        var t = main.tabs[main.activeTabIndex]
        top.seq += 1
        main.patchTabById(t.id, { url: "lns://game/", kind: "lns", host: "game", siteBase: "lns://game", navSeq: top.seq, fetchRoute: "", storageError: null, loading: false, staticDoc: null, loadStage: null })
        main.activeNavTabId = t.id
        main.activeNavSeq = top.seq
        return t.id
    }
    function sha(b) { return Logic.sha256HexBytes(b) }
    function fileOf(path) { return T3.fixtureFiles(top.fx)[path] }
    /** The page's manifest: each named file at a fake CID, pinned to the given (or its real) SHA-256. */
    function manifestWith(entries) {
        var files = { "/index.html": { cid: "zDvZRwzmGameIndex0001", sha256: "ab".repeat(32), size: 10 } }
        for (var p in entries) files[p] = entries[p]
        main.activeManifest = { index: "/index.html", files: files }
        return { tabId: main.activeNavTabId, navSeq: main.activeNavSeq, path: "/", rootList: null, manifest: main.activeManifest }
    }
    /** Storage answers the manifest lookup for cid, then sends bytes (one chunk) and finishes. */
    function serve(cid, bytes, finish) {
        tc.tryVerify(function() { return top.called('lns_browser_core.storage_download_manifest(["' + cid + '"').length >= 1 }, 8000, "manifest lookup for " + cid)
        top.ev("storageDownloadManifestDone", { success: true, cid: cid, manifest: { datasetSize: bytes.length } })
        tc.tryVerify(function() { return top.called('lns_browser_core.storage_download_chunks(["' + cid + '"').length === 1 }, 5000, "download of " + cid)
        top.ev("storageDownloadProgress", { success: true, sessionId: cid, chunk: Logic.bytesToBase64(bytes) })
        if (finish !== false) top.ev("storageDownloadDone", { sessionId: cid, success: true })
    }

    TestCase {
        id: tc
        name: "GameFiles"
        when: windowShown
        function init() {
            tryCompare(main, "basecampStorageReady", true, 8000)
            main.privateOnlyFetch = false
            main.mixRouteState = ({ downUntil: Date.now() + 3600000, lastOkAt: 0 }) // direct: no Mix probe
            main.manifestLedger = Logic.createManifestLedger()
            top.calls = []
            top.freshNav()
        }

        function test_1_art_bundle_from_the_manifest() {
            var b = top.fileOf("art/" + top.bundleSha + ".hpk"), full = top.sha(b)
            compare(full.slice(0, 16), top.bundleSha)
            var ctx = top.manifestWith({ "/art/61e273936fe99f8c.hpk": { cid: "zDvZRwzmGameArt000001", sha256: full, size: b.length } })
            var got = null
            main.gameArtLoaderFor(ctx)(full, function(r) { got = r })
            top.serve("zDvZRwzmGameArt000001", b)
            tryVerify(function() { return got !== null }, 5000, "the art loader answers")
            verify(got instanceof Uint8Array, "bytes, not a reason: " + got)
            compare(got.length, 2528)
            compare(top.sha(got), full)
            compare(Hpk.fileVersion(got), 3)
            compare(got[12], 4, "an art bundle (flags 4)")
        }

        function test_2_level_from_the_manifest() {
            var b = top.fileOf("levels/swamp-1.hpk")
            var ctx = top.manifestWith({ "/levels/swamp-1.hpk": { cid: "zDvZRwzmGameLevel0001", sha256: top.sha(b), size: b.length } })
            var got = null
            main.gameLevelLoaderFor(ctx)("swamp-1", function(r) { got = r })
            top.serve("zDvZRwzmGameLevel0001", b)
            tryVerify(function() { return got !== null }, 5000)
            verify(got instanceof Uint8Array, "bytes, not a reason: " + got)
            compare(top.sha(got), top.sha(b))
        }

        function test_3_refusals_without_a_download() {
            var ctx = top.manifestWith({})
            var got = []
            main.gameArtLoaderFor(ctx)("not-a-hash", function(r) { got.push(r) })
            main.gameArtLoaderFor(ctx)("61E273936FE99F8C" + "0".repeat(48), function(r) { got.push(r) })
            main.gameArtLoaderFor(ctx)("61e273936fe99f8c" + "0".repeat(48), function(r) { got.push(r) })
            main.gameLevelLoaderFor(ctx)("../x", function(r) { got.push(r) })
            main.gameLevelLoaderFor(ctx)("lab-1", function(r) { got.push(r) })
            compare(got.length, 5)
            compare(got[0], "not a bundle hash")
            compare(got[1], "not a bundle hash", "upper-case hex is not how the game file lists it")
            compare(got[2], "/art/61e273936fe99f8c.hpk is not in this site's manifest")
            compare(got[3], "not a level key")
            compare(got[4], "/levels/lab-1.hpk is not in this site's manifest")
            var stale = { tabId: ctx.tabId, navSeq: ctx.navSeq - 1, path: "/", rootList: null, manifest: ctx.manifest }
            var s = null
            main.gameArtLoaderFor(stale)("61e273936fe99f8c" + "0".repeat(48), function(r) { s = r })
            compare(s, "the page has changed")
            compare(top.called("lns_browser_core.storage_download").length, 0, "nothing was fetched")
        }

        function test_4_a_mismatched_bundle_is_refused() {
            var b = top.fileOf("art/" + top.bundleSha + ".hpk")
            var bad = new Uint8Array(b); bad[100] ^= 1
            var full = top.sha(b)
            var ctx = top.manifestWith({ "/art/61e273936fe99f8c.hpk": { cid: "zDvZRwzmGameArtBad001", sha256: full, size: b.length } })
            var got = null
            main.gameArtLoaderFor(ctx)(full, function(r) { got = r })
            top.serve("zDvZRwzmGameArtBad001", bad)
            tryVerify(function() { return got !== null }, 5000)
            verify(typeof got === "string" && got.indexOf("SHA-256") >= 0, String(got))
        }

        function test_5_caps_512_KiB_a_level_2_MiB_an_art_bundle() {
            var big = new Uint8Array(600 * 1024)
            var ctx = top.manifestWith({
                "/levels/big.hpk": { cid: "zDvZRwzmGameBigLevel1", sha256: "cd".repeat(32), size: big.length },
                "/art/0123456789abcdef.hpk": { cid: "zDvZRwzmGameBigArt001", sha256: "0123456789abcdef" + "ef".repeat(24), size: big.length }
            })
            var lv = null, art = null
            main.gameLevelLoaderFor(ctx)("big", function(r) { lv = r })
            top.serve("zDvZRwzmGameBigLevel1", big, false)
            tryVerify(function() { return lv !== null }, 3000, "a 600 KiB level stops at the progress event, before the end")
            verify(typeof lv === "string", String(lv))
            main.gameArtLoaderFor(ctx)("0123456789abcdef" + "ef".repeat(24), function(r) { art = r })
            top.serve("zDvZRwzmGameBigArt001", big, false)
            wait(400)
            compare(art, null, "600 KiB is within an art bundle's cap: still downloading")
            var more = new Uint8Array(1536 * 1024)
            top.ev("storageDownloadProgress", { success: true, sessionId: "zDvZRwzmGameBigArt001", chunk: Logic.bytesToBase64(more) })
            tryVerify(function() { return art !== null }, 3000, "past 2 MiB the bundle stops")
            verify(typeof art === "string", String(art))
        }
    }
}
