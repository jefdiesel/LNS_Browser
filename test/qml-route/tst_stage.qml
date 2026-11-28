import QtQuick
import QtTest
import "qml"
import "qml/logic.mjs" as Logic

// 0.4.13 with a fake Basecamp bridge: Storage's manifest answers are matched to the request that
// caused them (replay of the 0.4.12 log), Mix down is remembered for the session and re-checked
// in the background, page loads and the media card show each stage with real byte progress,
// Cancel stops the attempt, and folders are warmed only while fetching directly.
Item {
    id: top
    width: 1200; height: 800
    property var calls: []
    readonly property string html64: "PCFkb2N0eXBlIGh0bWw+PGh0bWw+PGJvZHk+PHA+aGk8L3A+PC9ib2R5PjwvaHRtbD4="
    readonly property string htmlSha: "47ec980fb61e89096a9c9fdd77c32444889a59cbb79d4eb3e9c7fc495a6675cd"
    readonly property string vidSha: "c6812e4b8031a683b71a1207dc8348c96bd85b8e2ea53c39eec70a4ef834bc44"
    readonly property string mixFail: "Failed to fetch manifest: Failed to fetch manifest zX after 10 attempts: All Mix lookup proxies failed (candidates=4)"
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
            else if (mod === "lns_browser_core" && method === "fetch_verified_media") r = { success: true, value: { mode: "basecamp", done: false, media_id: "media-7", session_id: "sess-7", cid: args[0], sha256: args[1], kind: args[2] } }
            else if (mod === "lns_browser_core" && method === "abort_staged_media") r = { success: true, value: { aborted: true, storage_cancelled: true } }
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
    function tab() { return main.tabs[main.findTabIndexById(main.activeNavTabId)] }
    function manifestCalls(cid, priv) { return top.called('lns_browser_core.storage_download_manifest(["' + cid + '","' + (priv ? "true" : "false") + '","false"])').length }
    property int seq: 500
    function freshNav() {
        var t = main.tabs[main.activeTabIndex]
        top.seq += 1
        main.patchTabById(t.id, { url: "lns://web/privacy/", kind: "lns", host: "web", siteBase: "lns://web", navSeq: top.seq, fetchRoute: "", storageError: null, loading: true, staticDoc: null, loadStage: null })
        main.activeNavTabId = t.id
        main.activeNavSeq = top.seq
        return t.id
    }
    function loadPage(cid, path) {
        var id = freshNav()
        main.startBasecampDownload(id, top.seq, cid, top.htmlSha, "lns://web", path || "/privacy/index.html", null, false, { purpose: "page", skipDiskCache: true })
        return id
    }
    function mixDown() { main.mixRouteState = ({ downUntil: Date.now() + 3600000, lastOkAt: 0 }) }

    TestCase {
        id: tc
        name: "Stages"
        when: windowShown
        function init() {
            tryCompare(main, "basecampStorageReady", true, 8000)
            main.privateOnlyFetch = false
            main.mixRouteState = ({ downUntil: 0, lastOkAt: 0 })
            main.bgMixProbe = null
            main.manifestLedger = Logic.createManifestLedger()
            main.mediaStateMap = ({})
            top.calls = []
        }

        // 0.4.12 log, lines 305-422: two probes; one fails over Mix and cascades the other down;
        // Storage's own late Mix failure for the second file must not end its direct lookup, and
        // the direct success must not count as "Mix answered".
        function test_1_replay_cascade_and_late_mix_failure() {
            var a = "zDvZRwzm6i98zauZiHDh7wLEvK16EAwEFRbR9z58YkWBowHEBvTY"
            var b = "zDvZRwzm1g8Zx5mUnQXiE7qqtDceEbJBdw4ECXwZNNS4B6gFX6eK"
            var id = top.loadPage(a, "/index.html")
            main.startBasecampDownload(id, top.seq, b, "ab".repeat(32), "lns://web", "/style.css", null, false, { purpose: "asset", assetKind: "css", skipDiskCache: true, task: { kind: "css", key: "/style.css", tabId: id, navSeq: top.seq, taskId: "t1" } })
            tryVerify(function() { return top.manifestCalls(a, true) === 1 && top.manifestCalls(b, true) === 1 }, 8000, "both probes asked")
            top.ev("storageDownloadManifestDone", { success: false, cid: a, error: top.mixFail })
            tryVerify(function() { return top.manifestCalls(a, false) === 1 && top.manifestCalls(b, false) === 1 }, 5000, "both go direct after one Mix failure")
            verify(main.mixRouteState.downUntil > Date.now() + 3000000, "Mix down is remembered for the session")
            // Storage's own Mix request for b fails later: b's direct lookup keeps waiting.
            top.ev("storageDownloadManifestDone", { success: false, cid: b, error: top.mixFail })
            wait(300)
            verify(main.directManifestWaits[b] !== undefined, "direct lookup of b still waiting")
            top.ev("storageDownloadManifestDone", { success: true, cid: b, manifest: { datasetSize: 6757 } })
            tryVerify(function() { return main.directManifestWaits[b] === undefined }, 3000)
            verify(main.mixRouteState.downUntil > Date.now(), "a direct success does not bring Mix back")
            compare(main.manifestSizes[b], 6757)
            // the next page: no probe at all
            top.calls = []
            top.loadPage("zDvZRwzmNextPage00001")
            tryVerify(function() { return top.manifestCalls("zDvZRwzmNextPage00001", false) === 1 }, 5000)
            compare(top.manifestCalls("zDvZRwzmNextPage00001", true), 0, "no 8 s probe for the next page")
        }

        function test_2_page_stages_file_and_bytes() {
            top.mixDown()
            var cid = "zDvZRwzmStagePage0001"
            top.loadPage(cid, "/privacy/index.html")
            tryVerify(function() { return top.tab().loadStage && top.tab().loadStage.step === "find" }, 5000)
            compare(top.tab().loadStage.file, "privacy/index.html")
            wait(2200)
            var line = Logic.formatLoadStage(top.tab().loadStage, Date.now())
            verify(/^Finding privacy\/index\.html directly… \([2-4] s\)$/.test(line), line)
            top.ev("storageDownloadManifestDone", { success: true, cid: cid, manifest: { datasetSize: 50 } })
            tryVerify(function() { return top.tab().loadStage.step === "download" }, 5000)
            compare(top.tab().loadStage.total, 50)
            top.ev("storageDownloadProgress", { success: true, sessionId: cid, chunk: top.html64 })
            tryVerify(function() { return top.tab().loadStage.bytes === 50 }, 3000, JSON.stringify(top.tab().loadStage))
            compare(Logic.formatLoadStage(top.tab().loadStage, Date.now()), "Downloading privacy/index.html: 50 of 50 B")
            console.log("STAGE " + line + " | " + Logic.formatLoadStage(top.tab().loadStage, Date.now()))
        }

        function test_3_mix_stage_while_probing() {
            var cid = "zDvZRwzmStageMix00001"
            top.loadPage(cid, "/index.html")
            tryVerify(function() { return top.tab().loadStage && top.tab().loadStage.step === "mix" }, 5000)
            verify(Logic.formatLoadStage(top.tab().loadStage, Date.now()).indexOf("Trying the private route (Mix) for index.html…") === 0)
            top.ev("storageDownloadManifestDone", { success: true, cid: cid })
            tryVerify(function() { return top.tab().loadStage.step === "download" }, 5000)
        }

        function test_4_background_mix_check() {
            main.startBackgroundMixProbe()
            verify(main.bgMixProbe !== null)
            var pcid = main.bgMixProbe.cid
            verify(/^zDv[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(pcid), pcid)
            tryVerify(function() { return top.manifestCalls(pcid, true) === 1 }, 3000, "made-up CID asked over Mix only")
            compare(top.manifestCalls(pcid, false), 0)
            top.ev("storageDownloadManifestDone", { success: false, cid: pcid, error: top.mixFail })
            tryVerify(function() { return main.bgMixProbe === null }, 3000)
            verify(main.mixRouteState.downUntil > Date.now(), "still down")
            main.startBackgroundMixProbe()
            var p2 = main.bgMixProbe.cid
            verify(p2 !== pcid)
            top.ev("storageDownloadManifestDone", { success: false, cid: p2, error: "Failed to fetch manifest " + p2 + " after 10 attempts: Block not found" })
            tryVerify(function() { return main.mixRouteState.downUntil === 0 }, 3000, "Mix answered 'not found': it works again")
            // One check at a time: a check still open after 3 min (relays timing out) is not stacked.
            main.startBackgroundMixProbe()
            var p3 = main.bgMixProbe.cid
            main.bgMixProbe = ({ cid: p3, startedAt: Date.now() - 3 * 60 * 1000 })
            top.calls = []
            main.startBackgroundMixProbe()
            wait(300)
            compare(top.called("lns_browser_core.storage_download_manifest").length, 0, "no second Mix request while one is open")
            compare(main.bgMixProbe.cid, p3)
        }

        function test_5_media_stages_progress_and_cancel() {
            top.mixDown()
            var vcid = "zDvZRwzmStageVideo001"
            main.activeManifest = { index: "/index.html", files: { "/app.mp4": { cid: vcid, sha256: top.vidSha, size: 0 } } }
            main.requestVerifiedMediaPlayback("/app.mp4", "video", "", 0)
            var st = function() { return main.mediaStateMap["/app.mp4"] || {} }
            compare(st().status, "loading")
            compare(st().stage, "find", "direct lookup shown at once")
            tryVerify(function() { return top.manifestCalls(vcid, false) === 1 }, 5000)
            top.ev("storageDownloadManifestDone", { success: true, cid: vcid, manifest: { datasetSize: 1200000 } })
            tryVerify(function() { return top.called("lns_browser_core.fetch_verified_media").length === 1 }, 5000)
            compare(st().stage, "download")
            compare(st().total, 1200000, "total from the manifest")
            wait(300)
            top.ev("storageDownloadProgress", { success: true, sessionId: "sess-7", bytes: 400000, total: 1200000 })
            tryVerify(function() { return st().bytes === 400000 }, 3000)
            var meta = Logic.formatMediaPlaceholderA11y({ kind: "media", tag: "video", src_path: "/app.mp4" }, st(), 50, Date.now())
            compare(meta.statusDescription, "Downloading the video: 0.4 of 1.1 MB")
            compare(meta.playButtonText, "Downloading 33%")
            // Cancel: the core aborts (and cancels Storage's session); a late done is ignored.
            main.cancelVerifiedMediaPlayback("/app.mp4")
            compare(st().status, "idle")
            tryVerify(function() { return top.called('lns_browser_core.abort_staged_media(["media-7"])').length === 1 }, 3000)
            top.ev("storageDownloadDone", { sessionId: "sess-7", success: true })
            wait(300)
            compare(top.called("lns_browser_core.finalize_staged_media").length, 0, "cancelled: never checked or opened")
            compare(st().status, "idle")
            console.log("MEDIA " + meta.statusDescription + " | " + meta.playButtonText)
        }

        function test_6_cancel_before_download_starts() {
            top.mixDown()
            var vcid = "zDvZRwzmStageVideo002"
            main.activeManifest = { index: "/index.html", files: { "/app.mp4": { cid: vcid, sha256: top.vidSha, size: 0 } } }
            main.requestVerifiedMediaPlayback("/app.mp4", "video", "", 0)
            tryVerify(function() { return top.manifestCalls(vcid, false) === 1 }, 5000)
            main.cancelVerifiedMediaPlayback("/app.mp4")
            top.ev("storageDownloadManifestDone", { success: true, cid: vcid })
            wait(500)
            compare(top.called("lns_browser_core.fetch_verified_media").length, 0, "Cancel during the lookup: no download starts")
            compare((main.mediaStateMap["/app.mp4"] || {}).status, "idle")
        }

        function test_7_prewarm_only_when_direct() {
            var sha = "ab".repeat(32)
            var list = { index: "index.html", entries: [
                { name: "index.html", kind: "file", cid: "zDvZRwzmWarmIndex0001", sha256: sha },
                { name: "style.css", kind: "file", cid: "zDvZRwzmWarmCss000001", sha256: sha },
                { name: "clip.mp4", kind: "file", cid: "zDvZRwzmWarmClip00001", sha256: sha } ] }
            var id = top.freshNav()
            main.prewarmFolder(id, top.seq, list, 0)
            wait(300)
            compare(top.called("lns_browser_core.storage_download_manifest").length, 0, "Mix may work: nothing warmed")
            top.mixDown()
            main.prewarmFolder(id, top.seq, list, 0)
            tryVerify(function() { return top.manifestCalls("zDvZRwzmWarmIndex0001", false) === 1 && top.manifestCalls("zDvZRwzmWarmCss000001", false) === 1 }, 3000)
            tryVerify(function() { return top.manifestCalls("zDvZRwzmWarmClip00001", false) === 1 }, 3000, "media manifest warmed (Play starts at once)")
            compare(top.called("lns_browser_core.storage_download_chunks").length, 0, "only manifests, no file data")
            main.prewarmFolder(id, top.seq, list, 0)
            wait(200)
            compare(top.manifestCalls("zDvZRwzmWarmIndex0001", false), 1, "asked once per session")
            main.privateOnlyFetch = true
            main.prewarmFolder(id, top.seq, { entries: [{ name: "b.html", kind: "file", cid: "zDvZRwzmWarmPriv00001", sha256: sha }] }, 0)
            wait(200)
            compare(top.manifestCalls("zDvZRwzmWarmPriv00001", false), 0, "never with Only fetch privately")
        }
    }
}
