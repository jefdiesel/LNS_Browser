// A status kind's mark, drawn (ported from Names Wallet's StatusMark): working dots, a done tick, a
// waiting clock, a problem cross. Its colour is look.kindColor(kind).
import QtQuick

Canvas {
    id: statusMark
    property Look look: Look {}
    property string kind: "working"
    readonly property color tint: look.kindColor(kind)
    implicitWidth: look.statusPx()
    implicitHeight: look.statusPx()
    onKindChanged: requestPaint()
    onTintChanged: requestPaint()
    onWidthChanged: requestPaint()
    Accessible.role: Accessible.Graphic
    Accessible.name: kind
    onPaint: {
        var ctx = getContext("2d")
        ctx.reset()
        var w = width, h = height, c = w / 2
        ctx.strokeStyle = tint
        ctx.fillStyle = tint
        ctx.lineWidth = Math.max(1.5, w / 10)
        ctx.lineCap = "round"
        ctx.lineJoin = "round"
        if (kind === "working") {
            for (var i = 0; i < 3; i++) {
                ctx.beginPath()
                ctx.arc(w * (0.2 + i * 0.3), c, w / 11, 0, Math.PI * 2)
                ctx.fill()
            }
            return
        }
        if (kind === "done") {
            ctx.beginPath()
            ctx.moveTo(w * 0.14, h * 0.55)
            ctx.lineTo(w * 0.40, h * 0.80)
            ctx.lineTo(w * 0.88, h * 0.22)
            ctx.stroke()
            return
        }
        ctx.beginPath()
        ctx.arc(c, c, c - ctx.lineWidth / 2, 0, Math.PI * 2)
        ctx.stroke()
        ctx.beginPath()
        if (kind === "waiting") {
            ctx.moveTo(c, h * 0.24)
            ctx.lineTo(c, c)
            ctx.lineTo(w * 0.72, h * 0.62)
            ctx.stroke()
        } else {
            // problem
            ctx.moveTo(w * 0.34, h * 0.34)
            ctx.lineTo(w * 0.66, h * 0.66)
            ctx.moveTo(w * 0.66, h * 0.34)
            ctx.lineTo(w * 0.34, h * 0.66)
            ctx.stroke()
        }
    }
}
