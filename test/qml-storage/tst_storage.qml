import QtQuick
import QtTest
import "qml"

// Basecamp starts storage_module itself; the browser's start() lands while that start is still
// running, gets false ("node is busy") and no storageStart event. The browser must still become
// ready once the node is up (0.4.8 fix: readiness poll).
Item {
    id: top
    width: 1200; height: 800
    property bool nodeUp: false
    property int startCalls: 0
    property int isRunningCalls: 0
    QtObject {
        id: logos
        function onModuleEvent(m, e) {}
        function callModuleAsync(mod, method, args, cb, timeout) {
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "storage_module" && method === "isRunning") { top.isRunningCalls++; r = top.nodeUp }
            else if (mod === "storage_module" && method === "loadConfigOrDefault") r = "{}"
            else if (mod === "storage_module" && method === "init") r = true
            else if (mod === "storage_module" && method === "start") { top.startCalls++; r = top.nodeUp }
            else if (mod === "storage_module" && method === "peerId") r = { success: true, value: top.nodeUp ? "16Ufakepeer" : "" }
            else if (mod === "storage_module" && method === "network") r = { success: true, value: "logos.test" }
            var s = typeof r === "string" ? r : JSON.stringify(r)
            Qt.callLater(function() { cb(s) })
        }
    }
    Main { id: main; anchors.fill: parent }

    TestCase {
        name: "StorageReady"
        when: windowShown
        function test_busy_start_then_ready() {
            wait(1500)
            console.log("STORAGE t1.5 backend=" + main.storageBackend + " starting=" + main.basecampStorageStarting + " ready=" + main.basecampStorageReady + " startCalls=" + top.startCalls)
            compare(main.storageBackend, "basecamp")
            verify(top.startCalls >= 1, "browser asked storage to start")
            verify(!main.basecampStorageReady, "not ready while the node is busy")
            top.nodeUp = true   // Basecamp's own start finishes; no storageStart event reaches the browser
            tryVerify(function() { return main.basecampStorageReady }, 8000, "browser notices the node is up without an event")
            console.log("STORAGE ready=" + main.basecampStorageReady + " peer=" + main.basecampPeerId + " isRunningCalls=" + top.isRunningCalls + " startCalls=" + top.startCalls)
        }
    }
}
