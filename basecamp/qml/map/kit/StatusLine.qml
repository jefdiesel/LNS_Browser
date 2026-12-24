// A status line (ported from Names Wallet): one of four kinds (working, waiting, problem, done), one
// colour, one mark, one size (look.statusPx), directly under the control it belongs to. `kind` ""
// draws a plain line. A problem offers its one next action as a button (`actionLabel`, signal `act`).
// One sentence ending in a full stop: done in the past tense, working with "-ing…".
import QtQuick
import QtQuick.Layouts

ColumnLayout {
    id: statusLine
    property Look look: Look {}
    property string kind: "working"
    property string text: ""
    property string actionLabel: ""
    property bool actionStrong: false
    property bool actionEnabled: true
    property bool small: false          // the status bar's size (15, a 14 px mark)
    signal act()
    Layout.fillWidth: true
    visible: text !== ""
    spacing: 8
    RowLayout {
        Layout.fillWidth: true
        spacing: 8
        StatusMark {
            look: statusLine.look
            visible: statusLine.kind !== ""
            kind: statusLine.kind
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: statusLine.look.px(3)
            Layout.preferredWidth: statusLine.look.px(statusLine.small ? 14 : 16)
            Layout.preferredHeight: statusLine.look.px(statusLine.small ? 14 : 16)
        }
        Text {
            objectName: "statusText"
            Layout.fillWidth: true
            text: statusLine.text
            textFormat: Text.PlainText
            color: statusLine.kind === "" ? statusLine.look.ink : statusLine.kind === "working" ? statusLine.look.dim : statusLine.look.kindColor(statusLine.kind)
            font.family: statusLine.look.sans
            font.weight: statusLine.kind === "" || statusLine.kind === "working" ? Font.Medium : Font.DemiBold
            font.pixelSize: statusLine.small ? statusLine.look.px(15) : statusLine.look.statusPx()
            lineHeight: 1.25
            wrapMode: Text.Wrap
        }
    }
    Action {
        look: statusLine.look
        small: true
        visible: statusLine.actionLabel !== ""
        Layout.leftMargin: statusLine.kind !== "" ? statusLine.look.px(24) : 0
        label: statusLine.actionLabel
        strong: statusLine.actionStrong
        enabledNow: statusLine.actionEnabled
        onPressed: statusLine.act()
    }
}
