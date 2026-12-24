import QtQuick
import QtTest
import "qml/game"
import "testsplit.mjs" as TestSplit
import "qml/game/sim.mjs" as Sim
import "qml/game/art.mjs" as Art
import "scripts.mjs" as Scripts
import "golden-split.mjs" as Golden

// GamePlayer playing a split pack (an art file + level files fetched by
// name) under qmltestrunner. A fake loader hands out the embedded starter split after a delay. The
// scripted run (qmlScript) must hold at the exit with "Loading lab-1…" on screen, keep its frame while
// holding, cross into lab-1 when it arrives and win there, at the node-verified checkpoints
// (golden-split.mjs, game-split.test.mjs); both render modes must paint the reference frame in lab-1.
Item {
    id: top
    width: 1000; height: 760
    property int delayMs: 500
    property var asked: []
    property string shotsDir: "/tmp/lns-browser-game-shots/"

    function loader(key, done) {
        top.asked.push(key)
        var t = Qt.createQmlObject("import QtQuick; Timer { repeat: false }", top)
        t.interval = top.delayMs
        t.triggered.connect(function() {
            var b = TestSplit.levelBytes(key)
            done(b ? b : "no such level")
            t.destroy()
        })
        t.start()
    }

    GamePlayer { id: gp; anchors.fill: parent; autoRun: false; selectOnStart: false; levelLoader: top.loader }

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        return null
    }

    TestCase {
        name: "SplitGame"
        when: windowShown

        function hashText() { return gp.g.world.key + " " + Sim.hex8(Sim.simHash(gp.g.world.s)) }
        function paintAndWait() {
            var before = gp.paintCount
            gp.renderNow()
            tryVerify(function() { return gp.paintCount > before }, 5000)
            wait(60)
        }
        // tol: allowed difference per channel. Mode A blends see-through pixels in the canvas, which rounds them
        // (Sewers 1 tiles: 112,25,18 against the reference 112,24,17); mode B puts the reference pixels, exact.
        function diffWithReference(tol) {
            var t = tol || 0
            var g = gp.g, w = g.world
            var ref = new Uint32Array(Art.SCREEN_W * Art.PLAY_H)
            Art.composeFrame(ref, g.pack, g.art, w.level, g.levels[w.level], w.s, gp.look)
            var r = Math.round(Screen.devicePixelRatio)
            var DW = Art.SCREEN_W * r, DH = Art.PLAY_H * r
            var img = gp.canvasItem.getContext("2d").getImageData(0, 0, DW, DH)
            var d = img.data, bad = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, first = null
            for (var Y = 0; Y < DH; Y++) {
                var row = Math.floor(Y / r) * Art.SCREEN_W
                for (var X = 0; X < DW; X++) {
                    var v = ref[row + Math.floor(X / r)], o = (Y * DW + X) * 4
                    if (Math.abs(d[o] - (v & 255)) > t || Math.abs(d[o + 1] - ((v >>> 8) & 255)) > t || Math.abs(d[o + 2] - ((v >>> 16) & 255)) > t || Math.abs(d[o + 3] - (v >>> 24)) > t) {
                        if (!bad) first = [X, Y, d[o], d[o + 1], d[o + 2], d[o + 3], v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24]
                        bad++; x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y)
                    }
                }
            }
            if (bad) console.log("diff: " + bad + " pixels in x " + x0 + ".." + x1 + ", y " + y0 + ".." + y1 + "; first (x, y, canvas rgba, reference rgba) " + first.join(" "))
            return bad
        }
        function shot(file) {
            var res = null
            gp.grabToImage(function(r) { res = r })
            tryVerify(function() { return res !== null }, 5000)
            console.log("shot " + file + " saved=" + res.saveToFile(top.shotsDir + file))
        }

        function test_1_split_run_holds_crosses_and_wins() {
            var sc = Scripts.qmlScript(), G = Golden.SPLIT_GOLDEN
            compare(sc.name, G.script)
            gp.artBytes = TestSplit.artBytes()
            verify(gp.splitMode)
            compare(gp.loadingKey, "swamp-1", "the start level is being fetched")
            var banner = findByName(gp, "lnsGameLoading")
            verify(banner !== null && banner.visible, "the loading banner shows")
            compare(banner.text, "Loading swamp-1…")
            tryVerify(function() { return gp.loaded && gp.loadingKey === "" }, 5000, "swamp-1 arrives")
            verify(!banner.visible)
            compare(gp.levelName, "Swamp 1")
            compare(gp.worldHashText(), G.checkpoints[0].hash)
            // run at once: lab-1 (prefetched when swamp-1 started) is still on its way when the player reaches the exit
            var done = 0, holds = 0, c = 1
            while (done < sc.inputs.length) {
                var to = c < G.checkpoints.length ? G.checkpoints[c].step : sc.inputs.length
                var n = gp.runInputs(sc.inputs.slice(done, to))
                done += n
                if (gp.loadingKey !== "") {
                    holds++
                    var hk = gp.loadingKey
                    verify(hk === "lab-1" || hk === "sewers-1", hk)
                    verify(banner.visible)
                    compare(banner.text, "Loading " + hk + "…")
                    compare(gp.statusText, "PLAYING", "a hold is not the end of the run")
                    shot("game-split-loading.png")
                    // the live loop does not step while holding: the frame stays
                    var h0 = hashText(), s0 = gp.stepCount()
                    gp.autoRun = true
                    for (var k = 0; k < 5 && gp.loadingKey === hk; k++) { wait(20); if (gp.loadingKey === hk) { compare(hashText(), h0); compare(gp.stepCount(), s0) } }
                    gp.autoRun = false
                    tryVerify(function() { return gp.loadingKey === "" }, 5000, hk + " arrives")
                    verify(!banner.visible)
                }
                if (done === to && c < G.checkpoints.length) { compare(hashText(), G.checkpoints[c].hash, "after " + to + " steps"); c++ }
            }
            verify(holds >= 1 && holds <= 2, "a hold at an exit whose level is still on its way: " + holds)
            compare(gp.g.world.key, G.key)
            compare(gp.levelName, "Sewers 1")
            compare(gp.status, G.status)
            compare(gp.statusText, "WON")
            compare(gp.score, G.score)
            compare(gp.g.world.exits, G.exits)
            compare(top.asked.join(","), "swamp-1,lab-1,sewers-1", "each level fetched once")
            // lab-1's art arrived with it: both render modes paint the reference frame there
            gp.setMode("A"); paintAndWait(); compare(diffWithReference(2), 0, "mode A at the end (sewers-1), within 2 per channel")
            gp.setMode("B"); paintAndWait(); compare(diffWithReference(), 0, "mode B at the end (sewers-1), exact")
            shot("game-split-lab.png")
        }

        function test_2_restart_keeps_loaded_levels() {
            gp.restart()
            compare(gp.loadingKey, "")
            compare(gp.g.world.key, "swamp-1")
            compare(gp.score, 0)
            var sc = Scripts.qmlScript()
            var n = gp.runInputs(sc.inputs)
            compare(n, sc.inputs.length, "no hold: every level is loaded")
            compare(gp.statusText, "WON")
            compare(top.asked.length, 3)
        }

        function test_2b_dying_in_lab_1_retries_lab_1_then_game_over() {
            gp.restart()
            var sc = Scripts.qmlScript()
            // play until the run is in lab-1, then kill the player there
            var i = 0
            while (i < sc.inputs.length && gp.g.world.key !== "lab-1") { gp.runInputs([sc.inputs[i]]); i++ }
            compare(gp.g.world.key, "lab-1", "the scripted run reaches lab-1")
            gp.runInputs(sc.inputs.slice(i, i + 120))
            var deathScore = gp.score
            gp.g.world.s.status = Sim.ST_DEAD
            gp.syncState()
            compare(gp.statusText, "DEAD")
            var line = findByName(gp, "lnsGameEndLine")
            var lives0 = gp.lives
            verify(lives0 >= 2, "lives " + lives0)
            verify(line !== null && line.text.indexOf("LEFT · BACK TO LAB 1") > 0, line ? line.text : "no end line")
            compare(findByName(gp, "lnsGameLives").text, "LIVES " + (lives0 - 1), "the HUD counts the life the death costs, as the banner does")
            // the automatic retry: after retryFrames frames of YOU DIED, the next step starts lab-1 again (not swamp-1)
            gp.retryFrames = 3
            gp.runInputs([0, 0])
            compare(gp.statusText, "DEAD", "still showing YOU DIED")
            gp.runInputs([0])
            compare(gp.status, 0, "the level starts again by itself")
            compare(gp.g.world.key, "lab-1")
            compare(gp.score, deathScore, "a new life keeps the score")
            compare(gp.retries, 1)
            compare(gp.lives, lives0 - 1, "the new life cost one")
            // R does nothing while playing or dying (Jef: no R mid game)
            gp.forceActiveFocus()
            keyClick(Qt.Key_R)
            compare(gp.g.world.key, "lab-1"); compare(gp.retries, 1); compare(gp.lives, lives0 - 1)
            // lose every life left: GAME OVER, then jump starts again from swamp-1 (Jef: back to level 1)
            for (var k = 0; k < 10 && gp.status !== Sim.ST_GAMEOVER; k++) { gp.g.world.s.status = Sim.ST_DEAD; gp.syncState(); gp.runInputs([0, 0, 0]) }
            compare(gp.statusText, "GAME OVER"); compare(gp.lives, 0)
            verify(line.text.indexOf("JUMP OR R TO START AGAIN") > 0, line.text)
            gp.runInputs([Sim.IN_RIGHT])
            compare(gp.status, Sim.ST_GAMEOVER, "nothing steps at game over")
            keyClick(Qt.Key_Space)
            compare(gp.g.world.key, "swamp-1", "jump at game over starts again from swamp-1")
            compare(gp.lives, Sim.START_LIVES); compare(gp.score, 0); compare(gp.coins, 0); compare(gp.status, 0)
            gp.retryFrames = 60
        }

        function test_3_failed_level_shows_a_message_and_the_exit_does_nothing() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            compare(c.status, Component.Ready, c.errorString())
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false,
                levelLoader: function(key, done) { done(key === "swamp-1" ? TestSplit.levelBytes(key) : "not found") } })
            p.artBytes = TestSplit.artBytes()
            verify(p.loaded)
            var note = findByName(p, "lnsGameNotice")
            verify(note !== null && note.visible)
            verify(note.text.indexOf("Could not load lab-1: not found") >= 0, note.text)
            var sc = Scripts.qmlScript()
            compare(p.runInputs(sc.inputs), sc.inputs.length, "never holds on a failed level")
            compare(p.g.world.key, "swamp-1")
            verify(p.statusText !== "EXIT NOT CONNECTED")
            p.destroy()
        }

        // A level that failed to fetch: the whole reason shows (wrapped inside the playfield, not cut off), shows
        // again when the player reaches its exit, and is fetched again there; this time it arrives and the run
        // crosses and wins as if it had never failed.
        function test_3b_failed_level_is_fetched_again_at_its_exit() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            compare(c.status, Component.Ready, c.errorString())
            var asked = { "lab-1": 0 }
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false,
                levelLoader: function(key, done) {
                    if (key === "lab-1") {
                        asked["lab-1"]++
                        if (asked["lab-1"] === 1) { done("the storage node did not answer in time (timed out after 30 s while fetching the level file)"); return }
                    }
                    done(TestSplit.levelBytes(key))
                } })
            p.artBytes = TestSplit.artBytes()
            verify(p.loaded)
            var note = findByName(p, "lnsGameNotice")
            verify(note.visible)
            verify(note.text.indexOf("Could not load lab-1: the storage node did not answer") === 0, note.text)
            verify(note.text.indexOf("Reach its exit to try again.") > 0, note.text)
            verify(note.lineCount > 1, "wrapped, not cut off: " + note.lineCount)
            verify(!note.truncated, "the whole line shows")
            var box = note.parent
            verify(box.x >= 0 && box.x + box.width <= Art.SCREEN_W, "inside the playfield")
            verify(box.y >= 0 && box.y + box.height <= Art.PLAY_H, "inside the playfield")
            var sc = Scripts.qmlScript()
            compare(p.runInputs(sc.inputs), sc.inputs.length)
            compare(asked["lab-1"], 2, "fetched again at the exit")
            compare(p.g.world.key, "sewers-1")
            compare(p.statusText, "WON")
            p.destroy()
        }

        // A level that keeps failing: each time the player arrives on its exit the reason shows again (a new
        // notice, the timer restarted), even though the text is the same.
        function test_3c_failed_level_says_why_again_at_its_exit() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false,
                levelLoader: function(key, done) { done(key === "swamp-1" ? TestSplit.levelBytes(key) : "not found") } })
            p.artBytes = TestSplit.artBytes()
            verify(p.loaded)
            p.notice = "" // as if the 8 s timer had run out
            var sc = Scripts.qmlScript()
            p.runInputs(sc.inputs)
            compare(p.g.world.key, "swamp-1")
            verify(p.notice.indexOf("Could not load lab-1: not found") === 0, "shown again at the exit: " + p.notice)
            verify(p.g.game.stats.divergedSteps > 0, "steps over the dead exit are marked, so such a run is never claimed")
            p.destroy()
        }

        // A short area (a small window, Settings open beside it): the player clips to its area and the whole
        // screen still shows, smaller; a big one keeps whole pixels.
        function test_3d_the_player_stays_inside_a_small_area() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            var p = c.createObject(top, { width: 200, height: 130, autoRun: false, selectOnStart: false, levelLoader: top.loader })
            verify(p.clip, "clipped to its area")
            var sc = findByName(p, "lnsGameScreen")
            verify(p.screenScale < 1)
            verify(sc.x >= 0 && sc.y >= 0, "starts inside: " + sc.x + "," + sc.y)
            verify(sc.x + Art.SCREEN_W * p.screenScale <= p.width + 0.5, "ends inside (width)")
            verify(sc.y + Art.SCREEN_H * p.screenScale <= p.height + 0.5, "ends inside (height)")
            p.width = 960; p.height = 720
            compare(p.screenScale, 3)
            compare(p.pixelScale, 3)
            // a Retina screen (2 device pixels a point): half steps stay crisp (quorum r2: 700 px showed the game at 1)
            p.devicePixelRatio = 2
            p.width = 580; p.height = 480
            compare(p.screenScale, 1.5, "3 device pixels per game pixel")
            compare(p.pixelScale, 1)
            p.devicePixelRatio = 1
            compare(p.screenScale, 1, "a 1x screen keeps whole points")
            p.destroy()
        }

        // The character screen names the real keys, and they work: Space plays, Enter plays, C goes back mid-run.
        function test_3e_the_character_screen_names_its_keys() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            var p = c.createObject(top, { width: 960, height: 720, autoRun: false, levelLoader: top.loader })
            p.artBytes = TestSplit.artBytes()
            tryVerify(function() { return p.loaded && p.loadingKey === "" }, 5000)
            // the title screen comes first, every game (Jef 2026-12-24), and Space passes it
            verify(p.titling, "the title screen first")
            verify(findByName(p, "lnsGameTitle").visible)
            compare(findByName(p, "lnsGameTitleStart").text, "SPACE, ENTER OR CLICK TO START")
            verify(findByName(p, "lnsGameTitleName").text !== "", "a name")
            p.forceActiveFocus()
            var s0 = p.stepCount()
            keyClick(Qt.Key_Right)
            verify(p.titling, "an arrow does not pass it")
            keyClick(Qt.Key_Space)
            verify(!p.titling, "Space passes it")
            compare(p.stepCount(), s0, "no steps on the title")
            if (!p.selecting) { p.destroy(); skip("the starter art has one character: no select screen"); return }
            var hint = findByName(p, "lnsGameSelectHint")
            compare(hint.text, "← → OR CLICK TO CHOOSE · SPACE, ENTER OR CLICK AGAIN TO PLAY")
            keyClick(Qt.Key_Space)
            verify(!p.selecting, "Space plays")
            keyClick(Qt.Key_C)
            verify(p.selecting && p.selectMidRun, "C opens it mid-run")
            compare(hint.text, "← → OR CLICK · SPACE, ENTER OR CLICK AGAIN PICKS · C BACK")
            keyClick(Qt.Key_Return)
            verify(!p.selecting, "Enter picks")
            p.destroy()
        }

        function test_4_bundled_pack_and_bad_art() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false, artBytes: TestSplit.levelBytes("lab-1"), levelLoader: top.loader })
            verify(!p.loaded)
            verify(p.loadError.indexOf("Refused") === 0, p.loadError)
            p.destroy()
        }
    }
}
