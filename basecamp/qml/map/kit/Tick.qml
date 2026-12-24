// An ordinary tick box with plain words (Vest's Tick, with Level Builder's API: `label` and
// toggled(bool now), like kit/Check). Never red, never coloured before it is ticked. `noWrap` keeps the
// words on one line (the status bar).
import QtQuick
import QtQuick.Layouts

RowLayout {
    id: tick
    property Look look: Look {}
    property bool checked: false
    property string label: ""
    property bool noWrap: false
    signal toggled(bool now)
    Layout.fillWidth: false
    spacing: 10
    Rectangle {
        Layout.preferredWidth: tick.look.px(20)
        Layout.preferredHeight: tick.look.px(20)
        Layout.alignment: Qt.AlignTop
        Layout.topMargin: tick.look.px(1)
        radius: 4
        color: tick.checked ? tick.look.brass : "transparent"
        border.width: 2
        border.color: activeFocus ? tick.look.ink : tick.checked ? tick.look.brass : tick.look.dim
        activeFocusOnTab: true
        Accessible.role: Accessible.CheckBox
        Accessible.name: tick.label
        Accessible.checked: tick.checked
        Keys.onSpacePressed: tick.toggled(!tick.checked)
        Text { textFormat: Text.PlainText; anchors.centerIn: parent; visible: tick.checked; text: "✓"; color: tick.look.slate; font.family: tick.look.sans; font.pixelSize: tick.look.px(14); font.weight: Font.Bold }
        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: tick.toggled(!tick.checked) }
    }
    Text {
        textFormat: Text.PlainText
        Layout.fillWidth: !tick.noWrap
        text: tick.label
        color: tick.look.ink
        font.family: tick.look.sans
        font.weight: Font.Medium
        font.pixelSize: tick.look.px(16)
        lineHeight: 1.25
        wrapMode: tick.noWrap ? Text.NoWrap : Text.Wrap
        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: tick.toggled(!tick.checked) }
    }
}
