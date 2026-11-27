// Headless test (qmltestrunner -platform offscreen). Run from a folder holding a copy of
// basecamp/qml as ./qml and a render tree as ./tree.json (core render_static_page output for
// fixture-a11y-gaps.html or the a11y fixture; dump them with the core cargo tests). Kept out of
// basecamp/ so the app package does not ship it.
import QtQuick
import QtQuick.Window
import QtTest
import "qml"

// Headless check of items 2-6 on fixture2: refused-image alt, table caption + header names,
// visually hidden text, skip link, page text size.
Item {
    id: top
    width: 1000; height: 500
    property string lastLink: ""
    StaticPage {
        id: page
        anchors.fill: parent
        isDarkTheme: false
        onLinkRequested: function(h) { top.lastLink = h }
    }
    function walkAll(it, out) {
        if (!it) return
        out.push(it)
        var k = it.children
        for (var i = 0; i < k.length; i++) walkAll(k[i], out)
    }
    function items() { var a = []; walkAll(page, a); return a }
    function byName(name) {
        var a = items()
        for (var i = 0; i < a.length; i++) if (a[i].visible && a[i].Accessible && a[i].Accessible.name === name) return a[i]
        return null
    }
    function textNode(sub) {
        var a = items()
        for (var i = 0; i < a.length; i++) {
            var n = a[i]
            if (n.selOverlayOn !== undefined && n.kind === "text" && n.node && String(n.node.rich_html || "").indexOf(sub) >= 0) return n
        }
        return null
    }
    function sv() { var a = items(); for (var i = 0; i < a.length; i++) if (a[i].contentY !== undefined && a[i].flicking !== undefined) return a[i]; return null }

    TestCase {
        name: "Items"
        when: windowShown
        function initTestCase() {
            var x = new XMLHttpRequest()
            x.open("GET", Qt.resolvedUrl("tree.json"), false)
            x.send()
            page.doc = JSON.parse(x.responseText)
            wait(1500)
        }
        function test_2_refused_image_alt() {
            var img = byName("Harbor at dawn")
            verify(img !== null, "placeholder exposes the alt text")
            console.log("IMG role=" + img.Accessible.role + " desc=" + img.Accessible.description + " size=" + img.width + "x" + img.height)
            verify(img.Accessible.description.indexOf("not shown") >= 0)
            verify(img.width >= 48 && img.height >= 24, "big enough to show the alt text")
        }
        function test_3_caption_and_headers() {
            var cap = textNode("Opening hours")
            verify(cap !== null, "caption drawn")
            verify(cap.selItem().height > 0)
            var tbl = byName("Opening hours")
            verify(tbl !== null && tbl.Accessible.role === Accessible.Table, "table named by its caption")
            var cell = null
            var a = items()
            for (var i = 0; i < a.length; i++) if (a[i].Accessible && a[i].Accessible.role === Accessible.Cell && String(a[i].Accessible.name).indexOf("Mon") >= 0) cell = a[i]
            verify(cell !== null, "data cell found")
            console.log("CELL name='" + cell.Accessible.name + "' desc='" + cell.Accessible.description + "'")
            verify(cell.Accessible.name.indexOf("Day") >= 0, "cell name includes its column header")
            // caption sits above the header row
            var day = textNode("Day")
            verify(cap.selItem().mapToItem(top, 0, 0).y < day.selItem().mapToItem(top, 0, 0).y)
        }
        function test_4_hidden_text_and_skip_link() {
            var h = byName("Hidden section heading")
            verify(h !== null, "visually hidden heading in the accessibility tree")
            compare(h.Accessible.role, Accessible.Heading)
            compare(h.width, 1)
            var hf = byName("hidden flex item")
            verify(hf !== null, "hidden flex item kept")
            var left = textNode("Left"), right = textNode("Right")
            var gap = right.selItem().mapToItem(top, 0, 0).x - (left.selItem().mapToItem(top, 0, 0).x + left.selItem().width)
            console.log("FLEX gap " + gap)
            verify(gap < 30, "hidden flex item takes no space (gap " + gap + ")")
            var price = textNode("Price")
            verify(price.a11yInfo.name.indexOf("in dollars") > 0, "hidden words are in the paragraph's name: " + price.a11yInfo.name)
            verify(String(price.node.rich_html).indexOf("dollars") < 0, "but not drawn")
            // Skip link: first Tab stop, visible while focused, Enter jumps to #main
            page.focusViewport(); wait(20)
            keyClick(Qt.Key_Tab); wait(30)
            var f = top.Window.activeFocusItem
            console.log("TAB1 role=" + f.Accessible.role + " name=" + f.Accessible.name)
            compare(f.Accessible.name, "Skip to content")
            compare(f.Accessible.role, Accessible.Link)
            var chip = null
            for (var i = 0; i < f.children.length; i++) if (f.children[i].visible && f.children[i].border) chip = f.children[i]
            verify(chip !== null && chip.width > 40, "focused skip link is shown")
            var y0 = sv().contentY
            keyClick(Qt.Key_Return); wait(50)
            console.log("SKIP contentY " + y0 + " -> " + sv().contentY + " focus=" + top.Window.activeFocusItem.Accessible.name)
            verify(sv().contentY > 500, "scrolled to main")
            var nx = top.Window.activeFocusItem.nextItemInFocusChain(true)
            console.log("NEXT in chain: " + (nx ? nx.Accessible.name : "null") + " focusItem parent=" + top.Window.activeFocusItem.parent)
            keyClick(Qt.Key_Tab); wait(30)
            compare(top.Window.activeFocusItem.Accessible.name, "inside link", "next Tab continues inside main")
            compare(top.lastLink, "", "no navigation for a same-page link")
            sv().contentY = 0
        }
        function test_6_text_scale() {
            var p = textNode("Filler block")
            var fs0 = p.selItem().children[0].font.pixelSize
            var w0 = p.selItem().width
            page.textScale = 1.5
            wait(100)
            var fs1 = p.selItem().children[0].font.pixelSize
            console.log("SCALE font " + fs0 + " -> " + fs1 + " width " + w0 + " -> " + p.selItem().width)
            compare(fs1, Math.round(fs0 * 1.5))
            compare(p.selItem().width, w0, "boxes keep their width")
            page.textScale = 1.0
            wait(50)
            compare(p.selItem().children[0].font.pixelSize, fs0)
        }
    }
}
