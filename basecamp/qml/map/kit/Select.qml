// A drop-down list in place of the stock ComboBox: the face shows the chosen option (it may elide:
// `elides` tells the layout walk so); the list opens over everything (in look.overlay) with section
// headings. Keyboard: Space or Return opens, Up and Down move, Return picks, Esc closes; while the list
// is open no shortcut fires behind it (look.popups). `options`: [{value, label}] rows, and {heading}
// rows that only head a section. picked(value, index) says a new choice; the app sets `value`.
// With `thumbBase` (the assets folder's URL) an option with a `file` shows that picture before its label: its
// first frame (`frameW` × `h`), fitted in a small square, on the face and in the list.
import QtQuick

Rectangle {
    id: select
    property Look look: Look {}
    property var options: []
    property var value: undefined
    property string placeholder: "Choose…"
    property string name: ""            // what it chooses, for screen readers ("Biome")
    property bool enabledNow: true
    readonly property bool elides: true
    property Item popup: null
    readonly property bool open: popup !== null
    property int highlight: -1
    property bool counted: false
    property string thumbBase: ""
    readonly property int thumbSide: look.px(22)
    readonly property bool faceThumb: thumbBase !== "" && currentIndex >= 0 && !!options[currentIndex].file
    readonly property int currentIndex: indexOf(value)
    readonly property string currentLabel: currentIndex >= 0 ? options[currentIndex].label : placeholder
    signal picked(var value, int index)

    implicitWidth: Math.min(look.px(280), faceText.implicitWidth + look.px(44))
    implicitHeight: look.px(34)
    radius: 6
    color: look.raised
    border.width: 1
    border.color: open || activeFocus ? look.brass : look.line
    opacity: enabledNow ? 1 : 0.55
    activeFocusOnTab: enabledNow
    Accessible.role: Accessible.ComboBox
    Accessible.name: name !== "" ? name : currentLabel
    Accessible.description: currentLabel

    function indexOf(v) {
        var o = options || []
        for (var i = 0; i < o.length; i++) if (!o[i].heading && o[i].value === v) return i
        return -1
    }
    /** The next row that can be picked from `from`, `step` 1 or -1 (or `from` when there is none). */
    function nextRow(from, step) {
        var o = options || []
        for (var i = from + step; i >= 0 && i < o.length; i += step) if (!o[i].heading) return i
        return from
    }
    function openList() {
        if (popup || !enabledNow) return
        var host = look.overlay || select.Window.contentItem
        if (!host) return
        highlight = currentIndex >= 0 ? currentIndex : nextRow(-1, 1)
        popup = listComponent.createObject(host, { width: host.width, height: host.height })
        if (!counted) { look.popups++; counted = true }
        select.forceActiveFocus()
    }
    function closeList() {
        // hidden at once, since destroy() is deferred and a list still on screen would take the next click
        if (popup) { popup.visible = false; popup.destroy(); popup = null }
        if (counted) { look.popups--; counted = false }
    }
    function pick(i) {
        var o = (options || [])[i]
        if (!o || o.heading) return
        closeList()
        if (o.value !== value) picked(o.value, i)
    }

    Keys.onPressed: function(event) {
        var k = event.key
        if (!open) {
            if (k === Qt.Key_Space || k === Qt.Key_Return || k === Qt.Key_Enter) { openList(); event.accepted = true }
            return
        }
        if (k === Qt.Key_Up) highlight = nextRow(highlight, -1)
        else if (k === Qt.Key_Down) highlight = nextRow(highlight, 1)
        else if (k === Qt.Key_Return || k === Qt.Key_Enter || k === Qt.Key_Space) pick(highlight)
        else if (k === Qt.Key_Escape) closeList()
        if (k === Qt.Key_Tab || k === Qt.Key_Backtab) closeList()
        else event.accepted = true
    }
    onActiveFocusChanged: if (!activeFocus) closeList()
    Component.onDestruction: closeList()

    component Thumb: Image {
        property var option: ({})
        width: select.thumbSide
        height: select.thumbSide
        source: select.thumbBase !== "" && option && option.file ? select.thumbBase + option.file : ""
        sourceClipRect: option && option.file ? Qt.rect(0, 0, option.frameW || 1, option.h || 1) : Qt.rect(0, 0, 0, 0)
        fillMode: Image.PreserveAspectFit
        smooth: false
        asynchronous: false
    }
    Thumb {
        id: faceThumbImage
        x: 8
        anchors.verticalCenter: parent.verticalCenter
        visible: select.faceThumb
        option: select.faceThumb ? select.options[select.currentIndex] : ({})
    }
    Text {
        id: faceText
        textFormat: Text.PlainText
        anchors.left: parent.left
        anchors.leftMargin: select.faceThumb ? 14 + select.thumbSide : 10
        anchors.right: chevron.left
        anchors.rightMargin: 6
        anchors.verticalCenter: parent.verticalCenter
        text: select.currentLabel
        color: select.currentIndex >= 0 ? select.look.ink : select.look.faint
        font.family: select.look.sans
        font.pixelSize: select.look.px(15)
        elide: Text.ElideRight
    }
    // a drawn chevron (a rotated glyph's box would stick out at bigger type): down when closed, up when open
    Canvas {
        id: chevron
        width: 10
        height: 6
        anchors.right: parent.right
        anchors.rightMargin: 12
        anchors.verticalCenter: parent.verticalCenter
        property bool up: select.open
        property color tint: select.look.dim
        onUpChanged: requestPaint()
        onTintChanged: requestPaint()
        onPaint: {
            var ctx = getContext("2d")
            ctx.reset()
            ctx.strokeStyle = tint
            ctx.lineWidth = 1.6
            ctx.lineCap = "round"
            ctx.lineJoin = "round"
            ctx.beginPath()
            ctx.moveTo(1, up ? 5 : 1)
            ctx.lineTo(5, up ? 1 : 5)
            ctx.lineTo(9, up ? 5 : 1)
            ctx.stroke()
        }
    }
    MouseArea {
        anchors.fill: parent
        enabled: select.enabledNow
        cursorShape: Qt.PointingHandCursor
        onClicked: {
            select.forceActiveFocus()
            if (select.open) select.closeList()
            else select.openList()
        }
    }

    Component {
        id: listComponent
        Item {
            id: page
            objectName: "selectPopup"
            readonly property bool elides: true // the layout walk: long options elide in the list
            z: 950
            MouseArea { anchors.fill: parent; onPressed: select.closeList(); onWheel: function(wheel) { wheel.accepted = true } } // a click outside closes it; nothing behind scrolls
            Rectangle {
                id: box
                objectName: "selectList"
                readonly property point below: select.mapToItem(page, 0, select.height + 2)
                readonly property real above: select.mapToItem(page, 0, 0).y - 2
                width: Math.min(page.width - 16, Math.max(select.width, select.look.px(200)))
                height: Math.min(list.contentHeight + 8, select.look.px(320), Math.max(below.y < page.height / 2 ? page.height - below.y - 8 : above - 8, select.look.px(96)))
                x: Math.max(8, Math.min(below.x, page.width - width - 8))
                y: below.y + height <= page.height - 8 ? below.y : Math.max(8, above - height)
                radius: 6
                color: select.look.card
                border.width: 1
                border.color: select.look.line
                MouseArea { anchors.fill: parent } // a click on the list's edge keeps it open
                ListView {
                    id: list
                    anchors.fill: parent
                    anchors.margins: 4
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    model: select.options
                    currentIndex: select.highlight
                    onCurrentIndexChanged: positionViewAtIndex(currentIndex, ListView.Contain)
                    delegate: Rectangle {
                        width: list.width
                        height: modelData.heading ? select.look.px(26) : select.look.px(32)
                        radius: 4
                        color: !modelData.heading && index === select.highlight ? select.look.raised : "transparent"
                        readonly property bool thumbed: select.thumbBase !== "" && !modelData.heading && !!modelData.file
                        Thumb {
                            x: 8
                            anchors.verticalCenter: parent.verticalCenter
                            visible: parent.thumbed
                            option: parent.thumbed ? modelData : ({})
                        }
                        Text {
                            textFormat: Text.PlainText
                            x: parent.thumbed ? 14 + select.thumbSide : 8
                            width: parent.width - x - 8
                            anchors.verticalCenter: parent.verticalCenter
                            text: modelData.heading ? modelData.heading : modelData.label
                            color: modelData.heading ? select.look.dim : select.look.ink
                            font.family: select.look.sans
                            font.pixelSize: select.look.px(modelData.heading ? 13 : 15)
                            font.weight: modelData.heading || index === select.currentIndex ? Font.DemiBold : Font.Normal
                            elide: Text.ElideRight
                        }
                        MouseArea {
                            anchors.fill: parent
                            enabled: !modelData.heading
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onEntered: select.highlight = index
                            onClicked: select.pick(index)
                        }
                    }
                    Component.onCompleted: positionViewAtIndex(Math.max(0, select.highlight), ListView.Contain)
                }
            }
        }
    }
}
