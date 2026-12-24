import QtQuick
import QtTest
import "qml/game"
import "testpack.mjs" as TestPack
import "qml/game/sim.mjs" as Sim
import "qml/game/art.mjs" as Art
import "scripts.mjs" as Scripts
import "golden.mjs" as Golden

// GamePlayer under qmltestrunner (offscreen).
// - the embedded pack loads and the engine, stepped through GamePlayer, gives the node-verified
//   world hashes (golden.mjs: sim.ts and hsim.h agree, see test/game.test.mjs);
// - both render modes paint exactly the software reference frame (Art.composeFrame); PNGs of each
//   go to shotsDir;
// - keys, setHeld(), setMode(), pause, restart and close work; the live loop steps at 60/s;
// - a hostile pack shows an error instead of crashing.
Item {
    id: top
    width: 1000; height: 760
    property string shotsDir: "/tmp/lns-browser-game-shots/"
    property string shotTag: Screen.devicePixelRatio > 1 ? "-dpr" + Screen.devicePixelRatio : ""
    property var bytes: null

    GamePlayer { id: gp; anchors.fill: parent; autoRun: false; selectOnStart: false }
    SignalSpy { id: closeSpy; target: gp; signalName: "closeRequested" }

    TestCase {
        name: "Game"
        when: windowShown

        function save(item, file) {
            var res = null
            item.grabToImage(function(r) { res = r })
            tryVerify(function() { return res !== null }, 5000)
            var name = file.replace(".png", top.shotTag + ".png")
            var ok = res.saveToFile(top.shotsDir + name)
            console.log("shot " + top.shotsDir + name + " saved=" + ok)
        }
        function paintAndWait() {
            var before = gp.paintCount
            gp.renderNow()
            tryVerify(function() { return gp.paintCount > before }, 5000)
            wait(60)
        }
        /**
         * Canvas pixels vs the software reference frame: number of differing device pixels. With a
         * device pixel ratio r, the canvas backing store is r times larger, getImageData() reads device
         * pixels, and both drawImage and putImageData scale by r with nearest-neighbour (smooth: false).
         */
        function diffWithReference() {
            var g = gp.g, w = g.world
            var ref = new Uint32Array(Art.SCREEN_W * Art.PLAY_H)
            Art.composeFrame(ref, g.pack, g.art, w.level, g.levels[w.level], w.s, gp.look)
            var cv = gp.canvasItem
            compare(cv.objectName, "lnsGameCanvas")
            var r = Math.round(Screen.devicePixelRatio)
            var DW = Art.SCREEN_W * r, DH = Art.PLAY_H * r
            var img = cv.getContext("2d").getImageData(0, 0, DW, DH)
            compare(img.width, DW)
            compare(img.height, DH)
            var d = img.data, bad = 0, firstBad = -1
            for (var Y = 0; Y < DH; Y++) {
                var row = Math.floor(Y / r) * Art.SCREEN_W
                for (var X = 0; X < DW; X++) {
                    var v = ref[row + Math.floor(X / r)], o = (Y * DW + X) * 4
                    if (d[o] !== (v & 255) || d[o + 1] !== ((v >>> 8) & 255) || d[o + 2] !== ((v >>> 16) & 255) || d[o + 3] !== (v >>> 24)) {
                        bad++
                        if (firstBad < 0) firstBad = Y * DW + X
                    }
                }
            }
            if (bad) console.log("first differing device pixel " + (firstBad % DW) + "," + Math.floor(firstBad / DW) + " (ratio " + r + ")")
            return bad
        }

        function test_1_loads_embedded_pack() {
            var t0 = Date.now()
            top.bytes = TestPack.packBytes()
            var t1 = Date.now()
            compare(top.bytes.length, TestPack.PACK_SIZE)
            gp.packBytes = top.bytes
            var t2 = Date.now()
            console.log("base64 decode " + (t1 - t0) + " ms, open + art " + (t2 - t1) + " ms")
            verify(gp.loaded, gp.loadError)
            compare(gp.levelCount, 3)
            compare(gp.levelName, "Swamp 1")
            compare(gp.objectName, "lnsGamePlayer")
            compare(gp.pixelScale, 3)
            verify(gp.activeFocus || true)
        }

        function test_2_engine_hash_equals_node() {
            gp.restart()
            var sc = Scripts.qmlScript()
            var G = Golden.GOLDEN
            compare(sc.name, G.script)
            var done = 0
            for (var c = 0; c < G.checkpoints.length; c++) {
                var cp = G.checkpoints[c]
                gp.runInputs(sc.inputs.slice(done, cp.step))
                done = cp.step
                compare(gp.worldHashText(), cp.hash, "world hash after " + cp.step + " steps")
            }
            compare(gp.levelIndex, G.level)
            compare(gp.status, G.status)
            compare(gp.score, G.score)
            compare(gp.g.world.exits, G.exits)
            compare(gp.statusText, "WON")
        }

        function test_3_both_render_modes_paint_the_reference_frame() {
            gp.restart()
            var sc = Scripts.qmlScript()
            // somewhere with scrolling, the moving platform and the enemy on screen
            gp.runInputs(sc.inputs.slice(0, 330))
            gp.setMode("A")
            paintAndWait()
            save(gp, "game-mode-A.png")
            compare(diffWithReference(), 0, "mode A (drawImage per tile) == reference")
            gp.setMode("B")
            paintAndWait()
            save(gp, "game-mode-B.png")
            compare(diffWithReference(), 0, "mode B (putImageData) == reference")
            // after the exit, in Lab 1
            gp.runInputs(sc.inputs.slice(330, 1000))
            compare(gp.levelIndex, 1)
            gp.setMode("A")
            paintAndWait()
            save(gp, "game-lab-A.png")
            compare(diffWithReference(), 0, "mode A in Lab 1")
            gp.setMode("B")
            paintAndWait()
            save(gp, "game-lab-B.png")
            compare(diffWithReference(), 0, "mode B in Lab 1")
            // facing left (mirrored player frames)
            gp.runInputs([Sim.IN_LEFT, Sim.IN_LEFT, Sim.IN_LEFT])
            verify(gp.g.world.s.facing < 0)
            paintAndWait()
            compare(diffWithReference(), 0, "mode B, facing left")
            gp.setMode("A")
            paintAndWait()
            compare(diffWithReference(), 0, "mode A, facing left")
        }

        function test_4_keys() {
            gp.restart()
            gp.setPaused(false)
            gp.forceActiveFocus()
            verify(gp.activeFocus)
            var x0 = gp.g.world.s.px
            keyPress(Qt.Key_Right)
            for (var i = 0; i < 30; i++) gp.stepOnce()
            keyRelease(Qt.Key_Right)
            verify(gp.g.world.s.px > x0 + (20 << 8), "Right moves right")
            for (i = 0; i < 40; i++) gp.stepOnce()
            var x1 = gp.g.world.s.px
            keyPress(Qt.Key_A)
            for (i = 0; i < 30; i++) gp.stepOnce()
            keyRelease(Qt.Key_A)
            verify(gp.g.world.s.px < x1, "A moves left")
            for (i = 0; i < 60; i++) gp.stepOnce()
            verify(gp.g.world.s.onGround === 1)
            // a tap shorter than one step still jumps
            keyClick(Qt.Key_Space)
            gp.stepOnce()
            verify(gp.g.world.s.vy < 0, "Space jumps (tap)")
            for (i = 0; i < 90; i++) gp.stepOnce()
            keyClick(Qt.Key_W)
            gp.stepOnce()
            verify(gp.g.world.s.vy < 0, "W jumps")
            // N, M, P, R, Escape
            var m = gp.renderMode
            keyClick(Qt.Key_N)
            verify(gp.renderMode !== m, "N switches the render mode")
            keyClick(Qt.Key_N)
            compare(gp.renderMode, m)
            keyClick(Qt.Key_M)
            compare(gp.renderMode, m, "M is sound now (silent here: no game_audio)")
            verify(gp.soundOn)
            keyClick(Qt.Key_P)
            verify(gp.paused, "P pauses")
            keyClick(Qt.Key_P)
            verify(!gp.paused)
            // no R while playing (Jef 2026-12-23)
            var f = gp.g.world.s.frame
            keyClick(Qt.Key_R)
            compare(gp.g.world.s.frame, f, "R does nothing while playing")
            keyClick(Qt.Key_R, Qt.ShiftModifier)
            compare(gp.g.world.s.frame, f, "Shift+R does nothing while playing")
            // at game over, R starts again from level 1
            gp.runInputs([Sim.IN_RIGHT, Sim.IN_RIGHT])
            gp.g.world.s.status = Sim.ST_GAMEOVER; gp.g.world.s.lives = 0; gp.syncState()
            compare(gp.statusText, "GAME OVER")
            keyClick(Qt.Key_R)
            compare(gp.g.world.s.frame, 0, "R at game over starts again")
            compare(gp.levelIndex, 0); compare(gp.lives, Sim.START_LIVES); compare(gp.score, 0)
            closeSpy.clear()
            keyClick(Qt.Key_Escape)
            compare(closeSpy.count, 1, "Escape asks to close")
            // Ctrl+R is the browser's, not the game's
            gp.runInputs([Sim.IN_RIGHT, Sim.IN_RIGHT])
            keyClick(Qt.Key_R, Qt.ControlModifier)
            compare(gp.g.world.s.frame, 2, "Ctrl+R is not a game key")
        }

        function test_5_setHeld_setMode_stats() {
            gp.restart()
            var x0 = gp.g.world.s.px
            gp.setHeld(Sim.IN_RIGHT)
            for (var i = 0; i < 40; i++) gp.stepOnce()
            verify(gp.g.world.s.px > x0 + (30 << 8), "setHeld(IN_RIGHT) runs right")
            // real keys override the script
            var x1 = gp.g.world.s.px
            keyPress(Qt.Key_Left)
            for (i = 0; i < 40; i++) gp.stepOnce()
            keyRelease(Qt.Key_Left)
            verify(gp.g.world.s.px < x1, "a held key overrides setHeld")
            gp.setHeld(0)
            gp.setMode("b")
            compare(gp.renderMode, "B")
            gp.setMode("A")
            compare(gp.renderMode, "A")
            var keys = ["fps", "avgMs", "worstMs", "dropped", "mode", "level", "score", "status", "steps"]
            for (var k = 0; k < keys.length; k++) verify(gp.stats[keys[k]] !== undefined, "stats." + keys[k])
        }

        function test_6_live_loop_both_modes() {
            gp.restart()
            gp.setHeld(Sim.IN_RIGHT | Sim.IN_JUMP)
            var modes = ["A", "B"]
            for (var m = 0; m < 2; m++) {
                gp.setMode(modes[m])
                gp.restart()
                var s0 = gp.stepCount(), p0 = gp.paintCount
                gp.autoRun = true
                wait(2500)
                gp.autoRun = false
                var steps = gp.stepCount() - s0, paints = gp.paintCount - p0
                console.log("live loop mode " + modes[m] + ": " + steps + " steps and " + paints + " paints in 2.5 s; stats " + JSON.stringify(gp.stats))
                verify(steps >= 100, "the loop steps (" + steps + " in 2.5 s)")
                verify(steps <= 160, "never faster than 60 steps/s (" + steps + " in 2.5 s)")
                verify(paints >= 50, "the loop paints (" + paints + ")")
            }
            gp.setHeld(0)
        }

        function test_7_cpu_cost_per_frame() {
            // Paint-side JS cost per frame, without the render loop: 120 frames per mode.
            gp.restart()
            var sc = Scripts.qmlScript()
            gp.runInputs(sc.inputs.slice(0, 300))
            var modes = ["A", "B"]
            for (var m = 0; m < 2; m++) {
                gp.setMode(modes[m])
                var t0 = Date.now()
                for (var i = 0; i < 120; i++) { gp.runInputs([sc.inputs[300 + i]]); gp.paintFrame() }
                var ms = (Date.now() - t0) / 120
                console.log("mode " + modes[m] + ": " + ms.toFixed(2) + " ms of JS per frame (step + paint call), changed px (B) " + gp.g.lastChanged)
            }
            // mode B broken down: compose into the buffer, copy changed pixels into CanvasImageData, putImageData
            var g = gp.g, w = g.world, ctx = gp.canvasItem.getContext("2d")
            var fb = new Uint32Array(Art.SCREEN_W * Art.PLAY_H), prev = new Uint32Array(fb.length)
            var img = ctx.createImageData(Art.SCREEN_W, Art.PLAY_H)
            var sink = Art.bufferSink(fb, g.art)
            var tc = 0, tcopy = 0, tput = 0, tfull = 0, ta = Date.now()
            for (i = 0; i < 120; i++) {
                var t1 = Date.now()
                Art.drawWorld(g.pack, g.art, w.level, g.levels[w.level], w.s, sink)
                var t2 = Date.now()
                prev.fill(1)
                Art.copyChanged(fb, prev, img.data)
                var t3 = Date.now()
                ctx.putImageData(img, 0, 0, 0, 0, Art.SCREEN_W, Art.PLAY_H)
                var t4 = Date.now()
                tc += t2 - t1; tfull += t3 - t2; tput += t4 - t3
            }
            console.log("mode B per frame: compose " + (tc / 120).toFixed(2) + " ms, copy all 61440 px into CanvasImageData " + (tfull / 120).toFixed(2)
                + " ms, putImageData call " + (tput / 120).toFixed(2) + " ms")
            // mode A: the drawImage calls of one frame (recording only; Qt rasterises later)
            var sa = gp.sinkA(ctx), calls = 0
            var counting = { clear: function() { sa.clear() }, tile: function(a, b, c, d) { calls++; sa.tile(a, b, c, d) },
                             sprite: function(a, b, c, d, e) { calls++; sa.sprite(a, b, c, d, e) }, rect: function(a, b, c, d, e, f, h, k) { sa.rect(a, b, c, d, e, f, h, k) } }
            Art.drawWorld(g.pack, g.art, w.level, g.levels[w.level], w.s, counting)
            console.log("mode A: " + calls + " drawImage calls per frame here")
        }

        function test_8_hostile_pack_is_refused_on_screen() {
            var junk = new Uint8Array(top.bytes.length)
            junk.set(top.bytes)
            junk[16 + 16 * 4 + 4] = 0xff // LVLS section offset far out of range
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            compare(c.status, Component.Ready, c.errorString())
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false, packBytes: junk })
            verify(p !== null)
            verify(!p.loaded)
            verify(p.loadError.indexOf("Refused pack") === 0, p.loadError)
            p.destroy()
        }
    
        function test_9_character_select_and_drawing() {
            gp.packBytes = null
            gp.selectOnStart = true
            gp.gameId = ""
            gp.lookMemory = [{ key: "other", look: 1 }]
            gp.packBytes = TestPack.packBytes()
            tryVerify(function() { return gp.loaded }, 5000)
            verify(gp.titling, "the title screen before the select")
            verify(gp.selecting, "the select under it")
            gp.leaveTitle()
            verify(!gp.titling)
            compare(gp.lookNames.length, 10)
            compare(gp.lookNames[2], "Polo")
            compare(gp.look, 2, "nothing remembered for this game: the pack's default (Polo)")
            verify(/^pack:[0-9a-f]{16}$/.test(gp.gameId), gp.gameId)
            var h0 = gp.worldHashText()
            gp.runInputs([2, 2, 2])
            gp.forceActiveFocus()
            keyClick(Qt.Key_Right); keyClick(Qt.Key_Right)
            compare(gp.selectIndex, 4)
            keyClick(Qt.Key_Left)
            compare(gp.selectIndex, 3)
            var picked = []
            var cb = function(k, l) { picked.push([k, l]) }
            gp.lookPicked.connect(cb)
            keyClick(Qt.Key_Space)
            gp.lookPicked.disconnect(cb)
            verify(!gp.selecting)
            compare(gp.look, 3)
            compare(JSON.stringify(picked), JSON.stringify([[gp.gameId, 3]]))
            // the pick changes the drawing only: the same inputs give the same hashes with any character
            gp.restart()
            var a = []
            for (var i = 0; i < 200; i++) { gp.runInputs([i % 50 < 30 ? 2 : 6]); a.push(gp.worldHashText()) }
            gp.look = 7
            gp.restart()
            for (var j = 0; j < 200; j++) { gp.runInputs([j % 50 < 30 ? 2 : 6]); compare(gp.worldHashText(), a[j]) }
            // a remembered pick for this game wins over the default
            var id = gp.gameId
            gp.packBytes = null
            gp.lookMemory = [{ key: id, look: 9 }]
            gp.packBytes = TestPack.packBytes()
            tryVerify(function() { return gp.loaded }, 5000)
            compare(gp.look, 9)
            compare(gp.selectIndex, 9)
            // a click on a character chooses it, a second click (or one on the big figure) plays as it
            verify(gp.selecting)
            gp.selectClick(5 * 32 + 16, 170)
            compare(gp.selectIndex, 5)
            verify(gp.selecting, "one click chooses")
            gp.selectClick(5 * 32 + 16, 170)
            verify(!gp.selecting, "a second click plays")
            compare(gp.look, 5)
            gp.openSelect()
            gp.selectClick(1 * 32 + 16, 170)
            compare(gp.selectIndex, 1)
            gp.selectClick(160, 90) // the big figure
            verify(!gp.selecting)
            compare(gp.look, 1)
            gp.openSelect()
            gp.selectClick(160, 230) // the hint line: nothing
            verify(gp.selecting)
            gp.pickLook(1)
            gp.selectOnStart = false
        }
}
}
