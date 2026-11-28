import QtQuick
import QtTest
import "qml"

// 0.4.11 fetch route with a fake Basecamp bridge: private (Mix) probe first; direct fallback
// (isPrivate=false) when the probe fails or times out, labelled on the tab; Only fetch privately
// refuses instead; a private download that fails after a good probe is retried directly.
Item {
    id: top
    width: 1200; height: 800
    property var calls: []
    property bool probeCallFails: false
    readonly property string html64: "PCFkb2N0eXBlIGh0bWw+PGh0bWw+PGJvZHk+PHA+aGk8L3A+PC9ib2R5PjwvaHRtbD4="
    readonly property string htmlSha: "47ec980fb61e89096a9c9fdd77c32444889a59cbb79d4eb3e9c7fc495a6675cd"
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method + "(" + JSON.stringify(args) + ")")
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "lns_browser_core" && method === "storage_download_manifest") r = top.probeCallFails ? { success: false, error: "storage_module.downloadManifest refused: x" } : { success: true, value: true }
            else if (mod === "lns_browser_core" && method === "storage_download_chunks") r = { success: true, value: args[0] }
            else if (mod === "lns_browser_core" && method === "config_set") r = { success: true, value: { private_only: JSON.parse(args[0]).private_only === true } }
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
    property int seq: 100
    function freshNav() {
        var t = main.tabs[main.activeTabIndex]
        top.seq += 1
        main.patchTabById(t.id, { url: "lns://web", kind: "lns", host: "web", siteBase: "lns://web", navSeq: top.seq, fetchRoute: "", storageError: null })
        main.activeNavTabId = t.id
        main.activeNavSeq = top.seq
        return t.id
    }
    function loadPage(cid) {
        var id = freshNav()
        main.startBasecampDownload(id, top.seq, cid, top.htmlSha, "lns://web", "/", null, false, { purpose: "page", skipDiskCache: true })
    }
    function directManifestOk(cid) {
        tc.tryVerify(function() { return top.called('lns_browser_core.storage_download_manifest(["' + cid + '","false","false"])').length === 1 }, 8000, "direct manifest asked for " + cid)
        tc.compare(top.called("lns_browser_core.storage_download_chunks").filter(function(c) { return c.indexOf(cid) !== -1 }).length, 0, "no download before the manifest is in")
        top.ev("storageDownloadManifestDone", { success: true, cid: cid, manifest: { datasetSize: 50 } })
    }
    function finishPage(cid) {
        top.ev("storageDownloadProgress", { success: true, sessionId: cid, chunk: top.html64 })
        top.ev("storageDownloadDone", { success: true, sessionId: cid })
    }

    TestCase {
        id: tc
        name: "FetchRoute"
        when: windowShown
        function init() {
            tryCompare(main, "basecampStorageReady", true, 8000)
            main.privateOnlyFetch = false
            main.mixRouteState = ({ downUntil: 0, lastOkAt: 0 })
            top.probeCallFails = false
            top.calls = []
        }
        function test_1_probe_answers_then_private_download() {
            var cid = "zDvZRwzmRoutePriv0001"
            top.loadPage(cid)
            tryVerify(function() { return top.called("lns_browser_core.storage_download_manifest").length === 1 }, 8000)
            compare(top.called("lns_browser_core.storage_download_manifest")[0], 'lns_browser_core.storage_download_manifest(["' + cid + '","true","false"])')
            compare(top.called("lns_browser_core.storage_download_chunks").length, 0, "nothing downloads before the probe answers")
            top.ev("storageDownloadManifestDone", { success: true, cid: cid, manifest: { datasetSize: 50 } })
            tryVerify(function() { return top.called("lns_browser_core.storage_download_chunks").length === 1 }, 5000)
            compare(top.called("lns_browser_core.storage_download_chunks")[0], 'lns_browser_core.storage_download_chunks(["' + cid + '","false","65536","true","false"])')
            top.finishPage(cid)
            tryVerify(function() { return top.tab().fetchRoute === "private" }, 5000, "route " + top.tab().fetchRoute)
            verify(main.activeFetchRoute.text.indexOf("Fetched privately") === 0, main.activeFetchRoute.text)
            console.log("ROUTE private: " + top.calls.filter(function(c) { return c.indexOf("storage_download") !== -1 }).join(" | "))
        }
        function test_2_probe_fails_direct_and_labelled() {
            var cid = "zDvZRwzmRouteDirect01"
            top.loadPage(cid)
            tryVerify(function() { return top.called("lns_browser_core.storage_download_manifest").length === 1 }, 8000)
            top.ev("storageDownloadManifestDone", { success: false, cid: cid, error: "All Mix lookup proxies failed (candidates=4)" })
            top.directManifestOk(cid)
            tryVerify(function() { return top.called("lns_browser_core.storage_download_chunks").length === 1 }, 5000)
            compare(top.called("lns_browser_core.storage_download_chunks")[0], 'lns_browser_core.storage_download_chunks(["' + cid + '","false","65536","false","false"])')
            top.finishPage(cid)
            tryVerify(function() { return top.tab().fetchRoute === "direct" }, 5000)
            compare(main.activeFetchRoute.text, "Fetched directly: connected peers can see which site you opened")
            verify(main.mixRouteState.downUntil > Date.now(), "Mix failure remembered")
            // The next file goes direct at once, with no new probe.
            top.calls = []
            top.loadPage("zDvZRwzmRouteDirect02")
            top.directManifestOk("zDvZRwzmRouteDirect02")
            tryVerify(function() { return top.called("lns_browser_core.storage_download_chunks").length === 1 }, 5000)
            compare(top.called('lns_browser_core.storage_download_manifest(["zDvZRwzmRouteDirect02","true"').length, 0, "no new private probe while Mix is remembered down")
            verify(top.called("lns_browser_core.storage_download_chunks")[0].indexOf('"65536","false","false"]') !== -1)
        }
        function test_3_probe_timeout_goes_direct() {
            var cid = "zDvZRwzmRouteTimeout1"
            top.loadPage(cid)
            tryVerify(function() { return top.called("lns_browser_core.storage_download_manifest").length === 1 }, 8000)
            wait(5000)
            compare(top.called('lns_browser_core.storage_download_manifest(["' + cid + '","false"').length, 0, "still waiting for Mix at 5 s")
            tryVerify(function() { return top.called('lns_browser_core.storage_download_manifest(["' + cid + '","false","false"])').length === 1 }, 8000, "direct lookup after the probe timeout")
            // The abandoned probe's own failure arrives later: it must not end the direct lookup.
            top.ev("storageDownloadManifestDone", { success: false, cid: cid, error: "All Mix lookup proxies failed (candidates=4)" })
            wait(500)
            compare(top.called("lns_browser_core.storage_download_chunks").length, 0, "direct lookup still waiting")
            verify(top.tab().storageError === null || top.tab().storageError === undefined, "no error from the late private failure")
            top.ev("storageDownloadManifestDone", { success: true, cid: cid })
            tryVerify(function() { return top.called("lns_browser_core.storage_download_chunks").length === 1 }, 5000, "direct download after the manifest")
            verify(top.called("lns_browser_core.storage_download_chunks")[0].indexOf('"65536","false","false"]') !== -1)
        }
        function test_4_private_only_refuses() {
            main.privateOnlyFetch = true
            var cid = "zDvZRwzmRouteRefuse01"
            top.loadPage(cid)
            tryVerify(function() { return top.called("lns_browser_core.storage_download_manifest").length === 1 }, 8000)
            top.ev("storageDownloadManifestDone", { success: false, cid: cid, error: "MixProtocol is not ready" })
            tryVerify(function() { return top.tab().storageError !== null && top.tab().storageError !== undefined }, 5000)
            verify(String(top.tab().storageError.message).indexOf("Private route unavailable") === 0, top.tab().storageError.message)
            wait(2500)
            compare(top.called("lns_browser_core.storage_download_chunks").length, 0, "never fetched directly")
            compare(top.tab().fetchRoute, "")
            // Mix still down: the next page is refused at once, with no probe.
            top.calls = []
            top.loadPage("zDvZRwzmRouteRefuse02")
            tryVerify(function() { return top.tab().storageError && String(top.tab().storageError.message).indexOf("Private route unavailable") !== -1 }, 5000)
            compare(top.called("lns_browser_core.storage_download_manifest").length, 0)
            compare(top.called("lns_browser_core.storage_download_chunks").length, 0)
            console.log("ROUTE refused: " + top.tab().storageError.message)
        }
        function test_5_private_download_fails_then_direct_once() {
            var cid = "zDvZRwzmRouteRetry001"
            top.loadPage(cid)
            tryVerify(function() { return top.called("lns_browser_core.storage_download_manifest").length === 1 }, 8000)
            top.ev("storageDownloadManifestDone", { success: true, cid: cid })
            tryVerify(function() { return top.called("lns_browser_core.storage_download_chunks").length === 1 }, 5000)
            top.ev("storageDownloadDone", { success: false, sessionId: cid, error: "Failed to fetch block" })
            tryVerify(function() { return top.called("lns_browser_core.storage_download_chunks").length === 2 }, 5000)
            verify(top.called("lns_browser_core.storage_download_chunks")[1].indexOf('"65536","false","false"]') !== -1, top.called("lns_browser_core.storage_download_chunks")[1])
            top.finishPage(cid)
            tryVerify(function() { return top.tab().fetchRoute === "direct" }, 5000)
        }
        function test_6_setting_saved_through_core() {
            main.setPrivateOnlyFetch(true)
            tryVerify(function() { return top.called("lns_browser_core.config_set").length === 1 }, 3000)
            compare(top.called("lns_browser_core.config_set")[0], 'lns_browser_core.config_set(["{\\"private_only\\":true}"])')
            compare(main.privateOnlyFetch, true)
            main.setPrivateOnlyFetch(false)
        }
    }
}
