import QtQuick
import QtTest
import "qml"
import "qml/logic.mjs" as Logic
import "qml/game/sim.mjs" as Sim
import "qml/game/replay.mjs" as Replay
import "../qml-game/testsplit3.mjs" as T3
import "../qml-game/scripts.mjs" as Scripts

// The Finisher claim through the Browser (Main.qml), with a fake Basecamp bridge: a won run of a split v3 game opened
// from a root list goes to logos.request("lez.game.finish", { version, game_root, game_id, name, title, replay }) with
// string params only; the provider's message shows under the button; no provider says "Install Logos Pioneers to
// claim"; an answer after the player closed goes nowhere. gameClaimSource pins the root list's CID only when there
// is one (not a manifest, not an on-chain root list).
Item {
    id: top
    width: 1200; height: 800
    property var calls: []
    property var requests: []
    property string answerMode: "ok"   // "ok" | "provider-no" | "unavailable" | "hold"
    property var held: null
    readonly property string rootCid: "zz3MgqSM54y6SE7jgmRz8Dx3bAWbfHkGDFY3hK94ZXgtTRx8Pm2rD"
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function request(intent, params, cb) {
            top.requests.push({ intent: intent, params: params })
            if (top.answerMode === "hold") { top.held = cb; return }
            var env = top.answerMode === "ok" ? { ok: true, data: { ok: true, message: "Stored as z7Fake; the referee checks your run.", replay_cid: "z7Fake" } }
                : top.answerMode === "provider-no" ? { ok: true, data: { ok: false, message: "No account picked.", replay_cid: "" } }
                : { ok: false, error: "unavailable" }
            Qt.callLater(function() { cb(env) })
        }
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method + "(" + JSON.stringify(args) + ")")
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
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

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        return null
    }
    function files() { return T3.fixtureFiles("ok") }

    TestCase {
        id: tc
        name: "GameFinish"
        when: windowShown

        function init() {
            tryCompare(main, "basecampStorageReady", true, 8000)
            top.requests = []
            top.answerMode = "ok"
            top.held = null
            var t = main.tabs[main.activeTabIndex]
            main.patchTabById(t.id, { url: "lns://manings/", kind: "lns", host: "manings", siteBase: "lns://manings", navSeq: 990, loading: false })
            main.activeNavTabId = t.id
            main.activeNavSeq = 990
        }
        function cleanup() { main.closeGameTest() }

        /** Opens the "ok" fixture in the Browser's game player (sync loaders), as openGamePage would. */
        function openGame(root, name) {
            main.showGamePlayer({
                split: true, bytes: top.files()["game.hpk"], title: "game.hpk · levels fetched by name",
                loader: function(key, done) { done(top.files()["levels/" + key + ".hpk"] || "no such level") },
                artLoader: function(sha, done) { done(top.files()["art/" + sha.slice(0, 16) + ".hpk"] || "no such file") },
                root: root, name: name
            })
            var ld = findByName(main, "lnsGameTestLoader")
            tryVerify(function() { return ld.item !== null && ld.item.loaded }, 5000, "the game opens")
            var p = ld.item
            p.autoRun = false
            if (p.selecting) p.pickLook(2)
            return p
        }
        function win(p) { compare(p.runInputs(Scripts.qmlScript().inputs), 1806); compare(p.statusText, "WON") }

        function test_1_the_claim_goes_to_lez_game_finish_with_string_params() {
            var p = openGame(top.rootCid, "manings")
            compare(p.gameRoot, top.rootCid)
            compare(p.gameName, "manings")
            compare(p.browserVersion, main.browserVersion)
            compare(p.claimMaxBytes, Math.min(Replay.MAX_BYTES, Logic.INTENT_MAX_STRING_CHARS), "Basecamp's one-string cap")
            win(p)
            verify(p.finish !== null)
            verify(p.claim())
            compare(top.requests.length, 1)
            var rq = top.requests[0]
            compare(rq.intent, "lez.game.finish")
            var keys = Object.keys(rq.params).sort()
            compare(keys.join(","), "game_id,game_root,name,replay,title,version")
            for (var i = 0; i < keys.length; i++) compare(typeof rq.params[keys[i]], "string", keys[i] + " is a string")
            compare(rq.params.version, "1")
            compare(rq.params.game_root, top.rootCid)
            compare(rq.params.game_id, "ad0cb34934521ab9f8def04f77793ed9")
            compare(rq.params.name, "manings")
            compare(rq.params.title, "Starter pack")
            compare(rq.params.replay, p.finish.replay)
            var r = Replay.parseReplay(rq.params.replay)
            verify(r.ok, r.why)
            compare(r.replay.root, top.rootCid); compare(r.replay.name, "manings"); compare(r.replay.browser, main.browserVersion); compare(r.replay.look, 2)
            compare(r.replay.engine, Sim.RULES)
            compare(r.replay.end.hash, "sewers-1 92fb8ed8")
            compare(p.claimState, "sending")
            tryCompare(p, "claimState", "sent", 3000)
            compare(p.claimMessage, "Stored as z7Fake; the referee checks your run.")
            compare(findByName(p, "lnsGameClaimMessage").text, p.claimMessage)
        }

        function test_2_no_provider_and_a_provider_that_says_no() {
            var p = openGame(top.rootCid, "manings")
            win(p)
            top.answerMode = "unavailable"
            verify(p.claim())
            tryCompare(p, "claimState", "failed", 3000)
            compare(p.claimMessage, "To claim, install or update Logos Pioneers (0.7.2 or later)")
            main.closeGameTest()
            p = openGame(top.rootCid, "")
            win(p)
            top.answerMode = "provider-no"
            verify(p.claim())
            tryCompare(p, "claimState", "failed", 3000)
            compare(p.claimMessage, "No account picked.")
            compare(top.requests[top.requests.length - 1].params.name, "")
        }

        function test_3_an_answer_after_the_player_closed_goes_nowhere() {
            var p = openGame(top.rootCid, "manings")
            win(p)
            top.answerMode = "hold"
            verify(p.claim())
            verify(top.held !== null)
            main.closeGameTest()
            tryVerify(function() { return findByName(main, "lnsGameTestLoader").item === null }, 3000)
            top.held({ ok: true, data: { ok: true, message: "late", replay_cid: "" } }) // must not throw
            var q = openGame(top.rootCid, "manings")
            compare(q.claimState, "")
            compare(q.claimMessage, "")
        }

        function test_4_no_root_list_no_claim() {
            var p = openGame("", "manings")
            win(p)
            compare(p.finish, null)
            verify(!p.claim())
            compare(top.requests.length, 0)
        }

        function test_5_which_root_a_game_is_bound_to() {
            var t = main.tabs[main.activeTabIndex]
            main.activeRootList = { ok: true, entries: [] }
            var links = main.gameClaimSource({ tabId: t.id, fromLinks: true, rootCid: top.rootCid, cid: "zGameFile" })
            compare(links.root, top.rootCid, "a root list in Storage")
            compare(links.name, "manings")
            compare(main.gameClaimSource({ tabId: t.id, fromLinks: true, rootCid: "zGameFile", cid: "zGameFile" }).root, "",
                "an on-chain root list has no CID: rootCid fell back to the file's own")
            compare(main.gameClaimSource({ tabId: t.id, fromLinks: false, rootCid: "zManifest", cid: "zGameFile" }).root, "", "a manifest site")
            main.activeRootList = null
            compare(main.gameClaimSource({ tabId: t.id, fromLinks: true, rootCid: top.rootCid, cid: "zGameFile" }).root, "", "no pinned root list")
            main.patchTabById(t.id, { kind: "cid", host: "" })
            compare(main.gameClaimSource({ tabId: t.id, fromLinks: true, rootCid: top.rootCid, cid: "zGameFile" }).name, "", "opened by CID: no name")
        }
    }
}
