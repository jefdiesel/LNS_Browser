// Headless test (qmltestrunner -platform offscreen). Run from a folder holding a copy of
// basecamp/qml as ./qml (and the Logos.Theme design system on QML_IMPORT_PATH).
import QtQuick
import QtQuick.Window
import QtTest
import "qml"

// Headless check (0.4.9): Settings > Reduce motion and More contrast toggles work by keyboard, show a
// focus ring, reach the page's @media preferences, and Reduce motion stops the chrome animations.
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

    function findBehaviors(it, out) {
        if (!it) return
        var res = it.resources || []
        for (var i = 0; i < res.length; i++) {
            var r = res[i]
            if (r && r.toString().indexOf("Behavior") >= 0) out.push(r)
        }
        var k = it.children || []
        for (var j = 0; j < k.length; j++) findBehaviors(k[j], out)
    }

    TestCase {
        name: "MotionContrast"
        when: windowShown
        function test_toggles() {
            main.settingsOpen = true
            wait(150)
            var motion = findInChain("Reduce motion")
            var contrast = findInChain("More contrast")
            verify(motion !== null && contrast !== null, "both toggles are in the Tab order")
            compare(roleName(motion.Accessible.role), "CheckBox")
            compare(main.reduceMotion, false, "off by default")
            compare(main.moreContrastSetting, false, "off by default")
            var base = main.mediaSchemeParam
            verify(base.indexOf("reduced-motion") < 0, "no-preference by default: " + base)
            var behaviors = []
            findBehaviors(main, behaviors)
            console.log("BEHAVIORS " + behaviors.length)
            verify(behaviors.length >= 2, "chrome animations found")
            for (var i = 0; i < behaviors.length; i++) verify(behaviors[i].enabled, "animation on by default")

            motion.forceActiveFocus(); keyClick(Qt.Key_Space); wait(30)
            compare(main.reduceMotion, true)
            compare(motion.Accessible.checked, true)
            verify(hasRing(motion), "focus ring on the toggle")
            verify(main.mediaSchemeParam.indexOf(";reduced-motion=reduce") > 0, "page gets prefers-reduced-motion: reduce: " + main.mediaSchemeParam)
            for (var j = 0; j < behaviors.length; j++) verify(!behaviors[j].enabled, "animation stops")
            verify(main.notice.indexOf("Reduce motion turned on") >= 0, "announced: " + main.notice)

            contrast.forceActiveFocus(); keyClick(Qt.Key_Return); wait(30)
            compare(main.moreContrastSetting, true)
            compare(main.prefersMoreContrast, true)
            verify(main.mediaSchemeParam.indexOf(";contrast=more") > 0, main.mediaSchemeParam)
            console.log("PARAM " + main.mediaSchemeParam)

            motion.forceActiveFocus(); keyClick(Qt.Key_Return); wait(30)
            contrast.forceActiveFocus(); keyClick(Qt.Key_Space); wait(30)
            compare(main.reduceMotion, false)
            compare(main.moreContrastSetting, false)
            compare(main.mediaSchemeParam, base, "back to the default")
            for (var k = 0; k < behaviors.length; k++) verify(behaviors[k].enabled)
            main.settingsOpen = false
        }
    }
}
