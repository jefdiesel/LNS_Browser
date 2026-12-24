// A checkbox with its label to the right. `wraps`: a long label goes on to a second line (the box stays by the
// first) rather than eliding. `enabledNow` false: dimmed, and a click does nothing (the tip still shows).
// Its tip (kit/Tip.qml, through `look.tips`): `tipName` (the label when empty), its `keys` as keycaps
// (lib/keys.mjs caps(id, os)), and `tip`, one sentence of what it does. No tip unless it has keys, a
// sentence or its own tipName.
import QtQuick

Item {
    id: check
    property Look look: Look {}
    property string label: ""
    property bool checked: false
    property string tip: ""
    property string tipName: ""
    property var keys: []
    property bool wraps: false
    property bool enabledNow: true
    signal toggled(bool now)
    implicitWidth: box.width + 8 + (wraps ? Math.min(checkText.implicitWidth, look.px(160)) : checkText.implicitWidth)
    implicitHeight: Math.max(20, checkText.implicitHeight)
    opacity: enabledNow ? 1 : 0.5
    Accessible.role: Accessible.CheckBox
    Accessible.name: check.label
    Accessible.checked: check.checked
    Accessible.description: check.tip
    function showTip(now) { if (look.tips && (keys.length > 0 || tip !== "" || tipName !== "")) look.tips.show(check, tipName !== "" ? tipName : label, keys, tip, now) }
    function hideTip() { if (look.tips) look.tips.hide(check) }
    Component.onDestruction: hideTip()
    Rectangle {
        id: box
        width: 16; height: 16
        y: check.wraps ? Math.max(0, Math.round((checkMetrics.height - height) / 2)) : Math.round((check.height - height) / 2)
        radius: 3
        color: check.checked ? look.brass : "transparent"
        border.width: 1
        border.color: check.checked ? look.brass : look.line
        Text {
            anchors.centerIn: parent
            visible: check.checked
            text: "✓"
            color: look.slate
            font.pixelSize: 12
            font.weight: Font.Bold
        }
    }
    FontMetrics { id: checkMetrics; font: checkText.font }
    Text {
        id: checkText
        textFormat: Text.PlainText
        x: box.width + 8
        y: check.wraps ? 0 : Math.round((check.height - height) / 2)
        width: Math.max(0, check.width - box.width - 8)
        wrapMode: check.wraps ? Text.Wrap : Text.NoWrap
        elide: check.wraps ? Text.ElideNone : Text.ElideRight
        text: check.label
        color: look.ink
        font.family: look.sans
        font.pixelSize: look.px(15)
    }
    MouseArea {
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onContainsMouseChanged: containsMouse ? check.showTip(false) : check.hideTip()
        onClicked: { check.hideTip(); if (check.enabledNow) check.toggled(!check.checked) }
    }
}
