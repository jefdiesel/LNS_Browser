import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "logic.mjs" as Logic

// Native Qt Quick PDF viewer (standalone page view AND embedded same-site `<iframe src="...pdf">`).
// Renders pages lazily (current page +/- 1) through `lns_browser_core.render_pdf_page` (bundled
// poppler `pdfinfo`/`pdftoppm` in the core module's `bin/`, never PATH) and displays PNG pages
// through `SandboxImages` via the host's `resolveRasterImage`/`releaseRasterImage` lifecycle.
Rectangle {
    id: pdfView

    // Set `embedded: true` when hosted inside StaticNode.qml for an allowed `<iframe src="...pdf">`.
    property bool embedded: false
    property var node: null
    property var pageController: null
    property var imageHost: null

    // Document identity (used directly in standalone mode, or derived from `node` in embedded mode).
    property string pdfCid: ""
    property string pdfSha256: ""
    property string pdfFilename: ""
    property string pdfSource: "LEZ"
    property string pdfPath: ""
    property real pdfSize: 0
    property string pdfTitle: ""
    property string pdfTabKind: ""
    property string pdfTabHost: ""
    property string pdfRootCid: ""

    // Layout & theme properties (matching the rest of the browser).
    property real resolvedBoxW: 640
    property real zoom: 1.0
    property real textZoom: 1.0
    property bool isDark: true
    property color surfaceBg: isDark ? "#0f172a" : "#ffffff"
    property color cardSurface: isDark ? "#171f2d" : "#f8fafc"
    property color cardLine: isDark ? "#2b364a" : "#cbd5e1"
    property color cardInk: isDark ? "#f1f5f9" : "#0f172a"
    property color cardDim: isDark ? "#94a3b8" : "#475569"
    property color cardAccent: "#e5a93b"
    property color focusRingColor: "#ffd166"
    property color focusRingHaloColor: "#0f172a"
    property string sansFont: "Avenir Next"
    property string monoFont: "Menlo"

    signal saveRequested(string cid, string sha256, string filename, string source, string path)
    signal renderFailed(string errorMessage)

    readonly property string effCid: embedded
        ? String((node && node.src_cid) || pdfCid || "")
        : String(pdfCid || "")
    readonly property string effSha256: embedded
        ? String((node && node.pdf_sha256) || pdfSha256 || "").toLowerCase()
        : String(pdfSha256 || "").toLowerCase()
    readonly property string effPath: embedded
        ? String((node && node.src_path) || pdfPath || "")
        : String(pdfPath || "")
    readonly property string effFilename: {
        var raw = embedded
            ? String((node && (node.pdf_filename || node.src_path)) || pdfFilename || "")
            : String(pdfFilename || pdfPath || "")
        var slash = raw.lastIndexOf("/")
        var base = slash >= 0 ? raw.slice(slash + 1) : raw
        return Logic.sanitizeFilenameDisplay(base) || (effCid ? ("document-" + effCid.slice(0, 12) + ".pdf") : "document.pdf")
    }
    readonly property string effSource: embedded
        ? String((node && node.pdf_source) || pdfSource || (Logic.lezChunkHashFromCid(effCid) ? "LEZ" : "Logos Storage"))
        : String(pdfSource || (Logic.lezChunkHashFromCid(effCid) ? "LEZ" : "Logos Storage"))
    readonly property real effSize: embedded
        ? Number((node && node.file_size) || pdfSize || 0)
        : Number(pdfSize || 0)
    readonly property string effTitle: {
        var raw = embedded
            ? String((node && node.aria_label) || pdfTitle || "")
            : String(pdfTitle || "")
        var clean = Logic.sanitizeDisplayText(raw, 200)
        return clean || effFilename
    }
    readonly property string docKey: effCid + "|" + effSha256 + "|" + effPath

    readonly property var embeddedDims: embedded
        ? Logic.computeEmbeddedPdfSize(node, resolvedBoxW, zoom)
        : ({ width: Math.max(320, width), height: Math.max(320, height) })

    property int currentPage: 1
    property int totalPages: 0
    property string zoomMode: "fit" // "fit" | "100%"
    property int activeRenderWidthPx: 0
    property string statusText: "Rendering page 1…"
    property bool busy: false
    property bool failed: false
    property string failReason: ""
    property string currentPageImageSource: ""
    property int currentPagePixelWidth: 0
    property int currentPagePixelHeight: 0
    property int renderGen: 0
    property bool viewAlive: true
    property bool initialized: false
    property bool shelfBusy: false
    property string shelfStatusText: ""
    property bool shelfStatusError: false
    property int shelfReqGen: 0

    // Map of `pageNum` -> `{ fileUrl, sandboxUrl, width, height, widthPx }`
    property var pageCache: ({})
    // Map of `pageNum + "@" + widthPx` -> true while a render request is in flight
    property var inFlightPages: ({})

    readonly property var hostObj: imageHost
        ? imageHost
        : (pageController && pageController.imageHost ? pageController.imageHost : pageController)

    width: embedded ? embeddedDims.width : parent ? parent.width : 640
    implicitHeight: embedded ? (toolbarRect.height + embeddedDims.height + 2) : 480
    height: embedded ? implicitHeight : (parent ? parent.height : 480)
    color: surfaceBg
    radius: embedded ? Math.round(8 * zoom) : 0
    border.width: embedded ? 1 : 0
    border.color: cardLine
    clip: true
    focus: !embedded
    activeFocusOnTab: true

    Accessible.role: Accessible.Document
    Accessible.name: effTitle + (totalPages > 0 ? (", " + Logic.formatPdfPageLabel(currentPage, totalPages)) : "")

    function releaseSandboxUrl(url) {
        if (!url || String(url).indexOf("image://") !== 0) return
        if (hostObj && hostObj.releaseRasterImage) {
            hostObj.releaseRasterImage(url)
        } else if (pageController && pageController.releaseRasterImage) {
            pageController.releaseRasterImage(url)
        }
    }

    function releaseAllCachedPages() {
        var keys = Object.keys(pageCache || {})
        for (var i = 0; i < keys.length; i++) {
            var entry = pageCache[keys[i]]
            if (entry && entry.sandboxUrl) {
                releaseSandboxUrl(entry.sandboxUrl)
            }
        }
        pageCache = Logic.createSafeMap()
        inFlightPages = Logic.createSafeMap()
        currentPageImageSource = ""
        currentPagePixelWidth = 0
        currentPagePixelHeight = 0
    }

    function evictDistantPages(centerPage) {
        var keys = Object.keys(pageCache || {})
        for (var i = 0; i < keys.length; i++) {
            var p = Number(keys[i])
            if (isNaN(p) || Math.abs(p - centerPage) > 2) {
                var entry = pageCache[keys[i]]
                if (entry && entry.sandboxUrl) {
                    releaseSandboxUrl(entry.sandboxUrl)
                }
                delete pageCache[keys[i]]
            }
        }
    }

    // Screen pixels per point (2 on a Retina Mac), so pages are rendered sharp, not upscaled.
    function screenPixelRatio() {
        var r = 1
        try { r = Number(Screen.devicePixelRatio) } catch (e) { r = 1 }
        return (isFinite(r) && r > 0) ? r : 1
    }

    function targetWidthPx() {
        var vw = pageFlick.width > 0 ? pageFlick.width : (embedded ? embeddedDims.width : pdfView.width)
        return Logic.computePdfZoomWidthPx(vw, zoomMode, screenPixelRatio())
    }

    function invokeRenderPdfPage(pageNum, widthPx, onOk, onErr) {
        if (hostObj && hostObj.requestPdfPageRender) {
            hostObj.requestPdfPageRender(effCid, effSha256, pageNum, widthPx, onOk, onErr)
            return
        }
        if (pageController && pageController.requestPdfPageRender) {
            pageController.requestPdfPageRender(effCid, effSha256, pageNum, widthPx, onOk, onErr)
            return
        }
        if (onErr) onErr("PDF rendering is unavailable in this environment.")
    }

    function resolveImageViaHost(fileUrl, onDone) {
        if (hostObj && hostObj.resolveRasterImage) {
            hostObj.resolveRasterImage(fileUrl, onDone)
        } else if (pageController && pageController.resolveRasterImage) {
            pageController.resolveRasterImage(fileUrl, onDone)
        } else if (onDone) {
            var plan = Logic.decideRasterImagePlan(fileUrl, false)
            onDone({ ok: plan.mode === "direct", source: plan.source, code: plan.mode === "direct" ? "ok" : plan.mode, reason: plan.reason })
        }
    }

    function showCachedPageIfReady(pageNum, widthPx) {
        var entry = Logic.safeMapGet(pageCache, String(pageNum))
        if (entry && entry.widthPx === widthPx && entry.sandboxUrl) {
            currentPageImageSource = entry.sandboxUrl
            currentPagePixelWidth = Number(entry.width || 0)
            currentPagePixelHeight = Number(entry.height || 0)
            busy = false
            statusText = Logic.formatPdfPageLabel(pageNum, totalPages)
            pageFlick.contentX = 0
            pageFlick.contentY = 0
            return true
        }
        return false
    }

    function ensurePageRendered(pageNum, widthPx, isPrimary) {
        if (!effCid || failed) return
        var existing = Logic.safeMapGet(pageCache, String(pageNum))
        if (existing && existing.widthPx === widthPx && existing.sandboxUrl) {
            if (isPrimary && pageNum === currentPage) {
                showCachedPageIfReady(pageNum, widthPx)
                prefetchNeighbors()
            }
            return
        }
        var flightKey = String(pageNum) + "@" + String(widthPx)
        if (Logic.safeMapGet(inFlightPages, flightKey)) return
        Logic.safeMapSet(inFlightPages, flightKey, true)

        var gen = renderGen
        if (isPrimary) {
            busy = true
            statusText = "Rendering page " + pageNum + "…"
        }

        invokeRenderPdfPage(pageNum, widthPx, function(reply) {
            if (inFlightPages) delete inFlightPages[flightKey]
            if (!viewAlive || gen !== renderGen) return
            if (!reply || !reply.file_url) {
                if (isPrimary) handleRenderFailure("PDF renderer returned no image.")
                return
            }
            var pagesCount = Number(reply.pages || 0)
            if (pagesCount > 0) totalPages = pagesCount
            var renderedW = Number(reply.width || 0)
            var renderedH = Number(reply.height || 0)
            var fileUrl = String(reply.file_url)

            resolveImageViaHost(fileUrl, function(imgRes) {
                if (!viewAlive || gen !== renderGen) {
                    if (imgRes && imgRes.ok && imgRes.source) releaseSandboxUrl(imgRes.source)
                    return
                }
                if (!imgRes || !imgRes.ok || !imgRes.source) {
                    if (isPrimary) {
                        handleRenderFailure((imgRes && imgRes.reason) ? String(imgRes.reason) : "Rendered PDF page could not be displayed.")
                    }
                    return
                }
                var prev = Logic.safeMapGet(pageCache, String(pageNum))
                if (prev && prev.sandboxUrl && prev.sandboxUrl !== imgRes.source) {
                    releaseSandboxUrl(prev.sandboxUrl)
                }
                Logic.safeMapSet(pageCache, String(pageNum), {
                    fileUrl: fileUrl,
                    sandboxUrl: imgRes.source,
                    width: renderedW,
                    height: renderedH,
                    widthPx: widthPx,
                })
                if (pageNum === currentPage && widthPx === activeRenderWidthPx) {
                    currentPageImageSource = imgRes.source
                    currentPagePixelWidth = renderedW
                    currentPagePixelHeight = renderedH
                    busy = false
                    statusText = Logic.formatPdfPageLabel(currentPage, totalPages)
                    pageFlick.contentX = 0
                    pageFlick.contentY = 0
                    evictDistantPages(currentPage)
                    prefetchNeighbors()
                } else {
                    evictDistantPages(currentPage)
                }
            })
        }, function(errMsg) {
            if (inFlightPages) delete inFlightPages[flightKey]
            if (!viewAlive || gen !== renderGen) return
            if (isPrimary) {
                handleRenderFailure(String(errMsg || "Could not render PDF page."))
            }
        })
    }

    function prefetchNeighbors() {
        if (totalPages <= 1 || failed) return
        var plan = Logic.computePdfLazyRenderPlan(currentPage, totalPages)
        for (var i = 1; i < plan.length; i++) {
            ensurePageRendered(plan[i], activeRenderWidthPx, false)
        }
    }

    function handleRenderFailure(reason) {
        busy = false
        failed = true
        failReason = Logic.sanitizeDisplayText(String(reason || "PDF rendering failed."), 200)
        statusText = failReason
        releaseAllCachedPages()
        renderFailed(failReason)
    }

    function resetAndLoadFirstPage() {
        renderGen += 1
        shelfReqGen += 1
        shelfBusy = false
        shelfStatusText = ""
        shelfStatusError = false
        releaseAllCachedPages()
        currentPage = 1
        totalPages = 0
        failed = false
        failReason = ""
        if (!effCid) {
            busy = false
            statusText = ""
            return
        }
        activeRenderWidthPx = targetWidthPx()
        busy = true
        statusText = "Rendering page 1…"
        ensurePageRendered(1, activeRenderWidthPx, true)
    }

    function goToPageDelta(delta) {
        if (failed) {
            statusText = failReason || "PDF could not be rendered inline."
            return
        }
        if (totalPages <= 0) {
            statusText = "Still loading page 1…"
            return
        }
        var step = Logic.stepPdfPage(currentPage, delta, totalPages)
        statusText = step.feedback
        if (!step.changed) return
        currentPage = step.page
        if (showCachedPageIfReady(currentPage, activeRenderWidthPx)) {
            evictDistantPages(currentPage)
            prefetchNeighbors()
        } else {
            ensurePageRendered(currentPage, activeRenderWidthPx, true)
        }
    }

    function goPreviousPage() {
        goToPageDelta(-1)
    }

    function goNextPage() {
        goToPageDelta(1)
    }

    function setZoomMode(nextMode) {
        var mode = (nextMode === "100%") ? "100%" : "fit"
        var label = mode === "100%" ? "100%" : "Fit width"
        if (zoomMode === mode) {
            statusText = "Zoom: " + label + (totalPages > 0 ? (" · " + Logic.formatPdfPageLabel(currentPage, totalPages)) : "")
            return
        }
        zoomMode = mode
        var nextW = targetWidthPx()
        if (failed) {
            statusText = "Zoom: " + label
            return
        }
        if (nextW !== activeRenderWidthPx) {
            renderGen += 1
            releaseAllCachedPages()
            activeRenderWidthPx = nextW
            statusText = "Rendering page " + currentPage + " (" + label + ")…"
            ensurePageRendered(currentPage, activeRenderWidthPx, true)
        } else {
            statusText = "Zoom: " + label + (totalPages > 0 ? (" · " + Logic.formatPdfPageLabel(currentPage, totalPages)) : "")
        }
    }

    function triggerSave() {
        statusText = "Preparing download for " + effFilename + "…"
        if (embedded && pageController && pageController.requestPdfSave) {
            pageController.requestPdfSave(effCid, effSha256, effFilename, effSource, effPath)
            return
        }
        saveRequested(effCid, effSha256, effFilename, effSource, effPath)
    }

    function triggerSaveToShelf() {
        if (shelfBusy) return
        var payload = Logic.buildShelfIncomingPayload({
            tabKind: embedded ? "" : pdfTabKind,
            tabHost: embedded ? "" : pdfTabHost,
            cid: effCid,
            rootCid: pdfRootCid,
            path: effPath,
            filename: effFilename,
            embedded: embedded,
        })
        if (!payload.ok) {
            shelfStatusError = true
            shelfStatusText = payload.error
            return
        }
        shelfBusy = true
        shelfStatusError = false
        shelfStatusText = Logic.SHELF_SENDING_MSG
        var gen = ++shelfReqGen
        var onDone = function(res) {
            if (!viewAlive || gen !== shelfReqGen) return
            shelfBusy = false
            shelfStatusError = !(res && res.ok)
            shelfStatusText = (res && res.message) ? String(res.message) : Logic.SHELF_NOT_INSTALLED_MSG
        }
        if (hostObj && hostObj.requestSaveToShelf) {
            hostObj.requestSaveToShelf(payload.source, payload.title, onDone)
            return
        }
        if (pageController && pageController.requestSaveToShelf) {
            pageController.requestSaveToShelf(payload.source, payload.title, onDone)
            return
        }
        onDone(Logic.interpretShelfQueueReply(false, "module not loaded"))
    }

    Keys.onLeftPressed: function(event) {
        goPreviousPage()
        event.accepted = true
    }
    Keys.onRightPressed: function(event) {
        goNextPage()
        event.accepted = true
    }
    Keys.onPressed: function(event) {
        if (event.key === Qt.Key_PageUp) {
            goPreviousPage()
            event.accepted = true
        } else if (event.key === Qt.Key_PageDown) {
            goNextPage()
            event.accepted = true
        }
    }

    onDocKeyChanged: {
        if (initialized) resetAndLoadFirstPage()
    }

    Component.onCompleted: {
        initialized = true
        if (effCid) resetAndLoadFirstPage()
    }

    Component.onDestruction: {
        viewAlive = false
        renderGen += 1
        shelfReqGen += 1
        releaseAllCachedPages()
    }

    // Debounced re-render on viewport resize when in Fit width mode.
    Timer {
        id: resizeRenderTimer
        interval: 220
        repeat: false
        onTriggered: {
            if (!pdfView.initialized || pdfView.failed || pdfView.zoomMode !== "fit" || !pdfView.effCid) return
            var nextW = pdfView.targetWidthPx()
            if (nextW !== pdfView.activeRenderWidthPx) {
                pdfView.renderGen += 1
                pdfView.releaseAllCachedPages()
                pdfView.activeRenderWidthPx = nextW
                pdfView.ensurePageRendered(pdfView.currentPage, nextW, true)
            }
        }
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // 1. Left-aligned Controls Bar (same visual grammar as the browser chrome)
        Rectangle {
            id: toolbarRect
            Layout.fillWidth: true
            implicitHeight: controlsCol.implicitHeight + 16
            color: pdfView.cardSurface
            border.width: 0

            ColumnLayout {
                id: controlsCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: 8
                spacing: 6

                Flow {
                    Layout.fillWidth: true
                    spacing: 8

                    // Previous button
                    Rectangle {
                        id: prevBtn
                        objectName: "lnsb.pdf.prev"
                        width: prevTxt.implicitWidth + 20
                        height: 30
                        radius: 6
                        color: pdfView.cardSurface
                        border.width: 1
                        border.color: prevBtn.activeFocus ? pdfView.focusRingColor : pdfView.cardLine
                        opacity: (pdfView.totalPages > 0 && pdfView.currentPage > 1 && !pdfView.failed) ? 1.0 : 0.55
                        activeFocusOnTab: true
                        Accessible.role: Accessible.Button
                        Accessible.name: "Previous page"
                        Accessible.onPressAction: pdfView.goPreviousPage()
                        Keys.onReturnPressed: function(e) { pdfView.goPreviousPage(); e.accepted = true }
                        Keys.onEnterPressed: function(e) { pdfView.goPreviousPage(); e.accepted = true }
                        Keys.onSpacePressed: function(e) { pdfView.goPreviousPage(); e.accepted = true }
                        Text {
                            id: prevTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "← Previous"
                            color: pdfView.cardInk
                            font.family: pdfView.sansFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            font.weight: Font.Medium
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                pdfView.forceActiveFocus()
                                pdfView.goPreviousPage()
                            }
                        }
                    }

                    // Page N of M indicator
                    Rectangle {
                        height: 30
                        width: pageCounterTxt.implicitWidth + 20
                        radius: 6
                        color: "transparent"
                        border.width: 1
                        border.color: pdfView.cardLine
                        Text {
                            id: pageCounterTxt
                            objectName: "lnsb.pdf.counter"
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: Logic.formatPdfPageLabel(pdfView.currentPage, pdfView.totalPages)
                            color: pdfView.cardInk
                            font.family: pdfView.monoFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                    }

                    // Next button
                    Rectangle {
                        id: nextBtn
                        objectName: "lnsb.pdf.next"
                        width: nextTxt.implicitWidth + 20
                        height: 30
                        radius: 6
                        color: pdfView.cardSurface
                        border.width: 1
                        border.color: nextBtn.activeFocus ? pdfView.focusRingColor : pdfView.cardLine
                        opacity: (pdfView.totalPages > 0 && pdfView.currentPage < pdfView.totalPages && !pdfView.failed) ? 1.0 : 0.55
                        activeFocusOnTab: true
                        Accessible.role: Accessible.Button
                        Accessible.name: "Next page"
                        Accessible.onPressAction: pdfView.goNextPage()
                        Keys.onReturnPressed: function(e) { pdfView.goNextPage(); e.accepted = true }
                        Keys.onEnterPressed: function(e) { pdfView.goNextPage(); e.accepted = true }
                        Keys.onSpacePressed: function(e) { pdfView.goNextPage(); e.accepted = true }
                        Text {
                            id: nextTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Next →"
                            color: pdfView.cardInk
                            font.family: pdfView.sansFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            font.weight: Font.Medium
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                pdfView.forceActiveFocus()
                                pdfView.goNextPage()
                            }
                        }
                    }

                    // Zoom: Fit width
                    Rectangle {
                        id: fitBtn
                        objectName: "lnsb.pdf.zoomFit"
                        width: fitTxt.implicitWidth + 20
                        height: 30
                        radius: 6
                        color: pdfView.zoomMode === "fit" ? pdfView.cardAccent : pdfView.cardSurface
                        border.width: 1
                        border.color: fitBtn.activeFocus ? pdfView.focusRingColor : (pdfView.zoomMode === "fit" ? pdfView.cardAccent : pdfView.cardLine)
                        activeFocusOnTab: true
                        Accessible.role: Accessible.Button
                        Accessible.name: "Zoom: Fit width"
                        Accessible.onPressAction: pdfView.setZoomMode("fit")
                        Keys.onReturnPressed: function(e) { pdfView.setZoomMode("fit"); e.accepted = true }
                        Keys.onEnterPressed: function(e) { pdfView.setZoomMode("fit"); e.accepted = true }
                        Keys.onSpacePressed: function(e) { pdfView.setZoomMode("fit"); e.accepted = true }
                        Text {
                            id: fitTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Fit width"
                            color: pdfView.zoomMode === "fit" ? "#0f172a" : pdfView.cardInk
                            font.family: pdfView.sansFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            font.weight: pdfView.zoomMode === "fit" ? Font.DemiBold : Font.Medium
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                pdfView.forceActiveFocus()
                                pdfView.setZoomMode("fit")
                            }
                        }
                    }

                    // Zoom: 100%
                    Rectangle {
                        id: actualBtn
                        objectName: "lnsb.pdf.zoom100"
                        width: actualTxt.implicitWidth + 20
                        height: 30
                        radius: 6
                        color: pdfView.zoomMode === "100%" ? pdfView.cardAccent : pdfView.cardSurface
                        border.width: 1
                        border.color: actualBtn.activeFocus ? pdfView.focusRingColor : (pdfView.zoomMode === "100%" ? pdfView.cardAccent : pdfView.cardLine)
                        activeFocusOnTab: true
                        Accessible.role: Accessible.Button
                        Accessible.name: "Zoom: 100 percent"
                        Accessible.onPressAction: pdfView.setZoomMode("100%")
                        Keys.onReturnPressed: function(e) { pdfView.setZoomMode("100%"); e.accepted = true }
                        Keys.onEnterPressed: function(e) { pdfView.setZoomMode("100%"); e.accepted = true }
                        Keys.onSpacePressed: function(e) { pdfView.setZoomMode("100%"); e.accepted = true }
                        Text {
                            id: actualTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "100%"
                            color: pdfView.zoomMode === "100%" ? "#0f172a" : pdfView.cardInk
                            font.family: pdfView.sansFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            font.weight: pdfView.zoomMode === "100%" ? Font.DemiBold : Font.Medium
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                pdfView.forceActiveFocus()
                                pdfView.setZoomMode("100%")
                            }
                        }
                    }

                    // Save to Downloads button
                    Rectangle {
                        id: saveBtn
                        objectName: "lnsb.pdf.save"
                        width: saveTxt.implicitWidth + 22
                        height: 30
                        radius: 6
                        color: "#1e66f5"
                        border.width: saveBtn.activeFocus ? 2 : 0
                        border.color: pdfView.focusRingColor
                        activeFocusOnTab: true
                        Accessible.role: Accessible.Button
                        Accessible.name: "Save " + pdfView.effFilename + " to Downloads"
                        Accessible.onPressAction: pdfView.triggerSave()
                        Keys.onReturnPressed: function(e) { pdfView.triggerSave(); e.accepted = true }
                        Keys.onEnterPressed: function(e) { pdfView.triggerSave(); e.accepted = true }
                        Keys.onSpacePressed: function(e) { pdfView.triggerSave(); e.accepted = true }
                        Text {
                            id: saveTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Save to Downloads"
                            color: "#ffffff"
                            font.family: pdfView.sansFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            font.weight: Font.DemiBold
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: pdfView.triggerSave()
                        }
                    }

                    // Save to my shelf button
                    Rectangle {
                        id: saveShelfBtn
                        objectName: "lnsb.pdf.saveShelf"
                        width: saveShelfTxt.implicitWidth + 22
                        height: 30
                        radius: 6
                        color: pdfView.cardSurface
                        border.width: saveShelfBtn.activeFocus ? 2 : 1
                        border.color: saveShelfBtn.activeFocus ? pdfView.focusRingColor : pdfView.cardAccent
                        enabled: !pdfView.shelfBusy
                        opacity: pdfView.shelfBusy ? 0.55 : 1.0
                        activeFocusOnTab: !pdfView.shelfBusy
                        Accessible.role: Accessible.Button
                        Accessible.name: "Save " + pdfView.effFilename + " to my shelf"
                        Accessible.onPressAction: if (!pdfView.shelfBusy) pdfView.triggerSaveToShelf()
                        Keys.onReturnPressed: function(e) { if (!pdfView.shelfBusy) pdfView.triggerSaveToShelf(); e.accepted = true }
                        Keys.onEnterPressed: function(e) { if (!pdfView.shelfBusy) pdfView.triggerSaveToShelf(); e.accepted = true }
                        Keys.onSpacePressed: function(e) { if (!pdfView.shelfBusy) pdfView.triggerSaveToShelf(); e.accepted = true }
                        Text {
                            id: saveShelfTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Save to my shelf"
                            color: pdfView.cardInk
                            font.family: pdfView.sansFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            font.weight: Font.DemiBold
                        }
                        MouseArea {
                            anchors.fill: parent
                            enabled: !pdfView.shelfBusy
                            cursorShape: pdfView.shelfBusy ? Qt.ArrowCursor : Qt.PointingHandCursor
                            onClicked: pdfView.triggerSaveToShelf()
                        }
                    }
                }

                // Left-aligned immediate status / filename feedback line
                Text {
                    id: statusLine
                    objectName: "lnsb.pdf.status"
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    text: pdfView.statusText
                        ? (pdfView.effTitle + "  ·  " + pdfView.statusText)
                        : pdfView.effTitle
                    color: pdfView.failed ? (pdfView.isDark ? "#fca5a5" : "#b91c1c") : pdfView.cardDim
                    font.family: pdfView.monoFont
                    font.pixelSize: Math.round(11 * pdfView.textZoom)
                    Accessible.role: Accessible.StaticText
                    Accessible.name: text
                }

                // Persistent Parallel Shelf hand-off status line
                Text {
                    id: shelfStatusLine
                    objectName: "lnsb.pdf.shelfStatus"
                    visible: pdfView.shelfStatusText !== ""
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    wrapMode: Text.WordWrap
                    text: pdfView.shelfStatusText
                    color: pdfView.shelfStatusError
                        ? (pdfView.isDark ? "#fca5a5" : "#b91c1c")
                        : (pdfView.isDark ? "#86efac" : "#15803d")
                    font.family: pdfView.sansFont
                    font.pixelSize: Math.round(12 * pdfView.textZoom)
                    font.weight: Font.Medium
                    Accessible.role: Accessible.StaticText
                    Accessible.name: text
                }
            }

            Rectangle {
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                height: 1
                color: pdfView.cardLine
            }
        }

        // 2. Page Viewport OR Fallback Card (embedded failure)
        Item {
            Layout.fillWidth: true
            Layout.fillHeight: true

            // Embedded fallback card ("not rendered inline" with Save to Downloads)
            Rectangle {
                id: embeddedFallbackCard
                visible: pdfView.failed && pdfView.embedded
                anchors.fill: parent
                color: pdfView.surfaceBg

                ColumnLayout {
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: 20
                    spacing: 10

                    Text {
                        Layout.fillWidth: true
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        text: pdfView.effFilename
                        color: pdfView.cardInk
                        font.family: pdfView.sansFont
                        font.pixelSize: Math.round(16 * pdfView.textZoom)
                        font.weight: Font.DemiBold
                    }
                    Text {
                        Layout.fillWidth: true
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        text: "Verified file from " + pdfView.effSource + ". This MIME type (application/pdf) is not rendered inline; you can save the verified file to your Downloads folder."
                        color: pdfView.cardInk
                        font.family: pdfView.sansFont
                        font.pixelSize: Math.round(13 * pdfView.textZoom)
                    }
                    Text {
                        visible: pdfView.failReason !== ""
                        Layout.fillWidth: true
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        text: pdfView.failReason
                        color: pdfView.cardDim
                        font.family: pdfView.monoFont
                        font.pixelSize: Math.round(11 * pdfView.textZoom)
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 10

                        Rectangle {
                            width: fbSaveTxt.implicitWidth + 24
                            height: 34
                            radius: 6
                            color: "#1e66f5"
                            Text {
                                id: fbSaveTxt
                                anchors.centerIn: parent
                                textFormat: Text.PlainText
                                text: "Save to Downloads"
                                color: "#ffffff"
                                font.family: pdfView.sansFont
                                font.pixelSize: Math.round(13 * pdfView.textZoom)
                                font.weight: Font.DemiBold
                            }
                            MouseArea {
                                anchors.fill: parent
                                cursorShape: Qt.PointingHandCursor
                                onClicked: pdfView.triggerSave()
                            }
                        }

                        Rectangle {
                            width: fbShelfTxt.implicitWidth + 24
                            height: 34
                            radius: 6
                            color: pdfView.cardSurface
                            border.width: 1
                            border.color: pdfView.cardAccent
                            enabled: !pdfView.shelfBusy
                            opacity: pdfView.shelfBusy ? 0.55 : 1.0
                            Accessible.role: Accessible.Button
                            Accessible.name: "Save " + pdfView.effFilename + " to my shelf"
                            Accessible.onPressAction: if (!pdfView.shelfBusy) pdfView.triggerSaveToShelf()
                            Text {
                                id: fbShelfTxt
                                anchors.centerIn: parent
                                textFormat: Text.PlainText
                                text: "Save to my shelf"
                                color: pdfView.cardInk
                                font.family: pdfView.sansFont
                                font.pixelSize: Math.round(13 * pdfView.textZoom)
                                font.weight: Font.DemiBold
                            }
                            MouseArea {
                                anchors.fill: parent
                                enabled: !pdfView.shelfBusy
                                cursorShape: pdfView.shelfBusy ? Qt.ArrowCursor : Qt.PointingHandCursor
                                onClicked: pdfView.triggerSaveToShelf()
                            }
                        }
                    }

                    Text {
                        visible: pdfView.shelfStatusText !== ""
                        Layout.fillWidth: true
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: pdfView.shelfStatusText
                        color: pdfView.shelfStatusError
                            ? (pdfView.isDark ? "#fca5a5" : "#b91c1c")
                            : (pdfView.isDark ? "#86efac" : "#15803d")
                        font.family: pdfView.sansFont
                        font.pixelSize: Math.round(12 * pdfView.textZoom)
                        font.weight: Font.Medium
                        Accessible.role: Accessible.StaticText
                        Accessible.name: text
                    }
                }
            }

            // Scrollable PDF page image viewport
            Flickable {
                id: pageFlick
                visible: !(pdfView.failed && pdfView.embedded)
                anchors.fill: parent
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                flickableDirection: pdfView.zoomMode === "100%" ? Flickable.HorizontalAndVerticalFlick : Flickable.VerticalFlick
                contentWidth: Math.max(width, pageImageWrap.width + 32)
                contentHeight: Math.max(height, pageImageWrap.height + 32)
                onWidthChanged: if (pdfView.zoomMode === "fit" && pdfView.initialized) resizeRenderTimer.restart()

                ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
                ScrollBar.horizontal: ScrollBar { policy: pdfView.zoomMode === "100%" ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }

                MouseArea {
                    anchors.fill: parent
                    onPressed: function(mouse) {
                        pdfView.forceActiveFocus()
                        mouse.accepted = false
                    }
                }

                Item {
                    id: pageImageWrap
                    readonly property real fitWidth: Math.max(200, pageFlick.width - 32)
                    readonly property real aspect: (pdfView.currentPagePixelWidth > 0 && pdfView.currentPagePixelHeight > 0)
                        ? (pdfView.currentPagePixelHeight / pdfView.currentPagePixelWidth)
                        : 1.3
                    // Sizes are in screen points; the image itself has (points x screen pixel ratio)
                    // pixels, so "100%" stays the same size on screen but is no longer blurry.
                    width: pdfView.zoomMode === "100%" ? Logic.PDF_ACTUAL_WIDTH : fitWidth
                    height: Math.round(width * aspect)
                    x: Math.max(16, Math.round((pageFlick.contentWidth - width) / 2))
                    y: 16

                    Rectangle {
                        anchors.fill: parent
                        color: "#ffffff"
                        border.width: 1
                        border.color: pdfView.cardLine
                        visible: pdfView.currentPageImageSource !== ""
                    }

                    // Page image strictly routed through SandboxImages (image://sandbox-media/...) on 0.4.1
                    Image {
                        id: pdfPageImg
                        objectName: "lnsb.pdf.pageImage"
                        anchors.fill: parent
                        source: pdfView.currentPageImageSource
                        fillMode: Image.PreserveAspectFit
                        smooth: true
                        asynchronous: true
                        cache: false
                        onStatusChanged: {
                            if (status === Image.Error && pdfView.currentPageImageSource !== "") {
                                pdfView.handleRenderFailure("Rendered PDF page image could not be decoded.")
                            }
                        }
                    }

                    // Busy overlay when rendering a page not yet in cache
                    Rectangle {
                        visible: pdfView.busy || (pdfView.currentPageImageSource === "" && !pdfView.failed)
                        anchors.centerIn: parent
                        width: Math.min(parent.width - 24, busyTxt.implicitWidth + 32)
                        height: busyTxt.implicitHeight + 20
                        radius: 8
                        color: pdfView.cardSurface
                        border.width: 1
                        border.color: pdfView.cardLine
                        Text {
                            id: busyTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: pdfView.statusText || ("Rendering page " + pdfView.currentPage + "…")
                            color: pdfView.cardInk
                            font.family: pdfView.monoFont
                            font.pixelSize: Math.round(12 * pdfView.textZoom)
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                    }
                }
            }
        }
    }
}
