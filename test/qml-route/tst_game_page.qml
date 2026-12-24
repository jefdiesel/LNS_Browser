import QtQuick
import QtTest
import "qml"
import "qml/logic.mjs" as Logic
import "../qml-game/testsplit3.mjs" as T3

// A game opened as a page, in the Browser (Main.qml), with a fake Basecamp bridge: the game belongs to its tab
// (closing a tab to its left keeps it; closing its own tab closes it), a refused address leaves it running, a late
// answer after Stop opens nothing.
Item {
    id: top
    width: 1200; height: 800
    property var calls: []
    QtObject {
        id: logos
        signal moduleEventReceived(string moduleName, string eventName, var data)
        function onModuleEvent(m, e) {}
        function callModuleAsync(mod, method, args, cb, timeout) {
            top.calls.push(mod + "." + method + "(" + JSON.stringify(args) + ")")
            var r = { success: false, error: "not in fake" }
            if (mod === "lns_browser_core" && method === "config_get") r = { success: true, value: { use_default_seed_peer: false, storage_peers_text: "" } }
            else if (mod === "lns_browser_core" && method === "browser_state_get") r = { success: true, value: {} }
            else if (mod === "lns_browser_core" && method === "cache_get_verified") r = { success: true, value: { hit: false } }
            else if (mod === "storage_module" && method === "isRunning") r = true
            else if (mod === "storage_module" && method === "downloadCancel") r = { success: true }
            else if (mod === "storage_module" && method === "loadConfigOrDefault") r = "{}"
            else if (mod === "storage_module" && method === "init") r = true
            else if (mod === "storage_module" && method === "start") r = true
            else if (mod === "storage_module" && method === "peerId") r = { success: true, value: "16Ufakepeer" }
            else if (mod === "storage_module" && method === "network") r = { success: true, value: "logos.test" }
            var s = typeof r === "string" ? r : JSON.stringify(r)
            Qt.callLater(function() { cb(s) })
        }
    }
    Main { id: main; anchors.fill: parent }
    // stands for another Basecamp app's view: taking the keyboard from the Browser, as Basecamp does on a switch
    Item { id: elsewhere; width: 10; height: 10; focus: false }

    function findByName(item, name) {
        if (!item) return null
        if (item.objectName === name) return item
        var kids = item.children || []
        for (var i = 0; i < kids.length; i++) { var f = findByName(kids[i], name); if (f) return f }
        return null
    }
    function files() { return T3.fixtureFiles("ok") }
    function loaderItem() { return findByName(main, "lnsGameTestLoader").item }

    TestCase {
        id: tc
        name: "GamePage"
        when: windowShown

        /** The active tab as an LNS page of this navigation (navSeq), the one in flight. */
        function pageTab(seq) {
            var t = main.tabs[main.activeTabIndex]
            main.patchTabById(t.id, { url: "lns://manings/", kind: "lns", host: "manings", siteBase: "lns://manings", navSeq: seq, loading: false,
                fallbackCardState: null, notFoundState: null, staticDoc: null, storageError: null, title: "",
                history: ["lns://manings/"], historyIdx: 0, historyMeta: [{ url: "lns://manings/", title: "", name: "manings" }] })
            main.activeNavTabId = t.id
            main.activeNavSeq = seq
            return t.id
        }
        /** Opens the "ok" fixture over the active tab (sync loaders), as openGamePage would. */
        function openGame() {
            var t = main.tabs[main.activeTabIndex]
            main.showGamePlayer({
                tabId: t.id, navSeq: t.navSeq,
                split: true, bytes: top.files()["game.hpk"], title: "game.hpk · levels fetched by name",
                loader: function(key, done) { done(top.files()["levels/" + key + ".hpk"] || "no such level") },
                artLoader: function(sha, done) { done(top.files()["art/" + sha.slice(0, 16) + ".hpk"] || "no such file") },
                root: "", name: "manings"
            })
            tryVerify(function() { return top.loaderItem() !== null && top.loaderItem().loaded }, 5000, "the game opens")
            var p = top.loaderItem()
            p.autoRun = false
            verify(p.titling, "the title screen first")
            p.leaveTitle()
            if (p.selecting) p.pickLook(0)
            return p
        }
        function init() {
            tryCompare(main, "basecampStorageReady", true, 8000)
            while (main.tabs.length > 1) main.closeTabAt(main.tabs.length - 1)
            main.closeGameTest()
            main.gamePlayOpening = false
            pageTab(500)
        }
        function cleanup() { main.closeGameTest() }

        function test_1_closing_a_tab_to_the_left_keeps_the_game() {
            main.openNewTab("", false)
            main.openNewTab("", false)
            main.selectTab(1)
            var gameTab = pageTab(510)
            var p = openGame()
            p.runInputs([2, 2, 2, 2, 2])
            var steps = p.stepCount()
            main.closeTabAt(0) // the tab to its left: the game's tab moves from index 1 to 0
            compare(main.activeTabIndex, 0)
            compare(main.tabs[main.activeTabIndex].id, gameTab)
            verify(main.gameTestOpen, "the game stays open")
            verify(top.loaderItem() === p, "the same player, the same run")
            compare(p.stepCount(), steps)
            main.closeTabAt(1) // a tab to its right
            verify(main.gameTestOpen, "still open")
        }

        function test_2_closing_the_games_own_tab_closes_the_game() {
            main.openNewTab("", false)
            main.selectTab(0)
            pageTab(520)
            openGame()
            main.closeTabAt(0)
            verify(!main.gameTestOpen, "the player does not stay over the next tab")
            tryVerify(function() { return top.loaderItem() === null }, 3000)
        }

        function test_4_a_refused_address_keeps_the_game() {
            pageTab(540)
            var p = openGame()
            p.runInputs([2, 2, 2])
            var bad = ["", "   ", "https://example.com", "lns://", "lns://Bad Name!"]
            for (var i = 0; i < bad.length; i++) {
                main.problem = ""
                main.navigateInActiveTab(bad[i], true)
                verify(main.problem !== "", "refused with a red bar: " + JSON.stringify(bad[i]))
                verify(main.gameTestOpen, "the game keeps running after " + JSON.stringify(bad[i]))
                verify(top.loaderItem() === p)
            }
            compare(p.stepCount(), 3, "the run is not lost")
            main.navigateInActiveTab("lns://another", true)
            verify(main.gameTestOpen && p.leaveAsking, "a real navigation asks first: a run is under way")
            p.answerLeave(true)
            verify(!main.gameTestOpen, "LEAVE closes it")
            var t = main.tabs[main.activeTabIndex]
            verify(t.url === "lns://another" || t.loading, "and the navigation goes on: " + t.url)
        }

        function test_5_stop_drops_a_late_game_file() {
            var tabId = pageTab(550)
            main.patchTabById(tabId, { loading: true })
            main.reloadOrStop() // Stop
            var t = main.tabs[main.activeTabIndex]
            verify(!t.loading)
            verify(t.navSeq !== 550, "Stop starts a new navigation sequence")
            compare(main.activeNavSeq, t.navSeq)
            // the stopped load's game file answers late
            var b = top.files()["game.hpk"]
            main.openGamePage({ tabId: tabId, navSeq: 550, cid: "zDvZRwzmLateGameFile01", filename: "game.hpk", path: "/game.hpk", fromLinks: false },
                b, Logic.sha256HexBytes(b), "Logos Storage", { mode: "single", title: "game.hpk", verified: true }, null, 1)
            verify(!main.gameTestOpen, "no player opens after Stop")
            compare(main.tabs[main.activeTabIndex].fallbackCardState, null, "and no card")
        }

        function test_6_a_folder_without_an_index_lists_its_files() {
            var tabId = pageTab(560)
            var lst = Logic.parseLinksList("# lns-links/1\n# title Effects game\nart/ zDvZRwzmFolderArt0001 " + "b".repeat(64)
                + "\nlevels/ zDvZRwzmFolderLvl0001 " + "c".repeat(64) + "\n")
            verify(lst.ok, lst.error)
            main.activeWalk = { tabId: tabId, navSeq: 560, siteBase: "lns://manings", siteInfo: null, rootCid: "zDvZRwzmFolderRoot001",
                rootSha256: "a".repeat(64), rootVerified: true, segments: [], trailingSlash: false, stepIndex: 0, requestedPath: "/", depth: 0 }
            main.advanceLinksWalk(lst)
            tryVerify(function() { return main.tabs[main.activeTabIndex].staticDoc !== null }, 5000, "the listing is drawn")
            var t = main.tabs[main.activeTabIndex]
            compare(t.notFoundState, null, "not 'No such page'")
            verify(String(t.rawHtml).indexOf('href="lns://manings/levels/"') >= 0, "each entry opens: " + t.rawHtml)
            verify(String(t.rawHtml).indexOf("Effects game") >= 0)
        }

        function test_7_no_such_page_at_the_root_never_reloads_itself() {
            var tabId = pageTab(570)
            main.dispatchNotFound(tabId, 570, "/", "lns://manings", false)
            verify(main.activeTab.notFoundState !== null)
            compare(main.notFoundBackTarget.action, "home", "no history: Favorites, not the same page again")
            compare(findByName(main, "lnsb.notFound.back").text, "Go to Favorites")
            verify(main.notFoundBack())
            compare(main.activeTab.url, "", "Favorites")
            compare(main.activeTab.notFoundState, null)
        }

        /** The card for the fixture game, attached to the active tab as openGamePage would (listed: from its site). */
        function gameCard(seq, listed, folderTitle) {
            var t = main.tabs[main.activeTabIndex]
            main.activeManifest = null
            main.activeRootList = listed ? Logic.parseLinksList("# lns-links/1\n# title " + (folderTitle || "x") + "\ngame.hpk zDvZRwzmGameFile00001 " + "a".repeat(64) + "\n") : null
            var b = top.files()["game.hpk"]
            main.openGamePage({ tabId: t.id, navSeq: seq, cid: "zDvZRwzmGameFile00001", filename: "game.hpk", path: "/game.hpk",
                fromLinks: listed, rootCid: "zDvZRwzmFolderRoot001", folderTitle: folderTitle || "" },
                b, Logic.sha256HexBytes(b), "Logos Storage", { mode: listed ? "links" : "single", verified: true }, null, 1)
            return main.tabs[main.activeTabIndex]
        }

        function test_8_a_split_game_opened_by_its_own_cid_does_not_play() {
            pageTab(580)
            var t = gameCard(580, false, "")
            verify(!main.gameTestOpen, "no doomed player")
            verify(t.fallbackCardState !== null)
            verify(t.fallbackCardState.reason.indexOf("Open the game's own address to play it") >= 0, t.fallbackCardState.reason)
            verify(!findByName(main, "lnsb.fallback.play").visible, "no Play button either")
        }

        function test_9_the_card_names_the_game_by_its_site_title() {
            pageTab(590)
            var t = gameCard(590, true, "Manings: Swamp, Lab, Sewers")
            compare(t.title, "Manings: Swamp, Lab, Sewers", "not game.hpk")
            compare(t.historyMeta[t.historyIdx].title, "Manings: Swamp, Lab, Sewers", "Back/Forward list title (historyMeta is one entry per history step)")
            compare(main.browsingHistory[0].title, "Manings: Swamp, Lab, Sewers")
            compare(t.fallbackCardState.filename, "game.hpk", "Save keeps the file name")
            main.openAddFavoriteDialog()
            compare(main.addFavoriteTitleInput, "Manings: Swamp, Lab, Sewers")
            main.addFavoriteOpen = false
        }

        function test_10_with_no_title_the_tab_takes_the_games_own_name() {
            var tabId = pageTab(600)
            main.attachFallbackCardPage(tabId, 600, { cid: "zDvZRwzmGameFile00001", filename: "game.hpk", game: { kind: 1, playable: true } }, { verified: true }, null)
            compare(main.activeTab.title, "game.hpk")
            openGame()
            tryCompare(main.activeTab, "title", "Starter pack", 3000)
            compare(main.browsingHistory[0].title, "Starter pack")
        }

        function test_11_play_on_the_card_opens_the_game_again() {
            var tabId = pageTab(610)
            main.attachFallbackCardPage(tabId, 610, { cid: "zDvZRwzmGameFile00001", filename: "game.hpk", game: { kind: 1, playable: true } }, { verified: true }, null)
            openGame()
            main.closeGameTest() // Esc or the close button
            verify(!main.gameTestOpen)
            var btn = findByName(main, "lnsb.fallback.play")
            verify(btn.visible, "the card has a Play button")
            compare(findByName(main, "lnsb.fallback.playLabel").text, "Play")
            compare(btn.Accessible.role, Accessible.Button)
            btn.forceActiveFocus()
            keyClick(Qt.Key_Return)
            verify(main.gameTestOpen, "Return on Play opens the game again")
            tryVerify(function() { return top.loaderItem() !== null && top.loaderItem().loaded }, 5000)
            main.closeGameTest()
            mouseClick(btn)
            verify(main.gameTestOpen, "a click opens it too")
        }

        function test_12_play_reloads_the_address_when_the_game_is_gone() {
            var tabId = pageTab(620)
            main.attachFallbackCardPage(tabId, 620, { cid: "zDvZRwzmGameFile00001", filename: "game.hpk", game: { kind: 1, playable: true } }, { verified: true }, null)
            main.gamePage = null // e.g. another tab's game opened since
            verify(main.playGameCard())
            compare(findByName(main, "lnsb.fallback.playLabel").text, "Opening…", "the button changes at once")
            var t = main.tabs[main.activeTabIndex]
            verify(t.navSeq > 620, "the address loads again")
            verify(t.url === "lns://manings" || t.url === "lns://manings/", "the same address (the browser drops the trailing slash): " + t.url)
        }

        function test_13_esc_closes_an_open_panel_before_the_game() {
            pageTab(630)
            var panels = ["settingsOpen", "downloadsDrawerOpen", "publishOpen"]
            for (var i = 0; i < panels.length; i++) {
                var p = openGame()
                main[panels[i]] = true
                verify(p.escapeYields, "the player lets Esc go while " + panels[i])
                p.forceActiveFocus()
                keyClick(Qt.Key_Escape)
                verify(!main[panels[i]], "Esc closed " + panels[i])
                verify(main.gameTestOpen, "and not the game")
                verify(!p.escapeYields)
                tryVerify(function() { return p.activeFocus }, 2000, "the game has the keys again")
                keyClick(Qt.Key_Escape)
                verify(!main.gameTestOpen, "the next Esc closes the game")
            }
        }

        function test_14_the_game_pauses_when_another_app_takes_the_keyboard() {
            pageTab(640)
            var p = openGame()
            p.autoRun = true
            p.forceActiveFocus()
            tryCompare(main, "hostAway", false, 2000)
            tryVerify(function() { return p.stepCount() > 30 }, 3000, "running in front")
            elsewhere.forceActiveFocus() // another app is in front
            tryCompare(main, "hostAway", true, 2000)
            verify(p.paused, "paused")
            verify(p.pausedByHost)
            compare(findByName(p, "lnsGamePaused").text, "PAUSED · P OR CLICK TO PLAY")
            verify(findByName(p, "lnsGamePaused").visible)
            var n = p.stepCount()
            wait(300)
            compare(p.stepCount(), n, "no steps while away")
            // back in front: it stays paused until the player says so
            p.forceActiveFocus()
            tryCompare(main, "hostAway", false, 2000)
            verify(p.paused, "no surprise restart")
            mouseClick(p, p.width / 2, p.height / 2)
            verify(!p.paused, "a click plays on")
            tryVerify(function() { return p.stepCount() > n + 10 }, 3000)
            // P works too
            elsewhere.forceActiveFocus()
            tryCompare(main, "hostAway", true, 2000)
            verify(p.paused)
            p.forceActiveFocus()
            keyClick(Qt.Key_P)
            verify(!p.paused)
            // one banner for every pause, and a click lifts a P-pause too (quorum 2026-12-24: two rules confused)
            keyClick(Qt.Key_P)
            verify(p.paused && !p.pausedByHost)
            compare(findByName(p, "lnsGamePaused").text, "PAUSED · P OR CLICK TO PLAY")
            mouseClick(p, p.width / 2, p.height / 2)
            verify(!p.paused, "a click plays on")
            p.autoRun = false
        }

        function test_14b_the_game_pauses_when_another_basecamp_tab_is_in_front() {
            // Basecamp's isActiveTab (main.hostTabActive here): a hidden tab keeps its focus and keeps drawing
            pageTab(645)
            var p = openGame()
            p.autoRun = true
            p.forceActiveFocus()
            main.hostTabActive = true
            tryCompare(main, "hostAway", false, 2000)
            tryVerify(function() { return p.stepCount() > 30 }, 3000, "running in front")
            main.hostTabActive = false // the Pioneers tab is clicked; the game keeps the focus
            verify(p.activeFocus, "focus alone can't tell")
            tryCompare(main, "hostAway", true, 2000)
            verify(p.paused && p.pausedByHost, "paused by the host")
            var n = p.stepCount()
            wait(300)
            compare(p.stepCount(), n, "no steps behind another tab")
            main.forceActiveFocus() // the focus moved while away (quorum r2: arrows did nothing on return)
            verify(!p.activeFocus)
            main.hostTabActive = true // back to the Browser tab
            tryCompare(main, "hostAway", false, 2000)
            tryVerify(function() { return p.activeFocus }, 2000, "the keys are the game's again")
            verify(p.paused, "it stays paused until the player says so")
            compare(findByName(p, "lnsGamePaused").text, "PAUSED · P OR CLICK TO PLAY")
            mouseClick(p, p.width / 2, p.height / 2)
            verify(!p.paused, "a click plays on")
            p.autoRun = false
        }

        function test_15_find_on_a_game_page_says_there_is_no_text() {
            pageTab(650)
            openGame()
            main.findOpen = true
            main.findQuery = "coin"
            main.runFind()
            compare(main.findStatus, "A game page has no text to search.")
            main.findOpen = false
            main.findQuery = ""
        }

        function test_16_the_status_bar_claims_verified_only_when_true() {
            var bar = findByName(main, "lnsb.statusBar.profile")
            main.openNewTab("", false) // New Tab
            verify(bar.text.indexOf("verified") < 0, "New Tab: " + bar.text)
            var tabId = pageTab(660)
            main.dispatchNotFound(tabId, 660, "/missing", "lns://manings", false)
            verify(bar.text.indexOf("verified") < 0, "No such page: " + bar.text)
            main.attachFallbackCardPage(tabId, 660, { cid: "zDvZRwzmGameFile00001", filename: "notes.zip" }, { verified: true }, null)
            verify(bar.text.indexOf("SHA-256 verified") > 0, "a verified file: " + bar.text)
        }

        function test_3_switching_tabs_keeps_the_game_paused_and_hidden() {
            main.openNewTab("", false)
            main.selectTab(0)
            var gameTab = pageTab(530)
            var p = openGame()
            p.runInputs([2, 2, 2, 2])
            var n = p.stepCount()
            main.selectTab(1)
            verify(main.gameTestOpen, "kept (before 0.6.6 the run was lost)")
            verify(main.gameOffTab)
            verify(p.paused && p.pausedByHost, "paused")
            verify(!findByName(main, "lnsGameTestLoader").visible, "hidden behind the other tab")
            // a page loads in the other tab: the game stays
            var otherTab = main.tabs[1].id
            main.activeNavTabId = otherTab
            main.activeNavSeq = 1
            main.navigateInActiveTab("lns://another", true)
            verify(main.gameTestOpen, "another tab's navigation leaves it")
            verify(top.loaderItem() === p)
            // its files still load while it is behind (not "the page has changed")
            var why = null
            main.fetchGameFile({ tabId: gameTab, navSeq: 530, path: "/", rootList: null, manifest: null }, "levels/x.hpk", "game_level", "game-level:x", function(r) { why = r })
            verify(String(why).indexOf("site listing") !== -1, String(why))
            main.showHomeInActiveTab(true)
            verify(main.gameTestOpen, "Home in the other tab leaves it")
            main.selectTab(0)
            verify(!main.gameOffTab)
            verify(findByName(main, "lnsGameTestLoader").visible, "shown again")
            verify(p.paused, "still paused: a click or P plays on")
            compare(p.stepCount(), n, "the same run")
            p.setPaused(false)
            // its own tab navigating closes it
            main.activeNavTabId = gameTab
            main.navigateInActiveTab("lns://another", true)
            verify(p.leaveAsking, "it asks first")
            p.answerLeave(true)
            verify(!main.gameTestOpen)
        }

        function test_19_a_narrow_window_keeps_the_address_field_usable() {
            var bar = findByName(main, "lnsb.addressBar"), reader = findByName(main, "lnsb.readerBtn")
            var w0 = main.width
            main.anchors.fill = undefined
            main.width = 900
            verify(!main.narrowToolbar)
            tryVerify(function() { return reader.visible }, 1000, "wide: the Reader button shows")
            main.width = 298 // a 390-point Basecamp window less its sidebar
            verify(main.narrowToolbar)
            tryVerify(function() { return !reader.visible }, 1000, "narrow: Reader is in the ⋯ menu only")
            tryVerify(function() { return bar.width >= main.px(120) }, 1000, "the address field keeps 120 px: " + bar.width)
            // everything fits: nothing overlaps and the ⋯ menu stays inside (the 12-24 live check found it pushed off)
            var reload = findByName(main, "lnsb.reloadBtn"), menu = findByName(main, "lnsb.menuBtn")
            verify(!findByName(main, "lnsb.fwdBtn").visible && !findByName(main, "lnsb.homeBtn").visible)
            var g = function() {
                return { rEnd: reload.mapToItem(main, reload.width, 0).x, bStart: bar.mapToItem(main, 0, 0).x, bEnd: bar.mapToItem(main, bar.width, 0).x,
                         mStart: menu.mapToItem(main, 0, 0).x, mEnd: menu.mapToItem(main, menu.width, 0).x }
            }
            // the row is laid out on the next frame: wait for the menu to come inside
            tryVerify(function() { return g().mEnd <= main.width }, 2000, "menu inside the window: " + JSON.stringify(g()) + " / " + main.width)
            var p = g()
            verify(p.bStart >= p.rEnd, "address starts after Reload: " + JSON.stringify(p))
            verify(p.mStart >= p.bEnd, "menu starts after the address: " + JSON.stringify(p))
            verify(bar.clip, "a long address stays inside its field")
            main.anchors.fill = top
            tryCompare(main, "width", w0)
        }

        function test_18_a_second_game_does_not_end_a_run_in_another_tab() {
            main.openNewTab("", false)
            main.selectTab(0)
            var gameTab = pageTab(720)
            var p = openGame()
            p.runInputs([2, 2, 2])
            var n = p.stepCount()
            main.selectTab(1)
            var t2 = pageTab(721)
            var t = gameCard(721, true, "Sky Rails")
            verify(main.gameTestOpen && top.loaderItem() === p, "the paused run stays (quorum r2: it was replaced)")
            compare(main.gamePage.tabId, gameTab)
            compare(p.stepCount(), n)
            verify(t.fallbackCardState && t.fallbackCardState.game.playable, "this tab shows the new game's card")
            var warn = findByName(main, "lnsb.fallback.heldGame")
            verify(warn.visible)
            compare(warn.text, "Another tab's game is paused in the middle of a run. Play here ends that run.")
            compare(findByName(main, "lnsb.fallback.title").text, "Sky Rails", "named by its site title, not game.hpk")
            verify(main.playGameCard(), "Play: the person's choice")
            compare(main.gamePage.tabId, t2, "the new game opens")
            verify(main.heldGame === null)
            verify(!warn.visible)
        }

        function test_17_home_back_or_a_tab_x_ask_before_a_run_is_lost() {
            main.openNewTab("", false)
            main.selectTab(0)
            pageTab(700)
            var p = openGame()
            main.goHome()
            verify(!main.gameTestOpen, "nothing played yet: Home goes at once")
            pageTab(701)
            p = openGame()
            p.runInputs([2, 2, 2])
            var n = p.stepCount()
            main.goHome()
            verify(main.gameTestOpen && p.leaveAsking, "Home asks")
            p.answerLeave(false)
            verify(main.gameTestOpen && !p.leaveAsking && !p.paused, "RESUME: the run goes on")
            verify(main.pendingGameLeave === null, "and Home is dropped")
            compare(p.stepCount(), n)
            compare(main.tabs.length, 2)
            main.closeTabByUser(0)
            verify(p.leaveAsking, "the tab x asks")
            compare(main.tabs.length, 2, "not closed yet")
            p.answerLeave(true)
            verify(!main.gameTestOpen)
            compare(main.tabs.length, 1, "LEAVE closes the tab")
            // the game's tab behind another: its x brings it to the front and asks there
            main.openNewTab("", false)
            main.selectTab(0)
            var gameTab = pageTab(702)
            p = openGame()
            p.runInputs([2, 2])
            main.selectTab(1)
            verify(main.gameOffTab)
            main.closeTabByUser(0)
            compare(main.tabs[main.activeTabIndex].id, gameTab, "the game's tab comes to the front")
            verify(!main.gameOffTab && p.leaveAsking, "and asks")
            p.answerLeave(true)
            compare(main.tabs.length, 1)
            verify(!main.gameTestOpen)
        }
    }
}
