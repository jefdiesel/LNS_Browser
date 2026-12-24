// The line under a resting button that says why it can't be pressed (a resting button always has its
// reason). Hidden when there is none. Ported from Names Wallet.
import QtQuick
import QtQuick.Layouts

Text {
    property Look look: Look {}
    Layout.fillWidth: true
    visible: text !== ""
    textFormat: Text.PlainText
    color: look.dim
    font.family: look.sans
    font.pixelSize: look.px(look.bodySize)
    wrapMode: Text.Wrap
}
