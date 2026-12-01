import QtQuick
import QtTest
import "qml"

// Full sequence as seen on a user's Mac: Basecamp's own storage start is still bootstrapping, the
// browser's start() gets false, lns://web is opened (still starting), then storageStart fires
// and the user presses Retry. Logs every bridge call so versions can be compared.
Item {
    id: top
    width: 1200; height: 800
    property bool nodeUp: false
    property var calls: []
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method)
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: true, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "lns_browser_core" && method === "storage_connect_peer") r = { success: true, value: true }
            else if (mod === "storage_module" && method === "isRunning") r = top.nodeUp
            else if (mod === "storage_module" && method === "loadConfigOrDefault") r = "{}"
            else if (mod === "storage_module" && method === "init") r = true
            else if (mod === "storage_module" && method === "start") r = top.nodeUp
            else if (mod === "storage_module" && method === "peerId") r = { success: true, value: top.nodeUp ? "16Ufakepeer" : "" }
            else if (mod === "storage_module" && method === "network") r = { success: true, value: "logos.test" }
            // 0.5.0: the network profile names are looked up on, and Names on the same registry.
            else if (mod === "lns_browser_core" && method === "network_get") r = { success: true, value: { name: "nameswallet-test", rpc: "https://lez.nameswallet.app/", registry: "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA", networks: [] } }
            else if (mod === "names" && method === "get_config") r = { registry: "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA" }
            else if (mod === "names" && method === "resolve") r = { success: true, value: { name: "web", texts: { cid: "zDvZRwzmFakeCid0001", "cid.sha256": "aa".repeat(32), "cid.type": "links" } } }
            var s = typeof r === "string" ? r : JSON.stringify(r)
            Qt.callLater(function() { cb(s) })
        }
    }
    Main { id: main; anchors.fill: parent }
    function state(tag) {
        var t = main.activeTab
        console.log("SEQ " + tag + " ready=" + main.basecampStorageReady + " starting=" + main.basecampStorageStarting + " backend=" + main.storageBackend
            + " err=" + (t && t.storageError ? t.storageError.message : "-") + " loading=" + (t ? t.loading : "-"))
    }
    TestCase {
        name: "StorageSeq"
        when: windowShown
        function test_seq() {
            wait(1200); top.state("boot")
            main.openUrlInNativeTab("lns://web"); wait(1500); top.state("open-before-up")
            top.calls = []
            top.nodeUp = true
            logos.moduleEventReceived("storage_module", "storageStart", ['{"success":true,"message":""}'])
            wait(2500); top.state("after-event")
            top.calls = []
            if (main.activeTab) main.navigateInActiveTab(main.activeTab.url, false)
            wait(2500); top.state("after-retry")
            console.log("SEQ calls after retry: " + top.calls.join(" "))
        }
    }
}
