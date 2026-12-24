// A text box of a few lines, with room left shown under it when it gets short.
import QtQuick

Rectangle {
    id: note
    property Look look: Look {}
    property alias text: input.text
    property string hint: ""
    property int most: 280
    readonly property int room: most - Array.from(input.text).length
    implicitHeight: Math.max(look.px(96), input.contentHeight + 20)
    radius: 6
    color: look.slate
    border.width: 1
    border.color: room < 0 ? "#E5484D" : input.activeFocus ? look.brass : look.line
    TextEdit {
        id: input
        anchors.fill: parent
        anchors.margins: 10
        textFormat: TextEdit.PlainText
        wrapMode: TextEdit.Wrap
        color: note.look.ink
        selectionColor: note.look.brass
        selectedTextColor: note.look.slate
        font.family: note.look.sans
        font.pixelSize: note.look.px(17)
        selectByMouse: true
        activeFocusOnTab: true
        Accessible.name: note.hint
        // Tab leaves the box
        Keys.onTabPressed: nextItemInFocusChain(true).forceActiveFocus()
        Keys.onBacktabPressed: nextItemInFocusChain(false).forceActiveFocus()
    }
    Text {
        anchors { left: parent.left; right: parent.right; top: parent.top; margins: 10 }
        visible: input.text === ""
        textFormat: Text.PlainText
        text: note.hint
        color: note.look.faint
        font.family: note.look.sans
        font.pixelSize: note.look.px(17)
        elide: Text.ElideRight
    }
    Text {
        anchors { right: parent.right; bottom: parent.bottom; margins: 8 }
        visible: note.room < 40
        textFormat: Text.PlainText
        text: note.room < 0 ? -note.room + " too many" : note.room + " left"
        color: note.look.dim
        font.family: note.look.sans
        font.pixelSize: note.look.px(13)
    }
}
