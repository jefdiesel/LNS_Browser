// A tab: the app bar's pages (40 px, 17 px label) or a panel's (`small`: 36 px, 15 px). The current one
// is raised, DemiBold and ink; the others dim. `badge`: a neutral count at the right, never a status
// colour. Ported from Names Wallet's Tab (its colours, Vest's 40 px height).
import QtQuick

Rectangle {
    id: tab
    property Look look: Look {}
    property string label: ""
    property string badge: ""
    property bool current: false
    property bool small: false
    property string tip: ""
    property string tipName: ""
    property var keys: []
    signal pressed()
    implicitHeight: look.px(small ? 30 : 34) + 6
    implicitWidth: tabText.implicitWidth + (badge !== "" ? badgeBox.implicitWidth + 10 : 0) + (small ? 22 : 32)
    radius: 8
    color: tab.current ? look.raised : "transparent"
    border.width: 1
    border.color: activeFocus ? look.brass : tabArea.containsMouse ? look.line : "transparent"
    activeFocusOnTab: true
    Accessible.role: Accessible.PageTab
    Accessible.name: label
    Accessible.description: tip
    Accessible.selected: current
    Keys.onReturnPressed: tab.pressed()
    Keys.onSpacePressed: tab.pressed()
    function showTip(now) { if (look.tips && (keys.length > 0 || tip !== "" || tipName !== "")) look.tips.show(tab, tipName !== "" ? tipName : label, keys, tip, now) }
    function hideTip() { if (look.tips) look.tips.hide(tab) }
    Component.onDestruction: hideTip()
    Text {
        id: tabText
        textFormat: Text.PlainText
        anchors.verticalCenter: parent.verticalCenter
        x: tab.small ? 11 : 16
        text: tab.label
        color: tab.current ? look.ink : look.dim
        font.family: look.sans
        font.pixelSize: look.px(tab.small ? look.panelTabSize : look.tabSize)
        font.weight: tab.current ? Font.DemiBold : Font.Normal
    }
    Badge {
        id: badgeBox
        look: tab.look
        visible: tab.badge !== ""
        text: tab.badge
        anchors.verticalCenter: parent.verticalCenter
        anchors.left: tabText.right
        anchors.leftMargin: 8
    }
    MouseArea {
        id: tabArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onContainsMouseChanged: containsMouse ? tab.showTip(false) : tab.hideTip()
        onClicked: { tab.hideTip(); tab.pressed() }
    }
}
