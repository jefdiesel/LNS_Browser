import QtQuick
import QtTest
import "qml/game"
import "testsplit3.mjs" as T3
import "qml/game/sim.mjs" as Sim
import "qml/game/sound.mjs" as Sound

// GamePlayer's sound (sound.mjs) over a fake game_audio module (the 0.1.0 method list: every argument a string,
// answers a little later): the effects fixture's seven effects are sent in parts at 22050 Hz, a jump plays sfx_jump at its
// level, the level's song loops, P stops it, M steps through music and sounds, sounds only, off (the host hears soundPicked), replays and
// scripted steps stay silent, closing the player unloads its client. Without the module the game plays silent
// and M says so. With game_audio 0.2.0 the effects and the song go at the device's own rate (48000 here).
Item {
    id: top
    width: 1000; height: 760
    property var calls: []
    property bool missing: false
    property string audioVersion: "0.1.0"
    property string audioRate: "48000"

    function files() { return T3.fixtureFiles("effects") }
    function artLoader(sha, done) { Qt.callLater(function() { var b = top.files()["art/" + sha.slice(0, 16) + ".hpk"]; done(b ? b : "no such file") }) }
    function levelLoader(key, done) { Qt.callLater(function() { var b = top.files()["levels/" + key + ".hpk"]; done(b ? b : "no such level") }) }
    function fakeAudio(m, a, done) {
        for (var i = 0; i < a.length; i++) if (typeof a[i] !== "string") { top.calls.push(["NOT A STRING", m]); break }
        top.calls.push([m].concat(a))
        var r = top.missing ? null : (m === "version" ? { version: top.audioVersion, backend: "null", rate: top.audioRate } : { ok: true })
        Qt.callLater(function() { done(r) })
    }
    function named(m) { var out = []; for (var i = 0; i < top.calls.length; i++) if (top.calls[i][0] === m) out.push(top.calls[i]); return out }
    function last() { return top.calls[top.calls.length - 1] }

    property int hostMode: 2
    Component {
        id: playerC
        GamePlayer {
            anchors.fill: parent; autoRun: true; selectOnStart: false
            soundClient: "lnsb-t"
        }
    }

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        return null
    }

    TestCase {
        name: "GameSound"
        when: windowShown

        function open() {
            var gp = createTemporaryObject(playerC, top)
            gp.levelLoader = top.levelLoader; gp.artLoader = top.artLoader
            gp.soundCall = top.fakeAudio
            gp.soundPicked.connect(function(m) { top.hostMode = m })
            gp.artBytes = top.files()["game.hpk"]
            gp.forceActiveFocus()
            tryVerify(function() { return gp.loaded && gp.g && gp.g.world.s }, 10000)
            return gp
        }

        function test_1_effects_song_pause_mute() {
            top.calls = []; top.missing = false; top.audioVersion = "0.1.0"
            var t0 = Date.now()
            var gp = open()
            compare(named("version").length, 1)
            for (var i = 0; i < Sound.SFX_NAMES.length; i++) {
                var n = Sound.SFX_NAMES[i]
                tryVerify(function() { return gp.snd.fx[n] === "ok" }, 10000, n + " sent")
            }
            compare(named("NOT A STRING").length, 0, "every argument is a string")
            var b = named("begin")
            verify(b.length >= Sound.SFX_NAMES.length)
            verify(/^lnsb-t:fx\.1\.sfx_/.test(b[0][1]), b[0][1])
            compare(gp.snd.rate, 22050, "game_audio 0.1.0: 22050")
            for (var j = 0; j < b.length; j++) compare(b[j][2], String(Sound.RATE), b[j][1])
            // the level's song loops
            tryVerify(function() { return named("song").length > 0 }, 15000, "the song starts")
            console.log("sound: rate 22050: the song looping " + (Date.now() - t0) + " ms after the player opened, "
                + named("begin").length + " uploads, " + named("append").length + " parts")
            verify(/^lnsb-t:song\.[01]$/.test(named("song")[0][1]))
            compare(named("song")[0][2], "1")
            tryVerify(function() { return named("alive").length > 0 }, 3000, "keep-alive while it runs")
            // a jump plays sfx_jump at its level
            var plays0 = named("play").length
            gp.setHeld(Sim.IN_JUMP)
            tryVerify(function() {
                var p = named("play")
                for (var k = plays0; k < p.length; k++) if (/sfx_jump$/.test(p[k][1])) return p[k][2] === "0.35"
                return false
            }, 5000, "the jump sounds")
            gp.setHeld(0)
            // P: the song stops, nothing plays
            keyClick(Qt.Key_P)
            verify(gp.paused)
            tryVerify(function() { return last()[0] === "stopSong" }, 2000, "paused: the song stops")
            var n0 = named("play").length
            wait(300)
            compare(named("play").length, n0, "no effect while paused")
            keyClick(Qt.Key_P)
            tryVerify(function() { return named("song").length >= 2 }, 3000, "playing again: the kept song again")
            compare(named("begin").filter(function(c) { return /song/.test(c[1]) }).length, 1, "the song was sent once")
            // M: the music stops, the effects still play
            keyClick(Qt.Key_M)
            compare(gp.soundMode, Sound.MODE_SOUNDS); verify(gp.soundOn); compare(top.hostMode, Sound.MODE_SOUNDS, "the host hears it")
            compare(findByName(gp, "lnsGameSoundNotice").text, "MUSIC OFF, SOUNDS ON · M: ALL OFF")
            tryVerify(function() { return named("stopSong").length >= 2 }, 2000, "music off: the song stops")
            var songs0 = named("song").length
            tryVerify(function() { return gp.g.world.s.onGround }, 5000, "landed")
            plays0 = named("play").length
            gp.setHeld(Sim.IN_JUMP)
            tryVerify(function() { return named("play").length > plays0 }, 5000, "music off: a jump still sounds")
            gp.setHeld(0)
            compare(named("song").length, songs0, "music off: no song starts")
            // M again: all off (volume 0), then all on
            keyClick(Qt.Key_M)
            verify(!gp.soundOn, "M: off (notice " + gp.soundNotice + ", state " + gp.snd.state + ")"); compare(top.hostMode, Sound.MODE_OFF, "the host hears it")
            var vol = named("volume")
            compare(vol[vol.length - 1][2], "0")
            compare(findByName(gp, "lnsGameSoundNotice").text, "SOUND OFF · M: ALL ON")
            keyClick(Qt.Key_M)
            compare(gp.soundMode, Sound.MODE_ALL); compare(top.hostMode, Sound.MODE_ALL, "the host hears it")
            tryVerify(function() { return named("song").length > songs0 }, 3000, "all on: the kept song again")
            vol = named("volume")
            compare(vol[vol.length - 1][2], Sound.MASTER)
            compare(findByName(gp, "lnsGameSoundNotice").text, "MUSIC AND SOUNDS ON · M: MUSIC OFF")
            // N still switches the render mode
            var m = gp.renderMode
            keyClick(Qt.Key_N)
            verify(gp.renderMode !== m)
            keyClick(Qt.Key_N)
            compare(gp.renderMode, m)
            // scripted steps (autoRun off: replays, tests) are silent
            gp.autoRun = false
            n0 = named("play").length
            gp.setHeld(Sim.IN_JUMP)
            for (var s = 0; s < 120; s++) gp.stepOnce()
            gp.setHeld(0)
            compare(named("play").length, n0, "no sound from scripted steps")
            tryVerify(function() { return last()[0] === "stopSong" }, 2000)
            // closing unloads this client only
            gp.destroy()
            tryVerify(function() { return last()[0] === "unload" }, 2000)
            compare(last()[1], "lnsb-t")
        }

        function test_2_no_module_is_silent() {
            top.calls = []; top.missing = true; top.audioVersion = "0.1.0"
            var gp = open()
            tryVerify(function() { return gp.snd && gp.snd.state === "none" }, 3000)
            gp.setHeld(Sim.IN_JUMP)
            wait(400)
            gp.setHeld(0)
            compare(named("play").length, 0)
            compare(top.calls.length, 1, "only the version question")
            keyClick(Qt.Key_M)
            verify(gp.soundOn, "M changes nothing without the module")
            compare(findByName(gp, "lnsGameSoundNotice").text, "NO SOUND · INSTALL GAME AUDIO")
            // (Qt 6.11 and later, offscreen: the first frames can come late after an earlier player; wait for one)
            tryVerify(function() { return gp.g.world.s.frame > 0 }, 5000, "the game plays on")
            gp.destroy()
        }

        function test_3_no_host_call() {
            var gp = createTemporaryObject(playerC, top)
            gp.levelLoader = top.levelLoader; gp.artLoader = top.artLoader
            gp.artBytes = top.files()["game.hpk"]
            tryVerify(function() { return gp.loaded && gp.g && gp.g.world.s }, 10000)
            compare(gp.snd, null)
            gp.forceActiveFocus()
            keyClick(Qt.Key_M)
            compare(findByName(gp, "lnsGameSoundNotice").text, "NO SOUND · INSTALL GAME AUDIO")
            gp.destroy()
        }

        function test_4_device_rate() {
            top.calls = []; top.missing = false; top.audioVersion = "0.2.0"; top.audioRate = "48000"
            var t0 = Date.now()
            var gp = open()
            for (var i = 0; i < Sound.SFX_NAMES.length; i++) {
                var n = Sound.SFX_NAMES[i]
                tryVerify(function() { return gp.snd.fx[n] === "ok" }, 30000, n + " sent")
            }
            tryVerify(function() { return named("song").length > 0 }, 60000, "the song starts")
            var tSong = Date.now() - t0
            compare(gp.snd.rate, 48000, "game_audio 0.2.0 on a 48 kHz device")
            var b = named("begin")
            verify(b.length >= Sound.SFX_NAMES.length + 1, "seven effects and the song: " + b.length)
            for (var j = 0; j < b.length; j++) compare(b[j][2], "48000", b[j][1])
            var ap = named("append")
            for (var k = 0; k < ap.length; k++) verify(ap[k][2].length <= 262144, "a part fits game_audio's append")
            compare(named("NOT A STRING").length, 0, "every argument is a string")
            console.log("sound: rate 48000: the song looping " + tSong + " ms after the player opened, "
                + b.length + " uploads, " + ap.length + " parts")
            verify(gp.g.world.s.frame > 0, "the game plays on")
            gp.destroy()
            tryVerify(function() { return last()[0] === "unload" }, 2000)
            top.audioVersion = "0.1.0"
        }
    }
}
