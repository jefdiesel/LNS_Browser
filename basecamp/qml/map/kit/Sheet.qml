// A sheet: a question over a dimmed page, with one button that does it (`yesLabel`; `grave` when it
// can't be undone, which the text must say) and one that keeps things as they are (`keepLabel`). It
// takes the keyboard while open: Esc answers keep, and no shortcut fires behind it (look.popups).
// What the app puts inside (its default property) goes between the text and the buttons.
import QtQuick
import QtQuick.Layouts

Item {
    id: sheet
    objectName: "sheet"
    property Look look: Look {}
    property bool open: false
    property string title: ""
    property string text: ""
    property string yesLabel: ""
    property string keepLabel: "Keep it"
    property string busyLabel: ""
    property bool working: false
    property bool grave: false
    default property alias content: extra.data
    property Item backTo: null
    property bool counted: false
    signal yes()
    signal keep()
    visible: open
    z: 800
    Accessible.role: Accessible.Dialog
    Accessible.name: title !== "" ? title : text

    function answerKeep() { open = false; keep() }
    onOpenChanged: {
        if (open) {
            if (!counted) { look.popups++; counted = true }
            backTo = sheet.Window.activeFocusItem
            sheet.forceActiveFocus()
        } else {
            if (counted) { look.popups--; counted = false }
            if (backTo) backTo.forceActiveFocus()
            backTo = null
        }
    }
    Component.onDestruction: if (counted) look.popups--
    Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Escape) { sheet.answerKeep(); event.accepted = true }
        else if (event.key !== Qt.Key_Tab && event.key !== Qt.Key_Backtab) event.accepted = true
    }

    Rectangle { anchors.fill: parent; color: look.slate; opacity: 0.72 }
    MouseArea { anchors.fill: parent; onWheel: function(wheel) { wheel.accepted = true } } // nothing behind it takes a click

    Rectangle {
        id: card
        width: Math.min(look.px(480), sheet.width - 48)
        height: column.implicitHeight + 40
        anchors.centerIn: parent
        radius: 8
        color: look.card
        border.width: 1
        border.color: look.line
        ColumnLayout {
            id: column
            x: 20
            y: 20
            width: card.width - 40
            spacing: 14
            Text {
                textFormat: Text.PlainText
                Layout.fillWidth: true
                visible: sheet.title !== ""
                text: sheet.title
                color: sheet.look.ink
                font.family: sheet.look.sans
                font.pixelSize: sheet.look.px(sheet.look.sectionSize)
                font.weight: Font.DemiBold
                wrapMode: Text.Wrap
            }
            Text {
                textFormat: Text.PlainText
                Layout.fillWidth: true
                visible: sheet.text !== ""
                text: sheet.text
                color: sheet.look.ink
                font.family: sheet.look.sans
                font.pixelSize: sheet.look.px(16)
                lineHeight: 1.25
                wrapMode: Text.Wrap
            }
            ColumnLayout {
                id: extra
                Layout.fillWidth: true
                spacing: 10
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Action {
                    objectName: "sheetYes"
                    look: sheet.look
                    strong: true
                    grave: sheet.grave
                    visible: sheet.yesLabel !== ""
                    label: sheet.yesLabel
                    busyLabel: sheet.busyLabel
                    working: sheet.working
                    onPressed: sheet.yes()
                }
                Action {
                    objectName: "sheetKeep"
                    look: sheet.look
                    label: sheet.keepLabel
                    keys: ["Esc"]
                    onPressed: sheet.answerKeep()
                }
            }
        }
    }
}
