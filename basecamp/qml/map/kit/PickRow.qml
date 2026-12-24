// A row to pick from a list (ported from Names Wallet): a dot (the chosen one filled), a title and a
// second line that wraps (at most 2 lines), an optional amount at the right. `dropdown`: the face of a
// list that opens (a chevron instead of the dot).
import QtQuick
import QtQuick.Layouts

Rectangle {
    id: pick
    property Look look: Look {}
    property string title: ""
    property string sub: ""
    property string amount: ""
    property bool current: false
    property bool enabledNow: true
    property bool dropdown: false
    property bool open: false
    property bool compact: false
    signal pressed()
    Layout.fillWidth: true
    implicitHeight: Math.max(look.px(pick.compact ? 46 : 54), pickText.implicitHeight + look.px(16))
    radius: 8
    color: pick.dropdown ? look.raised : pick.current ? look.raised : pickArea.containsMouse && pick.enabledNow ? look.hover : "transparent"
    border.width: 1
    border.color: pick.dropdown ? (pick.open ? look.brass : look.line) : pick.current ? look.brass : look.line
    opacity: pick.enabledNow ? 1 : 0.5
    activeFocusOnTab: pick.enabledNow
    Accessible.role: Accessible.RadioButton
    Accessible.name: title
    Accessible.checked: current
    Keys.onReturnPressed: if (pick.enabledNow) pick.pressed()
    Keys.onSpacePressed: if (pick.enabledNow) pick.pressed()
    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: look.px(14)
        anchors.rightMargin: look.px(14)
        spacing: look.px(12)
        Rectangle {
            visible: !pick.dropdown
            Layout.preferredWidth: pick.look.px(16)
            Layout.preferredHeight: pick.look.px(16)
            radius: width / 2
            color: "transparent"
            border.width: 2
            border.color: pick.current ? pick.look.brass : pick.look.dim
            Rectangle {
                anchors.centerIn: parent
                width: parent.width / 2
                height: width
                radius: width / 2
                color: pick.look.brass
                visible: pick.current
            }
        }
        ColumnLayout {
            id: pickText
            Layout.fillWidth: true
            spacing: 1
            Text { textFormat: Text.PlainText; Layout.fillWidth: true; text: pick.title; wrapMode: Text.Wrap; color: pick.look.ink; font.family: pick.look.sans; font.pixelSize: pick.look.px(16); font.weight: pick.current ? Font.DemiBold : Font.Normal }
            Text { textFormat: Text.PlainText; Layout.fillWidth: true; visible: pick.sub !== ""; text: pick.sub; wrapMode: Text.WrapAtWordBoundaryOrAnywhere; color: pick.look.dim; font.family: pick.look.sans; font.pixelSize: pick.look.px(13) }
        }
        Text { textFormat: Text.PlainText; visible: pick.amount !== ""; text: pick.amount; color: pick.look.ink; font.family: pick.look.sans; font.pixelSize: pick.look.px(16); font.weight: Font.DemiBold }
        Canvas {
            visible: pick.dropdown
            Layout.preferredWidth: 10
            Layout.preferredHeight: 6
            property bool up: pick.open
            property color tint: pick.look.dim
            onUpChanged: requestPaint()
            onTintChanged: requestPaint()
            onPaint: {
                var ctx = getContext("2d")
                ctx.reset()
                ctx.strokeStyle = tint
                ctx.lineWidth = 1.6
                ctx.lineCap = "round"
                ctx.beginPath()
                ctx.moveTo(1, up ? 5 : 1)
                ctx.lineTo(5, up ? 1 : 5)
                ctx.lineTo(9, up ? 5 : 1)
                ctx.stroke()
            }
        }
    }
    MouseArea {
        id: pickArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: pick.enabledNow ? Qt.PointingHandCursor : Qt.ArrowCursor
        onClicked: if (pick.enabledNow) pick.pressed()
    }
}
