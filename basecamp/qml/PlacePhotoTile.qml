import QtQuick

// One posted photo on a place page. A trusted writer's photo loads at once; anyone else's waits behind
// "Show the photo" (Logos Map's rule). The picture is an image://sandbox-media/ source or nothing.
Rectangle {
    id: tile
    property var pageItem: null
    property string hash: ""
    property bool trusted: false
    readonly property string url: pageItem ? pageItem.photoUrl(hash) : ""
    readonly property string status: pageItem ? pageItem.photoStatus(hash) : ""
    readonly property bool gated: !trusted && !(pageItem && pageItem.isRevealed(hash))
    objectName: "lnsb.place.photo." + hash.slice(0, 8)
    width: pageItem ? pageItem.sPx(200) : 200
    height: pageItem ? pageItem.sPx(150) : 150
    radius: pageItem ? pageItem.sPx(8) : 8
    color: pageItem ? pageItem.raised : "#262631"
    border.color: activeFocus ? (pageItem ? pageItem.focusRing : "#ffffff") : (pageItem ? pageItem.line : "#33333f")
    border.width: activeFocus ? 2 : 1
    clip: true
    activeFocusOnTab: gated
    function press() { if (gated && pageItem) pageItem.reveal(hash) }
    Keys.onReturnPressed: press()
    Keys.onEnterPressed: press()
    Keys.onSpacePressed: press()
    Accessible.role: gated ? Accessible.Button : Accessible.Graphic
    Accessible.name: gated ? "Show the photo" : (url ? "Photo" : label.text)
    Accessible.focusable: gated
    Accessible.onPressAction: press()

    Image {
        anchors.fill: parent
        visible: tile.url !== "" && !tile.gated
        source: tile.gated ? "" : tile.url
        fillMode: Image.PreserveAspectCrop
        asynchronous: true
        cache: false
    }
    Text {
        id: label
        anchors.centerIn: parent
        width: parent.width - 16
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        visible: tile.gated || tile.url === ""
        textFormat: Text.PlainText
        text: tile.gated ? "Show the photo" : (tile.status === "failed" ? "Photo not shown" : "Loading the photo…")
        color: tile.gated ? (tile.pageItem ? tile.pageItem.brass : "#ffd25a") : (tile.pageItem ? tile.pageItem.dim : "#9a937f")
        font.pixelSize: tile.pageItem ? tile.pageItem.sPx(13) : 13
        font.bold: tile.gated
    }
    MouseArea { anchors.fill: parent; enabled: tile.gated; cursorShape: Qt.PointingHandCursor; onClicked: tile.press() }
}
