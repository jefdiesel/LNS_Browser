// Headless test (qmltestrunner -platform offscreen). Run from a folder holding a copy of
// basecamp/qml as ./qml and a render tree as ./tree.json (core render_static_page output for
// fixture-a11y-gaps.html or the a11y fixture; dump them with the core cargo tests). Kept out of
// basecamp/ so the app package does not ship it.
import QtQuick
import QtQuick.Window
import QtTest
import "qml"

// Headless check of selectable / copyable page text on the fixture tree.
Item {
    id: top
    width: 1000; height: 500
    property string lastLink: ""
    property string lastCopied: ""
    StaticPage {
        id: page
        anchors.fill: parent
        isDarkTheme: false
        onLinkRequested: function(h) { top.lastLink = h }
        onTextCopied: function(w) { top.lastCopied = w }
    }
    TextEdit { id: pasteBox; visible: false; textFormat: TextEdit.PlainText }
    function clipboardText() { pasteBox.text = ""; pasteBox.paste(); return pasteBox.text }

    function walk(it, out) {
        if (!it) return
        if (it.selOverlayOn !== undefined && it.kind !== undefined) out.push(it)
        var k = it.children
        for (var i = 0; i < k.length; i++) walk(k[i], out)
    }
    function findText(sub) {
        var all = []; walk(page, all)
        for (var i = 0; i < all.length; i++) {
            var n = all[i]
            if (n.kind === "text" && n.node && String(n.node.rich_html || "").indexOf(sub) >= 0) return n
        }
        return null
    }
    function findBoxLink(href) {
        var all = []; walk(page, all)
        for (var i = 0; i < all.length; i++) {
            var n = all[i]
            if (n.kind === "box" && n.node && n.node.href && String(n.node.href).indexOf(href) >= 0) return n
        }
        return null
    }
    function scrollView() {
        // the Flickable is the page's focusable viewport
        var all = []
        function w(it) { if (!it) return; if (it.contentY !== undefined && it.flicking !== undefined) all.push(it); var k = it.children; for (var i = 0; i < k.length; i++) w(k[i]) }
        w(page)
        return all[0]
    }

    TestCase {
        name: "Select"
        when: windowShown
        function initTestCase() {
            var x = new XMLHttpRequest()
            x.open("GET", Qt.resolvedUrl("tree.json"), false)
            x.send()
            page.doc = JSON.parse(x.responseText)
            wait(1500)
        }
        function init() { page.clearSelection(); top.lastLink = ""; top.lastCopied = ""; wait(20) }

        function test_1_drag_inside_block() {
            var n = findText("Title heading")
            verify(n !== null, "heading found")
            var b = n.selItem()
            var sv = scrollView()
            var y0 = sv.contentY
            mousePress(b, 2, b.height / 2, Qt.LeftButton)
            mouseMove(b, 30, b.height / 2, 10, Qt.LeftButton)
            mouseMove(b, 80, b.height / 2, 10, Qt.LeftButton)
            mouseRelease(b, 80, b.height / 2, Qt.LeftButton)
            wait(30)
            verify(page.hasSelection, "drag selects")
            var t = page.selectedText()
            console.log("SEL1 '" + t + "' contentY " + y0 + "->" + sv.contentY)
            verify(t.length > 0 && "Title heading".indexOf(t) === 0, "selected a prefix of the heading")
            compare(sv.contentY, y0, "drag selected instead of flicking")
            verify(top.Window.activeFocusItem && top.Window.activeFocusItem.Accessible.name === "Selected text", "selection proxy holds focus")
            keyClick(Qt.Key_C, Qt.ControlModifier)
            wait(20)
            compare(clipboardText(), t, "Cmd+C copies the selection")
            compare(top.lastCopied, "text")
            // Arrow keys still scroll with focus on the proxy
            keyClick(Qt.Key_Down)
            wait(20)
            verify(sv.contentY > y0, "Down scrolls after selecting")
            sv.contentY = 0
        }
        function test_2_drag_across_blocks() {
            var a = findText("Title heading")
            var c = findText("Sub heading")
            verify(a && c)
            var ba = a.selItem(), bc = c.selItem()
            var p = bc.mapToItem(ba, 40, bc.height / 2)
            mousePress(ba, 30, ba.height / 2, Qt.LeftButton)
            mouseMove(ba, 40, ba.height / 2 + 10, 10, Qt.LeftButton)
            mouseMove(ba, p.x, p.y, 10, Qt.LeftButton)
            mouseRelease(ba, p.x, p.y, Qt.LeftButton)
            wait(30)
            var t = page.selectedText()
            console.log("SEL2 '" + t.replace(/\n/g, "\\n") + "'")
            verify(t.indexOf("\n") > 0, "selection spans two blocks")
            verify(t.indexOf("heading") >= 0 && t.lastIndexOf("Sub") > t.indexOf("\n"), "ends inside the second block")
            verify(top.Window.activeFocusItem.text === t, "proxy text is the whole selection (screen reader / Speak Selection)")
        }
        function test_3_link_click_still_works() {
            var n = findText("Single link paragraph")
            verify(n)
            var b = n.selItem()
            mouseClick(b, 10, b.height / 2)
            wait(30)
            verify(top.lastLink.indexOf("single.html") >= 0, "click on link text follows it: " + top.lastLink)
            top.lastLink = ""
            var m = findText("for more")
            var bm = m.selItem()
            // click on 'Alpha' inside the mixed paragraph
            var hit = ""
            for (var x = 0; x < bm.width && !hit; x += 4) if (m.selLinkAt(x, bm.height / 2)) { hit = m.selLinkAt(x, bm.height / 2); mouseClick(bm, x + 2, bm.height / 2) }
            wait(30)
            verify(hit !== "" && top.lastLink === hit, "inline link click follows it: " + hit + " / " + top.lastLink)
            verify(!page.hasSelection, "plain click leaves no selection")
            // link boxes keep their own MouseArea
            top.lastLink = ""
            var box = findBoxLink("one.html")
            verify(box !== null, "box link found")
            mouseClick(box, 6, 6)
            wait(30)
            verify(top.lastLink.indexOf("one.html") >= 0, "box link click: " + top.lastLink)
        }
        function test_4_double_and_select_all() {
            var n = findText("Long paragraph")
            var b = n.selItem()
            page.ensureItemVisible(b); wait(30)
            mouseDoubleClickSequence(b, 8, 8)
            wait(30)
            compare(page.selectedText(), "Long", "double-click selects a word")
            page.focusViewport()
            keyClick(Qt.Key_A, Qt.ControlModifier)
            wait(30)
            var t = page.selectedText()
            console.log("SELALL " + t.length + " chars, first '" + t.slice(0, 20) + "' last '" + t.slice(-20) + "'")
            verify(t.indexOf("Title heading") >= 0 && t.indexOf("END-OF-PARAGRAPH") > 0 && t.indexOf("Last last link") > 0, "select all covers the page")
            verify(t.indexOf("Title heading") < t.indexOf("Sub heading") && t.indexOf("Sub heading") < t.indexOf("END-OF-PARAGRAPH"), "reading order")
            keyClick(Qt.Key_C, Qt.ControlModifier)
            wait(20)
            compare(clipboardText(), t)
            // triple-click selects the whole block
            page.clearSelection()
            mouseDoubleClickSequence(b, 8, 8)
            mousePress(b, 8, 8); mouseRelease(b, 8, 8)
            wait(30)
            verify(page.selectedText().indexOf("Long paragraph sentence number 1") === 0 && page.selectedText().indexOf("END-OF-PARAGRAPH") > 0, "triple-click selects the block")
            scrollView().contentY = 0
        }
        function test_5_context_menu() {
            var n = findText("Single link paragraph")
            var b = n.selItem()
            mouseClick(b, 10, b.height / 2, Qt.RightButton)
            wait(30)
            verify(page.menuOpen, "right-click opens the menu")
            var labels = []
            for (var i = 0; i < page.menuEntries.length; i++) labels.push(page.menuEntries[i].label)
            console.log("MENU " + labels.join(" | ") + " focus=" + top.Window.activeFocusItem.Accessible.name)
            compare(labels[1], "Copy link address")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            wait(20)
            verify(!page.menuOpen)
            verify(clipboardText().indexOf("lns://") === 0 && clipboardText().indexOf("single.html") > 0, "copied absolute link: " + clipboardText())
            compare(top.lastCopied, "link")
            // keyboard: Shift+F10 on a focused link
            n.selItem().forceActiveFocus()
            wait(10)
            keyClick(Qt.Key_F10, Qt.ShiftModifier)
            wait(30)
            verify(page.menuOpen, "Shift+F10 opens the link menu")
            keyClick(Qt.Key_Escape)
            wait(20)
            verify(!page.menuOpen, "Escape closes it")
            verify(top.Window.activeFocusItem === n.selItem(), "focus returns to the link")
        }
        function test_6_overlay_released() {
            var n = findText("Long paragraph")
            var b = n.selItem()
            page.ensureItemVisible(b); wait(30)
            mousePress(b, 2, 4, Qt.LeftButton)
            mouseMove(b, 60, 4, 10, Qt.LeftButton)
            mouseMove(b, 200, 30, 10, Qt.LeftButton)
            mouseRelease(b, 200, 30, Qt.LeftButton)
            wait(20)
            verify(n.selEditReady, "part-selected block uses the overlay")
            page.clearSelection()
            wait(20)
            verify(!n.selEditReady, "overlay released after the selection clears")
            var all = []; walk(page, all)
            var on = 0
            for (var i = 0; i < all.length; i++) if (all[i].selOverlayOn) on++
            compare(on, 0, "no overlays left")
        }
    }
}
