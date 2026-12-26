import QtQuick
import QtTest
import "qml/game"
import "testsplit3.mjs" as T3
import "testsplit.mjs" as TestSplit
import "qml/game/sim.mjs" as Sim
import "qml/game/world.mjs" as World
import "qml/game/replay.mjs" as Replay
import "scripts.mjs" as Scripts

// The Finisher claim in GamePlayer (docs/GAME-REPLAY.md) under qmltestrunner, on the embedded split v3 fixture "ok"
// (testsplit3.mjs, sync loaders): the recorder (what the engine ran, the automatic retry as 256, a start over by key as
// 1024 on the next step), the finish screen on a win (time, chips, score, lives; only for a v3 game with a root list),
// its one claim (Enter, a click, Tab then Space; R still starts over), the answer for the run that asked, and
// "Run too long to claim". Every replay the player writes is replayed here with replay.mjs on a fresh game.
Item {
    id: top
    width: 1000; height: 760
    readonly property string root: "zz3MgqSM54y6SE7jgmRz8Dx3bAWbfHkGDFY3hK94ZXgtTRx8Pm2rD"

    function files() { return T3.fixtureFiles("ok") }
    function artLoader(sha, done) { var b = top.files()["art/" + sha.slice(0, 16) + ".hpk"]; done(b ? b : "no such file") }
    function levelLoader(key, done) { var b = top.files()["levels/" + key + ".hpk"]; done(b ? b : "no such level") }

    SignalSpy { id: claimSpy; signalName: "claimRequested" }

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        return null
    }

    TestCase {
        name: "FinisherClaim"
        when: windowShown

        property var comp: null
        function newPlayer(props) {
            if (!comp) comp = Qt.createComponent("qml/game/GamePlayer.qml")
            compare(comp.status, Component.Ready, comp.errorString())
            var o = { width: 960, height: 720, autoRun: false, selectOnStart: false, levelLoader: top.levelLoader, artLoader: top.artLoader }
            for (var k in props) o[k] = props[k]
            var p = comp.createObject(top, o)
            p.artBytes = top.files()["game.hpk"]
            tryVerify(function() { return p.loaded && p.loadingKey === "" }, 5000, "the art and swamp-1")
            claimSpy.target = p
            claimSpy.clear()
            return p
        }
        /** A fresh game (no player) replaying a replay's runs with the spec's definition; its "<key> <hash>". */
        function replayEnd(text) {
            var r = Replay.parseReplay(text)
            verify(r.ok, r.why)
            var f = top.files(), got = null
            World.loadGame3(f["game.hpk"], function(h, done) { done(f["art/" + h.slice(0, 16) + ".hpk"]) }, function(x) { got = x })
            var gm = World.createGame(got.art, function(key, done) { done(f["levels/" + key + ".hpk"]) }, {}).game
            gm.start()
            compare(gm.w.key, r.replay.start)
            for (var i = 0; i < r.replay.runs.length; i++) for (var k = 0; k < r.replay.runs[i][1]; k++) verify(Replay.replayStep(gm, r.replay.runs[i][0]))
            return gm.w.key + " " + Sim.hex8(Sim.simHash(gm.w.s))
        }
        function showcase(p) { compare(p.runInputs(Scripts.qmlScript().inputs), 1806); compare(p.statusText, "WON") }

        function test_1_no_root_list_no_finish_screen() {
            var p = newPlayer({})
            showcase(p)
            compare(p.finish, null, "a game opened without a root list offers no claim")
            verify(!findByName(p, "lnsGameFinish").visible)
            verify(findByName(p, "lnsGameEndLine").visible, "the old end line stays")
            compare(p.g.rec.steps, 1806, "it still records")
            p.destroy()
        }

        function test_2_finish_screen_claim_by_enter_once_and_the_answer() {
            var p = newPlayer({ gameRoot: top.root, gameName: "manings", browserVersion: "0.6.4" })
            p.pickLook(3)
            showcase(p)
            var fin = findByName(p, "lnsGameFinish")
            verify(fin.visible, "the finish screen")
            verify(!findByName(p, "lnsGameEndLine").visible, "instead of the old end line")
            compare(findByName(p, "lnsGameFinishTime").text, "TIME  0:30.10")
            compare(findByName(p, "lnsGameFinishChips").text, "CHIPS 69")
            compare(findByName(p, "lnsGameFinishScore").text, "SCORE 940")
            compare(findByName(p, "lnsGameFinishLives").text, "LIVES 4")
            var label = findByName(p, "lnsGameClaimLabel")
            compare(label.text, "Claim your Finisher NFT")
            // the replay: the spec's fields, and it replays to what the player shows
            var o = JSON.parse(p.finish.replay)
            compare(o.format, "lns-game-replay/1"); compare(o.game_id, "ad0cb34934521ab9f8def04f77793ed9"); compare(o.root, top.root)
            compare(o.name, "manings"); compare(o.look, 3); compare(o.engine, Sim.RULES); compare(o.browser, "0.6.4")
            compare(o.start, "swamp-1"); compare(o.steps, 1806); compare(o.end.status, "WON"); compare(o.end.hash, p.worldHashText())
            compare(o.end.score, 940); compare(o.end.coins, 69); compare(o.end.lives, 4)
            compare(replayEnd(p.finish.replay), p.worldHashText())
            // paused after the win (Basecamp went to the back): no PAUSED box over the Claim button
            p.setPaused(true)
            verify(!findByName(p, "lnsGamePausedBox").visible, "no PAUSED over the finish screen")
            p.setPaused(false)
            // steps after the win are not part of the run
            p.runInputs([2, 2, 2, 0, 0])
            compare(JSON.parse(p.finish.replay).steps, 1806)
            // Enter claims, at once, once
            p.forceActiveFocus()
            keyClick(Qt.Key_Return)
            compare(claimSpy.count, 1, "Enter presses the claim")
            compare(claimSpy.signalArguments[0][0], p.runSerial)
            compare(claimSpy.signalArguments[0][1], p.finish.replay)
            compare(p.claimState, "sending")
            compare(label.text, "Opening Logos Pioneers…")
            keyClick(Qt.Key_Return); keyClick(Qt.Key_Enter)
            compare(claimSpy.count, 1, "one claim per run")
            verify(!p.claim())
            // the provider's message, as plain text
            p.claimAnswered(p.runSerial, true, "Stored as z7Fake. <b>The referee</b> checks your run.")
            compare(p.claimState, "sent")
            var msg = findByName(p, "lnsGameClaimMessage")
            verify(msg.visible)
            compare(msg.text, "Stored as z7Fake. <b>The referee</b> checks your run.")
            compare(msg.textFormat, Text.PlainText)
            keyClick(Qt.Key_Return)
            compare(claimSpy.count, 1, "still one claim after the answer")
            // R still starts over after a win: a new run, a new claim later
            var serial = p.runSerial
            keyClick(Qt.Key_R)
            compare(p.status, Sim.ST_PLAYING)
            compare(p.finish, null)
            compare(p.claimState, ""); compare(p.claimMessage, "")
            compare(p.g.rec.steps, 0, "the recorder starts again")
            verify(p.runSerial !== serial)
            verify(!fin.visible)
            p.destroy()
        }

        function test_3_an_answer_for_an_older_run_is_dropped() {
            var p = newPlayer({ gameRoot: top.root })
            showcase(p)
            verify(p.claim())
            var old = claimSpy.signalArguments[0][0]
            p.restart()
            showcase(p)
            compare(p.claimState, "")
            p.claimAnswered(old, false, "To claim, install or update Logos Pioneers (0.7.2 or later)")
            compare(p.claimState, "", "the old run's answer does nothing")
            compare(p.claimMessage, "")
            verify(p.claim())
            p.claimAnswered(p.runSerial, false, "To claim, install or update Logos Pioneers (0.7.2 or later)")
            compare(p.claimState, "failed")
            compare(findByName(p, "lnsGameClaimMessage").text, "To claim, install or update Logos Pioneers (0.7.2 or later)")
            compare(findByName(p, "lnsGameClaimLabel").text, "Try the claim again")
            verify(p.claim(), "a failed claim (no Logos Pioneers yet) can be tried again")
            compare(p.claimState, "sending")
            p.claimAnswered(p.runSerial, true, "Sent to Logos Pioneers")
            compare(p.claimState, "sent")
            verify(!p.claim(), "a sent claim is the run's last")
            p.destroy()
        }

        function test_3b_a_claim_under_way_can_be_checked_and_landed_ends_it() {
            var p = newPlayer({ gameRoot: top.root })
            showcase(p)
            claimSpy.clear()
            verify(p.claim())
            // Pioneers 0.7.2: the run record is stored but not in a block yet (the inclusion budget ran out)
            p.claimAnswered(p.runSerial, true, "Your run record was sent but isn't in a block yet. Press Try again in a minute.", "sent", "")
            compare(p.claimState, "pending")
            var label = findByName(p, "lnsGameClaimLabel")
            compare(label.text, "Check my claim", "the message says press again: the button can be pressed (12-24 claim #2 found it dimmed)")
            verify(findByName(p, "lnsGameClaim").canPress)
            verify(!p.runAtStake(), "the claim is in Logos Pioneers: leaving loses nothing")
            verify(p.claim(), "checking sends the same request again")
            compare(claimSpy.count, 2)
            compare(claimSpy.signalArguments[1][1], claimSpy.signalArguments[0][1], "the same replay")
            p.claimAnswered(p.runSerial, true, "You already have this game's Finisher NFT (#3).", "landed", "3")
            compare(p.claimState, "landed")
            compare(label.text, "Finisher NFT #3 is yours")
            compare(findByName(p, "lnsGameClaimMessage").text, "You already have this game's Finisher NFT (#3).")
            verify(!findByName(p, "lnsGameClaim").canPress)
            verify(!p.claim(), "landed is the end")
            // the stats sit two to a line, so a four-line message stays clear of the key line
            var fin = findByName(p, "lnsGameFinish")
            var msg = findByName(p, "lnsGameClaimMessage")
            p.claimState = "pending"; p.claimMessage = "Your run record was sent but isn't in a block yet. Press Try again in a minute: what was stored is checked first, so nothing is paid twice. Go on from Logos Pioneers → Collections: nothing is paid twice."
            var bottom = msg.mapToItem(fin, 0, msg.height).y
            verify(bottom <= fin.height - 16, "message ends at " + bottom + ", key line at " + (fin.height - 16))
            p.destroy()
        }

        function test_4_tab_to_the_button_space_presses_it_and_game_keys_still_work() {
            var p = newPlayer({ gameRoot: top.root })
            showcase(p)
            var btn = findByName(p, "lnsGameClaim")
            p.forceActiveFocus()
            keyClick(Qt.Key_Tab); wait(30)
            verify(btn.activeFocus, "Tab reaches the Claim button (focus: " + (top.Window.activeFocusItem ? top.Window.activeFocusItem.objectName : "none") + ")")
            keyClick(Qt.Key_Space); wait(30)
            compare(claimSpy.count, 1, "Space on the focused button")
            // Esc and R are still the game's with the button focused
            var closeSpy = Qt.createQmlObject("import QtTest; SignalSpy { signalName: 'closeRequested' }", top)
            closeSpy.target = p
            keyClick(Qt.Key_Escape)
            compare(closeSpy.count, 1, "Esc closes")
            keyClick(Qt.Key_R)
            compare(p.status, Sim.ST_PLAYING, "R starts over")
            verify(p.activeFocus, "focus goes back to the player")
            closeSpy.destroy()
            p.destroy()
        }

        function test_5_a_click_claims() {
            var p = newPlayer({ gameRoot: top.root })
            showcase(p)
            var btn = findByName(p, "lnsGameClaim")
            mouseClick(btn)
            compare(claimSpy.count, 1)
            mouseClick(btn)
            compare(claimSpy.count, 1)
            p.destroy()
        }

        function test_6_retries_and_a_start_over_by_key_are_recorded_and_replay() {
            var p = newPlayer({ gameRoot: top.root })
            // hold right: three deaths with the automatic retry, then GAME OVER
            var n = 0
            while (p.status !== Sim.ST_GAMEOVER && n < 2000) { p.runInputs([Sim.IN_RIGHT]); n++ }
            compare(p.statusText, "GAME OVER")
            p.runInputs([0, 1, 2]) // standing at game over
            p.forceActiveFocus()
            keyClick(Qt.Key_Space) // jump at game over: start over (1024 on the next step)
            compare(p.g.world.key, "swamp-1"); compare(p.status, Sim.ST_PLAYING)
            showcase(p)
            verify(p.finish.steps > 1806, "the replay keeps the run that ended in GAME OVER")
            compare(p.finish.time, Replay.timeText(1806), "the time is the winning run's alone, as on the NFT")
            var r = Replay.parseReplay(p.finish.replay)
            verify(r.ok, r.why)
            var retries = 0, overs = 0
            for (var i = 0; i < r.replay.runs.length; i++) {
                if (r.replay.runs[i][0] & Sim.IN_RETRY) retries += r.replay.runs[i][1]
                if (r.replay.runs[i][0] & Sim.IN_START_OVER) overs += r.replay.runs[i][1]
            }
            compare(retries, 3); compare(overs, 1)
            compare(r.replay.end.hash, "sewers-1 92fb8ed8", "start over = the clean showcase's end")
            compare(replayEnd(p.finish.replay), p.worldHashText())
            p.destroy()
        }

        function test_7_a_win_from_an_objective_not_the_goal_tile() {
            var p = newPlayer({ gameRoot: top.root })
            var L = p.g.game.sims[0]
            L.objective = Sim.OBJ.reach_score; L.scoreTarget = 10 // swamp-1 won by score (as "collect every chip" would be)
            var n = 0
            while (p.status === Sim.ST_PLAYING && n < 1806) n += p.runInputs(Scripts.qmlScript().inputs.slice(n, n + 1))
            compare(p.statusText, "WON")
            compare(p.g.world.key, "swamp-1", "won in the start level, no goal tile")
            verify(p.finish !== null, "the claim follows the engine's WON")
            verify(findByName(p, "lnsGameFinish").visible)
            p.destroy()
        }

        function test_8_run_too_long_to_claim() {
            var p = newPlayer({ gameRoot: top.root, claimMaxBytes: 200 })
            showcase(p)
            verify(findByName(p, "lnsGameFinish").visible)
            compare(p.claimState, "blocked")
            compare(findByName(p, "lnsGameClaimMessage").text, "Run too long to claim")
            p.forceActiveFocus()
            keyClick(Qt.Key_Return)
            compare(claimSpy.count, 0, "a replay over the cap is not sent")
            verify(!p.claim())
            p.destroy()
        }

        // restart() after a win: the recorder starts again from 0, and the next win's replay holds only the steps of
        // the new run (it replays on its own). stepCount() is the test kit's count since the game opened: not reset.
        function test_10_restart_after_a_win_starts_the_recording_again() {
            var p = newPlayer({ gameRoot: top.root, gameName: "manings", browserVersion: "0.6.4" })
            showcase(p)
            verify(p.finish !== null)
            compare(JSON.parse(p.finish.replay).steps, 1806)
            compare(p.stepCount(), 1806)
            var serial = p.runSerial
            p.restart()
            compare(p.status, Sim.ST_PLAYING)
            compare(p.g.world.key, "swamp-1")
            compare(p.g.rec.steps, 0, "the recorder starts again from 0")
            compare(p.g.rec.runs.length, 0)
            compare(p.finish, null)
            verify(p.runSerial !== serial)
            compare(p.stepCount(), 1806, "stepCount() is not reset by restart()")
            // a few steps into the new run: the recorder counts them only
            p.runInputs([2, 2, 2, 0, 0, 0, 0, 0, 0, 0])
            compare(p.g.rec.steps, 10)
            compare(p.stepCount(), 1816)
            // win again from the start: the replay is the new run's 1806 steps, none of the first run's
            p.restart()
            compare(p.g.rec.steps, 0)
            showcase(p)
            verify(p.finish !== null)
            var o = JSON.parse(p.finish.replay)
            compare(o.steps, 1806, "only the new run's steps")
            compare(p.finish.steps, 1806)
            var sum = 0
            for (var i = 0; i < o.runs.length; i++) sum += o.runs[i][1]
            compare(sum, 1806, "the runs hold the new run only")
            compare(o.start, "swamp-1")
            compare(replayEnd(p.finish.replay), p.worldHashText(), "it replays on its own to the same end")
            compare(p.stepCount(), 1816 + 1806, "stepCount() counts every step since the game opened")
            p.destroy()
        }

        function test_9_a_v2_game_offers_no_claim() {
            // the split v2 starter has no game id: never a claim, even with a root list
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false, selectOnStart: false, gameRoot: top.root,
                levelLoader: function(key, done) { done(TestSplit.levelBytes(key)) } })
            p.artBytes = TestSplit.artBytes()
            verify(p.loaded)
            showcase(p)
            verify(!p.canClaim())
            compare(p.finish, null)
            verify(!findByName(p, "lnsGameFinish").visible)
            verify(findByName(p, "lnsGameEndLine").visible)
            p.destroy()
        }

        function test_11_leaving_a_run_or_an_unclaimed_win_asks_first() {
            var p = newPlayer({ gameRoot: top.root, gameName: "manings" })
            var closes = 0
            var cb = function() { closes++ }
            p.closeRequested.connect(cb)
            p.forceActiveFocus()
            keyClick(Qt.Key_Escape)
            compare(closes, 1, "nothing played yet: Esc closes at once")
            p.runInputs([2, 2, 2, 2, 2, 2])
            keyClick(Qt.Key_Escape)
            compare(closes, 1, "a run under way: not closed")
            verify(p.leaveAsking && p.paused, "asks, paused")
            verify(findByName(p, "lnsGameLeave").visible)
            compare(findByName(p, "lnsGameLeaveWhy").text, "THIS RUN ENDS HERE")
            var n = p.stepCount()
            compare(p.leaveChoice, 0, "RESUME is chosen first")
            keyClick(Qt.Key_Return)
            verify(!p.leaveAsking && !p.paused, "Enter on RESUME resumes (a habitual Enter keeps the run)")
            compare(closes, 1)
            keyClick(Qt.Key_Escape)
            verify(p.leaveAsking)
            keyClick(Qt.Key_P)
            verify(!p.leaveAsking && !p.paused, "P resumes")
            compare(p.stepCount(), n, "the same run")
            p.askLeave() // the x button: the dialog's keys work after a click elsewhere
            verify(p.leaveAsking && p.activeFocus, "the player has the keys")
            var cancels = 0
            var cc = function() { cancels++ }
            p.leaveCancelled.connect(cc)
            mouseClick(findByName(p, "lnsGameLeaveResume"))
            compare(cancels, 1, "RESUME tells the host (it drops a pending Back or tab close)")
            p.leaveCancelled.disconnect(cc)
            verify(!p.leaveAsking && !p.paused, "RESUME")
            p.askLeave()
            mouseClick(findByName(p, "lnsGameLeaveYes"))
            compare(closes, 2, "LEAVE closes")
            // an unclaimed win asks too, and says the win is lost
            p.restart()
            p.pickLook(0)
            showcase(p)
            verify(p.finish !== null)
            p.forceActiveFocus()
            keyClick(Qt.Key_Escape)
            verify(p.leaveAsking)
            compare(findByName(p, "lnsGameLeaveWhy").text, "THIS WIN CAN'T BE CLAIMED LATER")
            keyClick(Qt.Key_Escape)
            verify(!p.leaveAsking, "a second Esc backs out, as in a pause menu")
            compare(closes, 2)
            keyClick(Qt.Key_Escape)
            keyClick(Qt.Key_Right)
            compare(p.leaveChoice, 1, "→ chooses LEAVE")
            keyClick(Qt.Key_Return)
            compare(closes, 3, "Enter on LEAVE leaves")
            p.closeRequested.disconnect(cb)
            p.destroy()
        }

        function test_12_the_title_screen_names_the_game_and_the_finisher() {
            var p = newPlayer({ gameRoot: top.root, gameName: "manings", selectOnStart: true, displayTitle: "Manings: Swamp, Lab, Sewers" })
            verify(p.titling, "the title screen first")
            compare(findByName(p, "lnsGameTitleName").text, "MANINGS")
            compare(findByName(p, "lnsGameTitleSub").text, "SWAMP, LAB, SEWERS")
            verify(!findByName(p, "lnsGameTitleFinisher").visible, "not on the referee's list: no Finisher line")
            p.finisherGameIds = [String(p.g.game.art.gameId)]
            verify(findByName(p, "lnsGameTitleFinisher").visible, "on the list: a plain yes")
            compare(findByName(p, "lnsGameTitleFinisher").text, "THIS GAME HAS A FINISHER NFT: WIN EVERY LEVEL")
            compare(findByName(p, "lnsGameTitleFinisherHow").text, "CLAIM IT WITH LOGOS PIONEERS 0.7.2 OR LATER")
            verify(!p.hostPause(), "the title runs nothing: an app switch puts no PAUSED over it")
            verify(!p.paused)
            var credit = findByName(p, "lnsGameTitleCredit").text
            verify(credit.indexOf("LNS://MANINGS") === 0, credit)
            // a click passes it; the run starts with nothing recorded from the title
            mouseClick(findByName(p, "lnsGameTitle"))
            verify(!p.titling)
            p.destroy()
            var q = newPlayer({ gameRoot: "", selectOnStart: true })
            verify(q.titling)
            verify(!findByName(q, "lnsGameTitleFinisher").visible, "no root list: no Finisher line")
            compare(findByName(q, "lnsGameTitleSub").visible, findByName(q, "lnsGameTitleSub").text !== "")
            q.forceActiveFocus()
            keyClick(Qt.Key_Escape)
            q.destroy()
        }
    }
}
