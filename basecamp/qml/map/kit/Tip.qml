// The tip layer: one tip, drawn above everything (the app puts this over its whole area and sets
// `look.tips` to it), so a clipped panel never cuts a tip. Line 1 is the name (15 DemiBold) and its
// keycaps; line 2 what it does (14 dim). It shows 600 ms after hover, or at once on keyboard focus,
// under the control and left-aligned, and stays inside the app (above the control when there is no
// room below). Parts call show(owner, name, keys, help, now) and hide(owner).
import QtQuick

Item {
    id: tipRoot
    objectName: "tipLayer"
    property Look look: Look {}
    property Item owner: null
    property string name: ""
    property var keys: []
    property string help: ""
    readonly property bool showing: bubble.visible
    z: 1000

    function show(item, tipName, tipKeys, tipHelp, now) {
        if (!item) return
        owner = item
        name = tipName || ""
        keys = tipKeys || []
        help = tipHelp || ""
        if (now) { delay.stop(); place(); bubble.visible = true }
        else { bubble.visible = false; delay.restart() }
    }
    function hide(item) {
        if (item && item !== owner) return
        delay.stop()
        bubble.visible = false
        owner = null
    }
    function place() {
        if (!owner) return
        var below = owner.mapToItem(tipRoot, 0, owner.height + 6)
        var x = Math.min(below.x, tipRoot.width - bubble.width - 4)
        var y = below.y
        if (y + bubble.height > tipRoot.height - 4) y = owner.mapToItem(tipRoot, 0, 0).y - bubble.height - 6
        bubble.x = Math.max(4, x)
        bubble.y = Math.max(4, Math.min(y, tipRoot.height - bubble.height - 4))
    }

    TextMetrics {
        id: helpMetrics
        font.family: look.sans
        font.pixelSize: look.px(14)
        text: tipRoot.help
    }

    Timer {
        id: delay
        interval: 600
        onTriggered: if (tipRoot.owner && tipRoot.owner.visible) { tipRoot.place(); bubble.visible = true }
    }

    Rectangle {
        id: bubble
        objectName: "tip"
        visible: false
        readonly property int pad: 10
        width: Math.min(340, Math.ceil(Math.max(head.implicitWidth, tipRoot.help !== "" ? helpMetrics.advanceWidth : 0))) + 2 * pad
        height: column.implicitHeight + 16
        radius: 6
        color: look.card
        border.width: 1
        border.color: look.line
        onWidthChanged: if (visible) tipRoot.place()
        onHeightChanged: if (visible) tipRoot.place()
        Column {
            id: column
            x: bubble.pad
            y: 8
            width: bubble.width - 2 * bubble.pad
            spacing: 4
            Row {
                id: head
                spacing: 8
                Text {
                    id: nameText
                    objectName: "tipName"
                    textFormat: Text.PlainText
                    anchors.verticalCenter: parent.verticalCenter
                    text: tipRoot.name
                    color: look.ink
                    font.family: look.sans
                    font.pixelSize: look.px(15)
                    font.weight: Font.DemiBold
                }
                Repeater {
                    model: tipRoot.keys
                    Keycap { look: tipRoot.look; text: modelData; anchors.verticalCenter: parent.verticalCenter }
                }
            }
            Text {
                id: helpText
                objectName: "tipHelp"
                textFormat: Text.PlainText
                width: parent.width
                visible: text !== ""
                text: tipRoot.help
                color: look.dim
                font.family: look.sans
                font.pixelSize: look.px(14)
                wrapMode: Text.Wrap
            }
        }
    }
}
