// Headless test (qmltestrunner -platform offscreen). Run from a folder holding a copy of
// basecamp/qml as ./qml (and the Logos.Theme design system on QML_IMPORT_PATH).
import QtQuick
import QtQuick.Window
import QtTest
import "qml"

// Headless check: Settings > Page text size buttons (keyboard) change the page text scale.
Item {
    id: top
    width: 1200; height: 800
    Main { id: main; anchors.fill: parent }

    function roleName(r) {
        var m = {}
        m[Accessible.Link] = "Link"; m[Accessible.Button] = "Button"; m[Accessible.PageTab] = "PageTab"
        m[Accessible.EditableText] = "EditableText"; m[Accessible.Pane] = "Pane"; m[Accessible.MenuItem] = "MenuItem"
        m[Accessible.CheckBox] = "CheckBox"; m[Accessible.RadioButton] = "Radio"; m[Accessible.NoRole] = "NoRole"
        m[Accessible.Dialog] = "Dialog"; m[Accessible.Client] = "Client"
        return m[r] !== undefined ? m[r] : ("role#" + r)
    }
    function hasRing(it) {
        if (!it) return false
        if (it.border && it.border.width >= 2) return true
        var kids = it.children || []
        for (var i = 0; i < kids.length; i++) {
            var k = kids[i]
            if (k && k.visible && k.border && k.border.width >= 2 && String(k.color) === "#00000000") return true
        }
        var p = it.parent
        if (p && p.border && p.border.width >= 2) return true // text fields: ring on the frame
        return false
    }
    function desc(it) {
        if (!it) return "null"
        if (it === top || it === main) return "ROOT"
        if (it === top.Window.contentItem) return "WINDOW-CONTENT"
        return roleName(it.Accessible.role) + " '" + it.Accessible.name + "' ring=" + hasRing(it) + " vis=" + it.visible
    }
    function findInChain(name) {
        var it = main.nextItemInFocusChain(true)
        for (var i = 0; i < 300 && it; i++) {
            if (it.Accessible && it.Accessible.name === name) return it
            it = it.nextItemInFocusChain(true)
        }
        return null
    }

    TestCase {
        name: "TextSize"
        when: windowShown
        function test_text_size_buttons() {
            main.settingsOpen = true
            wait(150)
            var bigger = findInChain("Larger page text")
            var smaller = findInChain("Smaller page text")
            var reset = findInChain("Reset page text size to 100%")
            verify(bigger !== null && smaller !== null && reset !== null, "buttons are in the Tab order")
            compare(main.pageTextPercent, 100)
            var sp = null
            var all = []
            function w(it) { if (!it) return; if (it.textScale !== undefined && it.zoomScale !== undefined) sp = it; var k = it.children; for (var i = 0; i < k.length; i++) w(k[i]) }
            w(main)
            verify(sp !== null, "StaticPage found")
            compare(sp.textScale, 1)
            bigger.forceActiveFocus(); keyClick(Qt.Key_Return); wait(30)
            compare(main.pageTextPercent, 110)
            keyClick(Qt.Key_Space); wait(30)
            compare(main.pageTextPercent, 120)
            compare(sp.textScale, 1.2, "the page follows")
            console.log("NOTICE " + main.notice + " ring=" + hasRing(bigger))
            verify(main.notice.indexOf("120%") >= 0, "the change is announced")
            for (var i = 0; i < 12; i++) { bigger.forceActiveFocus(); keyClick(Qt.Key_Return) }
            compare(main.pageTextPercent, 200, "capped at 200%")
            reset.forceActiveFocus(); keyClick(Qt.Key_Return); wait(30)
            compare(main.pageTextPercent, 100)
            smaller.forceActiveFocus(); keyClick(Qt.Key_Return); keyClick(Qt.Key_Return); keyClick(Qt.Key_Return); wait(30)
            compare(main.pageTextPercent, 80, "floor at 80%")
            compare(sp.textScale, 0.8)
            reset.forceActiveFocus(); keyClick(Qt.Key_Return)
            main.settingsOpen = false
        }
    }
}
