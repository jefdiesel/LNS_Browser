// A small neutral count ("7"): ink on a pill. Never a status colour.
import QtQuick

Rectangle {
    id: badge
    property Look look: Look {}
    property string text: ""
    implicitWidth: Math.max(implicitHeight, badgeText.implicitWidth + 14)
    implicitHeight: look.px(22)
    radius: height / 2
    color: look.ink
    Accessible.role: Accessible.StaticText
    Accessible.name: text
    Text {
        id: badgeText
        anchors.centerIn: parent
        textFormat: Text.PlainText
        text: badge.text
        color: look.slate
        font.family: look.sans
        font.pixelSize: look.px(14)
        font.weight: Font.DemiBold
    }
}
