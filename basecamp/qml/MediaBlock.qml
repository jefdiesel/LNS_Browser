import QtQuick
import QtQuick.Layouts
import "logic.mjs" as Logic

// Card for `<video>` and `<audio>` (LNS Static Profile). The browser has no player of its own:
// Play fetches the whole same-site file, checks its SHA-256 against the site's record, and opens
// the checked copy in the computer's default player. Nothing starts by itself (`autoplay` is
// ignored), nothing from another site is fetched, and the card has no animations.
Rectangle {
    id: mediaCard

    property var node: null
    property var pageController: null
    property real resolvedBoxW: 560
    property real zoom: 1.0
    property real textZoom: 1.0
    property bool isDark: true
    property color focusRingColor: "#ffd166"
    property color focusRingHaloColor: "#0f172a"
    property string sansFont: "Avenir Next"
    property string monoFont: "Menlo"

    readonly property bool isAudio: Boolean(node && String(node.tag || "").toLowerCase() === "audio")
    readonly property string kindWord: isAudio ? "audio" : "video"
    readonly property string srcPath: (node && node.src_path) ? String(node.src_path) : ""
    readonly property var captionTrack: node ? Logic.selectDefaultCaptionTrack(node.media_tracks) : null
    readonly property string trackPath: captionTrack ? String(captionTrack.src_path || "") : ""
    readonly property string posterUrl: (!isAudio && node && node.poster_file_url && String(node.poster_file_url).indexOf("file://") === 0)
        ? String(node.poster_file_url)
        : ""
    property string posterSource: ""
    property string posterUnavailableReason: ""
    property int posterReqGen: 0
    property bool posterAlive: true
    property bool posterReadyInit: false

    function releasePosterSource() {
        var prev = posterSource
        posterSource = ""
        if (prev !== "" && pageController && pageController.releaseRasterImage) {
            pageController.releaseRasterImage(prev)
        }
    }

    function handlePosterDecodeError() {
        releasePosterSource()
        posterUnavailableReason = "image could not be displayed"
    }

    function refreshPosterSource() {
        posterReqGen += 1
        var gen = posterReqGen
        releasePosterSource()
        posterUnavailableReason = ""
        if (posterUrl === "") return
        var ctrl = pageController
        if (!ctrl || !ctrl.resolveRasterImage) {
            var plan = Logic.decideRasterImagePlan(posterUrl, false)
            if (plan.mode === "direct") posterSource = plan.source
            return
        }
        ctrl.resolveRasterImage(posterUrl, function(res) {
            if (!posterAlive || gen !== posterReqGen) {
                if (res && res.ok && res.source && ctrl && ctrl.releaseRasterImage) {
                    ctrl.releaseRasterImage(res.source)
                }
                return
            }
            if (res && res.ok && res.source) {
                posterSource = res.source
                posterUnavailableReason = ""
            } else {
                posterSource = ""
                posterUnavailableReason = (res && res.reason) ? String(res.reason) : "image unavailable"
            }
        })
    }

    onPosterUrlChanged: if (posterReadyInit) refreshPosterSource()
    Component.onCompleted: {
        posterReadyInit = true
        refreshPosterSource()
    }
    Component.onDestruction: {
        posterAlive = false
        posterReqGen += 1
        releasePosterSource()
    }
    readonly property int maxMediaMb: pageController ? Logic.clampMaxMediaMb(pageController.maxMediaMb) : Logic.DEFAULT_MAX_MEDIA_MB
    readonly property var mediaState: (pageController && pageController.mediaStateMap && srcPath && Object.prototype.hasOwnProperty.call(pageController.mediaStateMap, srcPath))
        ? pageController.mediaStateMap[srcPath]
        : null
    readonly property double nowMs: (pageController && pageController.fetchClock > 0) ? pageController.fetchClock : Date.now()
    readonly property var meta: Logic.formatMediaPlaceholderA11y(node, mediaState, maxMediaMb, nowMs)
    readonly property bool busy: meta.status === "loading" || meta.status === "opening"
    readonly property bool alertState: meta.blocked || meta.overCap || meta.status === "error"

    readonly property color cardSurface: pageController ? pageController.chromeCard : (isDark ? "#171f2d" : "#f8fafc")
    readonly property color cardLine: pageController ? pageController.chromeLine : (isDark ? "#2b364a" : "#cbd5e1")
    readonly property color cardInk: pageController ? pageController.fallbackFg : (isDark ? "#f1f5f9" : "#0f172a")
    readonly property color cardDim: pageController ? pageController.chromeDim : (isDark ? "#94a3b8" : "#475569")
    readonly property color cardAccent: pageController ? pageController.chromeBrass : "#e5a93b"
    readonly property color alertInk: isDark ? "#fca5a5" : "#b91c1c"
    readonly property real aspectRatio: {
        var nw = node && Number(node.natural_width) > 0 ? Number(node.natural_width) : 0
        var nh = node && Number(node.natural_height) > 0 ? Number(node.natural_height) : 0
        if (nw > 0 && nh > 0) return Math.max(0.3, Math.min(3.0, nw / nh))
        return 16 / 9
    }

    width: resolvedBoxW
    implicitHeight: cardCol.implicitHeight
    height: implicitHeight
    radius: Math.round(10 * zoom)
    color: cardSurface
    border.width: 1
    border.color: alertState ? alertInk : cardLine
    clip: true

    Accessible.role: Accessible.Grouping
    Accessible.name: (isAudio ? "Audio: " : "Video: ") + meta.label
    Accessible.description: meta.statusDescription

    function requestPlay() {
        if (!meta.canPlay || busy || !srcPath) return
        if (pageController && pageController.requestMediaPlay) {
            pageController.requestMediaPlay(srcPath, kindWord, trackPath,
                node && Number(node.file_size) > 0 ? Number(node.file_size) : 0)
        }
    }

    function requestCancel() {
        if (srcPath && pageController && pageController.requestMediaCancel) pageController.requestMediaCancel(srcPath)
    }

    function requestCaptions() {
        if (!trackPath || meta.blocked) return
        if (pageController && pageController.requestMediaCaptions) {
            pageController.requestMediaCaptions(trackPath, captionTrack ? String(captionTrack.label || captionTrack.srclang || "") : "", meta.label)
        }
    }

    Column {
        id: cardCol
        width: parent.width
        spacing: 0

        // Poster (same-site, checked like every image). Pressing it is the same as Play.
        Rectangle {
            id: posterBox
            visible: mediaCard.posterUrl !== ""
            width: parent.width
            height: visible ? Math.round(Math.min(width / mediaCard.aspectRatio, 360 * mediaCard.zoom)) : 0
            color: mediaCard.isDark ? "#0b1120" : "#e2e8f0"
            clip: true
            Accessible.ignored: true

            Loader {
                id: posterImgLoader
                anchors.fill: parent
                active: mediaCard.posterSource !== ""
                sourceComponent: Image {
                    source: mediaCard.posterSource
                    fillMode: Image.PreserveAspectFit
                    asynchronous: true
                    sourceSize.width: Math.min(1280, Math.max(320, Math.round(posterBox.width * 2)))
                    Accessible.ignored: true
                    onStatusChanged: {
                        if (status === Image.Error) mediaCard.handlePosterDecodeError()
                    }
                }
            }
            Text {
                visible: mediaCard.posterUnavailableReason !== "" && (posterImgLoader.item === null || posterImgLoader.item.status !== Image.Ready)
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottom: parent.bottom
                anchors.bottomMargin: Math.round(8 * mediaCard.zoom)
                width: Math.max(0, parent.width - 24)
                horizontalAlignment: Text.AlignHCenter
                textFormat: Text.PlainText
                wrapMode: Text.WordWrap
                maximumLineCount: 2
                elide: Text.ElideRight
                text: Logic.formatImagePlaceholderText(mediaCard.meta.label, mediaCard.posterUnavailableReason)
                color: mediaCard.cardDim
                font.pixelSize: Math.max(10, Math.round(11 * mediaCard.textZoom))
                Accessible.ignored: true
            }
            Rectangle {
                anchors.centerIn: parent
                visible: mediaCard.meta.canPlay
                width: Math.round(56 * mediaCard.zoom)
                height: width
                radius: width / 2
                color: "#cc0f172a"
                border.width: 2
                border.color: mediaCard.cardAccent
                Accessible.ignored: true
                Text {
                    anchors.centerIn: parent
                    anchors.horizontalCenterOffset: Math.round(2 * mediaCard.zoom)
                    textFormat: Text.PlainText
                    text: mediaCard.busy ? "…" : "▶"
                    color: "#ffffff"
                    font.pixelSize: Math.max(16, Math.round(22 * mediaCard.zoom))
                    Accessible.ignored: true
                }
            }
            MouseArea {
                anchors.fill: parent
                enabled: mediaCard.meta.canPlay && !mediaCard.busy
                cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
                onClicked: mediaCard.requestPlay()
            }
        }

        Item {
            width: parent.width
            implicitHeight: infoCol.implicitHeight + Math.round(24 * mediaCard.zoom)
            height: implicitHeight

            Column {
                id: infoCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: Math.round(12 * mediaCard.zoom)
                spacing: Math.round(6 * mediaCard.zoom)

                RowLayout {
                    width: parent.width
                    spacing: Math.round(8 * mediaCard.zoom)

                    Rectangle {
                        implicitWidth: badgeTxt.implicitWidth + Math.round(12 * mediaCard.zoom)
                        implicitHeight: Math.round(20 * mediaCard.zoom)
                        radius: Math.round(4 * mediaCard.zoom)
                        color: mediaCard.isDark ? "#0f172a" : "#e2e8f0"
                        Accessible.ignored: true
                        Text {
                            id: badgeTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: mediaCard.isAudio ? "AUDIO" : "VIDEO"
                            color: mediaCard.isDark ? mediaCard.cardAccent : "#7c4a03"
                            font.family: mediaCard.monoFont
                            font.pixelSize: Math.max(10, Math.round(10 * mediaCard.textZoom))
                            font.bold: true
                            Accessible.ignored: true
                        }
                    }
                    Text {
                        id: titleTxt
                        Layout.fillWidth: true
                        textFormat: Text.PlainText
                        text: mediaCard.meta.label
                        color: mediaCard.cardInk
                        font.family: mediaCard.sansFont
                        font.pixelSize: Math.max(12, Math.round(15 * mediaCard.textZoom))
                        font.bold: true
                        elide: Text.ElideRight
                        Accessible.ignored: true
                    }
                }

                // Duration (once known), file size (or the limit when the site does not say)
                Text {
                    id: factsTxt
                    visible: text !== ""
                    width: parent.width
                    textFormat: Text.PlainText
                    wrapMode: Text.WordWrap
                    text: mediaCard.meta.factsText
                    color: mediaCard.meta.overCap ? mediaCard.alertInk : mediaCard.cardDim
                    font.family: mediaCard.sansFont
                    font.pixelSize: Math.max(11, Math.round(12 * mediaCard.textZoom))
                    Accessible.role: Accessible.StaticText
                    Accessible.name: text
                }

                Text {
                    id: statusTxt
                    width: parent.width
                    textFormat: Text.PlainText
                    wrapMode: Text.WordWrap
                    text: mediaCard.meta.statusDescription
                    color: mediaCard.alertState ? mediaCard.alertInk : mediaCard.cardInk
                    font.family: mediaCard.sansFont
                    font.pixelSize: Math.max(11, Math.round(13 * mediaCard.textZoom))
                    Accessible.role: mediaCard.alertState ? Accessible.AlertMessage : Accessible.StaticText
                    Accessible.name: text
                }

                // 0.4.13: real download progress (bytes from Storage). No animation: it just moves
                // as bytes arrive. Ink on the card line color, so it keeps 3:1 against the card.
                Rectangle {
                    id: progressTrack
                    visible: mediaCard.meta.progress >= 0
                    width: parent.width
                    height: visible ? Math.round(6 * mediaCard.zoom) : 0
                    radius: height / 2
                    color: mediaCard.cardLine
                    Accessible.role: Accessible.ProgressBar
                    Accessible.name: "Download progress for " + mediaCard.meta.label
                    Accessible.description: mediaCard.meta.statusDescription
                    property real value: Math.max(0, mediaCard.meta.progress) * 100
                    property real minimumValue: 0
                    property real maximumValue: 100
                    Rectangle {
                        width: Math.round(parent.width * Math.max(0, Math.min(1, mediaCard.meta.progress)))
                        height: parent.height
                        radius: parent.radius
                        color: mediaCard.cardInk
                        Accessible.ignored: true
                    }
                }

                RowLayout {
                    width: parent.width
                    spacing: Math.round(8 * mediaCard.zoom)

                    Rectangle {
                        id: playBtn
                        visible: !mediaCard.meta.blocked && !mediaCard.meta.overCap
                        implicitWidth: playBtnTxt.implicitWidth + Math.round(22 * mediaCard.zoom)
                        implicitHeight: Math.round(32 * mediaCard.zoom)
                        radius: Math.round(7 * mediaCard.zoom)
                        color: mediaCard.busy ? mediaCard.cardLine : mediaCard.cardAccent
                        activeFocusOnTab: visible
                        onActiveFocusChanged: if (activeFocus && mediaCard.pageController && mediaCard.pageController.ensureItemVisible) mediaCard.pageController.ensureItemVisible(playBtn)
                        Keys.onReturnPressed: function(event) { mediaCard.requestPlay(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { mediaCard.requestPlay(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { mediaCard.requestPlay(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: mediaCard.meta.playButtonName
                        Accessible.description: mediaCard.meta.statusDescription
                        Accessible.focusable: visible
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: mediaCard.requestPlay()

                        Text {
                            id: playBtnTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: mediaCard.meta.playButtonText
                            color: mediaCard.busy ? mediaCard.cardInk : "#0f172a"
                            font.family: mediaCard.sansFont
                            font.pixelSize: Math.max(11, Math.round(13 * mediaCard.textZoom))
                            font.bold: true
                            Accessible.ignored: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            enabled: !mediaCard.busy
                            cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
                            onClicked: mediaCard.requestPlay()
                        }
                        Rectangle {
                            visible: playBtn.activeFocus
                            anchors.fill: parent
                            anchors.margins: -3
                            radius: playBtn.radius + 3
                            color: "transparent"
                            border.width: 2
                            border.color: mediaCard.focusRingColor
                            Accessible.ignored: true
                            Rectangle {
                                anchors.fill: parent
                                anchors.margins: 2
                                radius: playBtn.radius + 1
                                color: "transparent"
                                border.width: 1
                                border.color: mediaCard.focusRingHaloColor
                                Accessible.ignored: true
                            }
                        }
                    }

                    Rectangle {
                        id: cancelBtn
                        visible: mediaCard.meta.status === "loading"
                        implicitWidth: cancelTxt.implicitWidth + Math.round(20 * mediaCard.zoom)
                        implicitHeight: Math.round(32 * mediaCard.zoom)
                        radius: Math.round(7 * mediaCard.zoom)
                        color: "transparent"
                        border.width: 1
                        border.color: mediaCard.cardLine
                        activeFocusOnTab: visible
                        onActiveFocusChanged: if (activeFocus && mediaCard.pageController && mediaCard.pageController.ensureItemVisible) mediaCard.pageController.ensureItemVisible(cancelBtn)
                        Keys.onReturnPressed: function(event) { mediaCard.requestCancel(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { mediaCard.requestCancel(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { mediaCard.requestCancel(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Cancel loading " + mediaCard.kindWord + " " + mediaCard.meta.label
                        Accessible.focusable: visible
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: mediaCard.requestCancel()
                        Text {
                            id: cancelTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Cancel"
                            color: mediaCard.cardInk
                            font.family: mediaCard.sansFont
                            font.pixelSize: Math.max(11, Math.round(13 * mediaCard.textZoom))
                            Accessible.ignored: true
                        }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: mediaCard.requestCancel() }
                        Rectangle {
                            visible: cancelBtn.activeFocus
                            anchors.fill: parent
                            anchors.margins: -3
                            radius: cancelBtn.radius + 3
                            color: "transparent"
                            border.width: 2
                            border.color: mediaCard.focusRingColor
                            Accessible.ignored: true
                        }
                    }

                    // Captions: the site's WebVTT track, checked and shown as text in the browser
                    Rectangle {
                        id: captionsBtn
                        visible: mediaCard.trackPath !== "" && !mediaCard.meta.blocked
                        implicitWidth: captionsTxt.implicitWidth + Math.round(20 * mediaCard.zoom)
                        implicitHeight: Math.round(32 * mediaCard.zoom)
                        radius: Math.round(7 * mediaCard.zoom)
                        color: "transparent"
                        border.width: 1
                        border.color: mediaCard.cardLine
                        activeFocusOnTab: visible
                        onActiveFocusChanged: if (activeFocus && mediaCard.pageController && mediaCard.pageController.ensureItemVisible) mediaCard.pageController.ensureItemVisible(captionsBtn)
                        Keys.onReturnPressed: function(event) { mediaCard.requestCaptions(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { mediaCard.requestCaptions(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { mediaCard.requestCaptions(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Captions for " + mediaCard.meta.label + ", shown as text"
                        Accessible.focusable: visible
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: mediaCard.requestCaptions()
                        Text {
                            id: captionsTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Captions"
                            color: mediaCard.cardInk
                            font.family: mediaCard.sansFont
                            font.pixelSize: Math.max(11, Math.round(13 * mediaCard.textZoom))
                            font.underline: true
                            Accessible.ignored: true
                        }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: mediaCard.requestCaptions() }
                        Rectangle {
                            visible: captionsBtn.activeFocus
                            anchors.fill: parent
                            anchors.margins: -3
                            radius: captionsBtn.radius + 3
                            color: "transparent"
                            border.width: 2
                            border.color: mediaCard.focusRingColor
                            Accessible.ignored: true
                        }
                    }

                    Item { Layout.fillWidth: true }
                }
            }
        }
    }
}
