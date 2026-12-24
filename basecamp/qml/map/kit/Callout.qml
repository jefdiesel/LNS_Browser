// A callout: a status line that floats under the control it is about (`target`), over everything (in
// look.overlay), so it never pushes the layout. One kind, one sentence, at most one action. It takes the
// keyboard while open: Esc or a click outside closes it, and no shortcut fires behind it (look.popups).
// show() opens it; it closes itself and says closed().
import QtQuick
import QtQuick.Layouts

Item {
    id: callout
    objectName: "callout"
    property Look look: Look {}
    property Item target: null
    property string kind: "problem"
    property string text: ""
    property string actionLabel: ""
    property bool open: false
    property Item backTo: null
    property Item home: null
    property bool counted: false
    signal act()
    signal closed()
    visible: open
    z: 900
    Accessible.role: Accessible.AlertMessage
    Accessible.name: text

    function show() {
        if (open) { place(); return }
        if (!home) home = parent
        var host = look.overlay || callout.Window.contentItem
        if (host) parent = host
        x = 0; y = 0
        width = parent ? parent.width : 0
        height = parent ? parent.height : 0
        if (!counted) { look.popups++; counted = true }
        open = true
        backTo = callout.Window.activeFocusItem
        place()
        callout.forceActiveFocus()
    }
    function close() {
        if (!open) return
        open = false
        if (counted) { look.popups--; counted = false }
        if (backTo) backTo.forceActiveFocus()
        backTo = null
        closed()
    }
    function place() {
        if (!parent) return
        var p = target ? target.mapToItem(callout, 0, target.height + 6) : Qt.point((width - bubble.width) / 2, 60)
        bubble.x = Math.max(8, Math.min(p.x, width - bubble.width - 8))
        var y0 = p.y
        if (target && y0 + bubble.height > height - 8) y0 = target.mapToItem(callout, 0, 0).y - bubble.height - 6
        bubble.y = Math.max(8, Math.min(y0, height - bubble.height - 8))
    }
    Component.onDestruction: if (counted) look.popups--
    Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Escape) callout.close()
        if (event.key !== Qt.Key_Tab && event.key !== Qt.Key_Backtab) event.accepted = true
    }

    MouseArea { anchors.fill: parent; onPressed: callout.close() }
    Rectangle {
        id: bubble
        objectName: "calloutBubble"
        width: Math.min(callout.look.px(360), callout.width - 16)
        height: line.implicitHeight + 24
        radius: 8
        color: callout.look.card
        border.width: 1
        border.color: callout.kind === "problem" ? callout.look.alarm : callout.look.line
        onHeightChanged: if (callout.open) callout.place()
        MouseArea { anchors.fill: parent } // a click inside doesn't close it
        StatusLine {
            id: line
            x: 12
            y: 12
            width: bubble.width - 24
            look: callout.look
            kind: callout.kind
            text: callout.text
            actionLabel: callout.actionLabel
            onAct: callout.act()
        }
    }
}
