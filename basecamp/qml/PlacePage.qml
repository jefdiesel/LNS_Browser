import QtQuick
import QtQuick.Layouts
import "logic.mjs" as Logic

// A name with no site that Logos Map knows as a place. The same page for every such name, in two columns when wide
// (the card left: small map, title, quick facts; right: the photo large, then the text), else one. Plain text first
// (place()), then the map picture (place_map(), 0.1.4) and what people posted (posts(), place_photos()).
// Everything comes from logos_map_core as data. Text is plain text; pictures are PNG / JPEG data: URLs that the host
// turns into image://sandbox-media/ sources (Basecamp's sandboxed decoder) or leaves out. A photo from someone the
// map does not trust shows only after "Show the photo" is pressed.
// host: Main.qml (callMap, placeImageSource, releaseRasterImage, openMap). Without a host nothing is asked.
Rectangle {
    id: page
    objectName: "lnsb.place"

    property string name: ""
    property var host: null
    property real uiScale: 1.0
    property color ink: "#e8e2d4"
    property color dim: "#9a937f"
    property color card: "#1d1d26"
    property color line: "#33333f"
    property color raised: "#262631"
    property color brass: "#ffd25a"
    property color slate: "#121218"
    property color focusRing: "#ffffff"
    property string sans: "Avenir Next"

    // what the core said
    property var place: null
    property bool asked: false
    property var posts: []
    property var mapView: null
    property bool mapWaiting: false
    property var photos: []
    property string openMessage: ""
    property bool opening: false
    readonly property bool hasPlace: place !== null

    // photos by hash: "" not asked, "loading", "failed", or an image://sandbox-media/ source
    property var photoState: ({})
    property var revealed: ({})
    property int photoRev: 0
    property var photoQueue: []
    property bool photoBusy: false
    property var heldSources: []
    property int seq: 0
    property int mapTries: 0
    property int photoTries: 0

    color: slate

    function sPx(n) { return Math.round(n * (uiScale || 1)) }

    function hold(src) { if (src) { var a = heldSources.slice(); a.push(src); heldSources = a } }
    function picSource(dataUrl) {
        if (!host || !host.placeImageSource || !dataUrl) return ""
        var s = String(host.placeImageSource(dataUrl) || "")
        if (s.indexOf("image://sandbox-media/") !== 0) return ""
        hold(s)
        return s
    }

    function reset() {
        seq += 1
        mapTimer.stop(); photosTimer.stop()
        if (host && host.releaseRasterImage) for (var i = 0; i < heldSources.length; i++) host.releaseRasterImage(heldSources[i])
        heldSources = []
        place = null; asked = false; posts = []; mapView = null; mapWaiting = false; photos = []
        photoState = ({}); revealed = ({}); photoQueue = []; photoBusy = false; photoRev += 1
        openMessage = ""; opening = false; mapTries = 0; photoTries = 0
    }

    function lookUp() {
        reset()
        var n = Logic.sanitizeEntryName(name)
        if (!n || !host || !host.callMap) return
        var mine = seq
        host.callMap("place", [n], function(v) {
            if (mine !== seq) return
            asked = true
            var view = Logic.placeView(v)
            if (!view) return
            // the card's pictures are drawn now; posts, map and photos follow, each when it answers
            for (var i = 0; i < view.pics.length; i++) view.pics[i].source = picSource(view.pics[i].src)
            place = view
            askPosts(mine, n); askMap(mine, n); askPhotos(mine, n)
        }, function() { if (mine === seq) asked = true }, 8000)
    }

    function askPosts(mine, n) {
        host.callMap("posts", [n], function(v) {
            if (mine !== seq) return
            posts = Logic.placePostsView(v)
            for (var i = 0; i < posts.length; i++) for (var j = 0; j < posts[i].photos.length; j++) if (posts[i].trusted) wantPhoto(posts[i].photos[j])
        }, function() {}, 10000)
    }

    function askMap(mine, n) {
        host.callMap("place_map", [n], function(v) {
            if (mine !== seq) return
            if (Logic.placeBusy(v)) {
                mapWaiting = true
                mapTries += 1
                if (mapTries < 60) mapTimer.restart(); else mapWaiting = false
                return
            }
            mapWaiting = false
            var m = Logic.placeMapView(v)
            if (m) { m.source = picSource(m.src); if (m.source) mapView = m }
        }, function() { if (mine === seq) mapWaiting = false }, 10000) // a core before 0.1.4: no map picture
    }

    function askPhotos(mine, n) {
        host.callMap("place_photos", [n], function(v) {
            if (mine !== seq) return
            if (Logic.placeBusy(v)) { photoTries += 1; if (photoTries < 60) photosTimer.restart(); return }
            photos = Logic.placePhotosView(v)
            for (var i = 0; i < photos.length; i++) if (photos[i].trusted) wantPhoto(photos[i].file)
        }, function() {}, 10000)
    }

    // a cold Logos Map on a busy LEZ can take most of a minute to draw: asked once a second, up to a minute
    Timer { id: mapTimer; interval: 1000; onTriggered: { var n = Logic.sanitizeEntryName(page.name); if (n) page.askMap(page.seq, n) } }
    Timer { id: photosTimer; interval: 1000; onTriggered: { var n = Logic.sanitizeEntryName(page.name); if (n) page.askPhotos(page.seq, n) } }

    function photoUrl(h) { photoRev; var s = photoState[h]; return (s && s !== "loading" && s !== "failed") ? s : "" }
    function photoStatus(h) { photoRev; return photoState[h] || "" }
    function isRevealed(h) { photoRev; return revealed[h] === true }

    function wantPhoto(h) {
        if (photoState[h]) return
        photoState[h] = "loading"; photoRev += 1
        var q = photoQueue.slice(); q.push(h); photoQueue = q
        pumpPhotos()
    }
    function reveal(h) { revealed[h] = true; photoRev += 1; wantPhoto(h) }
    // one photo at a time: the core redraws each as a small JPEG
    function pumpPhotos() {
        if (photoBusy || photoQueue.length === 0 || !host || !host.callMap) return
        var h = photoQueue[0], mine = seq
        photoQueue = photoQueue.slice(1)
        photoBusy = true
        host.callMap("post_photo", [h], function(v) {
            if (mine !== seq) return
            var s = picSource(Logic.placePhotoSrc(v))
            photoState[h] = s || "failed"; photoRev += 1; photoBusy = false; pumpPhotos()
        }, function() {
            if (mine !== seq) return
            photoState[h] = "failed"; photoRev += 1; photoBusy = false; pumpPhotos()
        }, 15000)
    }

    function openMap(params) {
        if (!params || !host || !host.openMap || opening) return
        opening = true
        openMessage = "Opening Logos Map…"
        var mine = seq
        host.openMap(params, function(r) {
            if (mine !== seq) return
            opening = false
            openMessage = r.message
        })
    }

    onNameChanged: lookUp()
    onHostChanged: lookUp()
    Component.onDestruction: reset()

    // Two columns from 800 px: the card (small map, title, the button, quick facts) left, the photo and text right.
    // Narrower: one column, the card first.
    readonly property bool twoColumns: body.twoCol
    readonly property var cardPics: Logic.placeCardPics(place ? place.pics : [])

    Flickable {
        id: scroller
        anchors.fill: parent
        anchors.leftMargin: page.sPx(32)
        anchors.rightMargin: page.sPx(24)
        contentWidth: width
        contentHeight: body.height + page.sPx(48)
        clip: true
        visible: page.hasPlace
        boundsBehavior: Flickable.StopAtBounds

        Item {
            id: body
            y: page.sPx(24)
            width: scroller.width
            readonly property bool twoCol: width >= page.sPx(800)
            readonly property real gap: page.sPx(28)
            readonly property real pad: page.sPx(16)
            readonly property real cardW: twoCol ? page.sPx(340) : Math.min(width, page.sPx(760))
            height: twoCol ? Math.max(cardBox.height, right.implicitHeight) : cardBox.height + gap + right.implicitHeight

            // ---- the card ----
            Rectangle {
                id: cardBox
                objectName: "lnsb.place.card"
                width: body.cardW
                height: left.implicitHeight + 2 * body.pad
                radius: page.sPx(12)
                color: page.card
                border.color: page.line

                ColumnLayout {
                    id: left
                    x: body.pad; y: body.pad
                    width: parent.width - 2 * body.pad
                    spacing: page.sPx(12)

                    // the map around it, small, on top of the card: the pin is drawn in; the names are written over it here
                    Rectangle {
                        objectName: "lnsb.place.mapWait"
                        visible: page.mapWaiting && page.mapView === null
                        Layout.fillWidth: true
                        Layout.preferredHeight: Math.round(width * 9 / 16)
                        radius: page.sPx(10)
                        color: page.raised
                        border.color: page.line
                        Text {
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Drawing the map…"
                            color: page.dim
                            font.family: page.sans; font.pixelSize: page.sPx(13)
                        }
                    }
                    Item {
                        id: mapBox
                        objectName: "lnsb.place.map"
                        visible: page.mapView !== null
                        Layout.fillWidth: true
                        Layout.preferredHeight: page.mapView ? Math.round(width * page.mapView.height / page.mapView.width) : 0
                        clip: true
                        readonly property int wordPx: page.sPx(11)
                        Accessible.role: Accessible.Button
                        Accessible.name: "Map of " + (page.place ? page.place.title : "") + ". Opens Logos Map."
                        Image {
                            anchors.fill: parent
                            source: page.mapView ? page.mapView.source : ""
                            fillMode: Image.PreserveAspectFit
                            asynchronous: true
                            cache: false
                            sourceSize.width: page.mapView ? page.mapView.width : 0
                        }
                        Repeater {
                            // only the place names that fit this small picture without touching each other or the pin
                            model: page.mapView ? Logic.placeMapWords(page.mapView, mapBox.width, mapBox.height, mapBox.wordPx) : []
                            delegate: Text {
                                required property var modelData
                                textFormat: Text.PlainText
                                text: modelData.t
                                x: Math.round(modelData.x * mapBox.width - width / 2)
                                y: Math.round(modelData.y * mapBox.height - height / 2)
                                rotation: modelData.a
                                color: modelData.k === "street" ? "#3a3a3a" : "#1a1a1a"
                                style: Text.Outline
                                styleColor: "#ffffff"
                                font.family: page.sans
                                font.pixelSize: mapBox.wordPx
                                font.bold: true
                                Accessible.ignored: true
                            }
                        }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: openBtn.press() }
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: page.sPx(10)
                        Text {
                            objectName: "lnsb.place.title"
                            Layout.fillWidth: true
                            textFormat: Text.PlainText
                            wrapMode: Text.Wrap
                            text: page.place ? page.place.title : ""
                            color: page.ink
                            font.family: page.sans; font.pixelSize: page.sPx(26); font.bold: true
                            Accessible.role: Accessible.Heading
                            Accessible.name: text
                        }
                        Image {
                            id: flagImg
                            objectName: "lnsb.place.flag"
                            visible: page.cardPics.flag !== null
                            Layout.alignment: Qt.AlignTop
                            Layout.topMargin: page.sPx(5)
                            Layout.preferredHeight: page.sPx(22)
                            Layout.preferredWidth: implicitHeight > 0 ? Math.min(page.sPx(44), Math.round(implicitWidth * page.sPx(22) / implicitHeight)) : page.sPx(33)
                            source: page.cardPics.flag ? page.cardPics.flag.source : ""
                            fillMode: Image.PreserveAspectFit
                            asynchronous: true
                            cache: false
                            Accessible.role: Accessible.Graphic
                            Accessible.name: page.cardPics.flag ? "Flag" + (page.cardPics.flag.credit ? ", " + page.cardPics.flag.credit : "") : ""
                        }
                    }
                    Text {
                        objectName: "lnsb.place.kind"
                        Layout.fillWidth: true
                        Layout.topMargin: -page.sPx(6)
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        text: page.place ? page.place.kindLabel + " · on Logos Map" : ""
                        color: page.dim
                        font.family: page.sans; font.pixelSize: page.sPx(13)
                    }

                    Rectangle {
                        id: openBtn
                        objectName: "lnsb.place.open"
                        implicitWidth: openTxt.implicitWidth + page.sPx(28)
                        implicitHeight: page.sPx(36)
                        radius: page.sPx(8)
                        color: page.opening ? page.raised : page.brass
                        border.width: activeFocus ? 2 : 0
                        border.color: page.focusRing
                        activeFocusOnTab: true
                        function press() { if (page.place) page.openMap(Logic.mapOpenParams(page.place.name || page.name)) }
                        Keys.onReturnPressed: press()
                        Keys.onEnterPressed: press()
                        Keys.onSpacePressed: press()
                        Accessible.role: Accessible.Button
                        Accessible.name: openTxt.text
                        Accessible.focusable: true
                        Accessible.onPressAction: press()
                        Text {
                            id: openTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: page.opening ? "Opening Logos Map…" : "Open in Logos Map"
                            color: page.opening ? page.dim : page.slate
                            font.family: page.sans; font.pixelSize: page.sPx(14); font.bold: true
                        }
                        MouseArea { anchors.fill: parent; enabled: !page.opening; cursorShape: Qt.PointingHandCursor; onClicked: openBtn.press() }
                    }
                    Text {
                        objectName: "lnsb.place.openMessage"
                        Layout.fillWidth: true
                        Layout.topMargin: -page.sPx(4)
                        visible: page.openMessage !== "" && !page.opening
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        text: page.openMessage
                        color: page.dim
                        font.family: page.sans; font.pixelSize: page.sPx(13)
                    }

                    // quick facts: each label small and dim, its value underneath
                    ColumnLayout {
                        objectName: "lnsb.place.facts"
                        readonly property var rows: Logic.placeQuickFacts(page.place)
                        visible: rows.length > 0
                        Layout.fillWidth: true
                        Layout.topMargin: page.sPx(4)
                        spacing: page.sPx(10)
                        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: page.line }
                        Text {
                            textFormat: Text.PlainText
                            text: "Quick facts"
                            color: page.ink
                            font.family: page.sans; font.pixelSize: page.sPx(15); font.bold: true
                            Accessible.role: Accessible.Heading
                            Accessible.name: text
                        }
                        Repeater {
                            model: parent.rows
                            delegate: ColumnLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                spacing: page.sPx(2)
                                Text {
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.Wrap
                                    text: modelData.label
                                    color: page.dim
                                    font.family: page.sans; font.pixelSize: page.sPx(11)
                                }
                                Text {
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.Wrap
                                    text: modelData.value
                                    color: page.ink
                                    font.family: page.sans; font.pixelSize: page.sPx(14)
                                }
                            }
                        }
                    }

                    // the card's other pictures (a seal, a second photo); their credits are at the bottom of the page
                    Flow {
                        objectName: "lnsb.place.pics"
                        visible: page.cardPics.more.length > 0
                        Layout.fillWidth: true
                        spacing: page.sPx(10)
                        Repeater {
                            model: page.cardPics.more
                            delegate: Image {
                                required property var modelData
                                source: modelData.source
                                height: page.sPx(72)
                                width: implicitHeight > 0 ? Math.min(left.width, Math.round(implicitWidth * height / implicitHeight)) : page.sPx(96)
                                fillMode: Image.PreserveAspectFit
                                asynchronous: true
                                cache: false
                                Accessible.role: Accessible.Graphic
                                Accessible.name: modelData.role + (modelData.credit ? ", " + modelData.credit : "")
                            }
                        }
                    }
                }
            }

            // ---- the rest: the photo, text, sections, posts, photos, credits ----
            ColumnLayout {
                id: right
                objectName: "lnsb.place.body"
                x: body.twoCol ? body.cardW + body.gap : 0
                y: body.twoCol ? 0 : cardBox.height + body.gap
                width: body.twoCol ? Math.max(0, Math.min(body.width - x, page.sPx(720))) : body.cardW
                spacing: page.sPx(14)

                // the place's photo, large, above the text (none: the text starts at the top)
                Image {
                    id: heroPhoto
                    objectName: "lnsb.place.hero"
                    visible: page.cardPics.photo !== null
                    Layout.fillWidth: true
                    Layout.preferredHeight: visible ? Math.round(width * 9 / 16) : 0
                    source: page.cardPics.photo ? page.cardPics.photo.source : ""
                    fillMode: Image.PreserveAspectCrop
                    clip: true
                    asynchronous: true
                    cache: false
                    Accessible.role: Accessible.Graphic
                    Accessible.name: page.cardPics.photo ? "Photo" + (page.cardPics.photo.credit ? ", " + page.cardPics.photo.credit : "") : ""
                }

                Text {
                    objectName: "lnsb.place.text"
                    visible: text !== ""
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                    text: page.place ? page.place.text : ""
                    color: page.ink
                    lineHeight: 1.3
                    font.family: page.sans; font.pixelSize: page.sPx(15)
                }

                Repeater {
                    model: page.place ? page.place.sections : []
                    delegate: ColumnLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.topMargin: page.sPx(4)
                        spacing: page.sPx(6)
                        Text {
                            Layout.fillWidth: true
                            textFormat: Text.PlainText
                            wrapMode: Text.Wrap
                            text: modelData.title
                            color: page.ink
                            font.family: page.sans; font.pixelSize: page.sPx(18); font.bold: true
                            Accessible.role: Accessible.Heading
                            Accessible.name: text
                        }
                        Text {
                            Layout.fillWidth: true
                            textFormat: Text.PlainText
                            wrapMode: Text.Wrap
                            text: modelData.text
                            color: page.ink
                            lineHeight: 1.3
                            font.family: page.sans; font.pixelSize: page.sPx(15)
                        }
                    }
                }

                // what people wrote about it, newest first
                Text {
                    visible: page.posts.length > 0
                    Layout.topMargin: page.sPx(8)
                    textFormat: Text.PlainText
                    text: "Posts"
                    color: page.ink
                    font.family: page.sans; font.pixelSize: page.sPx(18); font.bold: true
                    Accessible.role: Accessible.Heading
                    Accessible.name: text
                }
                Repeater {
                    model: page.posts
                    delegate: Rectangle {
                        id: postBox
                        required property var modelData
                        required property int index
                        objectName: "lnsb.place.post." + index
                        Layout.fillWidth: true
                        implicitHeight: postCol.implicitHeight + page.sPx(20)
                        radius: page.sPx(10)
                        color: page.card
                        border.color: page.line
                        ColumnLayout {
                            id: postCol
                            x: page.sPx(12); y: page.sPx(10)
                            width: parent.width - page.sPx(24)
                            spacing: page.sPx(6)
                            Text {
                                textFormat: Text.PlainText
                                text: modelData.who + (modelData.when ? " · " + modelData.when : "")
                                color: page.dim
                                font.family: page.sans; font.pixelSize: page.sPx(12)
                            }
                            Text {
                                visible: modelData.text !== ""
                                Layout.fillWidth: true
                                textFormat: Text.PlainText
                                wrapMode: Text.Wrap
                                text: modelData.text
                                color: page.ink
                                font.family: page.sans; font.pixelSize: page.sPx(14)
                            }
                            Flow {
                                visible: modelData.photos.length > 0
                                Layout.fillWidth: true
                                spacing: page.sPx(10)
                                Repeater {
                                    model: modelData.photos
                                    delegate: PlacePhotoTile {
                                        required property var modelData
                                        pageItem: page
                                        hash: modelData
                                        trusted: postBox.modelData.trusted
                                    }
                                }
                            }
                        }
                    }
                }

                // photos pinned near it
                Text {
                    visible: page.photos.length > 0
                    Layout.topMargin: page.sPx(8)
                    textFormat: Text.PlainText
                    text: "Photos near here"
                    color: page.ink
                    font.family: page.sans; font.pixelSize: page.sPx(18); font.bold: true
                    Accessible.role: Accessible.Heading
                    Accessible.name: text
                }
                Flow {
                    objectName: "lnsb.place.photos"
                    visible: page.photos.length > 0
                    Layout.fillWidth: true
                    spacing: page.sPx(12)
                    Repeater {
                        model: page.photos
                        delegate: Column {
                            required property var modelData
                            spacing: page.sPx(4)
                            PlacePhotoTile { pageItem: page; hash: modelData.file; trusted: modelData.trusted }
                            Text {
                                width: page.sPx(200)
                                textFormat: Text.PlainText
                                wrapMode: Text.Wrap
                                maximumLineCount: 3
                                elide: Text.ElideRight
                                text: (modelData.caption ? modelData.caption + "\n" : "") + modelData.who + (modelData.when ? " · " + modelData.when : "")
                                color: page.dim
                                font.family: page.sans; font.pixelSize: page.sPx(11)
                            }
                        }
                    }
                }

                // who made the map and the pictures, where the text and facts come from
                Rectangle { Layout.fillWidth: true; Layout.topMargin: page.sPx(8); implicitHeight: 1; color: page.line }
                Text {
                    objectName: "lnsb.place.credits"
                    readonly property var lines: Logic.placeCreditLines(page.place ? page.place.pics : [], page.mapView)
                    visible: lines.length > 0
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                    text: lines.join("\n")
                    color: page.dim
                    font.family: page.sans; font.pixelSize: page.sPx(11)
                }
                Text {
                    objectName: "lnsb.place.source"
                    visible: text !== ""
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    wrapMode: Text.WrapAnywhere
                    text: page.place ? page.place.sourceText : ""
                    color: page.dim
                    font.family: page.sans; font.pixelSize: page.sPx(11)
                }
                Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                    text: "This name has no site. What is shown here comes from Logos Map."
                    color: page.dim
                    font.family: page.sans; font.pixelSize: page.sPx(12)
                }
            }
        }
    }
}
