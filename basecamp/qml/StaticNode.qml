import QtQuick
import QtQuick.Layouts
import "logic.mjs" as Logic

// Recursive native Qt Quick node renderer for LNS Static Profile v1.
// Uses only core QtQuick / QtQuick.Layouts (zero WebEngine, zero WebView, zero QtSvg).
Item {
    id: nodeItem

    property var node: null
    property real availableWidth: 800
    property var pageController: null
    property bool inFlexRow: false
    property bool inFlexCol: false
    property bool isFlexChild: false
    property bool shrinkInParent: false
    property real forcedHeight: -1
    property bool parentMeasureIntrinsic: false
    property bool parentHovered: false
    property string parentHref: ""
    property string tableHeaderText: ""
    property bool isRowHeaderCell: false

    readonly property var st: (node && node.style) ? node.style : ({})
    readonly property string kind: node ? String(node.kind || "box") : "box"
    readonly property real zoom: pageController ? pageController.zoomScale : 1.0
    // Page text size (browser setting x Basecamp text size) on top of the zoom: scales text only,
    // boxes keep their zoomed size and the text wraps more.
    readonly property real textZoom: zoom * ((pageController && pageController.textScale > 0) ? pageController.textScale : 1.0)
    readonly property string ownHref: (node && node.href) ? String(node.href).trim() : ""
    readonly property bool handlesOwnLink: ownHref.length > 0 && ownHref !== parentHref
    readonly property string effectiveChildHref: ownHref.length > 0 ? ownHref : parentHref
    readonly property bool isDarkPageTheme: pageController ? pageController.isDarkTheme : true
    readonly property color focusRingColor: pageController ? pageController.focusRing : "#ffd166"
    readonly property color focusRingHaloColor: pageController ? pageController.focusRingHalo : "#0f172a"
    readonly property var a11yInfo: Logic.computeNodeAccessibleInfo(node, {
        parentHref: parentHref,
        tableHeaderText: tableHeaderText,
        isRowHeader: isRowHeaderCell,
        detailsExpanded: detailsCol.expanded
    })
    readonly property var inlineLinks: (kind === "text" && !handlesOwnLink && parentHref.length === 0)
        ? Logic.extractInlineLinks(node)
        : []
    property int focusedInlineLinkIndex: -1
    onNodeChanged: {
        focusedInlineLinkIndex = -1
        selectionRegistrationChanged()
    }

    // ── Selectable page text ──────────────────────────────────────────────
    // Text blocks register with StaticPage's selection controller in reading order (orderKey).
    // Drawing stays on `textItem`; a read-only TextEdit overlay is created only while this
    // block holds part of a selection (or is being hit-tested during a drag), so unselected
    // text renders exactly as before.
    property string orderKey: ""
    property int selRegId: 0
    property int selOrder: -1
    property bool selFull: false
    property bool selOverlayOn: false
    property int selStart: -1
    property int selEnd: -1
    readonly property bool selEditReady: selLoader.status === Loader.Ready && selLoader.item !== null
    function selectionRegistrationChanged() {
        if (!pageController || !pageController.registerTextNode) return
        if (node && String(node.kind || "box") === "text") pageController.registerTextNode(nodeItem)
        else pageController.unregisterTextNode(nodeItem)
    }
    onPageControllerChanged: selectionRegistrationChanged()
    Component.onDestruction: {
        if (pageController && pageController.unregisterTextNode) pageController.unregisterTextNode(nodeItem)
        if (pageController && pageController.unregisterAnchor && anchorId) pageController.unregisterAnchor(anchorId, nodeItem)
    }
    function selEdit() {
        if (kind !== "text") return null
        selOverlayOn = true
        return selLoader.item
    }
    function selLength() {
        var ed = selEdit()
        return ed ? ed.length : 0
    }
    // Character position for a point in this block's own coordinates.
    function selPositionAt(px, py) {
        var ed = selEdit()
        if (!ed) return 0
        return ed.positionAt(Math.max(0, Math.min(textBox.width, px)), Math.max(0, Math.min(textBox.height - 1, py)))
    }
    function selWordAt(px, py) {
        var ed = selEdit()
        if (!ed) return { start: 0, end: 0 }
        ed.cursorPosition = selPositionAt(px, py)
        ed.selectWord()
        var r = { start: ed.selectionStart, end: ed.selectionEnd }
        return r
    }
    // mode: "none" | "full" | "range" (start..end, end may be Logic.SELECTION_END).
    // keepOverlay: leave the TextEdit in place (the block is under the pointer during a drag).
    function applySelection(mode, start, end, keepOverlay) {
        if (mode === "full" || mode !== "range") {
            selFull = mode === "full"
            selStart = -1; selEnd = -1
            if (keepOverlay && selLoader.item) selLoader.item.deselect()
            else selOverlayOn = false
            return
        }
        selFull = false
        var ed = selEdit()
        if (!ed) return
        var e = end === Logic.SELECTION_END ? ed.length : Math.min(ed.length, end)
        var s = Math.max(0, Math.min(e, start))
        selStart = s; selEnd = e
        ed.select(s, e)
    }
    function selectedPlainText() {
        if (selFull) return Logic.visibleTextOfNode(node)
        if (selStart >= 0 && selEnd > selStart && selLoader.item) {
            return Logic.normalizeSelectedText(selLoader.item.getText(selStart, selEnd))
        }
        return ""
    }
    function selBlockRectIn(target) {
        var p = textBox.mapToItem(target, 0, 0)
        return { x: p.x, y: p.y, w: textBox.width, h: textBox.height }
    }
    function selItem() { return textBox }
    function selLinkAt(px, py) { return kind === "text" ? textItem.linkAt(px, py) : "" }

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

    readonly property real mTop: Math.max(0, Number(st.margin_top || 0) * zoom)
    readonly property real mRight: Math.max(0, Number(st.margin_right || 0) * zoom)
    readonly property real mBottom: Math.max(0, Number(st.margin_bottom || 0) * zoom)
    readonly property real mLeft: Math.max(0, Number(st.margin_left || 0) * zoom)
    readonly property bool centerX: !!st.margin_auto_x

    readonly property real pTop: Math.max(0, Number(st.padding_top || 0) * zoom)
    readonly property real pRight: Math.max(0, Number(st.padding_right || 0) * zoom)
    readonly property real pBottom: Math.max(0, Number(st.padding_bottom || 0) * zoom)
    readonly property real pLeft: Math.max(0, Number(st.padding_left || 0) * zoom)

    readonly property real borderW: Math.max(0, Number(st.border_width || 0))
    readonly property real markerW: (node && node.list_marker) ? Math.round(22 * textZoom) : 0
    readonly property bool isInteractive: Boolean(
        (node && node.href)
        || st.hover_color
        || st.hover_bg_color
        || st.hover_border_color
        || st.hover_border_bottom_color
        || st.hover_text_decoration
        || (st.hover_opacity !== null && st.hover_opacity !== undefined)
    )
    property bool selfHovered: false
    readonly property bool effectiveHovered: selfHovered || parentHovered

    readonly property string layoutMode: {
        if (kind !== "box") return "none"
        var disp = String(st.display || "block")
        if ((disp === "grid" || disp === "inline-grid") && Logic.toArray(st.grid_cols).length > 0) return "grid"
        if (disp === "flex" || disp === "inline-flex") {
            if (String(st.flex_direction || "row") === "column") return "flex-col"
            return String(st.flex_wrap || "nowrap") === "wrap" ? "flex-wrap" : "flex-row"
        }
        return "block"
    }

    readonly property bool shrinkToFit: (inFlexRow
        || shrinkInParent
        || String(st.display || "") === "inline-block"
        || String(st.display || "") === "inline-flex"
        || String(st.display || "") === "inline-grid")
        && !(st.width > 0)
        && !(st.width_pct > 0)
        && !(st.flex_grow > 0 && inFlexRow)

    readonly property bool measureIntrinsic: shrinkToFit
        || parentMeasureIntrinsic
        || layoutMode === "flex-row"
        || layoutMode === "flex-wrap"

    readonly property real maxSlotW: Math.max(0, availableWidth - mLeft - mRight)
    readonly property real targetBoxW: Logic.computeTargetBoxWidth(st, availableWidth, zoom)
    readonly property real targetOuterW: targetBoxW + mLeft + mRight

    // Strictly bottom-up unconstrained natural width (never reads availableWidth / resolvedBoxW / innerW)
    readonly property real textNaturalW: {
        if (kind !== "text" || !measureIntrinsic) return 0
        var w = Math.max(textMeasure.implicitWidth, textMeasure.contentWidth)
        return w > 0 ? Math.ceil(w + 4) : 0
    }

    readonly property real gridNaturalW: {
        if (layoutMode !== "grid" || !measureIntrinsic) return 0
        var _rev = gridRepeater.itemsRev
        var n = gridRepeater.count
        var cols = Math.max(1, Logic.toArray(st.grid_cols).length)
        var colMax = []
        for (var c = 0; c < cols; c++) colMax.push(0)
        for (var i = 0; i < n; i++) {
            var d = gridRepeater.itemAt(i)
            var ci = i % cols
            if (d && d.naturalOuterW > colMax[ci]) colMax[ci] = d.naturalOuterW
        }
        var sum = 0
        for (var c2 = 0; c2 < cols; c2++) sum += colMax[c2]
        return sum + (cols > 1 ? colGap * (cols - 1) : 0)
    }

    readonly property real boxContentNaturalW: {
        if (kind !== "box" || !measureIntrinsic) return 0
        if (layoutMode === "flex-row" || layoutMode === "flex-wrap") return flexHorizContainer.naturalWidth
        if (layoutMode === "flex-col") return flexColContainer.maxChildNaturalW
        if (layoutMode === "grid") return gridNaturalW
        return blockColContainer.maxChildNaturalW
    }

    readonly property real naturalBoxW: {
        var w = 0
        if (st.width !== null && st.width !== undefined && Number(st.width) > 0) {
            w = Number(st.width) * zoom
        } else if (kind === "box") {
            w = boxContentNaturalW + pLeft + pRight + borderW * 2 + markerW
        } else if (kind === "text") {
            w = textNaturalW
        } else if (kind === "image") {
            w = imageFrame.natW > 0 ? imageFrame.natW : Math.round(320 * zoom)
        } else if (kind === "svg") {
            w = (svgCanvas.svgNode && svgCanvas.svgNode.natural_width > 0)
                ? Number(svgCanvas.svgNode.natural_width) * zoom
                : Math.round(100 * zoom)
        } else if (kind === "media") {
            w = (node && node.natural_width > 0)
                ? Number(node.natural_width) * zoom
                : Math.round(560 * zoom)
        } else if (kind === "pdf") {
            w = (node && node.natural_width > 0)
                ? Number(node.natural_width) * zoom
                : Math.max(240, availableWidth - mLeft - mRight)
        }
        if (st.max_width !== null && st.max_width !== undefined && Number(st.max_width) > 0) {
            w = Math.min(w, Number(st.max_width) * zoom)
        }
        if (st.min_width !== null && st.min_width !== undefined && Number(st.min_width) > 0) {
            w = Math.max(w, Number(st.min_width) * zoom)
        }
        return Math.max(0, w)
    }

    readonly property real naturalOuterW: naturalBoxW + mLeft + mRight

    readonly property real resolvedBoxW: Logic.computeResolvedBoxWidth(targetBoxW, naturalBoxW, shrinkToFit)
    readonly property real innerW: Math.max(0, resolvedBoxW - pLeft - pRight - borderW * 2 - markerW)
    readonly property real boxXOffset: {
        if (isFlexChild) return mLeft
        if (centerX || (st.margin_left_auto && st.margin_right_auto)) {
            return Math.max(0, (availableWidth - resolvedBoxW) / 2)
        }
        if (st.margin_left_auto) {
            return Math.max(0, availableWidth - resolvedBoxW - mRight)
        }
        return mLeft
    }

    readonly property real rowGap: Math.max(0, Number(st.row_gap !== undefined ? st.row_gap : (st.gap || 0)) * zoom)
    readonly property real colGap: Math.max(0, Number(st.column_gap !== undefined ? st.column_gap : (st.gap || 0)) * zoom)

    readonly property var childNodes: Logic.layoutChildNodes(node)
    readonly property var srOnlyChildNodes: kind === "box" ? Logic.srOnlyChildNodes(node) : []
    readonly property string anchorId: (node && node.anchor_id) ? String(node.anchor_id) : ""
    onAnchorIdChanged: if (pageController && pageController.registerAnchor && anchorId) pageController.registerAnchor(anchorId, nodeItem)
    // Skip-link target: focus lands here so the next Tab continues inside this element
    function focusAsFragmentTarget() {
        if (fragmentTargetLoader.item) fragmentTargetLoader.item.forceActiveFocus(Qt.OtherFocusReason)
    }
    readonly property var gradMeta: Logic.computeGradientMeta(st.bg_gradient)

    readonly property real computedOpacity: {
        if (effectiveHovered && st.hover_opacity !== null && st.hover_opacity !== undefined) {
            return Number(st.hover_opacity)
        }
        return st.opacity !== null && st.opacity !== undefined ? Number(st.opacity) : 1.0
    }

    width: (isFlexChild || inFlexRow || shrinkInParent) ? (resolvedBoxW + mLeft + mRight) : availableWidth
    implicitWidth: resolvedBoxW + mLeft + mRight
    implicitHeight: mTop + mBottom + activeVisualHeight
    height: implicitHeight
    opacity: computedOpacity

    // Strictly bottom-up natural visual height (NEVER reads forcedHeight or parent y)
    readonly property real naturalVisualHeight: {
        if (kind === "box") return boxRect.naturalBoxH
        if (kind === "text") return textItem.implicitHeight
        if (kind === "image") return imageFrame.height
        if (kind === "svg") return svgCanvas.height
        if (kind === "hr") return hrRect.height
        if (kind === "details") return detailsCol.implicitHeight
        if (kind === "table") return tableCol.implicitHeight
        if (kind === "media") return mediaLoader.height
        if (kind === "pdf") return pdfLoader.height
        return 0
    }
    readonly property real naturalOuterH: mTop + mBottom + naturalVisualHeight

    readonly property real activeVisualHeight: {
        if (kind === "box") return boxRect.height
        return naturalVisualHeight
    }

    // Strictly bottom-up first-line baseline offset from outer top margin edge
    readonly property real baselineOffset: {
        if (kind === "text") {
            var fs = Math.max(9, Math.round(Number(st.font_size || 16) * textZoom))
            var lh = Logic.computeLineHeightPx(st.font_size, st.line_height, textZoom)
            return mTop + (lh - fs) / 2 + fs * 0.8
        }
        if (kind === "box") {
            var firstBase = 0
            if (layoutMode === "block") {
                var _br = blockRepeater.itemsRev
                if (blockRepeater.count > 0) {
                    var bd = blockRepeater.itemAt(0)
                    if (bd) firstBase = bd.baselineOffset
                }
            } else if (layoutMode === "flex-row" || layoutMode === "flex-wrap") {
                var _fr = flexHorizRepeater.itemsRev
                if (flexHorizRepeater.count > 0) {
                    var fd = flexHorizRepeater.itemAt(0)
                    if (fd) firstBase = fd.baselineOffset
                }
            } else if (layoutMode === "flex-col") {
                var _cr = flexColRepeater.itemsRev
                if (flexColRepeater.count > 0) {
                    var cd = flexColRepeater.itemAt(0)
                    if (cd) firstBase = cd.baselineOffset
                }
            }
            if (firstBase > 0) {
                return mTop + borderW + pTop + firstBase
            }
            return naturalOuterH
        }
        return naturalOuterH
    }

    // Hidden unconstrained measure for shrink-to-fit text inside flex/inline-block ancestors
    Text {
        id: textMeasure
        visible: false
        textFormat: Text.RichText
        text: (nodeItem.kind === "text" && nodeItem.measureIntrinsic && nodeItem.node && nodeItem.node.rich_html) ? Logic.scaleRichFontSizes(nodeItem.node.rich_html, nodeItem.textZoom) : ""
        font.family: Logic.resolveQtFontFamily(
            nodeItem.st.font_family,
            nodeItem.pageController ? nodeItem.pageController.loadedFontMap : null,
            nodeItem.pageController ? nodeItem.pageController.defaultSans : "Avenir Next",
            nodeItem.pageController ? nodeItem.pageController.defaultMono : "Menlo"
        )
        font.pixelSize: Math.max(9, Math.round(Number(nodeItem.st.font_size || 16) * nodeItem.textZoom))
        font.weight: Number(nodeItem.st.font_weight || 400)
        font.italic: nodeItem.st.font_style === "italic" || nodeItem.st.font_style === "oblique"
        font.letterSpacing: Number(nodeItem.st.letter_spacing || 0) * nodeItem.textZoom
    }

    // Focus target for same-page `#id` links (skip links): only for elements with an id.
    Loader {
        id: fragmentTargetLoader
        active: nodeItem.anchorId.length > 0
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        sourceComponent: Item {
            id: fragmentTarget
            width: 1
            height: 1
            activeFocusOnTab: false
            // Not a Tab stop itself, so Tab / Shift+Tab are moved on from here explicitly
            // (Qt would otherwise restart from the page viewport)
            Keys.onTabPressed: function(event) {
                var n = fragmentTarget.nextItemInFocusChain(true)
                if (n) n.forceActiveFocus(Qt.TabFocusReason)
                event.accepted = true
            }
            Keys.onBacktabPressed: function(event) {
                var n = fragmentTarget.nextItemInFocusChain(false)
                if (n) n.forceActiveFocus(Qt.BacktabFocusReason)
                event.accepted = true
            }
            Accessible.role: nodeItem.a11yInfo.roleKey === "heading" ? Accessible.Heading : Accessible.Grouping
            Accessible.name: nodeItem.a11yInfo.name || nodeItem.anchorId
            Accessible.focusable: true
            Accessible.focused: activeFocus
        }
    }

    // ── 1. BOX NODE (block / flex / grid / inline-block) ─────────────────
    Item {
        visible: nodeItem.kind === "box"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        width: nodeItem.resolvedBoxW
        height: boxRect.height

        // Simple box-shadow layer behind the box
        Rectangle {
            readonly property var sh: nodeItem.st.box_shadow
            visible: !!sh
            x: sh ? (Number(sh.x || 0) * nodeItem.zoom - (Number(sh.spread || 0) + Number(sh.blur || 0) * 0.25) * nodeItem.zoom) : 0
            y: sh ? (Number(sh.y || 0) * nodeItem.zoom - (Number(sh.spread || 0) + Number(sh.blur || 0) * 0.25) * nodeItem.zoom) : 0
            width: boxRect.width + (sh ? 2 * (Number(sh.spread || 0) + Number(sh.blur || 0) * 0.25) * nodeItem.zoom : 0)
            height: boxRect.height + (sh ? 2 * (Number(sh.spread || 0) + Number(sh.blur || 0) * 0.25) * nodeItem.zoom : 0)
            radius: boxRect.radius + (sh ? Math.min(8, Number(sh.blur || 0) * 0.2) : 0)
            color: sh ? Logic.qtColor(sh.color, "#28000000") : "transparent"
        }

        Rectangle {
            id: boxRect
            width: nodeItem.resolvedBoxW
            activeFocusOnTab: nodeItem.kind === "box" && nodeItem.handlesOwnLink
            onActiveFocusChanged: if (activeFocus && nodeItem.pageController) nodeItem.pageController.ensureItemVisible(boxRect)
            Keys.onPressed: function(event) {
                if (nodeItem.handlesOwnLink && nodeItem.pageController && Logic.isContextMenuKey(event.key, event.modifiers)) {
                    nodeItem.pageController.openLinkMenuFor(boxRect, nodeItem.ownHref)
                    event.accepted = true
                }
            }
            Keys.onReturnPressed: function(event) {
                if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                    nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                    event.accepted = true
                }
            }
            Keys.onEnterPressed: function(event) {
                if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                    nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                    event.accepted = true
                }
            }
            Keys.onSpacePressed: function(event) {
                if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                    nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                    event.accepted = true
                }
            }
            Accessible.role: nodeItem.qtAccessibleRole(nodeItem.a11yInfo.roleKey)
            Accessible.name: nodeItem.a11yInfo.name
            Accessible.description: nodeItem.a11yInfo.description
            Accessible.ignored: nodeItem.a11yInfo.ignored
            Accessible.focusable: nodeItem.handlesOwnLink
            Accessible.focused: boxRect.activeFocus
            Accessible.onPressAction: if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
            }
            readonly property real contentNaturalH: {
                if (nodeItem.layoutMode === "grid") return gridContainer.naturalHeight
                if (nodeItem.layoutMode === "flex-row" || nodeItem.layoutMode === "flex-wrap") return flexHorizContainer.naturalHeight
                if (nodeItem.layoutMode === "flex-col") return flexColContainer.naturalHeight
                return blockColContainer.implicitHeight
            }
            readonly property real naturalH: contentNaturalH + nodeItem.pTop + nodeItem.pBottom + nodeItem.borderW * 2
            readonly property real minH: nodeItem.st.min_height ? Number(nodeItem.st.min_height) * nodeItem.zoom : 0
            readonly property real explicitH: nodeItem.st.height ? Number(nodeItem.st.height) * nodeItem.zoom : 0
            readonly property real naturalBoxH: Math.max(explicitH > 0 ? explicitH : naturalH, minH)
            readonly property real forcedBoxH: nodeItem.forcedHeight > 0 ? Math.max(0, nodeItem.forcedHeight - nodeItem.mTop - nodeItem.mBottom) : 0
            height: Math.max(naturalBoxH, forcedBoxH)

            radius: {
                var r = Number(nodeItem.st.border_radius || 0)
                if (r <= 0) return 0
                if (nodeItem.st.border_radius_pct) {
                    return Math.min(width, height) * (r / 100.0)
                }
                return Math.min(r * nodeItem.zoom, Math.min(width, height) / 2)
            }

            color: {
                if (nodeItem.gradMeta) return "transparent"
                if (nodeItem.effectiveHovered && nodeItem.st.hover_bg_color) {
                    return Logic.qtColor(nodeItem.st.hover_bg_color, "transparent")
                }
                return Logic.qtColor(nodeItem.st.bg_color, "transparent")
            }

            gradient: nodeItem.gradMeta ? boxGrad : null

            Gradient {
                id: boxGrad
                orientation: (nodeItem.gradMeta && nodeItem.gradMeta.horizontal) ? Gradient.Horizontal : Gradient.Vertical
                GradientStop {
                    position: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 0) ? nodeItem.gradMeta.stops[0].pos : 0.0
                    color: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 0) ? nodeItem.gradMeta.stops[0].color : "transparent"
                }
                GradientStop {
                    position: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 2)
                        ? nodeItem.gradMeta.stops[1].pos
                        : ((nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 1) ? nodeItem.gradMeta.stops[nodeItem.gradMeta.stops.length - 1].pos : 1.0)
                    color: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 2)
                        ? nodeItem.gradMeta.stops[1].color
                        : ((nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 1) ? nodeItem.gradMeta.stops[nodeItem.gradMeta.stops.length - 1].color : "transparent")
                }
                GradientStop {
                    position: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 3)
                        ? nodeItem.gradMeta.stops[2].pos
                        : ((nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 1) ? nodeItem.gradMeta.stops[nodeItem.gradMeta.stops.length - 1].pos : 1.0)
                    color: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 3)
                        ? nodeItem.gradMeta.stops[2].color
                        : ((nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 1) ? nodeItem.gradMeta.stops[nodeItem.gradMeta.stops.length - 1].color : "transparent")
                }
                GradientStop {
                    position: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 1) ? nodeItem.gradMeta.stops[nodeItem.gradMeta.stops.length - 1].pos : 1.0
                    color: (nodeItem.gradMeta && nodeItem.gradMeta.stops.length > 1) ? nodeItem.gradMeta.stops[nodeItem.gradMeta.stops.length - 1].color : "transparent"
                }
            }

            border.width: nodeItem.borderW
            border.color: {
                if (nodeItem.borderW <= 0) return "transparent"
                var rawBc = (nodeItem.effectiveHovered && nodeItem.st.hover_border_color)
                    ? nodeItem.st.hover_border_color
                    : nodeItem.st.border_color
                if (Logic.isTransparentColor(rawBc)) return "transparent"
                return Logic.qtColor(rawBc, "#94a3b8")
            }

            // Side-specific border accents (never draw when color is transparent or alpha 0)
            Rectangle {
                readonly property var rawC: nodeItem.st.border_top_color
                visible: Number(nodeItem.st.border_top_width || 0) > 0 && !Logic.isTransparentColor(rawC)
                anchors.top: parent.top; anchors.left: parent.left; anchors.right: parent.right
                height: Number(nodeItem.st.border_top_width || 0)
                color: Logic.qtColor(rawC, "#94a3b8")
            }
            Rectangle {
                readonly property var rawC: (nodeItem.effectiveHovered && nodeItem.st.hover_border_bottom_color)
                    ? nodeItem.st.hover_border_bottom_color
                    : nodeItem.st.border_bottom_color
                visible: Number(nodeItem.st.border_bottom_width || 0) > 0 && !Logic.isTransparentColor(rawC)
                anchors.bottom: parent.bottom; anchors.left: parent.left; anchors.right: parent.right
                height: Number(nodeItem.st.border_bottom_width || 0)
                color: Logic.qtColor(rawC, "#94a3b8")
            }
            Rectangle {
                readonly property var rawC: nodeItem.st.border_left_color
                visible: Number(nodeItem.st.border_left_width || 0) > 0 && !Logic.isTransparentColor(rawC)
                anchors.top: parent.top; anchors.bottom: parent.bottom; anchors.left: parent.left
                width: Number(nodeItem.st.border_left_width || 0)
                color: Logic.qtColor(rawC, "#94a3b8")
            }
            Rectangle {
                readonly property var rawC: nodeItem.st.border_right_color
                visible: Number(nodeItem.st.border_right_width || 0) > 0 && !Logic.isTransparentColor(rawC)
                anchors.top: parent.top; anchors.bottom: parent.bottom; anchors.right: parent.right
                width: Number(nodeItem.st.border_right_width || 0)
                color: Logic.qtColor(rawC, "#94a3b8")
            }

            // Optional list marker (`•` or `1.`) for <li>
            Text {
                visible: !!(nodeItem.node && nodeItem.node.list_marker)
                x: nodeItem.borderW + nodeItem.pLeft
                y: nodeItem.borderW + nodeItem.pTop
                width: nodeItem.markerW
                textFormat: Text.PlainText
                text: (nodeItem.node && nodeItem.node.list_marker) ? nodeItem.node.list_marker : ""
                color: Logic.qtColor(nodeItem.st.color, nodeItem.pageController ? nodeItem.pageController.defaultFg : "#18202c")
                font.family: Logic.resolveQtFontFamily(
                    nodeItem.st.font_family,
                    nodeItem.pageController ? nodeItem.pageController.loadedFontMap : null,
                    nodeItem.pageController ? nodeItem.pageController.defaultSans : "Avenir Next",
                    nodeItem.pageController ? nodeItem.pageController.defaultMono : "Menlo"
                )
                font.pixelSize: Math.max(9, Math.round(Number(nodeItem.st.font_size || 16) * nodeItem.textZoom))
                Accessible.ignored: true
            }

            // Box inner content area
            Item {
                id: boxInner
                x: nodeItem.borderW + nodeItem.pLeft + nodeItem.markerW
                y: nodeItem.borderW + nodeItem.pTop
                width: nodeItem.innerW
                height: Math.max(0, boxRect.height - nodeItem.borderW * 2 - nodeItem.pTop - nodeItem.pBottom)

                // Visually hidden children (sr-only text, skip links): 1x1 px, nothing drawn, not
                // in layout; in the accessibility tree, links in the Tab order. A focused hidden
                // link shows itself (as sites do with :focus on a skip link).
                Repeater {
                    model: nodeItem.srOnlyChildNodes
                    delegate: Item {
                        id: srItem
                        required property var modelData
                        readonly property var info: Logic.srOnlyAccessibleInfo(modelData, nodeItem.effectiveChildHref)
                        x: 0
                        y: 0
                        width: 1
                        height: 1
                        activeFocusOnTab: info.isLink
                        onActiveFocusChanged: if (activeFocus && nodeItem.pageController) nodeItem.pageController.ensureItemVisible(srChip)
                        Keys.onPressed: function(event) {
                            if (info.isLink && nodeItem.pageController && Logic.isContextMenuKey(event.key, event.modifiers)) {
                                nodeItem.pageController.openLinkMenuFor(srChip, info.href)
                                event.accepted = true
                            }
                        }
                        Keys.onReturnPressed: function(event) { if (info.isLink && nodeItem.pageController) { nodeItem.pageController.activateLinkFromKeyboard(info.href); event.accepted = true } }
                        Keys.onEnterPressed: function(event) { if (info.isLink && nodeItem.pageController) { nodeItem.pageController.activateLinkFromKeyboard(info.href); event.accepted = true } }
                        Keys.onSpacePressed: function(event) { if (info.isLink && nodeItem.pageController) { nodeItem.pageController.activateLinkFromKeyboard(info.href); event.accepted = true } }
                        Accessible.role: nodeItem.qtAccessibleRole(info.roleKey)
                        Accessible.name: info.name
                        Accessible.description: info.description
                        Accessible.focusable: info.isLink
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: if (info.isLink && nodeItem.pageController) nodeItem.pageController.activateLinkFromKeyboard(info.href)

                        Rectangle {
                            id: srChip
                            visible: srItem.activeFocus
                            z: 300
                            width: srChipText.implicitWidth + 24
                            height: srChipText.implicitHeight + 14
                            radius: 6
                            color: nodeItem.focusRingHaloColor
                            border.width: 2
                            border.color: nodeItem.focusRingColor
                            Accessible.ignored: true
                            Text {
                                id: srChipText
                                anchors.centerIn: parent
                                textFormat: Text.PlainText
                                text: srItem.info.name
                                color: nodeItem.isDarkPageTheme ? "#e6edf7" : "#18202c"
                                font.family: nodeItem.pageController ? nodeItem.pageController.defaultSans : "Avenir Next"
                                font.pixelSize: Math.max(12, Math.round(15 * nodeItem.textZoom))
                                font.underline: true
                                Accessible.ignored: true
                            }
                        }
                    }
                }

                // A. Block Layout
                Column {
                    id: blockColContainer
                    visible: nodeItem.layoutMode === "block"
                    width: boxInner.width
                    spacing: 0

                    readonly property real maxChildNaturalW: {
                        if (!nodeItem.measureIntrinsic) return 0
                        var _rev = blockRepeater.itemsRev
                        var m = 0
                        var n = blockRepeater.count
                        for (var i = 0; i < n; i++) {
                            var d = blockRepeater.itemAt(i)
                            if (d && d.naturalOuterW > m) m = d.naturalOuterW
                        }
                        return m
                    }

                    Repeater {
                        id: blockRepeater
                        property int itemsRev: 0
                        onItemAdded: itemsRev += 1
                        onItemRemoved: itemsRev += 1
                        model: nodeItem.layoutMode === "block" ? nodeItem.childNodes : []
                        delegate: Loader {
                            required property var modelData
                            required property int index
                            readonly property real naturalOuterW: item ? item.naturalOuterW : 0
                            readonly property real baselineOffset: item ? item.baselineOffset : 0
                            width: blockColContainer.width
                            source: "StaticNode.qml"
                            onLoaded: {
                                item.pageController = nodeItem.pageController
                                item.parentMeasureIntrinsic = Qt.binding(function() { return nodeItem.measureIntrinsic })
                                item.isFlexChild = false
                                item.inFlexRow = false
                                item.inFlexCol = false
                                item.shrinkInParent = false
                                item.forcedHeight = -1
                                item.availableWidth = Qt.binding(function() { return blockColContainer.width })
                                item.parentHovered = Qt.binding(function() { return nodeItem.effectiveHovered })
                                item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                                item.orderKey = Logic.childOrderKey(nodeItem.orderKey, Logic.orderKeySegment(index))
                                item.node = modelData
                            }
                        }
                    }
                }

                // B. Flex-Column Layout (`flex-direction: column`: flex-grow, margin-top/bottom: auto, align-items/self, justify-content)
                Item {
                    id: flexColContainer
                    visible: nodeItem.layoutMode === "flex-col"
                    width: boxInner.width
                    height: boxInner.height

                    readonly property real maxChildNaturalW: {
                        if (!nodeItem.measureIntrinsic) return 0
                        var _rev = flexColRepeater.itemsRev
                        var m = 0
                        var n = flexColRepeater.count
                        for (var i = 0; i < n; i++) {
                            var d = flexColRepeater.itemAt(i)
                            if (d && d.naturalOuterW > m) m = d.naturalOuterW
                        }
                        return m
                    }

                    readonly property var colHorizMetrics: {
                        var _rev = flexColRepeater.itemsRev
                        var out = []
                        var n = flexColRepeater.count
                        for (var i = 0; i < n; i++) {
                            var d = flexColRepeater.itemAt(i)
                            var c = (i < nodeItem.childNodes.length) ? nodeItem.childNodes[i] : null
                            var cst = (c && c.style) ? c.style : ({})
                            out.push({
                                naturalW: d ? d.naturalOuterW : 0,
                                targetOuterW: d ? d.targetOuterW : boxInner.width,
                                shrink: d ? d.myShrinkX : false,
                                alignSelf: String(cst.align_self || "auto"),
                                marginLeftAuto: !!cst.margin_left_auto,
                                marginRightAuto: !!cst.margin_right_auto,
                                hasExplicitWidth: (cst.width > 0 || cst.width_pct > 0)
                            })
                        }
                        return out
                    }

                    readonly property var horizLayout: Logic.computeFlexColHorizPass(
                        colHorizMetrics,
                        boxInner.width,
                        String(nodeItem.st.align_items || "stretch")
                    )

                    readonly property var colVertMetrics: {
                        var _rev = flexColRepeater.itemsRev
                        var out = []
                        var n = flexColRepeater.count
                        for (var i = 0; i < n; i++) {
                            var d = flexColRepeater.itemAt(i)
                            var c = (i < nodeItem.childNodes.length) ? nodeItem.childNodes[i] : null
                            var cst = (c && c.style) ? c.style : ({})
                            out.push({
                                naturalH: d ? d.naturalOuterH : 0,
                                grow: Number(cst.flex_grow || 0),
                                marginTopAuto: !!cst.margin_top_auto,
                                marginBottomAuto: !!cst.margin_bottom_auto
                            })
                        }
                        return out
                    }

                    readonly property real naturalHeight: Logic.computeFlexColNaturalHeight(colVertMetrics, nodeItem.rowGap)

                    readonly property var vertLayout: Logic.computeFlexColVertPass(
                        colVertMetrics,
                        boxInner.height,
                        nodeItem.rowGap,
                        String(nodeItem.st.justify_content || "flex-start")
                    )

                    Repeater {
                        id: flexColRepeater
                        property int itemsRev: 0
                        onItemAdded: itemsRev += 1
                        onItemRemoved: itemsRev += 1
                        model: nodeItem.layoutMode === "flex-col" ? nodeItem.childNodes : []
                        delegate: Loader {
                            required property var modelData
                            required property int index
                            readonly property bool myShrinkX: Logic.computeFlexColChildShrink(
                                modelData ? modelData.style : null,
                                String(nodeItem.st.align_items || "stretch")
                            )
                            readonly property real naturalOuterW: item ? item.naturalOuterW : 0
                            readonly property real targetOuterW: item ? item.targetOuterW : boxInner.width
                            readonly property real naturalOuterH: item ? item.naturalOuterH : 0
                            readonly property real baselineOffset: item ? item.baselineOffset : 0
                            readonly property real myForcedH: (index < flexColContainer.vertLayout.forcedHeights.length)
                                ? flexColContainer.vertLayout.forcedHeights[index]
                                : -1
                            x: (index < flexColContainer.horizLayout.xs.length) ? flexColContainer.horizLayout.xs[index] : 0
                            y: (index < flexColContainer.vertLayout.ys.length) ? flexColContainer.vertLayout.ys[index] : 0
                            source: "StaticNode.qml"
                            onLoaded: {
                                item.pageController = nodeItem.pageController
                                item.parentMeasureIntrinsic = Qt.binding(function() { return nodeItem.measureIntrinsic || myShrinkX })
                                item.isFlexChild = true
                                item.inFlexRow = false
                                item.inFlexCol = true
                                item.shrinkInParent = Qt.binding(function() { return myShrinkX })
                                item.availableWidth = Qt.binding(function() { return boxInner.width })
                                item.forcedHeight = Qt.binding(function() { return myForcedH })
                                item.parentHovered = Qt.binding(function() { return nodeItem.effectiveHovered })
                                item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                                item.orderKey = Logic.childOrderKey(nodeItem.orderKey, Logic.orderKeySegment(index))
                                item.node = modelData
                            }
                        }
                    }
                }

                // C. Horizontal Flex Layout (both `flex-row` nowrap and `flex-wrap` wrap:
                //    margin-left/right: auto, align-items/self including baseline & stretch,
                //    align-content: center/etc. with min-height, justify-content, flex-grow)
                Item {
                    id: flexHorizContainer
                    visible: nodeItem.layoutMode === "flex-row" || nodeItem.layoutMode === "flex-wrap"
                    readonly property bool isWrap: nodeItem.layoutMode === "flex-wrap"
                    width: boxInner.width
                    height: boxInner.height

                    readonly property var horizMetrics: {
                        var _rev = flexHorizRepeater.itemsRev
                        var out = []
                        var n = flexHorizRepeater.count
                        for (var i = 0; i < n; i++) {
                            var d = flexHorizRepeater.itemAt(i)
                            var c = (i < nodeItem.childNodes.length) ? nodeItem.childNodes[i] : null
                            var cst = (c && c.style) ? c.style : ({})
                            out.push({
                                naturalW: d ? d.naturalOuterW : 0,
                                grow: Number(cst.flex_grow || 0),
                                marginLeftAuto: !!cst.margin_left_auto,
                                marginRightAuto: !!cst.margin_right_auto
                            })
                        }
                        return out
                    }

                    readonly property real naturalWidth: Logic.computeFlexNaturalWidth(horizMetrics, nodeItem.colGap)

                    readonly property var horizLayout: Logic.computeFlexHorizPass(
                        horizMetrics,
                        boxInner.width,
                        nodeItem.colGap,
                        isWrap,
                        String(nodeItem.st.justify_content || "flex-start")
                    )

                    readonly property var vertMetrics: {
                        var _rev = flexHorizRepeater.itemsRev
                        var out = []
                        var n = flexHorizRepeater.count
                        for (var i = 0; i < n; i++) {
                            var d = flexHorizRepeater.itemAt(i)
                            var c = (i < nodeItem.childNodes.length) ? nodeItem.childNodes[i] : null
                            var cst = (c && c.style) ? c.style : ({})
                            out.push({
                                naturalH: d ? d.naturalOuterH : 0,
                                baselineOffset: d ? d.baselineOffset : 0,
                                alignSelf: String(cst.align_self || "auto"),
                                marginTopAuto: !!cst.margin_top_auto,
                                marginBottomAuto: !!cst.margin_bottom_auto,
                                hasExplicitHeight: (cst.height !== null && cst.height !== undefined && Number(cst.height) > 0)
                            })
                        }
                        return out
                    }

                    readonly property var naturalLines: Logic.computeFlexNaturalLinesHeight(
                        horizLayout.lines,
                        vertMetrics,
                        nodeItem.rowGap,
                        String(nodeItem.st.align_items || "stretch")
                    )

                    readonly property real naturalHeight: naturalLines.totalNaturalHeight

                    readonly property var vertLayout: Logic.computeFlexVertPass(
                        horizLayout.lines,
                        vertMetrics,
                        naturalLines,
                        boxInner.height,
                        nodeItem.rowGap,
                        isWrap,
                        String(nodeItem.st.align_items || "stretch"),
                        String(nodeItem.st.align_content || "stretch")
                    )

                    Repeater {
                        id: flexHorizRepeater
                        property int itemsRev: 0
                        onItemAdded: itemsRev += 1
                        onItemRemoved: itemsRev += 1
                        model: (nodeItem.layoutMode === "flex-row" || nodeItem.layoutMode === "flex-wrap") ? nodeItem.childNodes : []
                        delegate: Loader {
                            required property var modelData
                            required property int index
                            readonly property real naturalOuterW: item ? item.naturalOuterW : 0
                            readonly property real naturalOuterH: item ? item.naturalOuterH : 0
                            readonly property real baselineOffset: item ? item.baselineOffset : 0
                            readonly property real slotWidth: (index < flexHorizContainer.horizLayout.slotWidths.length)
                                ? flexHorizContainer.horizLayout.slotWidths[index]
                                : boxInner.width
                            readonly property bool isGrowing: (index < flexHorizContainer.horizLayout.growFlags.length)
                                ? !!flexHorizContainer.horizLayout.growFlags[index]
                                : false
                            readonly property real myForcedH: (index < flexHorizContainer.vertLayout.forcedHeights.length)
                                ? flexHorizContainer.vertLayout.forcedHeights[index]
                                : -1
                            x: (index < flexHorizContainer.horizLayout.xs.length) ? flexHorizContainer.horizLayout.xs[index] : 0
                            y: (index < flexHorizContainer.vertLayout.ys.length) ? flexHorizContainer.vertLayout.ys[index] : 0
                            source: "StaticNode.qml"
                            onLoaded: {
                                item.pageController = nodeItem.pageController
                                item.parentMeasureIntrinsic = true
                                item.isFlexChild = true
                                item.inFlexRow = Qt.binding(function() { return !isGrowing })
                                item.inFlexCol = false
                                item.shrinkInParent = Qt.binding(function() { return !isGrowing })
                                item.availableWidth = Qt.binding(function() { return slotWidth })
                                item.forcedHeight = Qt.binding(function() { return myForcedH })
                                item.parentHovered = Qt.binding(function() { return nodeItem.effectiveHovered })
                                item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                                item.orderKey = Logic.childOrderKey(nodeItem.orderKey, Logic.orderKeySegment(index))
                                item.node = modelData
                            }
                        }
                    }
                }

                // D. CSS Grid Layout (`grid-template-columns`: px / fr / repeat / auto-fit, equal-height row stretching)
                Item {
                    id: gridContainer
                    visible: nodeItem.layoutMode === "grid"
                    width: boxInner.width
                    height: naturalHeight

                    readonly property var trackWidths: Logic.computeGridTrackWidths(
                        nodeItem.st.grid_cols,
                        boxInner.width,
                        nodeItem.colGap
                    )

                    readonly property var gridMetrics: {
                        var _rev = gridRepeater.itemsRev
                        var out = []
                        var n = gridRepeater.count
                        for (var i = 0; i < n; i++) {
                            var d = gridRepeater.itemAt(i)
                            var c = (i < nodeItem.childNodes.length) ? nodeItem.childNodes[i] : null
                            var cst = (c && c.style) ? c.style : ({})
                            out.push({
                                naturalH: d ? d.naturalOuterH : 0,
                                alignSelf: String(cst.align_self || "auto"),
                                hasExplicitHeight: (cst.height !== null && cst.height !== undefined && Number(cst.height) > 0)
                            })
                        }
                        return out
                    }

                    readonly property var gridLayout: Logic.computeGridLayout(
                        nodeItem.st.grid_cols,
                        gridMetrics,
                        boxInner.width,
                        nodeItem.colGap,
                        nodeItem.rowGap,
                        String(nodeItem.st.align_items || "stretch")
                    )

                    readonly property real naturalHeight: gridLayout.totalHeight

                    Repeater {
                        id: gridRepeater
                        property int itemsRev: 0
                        onItemAdded: itemsRev += 1
                        onItemRemoved: itemsRev += 1
                        model: nodeItem.layoutMode === "grid" ? nodeItem.childNodes : []
                        delegate: Loader {
                            required property var modelData
                            required property int index
                            readonly property real naturalOuterW: item ? item.naturalOuterW : 0
                            readonly property real naturalOuterH: item ? item.naturalOuterH : 0
                            readonly property real colW: {
                                var tw = gridContainer.trackWidths
                                if (!tw || tw.length === 0) return boxInner.width
                                return tw[index % tw.length]
                            }
                            readonly property real myForcedH: (index < gridContainer.gridLayout.forcedHeights.length)
                                ? gridContainer.gridLayout.forcedHeights[index]
                                : -1
                            x: (index < gridContainer.gridLayout.xs.length) ? gridContainer.gridLayout.xs[index] : 0
                            y: (index < gridContainer.gridLayout.ys.length) ? gridContainer.gridLayout.ys[index] : 0
                            source: "StaticNode.qml"
                            onLoaded: {
                                item.pageController = nodeItem.pageController
                                item.parentMeasureIntrinsic = Qt.binding(function() { return nodeItem.measureIntrinsic })
                                item.isFlexChild = false
                                item.inFlexRow = false
                                item.inFlexCol = false
                                item.shrinkInParent = false
                                item.availableWidth = Qt.binding(function() { return colW })
                                item.forcedHeight = Qt.binding(function() { return myForcedH })
                                item.parentHovered = Qt.binding(function() { return nodeItem.effectiveHovered })
                                item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                                item.orderKey = Logic.childOrderKey(nodeItem.orderKey, Logic.orderKeySegment(index))
                                item.node = modelData
                            }
                        }
                    }
                }
            }

            // Hover & click support for interactive boxes (e.g., nav link buttons, card links)
            MouseArea {
                visible: nodeItem.isInteractive
                anchors.fill: parent
                hoverEnabled: true
                propagateComposedEvents: !(nodeItem.node && nodeItem.node.href)
                acceptedButtons: (nodeItem.node && nodeItem.node.href) ? (Qt.LeftButton | Qt.RightButton) : Qt.NoButton
                cursorShape: (nodeItem.node && nodeItem.node.href) ? Qt.PointingHandCursor : Qt.ArrowCursor
                onEntered: nodeItem.selfHovered = true
                onExited: nodeItem.selfHovered = false
                onClicked: function(mouse) {
                    if (mouse.button === Qt.RightButton) {
                        if (nodeItem.node && nodeItem.node.href && nodeItem.pageController) {
                            nodeItem.pageController.openTextMenu(boxRect, mouse.x, mouse.y, String(nodeItem.node.href))
                        }
                        return
                    }
                    if (nodeItem.node && nodeItem.node.href && nodeItem.pageController) {
                        nodeItem.pageController.clearSelection()
                        nodeItem.pageController.activateLink(nodeItem.node.href)
                    }
                }
            }

            // Dual-contrast >=2px focus ring for keyboard-focused link boxes (cannot be hidden by page CSS)
            Rectangle {
                visible: boxRect.activeFocus
                anchors.fill: parent
                anchors.margins: -2
                radius: boxRect.radius + 2
                color: "transparent"
                border.width: 2
                border.color: nodeItem.focusRingColor
                z: 99
                Accessible.ignored: true

                Rectangle {
                    anchors.fill: parent
                    anchors.margins: 2
                    radius: boxRect.radius
                    color: "transparent"
                    border.width: 1
                    border.color: nodeItem.focusRingHaloColor
                    Accessible.ignored: true
                }
            }
        }
    }

    // ── 2. TEXT NODE (Structured inline runs rendered with native Text) ──
    // `textBox` carries focus, keys and accessibility; `textItem` draws. While part of this
    // block is selected, the read-only `selLoader` TextEdit (same rich text, same fixed line
    // height) draws instead, so the selection can cover any characters.
    Item {
        id: textBox
        visible: nodeItem.kind === "text"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        width: nodeItem.resolvedBoxW
        height: textItem.height
        activeFocusOnTab: nodeItem.kind === "text" && nodeItem.handlesOwnLink
        onActiveFocusChanged: if (activeFocus && nodeItem.pageController) nodeItem.pageController.ensureItemVisible(textBox)
        Keys.onReturnPressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Keys.onEnterPressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Keys.onSpacePressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Keys.onPressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController && Logic.isContextMenuKey(event.key, event.modifiers)) {
                nodeItem.pageController.openLinkMenuFor(textBox, nodeItem.ownHref)
                event.accepted = true
            }
        }
        Accessible.role: nodeItem.qtAccessibleRole(nodeItem.a11yInfo.roleKey)
        Accessible.name: nodeItem.a11yInfo.name
        Accessible.description: nodeItem.a11yInfo.description
        Accessible.ignored: nodeItem.a11yInfo.ignored
        Accessible.focusable: nodeItem.handlesOwnLink
        Accessible.focused: textBox.activeFocus
        Accessible.onPressAction: if (nodeItem.handlesOwnLink && nodeItem.pageController) {
            nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
        }

        Text {
            id: textItem
            width: textBox.width
            visible: !nodeItem.selEditReady
            textFormat: Text.RichText
            wrapMode: Text.WordWrap
            text: (nodeItem.kind === "text" && nodeItem.node && nodeItem.node.rich_html)
                ? Logic.scaleRichFontSizes(nodeItem.focusedInlineLinkIndex >= 0
                    ? Logic.highlightFocusedRichLink(nodeItem.node, nodeItem.focusedInlineLinkIndex, nodeItem.isDarkPageTheme)
                    : nodeItem.node.rich_html, nodeItem.textZoom)
                : ""
            Accessible.ignored: true

            color: {
                if (nodeItem.effectiveHovered && nodeItem.st.hover_color) {
                    return Logic.qtColor(nodeItem.st.hover_color, "#2563eb")
                }
                return Logic.qtColor(nodeItem.st.color, nodeItem.pageController ? nodeItem.pageController.defaultFg : "#18202c")
            }
            linkColor: {
                if (nodeItem.effectiveHovered && nodeItem.st.hover_color) {
                    return Logic.qtColor(nodeItem.st.hover_color, "#2563eb")
                }
                return Logic.qtColor(nodeItem.st.color, "#2563eb")
            }

            font.family: Logic.resolveQtFontFamily(
                nodeItem.st.font_family,
                nodeItem.pageController ? nodeItem.pageController.loadedFontMap : null,
                nodeItem.pageController ? nodeItem.pageController.defaultSans : "Avenir Next",
                nodeItem.pageController ? nodeItem.pageController.defaultMono : "Menlo"
            )
            font.pixelSize: Math.max(9, Math.round(Number(nodeItem.st.font_size || 16) * nodeItem.textZoom))
            font.weight: Number(nodeItem.st.font_weight || 400)
            font.italic: nodeItem.st.font_style === "italic" || nodeItem.st.font_style === "oblique"
            font.underline: {
                var dec = (nodeItem.effectiveHovered && nodeItem.st.hover_text_decoration)
                    ? nodeItem.st.hover_text_decoration
                    : String(nodeItem.st.text_decoration || "none")
                return dec === "underline"
            }
            font.strikeout: String(nodeItem.st.text_decoration || "none") === "line-through"
            font.letterSpacing: Number(nodeItem.st.letter_spacing || 0) * nodeItem.textZoom
            lineHeightMode: Text.FixedHeight
            lineHeight: Logic.computeLineHeightPx(nodeItem.st.font_size, nodeItem.st.line_height, nodeItem.textZoom)

            horizontalAlignment: {
                var a = String(nodeItem.st.text_align || "left")
                if (a === "center") return Text.AlignHCenter
                if (a === "right") return Text.AlignRight
                if (a === "justify") return Text.AlignJustify
                return Text.AlignLeft
            }

            // Link clicks are handled by textMouse (linkAt), which sits above this Text
        }

        // Whole-block selection highlight (no TextEdit needed for blocks selected end to end)
        Rectangle {
            visible: nodeItem.selFull && nodeItem.kind === "text"
            readonly property real cw: Math.min(textBox.width, Math.ceil(textItem.contentWidth) + 2)
            x: textItem.horizontalAlignment === Text.AlignHCenter ? (textBox.width - cw) / 2
                : (textItem.horizontalAlignment === Text.AlignRight ? textBox.width - cw : 0)
            width: cw
            height: textBox.height
            color: nodeItem.pageController ? nodeItem.pageController.selectionColor : "#663390ff"
            Accessible.ignored: true
        }

        // Read-only selection overlay: same rich text, font, colour, alignment and fixed line height
        Loader {
            id: selLoader
            width: textBox.width
            active: nodeItem.kind === "text" && nodeItem.selOverlayOn
            asynchronous: false
            sourceComponent: TextEdit {
                width: textBox.width
                readOnly: true
                selectByMouse: false
                selectByKeyboard: false
                activeFocusOnPress: false
                activeFocusOnTab: false
                persistentSelection: true
                textFormat: TextEdit.RichText
                wrapMode: TextEdit.WordWrap
                text: Logic.richHtmlForSelectableText(textItem.text, textItem.lineHeight)
                color: textItem.color
                font: textItem.font
                horizontalAlignment: textItem.horizontalAlignment
                selectionColor: nodeItem.pageController ? nodeItem.pageController.selectionColor : "#663390ff"
                selectedTextColor: textItem.color
                Accessible.ignored: true
            }
        }

        // Mouse: drag to select (also across blocks), double-click a word, triple-click the block,
        // Shift+click to extend, right-click for Copy / Select all / Copy link address.
        // A click without a drag still follows a link under the pointer.
        MouseArea {
            id: textMouse
            anchors.fill: parent
            enabled: nodeItem.kind === "text" && nodeItem.pageController !== null
            acceptedButtons: Qt.LeftButton | Qt.RightButton
            hoverEnabled: true
            preventStealing: true
            property bool overLink: false
            property bool dragging: false
            property real pressX: 0
            property real pressY: 0
            cursorShape: overLink ? Qt.PointingHandCursor : Qt.IBeamCursor
            onPositionChanged: function(mouse) {
                if (!pressed) {
                    overLink = textItem.linkAt(mouse.x, mouse.y) !== ""
                    return
                }
                if (!(mouse.buttons & Qt.LeftButton)) return
                if (!dragging && (Math.abs(mouse.x - pressX) > 4 || Math.abs(mouse.y - pressY) > 4)) {
                    dragging = true
                    nodeItem.pageController.selectionBegin(nodeItem, pressX, pressY)
                }
                if (dragging) nodeItem.pageController.selectionDragTo(textBox, mouse.x, mouse.y)
            }
            onPressed: function(mouse) {
                pressX = mouse.x
                pressY = mouse.y
                dragging = false
                if (mouse.button === Qt.RightButton) {
                    nodeItem.pageController.openTextMenu(textBox, mouse.x, mouse.y, textItem.linkAt(mouse.x, mouse.y))
                    return
                }
                if (nodeItem.pageController.isTripleClick(nodeItem)) {
                    nodeItem.pageController.selectBlock(nodeItem)
                    dragging = true
                    return
                }
                if ((mouse.modifiers & Qt.ShiftModifier) && nodeItem.pageController.hasSelection) {
                    dragging = true
                    nodeItem.pageController.selectionExtendTo(textBox, mouse.x, mouse.y)
                }
            }
            onReleased: function(mouse) {
                if (dragging) nodeItem.pageController.selectionFinished()
            }
            onClicked: function(mouse) {
                if (mouse.button !== Qt.LeftButton || dragging) return
                var link = textItem.linkAt(mouse.x, mouse.y)
                nodeItem.pageController.clearSelection()
                if (link) nodeItem.pageController.activateLink(link)
            }
            onDoubleClicked: function(mouse) {
                if (mouse.button !== Qt.LeftButton) return
                dragging = true
                nodeItem.pageController.selectWord(nodeItem, mouse.x, mouse.y)
            }
            onExited: overLink = false
        }

        // Dual-contrast >=2px focus ring when a single-link text node or an inline link inside it has focus
        Rectangle {
            visible: textBox.activeFocus || nodeItem.focusedInlineLinkIndex >= 0
            anchors.fill: parent
            anchors.margins: -3
            radius: 4
            color: "transparent"
            border.width: 2
            border.color: nodeItem.focusRingColor
            z: 99
            Accessible.ignored: true

            Rectangle {
                anchors.fill: parent
                anchors.margins: 2
                radius: 2
                color: "transparent"
                border.width: 1
                border.color: nodeItem.focusRingHaloColor
                Accessible.ignored: true
            }
        }

        // Keyboard-focusable & screen-reader-accessible companion items for inline `<a href>` runs
        // inside mixed-text paragraphs (no MouseArea; mouse clicks go through textMouse.linkAt).
        Repeater {
            model: nodeItem.inlineLinks
            delegate: Item {
                id: inlineLinkItem
                required property var modelData
                required property int index
                visible: nodeItem.kind === "text"
                x: 0
                y: 0
                width: Math.max(24, textBox.width)
                height: Math.max(18, textBox.height)
                activeFocusOnTab: true
                onActiveFocusChanged: {
                    if (activeFocus) {
                        nodeItem.focusedInlineLinkIndex = index
                        if (nodeItem.pageController) nodeItem.pageController.ensureItemVisible(textBox)
                    } else if (nodeItem.focusedInlineLinkIndex === index) {
                        nodeItem.focusedInlineLinkIndex = -1
                    }
                }
                Keys.onReturnPressed: function(event) {
                    if (nodeItem.pageController) {
                        nodeItem.pageController.activateLinkFromKeyboard(modelData.href)
                        event.accepted = true
                    }
                }
                Keys.onEnterPressed: function(event) {
                    if (nodeItem.pageController) {
                        nodeItem.pageController.activateLinkFromKeyboard(modelData.href)
                        event.accepted = true
                    }
                }
                Keys.onSpacePressed: function(event) {
                    if (nodeItem.pageController) {
                        nodeItem.pageController.activateLinkFromKeyboard(modelData.href)
                        event.accepted = true
                    }
                }
                Keys.onPressed: function(event) {
                    if (nodeItem.pageController && Logic.isContextMenuKey(event.key, event.modifiers)) {
                        nodeItem.pageController.openLinkMenuFor(inlineLinkItem, modelData.href)
                        event.accepted = true
                    }
                }
                Accessible.role: Accessible.Link
                Accessible.name: modelData.label
                Accessible.description: modelData.href
                Accessible.focusable: true
                Accessible.focused: activeFocus
                Accessible.onPressAction: if (nodeItem.pageController) {
                    nodeItem.pageController.activateLinkFromKeyboard(modelData.href)
                }
            }
        }
    }

    // ── 3. IMAGE NODE (Strictly verified local `file://` URL + object-fit, never `data:`) ─
    Rectangle {
        id: imageFrame
        visible: nodeItem.kind === "image"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        clip: true
        activeFocusOnTab: nodeItem.kind === "image" && nodeItem.handlesOwnLink
        onActiveFocusChanged: if (activeFocus && nodeItem.pageController) nodeItem.pageController.ensureItemVisible(imageFrame)
        Keys.onReturnPressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Keys.onEnterPressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Keys.onSpacePressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Accessible.role: nodeItem.qtAccessibleRole(nodeItem.a11yInfo.roleKey)
        Accessible.name: nodeItem.a11yInfo.name
        Accessible.description: {
            var baseDesc = String(nodeItem.a11yInfo.description || "")
            if (imageFrame.unavailableReason === "") return baseDesc
            return baseDesc ? (baseDesc + " (" + imageFrame.unavailableReason + ")") : imageFrame.unavailableReason
        }
        Accessible.ignored: nodeItem.a11yInfo.ignored
        Accessible.focusable: nodeItem.handlesOwnLink
        Accessible.focused: imageFrame.activeFocus
        Accessible.onPressAction: if (nodeItem.handlesOwnLink && nodeItem.pageController) {
            nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
        }

        readonly property string imgFileUrl: (nodeItem.kind === "image"
            && nodeItem.node
            && nodeItem.node.file_url
            && String(nodeItem.node.file_url).indexOf("file://") === 0)
            ? String(nodeItem.node.file_url)
            : ""

        property string resolvedImgSource: ""
        property string unavailableReason: ""
        property int imgReqGen: 0
        property bool imgAlive: true
        property bool imgReadyInit: false

        function releaseAcquiredImgSource() {
            var prev = resolvedImgSource
            resolvedImgSource = ""
            if (prev !== "" && nodeItem.pageController && nodeItem.pageController.releaseRasterImage) {
                nodeItem.pageController.releaseRasterImage(prev)
            }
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
            if (nodeItem.kind !== "image" || imgFileUrl === "") return
            var ctrl = nodeItem.pageController
            if (!ctrl || !ctrl.resolveRasterImage) {
                var plan = Logic.decideRasterImagePlan(imgFileUrl, false)
                if (plan.mode === "direct") resolvedImgSource = plan.source
                return
            }
            ctrl.resolveRasterImage(imgFileUrl, function(res) {
                if (!imgAlive || gen !== imgReqGen) {
                    if (res && res.ok && res.source && ctrl && ctrl.releaseRasterImage) {
                        ctrl.releaseRasterImage(res.source)
                    }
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

        onImgFileUrlChanged: if (imgReadyInit) refreshImgSource()
        Component.onCompleted: {
            imgReadyInit = true
            refreshImgSource()
        }
        Component.onDestruction: {
            imgAlive = false
            imgReqGen += 1
            releaseAcquiredImgSource()
        }

        readonly property bool imgReady: imgLoader.item !== null && imgLoader.item.status === Image.Ready
        readonly property var decodeSizeCap: Logic.computeImageSourceSizeCap(nodeItem.resolvedBoxW, nodeItem.st, nodeItem.zoom)
        readonly property real imgSrcW: imgLoader.item ? imgLoader.item.implicitWidth : 0
        readonly property real imgSrcH: imgLoader.item ? imgLoader.item.implicitHeight : 0

        readonly property real natW: (nodeItem.node && nodeItem.node.natural_width)
            ? Number(nodeItem.node.natural_width) * nodeItem.zoom
            : (imgSrcW > 0 ? imgSrcW * nodeItem.zoom : 0)
        readonly property real natH: (nodeItem.node && nodeItem.node.natural_height)
            ? Number(nodeItem.node.natural_height) * nodeItem.zoom
            : (imgSrcH > 0 ? imgSrcH * nodeItem.zoom : 0)

        width: {
            var rawW = Math.min(nodeItem.resolvedBoxW, Math.round(320 * nodeItem.zoom))
            if (nodeItem.st.width > 0) rawW = Math.min(nodeItem.maxSlotW, Number(nodeItem.st.width) * nodeItem.zoom)
            else if (nodeItem.st.width_pct > 0) rawW = nodeItem.maxSlotW * (Number(nodeItem.st.width_pct) / 100.0)
            else if (natW > 0) rawW = Math.min(nodeItem.resolvedBoxW, natW)
            return Logic.clampCanvasDim(rawW, Logic.MAX_IMAGE_DIM)
        }
        height: {
            var rawH = Math.round(140 * nodeItem.zoom)
            if (nodeItem.st.height > 0) rawH = Number(nodeItem.st.height) * nodeItem.zoom
            else if (natW > 0 && natH > 0) rawH = Math.max(1, Math.round(width * natH / natW))
            return Logic.clampCanvasDim(rawH, Logic.MAX_IMAGE_DIM)
        }

        radius: {
            var r = Number(nodeItem.st.border_radius || 0)
            if (r <= 0) return 0
            if (nodeItem.st.border_radius_pct) return Math.min(width, height) * (r / 100.0)
            return Math.min(r * nodeItem.zoom, Math.min(width, height) / 2)
        }
        color: (imageFrame.imgReady || (width <= 48 && height <= 48))
            ? "transparent"
            : Logic.qtColor(nodeItem.st.bg_color, "#1e293b")
        border.width: nodeItem.borderW
        border.color: (nodeItem.borderW > 0 && !Logic.isTransparentColor(nodeItem.st.border_color))
            ? Logic.qtColor(nodeItem.st.border_color, "#94a3b8")
            : "transparent"

        // Only instantiate QQuickImage once a resolved URL (`image://sandbox-media/...` on
        // Basecamp 0.4.1+, or verified local `file://` on older Basecamp) is available.
        Loader {
            id: imgLoader
            anchors.fill: parent
            anchors.margins: nodeItem.borderW
            active: nodeItem.kind === "image" && imageFrame.resolvedImgSource !== ""
            sourceComponent: Image {
                source: imageFrame.resolvedImgSource
                // Security (Round 2 New 4): Cap Qt's decoded RGBA buffer size acyclically
                // to <= 2048px (2x layout width) so decoded image RAM stays tightly bounded.
                sourceSize.width: imageFrame.decodeSizeCap.width
                sourceSize.height: imageFrame.decodeSizeCap.height
                fillMode: {
                    var fit = String(nodeItem.st.object_fit || "contain")
                    if (fit === "cover") return Image.PreserveAspectCrop
                    if (fit === "fill") return Image.Stretch
                    if (fit === "none") return Image.Pad
                    return Image.PreserveAspectFit
                }
                smooth: true
                asynchronous: true
                onStatusChanged: {
                    if (status === Image.Error) imageFrame.handleImageDecodeError()
                }
            }
        }

        // Only show non-empty alt text (or alt + plain refusal reason) when the frame is large enough
        Text {
            readonly property string altStr: (nodeItem.node && nodeItem.node.alt) ? String(nodeItem.node.alt).trim() : ""
            readonly property string displayStr: Logic.formatImagePlaceholderText(altStr, imageFrame.unavailableReason)
            visible: !imageFrame.imgReady
                && displayStr.length > 0
                && imageFrame.width >= 48
                && imageFrame.height >= 24
            anchors.centerIn: parent
            width: Math.max(0, parent.width - 12)
            textFormat: Text.PlainText
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            maximumLineCount: Math.max(1, Math.floor((parent.height - 8) / Math.max(12, Math.round(14 * nodeItem.textZoom))))
            elide: Text.ElideRight
            clip: true
            text: displayStr
            color: "#94a3b8"
            font.pixelSize: Math.max(10, Math.round(12 * nodeItem.textZoom))
            Accessible.ignored: true
        }

        MouseArea {
            visible: !!(nodeItem.node && nodeItem.node.href)
            anchors.fill: parent
            cursorShape: Qt.PointingHandCursor
            onClicked: if (nodeItem.pageController && nodeItem.node && nodeItem.node.href) {
                nodeItem.pageController.activateLink(nodeItem.node.href)
            }
        }

        Rectangle {
            visible: imageFrame.activeFocus
            anchors.fill: parent
            radius: imageFrame.radius
            color: "transparent"
            border.width: 2
            border.color: nodeItem.focusRingColor
            z: 99
            Accessible.ignored: true

            Rectangle {
                anchors.fill: parent
                anchors.margins: 2
                radius: Math.max(0, imageFrame.radius - 2)
                color: "transparent"
                border.width: 1
                border.color: nodeItem.focusRingHaloColor
                Accessible.ignored: true
            }
        }
    }

    // ── 4. INLINE / SVG-FILE NODE (Zero QtSvg — native Canvas draw ops) ──
    Canvas {
        id: svgCanvas
        visible: nodeItem.kind === "svg"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        activeFocusOnTab: nodeItem.kind === "svg" && nodeItem.handlesOwnLink
        onActiveFocusChanged: if (activeFocus && nodeItem.pageController) nodeItem.pageController.ensureItemVisible(svgCanvas)
        Keys.onReturnPressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Keys.onEnterPressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Keys.onSpacePressed: function(event) {
            if (nodeItem.handlesOwnLink && nodeItem.pageController) {
                nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
                event.accepted = true
            }
        }
        Accessible.role: nodeItem.qtAccessibleRole(nodeItem.a11yInfo.roleKey)
        Accessible.name: nodeItem.a11yInfo.name
        Accessible.description: nodeItem.a11yInfo.description
        Accessible.ignored: nodeItem.a11yInfo.ignored
        Accessible.focusable: nodeItem.handlesOwnLink
        Accessible.focused: svgCanvas.activeFocus
        Accessible.onPressAction: if (nodeItem.handlesOwnLink && nodeItem.pageController) {
            nodeItem.pageController.activateLinkFromKeyboard(nodeItem.ownHref)
        }
        property var svgNode: nodeItem.kind === "svg" ? nodeItem.node : null
        width: {
            var rawW = nodeItem.resolvedBoxW
            if (nodeItem.st.width > 0) rawW = Math.min(nodeItem.maxSlotW, Number(nodeItem.st.width) * nodeItem.zoom)
            else if (svgNode && svgNode.natural_width > 0) rawW = Math.min(nodeItem.resolvedBoxW, Number(svgNode.natural_width) * nodeItem.zoom)
            return Logic.clampCanvasDim(rawW, Logic.MAX_SVG_CANVAS_DIM)
        }
        height: {
            var rawH = Math.round(100 * nodeItem.zoom)
            if (nodeItem.st.height > 0) rawH = Number(nodeItem.st.height) * nodeItem.zoom
            else if (svgNode && svgNode.vb_w > 0 && svgNode.vb_h > 0) {
                rawH = Math.max(1, Math.round(width * Number(svgNode.vb_h) / Number(svgNode.vb_w)))
            }
            return Logic.clampCanvasDim(rawH, Logic.MAX_SVG_CANVAS_DIM)
        }
        renderStrategy: Canvas.Cooperative
        onPaint: {
            if (!visible || !svgNode) return
            var ctx = getContext("2d")
            Logic.drawSvgToCanvas(ctx, svgNode, width, height)
        }
        onAvailableChanged: if (available && visible) requestPaint()
        onSvgNodeChanged: if (visible) requestPaint()
        onWidthChanged: if (visible) requestPaint()
        onHeightChanged: if (visible) requestPaint()
        Component.onCompleted: if (visible) requestPaint()

        MouseArea {
            visible: !!(nodeItem.node && nodeItem.node.href)
            anchors.fill: parent
            cursorShape: Qt.PointingHandCursor
            onClicked: if (nodeItem.pageController && nodeItem.node && nodeItem.node.href) {
                nodeItem.pageController.activateLink(nodeItem.node.href)
            }
        }

        Rectangle {
            visible: svgCanvas.activeFocus
            anchors.fill: parent
            anchors.margins: -2
            radius: 4
            color: "transparent"
            border.width: 2
            border.color: nodeItem.focusRingColor
            z: 99
            Accessible.ignored: true

            Rectangle {
                anchors.fill: parent
                anchors.margins: 2
                radius: 2
                color: "transparent"
                border.width: 1
                border.color: nodeItem.focusRingHaloColor
                Accessible.ignored: true
            }
        }
    }

    // ── 5. HORIZONTAL RULE (<hr>) ────────────────────────────────────────
    Rectangle {
        id: hrRect
        visible: nodeItem.kind === "hr"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        width: nodeItem.resolvedBoxW
        height: Math.max(1, Number(nodeItem.st.height || 1))
        color: Logic.qtColor(nodeItem.st.bg_color || nodeItem.st.border_color, "#94a3b8")
        Accessible.role: Accessible.Separator
        Accessible.name: nodeItem.a11yInfo.name
        Accessible.ignored: nodeItem.a11yInfo.ignored
    }

    // ── 6. COLLAPSIBLE DETAILS (<details>/<summary>, zero JS) ────────────
    Column {
        id: detailsCol
        visible: nodeItem.kind === "details"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        width: nodeItem.resolvedBoxW
        spacing: Math.round(6 * nodeItem.zoom)
        property bool expanded: !!(nodeItem.node && nodeItem.node.open)

        Rectangle {
            id: summaryToggle
            width: detailsCol.width
            implicitHeight: sumRow.implicitHeight + Math.round(10 * nodeItem.zoom)
            height: implicitHeight
            radius: Math.round(6 * nodeItem.zoom)
            color: Logic.qtColor(nodeItem.st.bg_color, "transparent")
            border.width: nodeItem.borderW
            border.color: (nodeItem.borderW > 0 && !Logic.isTransparentColor(nodeItem.st.border_color)) ? Logic.qtColor(nodeItem.st.border_color, "#94a3b8") : "transparent"
            activeFocusOnTab: nodeItem.kind === "details"
            onActiveFocusChanged: if (activeFocus && nodeItem.pageController) nodeItem.pageController.ensureItemVisible(summaryToggle)
            Keys.onReturnPressed: function(event) { detailsCol.expanded = !detailsCol.expanded; event.accepted = true }
            Keys.onEnterPressed: function(event) { detailsCol.expanded = !detailsCol.expanded; event.accepted = true }
            Keys.onSpacePressed: function(event) { detailsCol.expanded = !detailsCol.expanded; event.accepted = true }
            Accessible.role: Accessible.Button
            Accessible.name: nodeItem.a11yInfo.name
            Accessible.description: nodeItem.a11yInfo.description
            Accessible.checkable: true
            Accessible.checked: detailsCol.expanded
            Accessible.focusable: true
            Accessible.focused: summaryToggle.activeFocus
            Accessible.onPressAction: detailsCol.expanded = !detailsCol.expanded
            Accessible.onToggleAction: detailsCol.expanded = !detailsCol.expanded

            Row {
                id: sumRow
                x: Math.round(8 * nodeItem.zoom)
                y: Math.round(5 * nodeItem.zoom)
                width: parent.width - Math.round(16 * nodeItem.zoom)
                spacing: Math.round(6 * nodeItem.zoom)

                Text {
                    textFormat: Text.PlainText
                    text: detailsCol.expanded ? "▾" : "▸"
                    color: Logic.qtColor(nodeItem.st.color, nodeItem.pageController ? nodeItem.pageController.defaultFg : "#18202c")
                    font.pixelSize: Math.max(11, Math.round(Number(nodeItem.st.font_size || 15) * nodeItem.textZoom))
                    Accessible.ignored: true
                }
                Loader {
                    width: Math.max(0, sumRow.width - Math.round(18 * nodeItem.textZoom))
                    source: (nodeItem.kind === "details" && nodeItem.node && nodeItem.node.summary) ? "StaticNode.qml" : ""
                    onLoaded: {
                        item.pageController = nodeItem.pageController
                        item.parentMeasureIntrinsic = false
                        item.inFlexRow = false
                        item.availableWidth = Qt.binding(function() { return Math.max(0, sumRow.width - Math.round(18 * nodeItem.textZoom)) })
                        item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                        item.orderKey = Logic.childOrderKey(nodeItem.orderKey, "00000")
                        item.node = nodeItem.node.summary
                    }
                }
            }

            MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: detailsCol.expanded = !detailsCol.expanded
            }

            Rectangle {
                visible: summaryToggle.activeFocus
                anchors.fill: parent
                anchors.margins: -2
                radius: summaryToggle.radius + 2
                color: "transparent"
                border.width: 2
                border.color: nodeItem.focusRingColor
                z: 99
                Accessible.ignored: true

                Rectangle {
                    anchors.fill: parent
                    anchors.margins: 2
                    radius: summaryToggle.radius
                    color: "transparent"
                    border.width: 1
                    border.color: nodeItem.focusRingHaloColor
                    Accessible.ignored: true
                }
            }
        }

        Column {
            id: detailsBodyCol
            visible: detailsCol.expanded
            x: Math.round(16 * nodeItem.zoom)
            width: Math.max(0, detailsCol.width - Math.round(16 * nodeItem.zoom))
            spacing: Math.round(4 * nodeItem.zoom)

            Repeater {
                model: (nodeItem.kind === "details" && detailsCol.expanded) ? nodeItem.childNodes : []
                delegate: Loader {
                    required property var modelData
                    required property int index
                    width: detailsBodyCol.width
                    source: "StaticNode.qml"
                    onLoaded: {
                        item.pageController = nodeItem.pageController
                        item.parentMeasureIntrinsic = false
                        item.inFlexRow = false
                        item.availableWidth = Qt.binding(function() { return detailsBodyCol.width })
                        item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                        item.orderKey = Logic.childOrderKey(Logic.childOrderKey(nodeItem.orderKey, "00001"), Logic.orderKeySegment(index))
                        item.node = modelData
                    }
                }
            }
        }
    }

    // ── 7. TABLE NODE (<table> -> <tr> -> <th>/<td>) ─────────────────────
    Column {
        id: tableCol
        visible: nodeItem.kind === "table"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        width: nodeItem.resolvedBoxW
        spacing: 0
        readonly property var headerMeta: nodeItem.kind === "table"
            ? Logic.computeTableCellHeaders(nodeItem.node)
            : ({ colHeaders: [], rows: [] })
        // Column widths from the cells' content (longest word / longest line), shared by every row
        readonly property var colWidths: nodeItem.kind === "table"
            ? Logic.computeTableColumnWidths(nodeItem.node, tableCol.width, {
                charPx: Math.max(9, Number(nodeItem.st.font_size || 16) * nodeItem.textZoom) * 0.55,
                zoom: nodeItem.zoom
            })
            : []
        Accessible.role: Accessible.Table
        Accessible.name: nodeItem.a11yInfo.name

        // <caption>, drawn above the rows (no caption: nothing is created)
        Loader {
            width: tableCol.width
            source: (nodeItem.kind === "table" && nodeItem.node && nodeItem.node.caption) ? "StaticNode.qml" : ""
            onLoaded: {
                item.pageController = nodeItem.pageController
                item.parentMeasureIntrinsic = false
                item.inFlexRow = false
                item.availableWidth = Qt.binding(function() { return tableCol.width })
                item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                item.orderKey = Logic.childOrderKey(nodeItem.orderKey, "00000")
                item.node = nodeItem.node.caption
            }
        }

        Repeater {
            model: nodeItem.kind === "table" ? nodeItem.childNodes : []
            delegate: Rectangle {
                id: tableRowRect
                required property var modelData
                required property int index
                readonly property int rowIndex: index
                readonly property var cells: modelData ? Logic.toArray(modelData.children) : []
                readonly property var rowStyle: (modelData && modelData.style) ? modelData.style : ({})
                width: tableCol.width
                height: tableRow.implicitHeight
                color: Logic.qtColor(rowStyle.bg_color, "transparent")
                Accessible.role: Accessible.Row
                Accessible.name: "Row " + (index + 1)

                Row {
                    id: tableRow
                    width: parent.width
                    readonly property real cellW: cells.length > 0 ? Math.floor(parent.width / cells.length) : parent.width

                    Repeater {
                        model: cells
                        delegate: Loader {
                            required property var modelData
                            required property int index
                            readonly property var cellMeta: {
                                var rows = tableCol.headerMeta ? tableCol.headerMeta.rows : []
                                if (tableRowRect.rowIndex < rows.length && index < rows[tableRowRect.rowIndex].length) {
                                    return rows[tableRowRect.rowIndex][index]
                                }
                                return { isHeader: false, isRowHeader: false, headerText: "" }
                            }
                            readonly property real colW: (index < tableCol.colWidths.length && tableCol.colWidths[index] > 0)
                                ? tableCol.colWidths[index] : tableRow.cellW
                            width: colW
                            source: "StaticNode.qml"
                            onLoaded: {
                                item.pageController = nodeItem.pageController
                                item.parentMeasureIntrinsic = false
                                item.inFlexRow = false
                                item.availableWidth = Qt.binding(function() { return colW })
                                item.parentHref = Qt.binding(function() { return nodeItem.effectiveChildHref })
                                item.tableHeaderText = Qt.binding(function() { return cellMeta.headerText })
                                item.isRowHeaderCell = Qt.binding(function() { return cellMeta.isRowHeader })
                                item.orderKey = Logic.childOrderKey(Logic.childOrderKey(Logic.childOrderKey(nodeItem.orderKey, "00001"), Logic.orderKeySegment(tableRowRect.rowIndex)), Logic.orderKeySegment(index))
                                item.node = modelData
                            }
                        }
                    }
                }

                Rectangle {
                    anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
                    height: 1
                    color: Logic.qtColor(nodeItem.st.border_color, "#334155")
                    opacity: 0.45
                    Accessible.ignored: true
                }
            }
        }
    }

    // ── 8. MEDIA NODE (<video> / <audio>) ────────────────────────────────
    // Media card: Play checks the same-site file and opens it in the computer's own player.
    Loader {
        id: mediaLoader
        visible: nodeItem.kind === "media"
        active: nodeItem.kind === "media"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        width: nodeItem.resolvedBoxW
        height: (visible && item) ? item.implicitHeight : 0
        source: nodeItem.kind === "media" ? "MediaBlock.qml" : ""
        onLoaded: {
            if (!item) return
            item.node = Qt.binding(function() { return nodeItem.node })
            item.pageController = nodeItem.pageController
            item.resolvedBoxW = Qt.binding(function() { return nodeItem.resolvedBoxW })
            item.zoom = Qt.binding(function() { return nodeItem.zoom })
            item.textZoom = Qt.binding(function() { return nodeItem.textZoom })
            item.isDark = Qt.binding(function() { return nodeItem.isDarkPageTheme })
            item.focusRingColor = Qt.binding(function() { return nodeItem.focusRingColor })
            item.focusRingHaloColor = Qt.binding(function() { return nodeItem.focusRingHaloColor })
            item.sansFont = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.defaultSans : "Avenir Next" })
            item.monoFont = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.defaultMono : "Menlo" })
        }
    }

    // ── 9. EMBEDDED PDF NODE (<iframe src="...pdf">) ──────────────────────
    // Renders allowed same-site `.pdf` iframes natively via PdfView.qml (sized by width/height or width * 1.3).
    Loader {
        id: pdfLoader
        visible: nodeItem.kind === "pdf"
        active: nodeItem.kind === "pdf"
        x: nodeItem.boxXOffset
        y: nodeItem.mTop
        width: nodeItem.resolvedBoxW
        height: (visible && item) ? item.implicitHeight : 0
        source: nodeItem.kind === "pdf" ? "PdfView.qml" : ""
        onLoaded: {
            if (!item) return
            item.embedded = true
            item.node = Qt.binding(function() { return nodeItem.node })
            item.pageController = nodeItem.pageController
            item.imageHost = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.imageHost : null })
            item.resolvedBoxW = Qt.binding(function() { return nodeItem.resolvedBoxW })
            item.zoom = Qt.binding(function() { return nodeItem.zoom })
            item.textZoom = Qt.binding(function() { return nodeItem.textZoom })
            item.isDark = Qt.binding(function() { return nodeItem.isDarkPageTheme })
            item.surfaceBg = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.fallbackBg : (nodeItem.isDarkPageTheme ? "#0f172a" : "#ffffff") })
            item.cardSurface = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.chromeCard : (nodeItem.isDarkPageTheme ? "#171f2d" : "#f8fafc") })
            item.cardLine = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.chromeLine : (nodeItem.isDarkPageTheme ? "#2b364a" : "#cbd5e1") })
            item.cardInk = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.fallbackFg : (nodeItem.isDarkPageTheme ? "#f1f5f9" : "#0f172a") })
            item.cardDim = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.chromeDim : (nodeItem.isDarkPageTheme ? "#94a3b8" : "#475569") })
            item.cardAccent = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.chromeBrass : "#e5a93b" })
            item.focusRingColor = Qt.binding(function() { return nodeItem.focusRingColor })
            item.focusRingHaloColor = Qt.binding(function() { return nodeItem.focusRingHaloColor })
            item.sansFont = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.defaultSans : "Avenir Next" })
            item.monoFont = Qt.binding(function() { return nodeItem.pageController ? nodeItem.pageController.defaultMono : "Menlo" })
        }
    }
}
