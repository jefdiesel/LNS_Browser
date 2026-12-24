// One key as a keycap: 13 DemiBold in a 1 px box, radius 4, padding 6 × 2. Tips, the Keys sheet and the
// playtest legend show keys this way; a key is never glued into a label.
import QtQuick

Rectangle {
    id: cap
    property Look look: Look {}
    property string text: ""
    // fixed colours on a backdrop that doesn't follow the theme (the playtest); the theme's otherwise
    property color textTone: look.dim
    property color lineTone: look.line
    implicitWidth: capText.implicitWidth + 12
    implicitHeight: capText.implicitHeight + 4
    radius: 4
    color: "transparent"
    border.width: 1
    border.color: cap.lineTone
    Accessible.role: Accessible.StaticText
    Accessible.name: cap.text
    Text {
        id: capText
        textFormat: Text.PlainText
        anchors.centerIn: parent
        text: cap.text
        color: cap.textTone
        font.family: look.sans
        font.pixelSize: look.px(look.keycapSize)
        font.weight: Font.DemiBold
    }
}
