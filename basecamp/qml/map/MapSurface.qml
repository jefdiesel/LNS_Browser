// The map itself: tiles from logos_map_core, the words over them, the name pins, and moving about.
// Tiles are drawn on this computer; a coarser set sits under the sharp one so nothing is ever blank.
import QtQuick
import Logos.Theme
import "kit"
import "lib/logic.mjs" as Logic

Item {
    id: map
    objectName: "mapSurface"
    property Look look: Look {}
    property var ask: null              // function(method, args, done, failed)
    property string mapId: ""
    property var box: [0, 0, 1, 1]
    property var pins: []
    property string chosen: ""          // the pin shown in the panel
    property var spot: null             // a plain marker {x, y}: a search result, or where a name will go
    property bool placing: false        // a click moves the marker
    /// Some streets in view were shared by someone we don't know, and nobody checked them.
    property bool doubtful: false
    property double cx: 0
    property double cy: 0
    property double zoom: 14
    property int panelWidth: 0          // what the panel covers on the left
    readonly property double unit: Logic.unitAt(zoom)
    readonly property bool dark: Theme.isDark
    property var words: []
    property var pngs: ({})             // key -> data URL ("" = nothing there)
    property var pngOrder: []
    property var waiting: []            // tiles to ask for
    property int running: 0
    property int round: 0               // changes with the map or theme; late answers are dropped
    property var shownPins: []
    signal viewSettled(string view, double zoom)
    signal pinPressed(string name)
    property var photos: []             // photos on the map, and their pictures by hash
    property var pictures: ({})
    property string openPhoto: ""
    property var shownPhotos: []
    signal photoPressed(var photo)
    onPhotosChanged: placePins()
    onOpenPhotoChanged: placePins()
    signal spotPressed(var place)
    signal pointPressed(double x, double y)
    signal dropAsked(double x, double y)
    clip: true
    Component.onDestruction: { for (var i = 0; i < pngOrder.length; i++) forget(pngOrder[i]) }

    function sx(wx) { return (wx - cx) / unit + panelWidth + (width - panelWidth) / 2 }
    function sy(wy) { return (wy - cy) / unit + height / 2 }
    function wx(px) { return cx + (px - panelWidth - (width - panelWidth) / 2) * unit }
    function wy(py) { return cy + (py - height / 2) * unit }
    // The middle of the whole item, which the tiles must cover (the panel sits over its left side).
    function midX() { return wx(width / 2) }

    function show(id, b) {
        mapId = id
        box = b
        fit()
        restart()
    }
    function fit() {
        cx = (box[0] + box[2]) / 2
        cy = (box[1] + box[3]) / 2
        zoom = Logic.fitZoom(box, width - panelWidth, height) + 0.4
    }
    function goTo(x, y, z) {
        cx = x
        cy = y
        if (zoom < z || zoom > z + 3) zoom = z  // stay as near as you were, unless the place wouldn't fit
        moved()
    }
    function zoomAt(px, py, z) {
        z = Math.max(2, Math.min(Logic.MAX_ZOOM, z))
        var x = wx(px), y = wy(py)
        zoom = z
        cx += x - wx(px)
        cy += y - wy(py)
        moved()
    }
    // Basecamp's sandbox refuses data: pictures; its SandboxImages (0.4.1+) turns one into a URL that works.
    readonly property bool sandboxed: typeof SandboxImages !== "undefined" && SandboxImages !== null
    function picture(data) { return sandboxed ? String(SandboxImages.sourceFor(data) || "") : data }
    function shown(key) {
        for (var i = 0; i < tiles.count; i++) if (tiles.get(i).key === key) return true
        return false
    }
    /// Lets a tile's picture go. Plain sea is one picture for many tiles, so it stays while another uses it.
    function forget(key) {
        var url = pngs[key]
        delete pngs[key]
        if (!sandboxed || !url) return
        for (var k in pngs) if (pngs[k] === url) return
        SandboxImages.release(url)
    }
    function restart() {
        round++
        tiles.clear()
        for (var i = 0; i < pngOrder.length; i++) forget(pngOrder[i])
        pngs = ({})
        pngOrder = []
        waiting = []
        running = 0
        words = []
        moved()
    }
    function placePins() {
        // the flags with room to show; kept as they are when nothing changed, so none blinks
        var next = Logic.pinsInView(pins, chosen, midX(), cy, zoom, width, height)
        var same = next.length === shownPins.length
        for (var i = 0; same && i < next.length; i++) same = next[i] === shownPins[i]
        if (!same) shownPins = next
        var some = Logic.photosInView(photos, openPhoto, midX(), cy, zoom, width, height)
        same = some.length === shownPhotos.length
        for (i = 0; same && i < some.length; i++) same = some[i] === shownPhotos[i]
        if (!same) shownPhotos = some
    }
    onPinsChanged: placePins()
    onChosenChanged: placePins()
    /// New blocks arrived: draw again what may have changed, leaving what is on screen until then.
    function redraw() {
        round++
        running = 0
        var z = Math.max(0, Math.min(Logic.MAX_ZOOM, Math.round(zoom)))
        waiting = Logic.tilesIn(midX(), cy, zoom, width, height, z)
        for (var i = pngOrder.length - 1; i >= 0; i--) if (!shown(pngOrder[i])) { forget(pngOrder[i]); pngOrder.splice(i, 1) }
        again = {}
        for (i = 0; i < waiting.length; i++) again[waiting[i].key] = true
        pump()
        wordsLater.restart()
    }
    property var again: ({})
    function moved() {
        // stay by the map: its frame never leaves the view
        cx = Math.max(box[0], Math.min(box[2], cx))
        cy = Math.max(box[1], Math.min(box[3], cy))
        if (!settle.running) settle.start()
        wordsLater.restart()
        placePins()
    }
    function refresh() {
        if (mapId === "" || width < 10 || height < 10) return
        var z = Math.max(0, Math.min(Logic.MAX_ZOOM, Math.round(zoom)))
        var need = Logic.tilesIn(midX(), cy, zoom, width, height, Math.max(0, z - 3)).concat(Logic.tilesIn(midX(), cy, zoom, width, height, z))
        var keep = {}
        for (var i = 0; i < need.length; i++) keep[need[i].key] = true
        for (var k = tiles.count - 1; k >= 0; k--) {
            var old = tiles.get(k).key
            if (keep[old]) delete keep[old]
            else tiles.remove(k)
        }
        waiting = []
        for (i = 0; i < need.length; i++) {
            var t = need[i], png = pngs[t.key]
            if (keep[t.key]) tiles.append({ key: t.key, tz: t.z, tx: t.x, ty: t.y, png: png || "" })
            if (png === undefined || again[t.key]) waiting.push(t) // new blocks may still be on their way to it
        }
        pump()
    }
    function pump() {
        while (running < 4 && waiting.length > 0 && ask) {
            askTile(waiting.shift())
        }
    }
    function askTile(t) {
        var mine = round
        if (pngs[t.key] !== undefined && !again[t.key]) return
        delete again[t.key]
        running++
        ask("tile", [mapId, t.z, t.x, t.y, dark ? "1" : "0"], function(v) {
            if (mine !== map.round) return
            running--
            var png = v.png ? map.picture("data:image/png;base64," + v.png) : ""
            if (pngs[t.key] === undefined) pngOrder.push(t.key)
            else if (pngs[t.key] !== png) forget(t.key)
            pngs[t.key] = png
            for (var n = 0; n < 40 && pngOrder.length > 200; n++) {
                var first = pngOrder.shift()
                if (shown(first)) pngOrder.push(first)
                else forget(first)
            }
            for (var i = 0; i < tiles.count; i++)
                if (tiles.get(i).key === t.key) { tiles.setProperty(i, "png", png); break }
            pump()
        }, function() {
            if (mine !== map.round) return
            running--
            pump()
        })
    }
    function loadWords() {
        if (mapId === "" || !ask) return
        var mine = round, z = zoom
        var u = unit, x = midX()
        var view = [x - width / 2 * u, cy - height / 2 * u, x + width / 2 * u, cy + height / 2 * u].map(Math.round).join(",")
        viewSettled(view, z)
        ask("labels", [mapId, z.toFixed(2), view], function(v) {
            if (mine === map.round && Math.abs(z - map.zoom) < 0.3) words = v
        }, function() {})
    }
    onDarkChanged: if (mapId !== "") restart()
    onWidthChanged: moved()
    onHeightChanged: moved()

    Timer { id: settle; interval: 30; onTriggered: map.refresh() }
    Timer { id: wordsLater; interval: 140; onTriggered: map.loadWords() }
    ListModel { id: tiles }

    // sea round the world map; past the edge of the others nothing is known
    Rectangle { anchors.fill: parent; color: map.mapId === "world" ? (map.dark ? "#14303f" : "#a9d3e8") : (map.dark ? "#262a28" : "#dddbd5") }

    Repeater {
        model: tiles
        Image {
            required property int tz
            required property int tx
            required property int ty
            required property string png
            readonly property double side: Logic.WORLD / Math.pow(2, tz)
            x: Math.floor(map.sx(tx * side))
            y: Math.floor(map.sy(ty * side))
            // to the next tile's edge, so no seam shows between two
            width: Math.floor(map.sx((tx + 1) * side)) - x
            height: Math.floor(map.sy((ty + 1) * side)) - y
            z: tz
            source: png
            smooth: true
            mipmap: false
            fillMode: Image.Stretch
        }
    }

    MouseArea {
        id: hand
        anchors.fill: parent
        z: 30
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        hoverEnabled: false
        property double lastX: 0
        property double lastY: 0
        property bool dragged: false
        cursorShape: map.placing ? Qt.CrossCursor : pressed && dragged ? Qt.ClosedHandCursor : Qt.OpenHandCursor
        onPressed: function(m) { lastX = m.x; lastY = m.y; dragged = false; map.forceActiveFocus() }
        onPositionChanged: function(m) {
            if (!dragged && Math.abs(m.x - lastX) + Math.abs(m.y - lastY) < 5) return
            dragged = true
            map.cx -= (m.x - lastX) * map.unit
            map.cy -= (m.y - lastY) * map.unit
            lastX = m.x
            lastY = m.y
            map.moved()
        }
        onClicked: function(m) {
            if (dragged) return
            if (m.button === Qt.RightButton) map.dropAsked(map.wx(m.x), map.wy(m.y))
            else map.pointPressed(map.wx(m.x), map.wy(m.y))
        }
        onPressAndHold: function(m) { if (!dragged) { dragged = true; map.dropAsked(map.wx(m.x), map.wy(m.y)) } }
        onDoubleClicked: function(m) { if (!map.placing) map.zoomAt(m.x, m.y, map.zoom + 1) }
        onWheel: function(w) {
            var d = w.pixelDelta.y !== 0 ? w.pixelDelta.y / 120 : w.angleDelta.y / 240
            map.zoomAt(w.x, w.y, map.zoom + Math.max(-1, Math.min(1, d)))
        }
    }
    PinchHandler {
        target: null
        property double from: 0
        onActiveChanged: if (active) from = map.zoom
        onActiveScaleChanged: if (active) map.zoomAt(centroid.position.x, centroid.position.y, from + Math.log(activeScale) / Math.LN2)
    }

    Repeater {
        model: map.words
        Item {
            id: word
            required property var modelData
            readonly property bool street: modelData.k === "street"
            readonly property bool area: modelData.k === "place"
            // not written twice, nor under a name
            visible: street || !Logic.underPin(modelData, map.shownPins, map.unit)
            x: map.sx(modelData.x)
            y: map.sy(modelData.y)
            z: 31
            Rectangle {
                visible: !word.street && !word.area
                width: 8; height: 8; radius: 4
                x: -4; y: -4
                color: word.modelData.d === "station" ? (map.dark ? "#7fb2e6" : "#2f6fae") : (map.dark ? "#d9a35b" : "#a8641a")
                border.width: 1
                border.color: map.dark ? "#1d211f" : "#ffffff"
            }
            Text {
                id: wordText
                textFormat: Text.PlainText
                text: word.modelData.t
                x: -width / 2
                y: word.street || word.area ? -height / 2 : 6
                rotation: word.street ? word.modelData.a : 0
                color: map.dark ? (word.street ? "#c3c9c5" : "#f1efe8") : (word.street ? "#55514a" : "#2b2a26")
                style: Text.Outline
                styleColor: map.dark ? "#1d211f" : "#fbf9f4"
                font.family: map.look.sans
                font.pixelSize: map.look.px(word.area ? (word.modelData.r < 2 ? 18 : 15) : 12)
                font.weight: word.area ? Font.DemiBold : Font.Medium
                renderType: word.street ? Text.QtRendering : Text.NativeRendering
            }
            MouseArea {
                enabled: !word.street && !word.area && !map.placing
                visible: enabled
                x: wordText.x - 4
                y: -8
                width: wordText.width + 8
                height: wordText.height + 16
                cursorShape: Qt.PointingHandCursor
                onClicked: map.spotPressed(word.modelData)
                onWheel: function(w) { w.accepted = false }
            }
        }
    }

    // A plain marker: a place found, or where a name will go.
    Rectangle {
        visible: map.spot !== null
        x: map.spot ? map.sx(map.spot.x) - width / 2 : 0
        y: map.spot ? map.sy(map.spot.y) - height / 2 : 0
        z: 33
        width: 20; height: 20; radius: 10
        color: map.look.brass
        border.width: 4
        border.color: map.dark ? "#101211" : "#ffffff"
    }

    // Photos people took, each standing on its point. One from someone we don't know shows a camera until it is opened.
    Repeater {
        model: map.shownPhotos
        Item {
            id: shot
            required property var modelData
            readonly property string src: map.pictures[modelData.file] || ""
            readonly property bool lit: shotArea.containsMouse || map.openPhoto === modelData.file
            objectName: "photo." + modelData.file.slice(0, 8)
            x: map.sx(modelData.x)
            y: map.sy(modelData.y)
            z: lit ? 34 : 32
            Accessible.role: Accessible.Button
            Accessible.name: "Photo by " + modelData.who + (modelData.caption !== "" ? ": " + modelData.caption : "")
            Accessible.onPressAction: map.photoPressed(modelData)
            Rectangle { width: 10; height: 10; rotation: 45; x: -5; y: -11; color: frame.color }
            Rectangle {
                id: frame
                x: -22; y: -50
                width: 44; height: 44
                radius: 6
                color: shot.lit ? "#ffa24a" : "#ffffff"
                Image { anchors { fill: parent; margins: 3 } source: shot.src; fillMode: Image.PreserveAspectCrop; sourceSize: Qt.size(120, 120); visible: shot.src !== "" }
                Rectangle {
                    anchors { fill: parent; margins: 3 }
                    visible: shot.src === ""
                    radius: 4
                    color: "#3a3f3c"
                    Rectangle { anchors { centerIn: parent; verticalCenterOffset: 2 } width: 22; height: 15; radius: 3; color: "#ffffff" }
                    Rectangle { x: 14; y: 10; width: 9; height: 5; radius: 1; color: "#ffffff" }
                    Rectangle { anchors { centerIn: parent; verticalCenterOffset: 2 } width: 9; height: 9; radius: 5; color: "#3a3f3c" }
                }
            }
            MouseArea { id: shotArea; anchors.fill: frame; enabled: !map.placing; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: map.photoPressed(shot.modelData); onWheel: function(w) { w.accepted = false } }
        }
    }

    // Names: white like the map's own words, underlined because each opens. The pointer shows the LNS name.
    Repeater {
        model: map.shownPins
        Item {
            id: pin
            required property var modelData
            readonly property var at: modelData.x !== undefined ? modelData : Logic.toWorld(modelData.lat, modelData.lon)
            readonly property bool open: map.chosen === modelData.name
            readonly property bool area: Logic.pinIsArea(modelData)
            readonly property bool lit: pinArea.containsMouse || open
            objectName: "pin." + modelData.name
            x: map.sx(at.x)
            y: map.sy(at.y)
            z: pinArea.containsMouse ? 37 : open ? 36 : 35
            Accessible.role: Accessible.Link
            Accessible.name: Logic.pinText(modelData)
            Accessible.description: "lns://" + modelData.name
            Accessible.onPressAction: map.pinPressed(modelData.name)
            Rectangle {
                visible: !pin.area
                width: 10; height: 10; radius: 5
                x: -5; y: -5
                color: pin.lit ? "#F57A02" : map.dark ? "#ffffff" : "#2b2a26"
                border.width: 2
                border.color: map.dark ? "#1d211f" : "#ffffff"
            }
            Text {
                id: pinText
                textFormat: Text.PlainText
                text: Logic.pinText(pin.modelData)
                x: Math.round(-width / 2)
                y: pin.area ? Math.round(-height / 2) : 7
                color: pin.lit ? (map.dark ? "#ffa24a" : "#b65500") : map.dark ? "#ffffff" : "#1b1a17"
                style: Text.Outline
                styleColor: map.dark ? "#1d211f" : "#fbf9f4"
                font.family: map.look.sans
                font.pixelSize: map.look.px(Logic.pinSize(pin.modelData))
                font.weight: Font.Bold
                font.underline: true
                renderType: Text.NativeRendering
            }
            Rectangle {
                objectName: "pinName"
                visible: pin.lit && pinText.text !== pin.modelData.name
                x: Math.round(-width / 2)
                y: pinText.y + pinText.height + 3
                width: lnsText.implicitWidth + 16
                height: lnsText.implicitHeight + 8
                radius: 5
                color: map.dark ? "#1d211f" : "#ffffff"
                border.width: 1
                border.color: map.dark ? "#ffa24a" : "#b65500"
                Text { id: lnsText; anchors.centerIn: parent; textFormat: Text.PlainText; text: pin.modelData.name; color: map.dark ? "#ffffff" : "#1b1a17"; font.family: map.look.sans; font.pixelSize: map.look.px(13); font.weight: Font.DemiBold }
            }
            MouseArea {
                id: pinArea
                enabled: !map.placing
                x: pinText.x - 6
                y: pin.area ? pinText.y - 4 : -8
                width: pinText.width + 12
                height: pin.area ? pinText.height + 8 : pinText.height + 18
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: map.pinPressed(pin.modelData.name)
                onWheel: function(w) { w.accepted = false }
            }
        }
    }

    Column {
        anchors { right: parent.right; bottom: parent.bottom; margins: 16; bottomMargin: 40 }
        z: 50
        spacing: 8
        Repeater {
            model: [{ t: "+", d: 1, n: "Zoom in" }, { t: "–", d: -1, n: "Zoom out" }]
            Rectangle {
                id: zoomButton
                required property var modelData
                width: 44; height: 44; radius: 8
                color: zoomArea.containsMouse ? map.look.raised : map.look.card
                border.width: 1
                border.color: activeFocus ? map.look.brass : map.look.line
                activeFocusOnTab: true
                Accessible.role: Accessible.Button
                Accessible.name: modelData.n
                function go() { map.zoomAt(map.panelWidth + (map.width - map.panelWidth) / 2, map.height / 2, map.zoom + modelData.d) }
                Keys.onReturnPressed: go()
                Keys.onSpacePressed: go()
                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: zoomButton.modelData.t; color: map.look.ink; font.family: map.look.sans; font.pixelSize: map.look.px(24) }
                MouseArea { id: zoomArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: zoomButton.go() }
            }
        }
    }
    Rectangle {
        anchors { right: parent.right; bottom: parent.bottom }
        z: 50
        width: credit.implicitWidth + 16
        height: credit.implicitHeight + 8
        color: map.look.card
        opacity: 0.9
        Text { id: credit; anchors.centerIn: parent; textFormat: Text.PlainText; text: map.mapId === "world" && map.zoom < 9 ? "Natural Earth" : map.doubtful ? "Some streets here are not checked · © OpenStreetMap contributors" : "© OpenStreetMap contributors"; color: map.look.dim; font.family: map.look.sans; font.pixelSize: map.look.px(12) }
    }
    Keys.onPressed: function(e) {
        var step = 120 * unit
        if (e.key === Qt.Key_Left) cx -= step
        else if (e.key === Qt.Key_Right) cx += step
        else if (e.key === Qt.Key_Up) cy -= step
        else if (e.key === Qt.Key_Down) cy += step
        else if (e.key === Qt.Key_Plus || e.key === Qt.Key_Equal) zoom = Math.min(Logic.MAX_ZOOM, zoom + 1)
        else if (e.key === Qt.Key_Minus) zoom = Math.max(2, zoom - 1)
        else return
        e.accepted = true
        moved()
    }
}
