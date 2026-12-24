import QtQuick
import QtTest
import "qml"

// 0.5.0 with a fake Basecamp bridge: names are looked up only on a network profile with a registry,
// and only when Names reads that same registry; the official testnet (no registry yet) is refused
// with a plain message and no names.* call. Publish reads Basecamp 0.4's {ok, data, error} envelope.
Item {
    id: top
    width: 1200; height: 800
    property var calls: []
    property var requests: []
    property string profileName: "nameswallet-test"
    property string namesRegistry: "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA"
    property var intentAnswer: ({ ok: false, data: null, error: "cancelled" })
    property var resolveAnswers: [] // names.resolve answers in turn; the last one repeats
    readonly property var ours: ({ name: "nameswallet-test", label: "Names test network (lez.nameswallet.app)", rpc: "https://lez.nameswallet.app/", registry: "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA", zone_id: "", ready: true, problem: "", source: "built in", user_dir: "/u/.config/lns-browser/networks",
        networks: [{ name: "nameswallet-test", label: "Names test network (lez.nameswallet.app)", ready: true, source: "built in" }, { name: "lez-testnet", label: "Official LEZ testnet (testnet.lez.logos.co)", ready: false, source: "built in" }] })
    readonly property var official: ({ name: "lez-testnet", label: "Official LEZ testnet (testnet.lez.logos.co)", rpc: "https://testnet.lez.logos.co/", registry: "", zone_id: "52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb", ready: false,
        problem: "Official LEZ testnet (testnet.lez.logos.co) has no Names registry set yet, so lns:// names can't be looked up on it. Pick another network in Settings, or put the registry's program id in this network's profile.", source: "built in", user_dir: "/u/.config/lns-browser/networks", networks: [] })
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function request(intent, params, cb) {
            top.requests.push(intent)
            var a = top.intentAnswer
            Qt.callLater(function() { cb(a) })
        }
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method + (method === "config_set" ? "(" + args[0] + ")" : ""))
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "lns_browser_core" && method === "network_get") r = { success: true, value: top.profileName === "lez-testnet" ? top.official : top.ours }
            else if (mod === "lns_browser_core" && method === "config_set") {
                var want = JSON.parse(args[0]).network
                if (typeof want === "string") top.profileName = want || "nameswallet-test"
                r = { success: true, value: {} }
            }
            else if (mod === "names" && method === "get_config") r = { sequencer: "https://lez.nameswallet.app", names_sequencer: "https://lez.nameswallet.app", registry: top.namesRegistry }
            else if (mod === "names" && method === "resolve") r = top.resolveAnswers.length ? (top.resolveAnswers.length > 1 ? top.resolveAnswers.shift() : top.resolveAnswers[0]) : { success: true, value: null }
            else if (mod === "storage_module" && method === "isRunning") r = true
            else if (mod === "storage_module" && method === "peerId") r = { success: true, value: "16Ufakepeer" }
            else if (mod === "storage_module" && method === "network") r = { success: true, value: "logos.test" }
            var s = typeof r === "string" ? r : JSON.stringify(r)
            Qt.callLater(function() { cb(s) })
        }
    }
    Main { id: main; anchors.fill: parent }
    function called(prefix) { return top.calls.filter(function(c) { return c.indexOf(prefix) === 0 }) }
    function tabError() { var t = main.activeTab; return t && t.storageError ? String(t.storageError.message || "") : "" }
    function reloadNetwork() { main.networkProfile = null; main.namesCheckAt = 0 }

    TestCase {
        id: tc
        name: "NetworkProfile"
        when: windowShown
        function init() {
            top.calls = []
            top.requests = []
            top.profileName = "nameswallet-test"
            top.namesRegistry = "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA"
            top.resolveAnswers = []
            top.reloadNetwork()
            main.problem = ""
            main.notice = ""
        }
        function test_1_profile_loads_at_start_and_lookup_reaches_names() {
            main.openUrlInNativeTab("lns://web")
            tryVerify(function() { return top.called("names.resolve").length === 1 }, 8000, "names.resolve was asked")
            compare(top.called("lns_browser_core.network_get").length, 1)
            compare(top.called("names.get_config").length, 1)
            compare(main.namesCheck.state, "match")
            verify(main.networkSummaryText.indexOf("Names reads the same registry") !== -1, main.networkSummaryText)
        }
        function test_1b_an_answer_from_an_older_read_is_asked_again() {
            // Names (served.rs) answers from its last read while it reads the name again: a re-pointed name would open its
            // old record. The Browser asks again until the new read is in, and opens that.
            var old = { success: true, value: { name: "web", texts: { cid: "zDvZRwzmOldCid", "cid.sha256": "aa".repeat(32) } }, read_at: 1, updating: true }
            top.resolveAnswers = [old, old, { success: true, value: null }]
            main.openUrlInNativeTab("lns://web")
            tryVerify(function() { return top.called("names.resolve").length === 3 }, 8000, "asked three times")
            wait(1200)
            compare(top.called("names.resolve").length, 3, "and no more once the read was fresh")
            compare(top.called("storage_module.download").length + top.called("lns_browser_core.cache_get_verified").length, 0, "the old record was never opened")
        }
        function test_1c_a_read_that_stays_under_way_is_not_waited_on_for_ever() {
            top.resolveAnswers = [{ success: true, value: null, read_at: 1, updating: true }]
            main.openUrlInNativeTab("lns://web")
            tryVerify(function() { return top.called("names.resolve").length === 9 }, 10000, "1 + 8 tries")
            wait(1500)
            compare(top.called("names.resolve").length, 9, "then the last answer is used")
        }
        function test_2_official_testnet_without_registry_is_refused_plainly() {
            top.profileName = "lez-testnet"
            main.openUrlInNativeTab("lns://web")
            tryVerify(function() { return top.tabError() !== "" }, 8000, "an error is shown")
            verify(top.tabError().indexOf("Official LEZ testnet (testnet.lez.logos.co) has no Names registry set yet") === 0, top.tabError())
            compare(top.called("names.resolve").length, 0, "nothing was asked of Names")
            compare(top.called("names.get_config").length, 0)
            verify(main.networkSummaryText.indexOf("registry (none yet)") !== -1, main.networkSummaryText)
        }
        function test_3_names_on_another_registry_is_refused() {
            top.namesRegistry = "38jEfVV1RCyMzu1FGbYcCn5FqxCxKyY58VgzjruAh2gq"
            main.openUrlInNativeTab("lns://web")
            tryVerify(function() { return top.tabError() !== "" }, 8000, "an error is shown")
            verify(top.tabError().indexOf("Names looks names up in registry 38jEfV") === 0, top.tabError())
            verify(top.tabError().indexOf("Pick the same network in Names and in this browser's Settings") !== -1)
            compare(top.called("names.resolve").length, 0)
        }
        function test_4_switching_network_saves_it_and_reloads_the_profile() {
            main.openUrlInNativeTab("lns://web")
            tryVerify(function() { return main.networkProfile !== null && main.networkProfile.name === "nameswallet-test" }, 8000)
            top.calls = []
            main.useNetwork("lez-testnet")
            tryVerify(function() { return main.networkProfile !== null && main.networkProfile.name === "lez-testnet" }, 8000)
            compare(top.called('lns_browser_core.config_set({"network":"lez-testnet"})').length, 1)
            tryVerify(function() { return main.problem.indexOf("has no Names registry set yet") !== -1 }, 4000, main.problem)
        }
        function test_5_publish_reads_the_04_envelope() {
            top.intentAnswer = ({ ok: false, data: null, error: "cancelled" })
            main.notice = ""
            main.handoffToNames({ name: "web", html: "<p>hi</p>", return_app: "lns_browser" }, "Prepared on-chain HTML page.")
            tryVerify(function() { return main.problem !== "" }, 4000)
            compare(top.requests.length, 1)
            verify(main.problem.indexOf("Cancelled in Names") === 0, main.problem)
            verify(main.notice.indexOf("Published") === -1, "a cancelled publish is not reported as published")
            top.intentAnswer = ({ ok: true, data: {}, error: "" })
            main.problem = ""
            top.calls = []
            main.handoffToNames({ name: "web", html: "<p>hi</p>", return_app: "lns_browser" }, "Prepared on-chain HTML page.")
            // Success opens the published name, which looks it up again (that navigation then
            // replaces the notice); a failure would not navigate.
            tryVerify(function() { return top.requests.length === 2 && top.called("names.resolve").length === 1 }, 6000)
            compare(main.problem.indexOf("Cancelled"), -1)
        }
    }
}
