import QtQuick
import QtTest
import "qml/game"
import "testsplit3.mjs" as T3
import "qml/game/sim.mjs" as Sim
import "qml/game/art.mjs" as Art
import "qml/game/hpk.mjs" as Hpk
import "qml/game/world.mjs" as World
import "scripts.mjs" as Scripts
import "golden-split.mjs" as Golden

// GamePlayer playing a split v3 game (PACK_FORMAT.md "Split packs v3": a game file, art bundles fetched by
// their sha256, level files that import pictures by hash) under qmltestrunner, from the embedded fixtures
// (testsplit3.mjs). Fake loaders answer after a delay. The art stage shows "Loading the game's art…"; the run
// then plays the v2 golden checkpoints (golden-split.mjs) and both render modes paint the reference frame.
// The saved pick is keyed by the game id. Bad games are refused with the reason. Hashing time in V4 is logged.
Item {
    id: top
    width: 1000; height: 760
    property int delayMs: 300
    property var askedArt: []
    property var askedLevels: []
    property string fixture: "ok"

    function later(fn) {
        var t = Qt.createQmlObject("import QtQuick; Timer { repeat: false }", top)
        t.interval = top.delayMs
        t.triggered.connect(function() { fn(); t.destroy() })
        t.start()
    }
    function files() { return T3.fixtureFiles(top.fixture) }
    function artLoader(sha, done) {
        top.askedArt.push(sha.slice(0, 16))
        later(function() { var b = top.files()["art/" + sha.slice(0, 16) + ".hpk"]; done(b ? b : "no such file") })
    }
    function levelLoader(key, done) {
        top.askedLevels.push(key)
        later(function() { var b = top.files()["levels/" + key + ".hpk"]; done(b ? b : "no such level") })
    }

    GamePlayer { id: gp; anchors.fill: parent; autoRun: false; selectOnStart: false; levelLoader: top.levelLoader; artLoader: top.artLoader }

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        return null
    }

    TestCase {
        name: "SplitGameV3"
        when: windowShown

        function hashText() { return gp.g.world.key + " " + Sim.hex8(Sim.simHash(gp.g.world.s)) }
        function paintAndWait() {
            var before = gp.paintCount
            gp.renderNow()
            tryVerify(function() { return gp.paintCount > before }, 5000)
            wait(60)
        }
        function diffWithReference(tol) {
            var t = tol || 0
            var g = gp.g, w = g.world
            var ref = new Uint32Array(Art.SCREEN_W * Art.PLAY_H)
            Art.composeFrame(ref, g.pack, g.art, w.level, g.levels[w.level], w.s, gp.look)
            var r = Math.round(Screen.devicePixelRatio)
            var DW = Art.SCREEN_W * r, DH = Art.PLAY_H * r
            var d = gp.canvasItem.getContext("2d").getImageData(0, 0, DW, DH).data, bad = 0
            for (var Y = 0; Y < DH; Y++) {
                var row = Math.floor(Y / r) * Art.SCREEN_W
                for (var X = 0; X < DW; X++) {
                    var v = ref[row + Math.floor(X / r)], o = (Y * DW + X) * 4
                    if (Math.abs(d[o] - (v & 255)) > t || Math.abs(d[o + 1] - ((v >>> 8) & 255)) > t || Math.abs(d[o + 2] - ((v >>> 16) & 255)) > t || Math.abs(d[o + 3] - (v >>> 24)) > t) bad++
                }
            }
            return bad
        }
        function playGolden() {
            var sc = Scripts.qmlScript(), G = Golden.SPLIT_GOLDEN
            var done = 0, c = 1
            while (done < sc.inputs.length) {
                var to = c < G.checkpoints.length ? G.checkpoints[c].step : sc.inputs.length
                done += gp.runInputs(sc.inputs.slice(done, to))
                if (gp.loadingKey !== "") tryVerify(function() { return gp.loadingKey === "" }, 5000, gp.loadingKey + " arrives")
                if (done === to && c < G.checkpoints.length) { compare(hashText(), G.checkpoints[c].hash, "after " + to + " steps"); c++ }
            }
            compare(gp.g.world.key, G.key)
            compare(gp.statusText, "WON")
            compare(gp.score, G.score)
        }

        function test_0_hash_time_in_v4() {
            // the whole art stage with sync loaders (sha256 of each bundle + every picture hash), and sha256 of 2 MiB
            var f = T3.fixtureFiles("ok"), got = null
            var t0 = Date.now()
            World.loadGame3(f["game.hpk"], function(h, done) { done(f["art/" + h.slice(0, 16) + ".hpk"]) }, function(r) { got = r })
            var t1 = Date.now()
            verify(got !== null && got.ok, got ? got.why : "no answer")
            var big = new Uint8Array(2 * 1024 * 1024)
            var t2 = Date.now()
            Hpk.sha256Hex(big)
            var t3 = Date.now()
            console.log("v3 art stage (210 KB bundle, 88 pictures): " + (t1 - t0) + " ms; sha256 of 2 MiB: " + (t3 - t2) + " ms")
            verify(t1 - t0 < 3000, "the art stage takes " + (t1 - t0) + " ms")
        }

        function test_1_v3_game_loads_art_then_plays_golden() {
            top.fixture = "ok"
            gp.artBytes = T3.fixtureFiles("ok")["game.hpk"]
            verify(gp.splitMode)
            compare(gp.loadingKey, "the game's art", "the art stage comes first")
            var banner = findByName(gp, "lnsGameLoading")
            verify(banner !== null && banner.visible)
            compare(banner.text, "Loading the game's art…")
            tryVerify(function() { return gp.loaded && gp.loadingKey === "" }, 5000, "art, then swamp-1")
            compare(top.askedArt.join(","), "5949f7c5c5b45e1d", "the one bundle, once")
            compare(gp.gameId, "game:ad0cb34934521ab9f8def04f77793ed9", "the saved pick is keyed by the game id")
            compare(gp.levelName, "Swamp 1")
            compare(gp.worldHashText(), Golden.SPLIT_GOLDEN.checkpoints[0].hash)
            compare(gp.lookNames.length, 10)
            playGolden()
            compare(top.askedLevels.join(","), "swamp-1,lab-1,sewers-1", "each level fetched once")
            gp.setMode("A"); paintAndWait(); compare(diffWithReference(2), 0, "mode A at the end, within 2 per channel")
            gp.setMode("B"); paintAndWait(); compare(diffWithReference(), 0, "mode B at the end, exact")
        }

        function test_2_after_an_art_addition_same_play_and_lambda_coins() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            compare(c.status, Component.Ready, c.errorString())
            top.fixture = "two-bundles"; top.askedArt = []
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false, selectOnStart: false, levelLoader: top.levelLoader, artLoader: top.artLoader })
            p.artBytes = T3.fixtureFiles("two-bundles")["game.hpk"]
            tryVerify(function() { return p.loaded }, 5000)
            compare(top.askedArt.join(","), "5949f7c5c5b45e1d,61e273936fe99f8c", "both bundles, in the game's order")
            compare(p.gameId, "game:ad0cb34934521ab9f8def04f77793ed9", "same game, same saved pick")
            var L = p.g.pack.levels[0], lambda = 0
            for (var i = 0; i < L.entities.length; i++) if (L.entities[i].type === Hpk.ENT_COIN && p.g.pack.sprites[L.entities[i].sprite].name === "items/coins/coin-lambda-spritesheet") lambda++
            compare(lambda, 10, "swamp-1 draws ten lambda coins")
            var sc = Scripts.qmlScript(), n = 0
            while (n < sc.inputs.length) { n += p.runInputs(sc.inputs.slice(n)); if (p.loadingKey !== "") tryVerify(function() { return p.loadingKey === "" }, 5000) }
            compare(p.statusText, "WON"); compare(p.score, Golden.SPLIT_GOLDEN.score)
            p.destroy()
        }

        function test_3_bad_games_are_refused_with_the_reason() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            var cases = [
                ["bad-bundle-sha", "Refused game: art/5949f7c5c5b45e1d.hpk does not match its sha256 in game.hpk"],
                ["bundle-listed-twice", "listed twice"],
                ["over-cap-bundles", "65 art bundles, more than 64"],
                ["missing-picture", "needs a picture this game doesn't have: items/coins/coin-lambda-spritesheet"],
                ["level-no-player", "bad player sprite"]
            ]
            for (var i = 0; i < cases.length; i++) {
                top.fixture = cases[i][0]
                var p = c.createObject(top, { width: 400, height: 300, autoRun: false, selectOnStart: false, levelLoader: top.levelLoader, artLoader: top.artLoader })
                p.artBytes = T3.fixtureFiles(cases[i][0])["game.hpk"]
                tryVerify(function() { return p.loadError !== "" }, 5000, cases[i][0] + " refused")
                verify(p.loadError.indexOf(cases[i][1]) >= 0, cases[i][0] + ": " + p.loadError)
                verify(!p.loaded)
                p.destroy()
            }
        }

        function test_4_no_art_loader_and_a_close_during_the_art_stage() {
            var c = Qt.createComponent("qml/game/GamePlayer.qml")
            var p = c.createObject(top, { width: 400, height: 300, autoRun: false, levelLoader: top.levelLoader })
            p.artBytes = T3.fixtureFiles("ok")["game.hpk"]
            compare(p.loadError, "no art loader")
            p.destroy()
            // closed while a bundle is on its way: its late answer is dropped without errors
            top.fixture = "ok"
            var q = c.createObject(top, { width: 400, height: 300, autoRun: false, levelLoader: top.levelLoader, artLoader: top.artLoader })
            q.artBytes = T3.fixtureFiles("ok")["game.hpk"]
            compare(q.loadingKey, "the game's art")
            q.destroy()
            wait(top.delayMs + 200)
        }
    }
}
