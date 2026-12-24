// A small button with a drawn glyph (ported from Names Wallet): search, gear, copy, trash, and the eye
// (eye / eye-off) the Layers box uses. It always has a name for its tip and for screen readers (`label`),
// since it has no words of its own.
import QtQuick

Rectangle {
    id: iconButton
    property Look look: Look {}
    property string kind: ""            // search, gear, copy, trash, eye, eye-off
    property string label: ""           // what it does, for the tip and screen readers
    property string tip: ""
    property var keys: []
    property bool boxed: false
    readonly property color tint: iconArea.containsMouse || activeFocus ? look.brass : look.ink
    signal pressed()
    implicitWidth: boxed ? 36 : 26
    implicitHeight: boxed ? 36 : 26
    radius: 6
    color: iconArea.containsMouse ? look.raised : boxed ? look.slate : "transparent"
    border.width: boxed || activeFocus ? 1 : 0
    border.color: activeFocus ? look.brass : look.line
    activeFocusOnTab: true
    Accessible.role: Accessible.Button
    Accessible.name: label
    Accessible.description: tip
    Keys.onReturnPressed: iconButton.pressed()
    Keys.onSpacePressed: iconButton.pressed()
    onTintChanged: glyph.requestPaint()
    onKindChanged: glyph.requestPaint()
    function showTip(now) { if (look.tips && label !== "") look.tips.show(iconButton, label, keys, tip, now) }
    function hideTip() { if (look.tips) look.tips.hide(iconButton) }
    onActiveFocusChanged: activeFocus ? showTip(true) : hideTip()
    Component.onDestruction: hideTip()
    Canvas {
        id: glyph
        anchors.centerIn: parent
        width: 16
        height: 16
        onPaint: {
            var ctx = getContext("2d")
            ctx.reset()
            ctx.strokeStyle = iconButton.tint
            ctx.fillStyle = iconButton.tint
            ctx.lineCap = "round"
            ctx.lineJoin = "round"
            ctx.lineWidth = 1.5
            ctx.beginPath()
            var k = iconButton.kind
            if (k === "search") {
                ctx.arc(6.75, 6.75, 4.5, 0, Math.PI * 2)
                ctx.moveTo(10.2, 10.2)
                ctx.lineTo(14.2, 14.2)
            } else if (k === "gear") {
                for (var tooth = 0; tooth < 8; tooth++) {
                    var angle = tooth * Math.PI / 4
                    ctx.moveTo(8 + Math.cos(angle) * 5.2, 8 + Math.sin(angle) * 5.2)
                    ctx.lineTo(8 + Math.cos(angle) * 7, 8 + Math.sin(angle) * 7)
                }
                ctx.moveTo(12.6, 8)
                ctx.arc(8, 8, 4.6, 0, Math.PI * 2)
                ctx.moveTo(9.8, 8)
                ctx.arc(8, 8, 1.8, 0, Math.PI * 2)
            } else if (k === "copy") {
                ctx.rect(5.5, 5.5, 8, 8)
                ctx.moveTo(3.5, 10.5)
                ctx.lineTo(2.5, 10.5)
                ctx.lineTo(2.5, 2.5)
                ctx.lineTo(10.5, 2.5)
                ctx.lineTo(10.5, 3.5)
            } else if (k === "trash") {
                ctx.moveTo(2.5, 4.5)
                ctx.lineTo(13.5, 4.5)
                ctx.moveTo(6, 4.5)
                ctx.lineTo(6, 2.5)
                ctx.lineTo(10, 2.5)
                ctx.lineTo(10, 4.5)
                ctx.moveTo(4, 4.5)
                ctx.lineTo(4.8, 14)
                ctx.lineTo(11.2, 14)
                ctx.lineTo(12, 4.5)
                ctx.moveTo(6.8, 7.2)
                ctx.lineTo(6.9, 11.3)
                ctx.moveTo(9.2, 7.2)
                ctx.lineTo(9.1, 11.3)
            } else if (k === "eye" || k === "eye-off") {
                // an almond and its pupil; eye-off adds a slash and dims the almond
                ctx.moveTo(1.5, 8)
                ctx.quadraticCurveTo(8, 1.5, 14.5, 8)
                ctx.quadraticCurveTo(8, 14.5, 1.5, 8)
                ctx.moveTo(10.2, 8)
                ctx.arc(8, 8, 2.2, 0, Math.PI * 2)
                if (k === "eye-off") {
                    ctx.moveTo(2.5, 13.5)
                    ctx.lineTo(13.5, 2.5)
                }
            }
            ctx.stroke()
        }
    }
    MouseArea {
        id: iconArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onContainsMouseChanged: containsMouse ? iconButton.showTip(false) : iconButton.hideTip()
        onClicked: { iconButton.hideTip(); iconButton.pressed() }
    }
}
