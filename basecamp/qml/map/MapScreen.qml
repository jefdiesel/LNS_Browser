// Logos Map: an offline map with LNS names on it.
//
// Maps are drawn on this computer by logos_map_core. A name is on the map when its holder put it there on
// LEZ (a "nub"), or when its `geo` record holds a point. Names Wallet sends both, after the person
// approves. The World map gets streets near you from blocks on LEZ. Rules are in lib/logic.mjs.
import QtQuick
import QtQuick.Layouts
import Logos.Theme
import "kit"
import "lib/logic.mjs" as Logic

Item {
    id: root
    objectName: "logosMap"
    anchors.fill: parent
    implicitWidth: 900
    implicitHeight: 600
    property Look look: Look {}
    /// Set by LNS Browser, which shows this same screen in its Map tab (tools/for-browser.sh). Pages then open through
    /// `pageWanted`, links to the map come through show({name, at}), and the host answers map.open itself.
    property bool embedded: false
    signal pageWanted(string url)
    /// The app Names Wallet says is asking.
    readonly property string asker: embedded ? "LNS Browser" : "Logos Map"
    readonly property bool bridgeReady: typeof logos !== "undefined" && !!logos && !!logos.callModuleAsync

    property string page: "home"        // home, place, name, drop, maps, share
    property var maps: []
    property string mapId: ""
    property string mapTitle: ""
    property string startError: ""
    property var pins: []
    property var results: []
    property bool searched: false
    property var place: null            // {t, d, s, x, y}
    property var placeIdea: ({ name: "", state: "" })   // the LNS name offered for the open place: ask (waits for a click), checking, free, taken or unknown
    property int placeAsk: 0
    property var card: null             // lib/logic.mjs nameCard
    property bool cardBusy: false
    property var nameLine: ({ kind: "", text: "" })
    property var dropLine: ({ kind: "", text: "" })
    property bool dropBusy: false
    property bool dropNeedsWallet: false
    property string requestId: ""
    property var dropped: null          // what the button asked for: Logic.dropForm
    readonly property bool dropping: dropBusy || requestId !== ""   // the form is locked
    property var job: ({ state: "" })
    property var mapsLine: ({ kind: "", text: "" })
    property bool copied: false
    property var nubs: []               // names on LEZ, checked by the core
    property string nubsText: ""
    property bool nubsBusy: false
    property string nubsError: ""
    property real stamp: 0
    property string view: ""
    property real viewZoom: 2
    property var facts: null            // the open nub's card
    property bool factsBusy: false
    property var step: null             // what follows the request being waited for
    property var shareLine: ({ kind: "", text: "" })
    property bool shareBusy: false
    property string shareId: ""
    readonly property var everyPin: Logic.allPins(pins, nubs)
    property int searchRound: 0

    function core(method, args, done, failed) { call(Logic.CORE, "Logos Map Core", method, args, done, failed) }
    function names(method, args, done, failed) { call("names", "Names Wallet", method, args, done, failed) }
    function call(module, who, method, args, done, failed) {
        var fail = failed || function(e) { console.log("logos_map: " + method + ": " + e) }
        if (!bridgeReady) { fail("Open Logos Map inside Basecamp.", true); return }
        logos.callModuleAsync(module, method, args.map(String), function(reply) {
            var r = Logic.readReply(reply, who)
            if (r.ok) done(r.value)
            else fail(r.error, r.missing)
        }, 30000)
    }

    // ── maps ─────────────────────────────────────────────────────────────────────────
    function loadMaps(done) {
        core("maps", [], function(v) { maps = v; startError = ""; if (done) done() }, function(e) { startError = e })
    }
    function openMap(id, then) {
        var m = maps.filter(function(x) { return x.id === id })[0]
        mapsLine = { kind: "working", text: "Opening " + (m ? m.title : "the map") + "…" }
        core("open_map", [id], function(v) {
            mapId = id
            mapTitle = m ? m.title : ""
            surface.spot = null
            view = "" // the last map's: never asked about on this one
            if (!Logic.asksLez(id)) { nubsBusy = false; nubsError = "" }
            surface.show(id, v.box)
            mapsLine = { kind: "", text: "" }
            searchField.text = ""
            results = []
            searched = false
            if (then) then()
            else page = "home"
        }, function(e) { mapsLine = { kind: "problem", text: e }; if (mapId === "") startError = e })
    }
    function getMap(id) {
        mapsLine = { kind: "", text: "" }
        core("get_map", [id], function(j) { job = j }, function(e) { mapsLine = { kind: "problem", text: e } })
    }
    function removeMap(id) {
        core("remove_map", [id], function(v) { maps = v; if (mapId === id) openMap("monaco", function() {}) }, function(e) { mapsLine = { kind: "problem", text: e } })
    }
    function addFile() {
        try {
            var dlg = Qt.createQmlObject('import QtQuick.Dialogs; FileDialog { title: "Choose an .osm.pbf map file"; nameFilters: ["OpenStreetMap files (*.pbf)"] }', root, "mapFile")
            dlg.accepted.connect(function() {
                var path = Logic.dialogPath(dlg.selectedFile)
                var title = path.replace(/^.*\//, "").replace(/(-latest)?(\.osm)?\.pbf$/, "").replace(/[-_]+/g, " ")
                core("add_file", [path, title], function(j) { job = j }, function(e) { mapsLine = { kind: "problem", text: e } })
                dlg.destroy()
            })
            dlg.rejected.connect(function() { dlg.destroy() })
            dlg.open()
        } catch (e) { mapsLine = { kind: "problem", text: "The file picker isn't available here." } }
    }
    readonly property bool jobRuns: job.state === "downloading" || job.state === "building"
    Timer {
        interval: 700
        repeat: true
        running: root.jobRuns
        onTriggered: root.core("job", [], function(j) {
            root.job = j
            if (j.state === "done") root.loadMaps(function() { root.openMap(j.id) })
        })
    }

    property bool usesOsm: false // streets nobody shared come from OpenStreetMap
    property bool osmAsked: true // the person chose, yes or no
    function useOsm(on) {
        core("use_osm", [on ? "1" : "0"], function(v) { usesOsm = v.osm === true; osmAsked = true; askLez() }, function(e) { mapsLine = { kind: "problem", text: e }; page = "maps" })
    }
    property bool localNames: false // names on those streets as on the signs there, not in English
    function useLocalNames(on) {
        core("use_local_names", [on ? "1" : "0"], function(v) { localNames = v.local === true; askLez() }, function(e) { mapsLine = { kind: "problem", text: e } })
    }
    property var unchecked: [] // cells whose map block came from someone we don't know
    // ── nubs on LEZ ──────────────────────────────────────────────────────────────────
    property string lookTag: ""         // which names and photos we have, in the core's words
    function askLez() {
        if (view === "" || !Logic.asksLez(mapId)) return
        core("look_again", [view, viewZoom, lookTag], function(v) {
            nubsBusy = v.busy === true && Logic.asksLez(mapId)
            usesOsm = v.osm === true
            osmAsked = v.osm_asked !== false
            localNames = v.local === true
            nubsError = nubsBusy ? "" : v.error
            if (v.stamp !== stamp) { if (stamp !== 0 && mapId === "world") surface.redraw(); stamp = v.stamp }
            // the names are left out when they are the ones we have; an answer to an older question waits for the next one
            if (v.nubs === undefined) { if (v.tag !== lookTag) lookSoon.restart(); return }
            lookTag = v.tag || ""
            unchecked = v.unchecked || []
            var text = JSON.stringify(v.nubs)
            if (text !== nubsText) {
                nubsText = text
                nubs = Logic.readNubs(v.nubs)
                if (card) {
                    var was = card
                    card = everyPin.filter(function(p) { return p.name === was.name })[0] || was
                    // opened before LEZ answered, or its card changed since
                    if ((page === "name" || page === "post") && (card.nub !== was.nub || card.card !== was.card)) loadFacts()
                    else freshNear()
                }
            }
            var seen = JSON.stringify(v.photos || [])
            if (seen !== photosText) { photosText = seen; rawPhotos = v.photos || []; readShots() }
        }, function(e) { nubsBusy = false; nubsError = e })
    }
    Timer { interval: root.nubsBusy ? 600 : 30000; repeat: true; running: root.view !== "" && root.visible && Logic.asksLez(root.mapId); onTriggered: root.askLez() }
    Timer { id: lookSoon; interval: 250; onTriggered: root.askLez() }
    readonly property var hero: page === "name" ? Logic.pictures(facts, "photo")[0] || null : null
    readonly property string aboutText: facts ? String(facts.text || "").slice(0, 4000) : card ? card.about : ""
    property bool allText: false
    property var near: []               // names close to the open one
    property var thumbs: ({})           // their first photos, by name
    function closeName() { surface.chosen = ""; nameLine = { kind: "", text: "" }; page = "home" }
    /// The names around the open one, then their photos one at a time.
    function loadNear() {
        near = card && card.lat !== null ? Logic.nearby(nubs, card, 8) : []
        thumbs = {}
        thumb(near, 0)
    }
    /// The core sends the names around the view, so those near a name far away arrive after going there.
    function freshNear() {
        if (page !== "name" || factsBusy || card.lat === null) return
        var next = Logic.nearby(nubs, card, 8), key = function(l) { return l.map(function(n) { return n.name }).join(" ") }
        if (key(next) === key(near)) return
        near = next
        thumb(near, 0)
    }
    function thumb(list, i) {
        if (list !== near || i >= list.length || !Logic.asksLez(mapId)) return
        if (list[i].card === "" || thumbs[list[i].name]) { thumb(list, i + 1); return }
        core("nub_card", [list[i].name, list[i].by], function(v) {
            if (list !== near) return
            var p = Logic.pictures(v, "photo")[0]
            if (p) { var t = Object.assign({}, thumbs); t[list[i].name] = picture(p.src); thumbs = t }
            thumb(list, i + 1)
        }, function() { thumb(list, i + 1) })
    }
    /// Calls that went through in a request that failed later: the next try hands them to the core, which checks each
    /// against what it would send, so nothing is paid for twice.
    property var sent: []
    function keepSent(r) { sent = sent.concat(Logic.sentOf(r).filter(function(h) { return sent.indexOf(h) < 0 })).slice(-64) }
    /// A failed request's line, with what is stored already.
    function halfWay(line, r) {
        keepSent(r)
        var paid = Logic.paidSoFar(r)
        return paid === "" ? line : { kind: line.kind, text: line.text + " " + paid + " Press the button again: only the rest is sent.", over: true }
    }
    // ── comments and photos ──────────────────────────────────────────────────────────
    property var posts: []
    property var postPhotos: ({})       // photos fetched, by hash
    property var photosBusy: ({})
    property string postsProblem: ""
    property var chosenPhotos: []       // for the post being written: {path or hash, src}
    property bool postBusy: false
    property string postId: ""
    property bool postRemoves: false
    property string postPlace: ""
    property var postLine: ({ kind: "", text: "" })
    readonly property var myPost: posts.filter(function(p) { return p.mine })[0] || null

    function loadPosts() {
        posts = []
        postPhotos = {}
        photosBusy = {}
        postsProblem = ""
        if (!card || card.nub !== true) return
        var n = card.name
        var get = function(mine) {
            core("posts", [n], function(v) {
                if (!card || card.name !== n) return
                posts = Logic.readPosts(v, mine)
                // photos of people we don't know wait for a click
                posts.forEach(function(p) { if (p.mine || p.trusted) p.photos.forEach(getPhoto) })
            }, function(e) { if (card && card.name === n) postsProblem = e })
        }
        names("granted_accounts", [], function(g) { get(((g && g.accounts) || []).map(function(a) { return a.account })) }, function() { get([]) })
    }
    function getPhoto(hash) {
        if (postPhotos[hash] || photosBusy[hash]) return
        var n = card.name, b = Object.assign({}, photosBusy)
        b[hash] = "busy"
        photosBusy = b
        core("post_photo", [hash], function(v) {
            if (!card || card.name !== n) return
            var t = Object.assign({}, postPhotos)
            t[hash] = picture(v.src)
            postPhotos = t
        }, function(e) {
            if (!card || card.name !== n) return
            var f = Object.assign({}, photosBusy)
            f[hash] = ""
            photosBusy = f
            postsProblem = e
        })
    }
    /// Opens the form, filled with what the person wrote here before: there is one post for each account.
    function startPost(withPhoto) {
        if (postId === "" && !postBusy) {
            postPlace = card.name
            postLine = { kind: "", text: "" }
            postText.text = myPost ? myPost.text : ""
            if (myPost && myPost.name !== "") postName.text = myPost.name
            chosenPhotos = myPost ? myPost.photos.map(function(h) { return { from: h, src: postPhotos[h] || "" } }) : []
        }
        page = "post"
        scroll.contentY = 0
        if (withPhoto && postId === "") choosePhoto()
    }
    function choosePhoto() {
        try {
            var dlg = Qt.createQmlObject('import QtQuick.Dialogs; FileDialog { title: "Choose a photo"; nameFilters: ["Photos (*.jpg *.jpeg *.png)"] }', root, "photoFile")
            dlg.accepted.connect(function() { addPhoto(Logic.dialogPath(dlg.selectedFile)); dlg.destroy() })
            dlg.rejected.connect(function() { dlg.destroy() })
            dlg.open()
        } catch (e) { postLine = { kind: "problem", text: "The file picker isn't available here." } }
    }
    function addPhoto(path) {
        postLine = { kind: "working", text: "Making the photo smaller…" }
        core("photo_preview", [path], function(v) {
            postLine = { kind: "", text: "" }
            if (chosenPhotos.length < 4) chosenPhotos = chosenPhotos.concat([{ from: path, src: picture(v.src) }])
        }, function(e) { postLine = { kind: "problem", text: e } })
    }
    function askWallet(what, send, fail, wait) {
        names("granted_accounts", [], function(g) {
            if (g && g.connected === true) { send((g.accounts || []).filter(function(a) { return a.account_kind !== "private" }).map(function(a) { return a.account }).join(",")); return }
            names("request_access", [what], function() {
                if (wait) { wait(); openWallet(); return }
                postBusy = false
                postLine = { kind: "waiting", text: "Let " + asker + " use your wallet in Names Wallet, then press the button again." }
                openWallet()
            }, fail)
        }, fail)
    }
    function postFailed(e, missing) { postBusy = false; postLine = { kind: "problem", text: missing ? "Install Names Wallet to post." : e } }
    function postAsked(r, removing) {
        postBusy = false
        postRemoves = removing
        postId = String(r.request || "")
        postLine = { kind: "waiting", text: "Approve it in Names Wallet." }
        openWallet()
    }
    function sendPost() {
        var who = postName.text.trim() === "" ? "" : Logic.nameIn(postName.text)
        if (postName.text.trim() !== "" && who === "") { postLine = { kind: "problem", text: "That can't be an LNS name. Leave it empty to post without one." }; return }
        postBusy = true
        postLine = { kind: "working", text: "Asking Names Wallet…" }
        askWallet("Post on places in Logos Map", function(accounts) {
            var photos = chosenPhotos.map(function(p) { return p.from })
            core("prepare_post", [postPlace, who, postText.text, JSON.stringify(sent.length > 0 ? { photos: photos, stored: sent } : photos), accounts], function(p) {
                if (p.state === "not_given") { postFailed("None of the accounts you gave " + asker + " holds " + who + ". Give it the account that does, in Names Wallet."); return }
                names("propose_calls", [JSON.stringify(p.calls), "Post on " + postPlace + " in Logos Map. Anyone can see it.", JSON.stringify({ prefer: "Public/" + p.by })], function(r) { postAsked(r, false) }, postFailed)
            }, postFailed)
        }, postFailed)
    }
    function removePost() {
        postPlace = card.name
        postBusy = true
        postLine = { kind: "working", text: "Asking Names Wallet…" }
        core("prepare_unpost", [postPlace, myPost.by], function(p) {
            names("propose_call_with", [p.program, JSON.stringify(p.accounts), p.instruction, "Remove your post on " + postPlace + " from Logos Map.", JSON.stringify({ prefer: "Public/" + p.by })],
                  function(r) { postAsked(r, true) }, postFailed)
        }, postFailed)
    }
    Timer {
        interval: 3000
        repeat: true
        running: root.postId !== ""
        onTriggered: root.names("request_status", [root.postId], function(r) {
            if (root.postId === "") return
            var line = Logic.postLine(r, root.postRemoves)
            root.postLine = line
            if (!line.over) return
            root.postId = ""
            if (line.kind !== "done") { root.postLine = root.halfWay(line, r); return }
            root.sent = []
            postText.text = ""
            root.chosenPhotos = []
            if (root.card && root.card.name === root.postPlace) { if (root.page === "post") root.page = "name"; root.loadPosts() }
        }, function() {})
    }

    /// The facts and pictures of an open nub.
    function loadFacts() {
        loadPosts()
        near = []
        thumbs = {}
        allText = false
        facts = null
        scroll.contentY = 0
        factsBusy = !!card && card.nub === true && card.card !== ""
        if (!factsBusy) { loadNear(); return }
        var n = card.name
        core("nub_card", [n, card.by], function(v) { if (card && card.name === n) { facts = v; factsBusy = false; loadNear() } },
             function(e) { if (card && card.name === n) { factsBusy = false; nameLine = { kind: "problem", text: e }; loadNear() } })
    }
    // Basecamp's sandbox refuses data: pictures, so they go through its SandboxImages.
    readonly property bool sandboxed: typeof SandboxImages !== "undefined" && SandboxImages !== null
    property var held: []
    function picture(src) {
        if (!sandboxed) return src
        var url = String(SandboxImages.sourceFor(src) || "")
        if (url !== "" && held.indexOf(url) < 0) held.push(url)
        return url
    }
    onFactsChanged: { var old = held; held = []; letGo.old = letGo.old.concat(old); letGo.restart() }
    Timer {
        id: letGo
        property var old: []
        interval: 500
        onTriggered: { for (var i = 0; i < old.length; i++) if (root.held.indexOf(old[i]) < 0) SandboxImages.release(old[i]); old = [] }
    }

    // ── links from other apps and pages: basecamp://intent/map.open ──────────────────
    property var wanted: null           // asked for before the map was open
    function show(what) {
        if (what.name === "" && what.at === "") return false
        if (mapId === "") { wanted = what; return true }
        wanted = null
        searchField.text = what.name || what.at
        if (what.name !== "") findName(what.name)
        else submitSearch()
        return true
    }
    onMapIdChanged: if (mapId !== "" && wanted) Qt.callLater(function() { if (root.wanted) root.show(root.wanted) })
    Connections {
        target: root.bridgeReady && !root.embedded ? logos : null
        ignoreUnknownSignals: true
        function onIntentRequested(requestId, intent, params) {
            if (intent !== "map.open") return
            var ok = root.show(Logic.asked(params))
            logos.respond(requestId, ok, {}, ok ? "" : "That isn't an LNS name or a point on the map.")
        }
    }

    // ── photos on the map, each at the point where it was taken ──────────────────────
    property string photosText: "[]"
    property var rawPhotos: []
    property var myAccounts: []
    property var shots: []
    property var shotPics: ({})         // pictures fetched, by hash
    property var shotsBusy: ({})
    property var shot: null             // the open one
    property var newShot: null          // the one being added: {from, src, found}
    property var shotLine: ({ kind: "", text: "" })
    property bool shotBusy: false
    property string shotId: ""
    property bool shotRemoves: false
    function readShots() {
        shots = Logic.readPhotos(rawPhotos, myAccounts)
        if (shot) shot = shots.filter(function(p) { return p.file === shot.file && p.by === shot.by })[0] || shot
        shots.slice(0, 60).forEach(function(p) { if (p.mine || p.trusted) getShot(p.file) })
        // whose they are, asked once there are any
        if (shots.length > 0 && myAccounts.length === 0) names("granted_accounts", [], function(g) {
            var mine = ((g && g.accounts) || []).map(function(a) { return String(a.account).replace(/^Public\//, "") })
            if (mine.length > 0) { myAccounts = mine; readShots() }
        }, function() {})
    }
    function getShot(file) {
        if (shotPics[file] || shotsBusy[file]) return
        var b = Object.assign({}, shotsBusy); b[file] = true; shotsBusy = b
        core("post_photo", [file], function(v) {
            var t = Object.assign({}, shotPics); t[file] = kept(v.src); shotPics = t
            var c = Object.assign({}, shotsBusy); delete c[file]; shotsBusy = c
        }, function(e) {
            var c = Object.assign({}, shotsBusy); delete c[file]; shotsBusy = c
            if (shot && shot.file === file) shotLine = { kind: "problem", text: e }
        })
    }
    /// A picture that stays while the app is open.
    function kept(src) { return sandboxed ? String(SandboxImages.sourceFor(src) || "") : src }
    function openShot(p) {
        shot = p
        if (shotId === "") shotLine = { kind: "", text: "" }
        surface.chosen = ""
        surface.spot = null
        page = "shot"
        surface.goTo(p.x, p.y, Math.max(surface.zoom, 15))
        getShot(p.file)
    }
    /// The form for a new photo. Without a point it goes where its camera says it was taken, or the middle of the view.
    function startShot(at) {
        page = "newshot"
        if (shotId !== "" || shotBusy) return
        newShot = null
        shotLine = { kind: "", text: "" }
        shotAt = at || null
        surface.spot = at || { x: surface.cx, y: surface.cy }
        chooseShot()
    }
    property var shotAt: null           // the point the person chose first
    function chooseShot() {
        try {
            var dlg = Qt.createQmlObject('import QtQuick.Dialogs; FileDialog { title: "Choose a photo"; nameFilters: ["Photos (*.jpg *.jpeg *.png)"] }', root, "photoFile")
            dlg.accepted.connect(function() { takeShot(Logic.dialogPath(dlg.selectedFile)); dlg.destroy() })
            dlg.rejected.connect(function() { dlg.destroy() })
            dlg.open()
        } catch (e) { shotLine = { kind: "problem", text: "The file picker isn't available here." } }
    }
    function takeShot(path) {
        shotLine = { kind: "working", text: "Making the photo smaller…" }
        core("photo_preview", [path], function(v) {
            var found = v.at && typeof v.at.lat === "number"
            newShot = { from: path, src: kept(v.src), found: !!found }
            shotLine = { kind: "", text: "" }
            if (found && !shotAt) {
                var w = Logic.toWorld(v.at.lat, v.at.lon)
                surface.spot = { x: w.x, y: w.y }
                surface.goTo(w.x, w.y, 16)
            }
        }, function(e) { shotLine = { kind: "problem", text: e } })
    }
    function shotFailed(e, missing) { shotBusy = false; shotLine = { kind: "problem", text: missing ? "Install Names Wallet to add photos." : e } }
    function shotAsked(r, removing) {
        shotBusy = false
        shotRemoves = removing
        shotId = String(r.request || "")
        shotLine = { kind: "waiting", text: "Approve it in Names Wallet." }
        openWallet()
    }
    function sendShot() {
        var who = shotName.text.trim() === "" ? "" : Logic.nameIn(shotName.text)
        if (shotName.text.trim() !== "" && who === "") { shotLine = { kind: "problem", text: "That can't be an LNS name. Leave it empty to add it without one." }; return }
        shotBusy = true
        shotLine = { kind: "working", text: "Asking Names Wallet…" }
        var at = surface.spot, p = Logic.toLatLon(at.x, at.y)
        askWallet("Put photos on the map in Logos Map", function(accounts) {
            core("prepare_photo", [sent.length > 0 ? JSON.stringify({ file: newShot.from, stored: sent }) : newShot.from, Math.round(at.x), Math.round(at.y), who, shotCaption.text, accounts], function(r) {
                if (r.state === "not_given") { shotFailed("None of the accounts you gave " + asker + " holds " + who + ". Give it the account that does, in Names Wallet."); return }
                if (r.state === "there") { shotBusy = false; shotRemoves = false; shotOver(); return }
                names("propose_calls", [JSON.stringify(r.calls), "Put a photo on the map at " + p.lat.toFixed(5) + ", " + p.lon.toFixed(5) + ". Anyone can see it.", JSON.stringify({ prefer: "Public/" + r.by })], function(q) { shotAsked(q, false) }, shotFailed)
            }, shotFailed)
        }, shotFailed, function() {
            shotBusy = false
            shotLine = { kind: "waiting", text: "Let " + asker + " use your wallet in Names Wallet, then press the button again." }
        })
    }
    function removeShot() {
        shotBusy = true
        shotLine = { kind: "working", text: "Asking Names Wallet…" }
        core("prepare_unphoto", [shot.file, shot.x, shot.y, shot.by], function(p) {
            names("propose_call_with", [p.program, JSON.stringify(p.accounts), p.instruction, "Take your photo off the map.", JSON.stringify({ prefer: "Public/" + p.by })], function(r) { shotAsked(r, true) }, shotFailed)
        }, shotFailed)
    }
    Timer {
        interval: 3000
        repeat: true
        running: root.shotId !== ""
        onTriggered: root.names("request_status", [root.shotId], function(r) {
            if (root.shotId === "") return
            var line = Logic.requestLine("", r)
            root.shotLine = line.kind === "working" ? { kind: "working", text: root.shotRemoves ? "Taking it off the map…" : "Putting it on the map… This takes a minute or two." }
                          : line.kind === "done" ? { kind: "done", text: root.shotRemoves ? "It's off the map." : "It's on the map. Everyone can see it now." } : line
            if (!line.over) return
            root.shotId = ""
            if (line.kind !== "done") { root.shotLine = root.halfWay(line, r); return }
            root.shotOver()
        }, function() {})
    }
    /// A photo is on the map, or off it.
    function shotOver() {
        sent = []
        if (!shotRemoves) { newShot = null; shotCaption.text = ""; surface.spot = null }
        myAccounts = []
        core("refresh_nubs", [], function() { askLez() })
        if (page === "newshot" || page === "shot") page = "home"
    }

    // ── looking for places and names ─────────────────────────────────────────────────
    function search() {
        var q = searchField.text.trim(), mine = ++searchRound
        page = "home"
        hits = []
        if (q === "") { results = []; searched = false; return }
        // names the core knows, also those out of view
        core("find_names", [q], function(v) { if (mine === searchRound) hits = v }, function() {})
        core("search", [mapId, q, Math.round(surface.cx), Math.round(surface.cy)], function(v) {
            if (mine !== searchRound) return
            results = v
            searched = true
        }, function() { if (mine === searchRound) { results = []; searched = true } })
    }
    property var hits: []
    readonly property var foundNubs: searched ? Logic.found(everyPin, hits, searchField.text) : []
    /// Opens a name the search found: one out of view isn't among `nubs` yet.
    function openFound(p) {
        if (p.nub === true && !nubs.some(function(n) { return n.name === p.name })) nubs = nubs.concat([p])
        openPin(p.name)
    }
    function submitSearch() {
        var g = Logic.readGeo(searchField.text)
        if (g) {
            var w = Logic.toWorld(g.lat, g.lon)
            showPlace({ t: searchField.text.trim(), d: "", s: "", x: w.x, y: w.y })
        } else if (foundNubs.length > 0) openFound(foundNubs[0])
        else if (results.length > 0) showPlace(results[0])
        else if (Logic.nameIn(searchField.text) !== "") findName(searchField.text)
    }
    function showPlace(p) {
        if (mapId !== "world" && (p.x < surface.box[0] || p.x > surface.box[2] || p.y < surface.box[1] || p.y > surface.box[3])) {
            page = "home"
            nameLine = { kind: "waiting", text: "That's outside the map of " + mapTitle + "." }
            return
        }
        place = p
        checkPlaceName()
        surface.chosen = ""
        surface.spot = { x: p.x, y: p.y }
        surface.goTo(p.x, p.y, Logic.zoomFor(p.d, 16.5))
        page = "place"
    }
    /// The name this place would have on LNS (glou-brooklyn-ny), and whether it is free; the next one when it is taken.
    /// Looking a name up tells where the person looks, so on a downloaded map it waits for a click (`clicked`).
    function checkPlaceName(clicked) {
        var ask = ++placeAsk
        var at = place ? Logic.toLatLon(place.x, place.y) : null
        var list = place ? Logic.placeNames(place.t, place.s, at.lat, at.lon) : []
        if (list.length === 0) { placeIdea = { name: "", state: "" }; return }
        if (!Logic.asksLez(mapId) && clicked !== true) { placeIdea = { name: list[0], state: "ask" }; return }
        var next = function(i, tries) {
            if (ask !== placeAsk) return
            if (i >= list.length) { placeIdea = { name: list[0], state: "taken" }; return }
            placeIdea = { name: list[i], state: "checking" }
            names("resolve", [list[i]], function(r) {
                if (ask !== placeAsk) return
                if (!r) placeIdea = { name: list[i], state: "free" }
                else next(i + 1, 0)
            }, function(e, missing) {
                if (ask !== placeAsk) return
                // Names Wallet answers "still …" while it catches up after starting: ask again, as askName does
                if (!missing && tries < 10 && /still|busy|moment/i.test(String(e))) { placeLater.go = function() { next(i, tries + 1) }; placeLater.restart(); return }
                placeIdea = { name: list[i], state: "unknown" }
            })
        }
        next(0, 0)
    }
    Timer { id: placeLater; interval: 2000; property var go: null; onTriggered: if (go) go() }
    function findName(text) {
        var n = Logic.nameIn(text)
        if (n === "") return
        if (nubs.some(function(p) { return p.name === n })) { openPin(n); return }
        page = "name"
        surface.spot = null
        facts = null
        cardBusy = true
        card = { name: n, title: "", about: "", lat: null, lon: null }
        nameLine = { kind: "working", text: "Looking up " + n + "…" }
        // what LEZ's map says comes first: it has the kind, the facts and the photos, and needs no wallet
        core("place", [n], function(v) {
            if (!card || card.name !== n || !cardBusy) return
            var found = v ? Logic.readNubs([Object.assign({}, v, { card: v.card ? "yes" : "" })]) : []
            if (found.length === 0) { askName(n, 0); return }
            cardBusy = false
            if (!nubs.some(function(p) { return p.name === n })) nubs = nubs.concat(found)
            openPin(n)
        }, function() { askName(n, 0) })
    }
    /// What the name says about itself, from Names Wallet. While that is still catching up, asks again.
    function askName(n, tries) {
        names("resolve", [n], function(r) {
            if (!card || card.name !== n) return
            cardBusy = false
            facts = null
            if (!r) { nameLine = { kind: "waiting", text: n + " isn't registered yet. You can take it and put it on the map." }; return }
            card = Logic.nameCard(n, r)
            if (card.lat === null) { nameLine = { kind: "waiting", text: n + " hasn't put itself on the map." }; return }
            nameLine = { kind: "", text: "" }
            showCard()
        }, function(e, missing) {
            if (!card || card.name !== n) return
            if (nubs.some(function(p) { return p.name === n })) { cardBusy = false; openPin(n); return }
            if (!missing && tries < 10 && /still|busy|moment/i.test(String(e))) { later.name = n; later.tries = tries + 1; later.restart(); return }
            cardBusy = false
            nameLine = { kind: "problem", text: missing ? "Install Names Wallet to look up names." : e }
        })
    }
    Timer {
        id: later
        property string name: ""
        property int tries: 0
        interval: 3000
        onTriggered: if (root.card && root.card.name === name && root.cardBusy) root.askName(name, tries)
    }
    /// Shows the card's pin, opening the map it lies on when that is another one here.
    function showCard() {
        var w = Logic.toWorld(card.lat, card.lon), b = surface.box
        surface.chosen = card.name
        page = "name"
        if (mapId === "world") { surface.goTo(w.x, w.y, Logic.zoomFor(card.kind, 16)); return }
        if (w.x >= b[0] && w.x <= b[2] && w.y >= b[1] && w.y <= b[3]) { surface.goTo(w.x, w.y, 16); return }
        nameLine = { kind: "waiting", text: card.name + " is outside the map of " + mapTitle + ". Open the World map to see it." }
    }
    function openPin(name) {
        var p = everyPin.filter(function(x) { return x.name === name })[0]
        if (!p) return
        card = p.nub ? p : nubs.filter(function(x) { return x.name === name })[0] || p
        loadFacts()
        nameLine = { kind: "", text: "" }
        surface.spot = null
        showCard()
        // a saved name out of view: the core may know what LEZ says about it
        if (card.nub !== true) core("find_names", [name], function(v) {
            var hit = Logic.found([], v, name)[0]
            if (hit && hit.name === name && card && card.name === name && card.nub !== true) openFound(hit)
        }, function() {})
    }
    function keepPins(next) {
        pins = next
        core("save_pins", [JSON.stringify(next)], function() {}, function(e) { nameLine = { kind: "problem", text: e } })
    }
    function saved(name) { return pins.some(function(p) { return p.name === name }) }
    /// The saved names' records again, one at a time: a name may have moved since.
    function freshen(i) {
        if (i >= pins.length || i >= 100) return
        var p = pins[i]
        names("resolve", [p.name], function(r) {
            var c = r ? Logic.nameCard(p.name, r) : null
            if (c && c.lat !== null && (c.lat !== p.lat || c.lon !== p.lon || c.title !== p.title || c.about !== p.about)) {
                pins = pins.map(function(q) { return q.name === c.name ? { name: c.name, title: c.title, about: c.about, lat: c.lat, lon: c.lon, mine: q.mine } : q })
                core("save_pins", [JSON.stringify(pins)], function() {})
            }
            freshen(i + 1)
        }, function(e, missing) { if (!missing) freshen(i + 1) })
    }
    function openInNames(name) { if (bridgeReady && logos.request) logos.request("names.open", { name: name }, function() {}) }
    property string pageLine: ""
    /// Opens an lns:// page in LNS Browser; Basecamp asks the person first.
    function openPage(url) {
        var u = Logic.pageLink(url)
        if (u === "") return
        pageLine = ""
        if (embedded) { pageWanted(u); return }
        if (!bridgeReady || !logos.request) { pageLine = "Pages open in LNS Browser, inside Basecamp."; return }
        logos.request("lns.browse", { url: u }, function(a, b, c) { root.pageLine = Logic.pageAnswer(a, b, c) })
    }
    onCardChanged: pageLine = ""
    function openWallet() { if (bridgeReady && logos.request) logos.request("basecamp.apps.launch", { app: "names_ui" }, function() {}) }
    /// Opens a web page in the person's own browser; when Basecamp doesn't let it, the address is copied.
    function openWeb(link) {
        var opened = false
        pageLine = ""
        try { opened = Qt.openUrlExternally(link) } catch (e) { opened = false }
        if (!opened) { copy(link); pageLine = "Basecamp didn't open it. The address is copied: paste it into your browser." }
    }
    function copy(text) { clip.text = text; clip.selectAll(); clip.copy(); copied = true; copyRest.restart() }
    TextEdit { id: clip; visible: false }
    Timer { id: copyRest; interval: 1500; onTriggered: root.copied = false }

    // ── dropping a name ──────────────────────────────────────────────────────────────
    function startDrop(x, y, name, title, kind) {
        if (dropping) { surface.spot = { x: dropped.x, y: dropped.y }; page = "drop"; return }
        surface.chosen = ""
        surface.spot = { x: x, y: y }
        dropLine = { kind: "", text: "" }
        dropNeedsWallet = false
        if (name) dropName.text = name
        if (title !== undefined) dropTitle.text = title
        if (kind !== undefined) dropKind.value = kind
        page = "drop"
    }
    /// Puts a name on the map: what the form says, or, once the name is registered, what it said when that began.
    function drop(began) {
        var it = began || Logic.dropForm(dropName.text, dropTitle.text, dropKind.value, surface.spot, dropped)
        if (it.problem) { dropLine = { kind: "problem", text: it.problem }; return }
        var n = it.name
        dropped = it
        dropBusy = true
        dropNeedsWallet = false
        dropLine = { kind: "working", text: "Asking Names Wallet…" }
        var fail = function(e, missing) {
            dropBusy = false
            dropLine = { kind: "problem", text: missing ? "Install Names Wallet to put a name on the map." : e }
        }
        // a free name is registered first; then its holder's account puts it on the map
        var send = function(accounts) {
            var ids = accounts.filter(function(a) { return a.account_kind !== "private" }).map(function(a) { return a.account }).join(",")
            core("prepare_drop", [n, it.x, it.y, it.kind, it.title, ids], function(p) {
                if (p.state === "not_given") {
                    dropBusy = false
                    dropLine = { kind: "problem", text: "None of the accounts you gave " + asker + " holds " + n + ". Give it the account that does, in Names Wallet." }
                    return
                }
                if (p.state === "free" && it.owned) { fail(n + " is yours, but LEZ doesn't show it yet. Press the button again in a minute."); return }
                var asked = function(next) { return function(r) {
                    dropBusy = false
                    step = next
                    requestId = String(r.request || "")
                    dropLine = Logic.requestLine(n, r)
                    openWallet()
                } }
                if (p.state === "free")
                    names("propose_set_text", [n, Logic.GEO_KEY, Logic.geoText(it.lat, it.lon), "Take the name " + n + " for the map.",
                                               JSON.stringify({ register_if_free: true, term: "1y" })], asked("drop"), fail)
                else
                    names("propose_call_with", [p.program, JSON.stringify(p.accounts), p.instruction, "Put " + n + " on the map at " + it.lat.toFixed(5) + ", " + it.lon.toFixed(5) + ". Anyone can see it.",
                                                JSON.stringify({ prefer: "Public/" + p.by })], asked(null), fail)
            }, fail)
        }
        names("granted_accounts", [], function(g) {
            if (g && g.connected === true) { send(g.accounts || []); return }
            names("request_access", ["Put your names on the map"], function(r) {
                if (r && r.state === "approved") { names("granted_accounts", [], function(h) { send(h.accounts || []) }, fail); return }
                dropBusy = false
                dropNeedsWallet = true
                dropLine = { kind: "waiting", text: "Let " + asker + " use your wallet in Names Wallet, then press the button again." }
                openWallet()
            }, fail)
        }, fail)
    }
    Timer {
        interval: 3000
        repeat: true
        running: root.requestId !== ""
        onTriggered: root.names("request_status", [root.requestId], function(r) {
            if (root.requestId === "") return
            var line = Logic.afterDrop(Logic.requestLine(root.dropped.name, r), root.dropped)
            root.dropLine = line
            if (!line.over) return
            root.requestId = ""
            if (line.kind !== "done") return
            if (root.step === "drop") {
                // registered; now its place, which the person approves too
                root.step = null
                var mine = Object.assign({}, root.dropped, { owned: true })
                root.drop(mine)
                root.dropLine = { kind: "working", text: mine.name + " is yours. Now its place on the map…" }
                return
            }
            root.core("refresh_nubs", [], function() { root.askLez() })
            root.keepPins(Logic.withPin(root.pins, root.dropped, true))
            surface.spot = null
            dropName.text = ""
            root.openPin(root.dropped.name)
            root.nameLine = line
        }, function() {})
    }

    // ── sharing a map's blocks ───────────────────────────────────────────────────────
    function share() {
        shareBusy = true
        shareLine = { kind: "working", text: "Cutting the map into blocks…" }
        var fail = function(e, missing) { shareBusy = false; shareLine = { kind: "problem", text: missing ? "Install Names Wallet to share a map." : e } }
        var send = function(accounts) {
            core("prepare_publish", [mapId, view, 15, accounts.filter(function(a) { return a.account_kind !== "private" }).map(function(a) { return a.account }).join(",")], function(p) {
                if (p.cells === 0) { shareBusy = false; shareLine = { kind: "done", text: "This part of the map is already shared, and nothing has changed." }; return }
                var what = p.cells + (p.cells === 1 ? " block" : " blocks") + (mapId === "world" ? " of streets" : " of " + mapTitle)
                if (p.updates > 0) what += ", " + p.updates + " of them newer than what you shared before,"
                names("propose_calls", [JSON.stringify(p.calls), "Share " + what + " (" + Math.round(p.bytes / 1000) + " KB) on LEZ, for everyone. It costs " + Logic.shareCost(p.bytes, p.cells) + " and takes " + Logic.stepsTime(p.calls.length) + ".",
                                        p.by ? JSON.stringify({ prefer: "Public/" + p.by }) : "{}"], function(r) {
                    shareBusy = false
                    shareId = String(r.request || "")
                    shareLine = { kind: "waiting", text: "Approve it in Names Wallet." }
                    openWallet()
                }, fail)
            }, function(e) { fail(e, false) })
        }
        names("granted_accounts", [], function(g) {
            if (g && g.connected === true) { send(g.accounts || []); return }
            names("request_access", ["Share maps from Logos Map"], function() {
                shareBusy = false
                shareLine = { kind: "waiting", text: "Let " + asker + " use your wallet in Names Wallet, then press the button again." }
                openWallet()
            }, fail)
        }, fail)
    }
    Timer {
        interval: 3000
        repeat: true
        running: root.shareId !== ""
        onTriggered: root.names("request_status", [root.shareId], function(r) {
            var line = Logic.requestLine("", r)
            if (line.kind === "working") line = { kind: "working", text: Logic.shareProgress(r), over: false }
            if (line.kind === "done") line = { kind: "done", text: "Shared. Anyone who opens this place on the World map gets these streets.", over: true }
            if (line.kind === "problem" && Logic.paidSoFar(r) !== "") line = { kind: "problem", text: line.text + " " + Logic.paidSoFar(r) + " Squares that show on the map already stay there; share again for the rest.", over: true }
            root.shareLine = line
            if (line.over) root.shareId = ""
        }, function() {})
    }

    function start() {
        loadMaps(function() { openMap("world", function() {
            core("pins", [], function(v) { pins = Logic.readPins(v); freshen(0) })
            core("job", [], function(j) { if (j.state === "downloading" || j.state === "building") job = j })
        }) })
    }
    Component.onCompleted: start()

    // ── the screen ───────────────────────────────────────────────────────────────────
    component Words: Text {
        textFormat: Text.PlainText
        Layout.fillWidth: true
        color: root.look.dim
        font.family: root.look.sans
        font.pixelSize: root.look.px(15)
        lineHeight: 1.2
        wrapMode: Text.Wrap
    }
    /// Words whose lns:// names open in LNS Browser. Everything else in them stays plain text.
    component LinkWords: Words {
        property string words: ""
        text: Logic.linked(words)
        textFormat: Text.StyledText
        linkColor: color
        onLinkActivated: function(link) { root.openPage(link) }
        HoverHandler { enabled: parent.hoveredLink !== ""; cursorShape: Qt.PointingHandCursor }
    }
    component Head: Words { color: root.look.ink; font.pixelSize: root.look.px(22); font.weight: Font.DemiBold; lineHeight: 1 }
    component Part: Words { color: root.look.ink; font.pixelSize: root.look.px(18); font.weight: Font.Bold; lineHeight: 1 }
    component Toggle: Rectangle {
        id: tog
        property string title
        property string words
        property bool on
        signal flip()
        Layout.fillWidth: true
        implicitHeight: togWords.implicitHeight + 20
        radius: 6
        color: togArea.containsMouse || activeFocus ? root.look.raised : "transparent"
        border.width: 1
        border.color: activeFocus ? root.look.brass : root.look.line
        activeFocusOnTab: true
        Accessible.role: Accessible.CheckBox
        Accessible.name: title
        Accessible.checked: on
        Keys.onReturnPressed: flip()
        Keys.onSpacePressed: flip()
        Column {
            id: togWords
            anchors { left: parent.left; right: togTrack.left; margins: 12; verticalCenter: parent.verticalCenter }
            spacing: 3
            Text { width: parent.width; wrapMode: Text.Wrap; textFormat: Text.PlainText; text: tog.title; color: root.look.ink; font.family: root.look.sans; font.pixelSize: root.look.px(17); font.weight: Font.Medium }
            Text { width: parent.width; wrapMode: Text.Wrap; textFormat: Text.PlainText; text: tog.words; color: root.look.dim; font.family: root.look.sans; font.pixelSize: root.look.px(14) }
        }
        Rectangle {
            id: togTrack
            anchors { right: parent.right; rightMargin: 12; verticalCenter: parent.verticalCenter }
            width: 44; height: 24; radius: 12
            color: tog.on ? root.look.brass : root.look.line
            Rectangle { x: tog.on ? 23 : 3; y: 3; width: 18; height: 18; radius: 9; color: tog.on ? root.look.slate : root.look.ink }
        }
        MouseArea { id: togArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: tog.flip() }
    }
    component Rule: Rectangle { Layout.fillWidth: true; Layout.leftMargin: -20; Layout.rightMargin: -19; implicitHeight: 1; color: root.look.line }
    component Row2: Rectangle {
        id: row2
        property string first: ""
        property string second: ""
        property bool flag: false
        signal pressed()
        Layout.fillWidth: true
        implicitHeight: rowText.implicitHeight + 18
        radius: 6
        color: rowArea.containsMouse || activeFocus ? root.look.raised : "transparent"
        activeFocusOnTab: true
        Accessible.role: Accessible.Button
        Accessible.name: first
        Keys.onReturnPressed: row2.pressed()
        Keys.onSpacePressed: row2.pressed()
        Rectangle { visible: row2.flag; x: 8; anchors.verticalCenter: parent.verticalCenter; width: 10; height: 10; radius: 2; color: "#F57A02" }
        Column {
            id: rowText
            anchors { left: parent.left; right: parent.right; leftMargin: row2.flag ? 28 : 8; rightMargin: 8; verticalCenter: parent.verticalCenter }
            Text { width: parent.width; textFormat: Text.PlainText; text: row2.first; color: root.look.ink; font.family: root.look.sans; font.pixelSize: root.look.px(17); font.weight: Font.Medium; elide: Text.ElideRight }
            Text { width: parent.width; visible: text !== ""; textFormat: Text.PlainText; text: row2.second; color: root.look.dim; font.family: root.look.sans; font.pixelSize: root.look.px(14); elide: Text.ElideRight }
        }
        MouseArea { id: rowArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: row2.pressed() }
    }

    MapSurface {
        id: surface
        anchors.fill: parent
        look: root.look
        ask: root.core
        doubtful: root.mapId === "world" && root.viewZoom >= 11 && Logic.touches(root.view, root.unchecked)
        pins: root.everyPin.concat(root.card && root.page === "name" && root.card.lat !== null && !root.everyPin.some(function(p) { return p.name === root.card.name }) ? [root.card] : [])
        panelWidth: panel.width
        placing: (root.page === "drop" && !root.dropping) || (root.page === "newshot" && root.shotId === "" && !root.shotBusy)
        photos: root.shots
        pictures: root.shotPics
        openPhoto: root.page === "shot" && root.shot ? root.shot.file : ""
        onPhotoPressed: function(p) { root.openShot(p) }
        onPinPressed: function(name) { root.openPin(name) }
        onViewSettled: function(v, z) { root.view = v; root.viewZoom = z; lookSoon.restart() }
        onSpotPressed: function(p) { root.showPlace(p) }
        onDropAsked: function(x, y) { root.startDrop(x, y, "") }
        onPointPressed: function(x, y) {
            if (placing) spot = { x: x, y: y }
            else if (root.page === "place" || root.page === "name") { spot = null; chosen = ""; root.page = "home" }
        }
    }

    // once, before anything is asked of OpenStreetMap: what it would see, and the choice
    Rectangle {
        objectName: "osmQuestion"
        visible: root.mapId === "world" && !root.osmAsked && root.viewZoom >= 9 && root.page !== "maps"
        z: 2
        width: Math.min(root.look.px(430), root.width - panel.width - 32)
        height: osmAsk.implicitHeight + 32
        x: panel.width + (root.width - panel.width - width) / 2
        y: root.height - height - 48
        radius: 10
        color: root.look.card
        border.width: 1
        border.color: root.look.line
        MouseArea { anchors.fill: parent; hoverEnabled: true; onWheel: function(w) { w.accepted = true } }
        ColumnLayout {
            id: osmAsk
            anchors { left: parent.left; right: parent.right; top: parent.top; margins: 16 }
            spacing: 10
            Part { text: "Get missing streets from OpenStreetMap?" }
            Words { text: "Its server will see your IP address and the areas you look at. Without it, you see only the streets shared on LEZ. You can change this on the Maps page." }
            RowLayout {
                spacing: 10
                Action { objectName: "osmYes"; look: root.look; strong: true; label: "Get streets"; onPressed: root.useOsm(true) }
                Action { objectName: "osmNo"; look: root.look; label: "Use LEZ only"; onPressed: root.useOsm(false) }
            }
        }
    }

    Rectangle {
        id: panel
        objectName: "panel"
        width: Math.min(root.look.px(360), root.width * 0.5)
        height: parent.height
        color: root.look.slate
        Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: root.look.line }
        MouseArea { anchors.fill: parent; onWheel: function(w) { w.accepted = true } }

        // behind the search box once the photo has scrolled away under it
        Rectangle {
            z: 1
            width: parent.width - 1
            height: top.y + top.height + 10
            color: root.look.slate
            visible: root.page === "name" && scroll.contentY > (root.hero !== null ? scroll.width * 0.68 - height : 0)
        }
        ColumnLayout {
            id: top
            anchors { left: parent.left; right: parent.right; top: parent.top; margins: 20 }
            spacing: 14
            z: 2
            RowLayout {
                visible: root.page !== "name"
                Layout.fillWidth: true
                Text { textFormat: Text.PlainText; Layout.fillWidth: true; text: "Logos Map"; color: root.look.ink; font.family: root.look.sans; font.pixelSize: root.look.px(20); font.weight: Font.Bold }
                Link { objectName: "mapsLink"; look: root.look; text: root.mapTitle !== "" ? root.mapTitle : "Maps"; onPressed: { root.page = "maps"; root.loadMaps() } }
            }
            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                Field {
                    id: searchField
                    objectName: "searchField"
                    look: root.look
                    Layout.fillWidth: true
                    size: 17
                    glyph: "search"
                    hint: "Search places or LNS names"
                    onEdited: searchLater.restart()
                    onAccepted: root.submitSearch()
                }
                Rectangle {
                    objectName: "closeName"
                    visible: root.page === "name"
                    Layout.preferredWidth: searchField.implicitHeight
                    Layout.preferredHeight: searchField.implicitHeight
                    radius: 6
                    color: closeArea.containsMouse ? root.look.raised : root.look.slate
                    border.width: 1
                    border.color: activeFocus ? root.look.brass : root.look.line
                    activeFocusOnTab: true
                    Accessible.role: Accessible.Button
                    Accessible.name: "Close"
                    Keys.onReturnPressed: root.closeName()
                    Keys.onSpacePressed: root.closeName()
                    Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "×"; color: root.look.ink; font.family: root.look.sans; font.pixelSize: root.look.px(24) }
                    MouseArea { id: closeArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: root.closeName() }
                }
            }
            Timer { id: searchLater; interval: 180; onTriggered: root.search() }
        }

        Flickable {
            id: scroll
            // a photo goes up behind the search field
            anchors { left: parent.left; right: parent.right; top: root.hero ? parent.top : top.bottom; bottom: parent.bottom; rightMargin: 1; topMargin: root.hero ? 0 : 14 }
            contentHeight: body.implicitHeight + 24
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            ColumnLayout {
                id: body
                x: 20
                width: scroll.width - 39
                spacing: 12

                StatusLine { look: root.look; kind: "problem"; text: root.startError; actionLabel: "Try again"; onAct: root.start() }

                // home: results, or your names
                ColumnLayout {
                    visible: root.page === "home"
                    Layout.fillWidth: true
                    spacing: 4
                    StatusLine { look: root.look; kind: root.nameLine.kind; text: root.searched ? "" : root.nameLine.text }
                    Row2 {
                        objectName: "nameResult"
                        visible: root.searched && Logic.nameIn(searchField.text) !== ""
                        flag: true
                        first: Logic.nameIn(searchField.text)
                        second: "Look up this LNS name"
                        onPressed: root.findName(searchField.text)
                    }
                    Repeater {
                        model: root.foundNubs
                        Row2 {
                            required property var modelData
                            flag: true
                            first: modelData.name
                            second: modelData.title
                            onPressed: root.openFound(modelData)
                        }
                    }
                    Repeater {
                        model: root.searched ? root.results : []
                        Row2 {
                            required property var modelData
                            first: modelData.t
                            second: modelData.d + (modelData.s ? " · " + modelData.s : "")
                            onPressed: root.showPlace(modelData)
                        }
                    }
                    Words { visible: root.searched && root.results.length === 0 && root.foundNubs.length === 0; text: "Nothing called that on the map of " + root.mapTitle + "." }
                    Action {
                        objectName: "dropStart"
                        look: root.look
                        visible: !root.searched && root.mapId !== ""
                        strong: true
                        label: "Drop a name"
                        onPressed: root.startDrop(surface.cx, surface.cy, "")
                    }
                    Action { objectName: "shotStart"; look: root.look; visible: !root.searched && root.mapId !== ""; label: "Add a photo"; onPressed: root.startShot(null) }
                    StatusLine { objectName: "lezStatus"; look: root.look; visible: text !== "" && !root.searched; kind: root.nubsError !== "" ? "problem" : "working"; text: root.nubsError !== "" ? root.nubsError : root.nubsBusy ? "Looking for names and streets here on LEZ…" : "" }
                    Words { visible: !root.searched && root.mapId !== ""; Layout.topMargin: 6; text: "Put your LNS name where people can find you: a shop, a bar, a meetup. Or add a photo where you took it." }
                    ColumnLayout {
                        visible: !root.searched && root.mapId !== "" && (root.mapId !== "world" || root.viewZoom >= 13 || root.shareLine.text !== "")
                        Layout.fillWidth: true
                        Layout.topMargin: 10
                        spacing: 6
                        Action { objectName: "shareButton"; look: root.look; label: "Share these streets"; busyLabel: "Working…"; working: root.shareBusy; enabledNow: root.shareId === ""; onPressed: root.share() }
                        Words { text: root.mapId === "world" ? "Puts the streets you're looking at on LEZ for everyone, up to 15 squares at a time from the middle. Move the map to choose the area." : "Puts the blocks you're looking at on LEZ, so anyone can open them on the World map." }
                        StatusLine { objectName: "shareStatus"; look: root.look; kind: root.shareLine.kind; text: root.shareLine.text; actionLabel: root.shareLine.kind === "waiting" ? "Open Names Wallet" : ""; onAct: root.openWallet() }
                    }
                    Text { visible: !root.searched && root.pins.length > 0; Layout.topMargin: 16; textFormat: Text.PlainText; text: "Your names on the map · " + root.pins.length; color: root.look.ink; font.family: root.look.sans; font.pixelSize: root.look.px(18); font.weight: Font.Bold }
                    Repeater {
                        model: root.searched ? [] : root.pins
                        Row2 {
                            required property var modelData
                            flag: true
                            first: modelData.name
                            second: modelData.title || modelData.about || (modelData.mine ? "Yours" : "Saved")
                            onPressed: root.openPin(modelData.name)
                        }
                    }
                }

                // a place on the map
                ColumnLayout {
                    visible: root.page === "place" && root.place !== null
                    Layout.fillWidth: true
                    spacing: 10
                    BackButton { look: root.look; label: "Back"; onPressed: { surface.spot = null; root.page = "home" } }
                    Head { text: root.place ? root.place.t : "" }
                    Words { visible: text !== ""; text: root.place ? [root.place.d, root.place.s].filter(function(s) { return !!s }).join(" · ") : "" }
                    Text {
                        objectName: "placeName"
                        visible: root.placeIdea.state !== ""
                        Layout.fillWidth: true
                        Layout.topMargin: 6
                        textFormat: Text.PlainText
                        elide: Text.ElideRight
                        text: root.placeIdea.name
                        color: root.look.ink
                        font.family: root.look.mono
                        font.pixelSize: root.look.px(16)
                    }
                    Words {
                        objectName: "placeNameLine"
                        visible: root.placeIdea.state !== ""
                        text: root.placeIdea.state === "checking" ? "Its LNS name. Checking whether it's free…"
                            : root.placeIdea.state === "ask" ? "Its LNS name. Checking whether it's free asks LEZ about this place."
                            : root.placeIdea.state === "free" ? "Its LNS name, free. Register it, and this place shows under it for everyone."
                            : root.placeIdea.state === "taken" ? "Its LNS name is taken, and so are the others for this place (with its street)."
                            : "Its LNS name. Register it, and this place shows under it for everyone."
                    }
                    Action {
                        objectName: "takePlaceName"
                        look: root.look
                        strong: true
                        visible: root.placeIdea.state !== "" && root.placeIdea.state !== "taken"
                        label: root.placeIdea.state === "ask" ? "Check this name" : "Register this name"
                        busyLabel: "Checking…"
                        working: root.placeIdea.state === "checking"
                        enabledNow: root.placeIdea.state !== "checking"
                        onPressed: if (root.placeIdea.state === "ask") root.checkPlaceName(true); else root.startDrop(root.place.x, root.place.y, root.placeIdea.name, root.place.t, Logic.placeKind(root.place.d))
                    }
                    Action { look: root.look; strong: !(root.placeIdea.state !== "" && root.placeIdea.state !== "taken"); label: "Drop your name here"; onPressed: root.startDrop(root.place.x, root.place.y, "") }
                    Action { look: root.look; label: "Add a photo here"; onPressed: root.startShot({ x: root.place.x, y: root.place.y }) }
                    Action {
                        look: root.look
                        label: root.copied ? "Copied" : "Copy coordinates"
                        onPressed: { var p = Logic.toLatLon(root.place.x, root.place.y); root.copy(Logic.geoText(p.lat, p.lon)) }
                    }
                }

                // a name
                ColumnLayout {
                    visible: root.page === "name" && root.card !== null
                    Layout.fillWidth: true
                    spacing: 12
                    Image {
                        objectName: "cardPhoto"
                        visible: root.hero !== null
                        source: root.hero ? root.picture(root.hero.src) : ""
                        Layout.leftMargin: -20
                        Layout.rightMargin: -19
                        Layout.fillWidth: true
                        Layout.preferredHeight: scroll.width * 0.68
                        fillMode: Image.PreserveAspectCrop
                        clip: true
                        smooth: true
                        mipmap: true
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        Layout.topMargin: 4
                        spacing: 12
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 2
                            Head { objectName: "cardName"; font.pixelSize: root.look.px(26); text: root.card ? root.card.title || root.card.name : "" }
                            Words { visible: text !== ""; text: root.card ? Logic.underTitle(root.card) : "" }
                        }
                        Image {
                            objectName: "cardFlag"
                            readonly property var pic: Logic.pictures(root.facts, "flag")[0] || null
                            visible: pic !== null
                            source: pic ? root.picture(pic.src) : ""
                            Layout.alignment: Qt.AlignTop
                            Layout.topMargin: 4
                            Layout.preferredWidth: 54
                            Layout.preferredHeight: 38
                            fillMode: Image.PreserveAspectFit
                            horizontalAlignment: Image.AlignRight
                            smooth: true
                            mipmap: true
                        }
                    }
                    Words { visible: root.factsBusy; text: "Getting its photos and facts from LEZ…" }
                    StatusLine { objectName: "nameStatus"; look: root.look; kind: root.nameLine.kind; text: root.nameLine.text }
                    Rule {}
                    Flow {
                        Layout.fillWidth: true
                        spacing: 8
                        RoundAction {
                            objectName: "messageButton"
                            look: root.look; kind: "message"; label: "Message or pay"; strong: true
                            // only for people and shops: never while it could still turn out to be a city
                            visible: !root.cardBusy && root.card !== null && !Logic.isPlace(root.card) && (root.card.nub === true || (!root.nubsBusy && root.nubsText !== ""))
                            onPressed: root.openInNames(root.card.name)
                        }
                        RoundAction {
                            objectName: "commentButton"
                            look: root.look; kind: "comment"; label: root.myPost ? "Change your post" : "Leave a comment"
                            strong: root.card !== null && Logic.isPlace(root.card) && Logic.webPage(root.facts) === ""
                            visible: root.card !== null && root.card.nub === true
                            onPressed: root.startPost(false)
                        }
                        RoundAction {
                            objectName: "photoButton"
                            look: root.look; kind: "photo"; label: "Post a photo"
                            visible: root.card !== null && root.card.nub === true && (!root.myPost || root.myPost.photos.length < 4)
                            onPressed: root.startPost(true)
                        }
                        RoundAction {
                            objectName: "streetsButton"
                            look: root.look; kind: "streets"; label: "Streets"
                            visible: root.card !== null && root.card.lat !== null
                            onPressed: { var w = Logic.toWorld(root.card.lat, root.card.lon); surface.goTo(w.x, w.y, 15) }
                        }
                        RoundAction {
                            objectName: "saveButton"
                            readonly property bool on: root.card !== null && root.saved(root.card.name)
                            look: root.look; kind: on ? "saved" : "save"; label: on ? "Saved" : "Save"
                            visible: root.card !== null && root.card.lat !== null
                            onPressed: root.keepPins(on ? Logic.withoutPin(root.pins, root.card.name) : Logic.withPin(root.pins, root.card, false))
                        }
                        RoundAction {
                            id: pageButton; objectName: "pageButton"
                            look: root.look; kind: "page"; label: "Open page"
                            visible: !root.cardBusy && root.card !== null && root.card.nub === true
                            onPressed: root.openPage("lns://" + root.card.name)
                        }
                        RoundAction {
                            objectName: "webButton"
                            readonly property string link: Logic.webPage(root.facts)
                            look: root.look; kind: "page"; strong: visible
                            label: root.card !== null && root.card.kind === "event" ? "Event page" : "Web page"
                            visible: !root.cardBusy && root.card !== null && link !== ""
                            onPressed: root.openWeb(link)
                        }
                        RoundAction {
                            look: root.look; kind: "copy"; label: root.copied ? "Copied" : "Copy point"
                            visible: root.card !== null && root.card.lat !== null
                            onPressed: root.copy(Logic.geoText(root.card.lat, root.card.lon))
                        }
                        RoundAction {
                            look: root.look; kind: "move"
                            visible: !root.cardBusy && root.card !== null && (root.card.lat === null || root.card.mine === true)
                            label: root.card && root.card.lat !== null ? "Move it" : "Put it on the map"
                            onPressed: {
                                var w = root.card.lat !== null ? Logic.toWorld(root.card.lat, root.card.lon) : { x: surface.cx, y: surface.cy }
                                root.startDrop(w.x, w.y, root.card.name)
                            }
                        }
                    }
                    StatusLine { objectName: "pageLine"; look: root.look; visible: text !== ""; kind: "problem"; text: root.pageLine }
                    Rule { visible: root.aboutText !== "" || factList.count > 0 }
                    Part { visible: root.aboutText !== "" || factList.count > 0; text: "Quick facts" }
                    LinkWords {
                        id: aboutWords
                        objectName: "aboutText"
                        visible: root.aboutText !== ""
                        color: root.look.ink
                        words: root.aboutText
                        maximumLineCount: root.allText ? 100 : 3
                        elide: Text.ElideRight
                    }
                    Link { objectName: "moreText"; look: root.look; visible: aboutWords.visible && (aboutWords.truncated || root.allText); text: root.allText ? "Less" : "More"; onPressed: root.allText = !root.allText }
                    Repeater {
                        id: factList
                        model: root.card ? Logic.facts(root.facts, root.card) : []
                        FactRow { required property var modelData; look: root.look; key: modelData.k; value: modelData.v }
                    }
                    Repeater {
                        model: Logic.sections(root.facts)
                        ColumnLayout {
                            id: part
                            required property var modelData
                            property bool all: false
                            objectName: "articlePart"
                            Layout.fillWidth: true
                            spacing: 8
                            Rule {}
                            Part { Layout.topMargin: 4; text: part.modelData.t }
                            Words { id: partText; color: root.look.ink; text: part.modelData.text; maximumLineCount: part.all ? 100 : 4; elide: Text.ElideRight }
                            Link { look: root.look; visible: partText.truncated || part.all; text: part.all ? "Less" : "More"; onPressed: part.all = !part.all }
                        }
                    }
                    Rule { visible: root.near.length > 0 }
                    Part { visible: root.near.length > 0; text: "Names nearby" }
                    ListView {
                        objectName: "nearList"
                        visible: root.near.length > 0
                        Layout.fillWidth: true
                        Layout.rightMargin: -19
                        Layout.preferredHeight: root.look.px(154)
                        orientation: ListView.Horizontal
                        spacing: 10
                        clip: true
                        boundsBehavior: Flickable.StopAtBounds
                        model: root.near
                        delegate: Rectangle {
                            id: tile
                            required property var modelData
                            readonly property string src: root.thumbs[modelData.name] || ""
                            width: root.look.px(150)
                            height: ListView.view.height
                            radius: 8
                            color: tileArea.containsMouse || activeFocus ? root.look.hover : root.look.raised
                            activeFocusOnTab: true
                            Accessible.role: Accessible.Button
                            Accessible.name: modelData.title || modelData.name
                            Keys.onReturnPressed: root.openPin(modelData.name)
                            Keys.onSpacePressed: root.openPin(modelData.name)
                            Rectangle {
                                id: tileTop
                                x: 6; y: 6
                                width: parent.width - 12
                                height: parent.height - tileWords.height - 18
                                color: root.look.card
                                clip: true
                                Rectangle { visible: tile.src === ""; anchors.centerIn: parent; width: 14; height: 14; radius: 3; color: "#F57A02" }
                                Image { anchors.fill: parent; visible: tile.src !== ""; source: tile.src; fillMode: Image.PreserveAspectCrop; smooth: true; mipmap: true }
                            }
                            Column {
                                id: tileWords
                                anchors { left: parent.left; right: parent.right; bottom: parent.bottom; margins: 7 }
                                Text { width: parent.width; textFormat: Text.PlainText; text: tile.modelData.title || tile.modelData.name; color: root.look.ink; font.family: root.look.sans; font.pixelSize: root.look.px(14); font.weight: Font.DemiBold; elide: Text.ElideRight }
                                Text { width: parent.width; textFormat: Text.PlainText; text: tile.modelData.name; color: root.look.dim; font.family: root.look.sans; font.pixelSize: root.look.px(13); elide: Text.ElideRight }
                            }
                            MouseArea { id: tileArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: root.openPin(tile.modelData.name) }
                        }
                    }
                    Rule { visible: photoList.count > 0 }
                    Part { visible: photoList.count > 0; text: "Photos" }
                    Repeater {
                        id: photoList
                        model: Logic.pictures(root.facts, "photo").slice(1)
                        Image {
                            required property var modelData
                            source: root.picture(modelData.src)
                            Layout.fillWidth: true
                            Layout.preferredHeight: implicitWidth > 0 ? width * implicitHeight / implicitWidth : 0
                            smooth: true
                            mipmap: true
                        }
                    }
                    Words { objectName: "photoCredits"; visible: root.facts !== null; font.pixelSize: root.look.px(12); text: Logic.credits(root.facts) }
                    Rule { visible: root.card !== null && root.card.nub === true }
                    Part { visible: root.card !== null && root.card.nub === true; text: "Comments and photos" }
                    StatusLine { objectName: "postsStatus"; look: root.look; visible: text !== ""; kind: root.postPlace === (root.card ? root.card.name : "") ? root.postLine.kind : ""; text: root.postPlace === (root.card ? root.card.name : "") ? root.postLine.text : ""; actionLabel: root.postLine.kind === "waiting" ? "Open Names Wallet" : ""; onAct: root.openWallet() }
                    StatusLine { look: root.look; visible: text !== ""; kind: "problem"; text: root.postsProblem }
                    Words { visible: root.card !== null && root.card.nub === true && root.posts.length === 0 && root.postsProblem === ""; text: "Nobody has written anything here yet." }
                    Repeater {
                        model: root.posts
                        ColumnLayout {
                            id: post
                            required property var modelData
                            readonly property var waiting: modelData.photos.filter(function(h) { return !root.postPhotos[h] })
                            objectName: "post"
                            Layout.fillWidth: true
                            Layout.bottomMargin: 10
                            spacing: 4
                            RowLayout {
                                Layout.fillWidth: true
                                spacing: 8
                                Words { Layout.fillWidth: false; Layout.maximumWidth: scroll.width * 0.55; wrapMode: Text.NoWrap; elide: Text.ElideRight; color: root.look.ink; font.weight: Font.DemiBold; text: post.modelData.mine ? "You" : post.modelData.who }
                                Words { font.pixelSize: root.look.px(13); text: Logic.ago(post.modelData.at, Date.now() / 1000) }
                            }
                            LinkWords { objectName: "postText"; visible: post.modelData.text !== ""; color: root.look.ink; words: post.modelData.text }
                            Repeater {
                                model: post.modelData.photos.filter(function(h) { return !!root.postPhotos[h] })
                                Image {
                                    required property string modelData
                                    source: root.postPhotos[modelData] || ""
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: implicitWidth > 0 ? Math.min(width * implicitHeight / implicitWidth, width * 1.4) : 0
                                    fillMode: Image.PreserveAspectFit
                                    smooth: true
                                    mipmap: true
                                }
                            }
                            Link {
                                objectName: "showPhotos"
                                readonly property bool busy: post.waiting.some(function(h) { return root.photosBusy[h] === "busy" })
                                look: root.look
                                visible: post.waiting.length > 0
                                text: busy ? "Getting " + (post.waiting.length === 1 ? "the photo…" : "the photos…") : "Show " + (post.waiting.length === 1 ? "the photo" : post.waiting.length + " photos")
                                onPressed: if (!busy) post.waiting.forEach(root.getPhoto)
                            }
                            Link { objectName: "removePost"; look: root.look; visible: post.modelData.mine && root.postId === "" && !root.postBusy; text: "Remove"; onPressed: root.removePost() }
                        }
                    }
                }

                // writing about a place
                ColumnLayout {
                    visible: root.page === "post"
                    Layout.fillWidth: true
                    spacing: 12
                    BackButton { look: root.look; label: "Back"; onPressed: root.page = root.card ? "name" : "home" }
                    Head { text: "Post on " + (root.card && root.card.name === root.postPlace && root.card.title ? root.card.title : root.postPlace) }
                    Note { id: postText; objectName: "postText"; look: root.look; Layout.fillWidth: true; hint: "Your comment" }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 8
                        Repeater {
                            model: root.chosenPhotos
                            Rectangle {
                                required property var modelData
                                required property int index
                                width: root.look.px(96); height: width
                                color: root.look.raised
                                Image { anchors.fill: parent; source: parent.modelData.src; fillMode: Image.PreserveAspectCrop; smooth: true; mipmap: true }
                                Link { anchors { right: parent.right; bottom: parent.bottom; margins: 4 } look: root.look; visible: root.postId === ""; text: "Remove"; style: Text.Outline; styleColor: root.look.slate; onPressed: { var i = parent.index; root.chosenPhotos = root.chosenPhotos.filter(function(p, j) { return j !== i }) } }
                            }
                        }
                    }
                    Action { objectName: "addPhoto"; look: root.look; label: "Add a photo"; enabledNow: root.chosenPhotos.length < 4 && root.postId === ""; onPressed: root.choosePhoto() }
                    Field { id: postName; objectName: "postName"; look: root.look; Layout.fillWidth: true; size: 17; hint: "Sign with your LNS name (optional)" }
                    Words { text: "Anyone can see it, with the account that posts it. Where and when a photo was taken is removed from it. You can change or remove your post, but a photo that was posted can't be erased from LEZ." }
                    Action {
                        objectName: "postButton"
                        look: root.look
                        strong: true
                        label: "Post it"
                        busyLabel: "Asking…"
                        working: root.postBusy
                        enabledNow: root.postId === "" && postText.room >= 0 && (postText.text.trim() !== "" || root.chosenPhotos.length > 0)
                        onPressed: root.sendPost()
                    }
                    StatusLine { objectName: "postStatus"; look: root.look; kind: root.postLine.kind; text: root.postLine.text; actionLabel: root.postLine.kind === "waiting" ? "Open Names Wallet" : ""; onAct: root.openWallet() }
                }

                // a photo on the map
                ColumnLayout {
                    visible: root.page === "shot" && root.shot !== null
                    Layout.fillWidth: true
                    spacing: 12
                    BackButton { look: root.look; label: "Back"; onPressed: root.page = "home" }
                    Image {
                        objectName: "shotPhoto"
                        visible: source != ""
                        source: root.shot ? root.shotPics[root.shot.file] || "" : ""
                        Layout.fillWidth: true
                        Layout.preferredHeight: Math.min(width * (implicitWidth > 0 ? implicitHeight / implicitWidth : 0.7), 460)
                        fillMode: Image.PreserveAspectFit
                        horizontalAlignment: Image.AlignLeft
                    }
                    Words { visible: root.shot !== null && !root.shotPics[root.shot.file] && root.shotLine.kind !== "problem"; text: "Getting the photo from LEZ…" }
                    Words { visible: text !== ""; color: root.look.ink; text: root.shot ? root.shot.caption : "" }
                    Words { text: root.shot ? "By " + root.shot.who + ", " + Logic.ago(root.shot.at, Date.now() / 1000) : "" }
                    Words { text: { if (!root.shot) return ""; var p = Logic.toLatLon(root.shot.x, root.shot.y); return Logic.facts({}, p)[0].v } }
                    Action { objectName: "removeShot"; look: root.look; visible: root.shot !== null && root.shot.mine; label: "Take it off the map"; busyLabel: "Asking…"; working: root.shotBusy; enabledNow: root.shotId === ""; onPressed: root.removeShot() }
                    StatusLine { look: root.look; kind: root.shotLine.kind; text: root.shotLine.text; actionLabel: root.shotLine.kind === "waiting" ? "Open Names Wallet" : ""; onAct: root.openWallet() }
                }

                // adding a photo to the map
                ColumnLayout {
                    visible: root.page === "newshot"
                    Layout.fillWidth: true
                    spacing: 12
                    BackButton { look: root.look; label: "Back"; onPressed: { surface.spot = null; root.page = "home" } }
                    Head { text: "Add a photo" }
                    Image {
                        visible: root.newShot !== null
                        source: root.newShot ? root.newShot.src : ""
                        Layout.fillWidth: true
                        Layout.preferredHeight: Math.min(width * (implicitWidth > 0 ? implicitHeight / implicitWidth : 0.7), 320)
                        fillMode: Image.PreserveAspectFit
                        horizontalAlignment: Image.AlignLeft
                    }
                    Action { objectName: "chooseShot"; look: root.look; strong: root.newShot === null; label: root.newShot === null ? "Choose a photo" : "Choose another photo"; enabledNow: root.shotId === "" && !root.shotBusy; onPressed: root.chooseShot() }
                    Words { objectName: "shotWhere"; visible: root.newShot !== null; text: root.newShot && root.newShot.found && !root.shotAt ? "The marker is where the camera says it was taken. Click the map to move it." : "Click the map to put the marker where it was taken." }
                    Field { id: shotCaption; objectName: "shotCaption"; look: root.look; visible: root.newShot !== null; Layout.fillWidth: true; size: 17; hint: "What it shows (optional)" }
                    Field { id: shotName; objectName: "shotName"; look: root.look; visible: root.newShot !== null; Layout.fillWidth: true; size: 17; hint: "Sign with your LNS name (optional)" }
                    Words { visible: root.newShot !== null; text: "Anyone can see the photo and this point, so don't use your home. Everything else the camera wrote in it is removed. You can take it off the map, but it can't be erased from LEZ." }
                    Action {
                        objectName: "sendShot"
                        look: root.look
                        visible: root.newShot !== null
                        strong: true
                        label: "Put it on the map"
                        busyLabel: "Asking…"
                        working: root.shotBusy
                        enabledNow: root.shotId === "" && shotCaption.text.length <= 140
                        onPressed: root.sendShot()
                    }
                    StatusLine { objectName: "shotStatus"; look: root.look; kind: root.shotLine.kind; text: root.shotLine.text; actionLabel: root.shotLine.kind === "waiting" ? "Open Names Wallet" : ""; onAct: root.openWallet() }
                }

                // dropping a name
                ColumnLayout {
                    visible: root.page === "drop"
                    Layout.fillWidth: true
                    spacing: 12
                    BackButton { look: root.look; label: "Back"; onPressed: { surface.spot = null; root.page = "home" } }
                    Head { text: "Drop a name" }
                    Words { text: "Click the map to move the marker to the right spot." }
                    Field { id: dropName; objectName: "dropName"; look: root.look; enabled: !root.dropping; opacity: enabled ? 1 : 0.6; Layout.fillWidth: true; size: 17; hint: "Your LNS name"; onAccepted: if (dropButton.live) root.drop() }
                    Field { id: dropTitle; objectName: "dropTitle"; look: root.look; enabled: !root.dropping; opacity: enabled ? 1 : 0.6; Layout.fillWidth: true; size: 17; hint: "What's here (optional)" }
                    Select { id: dropKind; objectName: "dropKind"; look: root.look; enabled: !root.dropping; opacity: enabled ? 1 : 0.6; name: "Kind of place"; placeholder: "Kind of place"; options: Logic.KINDS.map(function(k) { return { value: k, label: k.charAt(0).toUpperCase() + k.slice(1) } }); onPicked: function(v) { value = v } }
                    Words { text: "Everyone can see where a name is, so don't use your home. If the name is free, you register it for a year first: Names Wallet shows the price, then asks once more for its place." }
                    Action {
                        id: dropButton
                        objectName: "dropButton"
                        look: root.look
                        strong: true
                        label: Logic.nameIn(dropName.text) !== "" ? "Put " + Logic.nameIn(dropName.text) + " here" : "Put it here"
                        busyLabel: "Asking…"
                        working: root.dropBusy
                        enabledNow: Logic.nameIn(dropName.text) !== "" && root.requestId === ""
                        onPressed: root.drop()
                    }
                    StatusLine { objectName: "dropStatus"; look: root.look; kind: root.dropLine.kind; text: root.dropLine.text; actionLabel: root.dropNeedsWallet || root.dropLine.kind === "waiting" ? "Open Names Wallet" : ""; onAct: root.openWallet() }
                }

                // maps
                ColumnLayout {
                    visible: root.page === "maps"
                    Layout.fillWidth: true
                    spacing: 12
                    BackButton { look: root.look; label: "Back"; onPressed: root.page = "home" }
                    Head { text: "Maps" }
                    Words { text: "The World map finds names and streets on LEZ, and keeps what you have seen. The other maps are kept whole on this computer, and nobody sees where you look in them: LEZ is asked only when you look up a name, open a name or a photo, or put something on the map." }
                    Toggle {
                        objectName: "osmSwitch"
                        title: "Streets from OpenStreetMap"
                        words: on ? "On. Its server sees your IP address and the areas you look at." : "Off. You see only the streets shared on LEZ."
                        on: root.usesOsm
                        onFlip: root.useOsm(!root.usesOsm)
                    }
                    Toggle {
                        objectName: "englishSwitch"
                        title: "Names in English"
                        words: on ? "On. OpenStreetMap streets and places without an English name keep their local one." : "Off. Names on OpenStreetMap streets are as on the signs there."
                        on: !root.localNames
                        onFlip: root.useLocalNames(!root.localNames)
                    }
                    StatusLine { objectName: "jobStatus"; look: root.look; kind: Logic.jobLine(root.job).kind; text: Logic.jobLine(root.job).text; actionLabel: root.jobRuns ? "Stop" : ""; onAct: root.core("stop_job", [], function(j) { root.job = j }) }
                    StatusLine { look: root.look; kind: root.mapsLine.kind; text: root.mapsLine.text }
                    Repeater {
                        model: root.maps
                        RowLayout {
                            id: mapRow
                            required property var modelData
                            Layout.fillWidth: true
                            spacing: 8
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 0
                                Words { color: root.look.ink; font.pixelSize: root.look.px(17); font.weight: Font.Medium; text: mapRow.modelData.title }
                                Words { font.pixelSize: root.look.px(14); text: Logic.sizeText(mapRow.modelData) }
                            }
                            Link { look: root.look; visible: mapRow.modelData.here && mapRow.modelData.id !== "monaco" && mapRow.modelData.id !== "world"; text: "Remove"; onPressed: root.removeMap(mapRow.modelData.id) }
                            Action {
                                objectName: "map." + mapRow.modelData.id
                                look: root.look
                                small: true
                                enabledNow: mapRow.modelData.here ? mapRow.modelData.id !== root.mapId : !root.jobRuns
                                label: mapRow.modelData.here ? (mapRow.modelData.id === root.mapId ? "Open now" : "Open") : "Get"
                                onPressed: mapRow.modelData.here ? root.openMap(mapRow.modelData.id) : root.getMap(mapRow.modelData.id)
                            }
                        }
                    }
                    Action { look: root.look; label: "Add a map file"; enabledNow: !root.jobRuns; onPressed: root.addFile() }
                }
            }
        }
    }
}
