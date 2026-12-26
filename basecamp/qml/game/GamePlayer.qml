// Plays a side-scroller game (HPK1 data files) inside LNS Browser.
//
// The pack is DATA only: tiles, sprites, levels (its songs and effects are read, not played: Basecamp has no QtMultimedia).
// Two inputs: packBytes (a bundled pack, one file) or artBytes + levelLoader (a split game: the art file,
// and loader(key, done) that fetches levels/<key>.hpk and calls done(bytes) or done("why")). A split
// game plays through world.mjs: levels arrive as exits lead to them; "Loading <key>…" shows while a
// step waits for one, and a notice says why an exit cannot be followed.
// The engine (sim.mjs) and the drawing (art.mjs) are part of the browser; nothing from the pack runs.
// Native 320x240 device screen (playfield 320x192 + HUD 48), scaled by a whole number, crisp pixels.
// Fixed 60 steps/s from a FrameAnimation accumulator; catch-up is capped so a stall cannot spiral.
//
// Keys: Left/Right or A/D move · Space/Up/W/Z/X jump · P pause · M sound · N render mode · Esc close. No R while playing
// (Jef 2026-12-23): 3 lives, 100 coins or a life pickup add one. Dying (or running out of time) shows it for
// retryFrames sim frames, then spends a life: a new life in the CURRENT level (Sim.worldRetry: arrival point,
// score, coins and collected items kept). The last life ends in GAME OVER; jump or R starts again from level 1
// (Sim.worldContinue 'start'). After a win, R starts over.
// Render modes (M): "A" = Context2D.drawImage per tile and sprite from atlases built once;
//                   "B" = the whole playfield composed in JS into one RGBA buffer, then one putImageData.
// Characters (PLYR): a game with more than one opens on the character select (←/→ choose, jump plays); C opens it
// mid-run (the run waits), C or Esc closes it. The pick is cosmetic (no effect on the sim or replays) and is
// remembered per game (lookPicked -> core browser_state game_looks).
// Recording (tests, video): film({ dir, every, scale, pre, inputs, tail }) steps in-process and saves each shot as a PNG.
// Scripting (QML inspector): objectName "lnsGamePlayer", setHeld(mask), setMode("A"|"B"), restart(), retryLevel(),
// setPaused(bool), and the `stats` object; a "lns-game-stats {json}" line is logged every 5 s.
// Replays and the Finisher claim (docs/GAME-REPLAY.md, replay.mjs): every step the engine really takes is recorded,
// with the markers it applied first (the automatic retry = 256 on its step; a start over by key = 1024 on the next
// step). restart() and a new game start a new run at the game's start level; paused frames, the character select and a
// step waiting for a level are not steps, and recording stops at the win. A won run of a v3 split game opened from a
// root list (gameRoot) shows the finish screen; its Claim button (or Enter) emits claimRequested(serial, replay) once,
// and the browser answers with claimAnswered(serial, ok, message).
import QtQuick
import "hpk.mjs" as Hpk
import "sim.mjs" as Sim
import "art.mjs" as Art
import "world.mjs" as World
import "replay.mjs" as Replay
import "sound.mjs" as Sound

Item {
    id: player
    clip: true // never draws outside its area (a short window, a panel beside it)
    objectName: "lnsGamePlayer"
    focus: true
    activeFocusOnTab: true

    // ---- inputs
    property var packBytes: null
    property var artBytes: null             // split game: the art file (game.hpk)
    property var levelLoader: null          // split game: function(key, done), done(bytes) or done("why")
    property var artLoader: null            // split v3 game: function(sha256, done) for art/<sha16>.hpk bundles
    property int artGen: 0                  // a newer load() drops an older load's art answers
    readonly property bool splitMode: !!artBytes
    property string title: ""
    property bool autoRun: true             // false: nothing steps unless a test calls runInputs()/stepOnce()
    property bool showStats: false          // the measuring overlay (fps, frame times): tests and debugging only
    property bool autoRetry: true           // a death or time-up starts the current level again after retryFrames
    property int retryFrames: 60            // Sim.RETRY_FRAMES
    property int retries: 0
    property alias canvasRenderStrategy: canvas.renderStrategy
    readonly property alias canvasItem: canvas

    // ---- readable state
    property string renderMode: "A"
    property bool paused: false
    property bool loaded: false
    property string loadError: ""
    property int levelIndex: 0
    property int levelCount: 0
    property string levelName: ""
    property string levelKey: ""
    property string loadingKey: ""          // split game: the level a step is waiting for ("" = none)
    property string notice: ""              // split game: why the last exit cannot be followed, or a level failed
    property int score: 0
    property int coins: 0
    property int lives: 3
    property int best: 0
    property bool newBest: false
    property int status: 0
    property string statusText: "PLAYING"
    property int steps: 0                   // published once a second (see stats); stepCount() is live
    property int stepsDropped: 0
    property real fps: 0
    property real avgFrameMs: 0
    property real worstFrameMs: 0
    property real avgWorkMs: 0
    property real worstWorkMs: 0
    property int paintCount: 0
    property var stats: ({ fps: 0, avgMs: 0, worstMs: 0, dropped: 0, mode: "A", level: 0, score: 0, status: 0, steps: 0, workMs: 0, worstWorkMs: 0, paintMs: 0, worstPaintMs: 0 })
    readonly property int pixelScale: Math.max(1, Math.floor(Math.min(width / Art.SCREEN_W, height / Art.SCREEN_H)))
    // device pixels per point (2 on a Retina screen): a scale in steps of 1/dpr still gives every game pixel the same
    // whole number of device pixels, so a 700-point window shows the game at 1.5 (3 device pixels) instead of 1
    property real devicePixelRatio: Screen.devicePixelRatio > 0 ? Screen.devicePixelRatio : 1
    readonly property real crispScale: {
        var d = Math.max(1, Math.round(devicePixelRatio))
        return Math.max(1, Math.floor(Math.min(width / Art.SCREEN_W, height / Art.SCREEN_H) * d) / d)
    }
    // the screen's drawn scale: whole device pixels when it fits, otherwise smaller so all of it shows (never below a quarter)
    readonly property real screenScale: (width >= Art.SCREEN_W && height >= Art.SCREEN_H) ? crispScale
        : Math.max(0.25, Math.min(width / Art.SCREEN_W, height / Art.SCREEN_H))

    // HUD strings (the device's bottom 48 px)
    property string hudObjective: ""
    property string hudTime: ""

    signal closeRequested()
    signal leaveCancelled() // RESUME in the Leave dialog: the host drops what LEAVE would have done
    // Set by the host while it has a panel or popup open that Esc closes: Esc then goes to the host (closes the panel)
    // and the game stays; the close button still closes the game.
    property bool escapeYields: false
    // Character select (cosmetic only: no effect on the sim, hashes or replays). lookMemory = [{key, look}] from the
    // browser (core browser_state game_looks); lookPicked asks it to remember a pick for this game.
    property var lookMemory: []
    property string gameId: ""
    signal lookPicked(string key, int look)
    /** The look remembered for this game, or -1. */
    function rememberedLook(key) {
        var m = lookMemory || []
        for (var i = m.length - 1; i >= 0; i--) if (m[i] && m[i].key === key && typeof m[i].look === "number") return m[i].look
        return -1
    }
    property int look: -1                   // the picked character (PLYR index); -1 = the pack's default
    property bool selectOnStart: true       // open the select when a game with characters loads (tests set false)
    property bool selecting: false          // the select is showing: nothing steps
    // The title screen (Jef 2026-12-24: "each game needs a title page before the chars picker"): once, when a game
    // opens with start screens on (selectOnStart), before the select. Outside the sim: no steps, nothing recorded.
    property bool titling: false
    property bool titleDone: false
    // The games the Finisher referee (lez.itsremi.app/faucet/pioneers/finisher/games) lists on 2026-12-24, by v3 game id
    // (it stays the same across versions): their title says plainly that a Finisher NFT can be claimed (quorum r2: "if
    // this game offers one" left everyone unsure). Another game says nothing there; its finish screen still offers a claim.
    property var finisherGameIds: ["fe1ceb2d5b6231c208f69ac7aabaf102", "bcfa80b3aaf6ae9a989865981ff9af65",
        "ff967745b97200cb03d2d2aebab324ae", "9aa8e6f9da74dbb2637c8b75efd08f70"]
    property string displayTitle: ""        // the site's "# title" for the game's folder (Main), else the pack's META name
    property bool selectMidRun: false       // opened with C during a run (Esc / C go back to the run)
    property int selectIndex: 0
    property int selectTick: 0
    property bool lookChosen: false         // picked in this session (a late lookMemory must not override it)
    property var lookNames: []
    property var boostList: []              // HUD: running power-ups [{ kind, x, secs, red }]
    property string pickupTitle: ""         // a pickup's banner for 2 s (Art.pickupBanner): "DOUBLE JUMP · 20 S"
    property string pickupSub: ""           // and what it does: "JUMP AGAIN IN THE AIR"
    property bool filming: false
    property int filmShots: 0
    property string filmError: ""

    // The Finisher claim (docs/GAME-REPLAY.md §2-3). Set by the browser before the game loads.
    property string gameRoot: ""            // CID of the lns-links/1 root list the game was opened from ("" = no claim)
    property string gameName: ""            // the LNS name the game was opened by, or ""
    property string browserVersion: ""      // written into the replay ("browser")
    // Sound (sound.mjs): the host's call into the game_audio core module, function(method, args, done(answer or
    // null)); null = no sound. The game never waits on it and never depends on it.
    property var soundCall: null
    property string soundClient: "lnsb"     // this player's own client name in game_audio
    property int soundMode: Sound.MODE_ALL  // M: MODE_ALL (music and sounds), MODE_SOUNDS (no music), MODE_OFF; the host remembers it (soundPicked)
    readonly property bool soundOn: soundMode !== Sound.MODE_OFF
    property string soundNotice: ""         // Sound.modeNotice(soundMode), for 2.5 s
    property var snd: null                  // the driver (Sound.newDriver), made on the first load with soundCall
    // sound can be heard now: the game runs on screen (not paused, hidden, filming, at the title or the select)
    readonly property bool soundLive: loop.running && soundOn
    signal soundPicked(int mode)
    property int claimMaxBytes: Replay.MAX_BYTES // a longer replay is not sent ("Run too long to claim")
    property int runSerial: 0               // a new run (a game opening, restart()): an older claim's answer is dropped
    property var finish: null               // a won, claimable run: { steps, time, score, coins, lives, key, hash, gameId, title, replay ("" = not sendable) }
    property string claimState: ""          // "" (can claim) | "sending" | "sent" | "pending" (under way: can be checked) | "landed" | "failed" (can try again) | "blocked" (not sendable)
    property string claimNumber: ""         // the Finisher NFT's number once the claim has landed
    property string claimMessage: ""        // the plain line under the button
    // A claim that failed (no Logos Pioneers yet, a cancel, a refusal) can be tried again; only a sent claim ends it.
    readonly property bool claimReady: finish !== null && (claimState === "" || claimState === "failed" || claimState === "pending")
    // "Leave this game?" (x or Esc while a run or an unclaimed win is at stake): quorum 2026-12-24, one tap lost the run
    property bool leaveAsking: false
    property int leaveChoice: 0             // the Leave dialog's chosen button: 0 RESUME (the default), 1 LEAVE
    signal claimRequested(int serial, string replay)
    /** A claim may be offered: a split v3 game with a game id, opened from a root list. */
    function canClaim() {
        return !!(g && g.split && g.game.art && g.game.art.v3 && /^[0-9a-f]{32}$/.test(String(g.game.art.gameId)) && gameRoot !== "")
    }
    /** A new run: the recorder empty, no finish screen, no claim. */
    function newRun() {
        if (g && g.rec) { Replay.reset(g.rec); g.won = false }
        if (g && g.split) g.diverged0 = g.game.stats.divergedSteps
        runSerial++
        pickupTitle = ""; pickupSub = ""
        leaveAsking = false
        finish = null
        claimState = ""
        claimMessage = ""
    }
    /** After the winning step: freeze the run's end and, for a claimable game, write its replay. */
    function finishRun() {
        g.won = true
        if (!canClaim()) return
        // a step taken over the exit of a level that failed to load: a referee with every level would have crossed there
        if (g.split && g.game.stats.divergedSteps !== g.diverged0) g.rec.broken = true
        var s = g.world.s, art = g.game.art
        var end = { status: statusName(s.status), key: g.world.key, score: s.score, coins: s.coins, lives: s.lives, hash: worldHashText() }
        var text = Replay.replayJson(g.rec, {
            gameId: art.gameId, gameSha256: art.sha256, root: gameRoot, name: gameName, look: look,
            browser: browserVersion, start: g.game.startKey, end: end
        })
        var sendable = text !== "" && Replay.byteLength(text) <= claimMaxBytes
        finish = {
            steps: g.rec.steps, time: Replay.timeText(g.rec.steps - g.rec.from), score: s.score, coins: s.coins, lives: s.lives,
            key: end.key, hash: end.hash, gameId: String(art.gameId), title: art.meta && art.meta.name ? String(art.meta.name).slice(0, 200) : "",
            replay: sendable ? text : ""
        }
        claimState = sendable ? "" : "blocked"
        claimNumber = ""
        claimMessage = sendable ? "" : (g.rec.broken ? "This run can't be claimed" : "Run too long to claim")
    }
    /** The Claim button: until one claim of this run is sent. */
    function claim() {
        if (!claimReady || !finish.replay) return false
        claimState = "sending"
        claimMessage = ""
        claimRequested(runSerial, finish.replay)
        return true
    }
    /** The browser's answer to claimRequested (dropped if it is for an older run). */
    function claimAnswered(serial, ok, message, state, number) {
        if (serial !== runSerial || claimState !== "sending") return
        var st = String(state || "")
        // Logos Pioneers 0.7.2 says where the claim is: landed ends it; working / verified / sent can be checked again
        // with the same request (a repeat answers with the claim's state and pays nothing). An answer without a state
        // (an older provider) is not offered again: a second claim there could pay a second run record.
        if (ok && st === "landed") { claimState = "landed"; claimNumber = String(number || "") }
        else if (ok && (st === "working" || st === "verified" || st === "sent")) claimState = "pending"
        else claimState = ok ? "sent" : "failed"
        claimMessage = String(message || (ok ? "Sent to Logos Pioneers" : "Logos Pioneers could not claim this run."))
    }

    /** After a load: the game's characters, its id, and the remembered pick (or the pack's default). */
    function setupLooks() {
        var P = g && g.pack ? g.pack.looks : null
        var names = []
        if (P) for (var i = 0; i < P.list.length; i++) names.push(P.list[i].name)
        lookNames = names
        // the saved pick's key: a v3 game's id stays the same as art is added; v2 and packs use their bytes
        if (!gameId && g) gameId = g.split ? (g.game.art.v3 ? ("game:" + g.game.art.gameId) : ("art:" + g.game.art.sha256.slice(0, 16))) : ("pack:" + Hpk.sha256Hex(g.pack.bytes).slice(0, 16))
        lookChosen = false
        applyRememberedLook()
        selectMidRun = false
        selecting = !!(P && P.list.length > 1 && selectOnStart)
        if (selectOnStart && !titleDone && !filming) titling = true
    }
    /** "Title: subtitle" -> [title, subtitle] (the first ":" splits; no ":" -> no subtitle). */
    function titleParts() {
        var t = String(displayTitle || gameTitle() || title || "").trim()
        var i = t.indexOf(":")
        return i > 0 ? [t.slice(0, i).trim(), t.slice(i + 1).trim()] : [t, ""]
    }
    /** The art credit the pack's own license lines support: every line CC0 and one naming The Manings by Maning. */
    function artCredit() {
        var m = g && g.pack ? g.pack.meta : null
        if (!m || !m.licenses || !m.licenses.length) return ""
        var manings = false
        for (var i = 0; i < m.licenses.length; i++) {
            var s = String(m.licenses[i])
            if (s.indexOf("CC0") !== 0) return ""
            if (s.indexOf("from The Manings by Maning") !== -1) manings = true
        }
        return manings ? "ART: THE MANINGS BY MANING (CC0)" : "ART: CC0"
    }
    /** Opened by its LNS name and on the referee's list: the title says a Finisher NFT can be claimed. */
    function hasFinisher() {
        if (gameRoot === "" || !g || !g.split || !g.game || !g.game.art || !g.game.art.v3) return false
        return finisherGameIds.indexOf(String(g.game.art.gameId)) !== -1
    }
    /** Space, Enter, a jump key or a click: the title gives way to the select (or the game). */
    function leaveTitle() {
        if (!titling) return
        titling = false
        titleDone = true
        if (g) g.fresh = true
        keysDown = ({}); keysTapped = ({})
        forceActiveFocus()
        if (selecting) selectCanvas.requestPaint()
        canvas.requestPaint()
    }
    function applyRememberedLook() {
        if (lookChosen || !g || !g.pack) return
        var P = g.pack.looks
        if (!P) { look = -1; return }
        var r = rememberedLook(gameId)
        look = (r >= 0 && r < P.list.length) ? r : P.defaultLook
        selectIndex = look
    }
    onLookMemoryChanged: applyRememberedLook()
    function openSelect() {
        if (lookNames.length < 2 || selecting) return
        selectIndex = Math.max(0, look)
        selectMidRun = loaded && status === Sim.ST_PLAYING
        selecting = true
        selectCanvas.requestPaint()
    }
    function closeSelect() { if (selecting && selectMidRun) { selecting = false; if (g) g.fresh = true } }
    /** A click on the character select (screen coordinates): a character chooses it, the chosen one (or the big
     *  figure above) plays as it. */
    function selectClick(x, y) {
        if (!selecting || !g || !g.pack || !g.pack.looks) return
        forceActiveFocus()
        var n = g.pack.looks.list.length
        if (!n) return
        if (y >= 146 && y < 200) {
            var cell = Math.floor(Art.SCREEN_W / n), x0 = Math.floor((Art.SCREEN_W - cell * n) / 2)
            var i = Math.floor((x - x0) / cell)
            if (i < 0 || i >= n) return
            if (i === selectIndex) pickLook(i)
            else { selectIndex = i; selectCanvas.requestPaint() }
            return
        }
        if (y >= 30 && y < 140) pickLook(selectIndex)
    }
    /** Something is lost if the player closes now: a run under way, or a win not yet claimed. */
    function runAtStake() {
        if (!loaded || !g) return false
        // a claim handed to Logos Pioneers ("sending") goes on without the player
        if (finish !== null && status === Sim.ST_WON) return claimState === "" || claimState === "failed"
        if (selecting && !selectMidRun) return false
        var s = g.world && g.world.s
        var played = !!s && ((s.frame | 0) > 0 || (levelIndex | 0) > 0) // a fresh start (or R) has nothing to lose
        return played && (status === Sim.ST_PLAYING || status === Sim.ST_DEAD || status === Sim.ST_TIMEOUT)
    }
    /** x or Esc: closes at once when nothing is at stake, else pauses and asks. */
    function askLeave() {
        if (leaveAsking) { answerLeave(true); return }
        if (!runAtStake()) { closeRequested(); return }
        if (!paused) setPaused(true)
        leaveChoice = 0 // RESUME first: a habitual Enter never ends the run (quorum r2)
        leaveAsking = true
        forceActiveFocus() // opened by a click on x: the dialog's keys still work
    }
    function answerLeave(leave) {
        if (!leaveAsking) return
        leaveAsking = false
        if (leave) closeRequested()
        else { setPaused(false); forceActiveFocus(); leaveCancelled() }
    }
    function moveSelect(d) {
        var n = lookNames.length
        if (!n) return
        selectIndex = (selectIndex + (d | 0) + n * 4) % n
        selectCanvas.requestPaint()
    }
    function pickLook(i) {
        var n = lookNames.length
        if (!n) return
        look = Math.max(0, Math.min(n - 1, i | 0))
        lookChosen = true
        selecting = false
        selectMidRun = false
        if (gameId) lookPicked(gameId, look)
        if (g) g.fresh = true
        keysDown = ({}); keysTapped = ({})
        canvas.requestPaint()
    }

    readonly property real stepMs: 1000 / 60
    readonly property int maxCatchUp: 4

    // Engine, art and counters live in one plain JS object (no property notifications per step).
    property var g: null
    property int heldMask: 0
    property var keysDown: ({})
    property var keysTapped: ({})

    // ------------------------------------------------------------------ loading

    function load() {
        var refocus = claimButton.activeFocus
        newRun()
        if (refocus) player.forceActiveFocus()
        loaded = false
        loadError = ""
        loadingKey = ""
        notice = ""
        g = null
        artGen++
        if (artBytes) { loadSplit(); return }
        if (!packBytes) { loadError = "no pack"; return }
        var r = Hpk.openPack(packBytes)
        if (!r.ok) { loadError = "Refused pack: " + r.why; console.log("lns-game refused pack: " + r.why); return }
        if (!r.pack.levels.length) { loadError = "The pack has no levels."; return }
        var art = Art.prepareArt(r.pack, { maxPixels: 4 << 20 })
        if (!art.ok) { loadError = "Refused pack: " + art.why; return }
        var levels = Sim.worldFromPack(r.pack)
        g = {
            pack: r.pack, art: art, levels: levels, world: Sim.worldInit(levels, 0),
            acc: 0, steps: 0, dropped: 0, ended: false, rec: Replay.newRecorder(), won: false,
            atlas: null, fb: new Uint32Array(Art.SCREEN_W * Art.PLAY_H), prev: new Uint32Array(Art.SCREEN_W * Art.PLAY_H),
            img: null, sinkB: null, fresh: true, lastChanged: 0,
            w1: newWindow(), w5: newWindow()
        }
        g.sinkB = Art.bufferSink(g.fb, art)
        g.prev.fill(1)
        levelCount = levels.length
        loaded = true
        soundStart()
        setupLooks()
        syncState()
        canvas.requestPaint()
    }

    function loadSplit() {
        if (typeof levelLoader !== "function") { loadError = "no level loader"; return }
        if (Hpk.fileVersion(artBytes) === Hpk.HPK_VERSION_V3) { // split v3: fetch and check the art bundles first
            if (typeof artLoader !== "function") { loadError = "no art loader"; return }
            var gen = artGen
            loadingKey = "the game's art"
            World.loadGame3(artBytes, artLoader, function(r3) {
                if (gen !== artGen) return // closed or reloaded meanwhile
                loadingKey = ""
                if (!r3.ok) { loadError = "Refused game: " + r3.why; console.log("lns-game refused game: " + r3.why); return }
                startSplit(r3.art)
            })
            return
        }
        startSplit(artBytes)
    }

    /** A split game over its art: v2 art file bytes, or the art World.loadGame3 assembled (v3). */
    function startSplit(artInput) {
        var art = Art.newArt()
        var r = World.createGame(artInput, levelLoader, {
            retryFailed: true, // a level that failed to fetch is fetched again when the player reaches its exit
            onLevel: function(game, i) { return Art.addLevelArt(art, game.pack, i, { maxPixels: 4 << 20 }) },
            onChange: function(game) { if (g && g.game === game) gameChanged() }
        })
        if (!r.ok) { loadError = "Refused game: " + r.why; console.log("lns-game refused game: " + r.why); return }
        g = {
            split: true, game: r.game, pack: r.game.pack, art: art, levels: r.game.sims, world: r.game.w,
            acc: 0, steps: 0, dropped: 0, ended: false, rec: Replay.newRecorder(), won: false, diverged0: 0, noticeSerial: 0,
            atlas: null, fb: new Uint32Array(Art.SCREEN_W * Art.PLAY_H), prev: new Uint32Array(Art.SCREEN_W * Art.PLAY_H),
            img: null, sinkB: null, fresh: true, lastChanged: 0,
            w1: newWindow(), w5: newWindow()
        }
        g.sinkB = Art.bufferSink(g.fb, art)
        g.prev.fill(1)
        soundStart()
        setupLooks()
        r.game.start()
        gameChanged()
    }

    /** Split game: a level arrived or failed, a step started or stopped waiting, the player crossed. */
    function gameChanged() {
        var gm = g.game
        g.world = gm.w
        var hd = g.sndHeld
        if (hd && gm.holding !== hd.hold) { // the held step ran again (its state stepped on), or the hold was dropped
            g.sndHeld = null
            if (snd && hd.s.frame !== hd.frame) snd.noteStep(hd.s, hd.level, hd.alive0)
        }
        if (loadingKey !== gm.loadingKey()) loadingKey = gm.loadingKey()
        var n = gm.notices.length ? gm.notices[gm.notices.length - 1] : ""
        // a new notice shows again even with the same text (the player reached a failed level's exit again)
        if (n !== notice || gm.noticeSerial !== g.noticeSerial) { notice = n; if (n) noticeTimer.restart() }
        g.noticeSerial = gm.noticeSerial
        levelCount = gm.keys.length
        if (!gm.w.s) {
            if (gm.error) loadError = gm.error
            return
        }
        if (!loaded) loaded = true
        syncState()
        canvas.requestPaint()
        if (selecting) selectCanvas.requestPaint() // the characters' art arrives with the first level
    }
    function holdingNow() { return !!(g && g.split && (g.game.holding || !g.game.w.s)) }

    function newWindow() {
        return { t: 0, ticks: 0, sum: 0, worst: 0, work: 0, worstWork: 0, paint: 0, worstPaint: 0, paints: 0, dropped: 0, steps: 0, compose: 0, copy: 0 }
    }

    onPackBytesChanged: load()
    onArtBytesChanged: load()
    onLevelLoaderChanged: if (artBytes && !g) load()
    Component.onCompleted: { if ((packBytes || artBytes) && !g) load(); forceActiveFocus() }
    Component.onDestruction: { artGen++; if (snd) snd.close() } // an art bundle answering after close is dropped

    // ------------------------------------------------------------------ public controls

    /** Script input: IN_LEFT 1 | IN_RIGHT 2 | IN_JUMP 4 held until changed (0 = release). Real keys override. */
    function setHeld(mask) { heldMask = (Number(mask) | 0) & 7 }
    function setMode(m) {
        var v = String(m).toUpperCase() === "B" ? "B" : "A"
        if (v === renderMode) return
        renderMode = v
        if (g) { g.prev.fill(1); resetWindows() }
        canvas.requestPaint()
    }
    function toggleMode() { setMode(renderMode === "A" ? "B" : "A") }

    // ------------------------------------------------------------------ sound (sound.mjs; silent without game_audio)

    /** A game started: the driver (made once, asking game_audio's version) renders and sends its effects. */
    function soundStart() {
        if (!snd && typeof soundCall === "function") {
            var call = soundCall
            snd = Sound.newDriver(function(m, a, done) { call(m, a, done) }, soundClient)
            soundApply()
            snd.start()
        }
        if (snd && g) { g.sndHeld = null; snd.usePack(g.pack) }
    }
    /** Each frame, and whenever sound may have to stop: effects of the steps just taken, the level's song. */
    function soundFrame() {
        if (!snd) return
        var st = g && g.world.s ? g.world.s.status : -1
        var song = (soundLive && st !== Sim.ST_WON && st !== Sim.ST_GAMEOVER && st >= 0) ? Sound.songNow(g.pack, g.world.level) : null
        snd.frame(soundLive, song)
    }
    onSoundLiveChanged: soundFrame()
    // (from soundMode itself: in onSoundModeChanged the soundOn binding can still hold the old value)
    function soundApply() { if (snd) { snd.setMusic(soundMode === Sound.MODE_ALL); snd.setOn(soundMode !== Sound.MODE_OFF) } }
    /** M: the next sound setting (the host remembers it). Without game_audio it says so instead. */
    function toggleSound() {
        if (!snd || snd.state === "none") soundNotice = "NO SOUND · INSTALL GAME AUDIO"
        else {
            soundMode = Sound.nextMode(soundMode)
            soundPicked(soundMode)
            soundNotice = Sound.modeNotice(soundMode)
        }
        soundNoticeTimer.restart()
    }
    onSoundModeChanged: soundApply()
    onSoundCallChanged: if (g && !snd) soundStart() // the host may hand it over after the game loaded
    function setPaused(p) { paused = !!p; if (!paused) pausedByHost = false; if (g) g.acc = 0 }
    // Paused because the host went to the back (another app in front, minimised): P or a click plays on.
    property bool pausedByHost: false
    function hostPause() {
        if (!loaded || paused || titling || (selecting && !selectMidRun)) return false // nothing runs there: no pause to lift
        setPaused(true)
        pausedByHost = true
        return true
    }
    /** A new run at the game's start level (R after a win, scripts); the recorder starts again. */
    function restart() {
        if (!g) return
        var refocus = claimButton.activeFocus
        if (g.split) { g.game.restart(); g.world = g.game.w } else g.world = Sim.worldInit(g.levels, 0)
        g.ended = false; g.acc = 0; g.downFor = 0; retries = 0
        newBest = false
        keysTapped = ({})
        newRun()
        if (refocus) player.forceActiveFocus()
        syncState()
        canvas.requestPaint()
    }
    /** Spend a life: a new life in the current level (arrival point; score, coins, collected items kept), or GAME OVER on the last one.
     * True when it happened. Outside a step (inStep not true) it is recorded as 256 on the next step. */
    function retryLevel(inStep) {
        if (!g || holdingNow()) return false
        if (g.split) { if (!g.game.retry()) return false; g.world = g.game.w } else Sim.worldRetry(g.levels, g.world)
        if (inStep !== true) Replay.markNext(g.rec, Sim.IN_RETRY)
        g.ended = false; g.acc = 0; g.downFor = 0
        retries = g.world.retries
        keysTapped = ({})
        syncState()
        canvas.requestPaint()
        return true
    }
    /** Game over only: start again from level 1 (Sim.worldContinue 'start', the game's choice) or, for replays, in this level.
     * True when it happened. Outside a step (a key, a script) it is recorded as 1024 / 512 on the next step. */
    function continueGame(mode, inStep) {
        if (!g || holdingNow() || !g.world.s || g.world.s.status !== Sim.ST_GAMEOVER) return false
        if (g.split) { if (!g.game.continueGame(mode)) return false; g.world = g.game.w } else Sim.worldContinue(g.levels, g.world, mode)
        if (inStep !== true) Replay.markNext(g.rec, mode === "start" ? Sim.IN_START_OVER : Sim.IN_CONTINUE)
        g.ended = false; g.acc = 0; g.downFor = 0
        retries = g.world.retries
        if (mode === "start") { newBest = false; g.rec.from = g.rec.steps } // the finish time is the winning run's alone, as the referee counts it
        keysTapped = ({})
        syncState()
        canvas.requestPaint()
        return true
    }
    // Every step since the game opened (test kit use); restart() does not reset it. A claim uses the recorder's own count (g.rec.steps).
    function stepCount() { return g ? g.steps : 0 }
    /** The game's own name (its META), "" when it has none. */
    function gameTitle() { return (g && g.pack && g.pack.meta && g.pack.meta.name) ? String(g.pack.meta.name).slice(0, 200) : "" }
    /** "<level index> <worldHash>" (bundled pack) or "<level key> <simHash>" (split game). */
    function worldHashText() {
        if (!g || !g.world.s) return ""
        return g.split ? (g.world.key + " " + Sim.hex8(Sim.simHash(g.world.s))) : (g.world.level + " " + Sim.hex8(Sim.worldHash(g.world)))
    }
    /** Tests: run these inputs now, one engine step each (no rendering, no keys). Returns how many were taken (a split game stops at a hold). */
    function runInputs(list) {
        if (!g) return 0
        var n = 0
        for (var i = 0; i < list.length; i++) {
            if (holdingNow()) break
            stepWith(list[i] | 0)
            n++
        }
        syncState()
        return n
    }
    function renderNow() { canvas.requestPaint() }

    // ------------------------------------------------------------------ input

    function keyBit(k) {
        if (k === Qt.Key_Left || k === Qt.Key_A) return Sim.IN_LEFT
        if (k === Qt.Key_Right || k === Qt.Key_D) return Sim.IN_RIGHT
        if (k === Qt.Key_Space || k === Qt.Key_Up || k === Qt.Key_W || k === Qt.Key_Z || k === Qt.Key_X) return Sim.IN_JUMP
        return 0
    }
    function isGameKey(event) {
        if (event.modifiers & (Qt.ControlModifier | Qt.MetaModifier | Qt.AltModifier)) return false
        var k = event.key
        if (k === Qt.Key_Escape && escapeYields) return false // the host's open panel takes Esc first
        return keyBit(k) !== 0 || k === Qt.Key_R || k === Qt.Key_P || k === Qt.Key_M || k === Qt.Key_N || k === Qt.Key_Escape || k === Qt.Key_C || k === Qt.Key_Return || k === Qt.Key_Enter
    }
    function keyMask() {
        var b = 0, k
        for (k in keysDown) if (keysDown[k]) b |= keysDown[k]
        for (k in keysTapped) b |= keysTapped[k]
        keysTapped = ({})
        return b
    }

    // the browser's own window shortcuts (Escape, Left/Right for PDFs) must not take the game keys
    Keys.onShortcutOverride: function(event) { if (isGameKey(event)) event.accepted = true }
    Keys.onPressed: function(event) {
        if (!isGameKey(event)) return
        event.accepted = true
        var k = event.key
        if (leaveAsking) {
            if (event.isAutoRepeat) return
            if (k === Qt.Key_Left || k === Qt.Key_Right || k === Qt.Key_A || k === Qt.Key_D || k === Qt.Key_Tab) leaveChoice = 1 - leaveChoice
            else if (k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space) answerLeave(leaveChoice === 1)
            else if (k === Qt.Key_Escape || k === Qt.Key_P || k === Qt.Key_C) answerLeave(false) // Esc backs out, as in a pause menu
            return
        }
        if (titling) {
            if (event.isAutoRepeat) return
            if ((keyBit(k) & Sim.IN_JUMP) || k === Qt.Key_Return || k === Qt.Key_Enter) leaveTitle()
            else if (k === Qt.Key_Escape) askLeave()
            else if (k === Qt.Key_M) toggleSound()
            else if (k === Qt.Key_N) toggleMode()
            return
        }
        if (selecting) {
            if (k === Qt.Key_Left || k === Qt.Key_A) moveSelect(-1)
            else if (k === Qt.Key_Right || k === Qt.Key_D) moveSelect(1)
            else if (event.isAutoRepeat) return
            else if ((keyBit(k) & Sim.IN_JUMP) || k === Qt.Key_Return || k === Qt.Key_Enter) pickLook(selectIndex)
            else if (k === Qt.Key_C) closeSelect()
            else if (k === Qt.Key_Escape) { if (selectMidRun) closeSelect(); else askLeave() }
            return
        }
        if (event.isAutoRepeat) return
        if (k === Qt.Key_C) { openSelect(); return }
        var bit = keyBit(k)
        if (bit && status === Sim.ST_GAMEOVER && (bit & Sim.IN_JUMP)) { continueGame("start"); return }
        if (bit) { keysDown[k] = bit; keysTapped[k] = bit; return }
        if (k === Qt.Key_R) {
            // no R while playing (Jef): only once a run is over
            if (status === Sim.ST_GAMEOVER) continueGame("start")
            else if (status === Sim.ST_WON || status === Sim.ST_EXIT) restart()
        }
        else if (k === Qt.Key_P) setPaused(!paused)
        else if (k === Qt.Key_M) toggleSound()
        else if (k === Qt.Key_N) toggleMode()
        else if (k === Qt.Key_Escape) askLeave()
        else if ((k === Qt.Key_Return || k === Qt.Key_Enter) && finishView.visible) claim() // the finish screen's button
    }
    Keys.onReleased: function(event) {
        if (!isGameKey(event)) return
        event.accepted = true
        if (event.isAutoRepeat) return
        delete keysDown[event.key]
    }
    onActiveFocusChanged: if (!activeFocus) keysDown = ({}) // never pause: scripts drive setHeld() without focus

    // ------------------------------------------------------------------ stepping

    function stepWith(input) {
        // retry before the next input, after retryFrames frames of showing DEAD / TIME UP (playtest.ts)
        // replay markers first (sim.ts): 512 / 1024 continue at game over, then 256 or DEAD / TIME UP spends a life
        var applied = 0 // the markers this step really applied: recorded with it (the automatic retry is a 256)
        if ((input & Sim.IN_CONTINUE) && !holdingNow() && continueGame("level", true)) applied |= Sim.IN_CONTINUE
        if ((input & Sim.IN_START_OVER) && !holdingNow() && continueGame("start", true)) applied |= Sim.IN_START_OVER
        var ws = g.world.s
        if ((input & Sim.IN_RETRY) && !holdingNow()) { if (retryLevel(true)) applied |= Sim.IN_RETRY }
        else if (autoRetry && ws && (ws.status === Sim.ST_DEAD || ws.status === Sim.ST_TIMEOUT) && !holdingNow()) {
            g.downFor = (g.downFor || 0) + 1
            if (g.downFor >= retryFrames && retryLevel(true)) applied |= Sim.IN_RETRY
        }
        input = input & 255
        var before = Art.pickupBefore(g.world.s)
        var s0 = g.world.s, level0 = (g.split ? g.game.w : g.world).level
        // the engine steps the state in place: this step's events are on s0 (only a step taken while playing sounds)
        var alive0 = (snd && soundLive && snd.ready()) ? Sound.aliveBefore(s0) : null
        if (g.split) { if (!g.game.step(input)) return; g.steps++ }
        else { Sim.worldStep(g.levels, g.world, input); g.steps++ }
        if (alive0) {
            var h = g.split ? g.game.holding : null
            // held at an exit whose level is still loading: the step runs again when it arrives (gameChanged)
            if (h && !h.start && h.snapshot) g.sndHeld = { hold: h, s: h.snapshot, frame: h.snapshot.frame, level: level0, alive0: alive0 }
            else snd.noteStep(s0, level0, alive0)
        }
        var pb = Art.pickupBanner(before, g.world.s) || Art.checkpointBanner(s0, level0, (g.split ? g.game.w : g.world).level)
        if (pb) { pickupTitle = pb.title; pickupSub = pb.sub; g.pickupEnd = g.steps + Art.BANNER_FRAMES }
        else if (pickupTitle !== "" && g.steps >= (g.pickupEnd | 0)) { pickupTitle = ""; pickupSub = "" }
        recordStep(input | applied)
    }
    /** A step the engine took (split: g.game.step said yes): into the replay, until the run is won. */
    function recordStep(v) {
        if (g.won) return // after the win: steps change nothing and are not part of the run
        Replay.record(g.rec, v)
        if (g.world.s && g.world.s.status === Sim.ST_WON) finishRun()
    }
    function stepOnce() {
        if (!g || holdingNow()) return
        var k = keyMask()
        stepWith(k !== 0 ? k : heldMask)
    }

    function statusName(st) {
        return st === Sim.ST_PLAYING ? "PLAYING" : st === Sim.ST_WON ? "WON" : st === Sim.ST_DEAD ? "DEAD" : st === Sim.ST_TIMEOUT ? "TIMEOUT" : st === Sim.ST_EXIT ? "EXIT NOT CONNECTED" : st === Sim.ST_GAMEOVER ? "GAME OVER" : "?"
    }

    function syncState() {
        if (!g || !g.world.s) return
        var w = g.world, s = w.s, lv = g.pack.levels[w.level]
        if (levelIndex !== w.level) levelIndex = w.level
        if (levelName !== lv.name) levelName = lv.name
        if (levelKey !== lv.key) levelKey = lv.key
        if (score !== s.score) score = s.score
        if (coins !== s.coins) coins = s.coins
        if (lives !== s.lives) lives = s.lives
        if (status !== s.status) { status = s.status; statusText = statusName(s.status) }
        if (s.status !== Sim.ST_PLAYING && !g.ended) {
            g.ended = true
            if (s.status === Sim.ST_WON && s.score > best) { best = s.score; newBest = true }
        }
        var obj = ""
        if (lv.objective === 0) {
            var hasGoal = false
            for (var i = 0; i < lv.entities.length; i++) if (lv.entities[i].type === Hpk.ENT_GOAL) { hasGoal = true; break }
            obj = hasGoal ? "REACH GOAL" : "FIND THE EXIT"
        } else if (lv.objective === 1) {
            var items = 0
            for (var j = 0; j < lv.entities.length; j++) if (lv.entities[j].type === Hpk.ENT_COIN || lv.entities[j].type === Hpk.ENT_COLLECTIBLE) items++
            obj = "ITEMS " + (items - s.itemsLeft) + "/" + items
        } else if (lv.objective === 3) obj = "TARGET " + lv.scoreTarget
        else {
            var en = 0
            for (var e = 0; e < lv.entities.length; e++) if (lv.entities[e].type === Hpk.ENT_ENEMY) en++
            obj = "ENEMIES " + (en - s.enemiesLeft) + "/" + en
        }
        if (hudObjective !== obj) hudObjective = obj
        var tt = lv.timeLimit ? ("TIME " + Math.max(0, lv.timeLimit - Math.floor(s.frame / 60))) : ""
        if (hudTime !== tt) hudTime = tt
        // running power-ups, in kind order from x 104, 18 px apart (the editor's HUD); the number blinks red in the last 2 s
        var bl = [], sig = ""
        if (s.boost) for (var k = 1; k < Sim.BOOST_SLOTS; k++) {
            if (!(s.boost[k] > 0)) continue
            var secs = k === Sim.BOOST_SHIELD ? "" : String(Math.ceil(s.boost[k] / 60))
            var red = k !== Sim.BOOST_SHIELD && s.boost[k] <= 120 && ((s.frame >> 3) & 1) === 1
            bl.push({ kind: k, x: 104 + 18 * bl.length, secs: secs, red: red })
            sig += k + ":" + secs + (red ? "r" : "") + ";"
        }
        if (sig !== g.boostSig) { g.boostSig = sig; boostList = bl; hudCanvas.requestPaint() }
    }

    function tick(dtSec) {
        if (!g) return
        var t0 = Date.now()
        var ms = dtSec * 1000
        if (!(ms > 0)) ms = 0
        if (g.fresh) { g.fresh = false; ms = Math.min(ms, stepMs) } // first tick after a (re)start
        g.acc += ms
        var n = 0
        if (holdingNow()) g.acc = 0 // waiting for a level: nothing steps, the frame stays
        while (g.acc >= stepMs && n < maxCatchUp) { stepOnce(); g.acc -= stepMs; n++; if (holdingNow()) { g.acc = 0; break } }
        if (g.acc >= stepMs) {
            var drop = Math.floor(g.acc / stepMs)
            g.dropped += drop
            g.w1.dropped += drop; g.w5.dropped += drop
            g.acc -= drop * stepMs
        }
        if (n > 0) { syncState(); canvas.requestPaint() }
        soundFrame()
        var work = Date.now() - t0
        var wins = [g.w1, g.w5]
        for (var i = 0; i < 2; i++) {
            var W = wins[i]
            W.t += ms; W.ticks++; W.sum += ms; if (ms > W.worst) W.worst = ms
            W.work += work; if (work > W.worstWork) W.worstWork = work
            W.steps += n
        }
        if (g.w1.t >= 1000) publish()
        if (g.w5.t >= 5000) {
            console.log("lns-game-stats " + JSON.stringify(windowStats(g.w5)))
            g.w5 = newWindow()
        }
    }

    function resetWindows() { if (g) { g.w1 = newWindow(); g.w5 = newWindow(); g.fresh = true } }

    function round2(v) { return Math.round(v * 100) / 100 }
    function windowStats(W) {
        return {
            fps: W.t > 0 ? round2(W.paints * 1000 / W.t) : 0,
            avgMs: W.ticks ? round2(W.sum / W.ticks) : 0,
            worstMs: round2(W.worst),
            dropped: g.dropped,
            droppedInWindow: W.dropped,
            mode: renderMode,
            level: g.world.level,
            levelName: g.world.s ? g.pack.levels[g.world.level].name : "",
            loading: loadingKey,
            score: g.world.s ? g.world.s.score : 0,
            status: g.world.s ? g.world.s.status : 0,
            steps: g.steps,
            stepsPerSec: W.t > 0 ? round2(W.steps * 1000 / W.t) : 0,
            workMs: W.ticks ? round2(W.work / W.ticks) : 0,
            worstWorkMs: W.worstWork,
            paintMs: W.paints ? round2(W.paint / W.paints) : 0,
            worstPaintMs: W.worstPaint,
            composeMs: (renderMode === "B" && W.paints) ? round2(W.compose / W.paints) : 0,
            copyMs: (renderMode === "B" && W.paints) ? round2(W.copy / W.paints) : 0,
            changedPx: renderMode === "B" ? g.lastChanged : 0,
            windowMs: Math.round(W.t),
            scale: pixelScale,
            dpr: (player.Window.window ? player.Window.window.devicePixelRatio : 1),
            paused: paused,
            strategy: canvas.renderStrategy === Canvas.Immediate ? "Immediate" : canvas.renderStrategy === Canvas.Threaded ? "Threaded" : "Cooperative"
        }
    }

    function publish() {
        var st = windowStats(g.w1)
        stats = st
        fps = st.fps; avgFrameMs = st.avgMs; worstFrameMs = st.worstMs
        avgWorkMs = st.workMs; worstWorkMs = st.worstWorkMs
        stepsDropped = g.dropped
        steps = g.steps
        g.w1 = newWindow()
    }

    Timer { id: noticeTimer; interval: 8000; onTriggered: player.notice = "" }
    Timer { id: soundNoticeTimer; interval: 2500; onTriggered: player.soundNotice = "" }

    FrameAnimation {
        id: loop
        running: player.autoRun && player.loaded && player.visible && !player.paused && !player.selecting && !player.titling && !player.filming
        onRunningChanged: player.resetWindows()
        onTriggered: player.tick(frameTime)
    }

    // ------------------------------------------------------------------ drawing

    /** Mode A atlases for every sprite set and tileset the art holds (a split game's art grows per level). */
    function syncAtlases(ctx) {
        var atlas = g.atlas || { sprites: {}, tiles: {}, version: -1 }
        var art = g.art, i, si, s, L, img, flipImg
        for (i = 0; i < art.spriteList.length; i++) {
            si = art.spriteList[i]
            s = art.sprites[si]
            if (atlas.sprites[si] && atlas.sprites[si].version === s.version) continue
            L = Art.atlasLayout(s.frames, s.w, s.h)
            img = ctx.createImageData(L.width, L.height)
            Art.fillAtlas(img.data, L, s.px, s.w, s.h)
            flipImg = null
            if (s.flip) {
                flipImg = ctx.createImageData(L.width, L.height)
                Art.fillAtlas(flipImg.data, L, s.flip, s.w, s.h)
            }
            atlas.sprites[si] = { img: img, flip: flipImg, layout: L, w: s.w, h: s.h, version: s.version }
        }
        for (i = 0; i < art.tilesetList.length; i++) {
            var ti = art.tilesetList[i], t = art.tilesets[ti]
            if (atlas.tiles[ti]) continue
            L = Art.atlasLayout(t.count, t.w, t.h)
            img = ctx.createImageData(L.width, L.height)
            Art.fillAtlas(img.data, L, t.px, t.w, t.h)
            atlas.tiles[ti] = { img: img, layout: L, w: t.w, h: t.h, count: t.count }
        }
        atlas.version = art.version
        return atlas
    }

    function sinkA(ctx) {
        var atl = g.atlas
        return {
            clear: function() { ctx.fillStyle = "#000000"; ctx.fillRect(0, 0, Art.SCREEN_W, Art.PLAY_H) },
            tile: function(ti, k, x, y) {
                var a = atl.tiles[ti]
                if (!a || k >= a.count) return
                var L = a.layout
                ctx.drawImage(a.img, (k % L.cols) * a.w, Math.floor(k / L.cols) * a.h, a.w, a.h, x, y, a.w, a.h)
            },
            sprite: function(si, f, x, y, flip) {
                var a = atl.sprites[si]
                if (!a) return
                var L = a.layout
                ctx.drawImage(flip && a.flip ? a.flip : a.img, (f % L.cols) * a.w, Math.floor(f / L.cols) * a.h, a.w, a.h, x, y, a.w, a.h)
            },
            rect: function(x, y, w, h, r, gg, b, a256) {
                ctx.fillStyle = Qt.rgba(r / 255, gg / 255, b / 255, Math.min(1, a256 / 256))
                ctx.fillRect(x, y, w, h)
            }
        }
    }

    /** An ImageData holding sprite si's frame f, scaled k times (nearest) or fitted into a box (fit > 0), cached per canvas. */
    function spriteImage(ctx, cache, si, f, k, fit) {
        var key = si + "/" + f + "/" + k + "/" + fit
        if (cache[key]) return cache[key]
        var s = g && g.art ? g.art.sprites[si] : null
        if (!s) return null
        var sc = Art.scaleRgba(s.px[f % s.frames], s.w, s.h, k, fit)
        var img = ctx.createImageData(sc.w, sc.h)
        Art.fillAtlas(img.data, { cols: 1, width: sc.w, height: sc.h }, [sc.px], sc.w, sc.h)
        cache[key] = img
        return img
    }
    /** The title screen's figure: the default character, idle, three times its size. */
    function paintTitle() {
        var ctx = titleCanvas.getContext("2d")
        if (!ctx) return
        ctx.clearRect(0, 0, Art.SCREEN_W, Art.SCREEN_H)
        if (!g || !g.pack || !g.pack.looks || !g.art) return
        if (!g.selCache) g.selCache = {}
        var P = g.pack.looks, row = Math.min(1, P.powerCount - 1)
        var cur = P.list[Math.max(0, Math.min(P.list.length - 1, look >= 0 ? look : P.defaultLook))]
        var big = spriteImage(ctx, g.selCache, cur.rows[row][0], selectTick >> 1, 3, 0)
        if (big) ctx.drawImage(big, Math.floor((Art.SCREEN_W - big.width) / 2), 168 - big.height)
    }
    /** The character select: the picked one big and walking, the row of all of them below. */
    function paintSelect() {
        var ctx = selectCanvas.getContext("2d")
        if (!ctx) return
        ctx.clearRect(0, 0, Art.SCREEN_W, Art.SCREEN_H)
        if (!g || !g.pack || !g.pack.looks) return
        if (!g.selCache) g.selCache = {}
        var P = g.pack.looks, n = P.list.length, row = Math.min(1, P.powerCount - 1)
        var cur = P.list[Math.max(0, Math.min(n - 1, selectIndex))]
        var walk = g.art.sprites[cur.rows[row][1]]
        if (walk) {
            var big = spriteImage(ctx, g.selCache, cur.rows[row][1], selectTick, 3, 0)
            if (big) ctx.drawImage(big, Math.floor((Art.SCREEN_W - big.width) / 2), 118 - big.height)
        }
        var cell = Math.floor(Art.SCREEN_W / n), x0 = Math.floor((Art.SCREEN_W - cell * n) / 2)
        for (var i = 0; i < n; i++) {
            var si = P.list[i].rows[row][0], sp = g.art.sprites[si]
            if (!sp) continue
            var img = spriteImage(ctx, g.selCache, si, i === selectIndex ? (selectTick >> 1) : 0, 1, 0)
            var cx = x0 + i * cell + Math.floor((cell - sp.w) / 2), cy = 190 - sp.h
            if (i === selectIndex) {
                ctx.fillStyle = "#2a2a44"; ctx.fillRect(x0 + i * cell + 1, 150, cell - 2, 44)
                ctx.strokeStyle = "#ffd25a"; ctx.lineWidth = 1; ctx.strokeRect(x0 + i * cell + 1.5, 150.5, cell - 3, 43)
            }
            if (img) ctx.drawImage(img, cx, cy)
        }
    }
    /** HUD power-up icons: each running kind's default sprite fitted into 14 px (the numbers are Texts). */
    function paintHud() {
        var ctx = hudCanvas.getContext("2d")
        if (!ctx) return
        ctx.clearRect(0, 0, Art.SCREEN_W, Art.HUD_H)
        if (!g || !g.pack) return
        if (!g.hudCache) g.hudCache = {}
        var ps = Hpk.powerSprites(g.pack)
        for (var i = 0; i < boostList.length; i++) {
            var b = boostList[i], si = ps[b.kind]
            if (si === Hpk.NONE) continue
            var img = spriteImage(ctx, g.hudCache, si, 0, 1, 14)
            if (img) ctx.drawImage(img, b.x + Math.floor((14 - img.width) / 2), 5 + Math.floor((14 - img.height) / 2))
        }
    }

    // ------------------------------------------------------------------ recording (tests, the video)

    /** "v*n,v*n,..." (or a plain array) to one input per frame. */
    function unrle(x) {
        if (typeof x !== "string") return x || []
        var out = [], parts = x.split(",")
        for (var i = 0; i < parts.length; i++) {
            if (!parts[i]) continue
            var q = parts[i].split("*"), v = q[0] | 0, n = q.length > 1 ? (q[1] | 0) : 1
            for (var k = 0; k < n; k++) out.push(v)
        }
        return out
    }
    /**
     * Record a run as PNG shots: spec = { dir, every (frames per shot, 2), scale (3), pre: [["wait", n] | ["right", 1] |
     * ["left", 1] | ["pick", 1] ...] on the character select, inputs (array or "v*n,..."), tail (frames after the inputs) }.
     * Steps in-process (the frame loop stops), waits a frame for the paint, then grabs the device screen. Poll filming / filmShots.
     */
    function film(spec) {
        if (!g) return "no game"
        var inputs = unrle(spec.inputs), pre = []
        var steps = spec.pre || []
        for (var i = 0; i < steps.length; i++) for (var k = 0; k < (steps[i][1] | 0); k++) pre.push(k === 0 ? steps[i][0] : "wait")
        g.film = { spec: spec, inputs: inputs, pre: pre, frame: 0, shot: 0, every: spec.every || 2, scale: spec.scale || 3,
                   total: pre.length + inputs.length + (spec.tail || 0), started: Date.now() }
        filmError = ""; filmShots = 0
        filming = true
        titling = false; titleDone = true // films start at the select (their pre steps) or the first step, as before
        if (pre.length) { selecting = false; lookChosen = false; openSelect() }
        filmNext()
        return "filming " + g.film.total + " frames, " + Math.ceil(g.film.total / g.film.every) + " shots"
    }
    function filmNext() {
        var f = g.film
        for (var n = 0; n < f.every && f.frame < f.total; n++) {
            if (f.frame < f.pre.length) {
                var a = f.pre[f.frame]
                if (a === "right") moveSelect(1); else if (a === "left") moveSelect(-1); else if (a === "pick") pickLook(selectIndex)
                if (f.frame % 6 === 0) selectTick++
            } else if (holdingNow()) break // a level is on its way: shoot the same frame again
            else stepWith(f.frame < f.pre.length + f.inputs.length ? f.inputs[f.frame - f.pre.length] : 0)
            f.frame++
        }
        syncState()
        canvas.requestPaint(); hudCanvas.requestPaint()
        if (selecting) selectCanvas.requestPaint()
        filmTimer.restart()
    }
    function filmGrab() {
        var f = g.film
        var ok = screen.grabToImage(function(r) {
            var name = f.spec.dir + "/f" + ("00000" + f.shot).slice(-6) + ".png"
            if (!r.saveToFile(name)) { filmError = "could not save " + name; filming = false; return }
            f.shot++; filmShots = f.shot
            if (f.frame >= f.total) { filming = false; console.log("lns-game-film done " + f.shot + " shots in " + (Date.now() - f.started) + " ms"); return }
            filmNext()
        }, Qt.size(Art.SCREEN_W * f.scale, Art.SCREEN_H * f.scale))
        if (!ok) { filmError = "grabToImage refused"; filming = false }
    }
    Timer { id: filmTimer; interval: 40; repeat: false; onTriggered: player.filmGrab() }
    Timer { interval: 100; repeat: true; running: (player.selecting || player.titling) && !player.filming
        onTriggered: { player.selectTick++; if (player.titling) titleCanvas.requestPaint(); else selectCanvas.requestPaint() } }

    function paintFrame() {
        if (!g) return
        var t0 = Date.now()
        var ctx = canvas.getContext("2d")
        if (!ctx) return
        if (!g.world.s) { ctx.fillStyle = "#000000"; ctx.fillRect(0, 0, Art.SCREEN_W, Art.PLAY_H); return } // the start level is on its way
        if (!g.atlas || g.atlas.version !== g.art.version) g.atlas = syncAtlases(ctx)
        var w = g.world, li = w.level
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = "source-over"
        if (renderMode === "B") {
            if (!g.img) { g.img = ctx.createImageData(Art.SCREEN_W, Art.PLAY_H); g.prev.fill(1) }
            Art.drawWorld(g.pack, g.art, li, g.levels[li], w.s, g.sinkB, player.look)
            var tc = Date.now()
            g.lastChanged = Art.copyChanged(g.fb, g.prev, g.img.data)
            var tcopy = Date.now() - tc
            g.w1.compose += tc - t0; g.w5.compose += tc - t0
            g.w1.copy += tcopy; g.w5.copy += tcopy
            // Qt 6.11: the 3-argument putImageData draws nothing; the 7-argument form works.
            ctx.putImageData(g.img, 0, 0, 0, 0, Art.SCREEN_W, Art.PLAY_H)
        } else {
            Art.drawWorld(g.pack, g.art, li, g.levels[li], w.s, sinkA(ctx), player.look)
        }
        var ms = Date.now() - t0
        paintCount++
        var wins = [g.w1, g.w5]
        for (var i = 0; i < 2; i++) { wins[i].paints++; wins[i].paint += ms; if (ms > wins[i].worstPaint) wins[i].worstPaint = ms }
    }

    Rectangle { anchors.fill: parent; color: "#000000" }

    MouseArea {
        anchors.fill: parent
        // a click plays on after any pause (P, or Basecamp / another tab in front), as the banner says
        onPressed: { player.forceActiveFocus(); if (player.paused && !player.leaveAsking && !player.selecting && !player.titling) player.setPaused(false) }
    }

    // The device screen, scaled by a whole number around its centre.
    Item {
        id: screen
        objectName: "lnsGameScreen"
        width: Art.SCREEN_W
        height: Art.SCREEN_H
        scale: player.screenScale
        transformOrigin: Item.TopLeft
        x: Math.floor((player.width - Art.SCREEN_W * player.screenScale) / 2)
        y: Math.floor((player.height - Art.SCREEN_H * player.screenScale) / 2)

        Canvas {
            id: canvas
            objectName: "lnsGameCanvas"
            width: Art.SCREEN_W
            height: Art.PLAY_H
            smooth: false
            antialiasing: false
            renderTarget: Canvas.Image
            renderStrategy: Canvas.Cooperative
            onPaint: player.paintFrame()
            onAvailableChanged: if (available) requestPaint()
        }

        // HUD: the bottom 48 px of the device screen (gfx.ts hud()).
        Rectangle {
            y: Art.PLAY_H
            width: Art.SCREEN_W
            height: Art.HUD_H
            color: "#111111"
            Rectangle { width: parent.width; height: 1; color: "#333333" }
            Text { x: 8; y: 6; text: player.hudObjective; color: "#dddddd"; font.family: "Menlo"; font.pixelSize: 8 }
            Text {
                x: 8; y: 17; color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 8
                text: "SCORE " + ("000000" + player.score).slice(-Math.max(6, String(player.score).length))
            }
            Text { x: 250; y: 6; text: player.hudTime; color: "#dddddd"; font.family: "Menlo"; font.pixelSize: 8 }
            Text { x: 8; y: 28; text: player.levelName.slice(0, 38).toUpperCase(); color: "#888888"; font.family: "Menlo"; font.pixelSize: 8 }
            Text { x: 250; y: 17; objectName: "lnsGameCoins"; text: "CHIPS " + ("00" + player.coins).slice(-Math.max(2, String(player.coins).length)); color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 8 }
            // after a death the banner counts the life it costs ("1 LIFE LEFT"): the HUD says the same (display only)
            Text { x: 250; y: 28; objectName: "lnsGameLives"; text: "LIVES " + ((player.status === Sim.ST_DEAD || player.status === Sim.ST_TIMEOUT) ? Math.max(0, player.lives - 1) : player.lives); color: "#7fe08a"; font.family: "Menlo"; font.pixelSize: 8 }
            Canvas {
                id: hudCanvas
                objectName: "lnsGameHudIcons"
                width: Art.SCREEN_W; height: Art.HUD_H
                smooth: false; antialiasing: false
                renderTarget: Canvas.Image; renderStrategy: Canvas.Cooperative
                onPaint: player.paintHud()
            }
            Repeater {
                model: player.boostList
                Text {
                    x: modelData.x; y: 20; width: 14
                    horizontalAlignment: Text.AlignHCenter
                    text: modelData.secs
                    color: modelData.red ? "#ff5a5a" : "#dddddd"
                    font.family: "Menlo"; font.pixelSize: 8
                }
            }
        }

        // Character select (over the playfield and HUD)
        Item {
            id: selectView
            objectName: "lnsGameSelect"
            visible: player.selecting && player.loaded && !player.titling
            width: Art.SCREEN_W; height: Art.SCREEN_H
            Rectangle { anchors.fill: parent; color: "#0d0d18" }
            Canvas {
                id: selectCanvas
                width: Art.SCREEN_W; height: Art.SCREEN_H
                smooth: false; antialiasing: false
                renderTarget: Canvas.Image; renderStrategy: Canvas.Cooperative
                onPaint: player.paintSelect()
            }
            MouseArea { objectName: "lnsGameSelectArea"; anchors.fill: parent; onClicked: function(mouse) { player.selectClick(mouse.x, mouse.y) } }
            Text { anchors.horizontalCenter: parent.horizontalCenter; y: 12; text: "PICK YOUR CHARACTER"; color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 12; font.bold: true }
            Text {
                objectName: "lnsGameSelectName"
                anchors.horizontalCenter: parent.horizontalCenter; y: 126
                text: player.lookNames.length ? String(player.lookNames[Math.max(0, Math.min(player.lookNames.length - 1, player.selectIndex))]).toUpperCase() : ""
                color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 10
            }
            // the real keys (Space, Up, W, Z or X jump; Enter too): "jump" alone did not say which key that is
            Text { objectName: "lnsGameSelectHint"; anchors.horizontalCenter: parent.horizontalCenter; y: 222; textFormat: Text.PlainText
                text: player.selectMidRun ? "← → OR CLICK · SPACE, ENTER OR CLICK AGAIN PICKS · C BACK" : "← → OR CLICK TO CHOOSE · SPACE, ENTER OR CLICK AGAIN TO PLAY"
                color: "#9a9ab0"; font.family: "Menlo"; font.pixelSize: 8 }
        }

        // Title screen (titling): over the first level, dimmed; Space, Enter, a jump key or a click starts
        Item {
            id: titleView
            objectName: "lnsGameTitle"
            visible: player.titling && player.loaded
            width: Art.SCREEN_W; height: Art.SCREEN_H
            Rectangle { anchors.fill: parent; color: Qt.rgba(0.05, 0.05, 0.09, 0.72) }
            // the HUD's numbers showed through the dim layer under the title's lines (quorum r2): covered here
            Rectangle { y: Art.PLAY_H; width: parent.width; height: Art.HUD_H; color: "#0d0d17" }
            Canvas {
                id: titleCanvas
                width: Art.SCREEN_W; height: Art.SCREEN_H
                smooth: false; antialiasing: false
                renderTarget: Canvas.Image; renderStrategy: Canvas.Cooperative
                onPaint: player.paintTitle()
            }
            MouseArea { anchors.fill: parent; onClicked: player.leaveTitle() }
            Text { objectName: "lnsGameTitleName"; anchors.horizontalCenter: parent.horizontalCenter; y: 34; textFormat: Text.PlainText
                width: parent.width - 16; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight
                text: String(player.titleParts()[0]).toUpperCase(); color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 22; font.bold: true }
            Text { objectName: "lnsGameTitleSub"; anchors.horizontalCenter: parent.horizontalCenter; y: 64; textFormat: Text.PlainText
                width: parent.width - 16; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight
                visible: text !== ""
                text: String(player.titleParts()[1]).toUpperCase(); color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 9 }
            Text { objectName: "lnsGameTitleStart"; anchors.horizontalCenter: parent.horizontalCenter; y: 170; textFormat: Text.PlainText
                text: "SPACE, ENTER OR CLICK TO START"; color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 10; font.bold: true
                opacity: (player.selectTick % 10) < 7 ? 1 : 0.45 }
            // a game opened by its LNS name can end in a Finisher claim (the finish screen): say so before the run
            Text { objectName: "lnsGameTitleFinisher"; anchors.horizontalCenter: parent.horizontalCenter; y: 190; textFormat: Text.PlainText
                visible: player.loaded && player.hasFinisher()
                text: "THIS GAME HAS A FINISHER NFT: WIN EVERY LEVEL"
                color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 8; font.bold: true }
            Text { objectName: "lnsGameTitleFinisherHow"; anchors.horizontalCenter: parent.horizontalCenter; y: 202; textFormat: Text.PlainText
                visible: player.loaded && player.hasFinisher()
                text: "CLAIM IT WITH LOGOS PIONEERS 0.7.2 OR LATER"
                color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 8 }
            Text { objectName: "lnsGameTitleCredit"; anchors.horizontalCenter: parent.horizontalCenter; y: 222; textFormat: Text.PlainText
                width: parent.width - 16; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight
                text: { var c = player.artCredit(); var n = player.gameName !== "" ? ("LNS://" + player.gameName.toUpperCase()) : ""; return n && c ? n + " · " + c : (n || c) }
                color: "#9a9ab0"; font.family: "Menlo"; font.pixelSize: 8 }
        }

        // End of a run (playtest.ts): over the playfield (a claimable win shows the finish screen instead)
        Rectangle {
            visible: player.loaded && player.status !== 0 && !finishView.visible
            y: 70; width: Art.SCREEN_W; height: 50
            color: Qt.rgba(0, 0, 0, 0.55)
            Text {
                anchors.horizontalCenter: parent.horizontalCenter; y: 8
                color: player.status === 1 ? "#77ff77" : "#ff7777"
                font.family: "Menlo"; font.pixelSize: 16
                text: player.status === 1 ? (player.newBest ? "NEW BEST!" : "LEVEL COMPLETE")
                    : player.status === 2 ? "YOU DIED" : player.status === 3 ? "TIME UP" : player.status === 4 ? "EXIT NOT CONNECTED"
                    : player.status === 5 ? "GAME OVER" : ""
            }
            Text {
                anchors.horizontalCenter: parent.horizontalCenter; y: 32
                color: "#cccccc"; font.family: "Menlo"; font.pixelSize: 8
                objectName: "lnsGameEndLine"
                text: (player.status === 2 || player.status === 3) && player.autoRetry
                    ? (player.lives > 1 ? ((player.lives - 1) + (player.lives === 2 ? " LIFE" : " LIVES") + " LEFT · BACK TO " + player.levelName.toUpperCase())
                                        : "LAST LIFE LOST")
                    : player.status === 5 ? ("SCORE " + player.score + " · JUMP OR R TO START AGAIN")
                    : ("SCORE " + player.score + " · BEST " + player.best + " · R start over · Esc close")
            }
        }

        // The finish screen (docs/GAME-REPLAY.md §2): a won run of a v3 game opened from a root list. Time, chips,
        // score and lives of the run, and the one claim it gets (Enter, a click, or Tab then Enter / Space).
        Rectangle {
            id: finishView
            objectName: "lnsGameFinish"
            visible: player.loaded && player.finish !== null && player.status === Sim.ST_WON && !player.selecting
            x: 8; y: 12; width: Art.SCREEN_W - 16; height: Art.PLAY_H - 24
            color: Qt.rgba(0, 0, 0, 0.75)
            Accessible.role: Accessible.Pane
            Accessible.name: "Game complete"
            Column {
                x: 12; y: 8
                width: parent.width - 24
                spacing: 3
                Text {
                    textFormat: Text.PlainText
                    text: player.newBest ? "NEW BEST!" : "GAME COMPLETE"
                    color: "#77ff77"; font.family: "Menlo"; font.pixelSize: 16
                }
                Item { width: 1; height: 2 }
                // two to a line: room for a four-line claim message above the key line
                Row {
                    spacing: 0
                    Text { objectName: "lnsGameFinishTime"; width: 132; textFormat: Text.PlainText; text: "TIME  " + (player.finish ? player.finish.time : ""); color: "#dddddd"; font.family: "Menlo"; font.pixelSize: 8 }
                    Text { objectName: "lnsGameFinishChips"; textFormat: Text.PlainText; text: "CHIPS " + (player.finish ? player.finish.coins : 0); color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 8 }
                }
                Row {
                    spacing: 0
                    Text { objectName: "lnsGameFinishScore"; width: 132; textFormat: Text.PlainText; text: "SCORE " + (player.finish ? player.finish.score : 0); color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 8 }
                    Text { objectName: "lnsGameFinishLives"; textFormat: Text.PlainText; text: "LIVES " + (player.finish ? player.finish.lives : 0); color: "#7fe08a"; font.family: "Menlo"; font.pixelSize: 8 }
                }
                Item { width: 1; height: 4 }
                Rectangle {
                    id: claimButton
                    objectName: "lnsGameClaim"
                    readonly property bool canPress: player.claimReady && player.finish !== null && player.finish.replay !== ""
                    width: claimLabel.implicitWidth + 16; height: 18
                    color: "#2a2a44"
                    border.width: 1
                    border.color: activeFocus ? "#ffffff" : (canPress ? "#ffd25a" : "#333333")
                    activeFocusOnTab: finishView.visible
                    Accessible.role: Accessible.Button
                    Accessible.name: claimLabel.text
                    Accessible.description: player.claimMessage
                    Accessible.focusable: finishView.visible
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: player.claim()
                    // game keys stay the player's (R start over, Esc close, ...): only Enter and Space press the button
                    Keys.onShortcutOverride: function(event) { if (player.isGameKey(event)) event.accepted = true }
                    Keys.onPressed: function(event) {
                        if (event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter && event.key !== Qt.Key_Space) return
                        event.accepted = true
                        if (!event.isAutoRepeat) player.claim()
                    }
                    Text {
                        id: claimLabel
                        objectName: "lnsGameClaimLabel"
                        anchors.centerIn: parent
                        textFormat: Text.PlainText
                        text: player.claimState === "sending" ? "Opening Logos Pioneers…" : player.claimState === "failed" ? "Try the claim again"
                            : player.claimState === "pending" ? "Check my claim" : player.claimState === "landed" ? ("Finisher NFT" + (player.claimNumber ? " #" + player.claimNumber : "") + " is yours")
                            : player.claimState === "sent" ? "Sent to Logos Pioneers" : "Claim your Finisher NFT"
                        color: claimButton.canPress ? "#ffd25a" : "#888888"
                        font.family: "Menlo"; font.pixelSize: 8
                    }
                    MouseArea {
                        anchors.fill: parent
                        enabled: claimButton.canPress
                        cursorShape: Qt.PointingHandCursor
                        onClicked: player.claim()
                    }
                }
                Text {
                    objectName: "lnsGameClaimMessage"
                    visible: player.claimMessage !== ""
                    width: parent.width
                    wrapMode: Text.Wrap
                    maximumLineCount: 4
                    elide: Text.ElideRight
                    textFormat: Text.PlainText
                    text: player.claimMessage
                    color: (player.claimState === "sent" || player.claimState === "pending" || player.claimState === "landed") ? "#7fe08a" : (player.claimState === "failed" || player.claimState === "blocked") ? "#ff7777" : "#cccccc"
                    font.family: "Menlo"; font.pixelSize: 8
                }
            }
            Text {
                x: 12; y: parent.height - 16
                textFormat: Text.PlainText
                text: (claimButton.canPress ? (player.claimState === "pending" ? "ENTER CHECKS · " : "ENTER CLAIMS · ") : "") + "R START OVER · ESC CLOSE"
                color: "#888888"; font.family: "Menlo"; font.pixelSize: 8
            }
        }

        // A pickup's name, how long it lasts and what it does, big for 2 s (display only).
        Column {
            objectName: "lnsGamePickup"
            visible: player.pickupTitle !== "" && player.loaded && !player.selecting && player.finish === null
            x: 0; y: 26; width: Art.SCREEN_W
            spacing: 2
            Text {
                objectName: "lnsGamePickupTitle"
                width: parent.width; horizontalAlignment: Text.AlignHCenter
                textFormat: Text.PlainText
                text: player.pickupTitle
                color: "#ffd25a"; style: Text.Outline; styleColor: "#000000"
                font.family: "Menlo"; font.pixelSize: 16; font.bold: true
            }
            Text {
                objectName: "lnsGamePickupSub"
                width: parent.width; horizontalAlignment: Text.AlignHCenter
                textFormat: Text.PlainText
                text: player.pickupSub
                color: "#ffffff"; style: Text.Outline; styleColor: "#000000"
                font.family: "Menlo"; font.pixelSize: 9
            }
        }

        // PAUSED only while a run is going (playing, or the short DEAD / TIME UP wait): never over an end screen,
        // where it covered the Claim button when Basecamp went to the back after a win
        Rectangle {
            objectName: "lnsGamePausedBox"
            visible: player.paused && player.loaded && !player.titling && !player.selecting && !player.leaveAsking && (player.status === Sim.ST_PLAYING || player.status === Sim.ST_DEAD || player.status === Sim.ST_TIMEOUT)
            anchors.centerIn: parent
            width: Math.max(80, pausedText.implicitWidth + 16); height: 20; color: Qt.rgba(0, 0, 0, 0.88)
            Text {
                id: pausedText
                objectName: "lnsGamePaused"
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: "PAUSED · P OR CLICK TO PLAY"
                color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 10
            }
        }

        // "Leave this game?" (askLeave): over everything on the screen, paused
        Rectangle {
            objectName: "lnsGameLeave"
            visible: player.leaveAsking
            anchors.centerIn: parent
            width: 220; height: 92; radius: 2
            color: "#0d0d18"; border.color: "#ffd25a"; border.width: 1
            MouseArea { anchors.fill: parent } // clicks here never reach the game
            Text { anchors.horizontalCenter: parent.horizontalCenter; y: 8; text: "LEAVE THIS GAME?"; color: "#ffd25a"; font.family: "Menlo"; font.pixelSize: 12; font.bold: true }
            Text {
                objectName: "lnsGameLeaveWhy"
                anchors.horizontalCenter: parent.horizontalCenter; y: 26; textFormat: Text.PlainText
                text: player.finish !== null ? "THIS WIN CAN'T BE CLAIMED LATER" : "THIS RUN ENDS HERE"
                color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 8
            }
            Row {
                anchors.horizontalCenter: parent.horizontalCenter; y: 44; spacing: 10
                Rectangle {
                    objectName: "lnsGameLeaveResume"
                    width: 90; height: 22; radius: 2; color: resumeArea.containsMouse ? "#3a3a5a" : "#2a2a44"
                    border.color: player.leaveChoice === 0 ? "#ffd25a" : "#9a9ab0"; border.width: player.leaveChoice === 0 ? 2 : 1
                    Accessible.role: Accessible.Button; Accessible.name: "Resume the game"
                    Text { anchors.centerIn: parent; text: "RESUME"; color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 9; font.bold: true }
                    MouseArea { id: resumeArea; anchors.fill: parent; hoverEnabled: true; onClicked: player.answerLeave(false) }
                }
                Rectangle {
                    objectName: "lnsGameLeaveYes"
                    width: 90; height: 22; radius: 2; color: leaveArea.containsMouse ? "#6a2a2a" : "#4a1f1f"
                    border.color: player.leaveChoice === 1 ? "#ffd25a" : "#ff7777"; border.width: player.leaveChoice === 1 ? 2 : 1
                    Accessible.role: Accessible.Button; Accessible.name: "Leave the game"
                    Text { anchors.centerIn: parent; text: "LEAVE"; color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 9; font.bold: true }
                    MouseArea { id: leaveArea; anchors.fill: parent; hoverEnabled: true; onClicked: player.answerLeave(true) }
                }
            }
            Text { anchors.horizontalCenter: parent.horizontalCenter; y: 74; text: "← → CHOOSE · ENTER PICKS · ESC RESUMES"; color: "#9a9ab0"; font.family: "Menlo"; font.pixelSize: 8 }
        }

        // Split game: a step is waiting for the level an exit leads to (nothing steps, the frame stays).
        Rectangle {
            objectName: "lnsGameLoadingBox"
            visible: player.loadingKey !== ""
            anchors.horizontalCenter: parent.horizontalCenter
            y: 84
            width: loadingText.implicitWidth + 24; height: 22; radius: 3
            color: Qt.rgba(0, 0, 0, 0.7)
            Accessible.role: Accessible.StaticText
            Accessible.name: loadingText.text
            Text {
                id: loadingText
                objectName: "lnsGameLoading"
                visible: player.loadingKey !== ""
                anchors.centerIn: parent
                text: "Loading " + player.loadingKey + "…"
                color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 10
            }
        }
        // Split game: why an exit does nothing (a level failed or was refused, or it leads outside this game).
        // The whole line, wrapped inside the playfield (at most 4 lines), above its bottom edge.
        Rectangle {
            visible: player.notice !== ""
            x: 4
            width: Art.SCREEN_W - 8; height: noticeText.height + 6
            y: Art.PLAY_H - 4 - height
            color: Qt.rgba(0.35, 0, 0, 0.75)
            Text {
                id: noticeText
                objectName: "lnsGameNotice"
                visible: player.notice !== ""
                x: 4; y: 3
                width: parent.width - 8
                wrapMode: Text.Wrap
                maximumLineCount: 4
                elide: Text.ElideRight
                textFormat: Text.PlainText
                text: player.notice
                color: "#ffdddd"; font.family: "Menlo"; font.pixelSize: 7
            }
        }
        // M: the sound setting (its own slot: game notices don't wipe it)
        Rectangle {
            visible: player.soundNotice !== ""
            anchors.horizontalCenter: parent.horizontalCenter
            y: 4
            width: soundNoticeText.implicitWidth + 10; height: soundNoticeText.implicitHeight + 6
            color: Qt.rgba(0, 0, 0, 0.7)
            Text {
                id: soundNoticeText
                objectName: "lnsGameSoundNotice"
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: player.soundNotice
                color: "#ffffff"; font.family: "Menlo"; font.pixelSize: 7
            }
        }
    }

    // Test overlay: what is being measured, in real pixels at the top left.
    Rectangle {
        x: 8; y: 8
        width: statsCol.width + 16; height: statsCol.height + 12
        radius: 4
        color: Qt.rgba(0, 0, 0, 0.7)
        visible: player.loaded && player.showStats
        Column {
            id: statsCol
            x: 8; y: 6
            spacing: 2
            Text {
                color: "#9fe7a4"; font.family: "Menlo"; font.pixelSize: 12
                text: "TEST · mode " + player.renderMode + (player.renderMode === "A" ? " (drawImage per tile)" : " (one putImageData)")
                    + " · " + player.stats.fps + " fps · frame avg " + player.stats.avgMs + " ms, worst " + player.stats.worstMs + " ms"
            }
            Text {
                color: "#dddddd"; font.family: "Menlo"; font.pixelSize: 12
                text: "work " + player.stats.workMs + " ms · paint " + player.stats.paintMs + " ms (worst "
                    + player.stats.worstPaintMs + ") · dropped " + player.stepsDropped
                    + " · steps " + player.steps + " · x" + player.pixelScale
            }
            Text {
                color: "#aaaaaa"; font.family: "Menlo"; font.pixelSize: 11
                text: "level " + (player.levelIndex + 1) + "/" + player.levelCount + " " + player.levelName + " · score " + player.score
                    + " · ←→/AD move · Space/↑/W/Z/X jump · P pause · M sound · N mode · Esc close"
            }
        }
    }

    // Close (top right)
    Rectangle {
        id: closeBtn
        anchors.top: parent.top; anchors.right: parent.right; anchors.margins: 8
        width: 28; height: 28; radius: 4
        color: closeArea.containsMouse ? "#444444" : "#222222"
        Accessible.role: Accessible.Button
        Accessible.name: "Close game"
        Text { anchors.centerIn: parent; text: "✕"; color: "#ffffff"; font.pixelSize: 14 }
        MouseArea { id: closeArea; anchors.fill: parent; hoverEnabled: true; onClicked: player.askLeave() }
    }

    // Load error
    Text {
        anchors.centerIn: parent
        width: Math.min(parent.width - 40, 520)
        visible: !player.loaded && player.loadError !== ""
        wrapMode: Text.Wrap
        horizontalAlignment: Text.AlignHCenter
        color: "#ff9a9a"
        font.pixelSize: 14
        text: player.loadError
    }
}
