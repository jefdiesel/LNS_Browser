// A round button with a drawn glyph and its word underneath, for the row under a place's name.
import QtQuick

Item {
    id: act
    property Look look: Look {}
    property string kind: ""            // save, saved, streets, copy, message, move, comment, photo, page
    property string label: ""
    property bool strong: false
    signal pressed()
    implicitWidth: look.px(68)
    implicitHeight: disc.height + 6 + word.implicitHeight
    activeFocusOnTab: true
    Accessible.role: Accessible.Button
    Accessible.name: label
    Keys.onReturnPressed: act.pressed()
    Keys.onSpacePressed: act.pressed()
    readonly property color tint: strong ? look.slate : look.ink
    onTintChanged: glyph.requestPaint()
    onKindChanged: glyph.requestPaint()
    Rectangle {
        id: disc
        anchors.horizontalCenter: parent.horizontalCenter
        width: act.look.px(44); height: width; radius: width / 2
        color: act.strong ? act.look.brass : area.containsMouse ? act.look.hover : act.look.raised
        border.width: act.activeFocus ? 2 : 0
        border.color: act.strong ? act.look.ink : act.look.brass
        Canvas {
            id: glyph
            anchors.centerIn: parent
            width: 20; height: 20
            onPaint: {
                var c = getContext("2d"), k = act.kind
                c.reset()
                c.strokeStyle = act.tint
                c.fillStyle = act.tint
                c.lineWidth = 1.7
                c.lineCap = "round"
                c.lineJoin = "round"
                c.beginPath()
                if (k === "save" || k === "saved") {
                    c.moveTo(5, 2.5); c.lineTo(15, 2.5); c.lineTo(15, 17.5); c.lineTo(10, 13.5); c.lineTo(5, 17.5); c.closePath()
                    if (k === "saved") c.fill()
                } else if (k === "streets") {
                    c.moveTo(4, 18); c.lineTo(7.5, 2); c.moveTo(16, 18); c.lineTo(12.5, 2)
                    c.moveTo(10, 3); c.lineTo(10, 5.5); c.moveTo(10, 8.7); c.lineTo(10, 11.3); c.moveTo(10, 14.5); c.lineTo(10, 17.5)
                } else if (k === "copy") {
                    c.rect(7, 7, 10, 10); c.moveTo(4.5, 13); c.lineTo(3, 13); c.lineTo(3, 3); c.lineTo(13, 3); c.lineTo(13, 4.5)
                } else if (k === "message" || k === "comment") {
                    c.moveTo(3, 3.5); c.lineTo(17, 3.5); c.lineTo(17, 13.5); c.lineTo(9, 13.5); c.lineTo(5.5, 17); c.lineTo(5.5, 13.5); c.lineTo(3, 13.5); c.closePath()
                } else if (k === "photo") {
                    c.rect(2.5, 4, 15, 12.5); c.moveTo(3, 14.5); c.lineTo(7.5, 9.5); c.lineTo(11, 13); c.lineTo(13, 11); c.lineTo(17, 14.5); c.moveTo(14.3, 7.6); c.arc(13.2, 7.6, 1.1, 0, Math.PI * 2)
                } else if (k === "page") {
                    c.rect(2.5, 3.5, 15, 13); c.moveTo(2.5, 7.5); c.lineTo(17.5, 7.5)
                    c.moveTo(6, 11); c.lineTo(14, 11); c.moveTo(6, 13.7); c.lineTo(11, 13.7)
                } else if (k === "move") {
                    c.moveTo(10, 2); c.lineTo(10, 18); c.moveTo(2, 10); c.lineTo(18, 10)
                    c.moveTo(7.8, 4.2); c.lineTo(10, 2); c.lineTo(12.2, 4.2); c.moveTo(7.8, 15.8); c.lineTo(10, 18); c.lineTo(12.2, 15.8)
                    c.moveTo(4.2, 7.8); c.lineTo(2, 10); c.lineTo(4.2, 12.2); c.moveTo(15.8, 7.8); c.lineTo(18, 10); c.lineTo(15.8, 12.2)
                }
                c.stroke()
            }
        }
    }
    Text {
        id: word
        anchors { top: disc.bottom; topMargin: 6; horizontalCenter: parent.horizontalCenter }
        width: parent.width + 6
        textFormat: Text.PlainText
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        text: act.label
        color: act.look.ink
        font.family: act.look.sans
        font.pixelSize: act.look.px(13)
        font.weight: Font.Medium
    }
    MouseArea { id: area; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: act.pressed() }
}
