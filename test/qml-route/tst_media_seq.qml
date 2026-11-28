import QtQuick
import QtTest
import "qml"

// Basecamp Storage path for Play, with a fake bridge: fetch_verified_media stages the file,
// storageDownloadDone (only for our session) -> finalize_staged_media -> open_verified_media(token).
// A hash mismatch from finalize never reaches open. Captions come back as text.
Item {
    id: top
    width: 1200; height: 800
    property var calls: []
    property bool finalizeFails: false
    readonly property string sha: "c6812e4b8031a683b71a1207dc8348c96bd85b8e2ea53c39eec70a4ef834bc44"
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method + "(" + JSON.stringify(args) + ")")
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "lns_browser_core" && method === "storage_connect_peer") r = { success: true, value: true }
            else if (mod === "lns_browser_core" && method === "fetch_verified_media") {
                if (args[2] === "captions") r = { success: true, value: { mode: "basecamp", done: true, verified: true, kind: "captions", vtt_text: "WEBVTT\n\n00:00.000 --> 00:05.000\nThe Names Wallet home screen.\n" } }
                else r = { success: true, value: { mode: "basecamp", done: false, media_id: "media-1", session_id: "sess-1", cid: args[0], sha256: args[1], kind: args[2] } }
            }
            else if (mod === "lns_browser_core" && method === "storage_download_manifest") {
                // 0.4.11: the private probe fails (Mix down); the direct manifest lookup answers.
                if (args[1] === "true") r = { success: false, error: "storage_module.downloadManifest refused: Mix down" }
                else { r = { success: true, value: true }; var mcid = args[0]; Qt.callLater(function() { logos.moduleEventReceived("storage_module", "storageDownloadManifestDone", [JSON.stringify({ success: true, cid: mcid })]) }) }
            }
            else if (mod === "lns_browser_core" && method === "finalize_staged_media") r = top.finalizeFails
                ? { success: false, error: "SHA-256 mismatch for media file (deleted tampered staging file)" }
                : { success: true, value: { verified: true, token: "m0123456789abcdef", sha256: top.sha, size: 1195446, ext: "mp4", mime: "video/mp4", duration_ms: 44000 } }
            else if (mod === "lns_browser_core" && method === "open_verified_media") r = { success: true, value: { opened: true, token: args[0], size: 1195446, duration_ms: 44000 } }
            else if (mod === "lns_browser_core" && method === "abort_staged_media") r = { success: true, value: { aborted: true } }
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
    function called(prefix) { return top.calls.filter(function(c) { return c.indexOf(prefix) === 0 }) }
    function st() { return main.mediaStateMap["/app.mp4"] || {} }
    function done(sid, ok) { logos.moduleEventReceived("storage_module", "storageDownloadDone", [JSON.stringify({ sessionId: sid, success: ok })]) }

    TestCase {
        name: "MediaSeq"
        when: windowShown
        function init() {
            tryCompare(main, "basecampStorageReady", true, 8000)
            main.activeManifest = { index: "/index.html", files: {
                "/app.mp4": { cid: "zDvZRwzmFakeVideo0001", sha256: top.sha, size: 0 },
                "/captions.vtt": { cid: "zDvZRwzmFakeVtt00001", sha256: "07d413808851ecdce5e7348408c1d4cdc2ca6d90b3acf014b24ed9748ffce8cd", size: 579 } } }
            main.mediaStateMap = ({})
            top.calls = []
        }
        function test_play_staged_then_opened_by_token() {
            top.finalizeFails = false
            main.requestVerifiedMediaPlayback("/app.mp4", "video", "/captions.vtt", 0)
            tryVerify(function() { return top.called("lns_browser_core.fetch_verified_media").length === 1 }, 10000)
            compare(top.st().status, "loading")
            verify(top.called("lns_browser_core.fetch_verified_media")[0].indexOf(top.sha) !== -1, "pinned hash passed to the core")
            top.done("sess-other", true)
            wait(300)
            compare(top.called("lns_browser_core.finalize_staged_media").length, 0, "another session's download is ignored")
            compare(top.st().status, "loading")
            top.done("sess-1", true)
            tryVerify(function() { return top.called("lns_browser_core.open_verified_media").length === 1 }, 5000)
            compare(top.called("lns_browser_core.finalize_staged_media")[0], 'lns_browser_core.finalize_staged_media(["media-1","' + top.sha + '"])')
            compare(top.called("lns_browser_core.open_verified_media")[0], 'lns_browser_core.open_verified_media(["m0123456789abcdef"])')
            tryVerify(function() { return top.st().status === "opened" }, 3000, "status " + top.st().status)
            compare(top.st().durationMs, 44000)
            compare(top.st().size, 1195446)
            compare(top.called("lns_browser_core.fetch_verified_media").filter(function(c) { return c.indexOf("captions") !== -1 }).length, 0, "captions are not fetched on Play")
            console.log("SEQ calls: " + top.calls.filter(function(c) { return c.indexOf("lns_browser_core.") === 0 && c.indexOf("media") !== -1 }).join(" | "))
        }
        function test_mismatch_never_opens() {
            top.finalizeFails = true
            main.requestVerifiedMediaPlayback("/app.mp4", "video", "", 0)
            tryVerify(function() { return top.called("lns_browser_core.fetch_verified_media").length === 1 }, 10000)
            wait(300) // the fake core's reply registers the staged fetch on the next tick
            top.done("sess-1", true)
            tryVerify(function() { return top.st().status === "error" }, 5000)
            compare(top.called("lns_browser_core.open_verified_media").length, 0)
            verify(String(top.st().error).indexOf("SHA-256") !== -1, top.st().error)
        }
        function test_links_site_play_resolves_from_root_list() {
            // lns://android is an lns-links/1 site: no manifest, files come from the root list
            main.activeManifest = null
            var app = { kind: "file", name: "app.mp4", cid: "zDvZRwzm1g8Zx5mUnQXiE7qqtDceEbJBdw4ECXwZNNS4B6gFX6eK", sha256: top.sha }
            var idx = { kind: "file", name: "index.html", cid: "zDvZRwzmFakeIndex0001", sha256: "ab".repeat(32) }
            main.activeRootList = { index: "index.html", title: "", entries: [idx, app], byName: { "index.html": idx, "app.mp4": app } }
            top.finalizeFails = false
            main.requestVerifiedMediaPlayback("/app.mp4", "video", "/captions.vtt", 0)
            tryVerify(function() { return top.called("lns_browser_core.fetch_verified_media").length === 1 }, 10000)
            compare(top.called("lns_browser_core.fetch_verified_media")[0], 'lns_browser_core.fetch_verified_media(["zDvZRwzm1g8Zx5mUnQXiE7qqtDceEbJBdw4ECXwZNNS4B6gFX6eK","' + top.sha + '","video","0","false"])')
            wait(300)
            top.done("sess-1", true)
            tryVerify(function() { return top.called("lns_browser_core.open_verified_media").length === 1 }, 5000)
            tryVerify(function() { return top.st().status === "opened" }, 3000)
            // a file the root list does not have is refused without a fetch
            top.calls = []
            main.requestVerifiedMediaPlayback("/other.mp4", "video", "", 0)
            wait(300)
            compare(top.called("lns_browser_core.fetch_verified_media").length, 0)
            verify((main.mediaStateMap["/other.mp4"] || {}).status === "error", JSON.stringify(main.mediaStateMap["/other.mp4"]))
            main.activeRootList = null
        }
        function test_captions_text() {
            main.requestMediaCaptions("/captions.vtt", "English", "app.mp4")
            tryCompare(main, "captionsText", "0:00 – 0:05  The Names Wallet home screen.", 10000)
            verify(main.captionsStatus.indexOf("Checked against its SHA-256 hash") === 0)
            main.captionsPanelOpen = false
        }
    }
}
