// One of a few choices in a row (ported from Names Wallet): the chosen one has an accent border and a
// dot. Use it for two to four options that all fit; a longer list is a Select.
import QtQuick

Rectangle {
    id: choice
    property Look look: Look {}
    property string label: ""
    property bool chosen: false
    signal pressed()
    implicitWidth: choiceText.implicitWidth + look.px(30)
    implicitHeight: look.px(38)
    radius: 6
    color: chosen ? look.raised : choiceArea.containsMouse ? look.hover : "transparent"
    border.width: chosen ? 2 : 1
    border.color: chosen ? look.brass : activeFocus ? look.brass : look.line
    activeFocusOnTab: true
    Accessible.role: Accessible.RadioButton
    Accessible.name: label
    Accessible.checked: chosen
    Keys.onReturnPressed: choice.pressed()
    Keys.onSpacePressed: choice.pressed()
    Text {
        id: choiceText
        anchors.centerIn: parent
        textFormat: Text.PlainText
        text: (choice.chosen ? "● " : "") + choice.label
        color: look.ink
        font.family: look.sans
        font.pixelSize: look.px(17)
        font.weight: choice.chosen ? Font.DemiBold : Font.Medium
    }
    MouseArea {
        id: choiceArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: choice.pressed()
    }
}
