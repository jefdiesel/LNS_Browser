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
    // Page text size multiplier on top of the zoom (Settings > Page text size x Basecamp text size)
    property real textScale: 1.0
    property bool reduceMotion: false
    property int maxMediaMb: Logic.DEFAULT_MAX_MEDIA_MB
    property var mediaStateMap: ({})
    // Once-a-second clock while something loads (elapsed time in the media card's status line).
    property double fetchClock: 0
    // Host controller (Main.qml) that resolves cached raster images through Basecamp 0.4.1 SandboxImages.
    property var imageHost: null

    signal linkRequested(string href)
    signal viewportResized(int newWidth)
    signal mediaPlayRequested(string srcPath, string mediaKind, string trackPath, real declaredSize)
    signal mediaCancelRequested(string srcPath)
    signal mediaCaptionsRequested(string trackPath, string trackLabel, string mediaLabel)
    signal pdfSaveRequested(string cid, string sha256, string filename, string source, string path)

    function resolveRasterImage(fileUrl, onDone) {
        if (imageHost && imageHost.resolveRasterImage) {
            imageHost.resolveRasterImage(fileUrl, onDone)
        } else if (onDone) {
            var plan = Logic.decideRasterImagePlan(fileUrl, false)
            onDone({ ok: plan.mode === "direct", source: plan.source, code: plan.mode === "direct" ? "ok" : plan.mode, reason: plan.reason })
        }
    }

    function releaseRasterImage(sandboxUrl) {
        if (imageHost && imageHost.releaseRasterImage) {
            imageHost.releaseRasterImage(sandboxUrl)
        }
    }

    function requestMediaCaptions(trackPath, trackLabel, mediaLabel) {
        mediaCaptionsRequested(String(trackPath || ""), String(trackLabel || ""), String(mediaLabel || ""))
    }

    function requestMediaPlay(srcPath, mediaKind, trackPath, declaredSize) {
        mediaPlayRequested(String(srcPath || ""), String(mediaKind || "video"), String(trackPath || ""), Number(declaredSize || 0))
    }

    function requestMediaCancel(srcPath) {
        mediaCancelRequested(String(srcPath || ""))
    }

    function requestPdfPageRender(cid, expectedSha256, pageNum, widthPx, onOk, onErr) {
        if (imageHost && imageHost.requestPdfPageRender) {
            imageHost.requestPdfPageRender(cid, expectedSha256, pageNum, widthPx, onOk, onErr)
        } else if (onErr) {
            onErr("PDF rendering is unavailable.")
        }
    }

    function requestPdfSave(cid, sha256, filename, source, path) {
        pdfSaveRequested(String(cid || ""), String(sha256 || ""), String(filename || ""), String(source || ""), String(path || ""))
    }

    function requestSaveToShelf(source, title, done) {
        if (imageHost && imageHost.requestSaveToShelf) {
            imageHost.requestSaveToShelf(source, title, done)
        } else if (done) {
            done(Logic.interpretShelfQueueReply(false, "module not loaded"))
        }
    }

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
        // Same-page `#id` link (skip link, table of contents): scroll there and move focus
        if (s.charAt(0) === "#") {
            jumpToFragment(Logic.sameFragmentId(s))
            return
        }
        refocusOnNextDoc = fromKeyboard
        linkRequested(s)
    }
    onDocChanged: {
        clearSelection()
        closeMenu(false)
        if (refocusOnNextDoc) {
            refocusOnNextDoc = false
            Qt.callLater(focusViewport)
        }
    }

    // Elements with an id, for same-page `#id` links (first element wins, as in HTML)
    property var _anchors: ({})
    function registerAnchor(id, item) {
        if (!id || !item) return
        if (!_anchors[id]) _anchors[id] = item
    }
    function unregisterAnchor(id, item) {
        if (id && _anchors[id] === item) delete _anchors[id]
    }
    function jumpToFragment(id) {
        var target = id ? _anchors[id] : null
        if (!target) return false
        var pt = target.mapToItem(pageStack, 0, 0)
        var maxY = Math.max(0, scrollView.contentHeight - scrollView.height)
        scrollView.contentY = Math.max(0, Math.min(maxY, Math.round(pt.y + target.mTop - 8)))
        target.focusAsFragmentTarget()
        return true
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

    // ── Selectable, copyable page text ──────────────────────────────────
    // Every drawn text block registers here; a selection runs from an anchor (block, position)
    // to a focus (block, position) in reading order. Blocks fully inside the selection only
    // show a highlight; the two end blocks use a read-only TextEdit overlay for exact ranges.
    // A focused, invisible read-only TextEdit (selProxy) holds the selected text as one plain
    // string, so Cmd+C and the macOS accessibility "selected text" read the whole selection.
    signal textCopied(string what)
    readonly property color selectionColor: Logic.selectionHighlightColor(isDarkTheme)
    property bool hasSelection: false
    property var _textReg: ({})
    property int _textRegSeq: 0
    property bool _textOrderDirty: true
    property var _textOrder: []
    property var _selAnchor: null
    property var _selFocus: null
    property var _selItems: []
    property var _hitItems: []
    property var _dragRects: []
    property bool _dragActive: false
    property real _dragVX: 0
    property real _dragVY: 0
    property var _lastDblItem: null
    property real _lastDblTime: 0

    function registerTextNode(item) {
        if (!item) return
        if (item.selRegId > 0 && _textReg[item.selRegId] === item) {
            _textOrderDirty = true
            return
        }
        _textRegSeq += 1
        item.selRegId = _textRegSeq
        _textReg[_textRegSeq] = item
        _textOrderDirty = true
    }
    function unregisterTextNode(item) {
        if (!item || !(item.selRegId > 0)) return
        var id = item.selRegId
        if (_textReg[id] === item) {
            delete _textReg[id]
            _textOrderDirty = true
        }
        item.selRegId = 0
        if (hasSelection || _dragActive) {
            for (var i = 0; i < _selItems.length; i++) {
                if (_selItems[i] === item) { Qt.callLater(clearSelection); break }
            }
            if ((_selAnchor && _selAnchor.item === item) || (_selFocus && _selFocus.item === item)) Qt.callLater(clearSelection)
        }
    }
    function orderedTextNodes() {
        if (!_textOrderDirty) return _textOrder
        var arr = []
        for (var k in _textReg) {
            var it = _textReg[k]
            if (it) arr.push(it)
        }
        arr.sort(function(a, b) {
            if (a.orderKey < b.orderKey) return -1
            if (a.orderKey > b.orderKey) return 1
            return a.selRegId - b.selRegId
        })
        for (var i = 0; i < arr.length; i++) arr[i].selOrder = i
        _textOrder = arr
        _textOrderDirty = false
        return arr
    }

    function setSelection(aItem, aPos, fItem, fPos) {
        if (!aItem || !fItem) { clearSelection(); return }
        var list = orderedTextNodes()
        _selAnchor = { item: aItem, pos: aPos }
        _selFocus = { item: fItem, pos: fPos }
        var plan = Logic.computeSelectionPlan(aItem.selOrder, aPos, fItem.selOrder, fPos)
        var next = []
        var inNext = {}
        for (var i = 0; i < plan.length; i++) {
            var it = list[plan[i].index]
            if (!it) continue
            var keep = _dragActive && (it === aItem || it === fItem)
            it.applySelection(plan[i].mode, plan[i].start, plan[i].end, keep)
            next.push(it)
            inNext[it.selRegId] = true
        }
        for (var j = 0; j < _selItems.length; j++) {
            var old = _selItems[j]
            if (old && !inNext[old.selRegId]) old.applySelection("none", 0, 0, _dragActive && (old === aItem || old === fItem))
        }
        // Blocks hit-tested earlier in a drag but now neither selected nor under the pointer
        var hits = []
        for (var h = 0; h < _hitItems.length; h++) {
            var hi = _hitItems[h]
            if (!hi) continue
            if (hi === aItem || hi === fItem) { hits.push(hi); continue }
            if (!inNext[hi.selRegId] || hi.selStart < 0) {
                if (hi.selStart < 0) hi.selOverlayOn = false
            }
        }
        _hitItems = hits
        _selItems = next
        hasSelection = next.length > 0
    }
    function _noteHit(item) {
        for (var i = 0; i < _hitItems.length; i++) if (_hitItems[i] === item) return
        var h = _hitItems.slice()
        h.push(item)
        _hitItems = h
    }
    function clearSelection() {
        for (var i = 0; i < _selItems.length; i++) if (_selItems[i]) _selItems[i].applySelection("none", 0, 0, false)
        for (var h = 0; h < _hitItems.length; h++) if (_hitItems[h]) _hitItems[h].selOverlayOn = false
        _selItems = []
        _hitItems = []
        _selAnchor = null
        _selFocus = null
        _dragActive = false
        dragScroll.stop()
        var hadFocus = selProxy.activeFocus
        selProxy.text = ""
        hasSelection = false
        if (hadFocus) focusViewport()
    }
    function _cacheRects() {
        var list = orderedTextNodes()
        var rects = []
        for (var i = 0; i < list.length; i++) rects.push(list[i].selBlockRectIn(scrollView.contentItem))
        _dragRects = rects
    }
    function selectionBegin(item, px, py) {
        _dragActive = true
        _cacheRects()
        _noteHit(item)
        var pos = item.selPositionAt(px, py)
        setSelection(item, pos, item, pos)
    }
    function selectionExtendTo(srcItem, lx, ly) {
        if (!_selAnchor || !_selAnchor.item) return
        _dragActive = true
        _cacheRects()
        _noteHit(_selAnchor.item)
        selectionDragTo(srcItem, lx, ly)
    }
    function selectionDragTo(srcItem, lx, ly) {
        if (!_dragActive || !_selAnchor) return
        var v = srcItem.mapToItem(scrollView, lx, ly)
        _dragVX = v.x
        _dragVY = v.y
        _dragUpdate()
        if (v.y < 20 || v.y > scrollView.height - 20) dragScroll.start()
        else dragScroll.stop()
    }
    function _dragUpdate() {
        if (!_dragActive || !_selAnchor) return
        var cx = _dragVX + scrollView.contentX
        var cy = _dragVY + scrollView.contentY
        var t = Logic.pickSelectionTarget(_dragRects, cx, cy)
        var list = orderedTextNodes()
        if (t.index < 0 || t.index >= list.length) return
        var it = list[t.index]
        var r = _dragRects[t.index]
        var pos = Logic.SELECTION_END
        if (t.where === "before") pos = 0
        else if (t.where === "inside") {
            _noteHit(it)
            pos = it.selPositionAt(cx - r.x, cy - r.y)
        }
        setSelection(_selAnchor.item, _selAnchor.pos, it, pos)
    }
    function selectionFinished() {
        _dragActive = false
        dragScroll.stop()
        // Drop overlays that are not drawing a part-selection
        for (var h = 0; h < _hitItems.length; h++) {
            var hi = _hitItems[h]
            if (hi && hi.selStart < 0) hi.selOverlayOn = false
        }
        _hitItems = []
        if (hasSelection) holdSelectionFocus()
    }
    function isTripleClick(item) {
        return _lastDblItem === item && (Date.now() - _lastDblTime) < 500
    }
    function selectWord(item, px, py) {
        orderedTextNodes()
        var w = item.selWordAt(px, py)
        _lastDblItem = item
        _lastDblTime = Date.now()
        if (w.end > w.start) setSelection(item, w.start, item, w.end)
        selectionFinished()
    }
    function selectBlock(item) {
        orderedTextNodes()
        _lastDblItem = null
        setSelection(item, 0, item, Logic.SELECTION_END)
        selectionFinished()
    }
    function selectAllText() {
        var list = orderedTextNodes()
        if (list.length === 0) return false
        setSelection(list[0], 0, list[list.length - 1], Logic.SELECTION_END)
        selectionFinished()
        return true
    }
    function selectedText() {
        var parts = []
        for (var i = 0; i < _selItems.length; i++) {
            var t = _selItems[i] ? _selItems[i].selectedPlainText() : ""
            if (t.length > 0) parts.push(t)
        }
        return parts.join("\n")
    }
    function copyToClipboard(str) {
        var s = String(str || "")
        if (!s) return false
        pageClip.text = s
        pageClip.selectAll()
        pageClip.copy()
        pageClip.text = ""
        return true
    }
    function copySelection() {
        if (!hasSelection) return false
        if (copyToClipboard(selectedText())) {
            textCopied("text")
            return true
        }
        return false
    }
    function copyLinkAddress(href) {
        if (copyToClipboard(String(href || "").trim())) textCopied("link")
    }
    // Put keyboard (and so accessibility) focus on the proxy that holds the selected text.
    function holdSelectionFocus() {
        if (!hasSelection) return
        selProxy.text = selectedText()
        selProxy.selectAll()
        selProxy.forceActiveFocus()
    }
    // Cmd+C / Cmd+A while focus is anywhere in the page
    function handleSelectionKey(event) {
        if (event.matches(StandardKey.Copy)) {
            if (copySelection()) { event.accepted = true; return true }
            return false
        }
        if (event.matches(StandardKey.SelectAll)) {
            selectAllText()
            event.accepted = true
            return true
        }
        return false
    }
    function claimsShortcut(event) {
        return (event.matches(StandardKey.Copy) && hasSelection) || event.matches(StandardKey.SelectAll)
    }

    // ── In-page context menu (no Popup: same approach as the browser's own menus) ──
    property string menuHref: ""
    property bool menuOpen: false
    property var _menuReturnFocus: null
    readonly property var menuEntries: {
        var out = []
        if (menuHref) {
            out.push({ id: "open", label: "Open link" })
            out.push({ id: "copyLink", label: "Copy link address" })
        }
        out.push({ id: "copy", label: "Copy", enabled: hasSelection })
        out.push({ id: "selectAll", label: "Select all" })
        return out
    }
    function openTextMenu(srcItem, lx, ly, href) {
        var p = srcItem.mapToItem(staticPage, lx, ly)
        _openMenuAt(p.x, p.y, href)
    }
    function openLinkMenuFor(srcItem, href) {
        var p = srcItem.mapToItem(staticPage, 0, srcItem.height)
        _openMenuAt(p.x, p.y + 2, href)
    }
    function _openMenuAt(px, py, href) {
        _menuReturnFocus = staticPage.Window.activeFocusItem
        menuHref = String(href || "")
        menuOpen = true
        pageMenu.x = Math.max(4, Math.min(staticPage.width - pageMenu.width - 4, px))
        pageMenu.y = Math.max(4, Math.min(staticPage.height - pageMenu.implicitHeight - 4, py))
        Qt.callLater(function() { var f = pageMenuRepeater.itemAt(0); if (f) f.forceActiveFocus() })
    }
    function closeMenu(restoreFocus) {
        if (!menuOpen) return
        menuOpen = false
        var back = _menuReturnFocus
        _menuReturnFocus = null
        if (restoreFocus) {
            if (back && back.visible) back.forceActiveFocus()
            else focusViewport()
        }
    }
    function runMenuEntry(id) {
        var href = menuHref
        closeMenu(true)
        if (id === "open") activateLinkFromKeyboard(href)
        else if (id === "copyLink") copyLinkAddress(href)
        else if (id === "copy") copySelection()
        else if (id === "selectAll") selectAllText()
    }

    Timer {
        id: dragScroll
        interval: 40
        repeat: true
        onTriggered: {
            if (!staticPage._dragActive) { stop(); return }
            var step = staticPage._dragVY < 20 ? -24 : (staticPage._dragVY > scrollView.height - 20 ? 24 : 0)
            if (step === 0) { stop(); return }
            var maxY = Math.max(0, scrollView.contentHeight - scrollView.height)
            scrollView.contentY = Math.max(0, Math.min(maxY, scrollView.contentY + step))
            staticPage._dragUpdate()
        }
    }

    // Hidden clipboard helper (plain text only)
    TextEdit { id: pageClip; visible: false; textFormat: TextEdit.PlainText; readOnly: true }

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
            Keys.onShortcutOverride: function(event) {
                if (staticPage.claimsShortcut(event)) event.accepted = true
            }
            Keys.onPressed: function(event) {
                if (staticPage.handleSelectionKey(event)) return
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

            // A click on the page outside any text clears the selection, as in a web browser
            TapHandler {
                acceptedButtons: Qt.LeftButton
                onTapped: if (staticPage.hasSelection) staticPage.clearSelection()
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

            // Holds the selected text as one plain string while a selection exists. It takes
            // keyboard focus after a selection so Cmd+C and the accessibility "selected text"
            // (macOS Speak Selection reads it from the focused element) cover every block.
            // Draws nothing: 1x1 px, clipped, transparent text and highlight.
            TextEdit {
                id: selProxy
                x: scrollView.contentX
                y: scrollView.contentY
                width: 1
                height: 1
                clip: true
                readOnly: true
                selectByMouse: false
                selectByKeyboard: false
                activeFocusOnPress: false
                activeFocusOnTab: false
                persistentSelection: true
                textFormat: TextEdit.PlainText
                wrapMode: TextEdit.NoWrap
                color: "transparent"
                selectionColor: "transparent"
                selectedTextColor: "transparent"
                Accessible.role: Accessible.StaticText
                Accessible.ignored: !staticPage.hasSelection
                Accessible.name: "Selected text"
                Accessible.description: "Command+C copies it. Tab moves on through the page."
                Accessible.focusable: true
                Accessible.focused: activeFocus
                Keys.onShortcutOverride: function(event) {
                    if (staticPage.claimsShortcut(event)) event.accepted = true
                }
                Keys.onPressed: function(event) {
                    if (staticPage.handleSelectionKey(event)) return
                    if (Logic.isContextMenuKey(event.key, event.modifiers)) {
                        staticPage.openTextMenu(scrollView, 24, 24, "")
                        event.accepted = true
                    }
                }
                Keys.onTabPressed: function(event) {
                    var next = scrollView.nextItemInFocusChain(true)
                    if (next && next !== selProxy) next.forceActiveFocus(Qt.TabFocusReason)
                    else staticPage.focusViewport()
                    event.accepted = true
                }
                Keys.onBacktabPressed: function(event) {
                    staticPage.focusViewport()
                    event.accepted = true
                }
            }
        }
    }

    // In-page context menu: Open link, Copy link address, Copy, Select all
    MouseArea {
        anchors.fill: parent
        visible: staticPage.menuOpen
        z: 199
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        onPressed: staticPage.closeMenu(false)
    }
    Rectangle {
        id: pageMenu
        visible: staticPage.menuOpen
        z: 200
        width: 210
        implicitHeight: pageMenuCol.implicitHeight + 8
        height: implicitHeight
        radius: 8
        color: staticPage.chromeCard
        border.color: staticPage.chromeLine
        Accessible.role: Accessible.PopupMenu
        Accessible.name: "Page menu"
        Column {
            id: pageMenuCol
            x: 4
            y: 4
            width: parent.width - 8
            Repeater {
                id: pageMenuRepeater
                model: staticPage.menuOpen ? staticPage.menuEntries : []
                delegate: Rectangle {
                    id: menuEntry
                    required property var modelData
                    required property int index
                    readonly property bool entryEnabled: modelData.enabled !== false
                    width: pageMenuCol.width
                    height: 30
                    radius: 5
                    color: (entryMouse.containsMouse || activeFocus) ? staticPage.chromeLine : "transparent"
                    activeFocusOnTab: false
                    Keys.onUpPressed: function(event) {
                        var n = pageMenuRepeater.count
                        var it = pageMenuRepeater.itemAt((index - 1 + n) % n)
                        if (it) it.forceActiveFocus()
                        event.accepted = true
                    }
                    Keys.onDownPressed: function(event) {
                        var it = pageMenuRepeater.itemAt((index + 1) % pageMenuRepeater.count)
                        if (it) it.forceActiveFocus()
                        event.accepted = true
                    }
                    Keys.onTabPressed: function(event) {
                        var it = pageMenuRepeater.itemAt((index + 1) % pageMenuRepeater.count)
                        if (it) it.forceActiveFocus()
                        event.accepted = true
                    }
                    Keys.onBacktabPressed: function(event) {
                        var n = pageMenuRepeater.count
                        var it = pageMenuRepeater.itemAt((index - 1 + n) % n)
                        if (it) it.forceActiveFocus()
                        event.accepted = true
                    }
                    Keys.onReturnPressed: function(event) { if (menuEntry.entryEnabled) staticPage.runMenuEntry(modelData.id); event.accepted = true }
                    Keys.onEnterPressed: function(event) { if (menuEntry.entryEnabled) staticPage.runMenuEntry(modelData.id); event.accepted = true }
                    Keys.onSpacePressed: function(event) { if (menuEntry.entryEnabled) staticPage.runMenuEntry(modelData.id); event.accepted = true }
                    Keys.onEscapePressed: function(event) { staticPage.closeMenu(true); event.accepted = true }
                    Keys.onShortcutOverride: function(event) { if (event.key === Qt.Key_Escape) event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: menuEntry.entryEnabled ? modelData.label : (modelData.label + " (nothing selected)")
                    Accessible.focusable: true
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: if (menuEntry.entryEnabled) staticPage.runMenuEntry(modelData.id)
                    Text {
                        x: 10
                        anchors.verticalCenter: parent.verticalCenter
                        textFormat: Text.PlainText
                        text: modelData.label
                        color: menuEntry.entryEnabled ? staticPage.fallbackFg : staticPage.chromeDim
                        font.family: staticPage.defaultSans
                        font.pixelSize: 13
                        Accessible.ignored: true
                    }
                    MouseArea {
                        id: entryMouse
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onClicked: if (menuEntry.entryEnabled) staticPage.runMenuEntry(modelData.id)
                    }
                    Rectangle {
                        visible: menuEntry.activeFocus
                        anchors.fill: parent
                        radius: menuEntry.radius
                        color: "transparent"
                        border.width: 2
                        border.color: staticPage.focusRing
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
