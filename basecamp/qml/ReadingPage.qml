import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "logic.mjs" as Logic

// Native Qt Quick distraction-free Reading View for LNS Static Profile v1.
// Drops all page CSS colours, fonts, and layout; renders main content in a single column
// using the reader's persisted typography, spacing, width, image mode, and contrast theme.
Rectangle {
    id: readingPage

    property var doc: null
    property string pageKey: ""
    property int skippedUnverifiedCount: 0
    property var readingSettings: Logic.DEFAULT_READING_SETTINGS
    property string defaultSans: "Avenir Next"
    property string defaultMono: "Menlo"
    property string pageLang: ""
    property real uiScale: 1.0
    property var imageHost: null

    signal linkRequested(string href)
    signal settingsChanged(var nextSettings)
    signal closeRequested()
    signal copyAllRequested(string plainText)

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

    readonly property var normSettings: Logic.normalizeReadingSettings(readingSettings)
    readonly property var theme: Logic.getReadingTheme(normSettings.theme)
    readonly property string fontFamily: Logic.resolveReadingFontFamily(normSettings.font, defaultSans, defaultMono)
    readonly property string monoFamily: Logic.resolveReadingFontFamily("mono", defaultSans, defaultMono)
    readonly property int bodyFontSize: normSettings.fontSize
    readonly property var lineSpacingPreset: Logic.getReadingLineSpacing(normSettings.lineSpacing)
    readonly property var widthPreset: Logic.getReadingWidthPreset(normSettings.columnWidth)
    readonly property bool showImages: normSettings.imageMode === "show"
    readonly property real columnWidthPx: Logic.getReadingColumnWidthPx(normSettings.columnWidth, scrollView ? scrollView.width : width)
    readonly property var blocks: doc ? Logic.buildReadingBlocks(doc, {}) : []
    readonly property int effectiveSkippedCount: Math.max(
        Number(skippedUnverifiedCount || 0),
        (doc && doc.skipped_unverified) ? Number(doc.skipped_unverified) : 0
    )
    readonly property string effectiveLang: (doc && doc.lang) ? String(doc.lang) : pageLang
    readonly property string qtLocaleName: Logic.normalizeQtLocaleName(effectiveLang)
    readonly property string pageTitleText: (doc && doc.title) ? Logic.sanitizeDisplayText(doc.title, 200) : "Reading view"

    function sPx(size) {
        return Math.round(size * (uiScale > 0 ? uiScale : 1.0))
    }

    function qtAccessibleRole(roleKey) {
        if (roleKey === "heading") return Accessible.Heading
        if (roleKey === "link") return Accessible.Link
        if (roleKey === "graphic") return Accessible.Graphic
        if (roleKey === "paragraph") return Accessible.Paragraph
        if (roleKey === "staticText") return Accessible.StaticText
        if (roleKey === "list") return Accessible.List
        if (roleKey === "listItem") return Accessible.ListItem
        if (roleKey === "table") return Accessible.Table
        if (roleKey === "row") return Accessible.Row
        if (roleKey === "columnHeader") return Accessible.ColumnHeader
        if (roleKey === "rowHeader") return Accessible.RowHeader
        if (roleKey === "cell") return Accessible.Cell
        if (roleKey === "button") return Accessible.Button
        if (roleKey === "separator") return Accessible.Separator
        if (roleKey === "complementary") return Accessible.ComplementaryContent
        if (roleKey === "grouping") return Accessible.Grouping
        return Accessible.NoRole
    }

    function updateSetting(patch) {
        var next = Logic.normalizeReadingSettings(Object.assign({}, normSettings, patch || {}))
        settingsChanged(next)
    }

    function stepFontSize(delta) {
        updateSetting({ fontSize: Logic.clampReadingFontSize(normSettings.fontSize + delta) })
    }

    function cycleLineSpacing() {
        var nextKey = Logic.nextReadingPresetKey(Logic.READING_LINE_SPACING_PRESETS, normSettings.lineSpacing)
        updateSetting({ lineSpacing: nextKey })
    }

    function cycleColumnWidth() {
        var nextKey = Logic.nextReadingPresetKey(Logic.READING_WIDTH_PRESETS, normSettings.columnWidth)
        updateSetting({ columnWidth: nextKey })
    }

    function toggleImageMode() {
        updateSetting({ imageMode: showImages ? "alt" : "show" })
    }

    function activateLink(rawHref) {
        requestLink(rawHref, false)
    }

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

    onPageKeyChanged: {
        if (scrollView) scrollView.contentY = 0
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

    function handleTextScrollKey(event) {
        var mods = event.modifiers
        var hasCmdOrCtrl = (mods & Qt.ControlModifier) || (mods & Qt.MetaModifier) || (mods & Qt.AltModifier)
        var hasShift = (mods & Qt.ShiftModifier) !== 0
        if (hasCmdOrCtrl) return false
        if (event.key === Qt.Key_PageUp) { scrollByAction("pageUp"); event.accepted = true; return true }
        if (event.key === Qt.Key_PageDown) { scrollByAction("pageDown"); event.accepted = true; return true }
        if (event.key === Qt.Key_Space) { scrollByAction(hasShift ? "pageUp" : "pageDown"); event.accepted = true; return true }
        if (!hasShift && event.key === Qt.Key_Up) { scrollByAction("lineUp"); event.accepted = true; return true }
        if (!hasShift && event.key === Qt.Key_Down) { scrollByAction("lineDown"); event.accepted = true; return true }
        return false
    }

    function ensureItemVisible(targetItem) {
        if (!targetItem || !scrollView || !articleCol) return
        var pt = targetItem.mapToItem(articleCol, 0, 0)
        var nextY = Logic.computeEnsureVisibleY(
            scrollView.contentY,
            pt.y + 28,
            targetItem.height,
            scrollView.contentHeight,
            scrollView.height,
            28
        )
        if (Math.abs(nextY - scrollView.contentY) >= 1) {
            scrollView.contentY = nextY
        }
    }

    color: theme.bg

    // Reusable dual-contrast >=2px focus ring helper (always visible on every theme)
    Component {
        id: focusRingComp
        Rectangle {
            anchors.fill: parent
            anchors.margins: -2
            radius: (parent && parent.radius !== undefined) ? (parent.radius + 2) : 4
            color: "transparent"
            border.width: 2
            border.color: readingPage.theme.focusRing
            z: 99
            Accessible.ignored: true

            Rectangle {
                anchors.fill: parent
                anchors.margins: 2
                radius: Math.max(0, (parent.radius || 4) - 2)
                color: "transparent"
                border.width: 1
                border.color: readingPage.theme.focusRingHalo
                Accessible.ignored: true
            }
        }
    }

    // Reusable reading block delegate (used for main article column and nested <details> children)
    Component {
        id: readingBlockComp
        Item {
            id: blockRoot
            property var block: null
            property real colWidth: 680

            readonly property string bType: block ? String(block.type || "") : ""
            readonly property bool isHeading: bType === "heading"
            readonly property bool isParagraph: bType === "paragraph"
            readonly property bool isQuote: bType === "quote"
            readonly property bool isListItem: bType === "listItem"
            readonly property bool isCode: bType === "code"
            readonly property bool isTableRow: bType === "tableRow"
            readonly property bool isImage: bType === "image"
            readonly property bool isHr: bType === "hr"
            readonly property bool isDetails: bType === "details"

            readonly property bool isHiddenDecorativeImg: isImage && block && block.decorative && !readingPage.showImages
            readonly property bool hasQuoteChrome: !!(block && (isQuote || block.inQuote))
            readonly property real quoteIndent: hasQuoteChrome ? 18 : 0
            readonly property real listIndent: isListItem ? (Math.max(0, Number(block.depth || 0)) * 22) : 0
            readonly property real innerColWidth: Math.max(120, colWidth - quoteIndent - listIndent)

            readonly property int blockFontSize: isHeading
                ? Logic.computeReadingHeadingFontSize(readingPage.bodyFontSize, block ? block.level : 1)
                : (isCode
                    ? Math.max(12, Math.round(readingPage.bodyFontSize * 0.9))
                    : ((block && block.isCaption)
                        ? Math.max(12, Math.round(readingPage.bodyFontSize * 0.88))
                        : readingPage.bodyFontSize))

            readonly property bool hasSingleLink: !!(block && block.href && String(block.href).trim() !== "")
            readonly property var blockLinks: (block && !hasSingleLink) ? Logic.toArray(block.links) : []
            property int focusedLinkIndex: -1
            onBlockChanged: focusedLinkIndex = -1

            visible: !isHiddenDecorativeImg
            width: colWidth
            implicitHeight: {
                if (isHiddenDecorativeImg) return 0
                if (isHeading || isParagraph || isQuote || isListItem) return textBlockBox.implicitHeight
                if (isCode) return codeBlockRect.implicitHeight
                if (isTableRow) return tableRowCard.implicitHeight
                if (isImage) return imageBlockCol.implicitHeight
                if (isHr) return 16
                if (isDetails) return detailsBlockCol.implicitHeight
                return 0
            }
            height: implicitHeight

            // Left quote accent bar for blockquotes
            Rectangle {
                visible: blockRoot.hasQuoteChrome && !blockRoot.isHiddenDecorativeImg
                x: 0
                y: 2
                width: 4
                height: Math.max(0, blockRoot.height - 4)
                radius: 2
                color: readingPage.theme.quoteBar
                Accessible.ignored: true
            }

            // ── 1. TEXT-LIKE BLOCKS (Heading, Paragraph, Quote, List Item) ──
            Item {
                id: textBlockBox
                visible: blockRoot.isHeading || blockRoot.isParagraph || blockRoot.isQuote || blockRoot.isListItem
                x: blockRoot.quoteIndent + blockRoot.listIndent
                width: blockRoot.innerColWidth
                readonly property real topExtra: blockRoot.isHeading
                    ? Math.round(readingPage.bodyFontSize * (blockRoot.block && blockRoot.block.level === 1 ? 0.3 : 0.75))
                    : 0
                implicitHeight: topExtra + Math.max(textBlockEdit.implicitHeight, textBlockEdit.contentHeight)
                height: implicitHeight

                // List marker (visual only; listItem Accessible.name carries item text)
                Text {
                    id: listMarkerTxt
                    visible: blockRoot.isListItem
                    x: 0
                    y: textBlockBox.topExtra
                    width: visible ? Math.max(24, Math.round(readingPage.bodyFontSize * 1.4)) : 0
                    textFormat: Text.PlainText
                    text: (blockRoot.block && blockRoot.block.marker) ? String(blockRoot.block.marker) : "•"
                    color: readingPage.theme.muted
                    font.family: readingPage.fontFamily
                    font.pixelSize: blockRoot.blockFontSize
                    font.bold: true
                    // The item text uses a fixed line height, and Qt puts the extra space above the
                    // glyphs, so align the marker to the bottom of a first-line-high box.
                    height: Math.max(implicitHeight, Math.round(blockRoot.blockFontSize * readingPage.lineSpacingPreset.percent / 100))
                    verticalAlignment: Text.AlignBottom
                    Accessible.ignored: true
                }

                Item {
                    id: textEditWrap
                    x: listMarkerTxt.visible ? (listMarkerTxt.width + 6) : 0
                    y: textBlockBox.topExtra
                    width: Math.max(100, textBlockBox.width - x)
                    height: Math.max(textBlockEdit.implicitHeight, textBlockEdit.contentHeight)

                    TextEdit {
                        id: textBlockEdit
                        width: parent.width
                        readOnly: true
                        selectByMouse: true
                        selectByKeyboard: true
                        cursorVisible: false
                        activeFocusOnTab: false
                        textFormat: TextEdit.RichText
                        wrapMode: TextEdit.Wrap
                        topPadding: 0; bottomPadding: 0; leftPadding: 0; rightPadding: 0
                        color: readingPage.theme.fg
                        selectionColor: readingPage.theme.selectionBg
                        selectedTextColor: readingPage.theme.selectionFg
                        font.family: readingPage.fontFamily
                        font.pixelSize: blockRoot.blockFontSize
                        font.bold: blockRoot.isHeading || !!(blockRoot.block && blockRoot.block.isTerm)
                        font.italic: !!(blockRoot.block && blockRoot.block.isCaption)
                        text: (textBlockBox.visible && blockRoot.block)
                            ? Logic.formatReadingRunsHtml(blockRoot.block.runs, {
                                theme: readingPage.theme,
                                monoFamily: readingPage.monoFamily,
                                lineHeightPercent: readingPage.lineSpacingPreset.percent,
                                fontSizePx: blockRoot.blockFontSize,
                                focusedLinkIndex: blockRoot.focusedLinkIndex,
                                isHeading: blockRoot.isHeading,
                                isTerm: !!(blockRoot.block && blockRoot.block.isTerm)
                            })
                            : ""
                        onLinkActivated: function(link) {
                            readingPage.activateLink(link)
                        }
                        Keys.onPressed: function(event) {
                            readingPage.handleTextScrollKey(event)
                        }
                        Accessible.role: (blockRoot.block && blockRoot.block.a11y)
                            ? readingPage.qtAccessibleRole(blockRoot.block.a11y.roleKey)
                            : Accessible.Paragraph
                        Accessible.name: (blockRoot.block && blockRoot.block.a11y)
                            ? String(blockRoot.block.a11y.name || "")
                            : ""
                        Accessible.description: (blockRoot.block && blockRoot.block.a11y)
                            ? String(blockRoot.block.a11y.description || "")
                            : ""
                        Accessible.readOnly: true
                        Accessible.editable: false
                        // Avoid double-announcing when singleLinkFocusItem owns the Accessible.Link
                        Accessible.ignored: blockRoot.hasSingleLink

                        HoverHandler {
                            cursorShape: textBlockEdit.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor
                        }
                    }

                    // Dual-contrast focus ring when a single link or inline link in this block has keyboard focus
                    Loader {
                        anchors.fill: textEditWrap
                        z: 99
                        active: blockRoot.focusedLinkIndex >= 0
                        sourceComponent: focusRingComp
                    }

                    // Single-link keyboard & screen-reader companion item (no MouseArea so selection + click work on TextEdit)
                    Item {
                        id: singleLinkFocusItem
                        visible: textBlockBox.visible && blockRoot.hasSingleLink
                        anchors.fill: parent
                        activeFocusOnTab: visible
                        onActiveFocusChanged: {
                            if (activeFocus) {
                                blockRoot.focusedLinkIndex = 0
                                readingPage.ensureItemVisible(textEditWrap)
                            } else if (blockRoot.focusedLinkIndex === 0) {
                                blockRoot.focusedLinkIndex = -1
                            }
                        }
                        Keys.onReturnPressed: function(event) {
                            if (blockRoot.hasSingleLink) {
                                readingPage.activateLinkFromKeyboard(blockRoot.block.href)
                                event.accepted = true
                            }
                        }
                        Keys.onEnterPressed: function(event) {
                            if (blockRoot.hasSingleLink) {
                                readingPage.activateLinkFromKeyboard(blockRoot.block.href)
                                event.accepted = true
                            }
                        }
                        Keys.onSpacePressed: function(event) {
                            if (blockRoot.hasSingleLink) {
                                readingPage.activateLinkFromKeyboard(blockRoot.block.href)
                                event.accepted = true
                            }
                        }
                        Accessible.role: Accessible.Link
                        Accessible.name: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.name || "") : ""
                        Accessible.description: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.description || "") : ""
                        Accessible.focusable: visible
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: if (blockRoot.hasSingleLink) {
                            readingPage.activateLinkFromKeyboard(blockRoot.block.href)
                        }
                    }

                    // Inline links inside mixed-run paragraphs/headings/quotes/list items
                    Repeater {
                        model: textBlockBox.visible ? blockRoot.blockLinks : []
                        delegate: Item {
                            required property var modelData
                            required property int index
                            visible: textBlockBox.visible
                            anchors.fill: parent
                            activeFocusOnTab: true
                            onActiveFocusChanged: {
                                if (activeFocus) {
                                    blockRoot.focusedLinkIndex = index
                                    readingPage.ensureItemVisible(textEditWrap)
                                } else if (blockRoot.focusedLinkIndex === index) {
                                    blockRoot.focusedLinkIndex = -1
                                }
                            }
                            Keys.onReturnPressed: function(event) {
                                readingPage.activateLinkFromKeyboard(modelData.href)
                                event.accepted = true
                            }
                            Keys.onEnterPressed: function(event) {
                                readingPage.activateLinkFromKeyboard(modelData.href)
                                event.accepted = true
                            }
                            Keys.onSpacePressed: function(event) {
                                readingPage.activateLinkFromKeyboard(modelData.href)
                                event.accepted = true
                            }
                            Accessible.role: Accessible.Link
                            Accessible.name: modelData.label
                            Accessible.description: modelData.href
                            Accessible.focusable: true
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: readingPage.activateLinkFromKeyboard(modelData.href)
                        }
                    }
                }
            }

            // ── 2. CODE BLOCK (<pre>) — selectable plain text in monospace ──
            Rectangle {
                id: codeBlockRect
                visible: blockRoot.isCode
                x: blockRoot.quoteIndent
                width: blockRoot.innerColWidth
                implicitHeight: Math.max(codeBlockEdit.implicitHeight, codeBlockEdit.contentHeight) + 24
                height: implicitHeight
                radius: 8
                color: readingPage.theme.surface
                border.width: 1
                border.color: readingPage.theme.border

                TextEdit {
                    id: codeBlockEdit
                    x: 14
                    y: 12
                    width: Math.max(80, parent.width - 28)
                    readOnly: true
                    selectByMouse: true
                    selectByKeyboard: true
                    cursorVisible: false
                    activeFocusOnTab: false
                    textFormat: TextEdit.PlainText
                    wrapMode: TextEdit.Wrap
                    topPadding: 0; bottomPadding: 0; leftPadding: 0; rightPadding: 0
                    color: readingPage.theme.fg
                    selectionColor: readingPage.theme.selectionBg
                    selectedTextColor: readingPage.theme.selectionFg
                    font.family: readingPage.monoFamily
                    font.pixelSize: blockRoot.blockFontSize
                    text: (blockRoot.isCode && blockRoot.block) ? String(blockRoot.block.text || "") : ""
                    Keys.onPressed: function(event) {
                        readingPage.handleTextScrollKey(event)
                    }
                    Accessible.role: Accessible.StaticText
                    Accessible.name: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.name || "") : ""
                    Accessible.description: "Code block"
                    Accessible.readOnly: true
                    Accessible.editable: false

                    HoverHandler { cursorShape: Qt.IBeamCursor }
                }
            }

            // ── 3. TABLE SIMPLIFIED TO ROWS (stacked single-column row cards) ──
            Rectangle {
                id: tableRowCard
                visible: blockRoot.isTableRow
                x: blockRoot.quoteIndent
                width: blockRoot.innerColWidth
                implicitHeight: tableRowCol.implicitHeight + 20
                height: implicitHeight
                radius: 8
                color: (blockRoot.block && (blockRoot.block.rowIndex % 2 === 0)) ? readingPage.theme.surface : "transparent"
                border.width: 1
                border.color: readingPage.theme.border
                Accessible.role: Accessible.Row
                Accessible.name: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.name || "") : "Table row"

                Column {
                    id: tableRowCol
                    x: 12
                    y: 10
                    width: Math.max(80, parent.width - 24)
                    spacing: Math.max(6, Math.round(readingPage.bodyFontSize * 0.35))

                    Text {
                        visible: !!(blockRoot.isTableRow && blockRoot.block && blockRoot.block.isFirstRow && blockRoot.block.tableName && blockRoot.block.tableName !== "Table")
                        width: parent.width
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: (blockRoot.block && blockRoot.block.tableName) ? String(blockRoot.block.tableName) : ""
                        color: readingPage.theme.muted
                        font.family: readingPage.fontFamily
                        font.pixelSize: Math.max(12, Math.round(readingPage.bodyFontSize * 0.85))
                        font.bold: true
                        Accessible.role: Accessible.Heading
                        Accessible.name: text
                        Accessible.description: "Table caption"
                    }

                    Repeater {
                        model: (blockRoot.isTableRow && blockRoot.block) ? Logic.toArray(blockRoot.block.cells) : []
                        delegate: Item {
                            id: cellWrap
                            required property var modelData
                            readonly property bool cellSingleLink: !!(modelData && modelData.href && String(modelData.href).trim() !== "")
                            readonly property var cellLinks: (modelData && !cellSingleLink) ? Logic.toArray(modelData.links) : []
                            property int focusedCellLinkIdx: -1
                            width: tableRowCol.width
                            implicitHeight: Math.max(cellEdit.implicitHeight, cellEdit.contentHeight)
                            height: implicitHeight

                            readonly property var cellDisplayRuns: {
                                if (!modelData) return []
                                var baseRuns = Logic.toArray(modelData.runs)
                                if (modelData.headerLabel) {
                                    return [{
                                        text: String(modelData.headerLabel) + ": ",
                                        href: null,
                                        aria_label: null,
                                        font_weight: 700,
                                        font_style: "normal",
                                        text_decoration: "none",
                                        is_br: false,
                                        is_code: false
                                    }].concat(baseRuns)
                                }
                                return baseRuns
                            }

                            TextEdit {
                                id: cellEdit
                                width: parent.width
                                readOnly: true
                                selectByMouse: true
                                selectByKeyboard: true
                                cursorVisible: false
                                activeFocusOnTab: false
                                textFormat: TextEdit.RichText
                                wrapMode: TextEdit.Wrap
                                topPadding: 0; bottomPadding: 0; leftPadding: 0; rightPadding: 0
                                color: readingPage.theme.fg
                                selectionColor: readingPage.theme.selectionBg
                                selectedTextColor: readingPage.theme.selectionFg
                                font.family: readingPage.fontFamily
                                font.pixelSize: readingPage.bodyFontSize
                                font.bold: !!(cellWrap.modelData && cellWrap.modelData.isHeader)
                                text: Logic.formatReadingRunsHtml(cellWrap.cellDisplayRuns, {
                                    theme: readingPage.theme,
                                    monoFamily: readingPage.monoFamily,
                                    lineHeightPercent: readingPage.lineSpacingPreset.percent,
                                    fontSizePx: readingPage.bodyFontSize,
                                    focusedLinkIndex: cellWrap.focusedCellLinkIdx,
                                    isHeading: !!(cellWrap.modelData && cellWrap.modelData.isHeader)
                                })
                                onLinkActivated: function(link) {
                                    readingPage.activateLink(link)
                                }
                                Keys.onPressed: function(event) {
                                    readingPage.handleTextScrollKey(event)
                                }
                                Accessible.role: (cellWrap.modelData && cellWrap.modelData.a11y)
                                    ? readingPage.qtAccessibleRole(cellWrap.modelData.a11y.roleKey)
                                    : Accessible.Cell
                                Accessible.name: (cellWrap.modelData && cellWrap.modelData.a11y)
                                    ? String(cellWrap.modelData.a11y.name || "")
                                    : ""
                                Accessible.description: (cellWrap.modelData && cellWrap.modelData.a11y)
                                    ? String(cellWrap.modelData.a11y.description || "")
                                    : ""
                                Accessible.readOnly: true
                                Accessible.editable: false
                                Accessible.ignored: cellWrap.cellSingleLink

                                HoverHandler {
                                    cursorShape: cellEdit.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor
                                }
                            }

                            Loader {
                                anchors.fill: cellWrap
                                z: 99
                                active: cellWrap.focusedCellLinkIdx >= 0
                                sourceComponent: focusRingComp
                            }

                            Item {
                                visible: cellWrap.cellSingleLink
                                anchors.fill: parent
                                activeFocusOnTab: visible
                                onActiveFocusChanged: {
                                    if (activeFocus) {
                                        cellWrap.focusedCellLinkIdx = 0
                                        readingPage.ensureItemVisible(cellWrap)
                                    } else if (cellWrap.focusedCellLinkIdx === 0) {
                                        cellWrap.focusedCellLinkIdx = -1
                                    }
                                }
                                Keys.onReturnPressed: function(event) { readingPage.activateLinkFromKeyboard(cellWrap.modelData.href); event.accepted = true }
                                Keys.onEnterPressed: function(event) { readingPage.activateLinkFromKeyboard(cellWrap.modelData.href); event.accepted = true }
                                Keys.onSpacePressed: function(event) { readingPage.activateLinkFromKeyboard(cellWrap.modelData.href); event.accepted = true }
                                Accessible.role: Accessible.Link
                                Accessible.name: (cellWrap.modelData && cellWrap.modelData.a11y) ? String(cellWrap.modelData.a11y.name || "") : ""
                                Accessible.description: cellWrap.modelData ? String(cellWrap.modelData.href || "") : ""
                                Accessible.focusable: visible
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: readingPage.activateLinkFromKeyboard(cellWrap.modelData.href)
                            }

                            Repeater {
                                model: cellWrap.cellLinks
                                delegate: Item {
                                    required property var modelData
                                    required property int index
                                    anchors.fill: parent
                                    activeFocusOnTab: true
                                    onActiveFocusChanged: {
                                        if (activeFocus) {
                                            cellWrap.focusedCellLinkIdx = index
                                            readingPage.ensureItemVisible(cellWrap)
                                        } else if (cellWrap.focusedCellLinkIdx === index) {
                                            cellWrap.focusedCellLinkIdx = -1
                                        }
                                    }
                                    Keys.onReturnPressed: function(event) { readingPage.activateLinkFromKeyboard(modelData.href); event.accepted = true }
                                    Keys.onEnterPressed: function(event) { readingPage.activateLinkFromKeyboard(modelData.href); event.accepted = true }
                                    Keys.onSpacePressed: function(event) { readingPage.activateLinkFromKeyboard(modelData.href); event.accepted = true }
                                    Accessible.role: Accessible.Link
                                    Accessible.name: modelData.label
                                    Accessible.description: modelData.href
                                    Accessible.focusable: true
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: readingPage.activateLinkFromKeyboard(modelData.href)
                                }
                            }
                        }
                    }
                }
            }

            // ── 4. IMAGE / SVG BLOCK (Alt text by default, or verified image/SVG by user choice) ──
            Column {
                id: imageBlockCol
                visible: blockRoot.isImage && !blockRoot.isHiddenDecorativeImg
                x: blockRoot.quoteIndent
                width: blockRoot.innerColWidth
                spacing: 8

                readonly property bool isSvgMedia: !!(blockRoot.block && blockRoot.block.mediaKind === "svg")
                readonly property string imgUrl: (blockRoot.block && blockRoot.block.fileUrl) ? String(blockRoot.block.fileUrl) : ""
                readonly property bool canDrawRaster: readingPage.showImages && !isSvgMedia && imgUrl !== ""
                readonly property string activeRasterFileUrl: canDrawRaster ? imgUrl : ""
                property string resolvedImgSource: ""
                property string unavailableReason: ""
                property int imgReqGen: 0
                property bool imgAlive: true
                property bool imgReadyInit: false

                function releaseAcquiredImgSource() {
                    var prev = resolvedImgSource
                    resolvedImgSource = ""
                    if (prev !== "") readingPage.releaseRasterImage(prev)
                }

                function handleImageDecodeError() {
                    releaseAcquiredImgSource()
                    unavailableReason = "image could not be displayed"
                }

                function refreshImgSource() {
                    imgReqGen += 1
                    var gen = imgReqGen
                    releaseAcquiredImgSource()
                    unavailableReason = ""
                    if (activeRasterFileUrl === "") return
                    readingPage.resolveRasterImage(activeRasterFileUrl, function(res) {
                        if (!imgAlive || gen !== imgReqGen) {
                            if (res && res.ok && res.source) readingPage.releaseRasterImage(res.source)
                            return
                        }
                        if (res && res.ok && res.source) {
                            resolvedImgSource = res.source
                            unavailableReason = ""
                        } else {
                            resolvedImgSource = ""
                            unavailableReason = (res && res.reason) ? String(res.reason) : "image unavailable"
                        }
                    })
                }

                onActiveRasterFileUrlChanged: if (imgReadyInit) refreshImgSource()
                Component.onCompleted: {
                    imgReadyInit = true
                    refreshImgSource()
                }
                Component.onDestruction: {
                    imgAlive = false
                    imgReqGen += 1
                    releaseAcquiredImgSource()
                }

                readonly property bool canDrawSvg: readingPage.showImages && isSvgMedia && blockRoot.block && Logic.toArray(blockRoot.block.ops).length > 0
                readonly property bool rasterReady: readerImgLoader.item !== null && readerImgLoader.item.status === Image.Ready
                readonly property bool visualShown: (canDrawRaster && rasterReady) || canDrawSvg
                readonly property string altLabel: {
                    var baseLabel = "Image (no description provided)"
                    if (!blockRoot.block) baseLabel = ""
                    else if (blockRoot.block.displayAlt) baseLabel = String(blockRoot.block.displayAlt)
                    else if (blockRoot.hasSingleLink) baseLabel = "Image link (" + String(blockRoot.block.href) + ")"
                    if (!visualShown && unavailableReason !== "") {
                        return Logic.formatImagePlaceholderText(baseLabel, unavailableReason)
                    }
                    return baseLabel
                }

                // Visual raster image frame (only active when user selected Show Images and file:// URL is ready)
                Rectangle {
                    id: visualImgBox
                    visible: imageBlockCol.canDrawRaster
                    readonly property real natW: (blockRoot.block && blockRoot.block.naturalWidth > 0)
                        ? Number(blockRoot.block.naturalWidth)
                        : (readerImgLoader.item ? readerImgLoader.item.implicitWidth : 0)
                    readonly property real natH: (blockRoot.block && blockRoot.block.naturalHeight > 0)
                        ? Number(blockRoot.block.naturalHeight)
                        : (readerImgLoader.item ? readerImgLoader.item.implicitHeight : 0)
                    readonly property var decodeCap: Logic.computeImageSourceSizeCap(blockRoot.innerColWidth, {}, 1.0)
                    width: natW > 0 ? Math.min(blockRoot.innerColWidth, Logic.clampCanvasDim(natW, Logic.MAX_IMAGE_DIM)) : blockRoot.innerColWidth
                    height: imageBlockCol.rasterReady
                        ? ((natW > 0 && natH > 0) ? Logic.clampCanvasDim(Math.max(24, Math.round(width * natH / natW)), Logic.MAX_IMAGE_DIM) : 220)
                        : 0
                    radius: 6
                    clip: true
                    color: "transparent"
                    activeFocusOnTab: visible && imageBlockCol.rasterReady && blockRoot.hasSingleLink
                    onActiveFocusChanged: if (activeFocus) readingPage.ensureItemVisible(visualImgBox)
                    Keys.onReturnPressed: function(event) { if (blockRoot.hasSingleLink) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true } }
                    Keys.onEnterPressed: function(event) { if (blockRoot.hasSingleLink) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true } }
                    Keys.onSpacePressed: function(event) { if (blockRoot.hasSingleLink) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true } }
                    Accessible.role: (blockRoot.block && blockRoot.block.a11y)
                        ? readingPage.qtAccessibleRole(blockRoot.block.a11y.roleKey)
                        : Accessible.Graphic
                    Accessible.name: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.name || "") : "image"
                    Accessible.description: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.description || "") : ""
                    Accessible.ignored: !!(blockRoot.block && blockRoot.block.a11y && blockRoot.block.a11y.ignored)
                    Accessible.focusable: visible && imageBlockCol.rasterReady && blockRoot.hasSingleLink
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: if (blockRoot.hasSingleLink) readingPage.activateLinkFromKeyboard(blockRoot.block.href)

                    Loader {
                        id: readerImgLoader
                        anchors.fill: parent
                        active: imageBlockCol.canDrawRaster && imageBlockCol.resolvedImgSource !== ""
                        sourceComponent: Image {
                            source: imageBlockCol.resolvedImgSource
                            sourceSize.width: visualImgBox.decodeCap.width
                            sourceSize.height: visualImgBox.decodeCap.height
                            fillMode: Image.PreserveAspectFit
                            smooth: true
                            asynchronous: true
                            onStatusChanged: {
                                if (status === Image.Error) imageBlockCol.handleImageDecodeError()
                            }
                        }
                    }
                    MouseArea {
                        visible: blockRoot.hasSingleLink && imageBlockCol.rasterReady
                        anchors.fill: parent
                        cursorShape: Qt.PointingHandCursor
                        onClicked: readingPage.activateLink(blockRoot.block.href)
                    }
                    Loader { anchors.fill: parent; active: visualImgBox.activeFocus; sourceComponent: focusRingComp }
                }

                // Visual SVG Canvas (only active when user selected Show Images)
                Canvas {
                    id: readerSvgCanvas
                    visible: imageBlockCol.canDrawSvg
                    readonly property var svgObj: imageBlockCol.canDrawSvg ? {
                        vb_x: blockRoot.block.vbX,
                        vb_y: blockRoot.block.vbY,
                        vb_w: blockRoot.block.vbW,
                        vb_h: blockRoot.block.vbH,
                        ops: blockRoot.block.ops
                    } : null
                    width: {
                        var nw = (blockRoot.block && blockRoot.block.naturalWidth > 0) ? Number(blockRoot.block.naturalWidth) : blockRoot.innerColWidth
                        return Logic.clampCanvasDim(Math.min(blockRoot.innerColWidth, nw), Logic.MAX_SVG_CANVAS_DIM)
                    }
                    height: {
                        if (blockRoot.block && blockRoot.block.vbW > 0 && blockRoot.block.vbH > 0) {
                            return Logic.clampCanvasDim(Math.max(24, Math.round(width * Number(blockRoot.block.vbH) / Number(blockRoot.block.vbW))), Logic.MAX_SVG_CANVAS_DIM)
                        }
                        return 120
                    }
                    renderStrategy: Canvas.Cooperative
                    activeFocusOnTab: visible && blockRoot.hasSingleLink
                    onActiveFocusChanged: if (activeFocus) readingPage.ensureItemVisible(readerSvgCanvas)
                    Keys.onReturnPressed: function(event) { if (blockRoot.hasSingleLink) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true } }
                    Keys.onEnterPressed: function(event) { if (blockRoot.hasSingleLink) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true } }
                    Keys.onSpacePressed: function(event) { if (blockRoot.hasSingleLink) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true } }
                    Accessible.role: (blockRoot.block && blockRoot.block.a11y)
                        ? readingPage.qtAccessibleRole(blockRoot.block.a11y.roleKey)
                        : Accessible.Graphic
                    Accessible.name: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.name || "") : "image"
                    Accessible.description: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.description || "") : ""
                    Accessible.ignored: !!(blockRoot.block && blockRoot.block.a11y && blockRoot.block.a11y.ignored)
                    Accessible.focusable: visible && blockRoot.hasSingleLink
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: if (blockRoot.hasSingleLink) readingPage.activateLinkFromKeyboard(blockRoot.block.href)
                    onPaint: {
                        if (!visible || !svgObj) return
                        var ctx = getContext("2d")
                        Logic.drawSvgToCanvas(ctx, svgObj, width, height)
                    }
                    onAvailableChanged: if (available && visible) requestPaint()
                    onSvgObjChanged: if (visible) requestPaint()
                    onWidthChanged: if (visible) requestPaint()
                    onHeightChanged: if (visible) requestPaint()
                    Component.onCompleted: if (visible) requestPaint()
                    MouseArea {
                        visible: blockRoot.hasSingleLink
                        anchors.fill: parent
                        cursorShape: Qt.PointingHandCursor
                        onClicked: readingPage.activateLink(blockRoot.block.href)
                    }
                    Loader { anchors.fill: parent; active: readerSvgCanvas.activeFocus; sourceComponent: focusRingComp }
                }

                // Alt-text box (shown in Alt-text mode, when image is unavailable, or as caption under shown image)
                Rectangle {
                    id: altTextCard
                    visible: !imageBlockCol.visualShown || (blockRoot.block && blockRoot.block.displayAlt !== "")
                    width: blockRoot.innerColWidth
                    implicitHeight: Math.max(altBlockEdit.implicitHeight, altBlockEdit.contentHeight) + 18
                    height: implicitHeight
                    radius: 8
                    color: readingPage.theme.surface
                    border.width: 1
                    border.color: readingPage.theme.border

                    readonly property bool altOwnsLink: !imageBlockCol.visualShown && blockRoot.hasSingleLink
                    property bool altLinkFocused: false

                    TextEdit {
                        id: altBlockEdit
                        x: 12
                        y: 9
                        width: Math.max(80, parent.width - 24)
                        readOnly: true
                        selectByMouse: true
                        selectByKeyboard: true
                        cursorVisible: false
                        activeFocusOnTab: false
                        textFormat: TextEdit.RichText
                        wrapMode: TextEdit.Wrap
                        topPadding: 0; bottomPadding: 0; leftPadding: 0; rightPadding: 0
                        color: readingPage.theme.muted
                        selectionColor: readingPage.theme.selectionBg
                        selectedTextColor: readingPage.theme.selectionFg
                        font.family: readingPage.fontFamily
                        font.pixelSize: Math.max(13, Math.round(readingPage.bodyFontSize * 0.9))
                        text: Logic.formatReadingRunsHtml([
                            {
                                text: (imageBlockCol.visualShown ? "Caption: " : "Image: "),
                                href: null,
                                font_weight: 700,
                                font_style: "normal",
                                text_decoration: "none",
                                is_br: false,
                                is_code: false
                            },
                            {
                                text: imageBlockCol.altLabel,
                                href: altTextCard.altOwnsLink ? blockRoot.block.href : null,
                                font_weight: 400,
                                font_style: "italic",
                                text_decoration: "none",
                                is_br: false,
                                is_code: false
                            }
                        ], {
                            theme: readingPage.theme,
                            monoFamily: readingPage.monoFamily,
                            lineHeightPercent: readingPage.lineSpacingPreset.percent,
                            fontSizePx: Math.max(13, Math.round(readingPage.bodyFontSize * 0.9)),
                            focusedLinkIndex: altTextCard.altLinkFocused ? 0 : -1
                        })
                        onLinkActivated: function(link) { readingPage.activateLink(link) }
                        Keys.onPressed: function(event) { readingPage.handleTextScrollKey(event) }
                        Accessible.role: imageBlockCol.visualShown ? Accessible.StaticText : Accessible.Graphic
                        Accessible.name: imageBlockCol.altLabel
                        Accessible.description: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.description || "") : ""
                        Accessible.readOnly: true
                        Accessible.editable: false
                        Accessible.ignored: altTextCard.altOwnsLink || imageBlockCol.visualShown

                        HoverHandler {
                            cursorShape: altBlockEdit.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor
                        }
                    }

                    Item {
                        visible: altTextCard.visible && altTextCard.altOwnsLink
                        anchors.fill: parent
                        activeFocusOnTab: visible
                        onActiveFocusChanged: {
                            altTextCard.altLinkFocused = activeFocus
                            if (activeFocus) readingPage.ensureItemVisible(altTextCard)
                        }
                        Keys.onReturnPressed: function(event) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true }
                        Keys.onEnterPressed: function(event) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true }
                        Keys.onSpacePressed: function(event) { readingPage.activateLinkFromKeyboard(blockRoot.block.href); event.accepted = true }
                        Accessible.role: Accessible.Link
                        Accessible.name: imageBlockCol.altLabel
                        Accessible.description: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.description || "") : ""
                        Accessible.focusable: visible
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: readingPage.activateLinkFromKeyboard(blockRoot.block.href)
                    }

                    Loader { anchors.fill: parent; active: altTextCard.altLinkFocused; sourceComponent: focusRingComp }
                }
            }

            // ── 5. HORIZONTAL RULE (<hr>) ──
            Item {
                visible: blockRoot.isHr
                x: blockRoot.quoteIndent
                width: blockRoot.innerColWidth
                height: 16
                Accessible.role: Accessible.Separator
                Accessible.name: (blockRoot.block && blockRoot.block.a11y) ? String(blockRoot.block.a11y.name || "") : ""
                Accessible.ignored: !!(blockRoot.block && blockRoot.block.a11y && blockRoot.block.a11y.ignored)

                Rectangle {
                    anchors.verticalCenter: parent.verticalCenter
                    width: parent.width
                    height: 1
                    color: readingPage.theme.border
                    Accessible.ignored: true
                }
            }

            // ── 6. COLLAPSIBLE DETAILS (<details>/<summary>) ──
            Column {
                id: detailsBlockCol
                visible: blockRoot.isDetails
                x: blockRoot.quoteIndent
                width: blockRoot.innerColWidth
                spacing: 10
                property bool expanded: !!(blockRoot.block && blockRoot.block.open)

                Rectangle {
                    id: detailsToggleBtn
                    width: detailsBlockCol.width
                    implicitHeight: detailsToggleRow.implicitHeight + 16
                    height: implicitHeight
                    radius: 8
                    color: readingPage.theme.surface
                    border.width: 1
                    border.color: readingPage.theme.border
                    activeFocusOnTab: blockRoot.isDetails
                    onActiveFocusChanged: if (activeFocus) readingPage.ensureItemVisible(detailsToggleBtn)
                    Keys.onReturnPressed: function(event) { detailsBlockCol.expanded = !detailsBlockCol.expanded; event.accepted = true }
                    Keys.onEnterPressed: function(event) { detailsBlockCol.expanded = !detailsBlockCol.expanded; event.accepted = true }
                    Keys.onSpacePressed: function(event) { detailsBlockCol.expanded = !detailsBlockCol.expanded; event.accepted = true }
                    Accessible.role: Accessible.Button
                    Accessible.name: (blockRoot.block && blockRoot.block.summaryText) ? String(blockRoot.block.summaryText) : "Details"
                    Accessible.description: detailsBlockCol.expanded ? "Expanded disclosure section" : "Collapsed disclosure section"
                    Accessible.checkable: true
                    Accessible.checked: detailsBlockCol.expanded
                    Accessible.focusable: blockRoot.isDetails
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: detailsBlockCol.expanded = !detailsBlockCol.expanded
                    Accessible.onToggleAction: detailsBlockCol.expanded = !detailsBlockCol.expanded

                    Row {
                        id: detailsToggleRow
                        x: 12
                        y: 8
                        width: Math.max(60, parent.width - 24)
                        spacing: 8

                        Text {
                            textFormat: Text.PlainText
                            text: detailsBlockCol.expanded ? "▾" : "▸"
                            color: readingPage.theme.fg
                            font.family: readingPage.fontFamily
                            font.pixelSize: readingPage.bodyFontSize
                            font.bold: true
                            Accessible.ignored: true
                        }
                        Text {
                            width: Math.max(40, parent.width - 24)
                            textFormat: Text.PlainText
                            wrapMode: Text.WordWrap
                            text: (blockRoot.block && blockRoot.block.summaryText) ? String(blockRoot.block.summaryText) : "Details"
                            color: readingPage.theme.fg
                            font.family: readingPage.fontFamily
                            font.pixelSize: readingPage.bodyFontSize
                            font.bold: true
                            Accessible.ignored: true
                        }
                    }

                    MouseArea {
                        anchors.fill: parent
                        cursorShape: Qt.PointingHandCursor
                        onClicked: detailsBlockCol.expanded = !detailsBlockCol.expanded
                    }
                    Loader { anchors.fill: parent; active: detailsToggleBtn.activeFocus; sourceComponent: focusRingComp }
                }

                Column {
                    id: detailsChildrenCol
                    visible: detailsBlockCol.expanded
                    x: 16
                    width: Math.max(100, detailsBlockCol.width - 16)
                    spacing: Math.round(readingPage.bodyFontSize * 0.6)

                    Repeater {
                        model: (blockRoot.isDetails && detailsBlockCol.expanded && blockRoot.block)
                            ? Logic.toArray(blockRoot.block.blocks)
                            : []
                        delegate: Loader {
                            required property var modelData
                            visible: !(modelData && modelData.type === "image" && modelData.decorative && !readingPage.showImages)
                            width: detailsChildrenCol.width
                            sourceComponent: readingBlockComp
                            onLoaded: {
                                item.colWidth = Qt.binding(function() { return detailsChildrenCol.width })
                                item.block = modelData
                            }
                        }
                    }
                }
            }
        }
    }

    // Document locale & accessibility scope (matches StaticPage.qml)
    Control {
        id: pageLocaleScope
        anchors.fill: parent
        padding: 0
        background: null
        locale: readingPage.qtLocaleName ? Qt.locale(readingPage.qtLocaleName) : Qt.locale()
        Accessible.role: Accessible.Document
        Accessible.name: readingPage.pageTitleText + " — Reading view"
        Accessible.description: readingPage.effectiveLang ? ("Language: " + readingPage.effectiveLang) : ""

        contentItem: ColumnLayout {
            spacing: 0

            // ── Top Reading View Controls Toolbar (Chrome Reading Mode style) ──
            Rectangle {
                id: readerControlsBar
                Layout.fillWidth: true
                implicitHeight: controlsFlow.implicitHeight + sPx(16)
                color: readingPage.theme.surface
                Accessible.role: Accessible.ToolBar
                Accessible.name: "Reading view settings"

                Flow {
                    id: controlsFlow
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: sPx(8)
                    spacing: sPx(8)

                    // 1. Font family selector (Sans / Serif / Mono)
                    Row {
                        spacing: sPx(4)
                        Accessible.role: Accessible.Grouping
                        Accessible.name: "Font family"

                        Repeater {
                            model: Logic.READING_FONT_PRESETS
                            delegate: Rectangle {
                                id: fontBtn
                                required property var modelData
                                readonly property bool selected: readingPage.normSettings.font === modelData.key
                                width: Math.max(sPx(48), fontBtnTxt.implicitWidth + sPx(14))
                                height: sPx(28)
                                radius: sPx(6)
                                color: selected ? readingPage.theme.fg : readingPage.theme.bg
                                border.width: 1
                                border.color: readingPage.theme.border
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { readingPage.updateSetting({ font: modelData.key }); event.accepted = true }
                                Keys.onEnterPressed: function(event) { readingPage.updateSetting({ font: modelData.key }); event.accepted = true }
                                Keys.onSpacePressed: function(event) { readingPage.updateSetting({ font: modelData.key }); event.accepted = true }
                                Accessible.role: Accessible.RadioButton
                                Accessible.checkable: true
                                Accessible.checked: selected
                                Accessible.name: "Font: " + modelData.label
                                Accessible.description: modelData.description
                                Accessible.focusable: true
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: readingPage.updateSetting({ font: modelData.key })

                                Text {
                                    id: fontBtnTxt
                                    anchors.centerIn: parent
                                    textFormat: Text.PlainText
                                    text: modelData.label
                                    color: fontBtn.selected ? readingPage.theme.bg : readingPage.theme.fg
                                    font.family: Logic.resolveReadingFontFamily(modelData.key, readingPage.defaultSans, readingPage.defaultMono)
                                    font.pixelSize: sPx(12)
                                    font.bold: fontBtn.selected
                                    Accessible.ignored: true
                                }
                                MouseArea {
                                    anchors.fill: parent
                                    cursorShape: Qt.PointingHandCursor
                                    onClicked: readingPage.updateSetting({ font: modelData.key })
                                }
                                Loader { anchors.fill: parent; active: fontBtn.activeFocus; sourceComponent: focusRingComp }
                            }
                        }
                    }

                    // 2. Text size controls (A− / size / A+, 14–40 px)
                    Row {
                        spacing: sPx(4)
                        Accessible.role: Accessible.Grouping
                        Accessible.name: "Text size"

                        Rectangle {
                            id: decSizeBtn
                            readonly property bool canDec: readingPage.bodyFontSize > Logic.READING_FONT_SIZE_MIN
                            width: sPx(32); height: sPx(28); radius: sPx(6)
                            color: readingPage.theme.bg
                            border.width: 1; border.color: readingPage.theme.border
                            opacity: canDec ? 1.0 : 0.45
                            activeFocusOnTab: canDec
                            Keys.onReturnPressed: function(event) { if (canDec) { readingPage.stepFontSize(-Logic.READING_FONT_SIZE_STEP); event.accepted = true } }
                            Keys.onEnterPressed: function(event) { if (canDec) { readingPage.stepFontSize(-Logic.READING_FONT_SIZE_STEP); event.accepted = true } }
                            Keys.onSpacePressed: function(event) { if (canDec) { readingPage.stepFontSize(-Logic.READING_FONT_SIZE_STEP); event.accepted = true } }
                            Accessible.role: Accessible.Button
                            Accessible.name: "Decrease text size"
                            Accessible.description: "Current size " + readingPage.bodyFontSize + " pixels (minimum 14)"
                            Accessible.focusable: canDec
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: if (canDec) readingPage.stepFontSize(-Logic.READING_FONT_SIZE_STEP)
                            Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "A−"; color: readingPage.theme.fg; font.pixelSize: sPx(12); font.bold: true; Accessible.ignored: true }
                            MouseArea { anchors.fill: parent; enabled: decSizeBtn.canDec; cursorShape: Qt.PointingHandCursor; onClicked: readingPage.stepFontSize(-Logic.READING_FONT_SIZE_STEP) }
                            Loader { anchors.fill: parent; active: decSizeBtn.activeFocus; sourceComponent: focusRingComp }
                        }

                        Rectangle {
                            width: Math.max(sPx(44), sizeValTxt.implicitWidth + sPx(10)); height: sPx(28); radius: sPx(6)
                            color: "transparent"
                            Accessible.role: Accessible.StaticText
                            Accessible.name: "Text size " + readingPage.bodyFontSize + " pixels"
                            Text {
                                id: sizeValTxt
                                anchors.centerIn: parent
                                textFormat: Text.PlainText
                                text: readingPage.bodyFontSize + "px"
                                color: readingPage.theme.fg
                                font.family: readingPage.monoFamily
                                font.pixelSize: sPx(12)
                                font.bold: true
                                Accessible.ignored: true
                            }
                        }

                        Rectangle {
                            id: incSizeBtn
                            readonly property bool canInc: readingPage.bodyFontSize < Logic.READING_FONT_SIZE_MAX
                            width: sPx(32); height: sPx(28); radius: sPx(6)
                            color: readingPage.theme.bg
                            border.width: 1; border.color: readingPage.theme.border
                            opacity: canInc ? 1.0 : 0.45
                            activeFocusOnTab: canInc
                            Keys.onReturnPressed: function(event) { if (canInc) { readingPage.stepFontSize(Logic.READING_FONT_SIZE_STEP); event.accepted = true } }
                            Keys.onEnterPressed: function(event) { if (canInc) { readingPage.stepFontSize(Logic.READING_FONT_SIZE_STEP); event.accepted = true } }
                            Keys.onSpacePressed: function(event) { if (canInc) { readingPage.stepFontSize(Logic.READING_FONT_SIZE_STEP); event.accepted = true } }
                            Accessible.role: Accessible.Button
                            Accessible.name: "Increase text size"
                            Accessible.description: "Current size " + readingPage.bodyFontSize + " pixels (maximum 40)"
                            Accessible.focusable: canInc
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: if (canInc) readingPage.stepFontSize(Logic.READING_FONT_SIZE_STEP)
                            Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "A+"; color: readingPage.theme.fg; font.pixelSize: sPx(12); font.bold: true; Accessible.ignored: true }
                            MouseArea { anchors.fill: parent; enabled: incSizeBtn.canInc; cursorShape: Qt.PointingHandCursor; onClicked: readingPage.stepFontSize(Logic.READING_FONT_SIZE_STEP) }
                            Loader { anchors.fill: parent; active: incSizeBtn.activeFocus; sourceComponent: focusRingComp }
                        }
                    }

                    // 3. Colour theme selector (Light, Sepia, Dark, Black on Yellow, Yellow on Black)
                    Row {
                        spacing: sPx(4)
                        Accessible.role: Accessible.Grouping
                        Accessible.name: "Colour theme"

                        Repeater {
                            model: Logic.READING_THEMES
                            delegate: Rectangle {
                                id: themeBtn
                                required property var modelData
                                readonly property bool selected: readingPage.normSettings.theme === modelData.key
                                width: Math.max(sPx(42), themeBtnTxt.implicitWidth + sPx(14))
                                height: sPx(28)
                                radius: sPx(6)
                                color: modelData.bg
                                border.width: selected ? 2 : 1
                                border.color: selected ? readingPage.theme.focusRing : modelData.border
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { readingPage.updateSetting({ theme: modelData.key }); event.accepted = true }
                                Keys.onEnterPressed: function(event) { readingPage.updateSetting({ theme: modelData.key }); event.accepted = true }
                                Keys.onSpacePressed: function(event) { readingPage.updateSetting({ theme: modelData.key }); event.accepted = true }
                                Accessible.role: Accessible.RadioButton
                                Accessible.checkable: true
                                Accessible.checked: selected
                                Accessible.name: "Theme: " + modelData.label
                                Accessible.focusable: true
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: readingPage.updateSetting({ theme: modelData.key })

                                Text {
                                    id: themeBtnTxt
                                    anchors.centerIn: parent
                                    textFormat: Text.PlainText
                                    text: modelData.shortLabel
                                    color: modelData.fg
                                    font.pixelSize: sPx(11)
                                    font.bold: themeBtn.selected
                                    Accessible.ignored: true
                                }
                                MouseArea {
                                    anchors.fill: parent
                                    cursorShape: Qt.PointingHandCursor
                                    onClicked: readingPage.updateSetting({ theme: modelData.key })
                                }
                                Loader { anchors.fill: parent; active: themeBtn.activeFocus; sourceComponent: focusRingComp }
                            }
                        }
                    }

                    // 4. Line spacing cycle button
                    Rectangle {
                        id: lineSpacingBtn
                        width: lineSpacingTxt.implicitWidth + sPx(16); height: sPx(28); radius: sPx(6)
                        color: readingPage.theme.bg
                        border.width: 1; border.color: readingPage.theme.border
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { readingPage.cycleLineSpacing(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { readingPage.cycleLineSpacing(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { readingPage.cycleLineSpacing(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Line spacing: " + readingPage.lineSpacingPreset.label
                        Accessible.description: "Activate to cycle line spacing (Compact, Standard, Wide, Extra wide)"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: readingPage.cycleLineSpacing()
                        Text {
                            id: lineSpacingTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Lines: " + readingPage.lineSpacingPreset.label
                            color: readingPage.theme.fg
                            font.pixelSize: sPx(12)
                            Accessible.ignored: true
                        }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: readingPage.cycleLineSpacing() }
                        Loader { anchors.fill: parent; active: lineSpacingBtn.activeFocus; sourceComponent: focusRingComp }
                    }

                    // 5. Column width cycle button
                    Rectangle {
                        id: colWidthBtn
                        width: colWidthTxt.implicitWidth + sPx(16); height: sPx(28); radius: sPx(6)
                        color: readingPage.theme.bg
                        border.width: 1; border.color: readingPage.theme.border
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { readingPage.cycleColumnWidth(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { readingPage.cycleColumnWidth(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { readingPage.cycleColumnWidth(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Column width: " + readingPage.widthPreset.label
                        Accessible.description: "Activate to cycle column width (Narrow, Medium, Wide, Full)"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: readingPage.cycleColumnWidth()
                        Text {
                            id: colWidthTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Width: " + readingPage.widthPreset.label
                            color: readingPage.theme.fg
                            font.pixelSize: sPx(12)
                            Accessible.ignored: true
                        }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: readingPage.cycleColumnWidth() }
                        Loader { anchors.fill: parent; active: colWidthBtn.activeFocus; sourceComponent: focusRingComp }
                    }

                    // 6. Images mode toggle (Alt text vs Show images)
                    Rectangle {
                        id: imgModeBtn
                        width: imgModeTxt.implicitWidth + sPx(16); height: sPx(28); radius: sPx(6)
                        color: readingPage.showImages ? readingPage.theme.fg : readingPage.theme.bg
                        border.width: 1; border.color: readingPage.theme.border
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { readingPage.toggleImageMode(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { readingPage.toggleImageMode(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { readingPage.toggleImageMode(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.checkable: true
                        Accessible.checked: readingPage.showImages
                        Accessible.name: readingPage.showImages ? "Images: Shown" : "Images: Alt text"
                        Accessible.description: "Switch between showing image alt text and showing images"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: readingPage.toggleImageMode()
                        Text {
                            id: imgModeTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: readingPage.showImages ? "Images: Show" : "Images: Alt text"
                            color: readingPage.showImages ? readingPage.theme.bg : readingPage.theme.fg
                            font.pixelSize: sPx(12)
                            font.bold: readingPage.showImages
                            Accessible.ignored: true
                        }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: readingPage.toggleImageMode() }
                        Loader { anchors.fill: parent; active: imgModeBtn.activeFocus; sourceComponent: focusRingComp }
                    }

                    // 7. Copy all text button
                    Rectangle {
                        id: copyAllBtn
                        width: copyAllTxt.implicitWidth + sPx(16); height: sPx(28); radius: sPx(6)
                        color: readingPage.theme.bg
                        border.width: 1; border.color: readingPage.theme.border
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { readingPage.copyAllRequested(Logic.extractReadingBlocksPlainText(readingPage.blocks)); event.accepted = true }
                        Keys.onEnterPressed: function(event) { readingPage.copyAllRequested(Logic.extractReadingBlocksPlainText(readingPage.blocks)); event.accepted = true }
                        Keys.onSpacePressed: function(event) { readingPage.copyAllRequested(Logic.extractReadingBlocksPlainText(readingPage.blocks)); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Copy text"
                        Accessible.description: "Copy all text from this reading view to the clipboard"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: readingPage.copyAllRequested(Logic.extractReadingBlocksPlainText(readingPage.blocks))
                        Text {
                            id: copyAllTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Copy text"
                            color: readingPage.theme.fg
                            font.pixelSize: sPx(12)
                            Accessible.ignored: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: readingPage.copyAllRequested(Logic.extractReadingBlocksPlainText(readingPage.blocks))
                        }
                        Loader { anchors.fill: parent; active: copyAllBtn.activeFocus; sourceComponent: focusRingComp }
                    }

                    // 8. Exit Reading View button
                    Rectangle {
                        id: exitReaderBtn
                        width: exitReaderTxt.implicitWidth + sPx(16); height: sPx(28); radius: sPx(6)
                        color: readingPage.theme.bg
                        border.width: 1; border.color: readingPage.theme.border
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { readingPage.closeRequested(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { readingPage.closeRequested(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { readingPage.closeRequested(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Exit reading view"
                        Accessible.description: "Return to normal page view (Ctrl+Shift+R)"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: readingPage.closeRequested()
                        Text {
                            id: exitReaderTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Exit"
                            color: readingPage.theme.fg
                            font.pixelSize: sPx(12)
                            font.bold: true
                            Accessible.ignored: true
                        }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: readingPage.closeRequested() }
                        Loader { anchors.fill: parent; active: exitReaderBtn.activeFocus; sourceComponent: focusRingComp }
                    }
                }

                Rectangle {
                    anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
                    height: 1
                    color: readingPage.theme.border
                    Accessible.ignored: true
                }
            }

            // ── Scrollable Single-Column Reading Viewport ──
            Item {
                Layout.fillWidth: true
                Layout.fillHeight: true

                Flickable {
                    id: scrollView
                    anchors.fill: parent
                    contentWidth: width
                    contentHeight: articleCol.implicitHeight + 56
                    boundsBehavior: Flickable.StopAtBounds
                    clip: true
                    activeFocusOnTab: readingPage.visible
                    Accessible.role: Accessible.Pane
                    Accessible.name: readingPage.pageTitleText + " reading content"
                    Accessible.description: "Use arrow keys, Page Up, Page Down, Home, End, or Space to scroll; Tab to move through links."
                    Accessible.focusable: true
                    Accessible.focused: activeFocus

                    Keys.onPressed: function(event) {
                        if (event.key === Qt.Key_Up) {
                            readingPage.scrollByAction("lineUp")
                            event.accepted = true
                        } else if (event.key === Qt.Key_Down) {
                            readingPage.scrollByAction("lineDown")
                            event.accepted = true
                        } else if (event.key === Qt.Key_PageUp) {
                            readingPage.scrollByAction("pageUp")
                            event.accepted = true
                        } else if (event.key === Qt.Key_PageDown) {
                            readingPage.scrollByAction("pageDown")
                            event.accepted = true
                        } else if (event.key === Qt.Key_Home) {
                            readingPage.scrollByAction("home")
                            event.accepted = true
                        } else if (event.key === Qt.Key_End) {
                            readingPage.scrollByAction("end")
                            event.accepted = true
                        } else if (event.key === Qt.Key_Space) {
                            readingPage.scrollByAction((event.modifiers & Qt.ShiftModifier) ? "pageUp" : "pageDown")
                            event.accepted = true
                        }
                    }

                    ScrollBar.vertical: ScrollBar {
                        policy: ScrollBar.AsNeeded
                    }

                    Column {
                        id: articleCol
                        x: Math.max(24, Math.round((scrollView.width - width) / 2))
                        y: 28
                        width: readingPage.columnWidthPx
                        spacing: Math.max(12, Math.round(readingPage.bodyFontSize * 0.72))

                        Text {
                            visible: readingPage.blocks.length === 0
                            width: articleCol.width
                            textFormat: Text.PlainText
                            wrapMode: Text.WordWrap
                            text: "No readable text found on this page."
                            color: readingPage.theme.muted
                            font.family: readingPage.fontFamily
                            font.pixelSize: readingPage.bodyFontSize
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }

                        Repeater {
                            model: readingPage.blocks
                            delegate: Loader {
                                required property var modelData
                                visible: !(modelData && modelData.type === "image" && modelData.decorative && !readingPage.showImages)
                                width: articleCol.width
                                sourceComponent: readingBlockComp
                                onLoaded: {
                                    item.colWidth = Qt.binding(function() { return articleCol.width })
                                    item.block = modelData
                                }
                            }
                        }

                        // Unverified subresource notice (matches StaticPage.qml, styled in reading theme)
                        Rectangle {
                            visible: readingPage.effectiveSkippedCount > 0
                            width: articleCol.width
                            implicitHeight: unverifiedReaderTxt.implicitHeight + 18
                            height: implicitHeight
                            radius: 8
                            color: readingPage.theme.surface
                            border.width: 1
                            border.color: readingPage.theme.border
                            Accessible.role: Accessible.AlertMessage
                            Accessible.name: unverifiedReaderTxt.text

                            Text {
                                id: unverifiedReaderTxt
                                anchors.fill: parent
                                anchors.margins: 9
                                textFormat: Text.PlainText
                                wrapMode: Text.WordWrap
                                text: "Unverified file skipped — " + readingPage.effectiveSkippedCount + " unpinned or tampered subresource(s) were not loaded."
                                color: readingPage.theme.fg
                                font.family: readingPage.monoFamily
                                font.pixelSize: Math.max(12, Math.round(readingPage.bodyFontSize * 0.78))
                                Accessible.ignored: true
                            }
                        }

                        // Truncation notice (matches StaticPage.qml, styled in reading theme)
                        Rectangle {
                            visible: !!(readingPage.doc && readingPage.doc.truncated)
                            width: articleCol.width
                            implicitHeight: truncReaderTxt.implicitHeight + 18
                            height: implicitHeight
                            radius: 8
                            color: readingPage.theme.surface
                            border.width: 1
                            border.color: readingPage.theme.border
                            Accessible.role: Accessible.AlertMessage
                            Accessible.name: truncReaderTxt.text

                            Text {
                                id: truncReaderTxt
                                anchors.fill: parent
                                anchors.margins: 9
                                textFormat: Text.PlainText
                                wrapMode: Text.WordWrap
                                text: "This page exceeded LNS Static Profile size/node limits and was safely truncated."
                                color: readingPage.theme.muted
                                font.family: readingPage.monoFamily
                                font.pixelSize: Math.max(12, Math.round(readingPage.bodyFontSize * 0.78))
                                Accessible.ignored: true
                            }
                        }
                    }
                }

                // Visible 2px high-contrast viewport focus ring when scrollView itself has focus
                Rectangle {
                    visible: scrollView.activeFocus
                    anchors.fill: parent
                    anchors.margins: 1
                    color: "transparent"
                    border.width: 2
                    border.color: readingPage.theme.focusRing
                    z: 100
                    Accessible.ignored: true
                }
            }
        }
    }
}
