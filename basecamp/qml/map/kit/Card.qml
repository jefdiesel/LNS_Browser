// A card: a raised block with an optional heading (19 DemiBold) and what the app puts inside (its
// default property), spaced 12 apart, 16 from its edges.
import QtQuick
import QtQuick.Layouts

Rectangle {
    id: card
    property Look look: Look {}
    property string title: ""
    default property alias content: inner.data
    Layout.fillWidth: true
    implicitWidth: column.implicitWidth + 32
    implicitHeight: column.implicitHeight + 32
    radius: 8
    color: look.card
    border.width: 1
    border.color: look.line
    ColumnLayout {
        id: column
        anchors { left: parent.left; right: parent.right; top: parent.top; margins: 16 }
        spacing: 12
        Text {
            textFormat: Text.PlainText
            Layout.fillWidth: true
            visible: card.title !== ""
            text: card.title
            color: card.look.ink
            font.family: card.look.sans
            font.pixelSize: card.look.px(card.look.sectionSize)
            font.weight: Font.DemiBold
            wrapMode: Text.Wrap
        }
        ColumnLayout {
            id: inner
            Layout.fillWidth: true
            spacing: 12
        }
    }
}
