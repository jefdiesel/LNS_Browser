import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "logic.mjs" as Logic

// Native Qt Quick scrollable page viewport for LNS Static Profile v1.
// Draws the resolved render tree from `lns_browser_core.render_static_page`, loads verified
// site-local `@font-face` fonts via `FontLoader`, and notifies the host on viewport resize.
Rectangle {
    id: staticPage

    property var doc: null
    property string pageKey: ""
    property int skippedUnverifiedCount: 0
    property int zoomPercent: 100
    property string defaultSans: "Avenir Next"
    property string defaultMono: "Menlo"
    property color fallbackBg: "#0f172a"
    property color fallbackFg: "#e6edf7"
    property color chromeCard: "#171f2d"
    property color chromeLine: "#2b364a"
    property color chromeBrass: "#e5a93b"
    property color chromeDim: "#8a99ad"
    property bool isDarkTheme: true
    property string pageLang: ""

    signal linkRequested(string href)
    signal viewportResized(int newWidth)

    readonly property int effectiveSkippedCount: Math.max(
        Number(skippedUnverifiedCount || 0),
        (doc && doc.skipped_unverified) ? Number(doc.skipped_unverified) : 0
    )
    readonly property real zoomScale: Logic.clampZoomPercent(zoomPercent) / 100.0
    readonly property color defaultFg: (doc && doc.page_color) ? Logic.qtColor(doc.page_color, fallbackFg) : fallbackFg
    readonly property var pageGradMeta: doc ? Logic.computeGradientMeta(doc.page_bg_gradient) : null
    readonly property color focusRing: Logic.focusRingColor(isDarkTheme)
    readonly property color focusRingHalo: Logic.focusRingInnerColor(isDarkTheme)
    readonly property string effectiveLang: (doc && doc.lang) ? String(doc.lang) : pageLang
    readonly property string qtLocaleName: Logic.normalizeQtLocaleName(effectiveLang)

    // Map of lowercased CSS font-family name -> loaded Qt FontLoader.name (verified site fonts ONLY)
    property var loadedFontMap: ({})

    function registerLoadedFont(cssFamily, qtFontName, expectedPrivateFamily) {
        if (!cssFamily || !qtFontName) return
        var key = String(cssFamily).trim().toLowerCase()
        if (!key || Logic.isGenericFontFamily(key) || Logic.isReservedChromeFontFamily(key)) return
        // Security (Round 2 New 3): Only register fonts whose internal SFNT family name
        // was rewritten by `lns_browser_core` to a private `lns-<12hex>` identifier.
        var qtName = String(qtFontName).trim()
        if (!Logic.isPrivateSiteFontName(qtName)) return
        if (expectedPrivateFamily && qtName.toLowerCase() !== String(expectedPrivateFamily).trim().toLowerCase()) return
        if (loadedFontMap[key] === qtName) return
        var next = Object.assign({}, loadedFontMap)
        next[key] = qtName
        loadedFontMap = next
    }

    function activateLink(rawHref) {
        requestLink(rawHref, false)
    }

    // Keyboard / screen-reader activation: the focused link is destroyed when the next page
    // renders, so put focus on the new page's viewport (as browsers do) instead of losing it.
    property bool refocusOnNextDoc: false
    function activateLinkFromKeyboard(rawHref) {
        requestLink(rawHref, true)
    }
    function requestLink(rawHref, fromKeyboard) {
        var s = String(rawHref || "").trim()
        if (!s) return
        refocusOnNextDoc = fromKeyboard
        linkRequested(s)
    }
    onDocChanged: {
        if (refocusOnNextDoc) {
            refocusOnNextDoc = false
            Qt.callLater(focusViewport)
        }
    }

    function focusViewport() {
        if (scrollView) scrollView.forceActiveFocus()
    }

    function scrollByAction(action) {
        if (!scrollView) return
        scrollView.contentY = Logic.computeScrollTargetY(
            scrollView.contentY,
            scrollView.contentHeight,
            scrollView.height,
            action
        )
    }

    function ensureItemVisible(targetItem) {
        if (!targetItem || !scrollView || !pageStack) return
        var pt = targetItem.mapToItem(pageStack, 0, 0)
        var nextY = Logic.computeEnsureVisibleY(
            scrollView.contentY,
            pt.y,
            targetItem.height,
            scrollView.contentHeight,
            scrollView.height,
            24
        )
        if (Math.abs(nextY - scrollView.contentY) >= 1) {
            scrollView.contentY = nextY
        }
    }

    color: pageGradMeta ? "transparent" : ((doc && doc.page_bg) ? Logic.qtColor(doc.page_bg, fallbackBg) : fallbackBg)
    gradient: pageGradMeta ? pageGrad : null
    implicitHeight: scrollView.contentHeight

    Gradient {
        id: pageGrad
        orientation: (staticPage.pageGradMeta && staticPage.pageGradMeta.horizontal) ? Gradient.Horizontal : Gradient.Vertical
        GradientStop {
            position: (staticPage.pageGradMeta && staticPage.pageGradMeta.stops.length > 0) ? staticPage.pageGradMeta.stops[0].pos : 0.0
            color: (staticPage.pageGradMeta && staticPage.pageGradMeta.stops.length > 0) ? staticPage.pageGradMeta.stops[0].color : "transparent"
        }
        GradientStop {
            position: (staticPage.pageGradMeta && staticPage.pageGradMeta.stops.length > 1) ? staticPage.pageGradMeta.stops[staticPage.pageGradMeta.stops.length - 1].pos : 1.0
            color: (staticPage.pageGradMeta && staticPage.pageGradMeta.stops.length > 1) ? staticPage.pageGradMeta.stops[staticPage.pageGradMeta.stops.length - 1].color : "transparent"
        }
    }

    // Verified site `@font-face` loaders (strictly local `file://` URLs from `lns_browser_core` cache)
    // Repeater delegates must be Item instances; wrap FontLoader inside an invisible Item.
    Item {
        visible: false
        width: 0
        height: 0
        Repeater {
            model: {
                if (!staticPage.doc) return []
                var raw = Logic.toArray(staticPage.doc.fonts)
                var ready = []
                for (var i = 0; i < raw.length; i++) {
                    if (
                        raw[i] &&
                        raw[i].file_url &&
                        String(raw[i].file_url).indexOf("file://") === 0 &&
                        Logic.isPrivateSiteFontName(raw[i].private_family)
                    ) {
                        ready.push(raw[i])
                    }
                }
                return ready
            }
            delegate: Item {
                id: fontDelegate
                required property var modelData
                visible: false
                width: 0
                height: 0
                FontLoader {
                    source: String(fontDelegate.modelData.file_url)
                    onStatusChanged: {
                        if (status === FontLoader.Ready && name && fontDelegate.modelData && fontDelegate.modelData.family) {
                            staticPage.registerLoadedFont(
                                fontDelegate.modelData.family,
                                name,
                                fontDelegate.modelData.private_family || ""
                            )
                        }
                    }
                }
            }
        }
    }

    // Debounced resize notifier so `@media (max-width / min-width)` re-evaluates smoothly
    property int lastEmittedWidth: 0
    Timer {
        id: resizeDebounce
        interval: 120
        repeat: false
        onTriggered: {
            var w = Math.max(320, Math.round(staticPage.width))
            if (Math.abs(w - staticPage.lastEmittedWidth) >= 8) {
                staticPage.lastEmittedWidth = w
                staticPage.viewportResized(w)
            }
        }
    }
    onWidthChanged: {
        if (visible && width >= 200) resizeDebounce.restart()
    }
    onPageKeyChanged: {
        // Security (Finding 12): Clear site-scoped font mappings across navigations
        loadedFontMap = ({})
        if (scrollView) scrollView.contentY = 0
    }

    // Document locale & accessibility container (honours `<html lang>` via Qt Quick Control.locale)
    Control {
        id: pageLocaleScope
        anchors.fill: parent
        padding: 0
        background: null
        locale: staticPage.qtLocaleName ? Qt.locale(staticPage.qtLocaleName) : Qt.locale()
        Accessible.role: Accessible.Document
        Accessible.name: (staticPage.doc && staticPage.doc.title) ? String(staticPage.doc.title) : "Web page"
        Accessible.description: staticPage.effectiveLang ? ("Language: " + staticPage.effectiveLang) : ""

        contentItem: Flickable {
            id: scrollView
            contentWidth: width
            contentHeight: pageStack.implicitHeight + ((truncNotice.visible || unverifiedNotice.visible) ? 16 : 0)
            boundsBehavior: Flickable.StopAtBounds
            clip: true
            activeFocusOnTab: staticPage.visible
            Accessible.role: Accessible.Pane
            Accessible.name: (staticPage.doc && staticPage.doc.title) ? String(staticPage.doc.title) : "Page content"
            Accessible.description: "Use arrow keys, Page Up, Page Down, Home, End, or Space to scroll; Tab to move through links."
            Accessible.focusable: true
            Accessible.focused: activeFocus

            // Keyboard scrolling (works both when scrollView itself is focused and when bubbled
            // from a focused link or disclosure inside the page).
            Keys.onPressed: function(event) {
                if (event.key === Qt.Key_Up) {
                    staticPage.scrollByAction("lineUp")
                    event.accepted = true
                } else if (event.key === Qt.Key_Down) {
                    staticPage.scrollByAction("lineDown")
                    event.accepted = true
                } else if (event.key === Qt.Key_PageUp) {
                    staticPage.scrollByAction("pageUp")
                    event.accepted = true
                } else if (event.key === Qt.Key_PageDown) {
                    staticPage.scrollByAction("pageDown")
                    event.accepted = true
                } else if (event.key === Qt.Key_Home) {
                    staticPage.scrollByAction("home")
                    event.accepted = true
                } else if (event.key === Qt.Key_End) {
                    staticPage.scrollByAction("end")
                    event.accepted = true
                } else if (event.key === Qt.Key_Space) {
                    staticPage.scrollByAction((event.modifiers & Qt.ShiftModifier) ? "pageUp" : "pageDown")
                    event.accepted = true
                }
            }

            ScrollBar.vertical: ScrollBar {
                policy: ScrollBar.AsNeeded
            }

            Column {
                id: pageStack
                width: scrollView.width
                spacing: 16

                // Root render tree node (<body>)
                Loader {
                    id: rootNodeLoader
                    width: pageStack.width
                    source: (staticPage.doc && staticPage.doc.root) ? "StaticNode.qml" : ""
                    onLoaded: {
                        item.pageController = staticPage
                        item.inFlexRow = false
                        item.parentMeasureIntrinsic = false
                        item.availableWidth = Qt.binding(function() { return pageStack.width })
                        item.node = Qt.binding(function() { return staticPage.doc ? staticPage.doc.root : null })
                    }
                }

                // Unverified subresource notice (Finding 6: unpinned/tampered subresources are never loaded)
                Rectangle {
                    id: unverifiedNotice
                    visible: staticPage.effectiveSkippedCount > 0
                    x: 20
                    width: Math.max(0, pageStack.width - 40)
                    height: unverifiedTxt.implicitHeight + 16
                    radius: 8
                    color: staticPage.chromeCard
                    border.color: staticPage.chromeBrass
                    Accessible.role: Accessible.AlertMessage
                    Accessible.name: unverifiedTxt.text

                    Text {
                        id: unverifiedTxt
                        anchors.fill: parent
                        anchors.margins: 8
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: "Unverified file skipped — " + staticPage.effectiveSkippedCount + " unpinned or tampered subresource(s) were not loaded."
                        color: staticPage.chromeBrass
                        font.family: staticPage.defaultMono
                        font.pixelSize: 11
                        Accessible.ignored: true
                    }
                }

                // Truncation notice when a page exceeded LNS Static Profile caps
                Rectangle {
                    id: truncNotice
                    visible: !!(staticPage.doc && staticPage.doc.truncated)
                    x: 20
                    width: Math.max(0, pageStack.width - 40)
                    height: truncTxt.implicitHeight + 16
                    radius: 8
                    color: staticPage.chromeCard
                    border.color: staticPage.chromeLine
                    Accessible.role: Accessible.AlertMessage
                    Accessible.name: truncTxt.text

                    Text {
                        id: truncTxt
                        anchors.fill: parent
                        anchors.margins: 8
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: "This page exceeded LNS Static Profile size/node limits and was safely truncated."
                        color: staticPage.chromeDim
                        font.family: staticPage.defaultMono
                        font.pixelSize: 11
                        Accessible.ignored: true
                    }
                }
            }
        }
    }

    // Visible 2px high-contrast viewport focus ring when scrollView itself has keyboard focus
    Rectangle {
        visible: scrollView.activeFocus
        anchors.fill: parent
        anchors.margins: 1
        color: "transparent"
        border.width: 2
        border.color: staticPage.focusRing
        z: 100
        Accessible.ignored: true
    }
}
