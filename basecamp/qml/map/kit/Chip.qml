// A toggle in a toolbar group: a tool, a layer, a kind filter. `selected` is the chosen one (accent outline).
// Its tip (kit/Tip.qml, through `look.tips`): `tipName` (the label when empty), its `keys` as keycaps
// (lib/keys.mjs caps(id, os)), and `tip`, one sentence of what it does. No tip unless it has keys, a
// sentence or its own tipName.
import QtQuick

Rectangle {
    id: chip
    property Look look: Look {}
    property string label: ""
    property string tip: ""
    property string tipName: ""
    property var keys: []
    property bool selected: false
    signal pressed()
    implicitWidth: chipText.implicitWidth + 18
    implicitHeight: 30
    radius: 6
    color: chip.selected ? look.raised : (chipArea.containsMouse ? look.hover : "transparent")
    border.width: chip.selected ? 2 : 1
    border.color: chip.selected ? look.brass : look.line
    Accessible.role: Accessible.Button
    Accessible.name: chip.label
    Accessible.description: chip.tip
    function showTip(now) { if (look.tips && (keys.length > 0 || tip !== "" || tipName !== "")) look.tips.show(chip, tipName !== "" ? tipName : label, keys, tip, now) }
    function hideTip() { if (look.tips) look.tips.hide(chip) }
    Component.onDestruction: hideTip()
    Text {
        id: chipText
        textFormat: Text.PlainText
        anchors.centerIn: parent
        text: chip.label
        color: look.ink
        font.family: look.sans
        font.pixelSize: look.px(15)
        font.weight: chip.selected ? Font.DemiBold : Font.Normal
    }
    MouseArea {
        id: chipArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onContainsMouseChanged: containsMouse ? chip.showTip(false) : chip.hideTip()
        onClicked: { chip.hideTip(); chip.pressed() }
    }
}
