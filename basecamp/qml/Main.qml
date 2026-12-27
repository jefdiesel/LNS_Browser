import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import Logos.Theme
import "logic.mjs" as Logic

// Basecamp Native LNS Browser (LNS Static Profile v1).
// Architecture:
// - Lives natively INSIDE the Basecamp tab using plain Qt Quick (`StaticPage.qml` + `StaticNode.qml`),
//   with zero web engine, zero JavaScript execution, and zero external network requests.
// - Every page, linked stylesheet, image, and `@font-face` font is strictly verified by pinned SHA-256.
Item {
    id: root
    readonly property bool bridgeReady: typeof logos !== "undefined" && logos !== null
    readonly property string browserVersion: "0.7.4" // = metadata.json "version" (test/game-replay.test.mjs); written into game replays

    // Multi-tab native in-tab browser state
    property var tabs: []
    property int activeTabIndex: -1
    property int nextTabId: 1
    readonly property var activeTab: (activeTabIndex >= 0 && activeTabIndex < tabs.length) ? tabs[activeTabIndex] : null

    property string urlInput: ""
    property string pendingExternalUrl: ""
    property var pendingDownload: null
    property bool loading: false
    property string problem: ""
    property string notice: ""
    property var downloadBanner: null
    property bool gameTestOpen: false // the built-in game player is showing (a game opened as a page)
    // Another browser tab is in front of the game's tab: the player is kept, paused and hidden, and shows again
    // (still paused) when its tab is back. Before 0.6.6 a tab switch closed it and the run was lost (quorum 2026-12-24).
    property bool gameOffTab: false
    // a narrow window (quorum r2 at 390 px: the address field shrank to ~10 px): Reader (in the ⋯ menu too), Forward
    // (Ctrl+] still works) and Home (a new tab opens Favorites) go, and the lez-chunk badge shows only ✓ until hovered
    readonly property bool narrowToolbar: width < px(560)
    property var heldGame: null // a game that arrived in one tab while another tab's run was under way: its card's Play opens it
    property var pendingGameLeave: null // what the player's LEAVE runs next (Back, a tab's x, ...): askBeforeLeavingGame
    property var gameLooks: []        // [{key, look}] the character picked per game (core browser_state)
    property int gameSoundMode: 2            // M in a game (this session): 2 music and sounds, 1 sounds only, 0 off (sound.mjs MODE_*)
    property string gameTestRoute: "page" // "page": a game opened as a page (the only route)
    property var gamePage: null // { split, bytes, loader, artLoader, title, root, name } of a game opened as a page

    // Docked panels, drawers & popovers inside the Basecamp tab
    property bool findOpen: false
    property string findQuery: ""
    property string findStatus: ""
    property bool filesDrawerOpen: false
    property bool verifiedDrawerOpen: false
    property bool downloadsDrawerOpen: false
    property bool settingsOpen: false
    property bool publishOpen: false
    property bool menuOpen: false
    property string navDropdownMode: "" // "" | "back" | "forward"
    property string historySearchQuery: ""
    property bool historyClearConfirm: false
    property bool addFavoriteOpen: false
    property string addFavoriteUrlInput: ""
    property string addFavoriteTitleInput: ""
    property string addFavoriteError: ""
    property var renameFavoriteTarget: null
    property string renameFavoriteInput: ""
    property var tileMenuTarget: null

    // Verified badge: shows "✓ VERIFIED" (or "✓ ON CHAIN" for on-chain SetPage) for 1 s on first verified load,
    // then shrinks to "✓". Tracked by "tabId|url" so switching tabs never re-flashes it.
    property bool badgeExpanded: false
    property var badgeShownFor: ({})

    // Persisted browser data & preferences (stored via lns_browser_core in ~/.config/lns-browser/)
    property var bookmarks: []
    property var browsingHistory: []
    property bool favoritesSeeded: false
    property bool bookmarksLoaded: false
    property bool stateLoaded: false
    property var avatarMap: ({})
    property var lastVerifiedSites: ({})
    property var recentDownloads: []
    property var readingSettings: Logic.DEFAULT_READING_SETTINGS

    // Native static renderer caches (strictly keyed by lowercased 64-hex SHA-256) & bounded parallel async asset pipeline
    // On-disk cache lives outside the plugin install folder (managed by lns_browser_core via
    // Basecamp's per-instance module_data path or the OS cache directory).
    property var linksCache: ({})
    property var imageCache: ({})
    property var cssCache: ({})
    property var fontCache: ({})
    property var activeRootList: null
    property var activeManifest: null
    property var activeWalk: null
    property var activeDownloads: null
    property var prefetchPool: null
    property var pendingDirResolves: ({})
    property var pendingCssRender: null
    // Round 3 Finding 4: peers are dialed once and reused across navigations. The key names the peer
    // set last dialed successfully; null forces a redial (Storage failure, settings change, restart).
    property var storagePeersConnectedKey: null
    property real storagePeersConnectedAt: 0
    property string peerDialAttemptNav: ""
    // RECHECK-FIXES3 N2: off until settings are read (fail closed); no peer is dialed before that.
    property bool useDefaultSeedPeer: false
    property bool storageConfigLoaded: false
    // Round 3 Finding 2: while a cached older version is drawn, its navigation may only use
    // locally cached, verified sub-assets ({ tabId, navSeq } or null).
    property var staleCacheOnlyNav: null
    // Round 3 Finding 7: a background update waiting for Basecamp's Storage node to finish starting.
    property var pendingBgStart: null
    property var activeSaves: null
    property var activeMediaFetches: null
    property var mediaStateMap: ({})
    // Captions panel (a site's WebVTT track, checked and shown as text)
    property bool captionsPanelOpen: false
    property string captionsTitle: ""
    property string captionsText: ""
    property string captionsStatus: ""
    property string captionsPath: ""
    property string downloadsDir: ""

    // Storage backend state: "checking" | "basecamp" | "http" | "none"
    property string storageBackend: "checking"
    property bool basecampStorageInstalled: false
    property bool basecampStorageRunning: false
    property bool basecampStorageReady: false
    property bool basecampStorageStarting: false
    property string basecampPeerId: ""
    property string basecampNetwork: ""
    property var storageInfo: null
    property string storageApiInput: ""   // NEVER defaults to 127.0.0.1:8080 (Logos Blockchain port)
    property string storagePeersInput: "" // One per line: "peerId /ip4/…/tcp/…"
    property bool usingDefaultStoragePeers: true
    property int lastConnectedPeerCount: 0
    property int lastAttemptedPeerCount: 0
    property string peerConnectStatus: ""
    property var peerConnectQueue: null
    // Storage readiness poll (0.4.8): Basecamp starts storage_module itself at launch. A start()
    // from the browser while that start is still running returns false ("node is busy") and emits
    // no event, so the browser must poll isRunning until the node is up instead of waiting forever.
    property bool storageReadyPollBusy: false
    property double lastStorageStartAttemptAt: 0
    property int storageStartRefusals: 0 // starts refused in a row: the poll waits longer each time (20 s up to 5 min)
    readonly property string storageStartingMessage: "Basecamp's Storage node is still starting. Start it in Settings or click Retry."

    // Fetch route (0.4.11): every Storage fetch first tries the private route (Mix) with a short
    // asynchronous private manifest probe; when Mix can't be used it falls back to a direct fetch
    // and labels the page, unless Settings > Only fetch privately (Mix) is on.
    property bool privateOnlyFetch: false
    property var mixRouteState: ({ downUntil: 0, lastOkAt: 0 })
    property var mixProbes: ({})
    property var ignoredDoneFailures: ({})
    property var directManifestWaits: ({})
    // 0.4.13: Storage's manifest event names only the CID; the ledger matches it to the private or
    // direct request that caused it. Mix found down stays down for the session (background re-probe).
    property var manifestLedger: Logic.createManifestLedger()
    property var bgMixProbe: null
    property var manifestSizes: ({})
    property var prewarmState: ({ navKey: "", files: 0, dirs: 0, dirSeen: ({}), inFlight: 0, queue: [], seen: ({}) })
    property var mediaAttempts: ({})
    property var pendingPrewarm: null
    // Ticks once a second while something is loading, so status lines can show elapsed time.
    property double fetchClock: Date.now()
    readonly property var activeFetchRoute: Logic.formatFetchRouteDetails(activeTab)

    // Active storage_module async upload / navigation / retry / background-update state
    property var activeUpload: null
    property var pendingResolve: null
    // 0.5.0: the network profile names are looked up on (lns_browser_core.network_get) and what
    // Names says it reads (names.get_config). A profile with no registry, or a Names module on
    // another registry, refuses the lookup with a plain message.
    property var networkProfile: null
    property string networkLoadError: ""
    property bool networkLoading: false
    property var networkWaiters: []
    property var namesCheck: ({ state: "unknown", message: "" })
    property double namesCheckAt: 0
    property int networkGen: 0
    readonly property string networkSummaryText: Logic.networkSummary(networkProfile, namesCheck)
    property var pendingStorageRetry: null
    property var activeBgUpdate: null
    property int resolveSeq: 0
    property int activeNavTabId: -1
    property int activeNavSeq: 0
    property var readerSiteInfo: null
    property string readerSiteBase: ""

    // Publish panel state
    property string pubName: ""
    property string pubTitle: ""
    property string pubLocalPath: ""
    property string pubMode: "page"
    property string pubHtml: "<!doctype html>\n<html>\n<head>\n  <meta charset=\"utf-8\">\n  <title>Hello Logos</title>\n  <style>body{background:#ffffff;color:#18202c;font-family:sans-serif;padding:32px} main{max-width:720px;margin:0 auto} h1{color:#0055ff} a{color:#0055ff}</style>\n</head>\n<body>\n  <main>\n    <h1>Hello from LNS + Logos Storage</h1>\n    <p>Rendered natively with LNS Static Profile v1 (zero JS) and verified by SHA-256.</p>\n    <p><a href=\"lns://jef\">Visit lns://jef</a> &middot; <a href=\"https://nameswallet.app/browser\">nameswallet.app/browser &rarr;</a></p>\n  </main>\n</body>\n</html>"
    property var lastPublished: null
    property string lastDeepLink: ""

    readonly property color slate: Theme.palette.background
    readonly property color card: Theme.palette.backgroundSecondary
    readonly property color raised: Theme.isDark ? Theme.palette.surface : Theme.palette.backgroundButton
    readonly property color line: Theme.palette.border
    readonly property color ink: Theme.palette.text
    readonly property color dim: Theme.palette.textSecondary
    readonly property color brass: Theme.isDark ? Theme.palette.warning : Theme.palette.primary
    readonly property color alarm: Theme.palette.error
    readonly property color good: Theme.palette.success
    readonly property string colorSchemeName: Theme.isDark ? "dark" : "light"
    // `@media` preferences sent with the colour scheme. prefers-contrast: more follows the
    // system "Increase contrast" setting (Qt 6.10+ style hints), Basecamp's high-contrast
    // theme, or Settings > More contrast. Basecamp's Qt (6.9) exposes no reduced-motion setting,
    // so prefers-reduced-motion follows Settings > Reduce motion (off = "no-preference"), which
    // also stops the browser's own animations. forced-colors stays "none" (never forced).
    property bool reduceMotion: false
    // The browser chrome's only animations (badge width, loading bar); Reduce motion turns them off
    readonly property var chromeAnimations: [badgeWidthBehavior, loadBarBehavior]
    property bool moreContrastSetting: false
    readonly property bool prefersMoreContrast: moreContrastSetting || Logic.contrastMoreFrom(
        (Qt.styleHints && Qt.styleHints.accessibility) ? Qt.styleHints.accessibility.contrastPreference : 0,
        Theme.currentTheme !== undefined ? Theme.currentTheme : "")
    readonly property string mediaSchemeParam: Logic.mediaPrefsParam(colorSchemeName, { contrastMore: prefersMoreContrast, reducedMotion: reduceMotion })
    // A theme or contrast change re-renders the page so its @media rules re-evaluate
    onMediaSchemeParamChanged: if (activeTab && activeTab.rawHtml) rerenderTabStatic(activeTab.id, activeTab.navSeq, currentViewportWidth())
    // Page text size (Settings), saved in the browser's config; times Basecamp's own text size
    // when this Basecamp has one (Theme.typography.scale)
    property int pageTextPercent: 100
    property int maxMediaMb: Logic.DEFAULT_MAX_MEDIA_MB
    readonly property real pageTextScale: Logic.pageTextScale(pageTextPercent, Theme.typography ? Theme.typography.scale : 1)
    readonly property color focusRing: Logic.focusRingColor(Theme.isDark)
    readonly property color focusRingHalo: Logic.focusRingInnerColor(Theme.isDark)
    readonly property bool hasModalDialog: addFavoriteOpen || renameFavoriteTarget !== null
    function px(size) { return Math.round(size * (Theme.typography.scale || 1)) }
    readonly property string sans: "Avenir Next"
    readonly property string mono: "Menlo"

    readonly property bool activeTabIsHistory: activeTab !== null && activeTab.kind === "internal" && activeTab.internalPage === "history"
    readonly property bool activeTabIsMap: activeTab !== null && activeTab.kind === "internal" && activeTab.internalPage === "map"
    readonly property bool activeTabHasSite: activeTab !== null && activeTab.url !== "" && activeTab.kind !== "internal"
    readonly property bool activeTabIsNewTab: activeTab === null || (!activeTabIsHistory && !activeTabIsMap && activeTab.url === "" && !activeTab.loading && !activeTab.notFoundState && !activeTab.storageError && !activeTab.noSiteState)
    readonly property bool activeTabNoSite: activeTab !== null && !activeTabIsHistory && !activeTabIsMap && !activeTab.loading && !activeTab.notFoundState && !activeTab.storageError && !!activeTab.noSiteState && activeTab.staticDoc === null
    readonly property bool activeTabCanRead: activeTab !== null && !activeTabIsHistory && !activeTabIsMap && activeTab.staticDoc !== null && !activeTab.notFoundState && !activeTab.storageError && !activeTab.noSiteState
    readonly property bool activeTabReadingMode: activeTabCanRead && !!activeTab.readingMode
    readonly property var activeBadge: Logic.formatBadgeState(activeTab, badgeExpanded)
    readonly property var activeBadgeA11y: Logic.formatBadgeAccessibleInfo(activeBadge, activeTab)
    readonly property bool activeTabVerified: activeBadge.verified
    readonly property string activeTabMode: activeTab ? String(activeTab.mode || "") : ""
    readonly property var historyGroups: Logic.groupHistoryByDay(Logic.filterHistoryEntries(browsingHistory, historySearchQuery), Date.now())
    readonly property var navDropdownItems: navDropdownMode === "back"
        ? Logic.getTabBackList(activeTab, Logic.MAX_NAV_DROPDOWN_ITEMS)
        : (navDropdownMode === "forward" ? Logic.getTabForwardList(activeTab, Logic.MAX_NAV_DROPDOWN_ITEMS) : [])
    readonly property var activeTabFiles: {
        if (!activeTab || !activeTab.pageData || !activeTab.pageData.files) return []
        return Logic.toArray(activeTab.pageData.files)
    }
    readonly property var activeTabDownloads: {
        if (!activeTab) return []
        if (activeTab.staticDoc && activeTab.staticDoc.downloads) {
            return Logic.toArray(activeTab.staticDoc.downloads)
        }
        if (activeTab.pageData && activeTab.pageData.downloads) {
            return Logic.toArray(activeTab.pageData.downloads)
        }
        return []
    }
    readonly property var activeTabVerifiedDownloads: {
        if (!activeTab || !activeTab.staticDoc) return []
        return Logic.filterVerifiedBarDownloads(
            activeTabDownloads,
            activeTab.pageData,
            activeRootList,
            activeManifest,
            linksCache
        )
    }

    property var sandboxImageRegistry: null
    property var sandboxImageInFlight: null

    // Basecamp 0.4.1+ exposes `SandboxImages` as a QML context property (image://sandbox-media/...).
    // Older Basecamp versions leave `SandboxImages` undefined and load cached `file://` URLs directly.
    function hasSandboxImagesApi() {
        return typeof SandboxImages !== "undefined"
            && SandboxImages !== null
            && typeof SandboxImages.sourceFor === "function"
            && typeof SandboxImages.release === "function"
    }

    function retainSandboxImageUrl(sandboxUrl) {
        if (!sandboxUrl || String(sandboxUrl).indexOf("image://") !== 0) return
        if (!sandboxImageRegistry) sandboxImageRegistry = Logic.createSandboxImageRegistry()
        Logic.retainSandboxImage(sandboxImageRegistry, sandboxUrl)
    }

    function releaseRasterImage(sandboxUrl) {
        if (!sandboxUrl || String(sandboxUrl).indexOf("image://") !== 0) return
        if (!sandboxImageRegistry) return
        Logic.releaseSandboxImage(sandboxImageRegistry, sandboxUrl, function(urlToFree) {
            if (hasSandboxImagesApi()) {
                try { SandboxImages.release(urlToFree) } catch (e) {}
            }
        })
    }

    function releaseAllSandboxImages() {
        sandboxImageInFlight = Logic.createSafeMap()
        if (!sandboxImageRegistry) return
        Logic.releaseAllSandboxImages(sandboxImageRegistry, function(urlToFree) {
            if (hasSandboxImagesApi()) {
                try { SandboxImages.release(urlToFree) } catch (e) {}
            }
        })
    }

    function resolveRasterImage(rawFileUrl, onDone) {
        var useSandbox = hasSandboxImagesApi()
        var plan = Logic.decideRasterImagePlan(rawFileUrl, useSandbox)
        if (plan.mode === "empty") {
            if (onDone) onDone({ ok: false, source: "", code: "empty", reason: "" })
            return
        }
        if (plan.mode === "direct") {
            if (onDone) onDone({ ok: true, source: plan.source, code: "ok", reason: "" })
            return
        }
        if (plan.mode === "unavailable") {
            if (onDone) onDone({ ok: false, source: "", code: "unsupported", reason: plan.reason })
            return
        }
        if (!bridgeReady) {
            if (onDone) onDone({ ok: false, source: "", code: "error", reason: "image unavailable" })
            return
        }
        if (!sandboxImageInFlight) sandboxImageInFlight = Logic.createSafeMap()
        var cacheKey = plan.cacheKey
        var existingWaiters = Logic.safeMapGet(sandboxImageInFlight, cacheKey)
        if (existingWaiters) {
            if (onDone) existingWaiters.push(onDone)
            return
        }
        var waiters = onDone ? [onDone] : []
        Logic.safeMapSet(sandboxImageInFlight, cacheKey, waiters)
        var deliver = function(resolved) {
            var list = Logic.safeMapGet(sandboxImageInFlight, cacheKey) || waiters
            if (sandboxImageInFlight) delete sandboxImageInFlight[cacheKey]
            if (resolved && resolved.ok && resolved.source) {
                for (var r = 0; r < list.length; r++) {
                    retainSandboxImageUrl(resolved.source)
                }
            }
            for (var i = 0; i < list.length; i++) {
                try { list[i](resolved) } catch (e) {}
            }
        }
        callCore("lns_browser_core", "cache_get_image_data_url", [cacheKey], function(reply) {
            var resolved = Logic.resolveSandboxImageReply(reply, function(dataUrl) {
                if (!hasSandboxImagesApi()) return ""
                try { return String(SandboxImages.sourceFor(dataUrl) || "") } catch (e) { return "" }
            })
            deliver(resolved)
        }, function() {
            deliver({ ok: false, source: "", code: "error", reason: "image unavailable" })
        }, 15000)
    }

    // ── Logos Map place page (a name with no site that Logos Map knows as a place) ──
    // logos_map_core is optional: without it every call fails and the no-site page stays as it is.
    // game sound: the game_audio core module (optional); done(answer object) or done(null), never an error dialog
    function callGameAudio(method, args, done) {
        if (!bridgeReady || !logos.callModuleAsync) { Qt.callLater(function() { done(null) }); return }
        var slow = method === "begin" || method === "append" || method === "end" || method === "unload"
        try {
            logos.callModuleAsync(Logic.GAME_AUDIO_MODULE, method, args, function(reply) {
                var res = Logic.answer(reply)
                var v = res.ok ? res.value : null
                if (typeof v === "string") { try { v = JSON.parse(v) } catch (e) { v = null } }
                done(v && typeof v === "object" ? v : null)
            }, slow ? 15000 : 5000)
        } catch (e) { Qt.callLater(function() { done(null) }) }
    }
    function callMap(method, args, done, failed, timeoutMs) {
        callCore(Logic.MAP_CORE_MODULE, method, args, done, failed, timeoutMs)
    }
    // a PNG / JPEG data: URL (already checked) → an image://sandbox-media/ source, held until the page lets it go;
    // "" on a Basecamp without SandboxImages (the picture is left out, never loaded directly)
    function placeImageSource(dataUrl) {
        if (!dataUrl || !hasSandboxImagesApi()) return ""
        var u = ""
        try { u = String(SandboxImages.sourceFor(dataUrl) || "") } catch (e) { u = "" }
        if (u.indexOf("image://sandbox-media/") !== 0) return ""
        retainSandboxImageUrl(u)
        return u
    }
    // the place page's "Show on map": the Map tab here (the separate Logos Map app keeps map.open for other apps)
    function openMap(params, done) {
        openMapTab(params)
        done({ ok: true, message: "" })
    }
    function openMapApp(params, done) {
        if (!bridgeReady || !logos.request) { done(Logic.mapOpenAnswer(false, null, "unavailable")); return }
        try {
            logos.request(Logic.MAP_OPEN_INTENT, params, function(a, b, c) { done(Logic.mapOpenAnswer(a, b, c)) })
        } catch (e) {
            done({ ok: false, message: "Basecamp could not open Logos Map." })
        }
    }

    function requestPdfPageRender(cid, expectedSha256, pageNum, widthPx, onOk, onErr) {
        if (!bridgeReady) {
            if (onErr) onErr("PDF rendering requires lns_browser_core.")
            return
        }
        var cleanCid = String(cid || "").trim()
        var cleanSha = String(expectedSha256 || "").trim().toLowerCase()
        var pg = String(Math.max(1, Math.floor(Number(pageNum) || 1)))
        var wpx = String(Math.max(200, Math.min(2400, Math.floor(Number(widthPx) || 900))))
        callCore("lns_browser_core", "render_pdf_page", [cleanCid, cleanSha, pg, wpx], function(res) {
            if (onOk) onOk(res)
        }, function(errMsg) {
            if (onErr) onErr(String(errMsg || "Could not render PDF page."))
        }, 90000)
    }

    Component.onCompleted: {
        linksCache = Logic.createSafeMap()
        imageCache = Logic.createSafeMap()
        cssCache = Logic.createSafeMap()
        fontCache = Logic.createSafeMap()
        lastVerifiedSites = Logic.createSafeMap()
        sandboxImageRegistry = Logic.createSandboxImageRegistry()
        sandboxImageInFlight = Logic.createSafeMap()
        activeDownloads = Logic.createDownloadRegistry()
        activeSaves = Logic.createSaveRegistry()
        activeMediaFetches = Logic.createMediaFetchRegistry()
        mediaStateMap = Logic.createSafeMap()
        pendingDirResolves = Logic.createSafeMap()
        prefetchPool = Logic.createPrefetchPool(Logic.DEFAULT_MAX_CONCURRENT_PREFETCH)
        openNewTab("", false)
        initStorage()
        loadPersistedBrowserData()
        if (bridgeReady) loadNetwork(function() { refreshNamesCheck(null) })
    }

    function hasActiveDownloads() {
        return Logic.hasActiveDownloadsInRegistry(activeDownloads)
    }

    property var gameFetches: ({}) // game files being fetched: id -> answer once (fetchGameFile)
    property int gameFetchSeq: 0
    function resetActiveNavigationState() {
        var dropped = gameFetches
        gameFetches = ({})
        Qt.callLater(function() { for (var k in dropped) dropped[k]("another page started loading; the file is fetched again when needed") })
        downloadSweepTimer.stop()
        cssWaitTimer.stop()
        storageRetryTimer.stop()
        bgUpdateRetryTimer.stop()
        pendingStorageRetry = null
        activeBgUpdate = null
        staleCacheOnlyNav = null
        pendingBgStart = null
        activeDownloads = Logic.createDownloadRegistry()
        pendingDirResolves = Logic.createSafeMap()
        pendingCssRender = null
        activeWalk = null
        activeRootList = null
        activeManifest = null
        if (prefetchPool) {
            Logic.resetPrefetchPool(prefetchPool)
        } else {
            prefetchPool = Logic.createPrefetchPool(Logic.DEFAULT_MAX_CONCURRENT_PREFETCH)
        }
        // Pending media fetches stop; checked copies stay (the system player may still have one
        // open) until the browser closes or they are 24 hours old.
        abortAllPendingMedia()
    }

    function abortAllPendingSaves() {
        saveSweepTimer.stop()
        var pending = Logic.listActiveSaves(activeSaves)
        activeSaves = Logic.createSaveRegistry()
        for (var i = 0; i < pending.length; i++) {
            if (pending[i] && pending[i].saveId && bridgeReady) {
                callCore("lns_browser_core", "abort_staged_download", [pending[i].saveId], function() {}, function() {}, 5000)
            }
        }
    }

    function abortAllPendingMedia() {
        mediaSweepTimer.stop()
        var pending = Logic.listActiveMediaFetches(activeMediaFetches)
        activeMediaFetches = Logic.createMediaFetchRegistry()
        mediaStateMap = Logic.createSafeMap()
        for (var i = 0; i < pending.length; i++) {
            if (pending[i] && pending[i].mediaId && bridgeReady) {
                callCore("lns_browser_core", "abort_staged_media", [pending[i].mediaId], function() {}, function() {}, 5000)
            }
        }
    }

    function cleanupMediaTempFiles() {
        if (!bridgeReady) return
        callCore("lns_browser_core", "cleanup_media_temp_files", [], function() {}, function() {}, 5000)
    }

    Component.onDestruction: {
        resetActiveNavigationState()
        abortAllPendingSaves()
        abortAllPendingMedia()
        cleanupMediaTempFiles()
        releaseAllSandboxImages()
    }

    onColorSchemeNameChanged: {
        if (activeTab && activeTab.rawHtml) {
            rerenderTabStatic(activeTab.id, activeTab.navSeq, currentViewportWidth())
        }
    }

    function currentViewportWidth() {
        var w = viewportFrame ? Math.round(viewportFrame.width) : 960
        return Math.max(320, w > 100 ? w : 960)
    }

    function flashVerifiedBadge() {
        if (!activeTab || !activeTab.url || !activeTab.verified || activeTab.staleVersion || !activeTab.staticDoc || activeTab.loading) return
        var key = activeTab.id + "|" + activeTab.url
        if (badgeShownFor[key]) return
        var m = Object.assign({}, badgeShownFor)
        m[key] = true
        badgeShownFor = m
        badgeExpanded = true
        badgeShrinkTimer.restart()
    }

    Timer {
        id: badgeShrinkTimer
        interval: 1000
        repeat: false
        onTriggered: root.badgeExpanded = false
    }

    Timer {
        id: saveSweepTimer
        interval: 2000
        repeat: true
        running: false
        onTriggered: root.sweepExpiredSaves()
    }

    Timer {
        id: mediaSweepTimer
        interval: 2000
        repeat: true
        running: false
        onTriggered: root.sweepExpiredMediaFetches()
    }

    function sweepExpiredMediaFetches() {
        var expired = Logic.sweepExpiredMediaFetches(root.activeMediaFetches, Date.now(), Logic.STAGED_MEDIA_TIMEOUT_MS)
        for (var i = 0; i < expired.length; i++) {
            var mf = expired[i]
            if (mf.mediaId && root.bridgeReady) {
                root.callCore("lns_browser_core", "abort_staged_media", [mf.mediaId], function() {}, function() {}, 5000)
            }
            if (mf.tabId === root.activeNavTabId && mf.navSeq === root.activeNavSeq) {
                if (mf.kind === "captions") {
                    root.captionsFailed("Timed out downloading the captions from Logos Storage.")
                } else {
                    root.setMediaState(mf.srcPath, {
                        status: "error",
                        error: "Timed out downloading the file from Logos Storage."
                    })
                }
            }
        }
        if (!Logic.hasActiveMediaFetches(root.activeMediaFetches)) {
            mediaSweepTimer.stop()
        }
    }

    function sweepExpiredSaves() {
        // Round 3 Finding 7: never abort a staged save before the core's 60 s storage call can finish.
        var expired = Logic.sweepExpiredSaves(root.activeSaves, Date.now(), Logic.STAGED_SAVE_TIMEOUT_MS)
        for (var i = 0; i < expired.length; i++) {
            var sv = expired[i]
            if (sv.saveId && root.bridgeReady) {
                root.callCore("lns_browser_core", "abort_staged_download", [sv.saveId], function() {}, function() {}, 5000)
            }
            var svMsg = Logic.formatStorageFetchError(sv.cid, sv.path || sv.filename, "timed out saving file from Logos Storage")
            root.problem = svMsg
            root.onNativeDownloadFinished(false, sv.filename, "", false, svMsg)
        }
        if (!Logic.hasActiveSaves(root.activeSaves)) {
            saveSweepTimer.stop()
            root.loading = false
        }
    }

    Timer {
        id: mixProbeSweepTimer
        interval: 1000
        repeat: true
        running: false
        onTriggered: root.sweepPrivateProbes()
    }

    Timer {
        id: fetchClockTimer
        interval: 1000
        repeat: true
        running: (root.activeTab !== null && !!root.activeTab.loading) || Logic.hasActiveMediaFetches(root.activeMediaFetches) || root.anyMediaLoading
        onTriggered: root.fetchClock = Date.now()
        onRunningChanged: if (running) root.fetchClock = Date.now()
    }
    readonly property bool anyMediaLoading: Logic.anyMediaStateLoading(mediaStateMap)

    // While Mix is known down, check it again in the background every few minutes (a made-up
    // CID over Mix only, so no real file is asked for and no page waits for it).
    Timer {
        id: mixReprobeTimer
        interval: Logic.MIX_REPROBE_MS
        repeat: true
        running: root.basecampStorageReady && root.storageBackend === "basecamp" && root.mixRouteState.downUntil > 0
        onTriggered: root.startBackgroundMixProbe()
    }

    Timer {
        id: downloadSweepTimer
        interval: 2000
        repeat: true
        running: false
        onTriggered: root.sweepExpiredDownloads()
    }

    Timer {
        id: cssWaitTimer
        interval: 5000
        repeat: false
        onTriggered: root.flushPendingCssRender(true)
    }

    function sweepExpiredDownloads() {
        var now = Date.now()
        var all = Logic.listActiveDownloads(activeDownloads)
        var expired = []
        for (var j = 0; j < all.length; j++) {
            var dl = all[j]
            var dlTimeout = (dl && dl.timeoutMs) ? dl.timeoutMs : Logic.STORAGE_ASSET_TIMEOUT_MS
            if (dl && now - (dl.startedAt || 0) >= dlTimeout) {
                expired.push(dl)
            }
        }
        for (var i = 0; i < expired.length; i++) {
            var e = expired[i]
            Logic.removeActiveDownload(activeDownloads, e.downloadId)
            if (e.navSeq !== root.activeNavSeq || e.tabId !== root.activeNavTabId) continue
            if (root.fallBackToDirect(e, "timed out waiting for Logos Storage peers", true)) continue
            if (e.purpose === "asset") {
                failAssetDownloadWaiters(e)
                continue
            }
            if (e.purpose === "asset_dir") {
                failDirResolveWaiters(e.dirWaitKey || e.cid)
                continue
            }
            root.handleStorageFetchFailure(e, "timed out waiting for Logos Storage peers")
        }
        if (!hasActiveDownloads()) {
            downloadSweepTimer.stop()
        }
    }

    Timer {
        id: storageRetryTimer
        interval: 2000
        repeat: false
        onTriggered: root.runPendingStorageRetry()
    }

    Timer {
        id: bgUpdateRetryTimer
        interval: 2000
        repeat: false
        onTriggered: root.runBackgroundUpdateAttempt()
    }

    Timer {
        id: storageReadyPollTimer
        interval: 2000
        repeat: true
        running: root.bridgeReady && root.basecampStorageInstalled && root.storageBackend === "basecamp" && !root.basecampStorageReady
        onTriggered: root.pollBasecampStorageReady()
    }

    Timer {
        id: peerConnectTimeoutTimer
        interval: 6000
        repeat: false
        onTriggered: {
            if (root.peerConnectQueue !== null) {
                var q = root.peerConnectQueue
                var peer = q.peers[q.idx]
                q.errors.push("Timed out connecting to storage peer " + Logic.shortHash(peer.peerId, 10, 6))
                q.idx += 1
                root.stepPeerConnectQueue()
            }
        }
    }

    Timer {
        id: resolveRetryTimer
        interval: 1000
        repeat: false
        onTriggered: root.runPendingResolve()
    }

    // Handle incoming `lns.browse` intents and `storage_module` events
    Connections {
        target: root.bridgeReady ? logos : null
        ignoreUnknownSignals: true

        function onIntentRequested(requestId, intent, params, requesterName) {
            if (intent !== "lns.browse")
                return
            var wanted = String(params && params.url ? params.url : "")
            if (wanted !== "") root.openUrlInNativeTab(wanted)
            if (logos.respond) logos.respond(requestId, true, { url: wanted }, "")
        }

        function onModuleEventReceived(moduleName, eventName, data) {
            if (moduleName !== "storage_module")
                return
            var payload = Logic.parseStorageEventPayload(data)
            if (!payload) return

            if (eventName === "storageStart") {
                console.log("lns_browser: storageStart event success=" + payload.success)
                root.basecampStorageStarting = false
                if (payload.success) {
                    root.basecampStorageRunning = true
                    root.storageBackend = "basecamp"
                    root.forceStoragePeerRedial()
                    root.verifyBasecampStorageReadyAndConnect()
                } else {
                    root.basecampStorageRunning = false
                    root.basecampStorageReady = false
                    var startErr = String(payload.message || payload.error || JSON.stringify(payload))
                    console.log("lns_browser: storageStart failed:", startErr)
                    root.problem = "Basecamp Storage module failed to start: " + startErr
                }
                return
            }

            if (eventName === "storageConnect" && root.peerConnectQueue !== null) {
                peerConnectTimeoutTimer.stop()
                var q = root.peerConnectQueue
                var peer = q.peers[q.idx]
                if (payload.success === true) {
                    q.connected += 1
                } else {
                    var detail = String(payload.message || payload.error || JSON.stringify(payload))
                    q.errors.push("Could not connect to storage peer " + Logic.shortHash(peer.peerId, 10, 6) + ": " + detail)
                }
                q.idx += 1
                root.stepPeerConnectQueue()
                return
            }

            if (eventName === "storageDownloadProgress") {
                var progSid = String(payload.sessionId || "")
                // 0.4.13: real byte progress for a media file (downloadToUrl reports bytes/total).
                if (progSid && payload.bytes !== undefined && root.noteMediaProgress(progSid, Number(payload.bytes || 0), Number(payload.total || 0))) return
                var progDl = progSid ? Logic.findActiveDownloadBySession(root.activeDownloads, progSid) : null
                if (!progDl) return
                if (progDl.navSeq !== root.activeNavSeq || progDl.tabId !== root.activeNavTabId) {
                    Logic.removeActiveDownload(root.activeDownloads, progDl.downloadId)
                    if (!root.hasActiveDownloads()) downloadSweepTimer.stop()
                    return
                }
                if (payload.chunk) {
                    var chunkStr = String(payload.chunk)
                    // Security (Round 2 Finding 16): Sniff extensionless SVG on the very first chunk
                    // so a >64 KiB SVG disguised without a .svg extension is aborted immediately.
                    if (progDl.purpose === "asset" && progDl.assetKind === "image" && progDl.chunks.length === 0 && !progDl.isSniffedSvg) {
                        var headBytes = Logic.base64ToBytes(chunkStr.slice(0, 1400))
                        if (Logic.isSvgBytes(headBytes)) {
                            progDl.isSniffedSvg = true
                            progDl.maxBytes = Math.min(progDl.maxBytes, 65536)
                        }
                    }
                    var chunkBytes = Logic.base64DecodedLength(chunkStr)
                    progDl.receivedBytes += chunkBytes
                    if (progDl.receivedBytes > progDl.maxBytes) {
                        Logic.removeActiveDownload(root.activeDownloads, progDl.downloadId)
                        if (!root.hasActiveDownloads()) downloadSweepTimer.stop()
                        if (progDl.purpose === "asset") {
                            root.failAssetDownloadWaiters(progDl)
                            return
                        }
                        if (progDl.purpose === "asset_dir") {
                            root.failDirResolveWaiters(progDl.dirWaitKey || progDl.cid)
                            return
                        }
                        var limitErr = "Download exceeds limit of " + progDl.maxBytes + " bytes"
                        if (progDl.bgUpdate) {
                            root.handleBackgroundUpdateFailure(progDl, limitErr, true)
                            return
                        }
                        root.activeWalk = null
                        root.dispatchStorageError(
                            progDl.tabId,
                            progDl.navSeq,
                            progDl.cid,
                            progDl.requestedPath || progDl.path || "/",
                            limitErr
                        )
                        return
                    }
                    progDl.chunks.push(chunkStr)
                    if (progDl.stageFile) root.setLoadStage(progDl.tabId, progDl.navSeq, { step: "download", file: progDl.stageFile, bytes: progDl.receivedBytes, total: Number(root.manifestSizes[progDl.cid] || 0) })
                }
                return
            }

            if (eventName === "storageDownloadManifestDone") {
                var probeCid = String(payload.cid || "")
                if (probeCid) root.onManifestEvent(probeCid, payload.success === true, String(payload.error || ""), payload.manifest || null)
                return
            }

            if (eventName === "storageDownloadDone") {
                var sid = String(payload.sessionId || "")
                // A private attempt the browser gave up on (and cancelled) may still report its
                // failure; it must not end the direct fetch of the same CID that replaced it.
                if (!payload.success && sid && root.takeIgnoredDoneFailure(sid)) return

                // 1. User binary download save (staged in private cache, moved to ~/Downloads ONLY after SHA-256 match)
                var sv = sid ? Logic.takeMatchingActiveSave(root.activeSaves, sid) : null
                if (sv !== null) {
                    if (!Logic.hasActiveSaves(root.activeSaves)) saveSweepTimer.stop()
                    if (payload.success) {
                        if (Logic.isValidSha256(sv.sha256) && sv.saveId) {
                            root.callCore("lns_browser_core", "finalize_staged_download", [sv.saveId, sv.sha256], function(fin) {
                                root.loading = false
                                var finalPath = (fin && fin.path) ? String(fin.path) : sv.savePath
                                var finalName = Logic.sanitizeFilenameDisplay((fin && fin.filename) ? String(fin.filename) : sv.filename)
                                var okMsg = "Saved and verified " + finalName + " to " + finalPath
                                root.notice = okMsg
                                root.onNativeDownloadFinished(true, finalName, finalPath, true, okMsg)
                            }, function(verErr) {
                                root.loading = false
                                root.problem = verErr
                                root.onNativeDownloadFinished(false, sv.filename, "", false, verErr)
                            }, 30000)
                        } else {
                            if (sv.saveId) {
                                root.callCore("lns_browser_core", "abort_staged_download", [sv.saveId], function() {}, function() {}, 5000)
                            }
                            root.loading = false
                            var unpinnedErr = "Unverified file skipped: download is missing a pinned SHA-256 hash."
                            root.problem = unpinnedErr
                            root.onNativeDownloadFinished(false, sv.filename, "", false, unpinnedErr)
                        }
                    } else {
                        if (sv.saveId) {
                            root.callCore("lns_browser_core", "abort_staged_download", [sv.saveId], function() {}, function() {}, 5000)
                        }
                        if (sv.retryDirect && !root.privateOnlyFetch && Logic.isRouteFailureDetail(payload.error)) {
                            root.markMixDown("save: " + String(payload.error || ""))
                            sv.retryDirect()
                            return
                        }
                        root.loading = false
                        var svErr = Logic.formatStorageFetchError(sv.cid, sv.path || sv.filename, payload.error || "download failed")
                        root.problem = svErr
                        root.onNativeDownloadFinished(false, sv.filename, "", false, svErr)
                    }
                    return
                }

                // 1b. Staged verified media / WebVTT captions fetch (tap-to-play; verified before playback)
                var mf = sid ? Logic.takeMatchingActiveMediaFetch(root.activeMediaFetches, sid) : null
                if (mf !== null) {
                    if (!Logic.hasActiveMediaFetches(root.activeMediaFetches)) mediaSweepTimer.stop()
                    var isCurrentNav = (mf.tabId === root.activeNavTabId && mf.navSeq === root.activeNavSeq)
                    if (!isCurrentNav) {
                        if (mf.mediaId) {
                            root.callCore("lns_browser_core", "abort_staged_media", [mf.mediaId], function() {}, function() {}, 5000)
                        }
                        return
                    }
                    if (payload.success) {
                        root.noteFetchRoute(mf.tabId, mf.navSeq, mf.route)
                        if (Logic.isValidSha256(mf.sha256) && mf.mediaId) {
                            if (mf.kind !== "captions") root.setMediaState(mf.srcPath, { stage: "check", stageStartedAt: Date.now() })
                            root.callCore("lns_browser_core", "finalize_staged_media", [mf.mediaId, mf.sha256], function(fin) {
                                if (mf.tabId !== root.activeNavTabId || mf.navSeq !== root.activeNavSeq) return
                                if (mf.kind !== "captions" && mf.attempt !== undefined && !root.mediaAttemptIsCurrent(mf.srcPath, mf.attempt)) return
                                if (mf.kind === "captions") {
                                    root.showVerifiedCaptions(mf.srcPath, fin && fin.vtt_text ? String(fin.vtt_text) : "")
                                    return
                                }
                                root.openVerifiedMedia(mf.srcPath, fin, mf.tabId, mf.navSeq)
                            }, function(verErr) {
                                if (mf.tabId !== root.activeNavTabId || mf.navSeq !== root.activeNavSeq) return
                                if (mf.kind !== "captions") {
                                    root.setMediaState(mf.srcPath, {
                                        status: "error",
                                        error: String(verErr || "The file did not match its SHA-256 hash, so it was not opened.")
                                    })
                                } else {
                                    root.captionsFailed(String(verErr || "The captions file did not match its SHA-256 hash."))
                                }
                            }, 30000)
                        } else {
                            if (mf.mediaId) {
                                root.callCore("lns_browser_core", "abort_staged_media", [mf.mediaId], function() {}, function() {}, 5000)
                            }
                            if (mf.kind !== "captions") {
                                root.setMediaState(mf.srcPath, {
                                    status: "error",
                                    error: "Unverified media skipped: missing pinned SHA-256 hash."
                                })
                            }
                        }
                    } else {
                        if (mf.mediaId) {
                            root.callCore("lns_browser_core", "abort_staged_media", [mf.mediaId], function() {}, function() {}, 5000)
                        }
                        if (mf.retryDirect && !root.privateOnlyFetch && Logic.isRouteFailureDetail(payload.error)) {
                            root.markMixDown("media: " + String(payload.error || ""))
                            mf.retryDirect()
                            return
                        }
                        if (mf.kind !== "captions") {
                            root.setMediaState(mf.srcPath, {
                                status: "error",
                                error: Logic.formatStorageFetchError(mf.cid, mf.srcPath, payload.error || "download failed")
                            })
                        } else {
                            root.captionsFailed(Logic.formatStorageFetchError(mf.cid, mf.srcPath, payload.error || "download failed"))
                        }
                    }
                    return
                }

                // 2. Native static renderer chunked download (unique-ID registry; supports concurrent CIDs)
                var doneDl = sid ? Logic.findActiveDownloadBySession(root.activeDownloads, sid) : null
                if (doneDl) {
                    Logic.removeActiveDownload(root.activeDownloads, doneDl.downloadId)
                    if (!root.hasActiveDownloads()) downloadSweepTimer.stop()
                    if (doneDl.navSeq !== root.activeNavSeq || doneDl.tabId !== root.activeNavTabId)
                        return
                    if (!payload.success) {
                        if (root.fallBackToDirect(doneDl, payload.error || "not found on network", false)) return
                        if (doneDl.purpose === "asset") {
                            root.failAssetDownloadWaiters(doneDl)
                            return
                        }
                        if (doneDl.purpose === "asset_dir") {
                            root.failDirResolveWaiters(doneDl.dirWaitKey || doneDl.cid)
                            return
                        }
                        root.handleStorageFetchFailure(doneDl, payload.error || "not found on network")
                        return
                    }
                    root.finishBasecampDownload(doneDl)
                    return
                }
                return
            }

            if (eventName === "storageUploadProgress" && root.activeUpload !== null) {
                var up = root.activeUpload
                if (String(payload.sessionId || "") !== up.sessionId) return
                if (!payload.success) {
                    root.activeUpload = null
                    root.loading = false
                    root.problem = "Basecamp Storage upload failed: " + String(payload.error || "unknown error")
                    return
                }
                if (up.mode === "chunks" && up.sentChunk) {
                    up.mode = "finalizing"
                    root.callCore("storage_module", "uploadFinalize", [up.sessionId], function(cid) {
                        var doneUp = root.activeUpload
                        root.activeUpload = null
                        if (!doneUp) return
                        root.handoffToNames({
                            name: doneUp.name,
                            cid: String(cid || "").trim(),
                            sha256: doneUp.sha256,
                            site_type: "single",
                            return_app: "lns_browser"
                        }, "Uploaded to Basecamp Logos Storage (" + Logic.shortHash(cid) + ").")
                    }, function(err) {
                        root.activeUpload = null
                        root.loading = false
                        root.problem = "Basecamp Storage finalize failed: " + err
                    }, 30000)
                }
                return
            }

            if (eventName === "storageUploadDone" && root.activeUpload !== null) {
                var upDone = root.activeUpload
                if (String(payload.sessionId || "") !== upDone.sessionId) return
                root.activeUpload = null
                if (!payload.success || !payload.cid) {
                    root.loading = false
                    root.problem = "Basecamp Storage upload failed: " + String(payload.error || "no CID returned")
                    return
                }
                root.handoffToNames({
                    name: upDone.name,
                    cid: String(payload.cid).trim(),
                    sha256: upDone.sha256 || "",
                    site_type: "single",
                    return_app: "lns_browser"
                }, "Uploaded to Basecamp Logos Storage (" + Logic.shortHash(payload.cid) + ").")
            }
        }
    }

    TextEdit { id: clipHelper; visible: false }

    function copyText(str) {
        clipHelper.text = String(str || "")
        clipHelper.selectAll()
        clipHelper.copy()
        notice = "Copied to clipboard."
    }

    // ── In-Tab Browser Tab Management & Navigation ───────────────────────
    function replaceTabAt(idx, updated) {
        if (idx < 0 || idx >= tabs.length) return
        var copy = tabs.slice()
        copy[idx] = updated
        tabs = copy
    }

    /** A download or asset task is still wanted: it belongs to the navigation in progress, or (game files, `game`)
     *  to the game that still plays over its tab's page, also while another tab is in front (gameOffTab). */
    function navLive(o) {
        if (!o) return false
        if (o.tabId === activeNavTabId && o.navSeq === activeNavSeq) return true
        return !!(o.game && gameTestOpen && gamePage && gamePage.tabId === o.tabId && gamePage.navSeq === o.navSeq)
    }
    function findTabIndexById(tabId) {
        for (var i = 0; i < tabs.length; i++) {
            if (tabs[i] && tabs[i].id === tabId) return i
        }
        return -1
    }

    function patchTabById(tabId, patch) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return null
        var merged = Object.assign({}, tabs[idx], patch)
        replaceTabAt(idx, merged)
        if (idx === activeTabIndex && patch.url !== undefined) {
            urlInput = merged.url
        }
        return merged
    }

    function closeAllPopups() {
        menuOpen = false
        navDropdownMode = ""
        tileMenuTarget = null
    }

    function focusActiveViewport() {
        if (gameTestOpen && !gameOffTab && gameTestLoader.item) { gameTestLoader.item.forceActiveFocus(); return }
        if (readingPageView && readingPageView.visible) {
            readingPageView.focusViewport()
        } else if (staticPageView && staticPageView.visible) {
            staticPageView.focusViewport()
        } else if (favoritesScroll && favoritesScroll.visible) {
            favoritesScroll.forceActiveFocus()
        } else if (historyScroll && historyScroll.visible) {
            historyScroll.forceActiveFocus()
        } else if (viewportFrame) {
            viewportFrame.forceActiveFocus()
        }
    }

    function leaveAddressBar() {
        urlInput = (activeTab && activeTab.kind !== "internal") ? activeTab.url : ""
        focusActiveViewport()
    }

    // Keyboard focus rescue: when a menu, dialog, bar or panel closes while one of its controls
    // has focus, Qt leaves focus on the now hidden item, so Tab and Enter stop working. Move focus
    // to the page. Acts only on hidden items inside the browser, never on Basecamp's own items.
    function rescueFocus() {
        var w = root.Window.window
        if (!w || !w.active || !root.visible) return
        var f = w.activeFocusItem
        if (!f || f.visible) return
        for (var p = f; p; p = p.parent) {
            if (p === root) { focusActiveViewport(); return }
        }
    }
    onMenuOpenChanged: if (!menuOpen) Qt.callLater(rescueFocus)
    onNavDropdownModeChanged: if (navDropdownMode === "") Qt.callLater(rescueFocus)
    onTileMenuTargetChanged: if (tileMenuTarget === null) Qt.callLater(rescueFocus)
    onAddFavoriteOpenChanged: if (!addFavoriteOpen) Qt.callLater(rescueFocus)
    onRenameFavoriteTargetChanged: if (renameFavoriteTarget === null) Qt.callLater(rescueFocus)
    onFindOpenChanged: if (!findOpen) Qt.callLater(rescueFocus)
    onSettingsOpenChanged: if (!settingsOpen) Qt.callLater(rescueFocus)
    onPublishOpenChanged: if (!publishOpen) Qt.callLater(rescueFocus)
    onDownloadsDrawerOpenChanged: if (!downloadsDrawerOpen) Qt.callLater(rescueFocus)
    onFilesDrawerOpenChanged: if (!filesDrawerOpen) Qt.callLater(rescueFocus)
    onVerifiedDrawerOpenChanged: if (!verifiedDrawerOpen) Qt.callLater(rescueFocus)
    onPendingDownloadChanged: if (pendingDownload === null) Qt.callLater(rescueFocus)
    onPendingExternalUrlChanged: if (pendingExternalUrl === "") Qt.callLater(rescueFocus)
    onDownloadBannerChanged: if (downloadBanner === null) Qt.callLater(rescueFocus)
    onHistoryClearConfirmChanged: if (!historyClearConfirm) Qt.callLater(rescueFocus)
    // The game belongs to its tab by id (closeGameOffItsTab): closing a tab to its left moves the index, not the tab.
    onActiveTabIndexChanged: { gamePlayOpening = false; Qt.callLater(rescueFocus) }
    onActiveTabReadingModeChanged: Qt.callLater(rescueFocus)

    // A keyboard action that destroys the focused control (closing a tab, removing a History
    // entry) leaves nothing focused: put focus on the page once the list has updated.
    function focusPageLater() {
        Qt.callLater(focusActiveViewport)
    }

    function ensureHorizontalVisible(flick, targetItem) {
        if (!flick || !targetItem) return
        var pt = targetItem.mapToItem(flick.contentItem, 0, 0)
        var nextX = Logic.computeEnsureVisibleX(
            flick.contentX,
            pt.x,
            targetItem.width,
            flick.contentWidth,
            flick.width,
            12
        )
        if (Math.abs(nextX - flick.contentX) >= 1) flick.contentX = nextX
    }

    function ensureVerticalVisible(flick, contentRoot, targetItem) {
        if (!flick || !contentRoot || !targetItem) return
        var pt = targetItem.mapToItem(contentRoot, 0, 0)
        var nextY = Logic.computeEnsureVisibleY(
            flick.contentY,
            pt.y,
            targetItem.height,
            flick.contentHeight,
            flick.height,
            24
        )
        if (Math.abs(nextY - flick.contentY) >= 1) flick.contentY = nextY
    }

    function scrollFlickableByAction(flick, action) {
        if (!flick) return
        flick.contentY = Logic.computeScrollTargetY(
            flick.contentY,
            flick.contentHeight,
            flick.height,
            action
        )
    }

    function openBrowserMenu(focusFirst) {
        navDropdownMode = ""
        tileMenuTarget = null
        menuOpen = !menuOpen
        if (menuOpen && focusFirst) {
            Qt.callLater(function() { if (menuHistItem) menuHistItem.forceActiveFocus() })
        }
    }

    function openTileContextMenu(favModel, favIdx, anchorX, anchorY, focusFirst) {
        menuOpen = false
        navDropdownMode = ""
        tileMenuTarget = {
            url: favModel.url,
            title: favModel.title || favModel.url,
            index: favIdx,
            x: anchorX,
            y: anchorY
        }
        if (focusFirst) {
            Qt.callLater(function() { if (tileMenuNewTabItem) tileMenuNewTabItem.forceActiveFocus() })
        }
    }

    function avatarUrlFor(nameOrUrl) {
        return Logic.getAvatarUrlForName(root.avatarMap, nameOrUrl)
    }

    function openNavDropdown(mode, focusFirst) {
        menuOpen = false
        tileMenuTarget = null
        if (navDropdownMode === mode) {
            navDropdownMode = ""
            return
        }
        var items = mode === "back"
            ? Logic.getTabBackList(activeTab, Logic.MAX_NAV_DROPDOWN_ITEMS)
            : Logic.getTabForwardList(activeTab, Logic.MAX_NAV_DROPDOWN_ITEMS)
        if (items.length > 0) {
            navDropdownMode = mode
            if (focusFirst) {
                Qt.callLater(function() {
                    if (navDropRepeater && navDropRepeater.count > 0) {
                        var first = navDropRepeater.itemAt(0)
                        if (first) first.forceActiveFocus()
                    }
                })
            }
        }
    }

    function openNewTab(initialUrl, focusAddress) {
        closeAllPopups()
        historyClearConfirm = false
        var tab = Logic.createTab(nextTabId++, {})
        var copy = tabs.slice()
        copy.push(tab)
        tabs = copy
        activeTabIndex = copy.length - 1
        closeGameOffItsTab()
        urlInput = initialUrl ? String(initialUrl) : ""
        pendingExternalUrl = ""
        problem = ""
        notice = ""
        badgeExpanded = false
        badgeShrinkTimer.stop()
        if (initialUrl && String(initialUrl).trim() !== "") {
            navigateInActiveTab(String(initialUrl), true)
        } else if (focusAddress !== false) {
            Qt.callLater(function() {
                urlEdit.forceActiveFocus()
                urlEdit.selectAll()
            })
        }
        return tab.id
    }

    function openUrlInNativeTab(rawUrl) {
        var clean = String(rawUrl || "").trim()
        if (!clean) return
        if (activeTab === null) {
            openNewTab(clean, false)
            return
        }
        navigateInActiveTab(clean, true)
    }

    function selectTab(idx) {
        if (idx < 0 || idx >= tabs.length) return
        closeAllPopups()
        historyClearConfirm = false
        activeTabIndex = idx
        closeGameOffItsTab()
        var t = tabs[idx]
        urlInput = (t && t.kind !== "internal") ? t.url : ""
        pendingExternalUrl = ""
        pendingDownload = null
        problem = ""
        badgeExpanded = false
        badgeShrinkTimer.stop()
    }

    function closeTabAt(idx) {
        closeAllPopups()
        if (idx === activeTabIndex) {
            abortAllPendingMedia()
        }
        var res = Logic.closeTabState(tabs, activeTabIndex, idx)
        tabs = res.tabs
        activeTabIndex = res.activeIndex
        // checked once both are set: in between, the old index points at another tab
        closeGameOffItsTab()
        if (res.shouldCloseWindow) {
            openNewTab("", false)
            return
        }
        urlInput = (activeTab && activeTab.kind !== "internal") ? activeTab.url : ""
        pendingDownload = null
        badgeExpanded = false
        badgeShrinkTimer.stop()
    }

    function showHomeInActiveTab(recordHistory) {
        closeGameOn(activeTab ? activeTab.id : null)
        closeAllPopups()
        historyClearConfirm = false
        if (!activeTab) {
            openNewTab("", true)
            return
        }
        var t = activeTab
        // Security (Round 3 Finding 6): Home starts a new navigation sequence for this tab, so a late
        // page, download, or asset from the previous navigation can never attach to it.
        var homeSeq = beginInternalPageNavSeq(t)
        var shouldPush = recordHistory === undefined ? true : recordHistory
        var histState = { history: t.history, historyIdx: t.historyIdx, historyMeta: t.historyMeta }
        if (shouldPush && t.history.length > 0 && t.history[t.historyIdx] !== Logic.INTERNAL_HOME_URL) {
            histState = Logic.pushTabHistory(t, Logic.INTERNAL_HOME_URL, "Favorites", "")
        }
        patchTabById(t.id, {
            navSeq: homeSeq,
            url: "",
            siteBase: "",
            host: "",
            kind: "",
            internalPage: "",
            path: "/",
            title: "",
            loading: false,
            loadProgress: 0,
            verified: false,
            onChainVerified: false,
            staleVersion: null,
            skippedUnverifiedCount: 0,
            staticDoc: null,
            pdfState: null,
            fallbackCardState: null,
            pageData: null,
            siteInfo: null,
            lezChunkInfo: null,
            notFoundState: null,
            storageError: null,
            noSiteState: null,
            readingMode: false,
            rawHtml: "",
            stylesheetsMap: null,
            history: histState.history,
            historyIdx: histState.historyIdx,
            historyMeta: histState.historyMeta,
        })
        urlInput = ""
        pendingDownload = null
        filesDrawerOpen = false
        verifiedDrawerOpen = false
        badgeExpanded = false
        badgeShrinkTimer.stop()
    }

    function goHome() {
        if (activeTab && askBeforeLeavingGame(activeTab.id, goHome)) return
        showHomeInActiveTab(true)
    }

    // Round 3 Finding 6: Home/History bump the tab's navSeq; when this tab owns the active
    // navigation, everything in flight for it (resolve, downloads, renders, bg update) is dropped.
    function beginInternalPageNavSeq(t) {
        var nextSeq = Number(t.navSeq || 0) + 1
        if (activeNavTabId === t.id) {
            resolveRetryTimer.stop()
            pendingResolve = null
            resetActiveNavigationState()
            closePageGame(t.id)
            activeNavSeq = nextSeq
        }
        return nextSeq
    }

    // History and Map are pages of the browser itself, shown in the current tab
    function showInternalPageInActiveTab(page, recordHistory) {
        var pageUrl = page === "map" ? Logic.INTERNAL_MAP_URL : Logic.INTERNAL_HISTORY_URL
        var pageTitle = page === "map" ? "Map" : "History"
        closeGameOn(activeTab ? activeTab.id : null)
        closeAllPopups()
        historyClearConfirm = false
        settingsOpen = false
        publishOpen = false
        downloadsDrawerOpen = false
        if (!activeTab) {
            openNewTab("", false)
        }
        var t = activeTab
        // Security (Round 3 Finding 6): History starts a new navigation sequence for this tab.
        var histSeq = beginInternalPageNavSeq(t)
        var shouldPush = recordHistory === undefined ? true : recordHistory
        var histState = { history: t.history, historyIdx: t.historyIdx, historyMeta: t.historyMeta }
        if (shouldPush) {
            var baseTab = t
            if (t.history.length === 0 && t.url === "" && !t.internalPage) {
                var seededHome = Logic.pushTabHistory(t, Logic.INTERNAL_HOME_URL, "Favorites", "")
                baseTab = Object.assign({}, t, seededHome)
            }
            histState = Logic.pushTabHistory(baseTab, pageUrl, pageTitle, "")
        }
        patchTabById(t.id, {
            navSeq: histSeq,
            url: "",
            siteBase: "",
            host: "",
            kind: "internal",
            internalPage: page,
            path: "/",
            title: pageTitle,
            loading: false,
            loadProgress: 0,
            verified: false,
            onChainVerified: false,
            staleVersion: null,
            skippedUnverifiedCount: 0,
            staticDoc: null,
            pdfState: null,
            fallbackCardState: null,
            pageData: null,
            siteInfo: null,
            lezChunkInfo: null,
            notFoundState: null,
            storageError: null,
            noSiteState: null,
            readingMode: false,
            rawHtml: "",
            stylesheetsMap: null,
            history: histState.history,
            historyIdx: histState.historyIdx,
            historyMeta: histState.historyMeta,
        })
        urlInput = ""
        pendingDownload = null
        filesDrawerOpen = false
        verifiedDrawerOpen = false
        badgeExpanded = false
        badgeShrinkTimer.stop()
    }

    function showHistoryPageInActiveTab(recordHistory) { showInternalPageInActiveTab("history", recordHistory) }

    // ── The Map tab: Logos Map's own screen (qml/map, copied from logos-map by its tools/for-browser.sh: change it
    // there, not here). One screen for every tab, made the first time it is opened, shown only while its tab is in
    // front (it asks LEZ every 30 s only while it is visible). It needs logos_map_core 0.1.19 or later.
    property string mapCore: ""          // "", "checking", "ok", "old", "missing"
    property var mapPending: null        // {name, at} to show once the screen is ready
    function openMapTab(params) {
        var ask = Logic.mapAsk(params)
        if (ask) mapPending = ask
        var i = Logic.mapTabIndex(tabs)
        if (i >= 0) {
            if (i !== activeTabIndex) selectTab(i)
        } else {
            // keep the page you were on: the map gets its own tab, unless this one is a blank new tab
            if (activeTab && (activeTab.url !== "" || activeTab.kind === "internal" || activeTab.loading || !!activeTab.noSiteState))
                openNewTab("", false)
            showInternalPageInActiveTab("map", true)
        }
        checkMapCore()
    }
    function checkMapCore() {
        if (mapCore === "ok") { startMapScreen(); return }
        if (mapCore === "checking") return
        mapCore = "checking"
        callMap("version", [], function(v) {
            mapCore = Logic.mapCoreState(v)
            if (mapCore === "ok") startMapScreen()
        }, function(e) { mapCore = "missing" }, 20000)
    }
    function startMapScreen() {
        if (!mapLoader.item && mapLoader.status !== Loader.Loading) mapLoader.setSource("map/MapScreen.qml", { embedded: true })
        else giveMapPending()
    }
    function giveMapPending() {
        if (!mapPending || !mapLoader.item) return
        var ask = mapPending
        mapPending = null
        mapLoader.item.show(ask)
    }
    // a page the map wants (a name's site, a link in a comment): in its own tab, so the map stays where it was
    function openFromMap(url) {
        var clean = String(url || "").trim()
        if (clean.indexOf("lns://") !== 0) return
        var bare = function(u) { return String(u || "").replace(/\/+$/, "") }
        for (var i = 0; i < tabs.length; i++) if (tabs[i] && tabs[i].kind !== "internal" && bare(tabs[i].url) === bare(clean)) { selectTab(i); return }
        openNewTab(clean, false)
    }

    function openHistoryPage() {
        if (activeTab && askBeforeLeavingGame(activeTab.id, openHistoryPage)) return
        showHistoryPageInActiveTab(true)
    }

    // A game file opened as a page plays in the built-in game player over the page area; this closes it.
    function closeGameTest() {
        gameTestOpen = false
        urlInput = (activeTab && activeTab.kind !== "internal") ? activeTab.url : ""
        Qt.callLater(focusActiveViewport)
    }

    // Games opened as pages (the hook in the verified-bytes handler).
    /** -1 when bytes are not an HPK1 game file, else its header flags (0 pack, 1 art file, 2 level file). */
    function gameFileKind(bytes) {
        if (!bytes || bytes.length < 16 || bytes[0] !== 0x48 || bytes[1] !== 0x50 || bytes[2] !== 0x4B || bytes[3] !== 0x31) return -1
        return (bytes[12] | (bytes[13] << 8) | (bytes[14] << 16) | (bytes[15] << 24)) >>> 0
    }
    function gameCardReason(kind) {
        if (kind === 2) return "This is one level of a game. Open the game's own address to play it."
        if (kind === 4) return "This is part of a game's art. Open the game's own address to play it."
        if (kind === 1) return "A game. Play opens it in the built-in player; its levels are fetched from this site as you reach them."
        if (kind === 0) return "A game. Play opens it in the built-in player."
        return "A game file this browser does not know (header flags " + kind + ")."
    }
    function openGamePage(dl, bytes, sha, source, meta, siteInfoObj, kind) {
        var rawName = Logic.sanitizeFilenameDisplay(dl.filename || "")
        var nameCheck = rawName ? Logic.validateSaveFilename(rawName) : { ok: false }
        var name = nameCheck.ok ? nameCheck.filename : ("game-" + dl.cid.slice(0, 12) + ".hpk")
        var current = dl.tabId === root.activeNavTabId && dl.navSeq === root.activeNavSeq
        // a split game finds its levels and art through the site listing it came from; opened by its own CID it has
        // none, so it cannot play (no doomed player, the card says what to do)
        var unlisted = kind === 1 && current && !activeManifest && !activeRootList
        var playable = kind === 0 || (kind === 1 && !unlisted)
        var folderTitle = Logic.sanitizeDisplayText(String(dl.folderTitle || ""), 200)
        var claimFrom = gameClaimSource(dl)
        attachFallbackCardPage(dl.tabId, dl.navSeq, {
            cid: dl.cid, sha256: sha, filename: name, mime: "application/octet-stream",
            source: source, path: dl.path || "/", size: bytes.length,
            reason: unlisted ? "A game, opened by its own CID: its levels and art can't be found from here. Open the game's own address to play it." : gameCardReason(kind),
            title: folderTitle, game: { kind: kind, playable: playable, claimable: playable && kind === 1 && claimFrom.root !== "" },
        }, Object.assign({}, meta, { title: folderTitle || name }), siteInfoObj)
        if (!playable || !current) return
        // pinned now: levels and art resolve against the listing this page came from, never a newer one
        var gameCtx = { tabId: dl.tabId, navSeq: dl.navSeq, path: dl.path || "/", rootList: activeRootList, manifest: activeManifest }
        var spec = {
            tabId: dl.tabId, navSeq: dl.navSeq,
            split: kind === 1,
            bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), // downloads arrive as plain arrays
            title: name + " · " + (kind === 1 ? "levels fetched by name" : "one file"),
            loader: kind === 1 ? gameLevelLoaderFor(gameCtx) : null,
            artLoader: kind === 1 ? gameArtLoaderFor(gameCtx) : null, // split v3: art/<sha16>.hpk bundles
            root: kind === 1 ? claimFrom.root : "",
            name: kind === 1 ? claimFrom.name : "",
            displayTitle: folderTitle, // "": the tab takes the game's own name (META) once it loads
        }
        // one player for all tabs: a run under way behind another tab is not ended by a second game (quorum r2); this
        // tab shows the game's card, which says so, and its Play is the person's choice to end that run
        var other = gameTestLoader.item
        if (gameTestOpen && gamePage && gamePage.tabId !== dl.tabId && other && typeof other.runAtStake === "function" && other.runAtStake()) {
            heldGame = spec
            return
        }
        showGamePlayer(spec)
    }
    /** The card's line while a run in another tab would be ended by this card's Play. */
    function heldGameWarning(t) {
        if (!t || !heldGame || heldGame.tabId !== t.id || heldGame.navSeq !== t.navSeq) return ""
        if (!gameTestOpen || !gamePage || gamePage.tabId === t.id) return ""
        return "Another tab's game is paused in the middle of a run. Play here ends that run."
    }
    /** With no # title for the page, the tab, Favorites and History take the game's own name once the player has read it. */
    function gameTitleFromPlayer(item) {
        var gp = gamePage
        if (!gp || gameTestRoute !== "page" || !item || !item.loaded || gp.displayTitle) return
        var name = Logic.sanitizeDisplayText(String(item.gameTitle() || ""), 200)
        if (!name) return
        var idx = findTabIndexById(gp.tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (t.navSeq !== gp.navSeq || !t.fallbackCardState || t.title === name) return
        patchTabById(t.id, { title: name, historyMeta: Logic.updateTabHistoryMeta(t, name, t.kind === "lns" ? t.host : "") })
        if (t.url) recordVisitedPage({ url: t.url, title: name, name: t.host || "", visited_at: Math.floor(Date.now() / 1000) })
    }
    /**
     * The game card's Play button: the game this card opened plays again (same pinned files) if it is still this
     * tab's page; otherwise the address loads again, which opens it. The button says "Opening…" at once.
     */
    property bool gamePlayOpening: false
    function playGameCard() {
        var t = activeTab
        if (!t || !t.fallbackCardState || !t.fallbackCardState.game || !t.fallbackCardState.game.playable || gamePlayOpening) return false
        gamePlayOpening = true
        gamePlayOpeningTimer.restart()
        var gp = gamePage
        if (gp && gp.tabId === t.id && gp.navSeq === t.navSeq && gp.bytes) {
            showGamePlayer(gp)
            gamePlayOpening = false
            return true
        }
        var held = heldGame
        if (held && held.tabId === t.id && held.navSeq === t.navSeq) { // arrived behind another tab's run: Play opens it now
            heldGame = null
            showGamePlayer(held)
            gamePlayOpening = false
            return true
        }
        problem = ""
        navigateInActiveTab(t.url, false)
        return true
    }
    onGameTestOpenChanged: { if (gameTestOpen) gamePlayOpening = false; else gameOffTab = false }
    /**
     * What a Finisher claim names (docs/GAME-REPLAY.md): the CID of the lns-links/1 root list the game was opened from,
     * and the LNS name of the tab. No CID ("" = no claim) for a manifest site or a root list that is the name's
     * on-chain page: startBasecampDownload then fills rootCid with the file's own CID, or the manifest's.
     */
    function gameClaimSource(dl) {
        var rootCid = (dl.fromLinks && activeRootList && dl.rootCid && dl.rootCid !== dl.cid) ? String(dl.rootCid) : ""
        var t = null
        for (var i = 0; i < tabs.length; i++) if (tabs[i].id === dl.tabId) { t = tabs[i]; break }
        var name = (t && t.kind === "lns" && Logic.isValidName(String(t.host || ""))) ? String(t.host) : ""
        return { root: rootCid, name: name }
    }
    /** A game opened as a page belongs to its navigation: a new one (reload, back, Home, a newer verified
     *  version) closes it, so a step never waits for a level whose fetch that navigation dropped. */
    /** A run (or an unclaimed win) in the game over tab `tabId` would be lost: the player asks first (its Leave
     *  dialog), and LEAVE runs `then`. Back, Forward, Reload, Home, History, an address or link, and a tab's x all
     *  ask (quorum r2: only the game's own x did). False: nothing at stake, go on. */
    function askBeforeLeavingGame(tabId, then) {
        var p = gameTestLoader.item
        if (!gameTestOpen || !p || !gamePage || gameTestRoute !== "page" || gamePage.tabId !== tabId) return false
        if (typeof p.runAtStake !== "function" || !p.runAtStake()) return false
        if (gameOffTab) { var i = findTabIndexById(tabId); if (i !== -1) selectTab(i) }
        pendingGameLeave = then
        p.askLeave()
        return true
    }
    /** The tab x and Ctrl+W: a running game in that tab asks first. */
    function closeTabByUser(index) {
        var t = tabs[index]
        if (t && askBeforeLeavingGame(t.id, function() { var i = findTabIndexById(t.id); if (i !== -1) closeTabAt(i) })) return
        closeTabAt(index)
    }
    function closePageGame(tabId) {
        if (gameTestOpen && gameTestRoute === "page" && (tabId === undefined || !gamePage || gamePage.tabId === tabId)) gameTestOpen = false
    }
    /** A navigation in tab `tabId` (null: unknown) closes the game only if it plays over that tab: a game kept behind
     *  another tab (gameOffTab) stays. */
    function closeGameOn(tabId) {
        if (!gameTestOpen) return
        if (tabId !== null && tabId !== undefined && gamePage && gameTestRoute === "page" && gamePage.tabId !== tabId) return
        gameTestOpen = false
    }
    /** The game plays over its own tab. Another tab in front: kept, paused (as when Basecamp goes to the back) and
     *  hidden; its tab in front again: shown, still paused. Its tab closed: it closes. */
    function closeGameOffItsTab() {
        if (!gameTestOpen || !gamePage) return
        if (findTabIndexById(gamePage.tabId) === -1) { gameTestOpen = false; return }
        var off = !activeTab || activeTab.id !== gamePage.tabId
        if (off === gameOffTab) return
        if (off && gameTestLoader.item) gameTestLoader.item.hostPause()
        gameOffTab = off
        Qt.callLater(focusActiveViewport)
    }
    function showGamePlayer(spec) {
        closeAllPopups()
        var s = Object.assign({}, spec)
        if (s.tabId === undefined || s.tabId === null) s.tabId = activeTab ? activeTab.id : -1 // the tab it plays over
        if (heldGame && heldGame.tabId === s.tabId) heldGame = null
        gamePage = s
        gameTestRoute = "page"
        gameTestOpen = false // a new game replaces an open one
        gameTestOpen = true
    }
    /**
     * Level loader for a split game opened as a page: levels/<key>.hpk next to the art file, resolved in
     * the listing pinned when the game opened, fetched like a page's images (same verified download,
     * same private/direct route rules), checked against the listing's SHA-256. done(bytes) or done("why").
     */
    function gameLevelLoaderFor(ctx) {
        return function(key, done) {
            var k = String(key)
            if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(k)) { done("not a level key"); return }
            fetchGameFile(ctx, "levels/" + k + ".hpk", "game_level", "game-level:" + k, done)
        }
    }
    /**
     * Art loader for a split v3 game opened as a page: function(sha256, done) fetches art/<first 16 hex>.hpk
     * next to the game file, the same way as a level (pinned listing, verified download, the listing's SHA-256);
     * the player then checks the bundle's bytes against the full sha256 its game file lists.
     */
    function gameArtLoaderFor(ctx) {
        return function(sha, done) {
            var h = String(sha)
            if (!/^[0-9a-f]{64}$/.test(h)) { done("not a bundle hash"); return }
            fetchGameFile(ctx, "art/" + h.slice(0, 16) + ".hpk", "game_art", "game-art:" + h.slice(0, 16), done)
        }
    }
    function fetchGameFile(ctx, relName, kind, taskKey, done) {
        // the game's own page, also while another tab is in front (navLive): its tab navigating closes the game
        var live = (ctx.tabId === root.activeNavTabId && ctx.navSeq === root.activeNavSeq)
            || navLive({ game: true, tabId: ctx.tabId, navSeq: ctx.navSeq })
        if (!live) { done("the page has changed"); return }
        // answered once; a navigation in another tab drops the downloads in flight (resetActiveNavigationState), so
        // it answers these with a failure and the player fetches the file again when it is needed
        var fid = ++gameFetchSeq, answered = false
        var finish = function(r) { if (answered) return; answered = true; delete gameFetches[fid]; done(r) }
        gameFetches[fid] = finish
        var rel = Logic.resolveRelativeSitePath(relName, ctx.path)
        if (!rel) { finish("no path for " + relName); return }
        var task = {
            kind: kind, key: taskKey, srcCid: "", srcPath: rel, tabId: ctx.tabId, navSeq: ctx.navSeq, game: true,
            onBytes: function(b) { finish(b) },
            onFail: function(why) { finish(why) }
        }
        if (ctx.manifest && ctx.manifest.files) {
            var e = Logic.safeMapGet(ctx.manifest.files, rel)
            if (!e || !e.cid) { finish(rel + " is not in this site's manifest"); return }
            if (!Logic.isEntryPinOk(e.cid, e.sha256)) { finish(rel + " has no pinned SHA-256 hash"); return }
            startAssetCidDownload(task, e.cid, e.sha256 || "")
            return
        }
        if (ctx.rootList) {
            var norm = Logic.normalizePath(rel)
            if (!norm.ok) { finish("no path for " + relName); return }
            task.segments = norm.segments
            task.trailingSlash = false
            task.stepIndex = 0
            task.depth = 0
            stepAssetResolveTask(task, ctx.rootList)
            return
        }
        finish("this game was opened without its site listing, so its files cannot be found")
    }

    function navigateInActiveTab(rawUrl, recordHistory) {
        var asked = rawUrl // as given: LEAVE runs this navigation again
        closeAllPopups()
        historyClearConfirm = false
        if (activeTab === null) {
            openNewTab(rawUrl, false)
            return
        }
        var shouldPush = recordHistory === undefined ? true : recordHistory
        rawUrl = Logic.addressInput(rawUrl)
        var parsed = Logic.parseUrl(rawUrl)
        if (!parsed.ok) {
            problem = parsed.error // a refused address: the page and its running game stay
            return
        }
        var t = activeTab
        if (askBeforeLeavingGame(t.id, function() { navigateInActiveTab(asked, recordHistory) })) return
        closeGameOn(t.id) // the navigation really starts: it closes this tab's game (one kept behind another tab stays)
        var nextSeq = t.navSeq + 1
        var initialTitle = parsed.kind === "lns" ? parsed.name : Logic.shortHash(parsed.cid, 10, 6)
        var initialName = parsed.kind === "lns" ? parsed.name : ""
        var histState = shouldPush
            ? Logic.pushTabHistory(t, parsed.canonical, initialTitle, initialName)
            : { history: t.history, historyIdx: t.historyIdx, historyMeta: t.historyMeta }

        problem = ""
        notice = ""
        pendingExternalUrl = ""
        pendingDownload = null
        settingsOpen = false
        publishOpen = false
        downloadsDrawerOpen = false
        badgeExpanded = false
        badgeShrinkTimer.stop()
        urlInput = parsed.canonical

        var updated = Logic.beginTabNavigationState(t, parsed, nextSeq, histState)
        replaceTabAt(activeTabIndex, updated)
        loadNativeStaticNavigation(updated.id, nextSeq, parsed)
    }

    function jumpToTabHistoryIndex(targetIdx) {
        closeAllPopups()
        if (!activeTab) return
        var hist = Logic.toArray(activeTab.history)
        if (targetIdx < 0 || targetIdx >= hist.length || targetIdx === activeTab.historyIdx) return
        if (askBeforeLeavingGame(activeTab.id, function() { jumpToTabHistoryIndex(targetIdx) })) return // before historyIdx moves
        var target = hist[targetIdx]
        patchTabById(activeTab.id, { historyIdx: targetIdx })
        if (target === Logic.INTERNAL_HISTORY_URL) {
            showHistoryPageInActiveTab(false)
            return
        }
        if (target === Logic.INTERNAL_HOME_URL) {
            showHomeInActiveTab(false)
            return
        }
        if (target === Logic.INTERNAL_MAP_URL) {
            showInternalPageInActiveTab("map", false)
            checkMapCore()
            return
        }
        navigateInActiveTab(target, false)
    }

    function goBack() {
        if (!Logic.canTabGoBack(activeTab)) return
        jumpToTabHistoryIndex(activeTab.historyIdx - 1)
    }

    function goForward() {
        if (!Logic.canTabGoForward(activeTab)) return
        jumpToTabHistoryIndex(activeTab.historyIdx + 1)
    }

    function reloadOrStop() {
        if (!activeTab) return
        if (activeTab.loading) {
            resolveRetryTimer.stop()
            pendingResolve = null
            resetActiveNavigationState()
            badgeExpanded = false
            badgeShrinkTimer.stop()
            // Stop starts a new navigation sequence, as Home does: a late answer for the stopped load (a page,
            // a game file that would open the player) is dropped.
            var stopSeq = beginInternalPageNavSeq(activeTab)
            replaceTabAt(activeTabIndex, Object.assign({}, Logic.stopTabLoadingState(activeTab), { navSeq: stopSeq }))
            return
        }
        if (activeTab.url !== "") {
            navigateInActiveTab(activeTab.url, false) // a running game asks first (askBeforeLeavingGame)
        }
    }

    function setZoom(pct) {
        if (!activeTab) return
        var clamped = Logic.clampZoomPercent(pct)
        patchTabById(activeTab.id, { zoomPercent: clamped })
    }

    function toggleReadingMode() {
        if (!activeTabCanRead || !activeTab) return
        closeAllPopups()
        var next = !activeTab.readingMode
        patchTabById(activeTab.id, { readingMode: next })
        Qt.callLater(focusActiveViewport)
    }

    function updateReadingSettings(nextSettings) {
        var norm = Logic.normalizeReadingSettings(nextSettings)
        readingSettings = norm
        if (bridgeReady) {
            callCore("lns_browser_core", "browser_state_set", [JSON.stringify({ reading_view: Logic.serializeReadingSettingsForCore(norm) })], function() {}, function() {}, 5000)
        }
    }

    function stepReadingFontSize(delta) {
        var cur = Logic.normalizeReadingSettings(readingSettings)
        updateReadingSettings(Object.assign({}, cur, { fontSize: Logic.clampReadingFontSize(cur.fontSize + delta) }))
    }

    function resetReadingFontSize() {
        var cur = Logic.normalizeReadingSettings(readingSettings)
        updateReadingSettings(Object.assign({}, cur, { fontSize: Logic.DEFAULT_READING_SETTINGS.fontSize }))
    }

    function runFind() {
        var q = findQuery.trim()
        // a game, a file card, a PDF or a new tab: say so plainly instead of nothing
        var noText = Logic.findStatusWithoutText(activeTab, q, gameTestOpen && !gameOffTab && gameTestRoute === "page")
        if (noText !== null) {
            findStatus = noText
            return
        }
        var count = activeTabReadingMode
            ? Logic.countReadingBlocksMatches(Logic.buildReadingBlocks(activeTab.staticDoc, {}), q)
            : Logic.countStaticTreeMatches(activeTab.staticDoc, q)
        findStatus = count + (count === 1 ? " match" : " matches")
    }

    function toggleCurrentBookmark() {
        if (!activeTab || !activeTab.url) return
        toggleBookmarkEntry({
            url: activeTab.url,
            title: activeTab.title || activeTab.host || activeTab.url,
            name: activeTab.host || ""
        })
    }

    function handleStaticLinkActivated(rawHref) {
        var s = String(rawHref || "").trim()
        if (!s) return
        // https://<name>.lnsweb.online/... (or .nameswallet.app) is an LNS site: open it here as lns://<name>/...
        var gw = Logic.gatewayLinkToLns(s)
        if (gw) {
            navigateInActiveTab(gw, true)
            return
        }
        if (Logic.isExternalHttpsUrl(s)) {
            pendingExternalUrl = s
            return
        }
        var dls = activeTabDownloads
        for (var i = 0; i < dls.length; i++) {
            if (dls[i] && dls[i].href === s && (dls[i].cid || dls[i].path)) {
                requestNativeDownload(dls[i])
                return
            }
        }
        navigateInActiveTab(s, true)
    }

    // Security (Finding 13): Downloads always show a one-click confirmation banner displaying
    // the real validated filename, CID, source, and pinned SHA-256 before writing to ~/Downloads.
    function requestNativeDownload(item) {
        if (!item) return
        var cid = String(item.cid || "")
        var relPath = String(item.path || "")
        var pinnedSha = String(item.sha256 || Logic.findPinnedSha256(cid, relPath, activeTab ? activeTab.pageData : null) || "")

        if (!cid && relPath && activeRootList) {
            var resolved = Logic.resolveLinksSync(activeRootList, relPath, function(dirCid, dirSha) {
                var hit = Logic.getCachedLinksEntry(linksCache, dirCid, dirSha || "")
                return hit.hit ? { ok: true, list: hit.list, sha256: hit.sha256 } : { ok: false, error: "folder not cached" }
            }, linksCache)
            if (resolved.ok && resolved.foldersVerified && resolved.entry) {
                cid = resolved.entry.cid
                pinnedSha = resolved.entry.sha256 || pinnedSha
            }
        } else if (!cid && relPath && activeManifest && activeManifest.files) {
            var mEnt = activeManifest.files[relPath]
            if (mEnt && mEnt.cid) {
                cid = mEnt.cid
                pinnedSha = mEnt.sha256 || pinnedSha
            }
        }

        var prep = Logic.prepareDownloadConfirmation(item, downloadsDir, cid, pinnedSha)
        if (!prep.ok) {
            problem = prep.error
            return
        }
        problem = ""
        pendingDownload = prep
    }

    function confirmPendingDownload() {
        var req = pendingDownload
        if (!req) return
        pendingDownload = null
        var isLez = req.source === "LEZ" || Boolean(Logic.lezChunkHashFromCid(req.cid))
        downloadBanner = {
            cid: req.cid || "",
            relPath: req.relPath,
            filename: req.filename,
            pinnedSha256: req.sha256,
            source: isLez ? "LEZ" : "Logos Storage",
            path: req.path,
            status: "Downloading...",
            message: isLez
                ? ("Fetching & verifying " + req.filename + " on LEZ (lez-chunk)...")
                : ("Fetching & verifying " + req.filename + " through LNS Browser Core..."),
            active: true,
            verified: false,
            failed: false,
        }
        startCoreDownload(req.cid, req.sha256, req.relPath, req.filename, function(info) {
            if (info && info.done) {
                var fromLabel = (info.source === "LEZ" || isLez) ? " from LEZ" : ""
                onNativeDownloadFinished(true, info.filename || req.filename, info.path || req.path, !!info.verified, "Saved & verified " + (info.filename || req.filename) + fromLabel + " to " + (info.path || "~/Downloads"))
            } else if (info) {
                downloadBanner = Object.assign({}, downloadBanner, {
                    path: info.path || req.path,
                    message: "Saving " + (info.filename || req.filename) + " to " + (info.path || "~/Downloads") + "...",
                })
            }
        }, function(errMsg) {
            onNativeDownloadFinished(false, req.filename, "", false, String(errMsg || "Download failed"))
        })
    }

    function onNativeDownloadFinished(ok, filename, path, verified, message) {
        var finalName = Logic.sanitizeFilenameDisplay(filename || (downloadBanner ? downloadBanner.filename : "") || "download")
        var finalStatus = ok ? (verified ? "Saved & verified ✓" : "Failed") : "Failed"
        var finalMessage = message || (ok ? ("Saved " + finalName) : "Download failed")
        var rec = [{
            filename: finalName,
            path: path || (downloadBanner ? downloadBanner.path : ""),
            status: finalStatus,
            verified: !!verified,
            failed: !ok || !verified,
            timeLabel: Logic.formatHistoryTime(Math.floor(Date.now() / 1000)),
        }].concat(recentDownloads).slice(0, 20)
        recentDownloads = rec
        if (!downloadBanner) return
        downloadBanner = Object.assign({}, downloadBanner, {
            filename: finalName,
            path: path || downloadBanner.path,
            status: finalStatus,
            message: finalMessage,
            active: false,
            verified: !!verified,
            failed: !ok || !verified,
        })
    }

    // ── Dispatch Helpers (Native Static Profile Tab) ─────────────────────
    function dispatchStorageError(tabId, navSeq, cid, path, message, extra) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        if (navSeq !== -1 && tabs[idx].navSeq !== navSeq) return
        if (Logic.isTransientBusyNotice(notice)) notice = ""
        if (idx === activeTabIndex) {
            badgeExpanded = false
            badgeShrinkTimer.stop()
        }
        var ex = extra && typeof extra === "object" ? extra : null
        var msg = String(message || "").trim()
        if (ex && ex.isLezChunk) {
            var prefix = "This file failed its check on LEZ"
            msg = msg.indexOf(prefix) === 0 ? msg : (msg ? (prefix + ": " + msg) : prefix)
        }
        replaceTabAt(idx, Logic.errorTabState(tabs[idx], cid, path, msg, ex))
    }

    // "No such page": the button never reloads the page that was not found (the site's root): it goes back instead.
    readonly property var notFoundBackTarget: Logic.notFoundBackTarget(activeTab ? activeTab.notFoundState : null, activeTab ? activeTab.url : "", Logic.canTabGoBack(activeTab))
    function notFoundBack() {
        if (!activeTab || !activeTab.notFoundState) return false
        var target = notFoundBackTarget
        if (target.action === "back") goBack()
        else if (target.action === "home") goHome()
        else navigateInActiveTab(activeTab.notFoundState.siteBase + "/", true)
        return true
    }

    function dispatchNotFound(tabId, navSeq, requestedPath, siteBase, singlePage) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        if (navSeq !== -1 && tabs[idx].navSeq !== navSeq) return
        if (Logic.isTransientBusyNotice(notice)) notice = ""
        if (idx === activeTabIndex) {
            badgeExpanded = false
            badgeShrinkTimer.stop()
        }
        replaceTabAt(idx, Logic.notFoundTabState(tabs[idx], requestedPath, siteBase, singlePage))
    }

    function dispatchNoSite(tabId, navSeq, nameOrInfo) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        if (navSeq !== -1 && tabs[idx].navSeq !== navSeq) return
        if (Logic.isTransientBusyNotice(notice)) notice = ""
        readerSiteInfo = null
        if (idx === activeTabIndex) {
            badgeExpanded = false
            badgeShrinkTimer.stop()
        }
        replaceTabAt(idx, Logic.noSiteTabState(tabs[idx], nameOrInfo))
    }

    function noteSkippedUnverifiedAsset(tabId, navSeq) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        patchTabById(tabId, { skippedUnverifiedCount: (t.skippedUnverifiedCount || 0) + 1 })
    }

    function attachNativeStaticPage(tabId, navSeq, docObj, meta, siteInfoObj) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        // Security (Round 3 Findings 2 & 6): never attach to another navigation, to the Home/History
        // page, or a cached older version over the verified current one.
        if (!Logic.canAttachPageToTab(t, navSeq, meta)) return
        var isStale = !!(meta && meta.staleVersion)
        var effectiveImageMap = (meta && meta.imageDataMap) ? meta.imageDataMap : t.imageDataMap
        var patchedDoc = Logic.patchStaticDocAssets(docObj, effectiveImageMap, t.fontUrlMap)
        patchedDoc = Logic.enrichStaticDocMediaSizes(patchedDoc, activeManifest)
        if (patchedDoc && (patchedDoc.is_pdf_host || Logic.toArray(patchedDoc.pdfs).length > 0)) {
            var resolveSitePdf = function(pdfPath) {
                if (activeRootList) {
                    var step = Logic.resolveLinksSync(activeRootList, pdfPath, function(dirCid, dirSha) {
                        var hit = Logic.getCachedLinksEntry(linksCache, dirCid, dirSha || "")
                        return hit.hit ? { ok: true, list: hit.list, sha256: hit.sha256 } : { ok: false, error: "folder not cached" }
                    }, linksCache)
                    if (step.ok && step.foldersVerified && step.entry && Logic.isEntryPinOk(step.entry.cid, step.entry.sha256)) {
                        return {
                            cid: step.entry.cid,
                            sha256: step.entry.sha256 || "",
                            filename: step.entry.name || "",
                            size: Number(step.entry.size || 0),
                            source: Logic.lezChunkHashFromCid(step.entry.cid) ? "LEZ" : "Logos Storage",
                        }
                    }
                    return null
                }
                if (activeManifest && activeManifest.files) {
                    var normRes = Logic.normalizePath(pdfPath)
                    var normP = normRes && normRes.ok ? normRes.path : ""
                    var mEnt = normP ? activeManifest.files[normP] : null
                    if (mEnt && mEnt.cid && Logic.isEntryPinOk(mEnt.cid, mEnt.sha256)) {
                        return {
                            cid: mEnt.cid,
                            sha256: mEnt.sha256 || "",
                            filename: normP.slice(normP.lastIndexOf("/") + 1),
                            size: Number(mEnt.size || 0),
                            source: Logic.lezChunkHashFromCid(mEnt.cid) ? "LEZ" : "Logos Storage",
                        }
                    }
                    return null
                }
                if (meta && meta.fromHttpCore) {
                    // HTTP core (`fetch_static_site`) already verified the PDF iframe against the
                    // site's links list / manifest and attached `src_cid` onto the node.
                    var filesArr = Logic.toArray(meta.files)
                    var targetRes = Logic.normalizePath(pdfPath)
                    var normTarget = targetRes && targetRes.ok ? targetRes.path : ""
                    for (var fi = 0; fi < filesArr.length; fi++) {
                        var fe = filesArr[fi]
                        var feRes = fe ? Logic.normalizePath(fe.path || "") : null
                        if (fe && feRes && feRes.ok && feRes.path === normTarget && fe.cid && Logic.isEntryPinOk(fe.cid, fe.sha256)) {
                            return {
                                cid: fe.cid,
                                sha256: fe.sha256 || "",
                                filename: normTarget.slice(normTarget.lastIndexOf("/") + 1),
                                size: Number(fe.size || 0),
                                source: Logic.lezChunkHashFromCid(fe.cid) ? "LEZ" : "Logos Storage",
                            }
                        }
                    }
                }
                return null
            }
            patchedDoc = Logic.filterStaticDocPdfIframes(patchedDoc, resolveSitePdf, (meta && meta.path) || t.path || "/")
        }
        var inlineSvgWork = Logic.countStaticTreeSvgWork(patchedDoc ? patchedDoc.root : null)
        var nextBudget = t.assetBudget || Logic.createPageAssetBudget(0, 0)
        if (nextBudget.svgOps < inlineSvgWork.ops) nextBudget.svgOps = inlineSvgWork.ops
        if (nextBudget.svgPathBytes < inlineSvgWork.pathBytes) nextBudget.svgPathBytes = inlineSvgWork.pathBytes
        Logic.seedInlineImagePixels(nextBudget, patchedDoc)
        var verified = !isStale && !!(meta && meta.verified)
        var onChainVerified = !isStale && !!(meta && meta.onChainVerified && meta.mode === "onchain-page")
        var skippedCount = Math.max(
            t.skippedUnverifiedCount || 0,
            Number((patchedDoc && patchedDoc.skipped_unverified) || (meta && meta.skippedUnverified) || 0)
        )
        // Security (Round 3 Finding 5): strip BiDi/control characters from every page title.
        var pageTitle = Logic.sanitizeDisplayText((patchedDoc && patchedDoc.title) ? patchedDoc.title : ((meta && meta.title) ? meta.title : ""), 200)
            || (t.host || t.url)
        var pdDownloads = (meta && meta.downloads && meta.downloads.length > 0)
            ? Logic.toArray(meta.downloads)
            : Logic.toArray(patchedDoc && patchedDoc.downloads)
        var pdCid = (meta && meta.cid) ? meta.cid : ""
        var pdRootCid = (meta && (meta.root_cid || meta.cid)) ? (meta.root_cid || meta.cid) : (t.rootCid || "")
        var pdMode = (meta && meta.mode) ? meta.mode : (t.mode || "single")
        var pdSource = (meta && meta.source) ? String(meta.source) : (
            (Logic.lezChunkHashFromCid(pdCid) || (meta && meta.lezChunkInfo)) ? "LEZ"
            : (pdMode === "onchain-page" ? "LEZ" : "Logos Storage")
        )
        var pd = {
            mode: pdMode,
            source: pdSource,
            cid: pdCid,
            root_cid: pdRootCid,
            sha256: (meta && meta.sha256) ? meta.sha256 : "",
            root_sha256: (meta && (meta.root_sha256 || meta.sha256)) ? (meta.root_sha256 || meta.sha256) : (t.rootSha256 || ""),
            verified: verified,
            files: Logic.toArray(meta && meta.files),
            downloads: pdDownloads,
        }
        var updatedMeta = Logic.updateTabHistoryMeta(t, pageTitle, t.kind === "lns" ? t.host : "")
        var updated = patchTabById(tabId, {
            loading: false,
            loadProgress: 100,
            staticDoc: patchedDoc,
            pdfState: null,
            fallbackCardState: null,
            pageData: pd,
            siteInfo: siteInfoObj || t.siteInfo,
            lezChunkInfo: (meta && meta.lezChunkInfo) ? meta.lezChunkInfo : null,
            title: pageTitle,
            mode: pd.mode,
            source: pd.source,
            rootCid: pd.root_cid,
            rootSha256: pd.root_sha256,
            verified: verified,
            onChainVerified: onChainVerified,
            staleVersion: isStale ? meta.staleVersion : null,
            skippedUnverifiedCount: skippedCount,
            rawHtml: (meta && meta.rawHtml !== undefined) ? meta.rawHtml : t.rawHtml,
            stylesheetsMap: (meta && meta.stylesheetsMap) ? meta.stylesheetsMap : t.stylesheetsMap,
            imageDataMap: effectiveImageMap,
            assetBudget: nextBudget,
            historyMeta: updatedMeta,
            notFoundState: null,
            storageError: null,
            noSiteState: null,
        })
        if (Logic.isTransientBusyNotice(notice)) {
            notice = ""
        }
        if (idx === activeTabIndex && verified && !isStale) {
            flashVerifiedBadge()
        } else if (idx === activeTabIndex && isStale) {
            badgeExpanded = false
            badgeShrinkTimer.stop()
        }
        if (!isStale && verified && t.kind === "lns" && pd.mode !== "onchain-page" && !Logic.lezChunkHashFromCid(pd.root_cid) && pd.root_cid && Logic.isValidSha256(pd.root_sha256)) {
            var siteRec = Logic.normalizeVerifiedSiteRecord({
                name: t.host,
                root_cid: pd.root_cid,
                root_sha256: pd.root_sha256,
                mode: pd.mode,
                site_type: (siteInfoObj && siteInfoObj.siteType) ? siteInfoObj.siteType : pd.mode,
                verified_at: Math.floor(Date.now() / 1000)
            })
            if (siteRec) {
                lastVerifiedSites = Logic.recordLastVerifiedSite(lastVerifiedSites, siteRec)
                if (bridgeReady) {
                    callCore("lns_browser_core", "browser_state_set", [JSON.stringify({ record_verified_site: siteRec })], function() {}, function() {}, 5000)
                }
            }
        }
        if (t.url) {
            recordVisitedPage({
                url: t.url,
                title: pageTitle || t.host || t.url,
                name: t.host || "",
                visited_at: Math.floor(Date.now() / 1000)
            })
        }
        if (updated) {
            queueStaticAssetsForTab(tabId, navSeq, patchedDoc)
        }
    }

    function attachNativePdfPage(tabId, navSeq, pdfInfo, meta, siteInfoObj) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!Logic.canAttachPageToTab(t, navSeq, meta)) return
        var rawCid = String((pdfInfo && pdfInfo.cid) || (meta && meta.cid) || "")
        var rawSha = String((pdfInfo && pdfInfo.sha256) || (meta && meta.sha256) || "").trim().toLowerCase()
        var rawName = Logic.sanitizeFilenameDisplay((pdfInfo && pdfInfo.filename) || (meta && meta.title) || "")
        var nameCheck = rawName ? Logic.validateSaveFilename(rawName) : { ok: false }
        var safeName = nameCheck.ok ? nameCheck.filename : ("document-" + rawCid.slice(0, 12) + ".pdf")
        var pdSource = String((pdfInfo && pdfInfo.source) || (meta && meta.source) || (Logic.lezChunkHashFromCid(rawCid) ? "LEZ" : "Logos Storage"))
        var pdMode = (meta && meta.mode) ? meta.mode : (t.mode || "single")
        var pdRootCid = (meta && (meta.root_cid || meta.cid)) ? (meta.root_cid || meta.cid) : (rawCid || t.rootCid || "")
        var pdRootSha = (meta && (meta.root_sha256 || meta.sha256)) ? (meta.root_sha256 || meta.sha256) : (rawSha || t.rootSha256 || "")
        var pdPath = String((pdfInfo && pdfInfo.path) || (meta && meta.path) || t.path || "/")
        var pdSize = Number((pdfInfo && pdfInfo.size) || 0)
        var verified = !!(meta && meta.verified !== false)
        var dlEntry = {
            href: "cid://" + rawCid,
            cid: rawCid,
            sha256: rawSha,
            path: pdPath,
            source: pdSource,
            filename: safeName,
            label: safeName,
        }
        var pd = {
            mode: pdMode,
            source: pdSource,
            cid: rawCid,
            root_cid: pdRootCid,
            sha256: rawSha,
            root_sha256: pdRootSha,
            verified: verified,
            files: Logic.toArray(meta && meta.files),
            downloads: [dlEntry],
        }
        var pdfObj = {
            cid: rawCid,
            sha256: rawSha,
            filename: safeName,
            title: safeName,
            source: pdSource,
            path: pdPath,
            size: pdSize,
            meta: Object.assign({}, meta || {}, {
                mode: pdMode,
                source: pdSource,
                title: safeName,
                cid: rawCid,
                root_cid: pdRootCid,
                sha256: rawSha,
                root_sha256: pdRootSha,
                verified: verified,
                path: pdPath,
                files: Logic.toArray(meta && meta.files),
                lezChunkInfo: (meta && meta.lezChunkInfo) ? meta.lezChunkInfo : null,
            }),
            siteInfo: siteInfoObj || t.siteInfo,
        }
        var updatedMeta = Logic.updateTabHistoryMeta(t, safeName, t.kind === "lns" ? t.host : "")
        patchTabById(tabId, {
            loading: false,
            loadProgress: 100,
            staticDoc: null,
            pdfState: pdfObj,
            fallbackCardState: null,
            pageData: pd,
            siteInfo: siteInfoObj || t.siteInfo,
            lezChunkInfo: (meta && meta.lezChunkInfo) ? meta.lezChunkInfo : null,
            title: safeName,
            mode: pd.mode,
            source: pd.source,
            rootCid: pd.root_cid,
            rootSha256: pd.root_sha256,
            verified: verified,
            onChainVerified: false,
            staleVersion: null,
            skippedUnverifiedCount: 0,
            rawHtml: "",
            historyMeta: updatedMeta,
            notFoundState: null,
            storageError: null,
            noSiteState: null,
        })
        if (Logic.isTransientBusyNotice(notice)) {
            notice = ""
        }
        if (idx === activeTabIndex && verified) {
            flashVerifiedBadge()
        }
        if (t.url) {
            recordVisitedPage({
                url: t.url,
                title: safeName || t.host || t.url,
                name: t.host || "",
                visited_at: Math.floor(Date.now() / 1000)
            })
        }
    }

    function requestSaveToShelf(source, title, done) {
        var cleanSource = String(source || "").trim()
        var cleanTitle = Logic.sanitizeDisplayText(String(title || ""), Logic.PARALLEL_SHELF_TITLE_MAX)
        // The inbox lives in this browser's own core (always running here); Parallel Shelf takes items
        // from it with lns_browser_core.shelf_inbox_take when it is open.
        callCore("lns_browser_core", "shelf_inbox_add", [cleanSource, cleanTitle], function(v) {
            if (done) done(Logic.interpretShelfQueueReply(true, v))
        }, function(err) {
            if (done) done(Logic.interpretShelfQueueReply(false, err))
        }, 8000)
    }

    function attachFallbackCardPage(tabId, navSeq, cardInfo, meta, siteInfoObj) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!Logic.canAttachPageToTab(t, navSeq, meta)) return
        var rawCid = String((cardInfo && cardInfo.cid) || (meta && meta.cid) || "")
        var rawSha = String((cardInfo && cardInfo.sha256) || (meta && meta.sha256) || "").trim().toLowerCase()
        var rawMime = String((cardInfo && cardInfo.mime) || "application/octet-stream").trim() || "application/octet-stream"
        var rawName = Logic.sanitizeFilenameDisplay((cardInfo && cardInfo.filename) || (meta && meta.title) || "")
        var nameCheck = rawName ? Logic.validateSaveFilename(rawName) : { ok: false }
        var safeName = nameCheck.ok ? nameCheck.filename : ("file-" + rawCid.slice(0, 12) + ".bin")
        var cardSource = String((cardInfo && cardInfo.source) || (meta && meta.source) || (Logic.lezChunkHashFromCid(rawCid) ? "LEZ" : "Logos Storage"))
        var cardMode = (meta && meta.mode) ? meta.mode : (t.mode || "single")
        var cardRootCid = (meta && (meta.root_cid || meta.cid)) ? (meta.root_cid || meta.cid) : (rawCid || t.rootCid || "")
        var cardRootSha = (meta && (meta.root_sha256 || meta.sha256)) ? (meta.root_sha256 || meta.sha256) : (rawSha || t.rootSha256 || "")
        var cardPath = String((cardInfo && cardInfo.path) || (meta && meta.path) || t.path || "/")
        var cardSize = Number((cardInfo && cardInfo.size) || 0)
        var cardReason = Logic.sanitizeDisplayText(String((cardInfo && cardInfo.reason) || ""), 200)
        // what Favorites and History call it: the site's # title (a game: its listing's title), else the file name
        var displayTitle = Logic.sanitizeDisplayText(String((cardInfo && cardInfo.title) || ""), 200) || safeName
        var verified = !!(meta && meta.verified !== false)
        var dlEntry = {
            href: "cid://" + rawCid,
            cid: rawCid,
            sha256: rawSha,
            path: cardPath,
            source: cardSource,
            filename: safeName,
            label: safeName,
        }
        var pd = {
            mode: cardMode,
            source: cardSource,
            cid: rawCid,
            root_cid: cardRootCid,
            sha256: rawSha,
            root_sha256: cardRootSha,
            verified: verified,
            files: Logic.toArray(meta && meta.files),
            downloads: [dlEntry],
        }
        var fbObj = {
            cid: rawCid,
            sha256: rawSha,
            filename: safeName,
            mime: rawMime,
            source: cardSource,
            path: cardPath,
            size: cardSize,
            reason: cardReason,
            title: displayTitle, // a game's card heading: its name, not "game.hpk"
            rootCid: cardRootCid,
            game: (cardInfo && cardInfo.game) ? { kind: Number(cardInfo.game.kind), playable: cardInfo.game.playable === true } : null,
            canSaveToShelf: Logic.isParallelShelfSupportedFile(safeName, rawMime),
            shelfBusy: false,
            shelfStatusText: "",
            shelfStatusError: false,
            shelfReqGen: 0,
        }
        var updatedMeta = Logic.updateTabHistoryMeta(t, displayTitle, t.kind === "lns" ? t.host : "")
        patchTabById(tabId, {
            loading: false,
            loadProgress: 100,
            staticDoc: null,
            pdfState: null,
            fallbackCardState: fbObj,
            pageData: pd,
            siteInfo: siteInfoObj || t.siteInfo,
            lezChunkInfo: (meta && meta.lezChunkInfo) ? meta.lezChunkInfo : null,
            title: displayTitle,
            mode: pd.mode,
            source: pd.source,
            rootCid: pd.root_cid,
            rootSha256: pd.root_sha256,
            verified: verified,
            onChainVerified: false,
            staleVersion: null,
            skippedUnverifiedCount: 0,
            rawHtml: "",
            historyMeta: updatedMeta,
            notFoundState: null,
            storageError: null,
            noSiteState: null,
        })
        if (Logic.isTransientBusyNotice(notice)) {
            notice = ""
        }
        if (idx === activeTabIndex) gamePlayOpening = false // a card arrived: Play is a button again
        if (idx === activeTabIndex && verified) {
            flashVerifiedBadge()
        }
        if (t.url) {
            recordVisitedPage({
                url: t.url,
                title: displayTitle || t.host || t.url,
                name: t.host || "",
                visited_at: Math.floor(Date.now() / 1000)
            })
        }
    }

    function saveFallbackCardToShelf(tabId, navSeq) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq || !t.fallbackCardState) return
        var fb = t.fallbackCardState
        if (!fb.canSaveToShelf || fb.shelfBusy) return
        var payload = Logic.buildShelfIncomingPayload({
            tabKind: t.kind || "",
            tabHost: t.host || "",
            cid: fb.cid || "",
            rootCid: fb.rootCid || t.rootCid || "",
            path: fb.path || t.path || "/",
            filename: fb.filename || "",
            embedded: false,
        })
        if (!payload.ok) {
            patchTabById(tabId, {
                fallbackCardState: Object.assign({}, fb, {
                    shelfBusy: false,
                    shelfStatusError: true,
                    shelfStatusText: payload.error,
                })
            })
            return
        }
        var nextGen = Number(fb.shelfReqGen || 0) + 1
        patchTabById(tabId, {
            fallbackCardState: Object.assign({}, fb, {
                shelfBusy: true,
                shelfStatusError: false,
                shelfStatusText: Logic.SHELF_SENDING_MSG,
                shelfReqGen: nextGen,
            })
        })
        requestSaveToShelf(payload.source, payload.title, function(res) {
            var curIdx = findTabIndexById(tabId)
            if (curIdx === -1) return
            var curTab = tabs[curIdx]
            if (!curTab || curTab.navSeq !== navSeq || !curTab.fallbackCardState) return
            if (Number(curTab.fallbackCardState.shelfReqGen || 0) !== nextGen) return
            patchTabById(tabId, {
                fallbackCardState: Object.assign({}, curTab.fallbackCardState, {
                    shelfBusy: false,
                    shelfStatusError: !(res && res.ok),
                    shelfStatusText: (res && res.message) ? String(res.message) : Logic.SHELF_NOT_INSTALLED_MSG,
                })
            })
        })
    }

    function fallbackPdfToBinaryCard(tabId, navSeq, pdfInfo, reason) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        var info = pdfInfo || t.pdfState
        if (!info) return
        var safeName = info.filename || ("document-" + String(info.cid || "").slice(0, 12) + ".pdf")
        var baseMeta = info.meta || {}
        attachFallbackCardPage(tabId, navSeq, {
            cid: info.cid || "",
            sha256: info.sha256 || "",
            filename: safeName,
            mime: "application/pdf",
            source: info.source || "LEZ",
            path: String(info.path || "/"),
            size: Number(info.size || 0),
            reason: reason || "",
        }, Object.assign({}, baseMeta, {
            title: safeName,
        }), info.siteInfo || t.siteInfo)
    }

    // ── Core Persistence (Favorites, History, Avatars) ───────────────────
    function loadPersistedBrowserData() {
        if (!bridgeReady) {
            var previewSeed = Logic.seedDefaultFavorites(bookmarks, false)
            bookmarks = previewSeed.bookmarks
            favoritesSeeded = true
            bookmarksLoaded = true
            stateLoaded = true
            return
        }
        callCore("lns_browser_core", "bookmarks_get", [], function(list) {
            bookmarks = Logic.sanitizeBookmarkList(list)
            bookmarksLoaded = true
            maybeSeedDefaultFavorites()
        }, function() {}, 5000)
        callCore("lns_browser_core", "browser_state_get", [], function(st) {
            favoritesSeeded = !!(st && st.favorites_seeded)
            if (st && st.avatar_urls && typeof st.avatar_urls === "object") {
                var cleanMap = Logic.createSafeMap()
                var keys = Object.keys(st.avatar_urls)
                for (var i = 0; i < keys.length; i++) {
                    var k = keys[i]
                    var u = st.avatar_urls[k]
                    if (typeof u === "string" && u.indexOf("file://") === 0) {
                        Logic.safeMapSet(cleanMap, k, u)
                    }
                }
                avatarMap = cleanMap
            }
            if (st && st.last_verified_sites && typeof st.last_verified_sites === "object") {
                var vMap = Logic.createSafeMap()
                var vKeys = Object.keys(st.last_verified_sites)
                for (var vi = 0; vi < vKeys.length; vi++) {
                    var vRec = Logic.normalizeVerifiedSiteRecord(st.last_verified_sites[vKeys[vi]])
                    if (vRec) Logic.safeMapSet(vMap, vRec.name, vRec)
                }
                lastVerifiedSites = vMap
            }
            if (st && st.reading_view && typeof st.reading_view === "object") {
                readingSettings = Logic.normalizeReadingSettings(st.reading_view)
            }
            if (st && Array.isArray(st.game_looks)) gameLooks = st.game_looks
            stateLoaded = true
            maybeSeedDefaultFavorites()
        }, function() {}, 5000)
        callCore("lns_browser_core", "history_get", [], function(list) {
            browsingHistory = Logic.sanitizeHistoryList(list)
        }, function() {}, 5000)
    }

    function maybeSeedDefaultFavorites() {
        if (!bookmarksLoaded || !stateLoaded) return
        var res = Logic.seedDefaultFavorites(bookmarks, favoritesSeeded)
        if (res.seeded) {
            bookmarks = res.bookmarks
            callCore("lns_browser_core", "bookmarks_set", [JSON.stringify(bookmarks)], function(saved) {
                if (saved) bookmarks = Logic.sanitizeBookmarkList(saved)
            }, function() {}, 5000)
        }
        if (res.shouldMarkSeeded) {
            favoritesSeeded = true
            callCore("lns_browser_core", "browser_state_set", [JSON.stringify({ favorites_seeded: true })], function() {}, function() {}, 5000)
        }
    }

    function cacheRecordAvatarIfPresent(lnsName, info) {
        var cleanName = Logic.normalizeName(lnsName)
        if (!cleanName || !Logic.isValidName(cleanName)) return
        if (info && info.avatar && Logic.isCandidateAvatarDataUrl(info.avatar)) {
            if (!bridgeReady) return
            callCore("lns_browser_core", "cache_avatar_data_url", [cleanName, info.avatar], function(res) {
                if (res && typeof res.file_url === "string" && res.file_url.indexOf("file://") === 0) {
                    var next = Object.assign(Logic.createSafeMap(), root.avatarMap || {})
                    Logic.safeMapSet(next, cleanName, res.file_url)
                    root.avatarMap = next
                }
            }, function() {
                // Invalid/oversize/oversized-dimension avatar falls back to the letter tile, and an
                // older cached avatar for this name is forgotten (RECHECK3 avatar note b).
                forgetCachedAvatar(cleanName)
            }, 8000)
        } else {
            forgetCachedAvatar(cleanName)
        }
    }

    function forgetCachedAvatar(cleanName) {
        if (!Logic.safeMapGet(root.avatarMap, cleanName)) return
        var trimmed = Object.assign(Logic.createSafeMap(), root.avatarMap || {})
        delete trimmed[cleanName]
        root.avatarMap = trimmed
        if (bridgeReady) {
            callCore("lns_browser_core", "browser_state_set", [JSON.stringify({ clear_avatar_name: cleanName })], function() {}, function() {}, 5000)
        }
    }

    function persistBookmarks(nextList) {
        bookmarks = nextList
        if (!bridgeReady) return
        callCore("lns_browser_core", "bookmarks_set", [JSON.stringify(bookmarks)], function(saved) {
            if (saved) bookmarks = Logic.sanitizeBookmarkList(saved)
        }, function() {}, 5000)
    }

    function toggleBookmarkEntry(entry) {
        var res = Logic.toggleBookmark(bookmarks, entry)
        persistBookmarks(res.bookmarks)
    }

    function openAddFavoriteDialog() {
        closeAllPopups()
        addFavoriteUrlInput = activeTabHasSite ? activeTab.url : ""
        addFavoriteTitleInput = activeTabHasSite ? (activeTab.title || activeTab.host || "") : ""
        addFavoriteError = ""
        addFavoriteOpen = true
        Qt.callLater(function() {
            addFavUrlField.forceActiveFocus()
            addFavUrlField.selectAll()
        })
    }

    function submitAddFavorite() {
        var res = Logic.addOrUpdateBookmark(bookmarks, {
            url: addFavoriteUrlInput,
            title: addFavoriteTitleInput
        })
        if (!res.ok) {
            addFavoriteError = res.error || "Enter a valid LNS address."
            return
        }
        addFavoriteError = ""
        addFavoriteOpen = false
        persistBookmarks(res.bookmarks)
    }

    function openRenameFavoriteDialog(fav) {
        closeAllPopups()
        if (!fav || !fav.url) return
        renameFavoriteTarget = fav
        renameFavoriteInput = fav.title || fav.url
        Qt.callLater(function() {
            renameFavField.forceActiveFocus()
            renameFavField.selectAll()
        })
    }

    function submitRenameFavorite() {
        if (!renameFavoriteTarget || !renameFavoriteTarget.url) return
        var clean = String(renameFavoriteInput || "").trim()
        if (!clean) return
        var next = Logic.renameBookmark(bookmarks, renameFavoriteTarget.url, clean)
        renameFavoriteTarget = null
        persistBookmarks(next)
    }

    function removeBookmarkUrl(url) {
        closeAllPopups()
        persistBookmarks(Logic.removeBookmark(bookmarks, url))
    }

    function recordVisitedPage(entry) {
        var stamped = Object.assign({}, entry, {
            visited_at: Number((entry && (entry.visited_at || entry.visitedAt)) || Math.floor(Date.now() / 1000))
        })
        browsingHistory = Logic.recordHistoryEntry(browsingHistory, stamped, 200)
        callCore("lns_browser_core", "history_add", [JSON.stringify(stamped)], function(saved) {
            if (saved) browsingHistory = Logic.sanitizeHistoryList(saved)
        }, function() {}, 5000)
    }

    function removeHistoryEntry(url) {
        browsingHistory = Logic.removeHistoryEntry(browsingHistory, url)
        // Round 3 Finding 3: once no History entry for that name is left, also forget its
        // last-verified record and (unless it is a Favorite) its avatar. The core does the same on disk.
        var forgot = Logic.forgetSiteAfterHistoryRemove(lastVerifiedSites, avatarMap, browsingHistory, bookmarks, url)
        if (forgot.forget) {
            lastVerifiedSites = forgot.lastVerifiedSites
            avatarMap = forgot.avatarMap
        }
        if (!bridgeReady) return
        callCore("lns_browser_core", "history_remove", [String(url || "")], function(saved) {
            if (saved) browsingHistory = Logic.sanitizeHistoryList(saved)
        }, function() {}, 5000)
    }

    function clearBrowsingHistory() {
        browsingHistory = []
        historyClearConfirm = false
        // Round 3 Finding 3: "Clear history" also forgets every last-verified site record, the avatars
        // of names that are not Favorites, and the cached site files (the core deletes them on disk).
        var cleared = Logic.clearHistoryMemoryState(avatarMap, bookmarks)
        lastVerifiedSites = cleared.lastVerifiedSites
        avatarMap = cleared.avatarMap
        linksCache = Logic.createSafeMap()
        imageCache = Logic.createSafeMap()
        cssCache = Logic.createSafeMap()
        fontCache = Logic.createSafeMap()
        callCore("lns_browser_core", "history_clear", [], function() {}, function() {}, 15000)
    }

    function startCoreDownload(cid, pinnedSha256, relPath, filename, onStarted, onError) {
        if (!Logic.isEntryPinOk(cid, pinnedSha256)) {
            if (onError) onError("Unverified file skipped: download requires a pinned 64-hex SHA-256 hash.")
            return
        }
        if (Logic.lezChunkHashFromCid(cid)) {
            // lez-chunk CIDs route strictly to LEZ — never probe or contact Logos Storage.
            startCoreDownloadWithRoute(cid, pinnedSha256, relPath, filename, onStarted, onError, "lez")
            return
        }
        withStorageRoute(String(cid || ""), function(route) {
            startCoreDownloadWithRoute(cid, pinnedSha256, relPath, filename, onStarted, onError, route)
        }, function(refusal) {
            if (onError) onError(refusal)
        })
    }

    function startCoreDownloadWithRoute(cid, pinnedSha256, relPath, filename, onStarted, onError, route) {
        callCore("lns_browser_core", "download_verified_file", [String(cid || ""), String(pinnedSha256 || ""), String(filename || ""), route === "private" ? "true" : "false"], function(info) {
            if (info && info.done) {
                if (onStarted) onStarted(info)
                return
            }
            if (info && info.cid && info.save_id) {
                Logic.registerActiveSave(activeSaves, {
                    route: route,
                    retryDirect: route === "private" ? function() { startCoreDownloadWithRoute(cid, pinnedSha256, relPath, filename, null, onError, "direct") } : null,
                    saveId: String(info.save_id),
                    sessionId: String(info.session_id || info.cid),
                    cid: String(info.cid),
                    sha256: String(info.sha256 || pinnedSha256 || ""),
                    filename: Logic.sanitizeFilenameDisplay(info.filename || filename || "download"),
                    savePath: String(info.path || ""),
                    path: relPath || info.filename || filename || "",
                    startedAt: Date.now()
                })
                if (!saveSweepTimer.running) saveSweepTimer.start()
                if (onStarted) onStarted(info)
            } else if (onError) {
                onError("Unexpected download reply from core")
            }
        }, function(errMsg) {
            if (route === "private" && !privateOnlyFetch && Logic.isRouteFailureDetail(errMsg)) {
                markMixDown("save: " + String(errMsg || ""))
                startCoreDownloadWithRoute(cid, pinnedSha256, relPath, filename, onStarted, onError, "direct")
                return
            }
            if (onError) onError(errMsg)
        }, 60000)
    }

    function openExternalUrl(rawUrl) {
        var target = String(rawUrl || "").trim()
        if (!Logic.isExternalHttpsUrl(target)) {
            problem = "Only well-formed https:// external links can be opened."
            return
        }
        // Security (Finding 8): Always route through Rust open_external_url (never fall back to Qt's own URL opener).
        callCore("lns_browser_core", "open_external_url", [target], function() {
            problem = ""
            notice = "Opened " + target + " in your browser."
        }, function(err) {
            copyText(target)
            notice = "Could not launch browser (" + err + ") — copied " + target + " to your clipboard."
        }, 10000)
    }

    function callCore(moduleName, method, args, done, failed, timeoutMs) {
        if (!bridgeReady) {
            Qt.callLater(function() { failed("Run inside Basecamp with `" + moduleName + "` loaded.") })
            return
        }
        logos.callModuleAsync(moduleName, method, args, function(reply) {
            var res = Logic.answer(reply)
            if (res.ok) {
                done(res.value)
            } else {
                var rawStr = ""
                try { rawStr = typeof reply === "string" ? reply : JSON.stringify(reply) } catch (e) { rawStr = String(reply) }
                console.log("lns_browser: " + moduleName + "." + method + " failed: " + res.error + " (raw=" + rawStr + ")")
                failed(res.error)
            }
        }, timeoutMs || 30000)
    }

    function callNamesWithRetry(method, name, onResult, onError) {
        resolveRetryTimer.stop()
        resolveSeq += 1
        var seq = resolveSeq
        pendingResolve = {
            seq: seq,
            method: method,
            name: name,
            attempt: 0,
            onResult: onResult,
            onError: onError
        }
        ensureLookupNetwork(function() {
            if (pendingResolve === null || pendingResolve.seq !== seq) return
            runPendingResolve()
        }, function(message) {
            if (pendingResolve === null || pendingResolve.seq !== seq) return
            pendingResolve = null
            onError(message)
        })
    }

    // ── Network profile (0.5.0) ──────────────────────────────────────────
    function loadNetwork(done) {
        if (done) networkWaiters = networkWaiters.concat([done])
        if (networkLoading) return
        networkLoading = true
        var gen = networkGen
        callCore("lns_browser_core", "network_get", [], function(v) {
            // The network was switched while this read was on the way: read it again.
            if (gen !== networkGen) { networkLoading = false; loadNetwork(null); return }
            networkProfile = Logic.networkFromCore(v)
            networkLoadError = networkProfile ? "" : "LNS Browser Core sent no usable network profile."
            finishNetworkLoad()
        }, function(err) {
            if (gen !== networkGen) { networkLoading = false; loadNetwork(null); return }
            networkProfile = null
            networkLoadError = String(err || "network_get failed")
            console.log("lns_browser: network profile unreadable: " + networkLoadError)
            finishNetworkLoad()
        }, 10000)
    }

    function finishNetworkLoad() {
        networkLoading = false
        namesCheckAt = 0
        namesCheck = ({ state: "unknown", message: "" })
        var waiters = networkWaiters
        networkWaiters = []
        for (var i = 0; i < waiters.length; i++) waiters[i]()
    }

    // Asks Names which registry it reads (another app gets Names' public config only).
    function refreshNamesCheck(done) {
        var net = networkProfile
        if (!net || !net.registry) { if (done) done(); return }
        callCore(Logic.NAMES_MODULE, "get_config", [], function(cfg) {
            if (networkProfile !== net) { if (done) done(); return }
            namesCheck = Logic.namesNetworkCheck(net, cfg)
            namesCheckAt = Date.now()
            if (namesCheck.state === "mismatch") console.log("lns_browser: " + namesCheck.message)
            if (done) done()
        }, function(err) {
            if (networkProfile === net) {
                namesCheck = Logic.namesNetworkCheck(net, null)
                namesCheckAt = Date.now()
            }
            if (done) done()
        }, 5000)
    }

    function ensureLookupNetwork(onOk, onRefused) {
        var decide = function() {
            var gate = Logic.networkLookupGate(networkProfile, namesCheck)
            if (gate.ok) onOk()
            else onRefused(gate.message)
        }
        // Outside Basecamp, runPendingResolve answers with its own "Run inside Basecamp" message.
        if (!bridgeReady) { onOk(); return }
        if (networkProfile === null) {
            loadNetwork(function() { refreshNamesCheck(decide) })
            return
        }
        if (networkProfile.registry && Date.now() - namesCheckAt > Logic.NAMES_CHECK_MAX_AGE_MS) {
            refreshNamesCheck(decide)
            return
        }
        decide()
    }

    function useNetwork(name) {
        callCore("lns_browser_core", "config_set", [JSON.stringify({ network: String(name || "") })], function() {
            networkGen += 1
            networkProfile = null
            loadNetwork(function() {
                refreshNamesCheck(function() {
                    // the same gate as a lookup: never "now looked up on X" while Settings says nothing is looked up
                    var r = Logic.networkSwitchResult(networkProfile, namesCheck, networkLoadError)
                    problem = r.problem
                    notice = r.notice
                })
            })
        }, function(err) {
            problem = "Could not switch the network: " + err
        }, 5000)
    }

    function resolveNameWithRetry(name, onResult, onError) {
        callNamesWithRetry("resolve", name, onResult, onError)
    }

    function pageNameWithRetry(name, onResult, onError) {
        callNamesWithRetry("page", name, onResult, onError)
    }

    function runPendingResolve() {
        var req = pendingResolve
        if (req === null) return
        if (!bridgeReady) {
            pendingResolve = null
            req.onError("Run inside Basecamp with `" + Logic.NAMES_MODULE + "` loaded.")
            return
        }
        var seq = req.seq
        logos.callModuleAsync(Logic.NAMES_MODULE, req.method, [req.name], function(reply) {
            if (pendingResolve === null || pendingResolve.seq !== seq) return
            var res = Logic.answer(reply)
            if (Logic.isBusyReply(reply, res.ok ? "" : res.error)) {
                if (req.attempt < 20) {
                    req.attempt += 1
                    notice = "Names is busy — retrying (" + req.attempt + "/20)..."
                    resolveRetryTimer.interval = 1000
                    resolveRetryTimer.restart()
                    return
                }
                pendingResolve = null
                if (Logic.isTransientBusyNotice(notice)) notice = ""
                req.onError("Names module stayed busy after 20 retries (" + req.method + ").")
                return
            }
            if (Logic.isTransientBusyNotice(notice)) notice = ""
            if (res.ok) {
                // Names answered from an older read and is reading the name again (a re-pointed name would still show
                // its old record): ask again shortly, and take this answer only if the new read doesn't come back in time.
                if (Logic.isUpdatingReply(reply) && (req.fresh || 0) < Logic.FRESH_READ_TRIES) {
                    req.fresh = (req.fresh || 0) + 1
                    resolveRetryTimer.interval = 500
                    resolveRetryTimer.restart()
                    return
                }
                pendingResolve = null
                req.onResult(res.value)
                return
            }
            pendingResolve = null
            req.onError(res.error)
        }, 30000)
    }

    // ── Storage Lifecycle ────────────────────────────────────────────────
    function initStorage() {
        storageBackend = "checking"
        if (bridgeReady && logos.onModuleEvent) {
            logos.onModuleEvent("storage_module", "storageStart")
            logos.onModuleEvent("storage_module", "storageConnect")
            logos.onModuleEvent("storage_module", "storageDownloadProgress")
            logos.onModuleEvent("storage_module", "storageDownloadDone")
            logos.onModuleEvent("storage_module", "storageDownloadManifestDone")
            logos.onModuleEvent("storage_module", "storageUploadProgress")
            logos.onModuleEvent("storage_module", "storageUploadDone")
        }
        callCore("lns_browser_core", "config_get", [], function(cfg) {
            if (cfg && typeof cfg.storage_peers_text === "string") storagePeersInput = cfg.storage_peers_text
            useDefaultSeedPeer = Logic.seedPeerSettingFromConfig(cfg, true)
            if (cfg && typeof cfg.downloads_dir === "string") downloadsDir = cfg.downloads_dir
            if (cfg && cfg.page_text_percent !== undefined) pageTextPercent = Logic.clampPageTextPercent(cfg.page_text_percent)
            maxMediaMb = Logic.maxMediaMbFromConfig(cfg)
            var a11yPrefs = Logic.a11yPrefsFromConfig(cfg)
            reduceMotion = a11yPrefs.reduceMotion
            moreContrastSetting = a11yPrefs.moreContrast
            privateOnlyFetch = Logic.privateOnlyFromConfig(cfg)
            storageConfigLoaded = true
            probeStorageBackends()
        }, function() {
            // RECHECK-FIXES3 N2: settings unreadable -> the built-in seed peer stays off.
            useDefaultSeedPeer = Logic.seedPeerSettingFromConfig(null, false)
            storageConfigLoaded = true
            peerConnectStatus = "Settings could not be read, so the built-in seed peer stays off. Check Settings."
            probeStorageBackends()
        }, 5000)
    }

    function probeStorageBackends() {
        callCore("storage_module", "isRunning", [], function(running) {
            basecampStorageInstalled = true
            basecampStorageRunning = (running === true)
            storageBackend = "basecamp"
            if (basecampStorageRunning) {
                verifyBasecampStorageReadyAndConnect()
            } else {
                basecampStorageReady = false
                startBasecampStorage()
            }
        }, function() {
            basecampStorageInstalled = false
            basecampStorageRunning = false
            basecampStorageReady = false
            refreshHttpStorageStatus()
        }, 5000)
    }

    function verifyBasecampStorageReadyAndConnect() {
        callCore("storage_module", "peerId", [], function(pid) {
            var cleanPid = String(pid || "").trim()
            if (cleanPid !== "") {
                if (!basecampStorageReady) console.log("lns_browser: storage ready, peer " + cleanPid)
                basecampPeerId = cleanPid
                basecampStorageRunning = true
                basecampStorageReady = true
                callCore("storage_module", "network", [], function(net) {
                    basecampNetwork = String(net || "")
                }, function() {}, 5000)
                connectStoragePeers(null)
                startBackgroundMixProbe()
                runPendingBgStart()
                retryActiveTabAfterStorageReady()
            } else {
                basecampStorageReady = false
            }
        }, function(err) {
            console.log("lns_browser: storage peerId failed: " + err)
            basecampStorageReady = false
        }, 5000)
    }

    function connectStoragePeers(onDone) {
        // RECHECK-FIXES3 N2: never dial (and never fall back to the seed peer) before settings are known.
        if (!storageConfigLoaded) {
            if (onDone) onDone(false, "Waiting for settings")
            return
        }
        var eff = Logic.resolveEffectiveStoragePeers(storagePeersInput, useDefaultSeedPeer)
        var effKey = Logic.storagePeersKey(eff)
        usingDefaultStoragePeers = !!eff.usingDefault
        if (!eff.ok) {
            peerConnectStatus = eff.errors.join("; ")
            problem = "Storage peers config error: " + peerConnectStatus
            if (onDone) onDone(false, peerConnectStatus)
            return
        }
        if (eff.peers.length === 0) {
            lastConnectedPeerCount = 0
            lastAttemptedPeerCount = 0
            peerConnectStatus = eff.seedDisabled ? "Built-in seed peer is off; no peers to dial (Storage uses its own peer discovery)." : ""
            storagePeersConnectedKey = effKey
            storagePeersConnectedAt = Date.now()
            if (onDone) onDone(true, "")
            return
        }
        if (!basecampStorageReady) {
            peerConnectStatus = "Waiting for Basecamp Storage node to finish starting..."
            if (onDone) onDone(false, peerConnectStatus)
            return
        }
        if (peerConnectQueue !== null) {
            if (onDone) peerConnectQueue.waiters.push(onDone)
            return
        }
        peerConnectQueue = {
            peers: eff.peers,
            idx: 0,
            errors: [],
            connected: 0,
            usingDefault: !!eff.usingDefault,
            key: effKey,
            waiters: onDone ? [onDone] : []
        }
        stepPeerConnectQueue()
    }

    function stepPeerConnectQueue() {
        var q = peerConnectQueue
        if (q === null) return
        if (q.idx >= q.peers.length) {
            peerConnectTimeoutTimer.stop()
            peerConnectQueue = null
            lastConnectedPeerCount = q.connected
            lastAttemptedPeerCount = q.peers.length
            var errMsg = q.errors.join(" · ")
            var seedTag = q.usingDefault ? " (default seed peer)" : ""
            if (q.errors.length > 0 && q.connected === 0) {
                peerConnectStatus = errMsg
            } else if (q.errors.length > 0) {
                peerConnectStatus = "Connected to " + q.connected + "/" + q.peers.length + " peers" + seedTag + " (" + errMsg + ")"
            } else {
                peerConnectStatus = "Connected to " + q.connected + " storage peer" + (q.connected === 1 ? "" : "s") + seedTag
            }
            var waiters = q.waiters || []
            var connOk = q.errors.length === 0 || q.connected > 0
            storagePeersConnectedKey = connOk ? q.key : null
            storagePeersConnectedAt = connOk ? Date.now() : 0
            for (var wi = 0; wi < waiters.length; wi++) {
                waiters[wi](connOk, errMsg)
            }
            return
        }
        var peer = q.peers[q.idx]
        peerConnectTimeoutTimer.restart()
        callCore("lns_browser_core", "storage_connect_peer", [peer.peerId, JSON.stringify(peer.addrs)], function() {}, function(err) {
            peerConnectTimeoutTimer.stop()
            q.errors.push("Could not connect to storage peer " + Logic.shortHash(peer.peerId, 10, 6) + ": " + String(err || "error"))
            q.idx += 1
            stepPeerConnectQueue()
        }, 12000)
    }

    function pollBasecampStorageReady() {
        if (storageReadyPollBusy || basecampStorageReady || !bridgeReady) return
        storageReadyPollBusy = true
        callCore("storage_module", "isRunning", [], function(running) {
            storageReadyPollBusy = false
            if (running === true) {
                console.log("lns_browser: storage poll: node is running")
                storageStartRefusals = 0
                basecampStorageStarting = false
                basecampStorageRunning = true
                verifyBasecampStorageReadyAndConnect()
            } else if (!basecampStorageStarting && Date.now() - lastStorageStartAttemptAt > Math.min(300000, 20000 * Math.pow(2, Math.min(4, storageStartRefusals)))) {
                // Not running and nobody is starting it: ask again (a busy node just answers false). A node that keeps
                // refusing (its init failed) is asked less often: 20, 40, 80, 160 s, then every 5 min (quorum r2).
                startBasecampStorage()
            }
        }, function() {
            storageReadyPollBusy = false
        }, 5000)
    }

    // When the node becomes ready, reload the active tab if it is showing the "still starting" error.
    function retryActiveTabAfterStorageReady() {
        if (activeTab && activeTab.storageError && activeTab.storageError.message === storageStartingMessage && activeTab.url !== "") {
            navigateInActiveTab(activeTab.url, false)
        }
    }

    function startBasecampStorage() {
        if (!basecampStorageInstalled || basecampStorageStarting) return
        basecampStorageStarting = true
        basecampStorageReady = false
        forceStoragePeerRedial()
        lastStorageStartAttemptAt = Date.now()
        var onStartReply = function(accepted) {
            // false = refused (the node is busy starting or stopping): no storageStart event follows
            // for this call, so stop waiting for one; storageReadyPollTimer picks the node up.
            if (accepted === false) {
                basecampStorageStarting = false
                storageStartRefusals += 1
                if (storageStartRefusals <= 3 || storageStartRefusals % 12 === 0)
                    console.log("lns_browser: storage start refused (" + storageStartRefusals + " in a row); asking again later")
            }
        }
        var onStartError = function(err) {
            basecampStorageStarting = false
            if (String(err).toLowerCase().indexOf("already") !== -1) {
                basecampStorageRunning = true
                verifyBasecampStorageReadyAndConnect()
            }
        }
        callCore("storage_module", "loadConfigOrDefault", [], function(cfg) {
            var cfgStr = typeof cfg === "string" ? cfg : JSON.stringify(cfg || {})
            callCore("storage_module", "init", [cfgStr], function() {
                callCore("storage_module", "start", [], onStartReply, onStartError, 15000)
            }, function() {
                callCore("storage_module", "start", [], onStartReply, onStartError, 15000)
            }, 15000)
        }, function() {
            basecampStorageStarting = false
        }, 10000)
    }

    function refreshHttpStorageStatus() {
        callCore("lns_browser_core", "storage_status", [], function(v) {
            storageInfo = v
            var api = v && v.storage_api ? String(v.storage_api).trim() : ""
            if (api !== "" && !Logic.isPort8080Url(api)) {
                storageApiInput = api
                if (!basecampStorageInstalled) storageBackend = "http"
            } else {
                storageApiInput = ""
                if (!basecampStorageInstalled) {
                    storageBackend = "none"
                    pubMode = "page"
                }
            }
        }, function() {
            if (!basecampStorageInstalled) {
                storageBackend = "none"
                pubMode = "page"
            }
        }, 5000)
    }

    // ── Native Static Profile v1 Navigation Pipeline ─────────────────────
    // Round 3 Finding 4: dial the Storage peers once and reuse the connection across navigations.
    // A redial happens only after a Storage failure, a settings change, or a Storage restart
    // (each calls forceStoragePeerRedial), and at most once per navigation.
    function currentStoragePeersKey() {
        return Logic.storagePeersKey(Logic.resolveEffectiveStoragePeers(storagePeersInput, useDefaultSeedPeer))
    }

    function forceStoragePeerRedial() {
        storagePeersConnectedKey = null
        peerDialAttemptNav = ""
    }

    function ensurePeersThen(tabId, navSeq, fn) {
        var navKey = tabId + ":" + navSeq
        if (!Logic.shouldDialStoragePeers(storageBackend, storagePeersConnectedKey, currentStoragePeersKey(), storagePeersConnectedAt, Date.now()) || peerDialAttemptNav === navKey) {
            fn()
            return
        }
        peerDialAttemptNav = navKey
        connectStoragePeers(function() {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            fn()
        })
    }

    function loadNativeStaticNavigation(tabId, navSeq, parsed) {
        resolveRetryTimer.stop()
        pendingResolve = null
        resetActiveNavigationState()
        closePageGame(tabId)
        activeNavTabId = tabId
        activeNavSeq = navSeq
        readerSiteBase = parsed.siteBase

        if (parsed.kind === "cid") {
            if (Logic.lezChunkHashFromCid(parsed.cid)) {
                // A lez-chunk CID self-verifies via its LEZ manifest tx (Merkle root + file SHA-256)
                // and goes through the exact same root/folder/manifest/single-file path as any other CID.
                fetchCidPageNative(tabId, navSeq, parsed.cid, "", parsed.siteBase, parsed.path, "", null, "")
                return
            }
            // Security (Finding 6): Direct Storage cid:// URLs carry no pinned SHA-256 hash; refuse to draw unverified bytes.
            dispatchStorageError(
                tabId,
                navSeq,
                parsed.cid,
                parsed.path,
                "Unverified file skipped — direct cid:// URLs have no pinned SHA-256 hash. Open an LNS name with a pinned cid.sha256 record."
            )
            return
        }

        setLoadStage(tabId, navSeq, { step: "resolve", name: "lns://" + parsed.name })
        resolveNameWithRetry(parsed.name, function(record) {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            if (!record) {
                dispatchNoSite(tabId, navSeq, parsed.name)
                return
            }
            // Security (Round 3 Finding 1): bind the record to the name the user asked for
            // (parsed.name), never the RPC-supplied record.name.
            var info = Logic.extractSiteInfo(record, parsed.name)
            if (info.chunkError) {
                dispatchStorageError(tabId, navSeq, info.cid || "", parsed.path, "This file failed its check on LEZ: " + info.chunkError, { isLezChunk: true })
                return
            }
            if (info.hasSite) {
                if (!Logic.isEntryPinOk(info.cid, info.sha256)) {
                    dispatchStorageError(
                        tabId,
                        navSeq,
                        info.cid,
                        parsed.path,
                        "Unverified file skipped — LNS record for " + parsed.name + " has no pinned cid.sha256 hash."
                    )
                    return
                }
                cacheRecordAvatarIfPresent(parsed.name, info)
                pubName = parsed.name
                readerSiteInfo = info
                fetchCidPageNative(tabId, navSeq, info.cid, info.sha256, parsed.siteBase, parsed.path, info.siteType, info, parsed.name)
                return
            }

            // Fallback: on-chain SetPage (HTML or < 10 KB lns-links/1)
            pageNameWithRetry(parsed.name, function(pg) {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                if (pg && pg.text && pg.text.length > 0) {
                    cacheRecordAvatarIfPresent(parsed.name, info)
                    pubName = parsed.name
                    var pgCt = pg.content_type || pg.contentType || ""
                    if (Logic.isLinksContentType(pgCt) || Logic.isLinksListText(pg.text)) {
                        var byteLen = Logic.utf8ToBytes(pg.text).length
                        if (byteLen >= Logic.MAX_ONCHAIN_LINKS_BYTES) {
                            dispatchStorageError(tabId, navSeq, "", parsed.path, "On-chain lns-links/1 list exceeds the 10 KB limit (" + byteLen + " bytes).")
                            return
                        }
                        var parsedRoot = Logic.parseLinksList(pg.text)
                        if (!parsedRoot.ok) {
                            dispatchStorageError(tabId, navSeq, "", parsed.path, "Invalid on-chain lns-links/1 list: " + parsedRoot.error)
                            return
                        }
                        readerSiteInfo = info
                        if (storageBackend === "basecamp" && basecampStorageReady) {
                            connectStoragePeers(function() {
                                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                                startLinksWalk(tabId, navSeq, parsedRoot, parsed.siteBase, parsed.path, "", Logic.sha256HexUtf8(pg.text), true, info)
                            })
                            return
                        }
                        startLinksWalk(tabId, navSeq, parsedRoot, parsed.siteBase, parsed.path, "", Logic.sha256HexUtf8(pg.text), true, info)
                        return
                    }

                    // Single-page on-chain HTML
                    if (parsed.path !== "/" && parsed.path !== "/index.html") {
                        dispatchNotFound(tabId, navSeq, parsed.path, parsed.siteBase, true)
                        return
                    }
                    readerSiteInfo = info
                    renderHtmlStatic(tabId, navSeq, pg.text, Logic.createSafeMap(), {
                        mode: "onchain-page",
                        title: info.display || parsed.name,
                        cid: "",
                        sha256: "",
                        verified: true,
                        onChainVerified: true,
                        siteBase: parsed.siteBase,
                        path: parsed.path,
                        files: []
                    }, info)
                } else {
                    dispatchNoSite(tabId, navSeq, parsed.name)
                }
            }, function(err) {
                if (Logic.isNameNotFoundError(err)) {
                    dispatchNoSite(tabId, navSeq, parsed.name)
                    return
                }
                dispatchStorageError(tabId, navSeq, "", parsed.path, String(err || "Could not fetch on-chain page"))
            })
        }, function(err) {
            if (Logic.isNameNotFoundError(err)) {
                dispatchNoSite(tabId, navSeq, parsed.name)
                return
            }
            dispatchStorageError(tabId, navSeq, "", parsed.path, String(err || "Could not resolve LNS name"))
        })
    }

    function fetchCidPageNative(tabId, navSeq, cid, expectedSha256, siteBase, path, siteType, siteInfoObj, requestedName) {
        var expLower = String(expectedSha256 || "").trim().toLowerCase()
        var isLezCid = Boolean(Logic.lezChunkHashFromCid(cid))
        if (!Logic.isEntryPinOk(cid, expLower)) {
            dispatchStorageError(tabId, navSeq, cid, path || "/", "Unverified file skipped — missing pinned 64-hex SHA-256 hash.")
            return
        }
        var reqPath = path || "/"
        var chunkProgram = (siteInfoObj && siteInfoObj.chunkProgram) ? String(siteInfoObj.chunkProgram) : ""
        // Security (Round 3 Finding 1): the last verified version is looked up ONLY by the LNS name
        // the user navigated to (parsed.name), never by anything the RPC returned.
        var savedSite = requestedName
            ? Logic.getLastVerifiedSiteForName(lastVerifiedSites, requestedName)
            : null
        var canTryStale = !isLezCid && Logic.hasDifferentVerifiedRoot(savedSite, expLower)

        if (storageBackend === "http" && storageApiInput.trim() !== "" && !(isLezCid && chunkProgram !== "")) {
            if (isLezCid) {
                setLoadStage(tabId, navSeq, { step: "lez_chunk", file: requestedName || Logic.shortHash(cid, 10, 6) })
            }
            var runHttpFetch = function(showingStale) {
                var vpW = String(currentViewportWidth())
                callCore("lns_browser_core", "fetch_static_site", [cid, expLower, siteBase, reqPath, vpW, mediaSchemeParam], function(data) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    var verifiedHttp = !!(data && !data.not_found && data.verified && (data.render_tree || (data.kind === "binary" && data.can_save && Logic.isEntryPinOk(data.cid || cid, data.sha256))))
                    // Security (Round 3 Finding 2): a verified new version replaces the cached older one
                    // under a fresh navSeq, so a late render of the older version cannot overwrite it.
                    var outSeq = navSeq
                    if (showingStale && verifiedHttp) {
                        outSeq = startFreshNavSeqForTab(tabId, { rawHtml: "" })
                        if (outSeq < 0) return
                    }
                    if (data && data.not_found) {
                        dispatchNotFound(tabId, navSeq, data.path || reqPath, siteBase, !!data.single_page)
                        return
                    }
                    if (data && data.render_tree && data.verified) {
                        var imgMap = Logic.createSafeMap()
                        if (data.image_data_map && typeof data.image_data_map === "object") {
                            var iKeys = Object.keys(data.image_data_map)
                            for (var ii = 0; ii < iKeys.length; ii++) {
                                Logic.safeMapSet(imgMap, iKeys[ii], data.image_data_map[iKeys[ii]])
                            }
                        }
                        var dataSource = String(data.source || (Logic.lezChunkHashFromCid(data.cid || cid) ? "LEZ" : "Logos Storage"))
                        attachNativeStaticPage(tabId, outSeq, data.render_tree, {
                            mode: data.mode || "single",
                            source: dataSource,
                            title: data.title || "",
                            cid: data.cid || cid,
                            root_cid: data.root_cid || cid,
                            sha256: data.sha256 || "",
                            root_sha256: data.root_sha256 || "",
                            verified: true,
                            onChainVerified: false,
                            skippedUnverified: Number(data.skipped_unverified || 0),
                            files: Logic.toArray(data.files),
                            downloads: Logic.toArray(data.downloads),
                            rawHtml: data.raw_html || "",
                            stylesheetsMap: data.stylesheets_map || Logic.createSafeMap(),
                            imageDataMap: imgMap,
                            lezChunkInfo: data.lez_chunk || null,
                            fromHttpCore: true,
                        }, siteInfoObj)
                        // The HTTP Storage backend is always a direct fetch; LEZ content is not fetched via Storage.
                        if (dataSource !== "LEZ") {
                            noteFetchRoute(tabId, outSeq, "direct")
                        }
                    } else if (data && data.kind === "binary" && data.can_save && data.verified && Logic.isEntryPinOk(data.cid || cid, data.sha256)) {
                        var binName = Logic.sanitizeFilenameDisplay(data.filename || "download.bin") || "download.bin"
                        var binCid = String(data.cid || cid)
                        var binSha = String(data.sha256 || "").trim().toLowerCase()
                        var binSource = String(data.source || (Logic.lezChunkHashFromCid(binCid) ? "LEZ" : "Logos Storage"))
                        if (binSource !== "LEZ") noteFetchRoute(tabId, outSeq, "direct")
                        if (Logic.isPdfPath(binName) || Logic.isPdfPath(data.path || reqPath) || String(data.content_type || "").toLowerCase().indexOf("application/pdf") === 0) {
                            attachNativePdfPage(tabId, outSeq, {
                                cid: binCid,
                                sha256: binSha,
                                filename: binName,
                                source: binSource,
                                path: data.path || reqPath,
                                size: Number(data.size || 0),
                            }, {
                                mode: data.mode || "links",
                                source: binSource,
                                title: binName,
                                cid: binCid,
                                root_cid: data.root_cid || cid,
                                sha256: binSha,
                                root_sha256: data.root_sha256 || expLower,
                                verified: true,
                                onChainVerified: false,
                                siteBase: siteBase,
                                path: data.path || reqPath,
                                files: Logic.toArray(data.files),
                                lezChunkInfo: data.lez_chunk || null,
                            }, siteInfoObj)
                            return
                        }
                        attachFallbackCardPage(tabId, outSeq, {
                            cid: binCid,
                            sha256: binSha,
                            filename: binName,
                            mime: String(data.content_type || "application/octet-stream"),
                            source: binSource,
                            path: data.path || reqPath,
                            size: Number(data.size || 0),
                        }, {
                            mode: data.mode || "links",
                            source: binSource,
                            title: binName,
                            cid: binCid,
                            root_cid: data.root_cid || cid,
                            sha256: binSha,
                            root_sha256: data.root_sha256 || expLower,
                            verified: true,
                            onChainVerified: false,
                            siteBase: siteBase,
                            path: data.path || reqPath,
                            files: Logic.toArray(data.files),
                            lezChunkInfo: data.lez_chunk || null,
                        }, siteInfoObj)
                    } else if (showingStale) {
                        var sIdx = findTabIndexById(tabId)
                        if (sIdx !== -1 && tabs[sIdx].navSeq === navSeq && tabs[sIdx].staleVersion) {
                            replaceTabAt(sIdx, Logic.keepStaleOnUpdateFailureTabState(tabs[sIdx], "verification_failed", "Core did not confirm SHA-256 verification."))
                        }
                    } else {
                        dispatchStorageError(tabId, navSeq, cid, reqPath, "Unverified file skipped — core did not confirm SHA-256 verification.", isLezCid ? { isLezChunk: true } : null)
                    }
                }, function(err) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (showingStale) {
                        var sIdx = findTabIndexById(tabId)
                        if (sIdx !== -1 && tabs[sIdx].navSeq === navSeq && tabs[sIdx].staleVersion) {
                            var failKind = Logic.isNonRetryableStorageError(err) ? "verification_failed" : "failed"
                            replaceTabAt(sIdx, Logic.keepStaleOnUpdateFailureTabState(tabs[sIdx], failKind, String(err || "")))
                        }
                        return
                    }
                    dispatchStorageError(tabId, navSeq, cid, reqPath, err, isLezCid ? { isLezChunk: true } : null)
                }, 90000)
            }
            if (canTryStale && bridgeReady) {
                tryRenderCachedStaleVersion(tabId, navSeq, savedSite, cid, expLower, siteBase, reqPath, siteInfoObj, function() {
                    runHttpFetch(false)
                }, false, siteType || "", function() {
                    runHttpFetch(true)
                })
                return
            }
            runHttpFetch(false)
            return
        }

        if (storageBackend === "basecamp" || isLezCid) {
            if (!isLezCid && !basecampStorageReady) {
                if (canTryStale && bridgeReady) {
                    // Round 3 Finding 7: show the cached older version now and start the background
                    // fetch of the newer one as soon as the Storage node is ready (Retry stays visible).
                    tryRenderCachedStaleVersion(tabId, navSeq, savedSite, cid, expLower, siteBase, reqPath, siteInfoObj, function() {
                        dispatchStorageError(tabId, navSeq, cid, reqPath, root.storageStartingMessage)
                    }, "when_ready", siteType || "")
                    if (!basecampStorageStarting) startBasecampStorage()
                    return
                }
                dispatchStorageError(tabId, navSeq, cid, reqPath, root.storageStartingMessage)
                if (!basecampStorageStarting) startBasecampStorage()
                return
            }
            if (Logic.isValidSha256(expLower)) {
                var cachedRoot = Logic.getCachedLinksEntry(linksCache, cid, expLower)
                if (cachedRoot.hit) {
                    startLinksWalk(tabId, navSeq, cachedRoot.list, siteBase, reqPath, cid, cachedRoot.sha256, true, siteInfoObj)
                    return
                }
            }
            var startForegroundFetch = function(skipDisk) {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                startBasecampDownload(tabId, navSeq, cid, expLower, siteBase, reqPath, null, false, {
                    purpose: siteType === "links" ? "links_dir" : "page",
                    siteType: siteType || "",
                    requestedPath: reqPath,
                    chunkProgram: chunkProgram,
                    attempt: 0,
                    skipDiskCache: !!skipDisk
                })
            }
            if (canTryStale && bridgeReady) {
                // Check if the newer root is already in our verified disk cache; if not, render the
                // last verified version at once while fetching the newer root in the background.
                callCore("lns_browser_core", "cache_get_verified", ["", expLower, "blob"], function(res) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (res && res.hit && typeof res.base64 === "string" && res.base64.length > 0) {
                        startForegroundFetch(false)
                        return
                    }
                    tryRenderCachedStaleVersion(tabId, navSeq, savedSite, cid, expLower, siteBase, reqPath, siteInfoObj, function() {
                        startForegroundFetch(true)
                    }, true, siteType || "")
                }, function() {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    tryRenderCachedStaleVersion(tabId, navSeq, savedSite, cid, expLower, siteBase, reqPath, siteInfoObj, function() {
                        startForegroundFetch(true)
                    }, true, siteType || "")
                }, 5000)
                return
            }
            startForegroundFetch(false)
            return
        }

        if (storageBackend === "checking") {
            dispatchStorageError(tabId, navSeq, cid, reqPath, "Logos Storage is still initializing. Wait a moment and click Retry.")
            return
        }
        dispatchStorageError(tabId, navSeq, cid, reqPath, "No Logos Storage module is installed in Basecamp and no external Storage node is configured.")
    }

    // ── Cached Last Verified Version (Stale-While-Revalidate) & Retries ──
    function tryRenderCachedStaleVersion(tabId, navSeq, savedSite, targetCid, targetSha, siteBase, requestedPath, siteInfoObj, onMiss, startBgBasecamp, targetSiteType, onStaleRendered) {
        if (!savedSite || !Logic.isValidSha256(savedSite.root_sha256) || !bridgeReady) {
            if (onMiss) onMiss()
            return
        }
        var staleInfo = {
            savedAt: savedSite.verified_at || 0,
            savedRootCid: savedSite.root_cid,
            savedRootSha256: savedSite.root_sha256,
            targetRootCid: targetCid,
            targetRootSha256: targetSha,
            status: startBgBasecamp === "when_ready" ? "waiting_storage" : "loading",
            detail: "",
            attempt: 0,
            maxRetries: Logic.STORAGE_MAX_RETRIES
        }
        var beginBg = function() {
            if (startBgBasecamp === "when_ready") {
                pendingBgStart = {
                    tabId: tabId,
                    navSeq: navSeq,
                    targetCid: targetCid,
                    targetSha: targetSha,
                    siteBase: siteBase,
                    requestedPath: requestedPath,
                    siteType: targetSiteType || "",
                    siteInfo: siteInfoObj
                }
                if (basecampStorageReady) runPendingBgStart()
            } else if (startBgBasecamp) {
                startBackgroundRootUpdate(tabId, navSeq, targetCid, targetSha, siteBase, requestedPath, targetSiteType || "", siteInfoObj)
            } else if (onStaleRendered) {
                onStaleRendered()
            }
        }
        var renderCachedHtmlPage = function(pageHtml, pageCid, pageSha, resolvedPath, modeName, folderTitle, sidebarFiles, oldRootList, oldManifest) {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            activeRootList = oldRootList || null
            activeManifest = oldManifest || null
            var staleMeta = {
                mode: modeName || savedSite.mode || "single",
                title: folderTitle || "",
                cid: pageCid,
                root_cid: savedSite.root_cid,
                sha256: pageSha,
                root_sha256: savedSite.root_sha256,
                verified: false,
                onChainVerified: false,
                staleVersion: staleInfo,
                siteBase: siteBase,
                path: resolvedPath || requestedPath,
                files: sidebarFiles || []
            }
            // Security (Round 3 Finding 2): the older version may only use sub-assets that are already
            // cached and verified on this machine; no network fetch is made for it.
            staleCacheOnlyNav = { tabId: tabId, navSeq: navSeq }
            beginHtmlRenderWithParallelAssets(tabId, navSeq, pageHtml, staleMeta, siteInfoObj)
            beginBg()
        }

        callCore("lns_browser_core", "cache_get_verified", ["", savedSite.root_sha256, "blob"], function(res) {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            if (!res || !res.hit || typeof res.base64 !== "string" || res.base64.length === 0) {
                if (onMiss) onMiss()
                return
            }
            var rootBytes = Logic.base64ToBytes(res.base64)
            if (Logic.sha256HexBytes(rootBytes) !== savedSite.root_sha256) {
                if (onMiss) onMiss()
                return
            }
            var strictRoot = Logic.bytesToUtf8Strict(rootBytes)
            var rootText = strictRoot.ok ? strictRoot.text : Logic.bytesToUtf8(rootBytes)

            // 1. lns-links/1 root list
            if (strictRoot.ok && Logic.isLinksListText(strictRoot.text)) {
                var parsedRoot = Logic.parseLinksList(strictRoot.text)
                if (!parsedRoot.ok) {
                    if (onMiss) onMiss()
                    return
                }
                Logic.boundedCacheSet(linksCache, savedSite.root_sha256, { list: parsedRoot, sha256: savedSite.root_sha256 })
                var norm = Logic.normalizePath(requestedPath || "/")
                if (!norm.ok) {
                    if (onMiss) onMiss()
                    return
                }
                walkCachedLinksOnly(tabId, navSeq, parsedRoot, norm.segments, norm.trailingSlash, 0, 0, function(foundStep) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    var entry = foundStep.entry
                    if (!entry || !Logic.isValidSha256(entry.sha256)) {
                        if (onMiss) onMiss()
                        return
                    }
                    var entrySha = entry.sha256.toLowerCase()
                    var sidebarFiles = folderEntriesToSidebar(foundStep.canonicalDir, foundStep.folderEntries)
                    if (Logic.isBinaryDownloadPath(foundStep.resolvedPath)) {
                        var binHtml = "<!doctype html><html><body><h2>Binary Asset</h2><p>File: <code>" + Logic.escapeHtml(entry.name) + "</code></p><p><a href=\"cid://" + entry.cid + "\" download=\"" + Logic.escapeHtml(entry.name) + "\">Download " + Logic.escapeHtml(entry.name) + "</a></p></body></html>"
                        renderCachedHtmlPage(binHtml, entry.cid, entrySha, foundStep.resolvedPath, "links", entry.name, sidebarFiles, parsedRoot, null)
                        return
                    }
                    callCore("lns_browser_core", "cache_get_verified", ["", entrySha, "blob"], function(pgRes) {
                        if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                        if (!pgRes || !pgRes.hit || typeof pgRes.base64 !== "string" || pgRes.base64.length === 0) {
                            if (onMiss) onMiss()
                            return
                        }
                        var pgBytes = Logic.base64ToBytes(pgRes.base64)
                        if (Logic.sha256HexBytes(pgBytes) !== entrySha) {
                            if (onMiss) onMiss()
                            return
                        }
                        // a game file (game.hpk as the index) is never drawn as an older HTML page: load it normally
                        if (gameFileKind(pgBytes) >= 0) {
                            if (onMiss) onMiss()
                            return
                        }
                        var pgDec = Logic.bytesToUtf8Strict(pgBytes)
                        var pgHtml = pgDec.ok ? pgDec.text : Logic.bytesToUtf8(pgBytes)
                        renderCachedHtmlPage(pgHtml, entry.cid, entrySha, foundStep.resolvedPath, "links", foundStep.folderTitle || "", sidebarFiles, parsedRoot, null)
                    }, function() {
                        if (onMiss) onMiss()
                    }, 5000)
                }, function() {
                    if (onMiss) onMiss()
                })
                return
            }

            // 2. Legacy JSON manifest
            var manifest = Logic.tryParseManifestJson(rootText)
            if (manifest) {
                var filesList = []
                for (var p in manifest.files) {
                    filesList.push({
                        path: p,
                        cid: manifest.files[p].cid,
                        sha256: manifest.files[p].sha256 || "",
                        size: Number(manifest.files[p].size || 0)
                    })
                }
                var wantPath = requestedPath && requestedPath !== "/" ? requestedPath : (manifest.index || "/index.html")
                var mEntry = manifest.files[wantPath] || (wantPath.charAt(wantPath.length - 1) === "/" ? manifest.files[wantPath + "index.html"] : manifest.files[wantPath + "/index.html"])
                if (!mEntry || !mEntry.cid || !Logic.isValidSha256(mEntry.sha256)) {
                    if (onMiss) onMiss()
                    return
                }
                var mSha = mEntry.sha256.toLowerCase()
                callCore("lns_browser_core", "cache_get_verified", ["", mSha, "blob"], function(mRes) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (!mRes || !mRes.hit || typeof mRes.base64 !== "string" || mRes.base64.length === 0) {
                        if (onMiss) onMiss()
                        return
                    }
                    var mBytes = Logic.base64ToBytes(mRes.base64)
                    if (Logic.sha256HexBytes(mBytes) !== mSha) {
                        if (onMiss) onMiss()
                        return
                    }
                    var mDec = Logic.bytesToUtf8Strict(mBytes)
                    var mHtml = mDec.ok ? mDec.text : Logic.bytesToUtf8(mBytes)
                    renderCachedHtmlPage(mHtml, mEntry.cid, mSha, wantPath, "manifest", manifest.title || "", filesList, null, manifest)
                }, function() {
                    if (onMiss) onMiss()
                }, 5000)
                return
            }

            // 3. Single-page site
            if (requestedPath && requestedPath !== "/" && requestedPath !== "/index.html") {
                if (onMiss) onMiss()
                return
            }
            renderCachedHtmlPage(rootText, savedSite.root_cid, savedSite.root_sha256, "/", "single", "", [], null, null)
        }, function() {
            if (onMiss) onMiss()
        }, 5000)
    }

    function walkCachedLinksOnly(tabId, navSeq, list, segments, trailingSlash, stepIndex, depth, onFound, onMiss) {
        if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
        if (depth > Logic.MAX_LINKS_DEPTH) {
            if (onMiss) onMiss()
            return
        }
        var step = Logic.stepLinksResolve(list, segments, stepIndex, trailingSlash)
        if (step.action === "found") {
            onFound(step)
            return
        }
        if (step.action !== "fetch_dir" || !Logic.isValidSha256(step.sha256)) {
            if (onMiss) onMiss()
            return
        }
        var subSha = step.sha256.toLowerCase()
        var cachedSub = Logic.getCachedLinksEntry(linksCache, step.cid, subSha)
        if (cachedSub.hit) {
            walkCachedLinksOnly(tabId, navSeq, cachedSub.list, segments, trailingSlash, step.nextIndex, depth + 1, onFound, onMiss)
            return
        }
        callCore("lns_browser_core", "cache_get_verified", ["", subSha, "blob"], function(res) {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            if (!res || !res.hit || typeof res.base64 !== "string" || res.base64.length === 0) {
                if (onMiss) onMiss()
                return
            }
            var subBytes = Logic.base64ToBytes(res.base64)
            if (Logic.sha256HexBytes(subBytes) !== subSha) {
                if (onMiss) onMiss()
                return
            }
            var subDec = Logic.bytesToUtf8Strict(subBytes)
            if (!subDec.ok) {
                if (onMiss) onMiss()
                return
            }
            var parsedSub = Logic.parseLinksList(subDec.text)
            if (!parsedSub.ok) {
                if (onMiss) onMiss()
                return
            }
            Logic.boundedCacheSet(linksCache, subSha, { list: parsedSub, sha256: subSha })
            walkCachedLinksOnly(tabId, navSeq, parsedSub, segments, trailingSlash, step.nextIndex, depth + 1, onFound, onMiss)
        }, function() {
            if (onMiss) onMiss()
        }, 5000)
    }

    function runPendingBgStart() {
        var p = pendingBgStart
        if (!p || !basecampStorageReady || storageBackend !== "basecamp") return
        pendingBgStart = null
        if (p.tabId !== root.activeNavTabId || p.navSeq !== root.activeNavSeq) return
        var idx = findTabIndexById(p.tabId)
        if (idx === -1 || tabs[idx].navSeq !== p.navSeq) return
        if (tabs[idx].staleVersion) {
            replaceTabAt(idx, Logic.keepStaleOnUpdateFailureTabState(tabs[idx], "loading", ""))
        }
        startBackgroundRootUpdate(p.tabId, p.navSeq, p.targetCid, p.targetSha, p.siteBase, p.requestedPath, p.siteType, p.siteInfo)
    }

    function startBackgroundRootUpdate(tabId, navSeq, targetCid, targetSha, siteBase, requestedPath, siteType, siteInfoObj) {
        bgUpdateRetryTimer.stop()
        activeBgUpdate = {
            tabId: tabId,
            navSeq: navSeq,
            targetRootCid: targetCid,
            targetRootSha: targetSha,
            siteBase: siteBase,
            requestedPath: requestedPath || "/",
            siteType: siteType || "",
            siteInfo: siteInfoObj,
            rootList: null,
            manifest: null,
            walk: null,
            nextFetch: null,
            attempt: 0,
            maxRetries: Logic.STORAGE_MAX_RETRIES,
            lastError: ""
        }
        runBackgroundUpdateAttempt()
    }

    function runBackgroundUpdateAttempt() {
        var bg = activeBgUpdate
        if (!bg) return
        if (bg.tabId !== root.activeNavTabId || bg.navSeq !== root.activeNavSeq) {
            activeBgUpdate = null
            return
        }
        if (bg.nextFetch) {
            var nf = bg.nextFetch
            var nfOpts = Object.assign({}, nf.opts, {
                attempt: bg.attempt,
                bgUpdate: bg,
                skipDiskCache: bg.attempt > 0
            })
            startBasecampDownload(bg.tabId, bg.navSeq, nf.cid, nf.expectedSha256, bg.siteBase, nf.path, nf.manifestFiles || null, true, nfOpts)
            return
        }
        startBasecampDownload(bg.tabId, bg.navSeq, bg.targetRootCid, bg.targetRootSha, bg.siteBase, bg.requestedPath, null, false, {
            purpose: bg.siteType === "links" ? "links_dir" : "page",
            siteType: bg.siteType,
            requestedPath: bg.requestedPath,
            attempt: bg.attempt,
            bgUpdate: bg,
            skipDiskCache: bg.attempt > 0
        })
    }

    function retryActiveBackgroundUpdate() {
        var t = activeTab
        if (!t || !t.staleVersion) return
        var sv = t.staleVersion
        var idx = findTabIndexById(t.id)
        if (idx === -1) return
        replaceTabAt(idx, Logic.keepStaleOnUpdateFailureTabState(t, "loading", ""))
        forceStoragePeerRedial()
        if (storageBackend === "basecamp" && basecampStorageReady) {
            startBackgroundRootUpdate(
                t.id,
                t.navSeq,
                sv.targetRootCid,
                sv.targetRootSha256,
                t.siteBase,
                t.path || "/",
                (t.siteInfo && t.siteInfo.siteType) ? t.siteInfo.siteType : "",
                t.siteInfo
            )
            return
        }
        navigateInActiveTab(t.url, false)
    }

    function advanceBackgroundLinksWalk(bg, list) {
        if (!bg || bg !== root.activeBgUpdate || !bg.walk) return
        var walk = bg.walk
        var step = Logic.stepLinksResolve(list, walk.segments, walk.stepIndex, walk.trailingSlash)
        if (step.action === "not_found") {
            var bgListing = step.isDirectory ? Logic.folderListingHtml(bg.siteBase, step.canonicalUrlPath, step.folderEntries, step.folderTitle) : null
            if (bgListing) { // a folder with no index page: its entries, as in advanceLinksWalk
                swapInVerifiedBackgroundUpdate(bg, bgListing, {
                    mode: "links",
                    source: Logic.lezChunkHashFromCid(bg.targetRootCid) ? "LEZ" : "Logos Storage",
                    title: step.folderTitle || ("Files in " + step.canonicalUrlPath),
                    cid: bg.targetRootCid,
                    root_cid: bg.targetRootCid,
                    sha256: bg.targetRootSha,
                    root_sha256: bg.targetRootSha,
                    verified: true,
                    onChainVerified: false,
                    siteBase: bg.siteBase,
                    path: step.canonicalUrlPath,
                    files: folderEntriesToSidebar(step.canonicalUrlPath, step.folderEntries),
                })
                return
            }
            activeBgUpdate = null
            bgUpdateRetryTimer.stop()
            dispatchNotFound(bg.tabId, bg.navSeq, bg.requestedPath, bg.siteBase, false)
            return
        }
        if (step.action === "fetch_dir") {
            walk.depth += 1
            if (walk.depth > Logic.MAX_LINKS_DEPTH) {
                handleBackgroundUpdateFailure({ tabId: bg.tabId, navSeq: bg.navSeq, bgUpdate: bg }, "Folder nesting exceeds limit", true)
                return
            }
            if (!Logic.isEntryPinOk(step.cid, step.sha256)) {
                handleBackgroundUpdateFailure({ tabId: bg.tabId, navSeq: bg.navSeq, bgUpdate: bg }, "Unverified file skipped — subfolder has no pinned SHA-256 hash.", true)
                return
            }
            walk.stepIndex = step.nextIndex
            var cachedSub = Logic.isValidSha256(step.sha256)
                ? Logic.getCachedLinksEntry(linksCache, step.cid, step.sha256)
                : { hit: false }
            if (cachedSub.hit) {
                advanceBackgroundLinksWalk(bg, cachedSub.list)
                return
            }
            bg.attempt = 0
            bg.nextFetch = {
                cid: step.cid,
                expectedSha256: step.sha256 || "",
                path: bg.requestedPath,
                manifestFiles: null,
                opts: {
                    purpose: "links_dir",
                    requestedPath: bg.requestedPath,
                    attempt: 0,
                    bgUpdate: bg
                }
            }
            startBasecampDownload(bg.tabId, bg.navSeq, step.cid, step.sha256 || "", bg.siteBase, bg.requestedPath, null, true, bg.nextFetch.opts)
            return
        }
        if (!Logic.isEntryPinOk(step.entry.cid, step.entry.sha256)) {
            handleBackgroundUpdateFailure({ tabId: bg.tabId, navSeq: bg.navSeq, bgUpdate: bg }, "Unverified file skipped — entry has no pinned SHA-256 hash.", true)
            return
        }
        var sidebarFiles = folderEntriesToSidebar(step.canonicalDir, step.folderEntries)
        if (Logic.isBinaryDownloadPath(step.resolvedPath)) {
            var binHtml = "<!doctype html><html><body><h2>Binary Asset</h2><p>File: <code>" + Logic.escapeHtml(step.entry.name) + "</code></p><p><a href=\"cid://" + step.entry.cid + "\" download=\"" + Logic.escapeHtml(step.entry.name) + "\">Download " + Logic.escapeHtml(step.entry.name) + "</a></p></body></html>"
            swapInVerifiedBackgroundUpdate(bg, binHtml, {
                mode: "links",
                source: Logic.lezChunkHashFromCid(step.entry.cid) ? "LEZ" : "Logos Storage",
                title: step.entry.name,
                cid: step.entry.cid,
                root_cid: bg.targetRootCid,
                sha256: String(step.entry.sha256 || "").toLowerCase(),
                root_sha256: bg.targetRootSha,
                verified: true,
                onChainVerified: false,
                siteBase: bg.siteBase,
                path: step.resolvedPath,
                files: sidebarFiles,
            })
            return
        }
        bg.attempt = 0
        bg.nextFetch = {
            cid: step.entry.cid,
            expectedSha256: step.entry.sha256,
            path: step.resolvedPath,
            manifestFiles: sidebarFiles,
            opts: {
                purpose: "page",
                fromLinks: true,
                rootCid: bg.targetRootCid,
                rootSha256: bg.targetRootSha,
                requestedPath: bg.requestedPath,
                folderTitle: step.folderTitle || "",
                attempt: 0,
                bgUpdate: bg
            }
        }
        startBasecampDownload(bg.tabId, bg.navSeq, step.entry.cid, step.entry.sha256, bg.siteBase, step.resolvedPath, sidebarFiles, true, bg.nextFetch.opts)
    }

    function finishBackgroundUpdateBytes(dl, allBytes, actualHash, fromDiskCache) {
        var bg = dl.bgUpdate
        if (!bg || bg !== root.activeBgUpdate) return
        if (bg.tabId !== root.activeNavTabId || bg.navSeq !== root.activeNavSeq) return

        var strictDecoded = Logic.bytesToUtf8Strict(allBytes)
        var text = strictDecoded.ok ? strictDecoded.text : Logic.bytesToUtf8(allBytes)

        if (dl.purpose === "links_dir" || (!dl.manifestFiles && !dl.fromLinks && (dl.siteType === "links" || (strictDecoded.ok && Logic.isLinksListText(strictDecoded.text))))) {
            if (!strictDecoded.ok) {
                handleBackgroundUpdateFailure(dl, "invalid UTF-8 in lns-links/1 list: " + strictDecoded.error, true)
                return
            }
            var parsedList = Logic.parseLinksList(strictDecoded.text)
            if (!parsedList.ok) {
                handleBackgroundUpdateFailure(dl, "invalid lns-links/1 list: " + parsedList.error, true)
                return
            }
            Logic.boundedCacheSet(linksCache, actualHash, { list: parsedList, sha256: actualHash })
            if (!fromDiskCache) {
                persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
            }
            if (bg.walk === null) {
                bg.rootList = parsedList
                bg.manifest = null
                var norm = Logic.normalizePath(bg.requestedPath || "/")
                if (!norm.ok) {
                    handleBackgroundUpdateFailure(dl, norm.error, true)
                    return
                }
                bg.walk = {
                    segments: norm.segments,
                    trailingSlash: norm.trailingSlash,
                    stepIndex: 0,
                    depth: 0,
                    rootVerified: true
                }
            }
            advanceBackgroundLinksWalk(bg, parsedList)
            return
        }

        if (!dl.manifestFiles && !dl.fromLinks) {
            var manifest = Logic.tryParseManifestJson(text)
            if (manifest) {
                if (!fromDiskCache) {
                    persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
                }
                bg.manifest = manifest
                bg.rootList = null
                var filesList = []
                for (var p in manifest.files) {
                    filesList.push({
                        path: p,
                        cid: manifest.files[p].cid,
                        sha256: manifest.files[p].sha256 || "",
                        size: Number(manifest.files[p].size || 0)
                    })
                }
                var wantPath = bg.requestedPath && bg.requestedPath !== "/" ? bg.requestedPath : (manifest.index || "/index.html")
                var entry = manifest.files[wantPath] || (wantPath.charAt(wantPath.length - 1) === "/" ? manifest.files[wantPath + "index.html"] : manifest.files[wantPath + "/index.html"])
                if (!entry || !entry.cid) {
                    activeBgUpdate = null
                    bgUpdateRetryTimer.stop()
                    dispatchNotFound(bg.tabId, bg.navSeq, wantPath, bg.siteBase, false)
                    return
                }
                if (!Logic.isEntryPinOk(entry.cid, entry.sha256)) {
                    handleBackgroundUpdateFailure(dl, "Unverified file skipped — manifest entry has no pinned SHA-256 hash.", true)
                    return
                }
                bg.attempt = 0
                bg.nextFetch = {
                    cid: entry.cid,
                    expectedSha256: entry.sha256 || "",
                    path: wantPath,
                    manifestFiles: filesList,
                    opts: {
                        purpose: "page",
                        rootCid: bg.targetRootCid,
                        rootSha256: bg.targetRootSha,
                        requestedPath: wantPath,
                        attempt: 0,
                        bgUpdate: bg
                    }
                }
                startBasecampDownload(bg.tabId, bg.navSeq, entry.cid, entry.sha256 || "", bg.siteBase, wantPath, filesList, true, bg.nextFetch.opts)
                return
            }
            if (bg.requestedPath && bg.requestedPath !== "/" && bg.requestedPath !== "/index.html") {
                activeBgUpdate = null
                bgUpdateRetryTimer.stop()
                dispatchNotFound(bg.tabId, bg.navSeq, bg.requestedPath, bg.siteBase, true)
                return
            }
        }

        if (!fromDiskCache) {
            persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
        }
        swapInVerifiedBackgroundUpdate(bg, text, {
            mode: dl.fromLinks ? "links" : (dl.manifestFiles ? "manifest" : "single"),
            source: dl.source || (Logic.lezChunkHashFromCid(dl.cid) ? "LEZ" : "Logos Storage"),
            title: dl.folderTitle || "",
            cid: dl.cid,
            root_cid: bg.targetRootCid,
            sha256: actualHash,
            root_sha256: bg.targetRootSha,
            verified: true,
            onChainVerified: false,
            siteBase: bg.siteBase,
            path: dl.path,
            files: dl.manifestFiles || [],
            lezChunkInfo: dl.lezChunkInfo || null,
        })
    }

    // Security (Round 3 Finding 2): swapping in a verified new version starts a NEW navigation
    // sequence. Every download, render, CSS wait, image, and font still in flight for the cached
    // older version is keyed to the old sequence and is dropped, so nothing from the old root can
    // draw into the new verified page.
    function startFreshNavSeqForTab(tabId, extraPatch) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return -1
        var updated = Logic.advanceTabNavSeq(tabs[idx], extraPatch)
        replaceTabAt(idx, updated)
        if (activeNavTabId === tabId) {
            resetActiveNavigationState()
            closePageGame(tabId)
            activeNavSeq = updated.navSeq
        }
        return updated.navSeq
    }

    function swapInVerifiedBackgroundUpdate(bg, rawHtml, pageMeta) {
        if (!bg || bg !== root.activeBgUpdate) return
        if (bg.tabId !== root.activeNavTabId || bg.navSeq !== root.activeNavSeq) return
        var newRootList = bg.rootList
        var newManifest = bg.manifest
        var freshSeq = startFreshNavSeqForTab(bg.tabId, { rawHtml: "", fetchRoute: String(bg.fetchRoute || "") })
        if (freshSeq < 0) return
        activeRootList = newRootList
        activeManifest = newManifest
        beginHtmlRenderWithParallelAssets(bg.tabId, freshSeq, rawHtml, pageMeta, bg.siteInfo)
    }

    function handleBackgroundUpdateFailure(dl, rawErrorDetail, isVerificationFailure) {
        var bg = dl ? dl.bgUpdate : null
        if (!bg || bg !== root.activeBgUpdate) return
        if (bg.tabId !== root.activeNavTabId || bg.navSeq !== root.activeNavSeq) return
        var detail = String(rawErrorDetail || "Storage fetch failed")
        bg.lastError = detail
        var idx = findTabIndexById(bg.tabId)
        if (isVerificationFailure || Logic.isNonRetryableStorageError(detail)) {
            activeBgUpdate = null
            bgUpdateRetryTimer.stop()
            if (idx !== -1 && tabs[idx].navSeq === bg.navSeq && tabs[idx].staleVersion) {
                replaceTabAt(idx, Logic.keepStaleOnUpdateFailureTabState(tabs[idx], "verification_failed", detail))
            }
            return
        }
        if (bg.attempt < bg.maxRetries) {
            bg.attempt += 1
            forceStoragePeerRedial()
            bgUpdateRetryTimer.interval = Logic.getStorageRetryDelayMs(bg.attempt)
            bgUpdateRetryTimer.restart()
            return
        }
        activeBgUpdate = null
        bgUpdateRetryTimer.stop()
        if (idx !== -1 && tabs[idx].navSeq === bg.navSeq && tabs[idx].staleVersion) {
            replaceTabAt(idx, Logic.keepStaleOnUpdateFailureTabState(tabs[idx], "failed", detail))
        }
    }

    function handleStorageFetchFailure(dl, rawErrorDetail) {
        if (!dl) return
        if (!navLive(dl)) return
        var detail = String(rawErrorDetail || "Storage fetch failed")
        if (dl.bgUpdate) {
            handleBackgroundUpdateFailure(dl, detail, false)
            return
        }
        if (Logic.isNonRetryableStorageError(detail)) {
            activeWalk = null
            var shown = detail.toLowerCase().indexOf("private route unavailable") === 0
                ? detail
                : Logic.formatStorageFetchError(dl.cid, dl.requestedPath || dl.path || "/", detail)
            dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.requestedPath || dl.path || "/", shown)
            return
        }
        var curAttempt = Number(dl.attempt || 0)
        if (curAttempt < Logic.STORAGE_MAX_RETRIES) {
            var nextAttempt = curAttempt + 1
            var delayMs = Logic.getStorageRetryDelayMs(nextAttempt)
            notice = Logic.formatStorageRetryNotice(nextAttempt, Logic.STORAGE_MAX_RETRIES, delayMs)
            // Reconnect storage peers after a Storage failure before retrying
            forceStoragePeerRedial()
            pendingStorageRetry = {
                tabId: dl.tabId,
                navSeq: dl.navSeq,
                cid: dl.cid,
                expectedSha256: dl.expectedSha256,
                siteBase: dl.siteBase,
                path: dl.path,
                manifestFiles: dl.manifestFiles,
                rootVerified: dl.rootVerified,
                opts: {
                    purpose: dl.purpose,
                    fromLinks: dl.fromLinks,
                    rootCid: dl.rootCid,
                    rootSha256: dl.rootSha256,
                    requestedPath: dl.requestedPath,
                    siteType: dl.siteType,
                    folderTitle: dl.folderTitle,
                    attempt: nextAttempt,
                    skipDiskCache: true
                }
            }
            storageRetryTimer.interval = delayMs
            storageRetryTimer.restart()
            return
        }
        activeWalk = null
        var exhaustedMsg = Logic.formatExhaustedStorageError({
            cid: dl.cid,
            path: dl.requestedPath || dl.path || "/",
            attempts: curAttempt + 1,
            peersConnected: lastConnectedPeerCount,
            peersTotal: lastAttemptedPeerCount,
            usingDefaultSeed: usingDefaultStoragePeers,
            lastError: detail
        })
        dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.requestedPath || dl.path || "/", exhaustedMsg)
    }

    function runPendingStorageRetry() {
        var r = pendingStorageRetry
        pendingStorageRetry = null
        if (!r) return
        if (r.tabId !== root.activeNavTabId || r.navSeq !== root.activeNavSeq) return
        startBasecampDownload(
            r.tabId,
            r.navSeq,
            r.cid,
            r.expectedSha256,
            r.siteBase,
            r.path,
            r.manifestFiles,
            r.rootVerified,
            r.opts
        )
    }

    function renderHtmlStatic(tabId, navSeq, rawHtml, sheetsMap, meta, siteInfoObj) {
        var vpW = String(currentViewportWidth())
        var sheetsJson = JSON.stringify(sheetsMap || {})
        var safeMeta = Object.assign({}, meta, {
            rawHtml: rawHtml,
            stylesheetsMap: sheetsMap || Logic.createSafeMap(),
        })
        callCore("lns_browser_core", "render_static_page", [rawHtml, sheetsJson, meta.siteBase || "", meta.path || "/", vpW, mediaSchemeParam], function(doc) {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            attachNativeStaticPage(tabId, navSeq, doc, safeMeta, siteInfoObj)
        }, function() {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            var fb = Logic.buildFallbackStaticTree(rawHtml, meta.siteBase || "", meta.path || "/", colorSchemeName)
            attachNativeStaticPage(tabId, navSeq, fb, safeMeta, siteInfoObj)
        })
    }

    function rerenderTabStatic(tabId, navSeq, newWidth) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq || !t.rawHtml) return
        var vpW = String(Math.max(320, Math.round(newWidth || currentViewportWidth())))
        var sheetsJson = JSON.stringify(t.stylesheetsMap || {})
        callCore("lns_browser_core", "render_static_page", [t.rawHtml, sheetsJson, t.siteBase || "", t.path || "/", vpW, mediaSchemeParam], function(doc) {
            var curIdx = findTabIndexById(tabId)
            if (curIdx === -1) return
            var cur = tabs[curIdx]
            if (!cur || cur.navSeq !== navSeq) return
            var patched = Logic.patchStaticDocAssets(doc, cur.imageDataMap, cur.fontUrlMap)
            patchTabById(tabId, { staticDoc: patched })
            queueStaticAssetsForTab(tabId, navSeq, patched)
        }, function() {}, 15000)
    }

    // ── Verified `lns-links/1` Tree Walk & Asset Fetcher (Basecamp Storage) ─
    function folderEntriesToSidebar(dirPrefix, entries) {
        var base = String(dirPrefix || "/").replace(/\/+$/, "")
        var list = Logic.toArray(entries)
        var out = []
        for (var i = 0; i < list.length; i++) {
            var e = list[i]
            var suffix = e.kind === "dir" ? "/" : ""
            out.push({
                path: (base ? base + "/" : "/") + e.name + suffix,
                name: e.name,
                kind: e.kind,
                cid: e.cid,
                sha256: e.sha256 || ""
            })
        }
        return out
    }

    function startLinksWalk(tabId, navSeq, rootList, siteBase, rawPath, rootCid, rootSha256, rootVerified, siteInfoObj) {
        activeRootList = rootList
        activeManifest = null
        var norm = Logic.normalizePath(rawPath || "/")
        if (!norm.ok) {
            dispatchStorageError(tabId, navSeq, rootCid || "", rawPath || "/", norm.error)
            return
        }
        activeWalk = {
            tabId: tabId,
            navSeq: navSeq,
            siteBase: siteBase,
            siteInfo: siteInfoObj,
            rootCid: rootCid || "",
            rootSha256: rootSha256 || "",
            rootVerified: !!rootVerified,
            segments: norm.segments,
            trailingSlash: norm.trailingSlash,
            stepIndex: 0,
            requestedPath: norm.path,
            depth: 0
        }
        advanceLinksWalk(rootList)
    }

    function advanceLinksWalk(list) {
        var walk = activeWalk
        if (!walk) return
        var step = Logic.stepLinksResolve(list, walk.segments, walk.stepIndex, walk.trailingSlash)
        if (step.action === "not_found") {
            activeWalk = null
            // a folder with no index page lists what it holds; only an empty one is "No such page"
            var listing = step.isDirectory ? Logic.folderListingHtml(walk.siteBase, step.canonicalUrlPath, step.folderEntries, step.folderTitle) : null
            if (listing) {
                renderHtmlStatic(walk.tabId, walk.navSeq, listing, Logic.createSafeMap(), {
                    mode: "links",
                    source: Logic.lezChunkHashFromCid(walk.rootCid) ? "LEZ" : "Logos Storage",
                    title: step.folderTitle || ("Files in " + step.canonicalUrlPath),
                    cid: walk.rootCid,
                    root_cid: walk.rootCid,
                    sha256: walk.rootSha256,
                    root_sha256: walk.rootSha256,
                    verified: walk.rootVerified,
                    onChainVerified: false,
                    siteBase: walk.siteBase,
                    path: step.canonicalUrlPath,
                    files: folderEntriesToSidebar(step.canonicalUrlPath, step.folderEntries),
                }, walk.siteInfo)
                return
            }
            dispatchNotFound(walk.tabId, walk.navSeq, walk.requestedPath, walk.siteBase, false)
            return
        }
        if (step.action === "fetch_dir") {
            walk.depth += 1
            if (walk.depth > Logic.MAX_LINKS_DEPTH) {
                activeWalk = null
                dispatchStorageError(walk.tabId, walk.navSeq, step.cid, walk.requestedPath, "Folder nesting exceeds limit")
                return
            }
            if (!Logic.isEntryPinOk(step.cid, step.sha256)) {
                activeWalk = null
                dispatchStorageError(walk.tabId, walk.navSeq, step.cid, walk.requestedPath, "Unverified file skipped — subfolder has no pinned SHA-256 hash.")
                return
            }
            walk.stepIndex = step.nextIndex
            var cachedSub = Logic.isValidSha256(step.sha256)
                ? Logic.getCachedLinksEntry(linksCache, step.cid, step.sha256)
                : { hit: false }
            if (cachedSub.hit) {
                advanceLinksWalk(cachedSub.list)
                return
            }
            startBasecampDownload(walk.tabId, walk.navSeq, step.cid, step.sha256 || "", walk.siteBase, walk.requestedPath, null, walk.rootVerified, {
                purpose: "links_dir",
                requestedPath: walk.requestedPath,
                stagePath: "/" + walk.segments.slice(0, walk.stepIndex).join("/")
            })
            return
        }
        activeWalk = null
        // 0.4.13: warm the rest of this folder (and the site's root folder) for the next click.
        pendingPrewarm = { tabId: walk.tabId, navSeq: walk.navSeq, lists: [list, activeRootList] }
        runPendingPrewarm()
        if (!Logic.isEntryPinOk(step.entry.cid, step.entry.sha256)) {
            dispatchStorageError(walk.tabId, walk.navSeq, step.entry.cid, step.resolvedPath, "Unverified file skipped — entry has no pinned SHA-256 hash.")
            return
        }
        var sidebarFiles = folderEntriesToSidebar(step.canonicalDir, step.folderEntries)
        if (Logic.isBinaryDownloadPath(step.resolvedPath)) {
            var binSource = Logic.lezChunkHashFromCid(step.entry.cid) ? "LEZ" : "Logos Storage"
            if (Logic.isPdfPath(step.resolvedPath)) {
                attachNativePdfPage(walk.tabId, walk.navSeq, {
                    cid: step.entry.cid,
                    sha256: step.entry.sha256 || "",
                    filename: step.entry.name,
                    source: binSource,
                    path: step.resolvedPath,
                    size: Number(step.entry.size || 0),
                }, {
                    mode: "links",
                    source: binSource,
                    title: step.entry.name,
                    cid: step.entry.cid,
                    root_cid: walk.rootCid,
                    sha256: step.entry.sha256 || "",
                    root_sha256: walk.rootSha256,
                    verified: walk.rootVerified,
                    onChainVerified: false,
                    siteBase: walk.siteBase,
                    path: step.resolvedPath,
                    files: sidebarFiles,
                }, walk.siteInfo)
                return
            }
            var binHtml = "<!doctype html><html><body><h2>Binary Asset</h2><p>File: <code>" + Logic.escapeHtml(step.entry.name) + "</code></p><p><a href=\"cid://" + step.entry.cid + "\" download=\"" + Logic.escapeHtml(step.entry.name) + "\">Download " + Logic.escapeHtml(step.entry.name) + "</a></p></body></html>"
            renderHtmlStatic(walk.tabId, walk.navSeq, binHtml, Logic.createSafeMap(), {
                mode: "links",
                source: binSource,
                title: step.entry.name,
                cid: step.entry.cid,
                root_cid: walk.rootCid,
                sha256: step.entry.sha256 || "",
                root_sha256: walk.rootSha256,
                verified: walk.rootVerified,
                onChainVerified: false,
                siteBase: walk.siteBase,
                path: step.resolvedPath,
                files: sidebarFiles,
            }, walk.siteInfo)
            return
        }
        startBasecampDownload(walk.tabId, walk.navSeq, step.entry.cid, step.entry.sha256 || "", walk.siteBase, step.resolvedPath, sidebarFiles, walk.rootVerified, {
            purpose: "page",
            fromLinks: true,
            rootCid: walk.rootCid,
            rootSha256: walk.rootSha256,
            requestedPath: walk.requestedPath,
            folderTitle: step.folderTitle || ""
        })
    }

    // ── Fetch route (0.4.11, reworked in 0.4.13) ───────────────────────────────────────────
    // Private probe: an asynchronous private (Mix-only) manifest fetch. It never asks directly
    // connected peers, so a failed probe reveals nothing to them. Coalesced per CID; times out
    // after Logic.MIX_PROBE_TIMEOUT_MS. Mix found down is remembered for the session
    // (Logic.MIX_DOWN_REMEMBER_MS) and re-checked in the background (startBackgroundMixProbe).
    function runPrivateProbe(cid, onDone) {
        var key = String(cid || "")
        var existing = mixProbes[key]
        if (existing) {
            existing.waiters.push(onDone)
            return
        }
        mixProbes[key] = { cid: key, startedAt: Date.now(), waiters: [onDone] }
        if (!mixProbeSweepTimer.running) mixProbeSweepTimer.start()
        Logic.noteManifestRequest(manifestLedger, key, true)
        callCore("lns_browser_core", "storage_download_manifest", [key, "true", "false"], function() {}, function(err) {
            Logic.dropManifestRequest(manifestLedger, key, true)
            var why = String(err || "the private manifest fetch was refused")
            settlePrivateProbe(key, false, why, Logic.isMixRouteDetail(why) ? "down" : "file")
        }, Logic.MIX_PROBE_TIMEOUT_MS + 2000)
    }

    // mode: "answer" (Mix answered), "down" (Mix is down: remember it, settle every probe),
    // "file" (this file could not come privately; Mix state unchanged), "inconclusive".
    function settlePrivateProbe(cid, ok, detail, mode) {
        var probe = mixProbes[cid]
        if (!probe) return
        delete mixProbes[cid]
        var m = String(mode || (ok ? "answer" : "down"))
        if (m === "answer" && ok) mixRouteState = Logic.nextMixState(mixRouteState, true, Date.now())
        if (m === "down") markMixDown(detail)
        console.log("lns_browser: private route (Mix) " + (ok ? "answered" : ("unavailable (" + m + "): " + detail)) + " for " + Logic.shortHash(cid))
        for (var i = 0; i < probe.waiters.length; i++) probe.waiters[i](ok, detail)
        if (!ok && m === "down") {
            var others = Object.keys(mixProbes)
            for (var j = 0; j < others.length; j++) settlePrivateProbe(others[j], false, "the private route (Mix) is unavailable", "down")
        }
        if (Object.keys(mixProbes).length === 0 && Object.keys(directManifestWaits).length === 0) mixProbeSweepTimer.stop()
    }

    // storageDownloadManifestDone: matched to the request that caused it (see Logic.attributeManifestEvent).
    function onManifestEvent(cid, ok, detail, manifest) {
        if (ok && manifest && Number(manifest.datasetSize) > 0) {
            var sizes = manifestSizes
            sizes[cid] = Number(manifest.datasetSize)
        }
        var a = Logic.attributeManifestEvent(manifestLedger, cid, ok, detail)
        if (bgMixProbe && bgMixProbe.cid === cid) {
            var verdict = Logic.backgroundProbeVerdict(ok, detail)
            console.log("lns_browser: background Mix check: " + verdict + (ok ? "" : (" (" + detail + ")")) + " after " + Math.round((Date.now() - bgMixProbe.startedAt) / 1000) + " s")
            bgMixProbe = null
            if (verdict === "up") mixRouteState = Logic.nextMixState(mixRouteState, true, Date.now())
            else markMixDown(detail)
            return
        }
        if (a.mixDown) markMixDown(detail)
        if (a.target === "direct") {
            settleDirectManifest(cid, ok, detail)
            if (a.settleProbeInconclusive) settlePrivateProbe(cid, false, "the file arrived through the direct lookup", "inconclusive")
            return
        }
        if (a.target === "private") {
            if (mixProbes[cid]) {
                if (ok && a.settleProbeInconclusive) settlePrivateProbe(cid, false, "this file was also asked for directly", "inconclusive")
                else if (ok) settlePrivateProbe(cid, true, "", "answer")
                else settlePrivateProbe(cid, false, detail, a.mixDown ? "down" : "file")
                return
            }
            // A late answer to a probe the browser stopped waiting for.
            if (a.mixUp) mixRouteState = Logic.nextMixState(mixRouteState, true, Date.now())
            return
        }
        console.log("lns_browser: manifest event with no open request for " + Logic.shortHash(cid) + " (" + (ok ? "ok" : detail) + ")")
    }

    // A background Mix check: a private manifest fetch of a made-up CID. While Mix is down,
    // Storage answers with a Mix error; once Mix works it answers "not found" instead.
    function startBackgroundMixProbe() {
        if (bgMixProbe && Date.now() - bgMixProbe.startedAt < Logic.MIX_BG_PROBE_MAX_MS) return
        if (!bridgeReady || storageBackend !== "basecamp" || !basecampStorageReady) return
        var rnd = []
        for (var i = 0; i < 32; i++) rnd.push(Math.floor(Math.random() * 256))
        var cid = Logic.makeProbeCid(rnd)
        if (!cid) return
        bgMixProbe = { cid: cid, startedAt: Date.now() }
        Logic.noteManifestRequest(manifestLedger, cid, true)
        callCore("lns_browser_core", "storage_download_manifest", [cid, "true", "false"], function() {}, function(err) {
            Logic.dropManifestRequest(manifestLedger, cid, true)
            if (bgMixProbe && bgMixProbe.cid === cid) bgMixProbe = null
            console.log("lns_browser: background Mix check could not start: " + err)
        }, 10000)
    }

    function sweepPrivateProbes() {
        var now = Date.now()
        var keys = Object.keys(mixProbes)
        for (var i = 0; i < keys.length; i++) {
            var p = mixProbes[keys[i]]
            if (p && now - p.startedAt >= Logic.MIX_PROBE_TIMEOUT_MS) {
                // Storage keeps trying Mix for ~30 s; the ledger keeps that request open, so its
                // late answer can't be taken for a direct one.
                settlePrivateProbe(keys[i], false, "no answer within " + Math.round(Logic.MIX_PROBE_TIMEOUT_MS / 1000) + " s", "down")
            }
        }
        var dkeys = Object.keys(directManifestWaits)
        for (var j = 0; j < dkeys.length; j++) {
            var w = directManifestWaits[dkeys[j]]
            if (w && now - w.startedAt >= Logic.DIRECT_MANIFEST_TIMEOUT_MS) {
                settleDirectManifest(dkeys[j], false, Logic.formatNotFoundOnNetwork(now - w.startedAt))
            }
        }
        if (Object.keys(mixProbes).length === 0 && Object.keys(directManifestWaits).length === 0) mixProbeSweepTimer.stop()
    }

    // Direct route: an asynchronous direct manifest lookup first (coalesced per CID), so a slow
    // Storage lookup is not cut off by the 30 s download start or the 20 s bridge limit.
    // onDone may be null (a prewarm: the manifest just lands in the local Storage node).
    function fetchDirectManifest(cid, onDone) {
        var key = String(cid || "")
        var existing = directManifestWaits[key]
        if (existing) {
            if (onDone) existing.waiters.push(onDone)
            return
        }
        directManifestWaits[key] = { cid: key, startedAt: Date.now(), waiters: onDone ? [onDone] : [] }
        if (!mixProbeSweepTimer.running) mixProbeSweepTimer.start()
        Logic.noteManifestRequest(manifestLedger, key, false)
        callCore("lns_browser_core", "storage_download_manifest", [key, "false", "false"], function() {}, function(err) {
            Logic.dropManifestRequest(manifestLedger, key, false)
            settleDirectManifest(key, false, String(err || "the direct manifest fetch was refused"))
        }, 15000)
    }

    function settleDirectManifest(cid, ok, detail) {
        var w = directManifestWaits[cid]
        if (!w) return
        delete directManifestWaits[cid]
        console.log("lns_browser: direct manifest " + (ok ? "found" : ("not found: " + detail)) + " for " + Logic.shortHash(cid) + " after " + Math.round((Date.now() - w.startedAt) / 1000) + " s")
        for (var i = 0; i < w.waiters.length; i++) w.waiters[i](ok, detail)
        if (w.prewarm) prewarmDone()
    }

    function markMixDown(why) {
        var wasDown = mixRouteState.downUntil > Date.now()
        mixRouteState = Logic.nextMixState(mixRouteState, false, Date.now())
        if (!wasDown) console.log("lns_browser: private route (Mix) is down (" + String(why || "") + "); fetching directly for this session, re-checking in the background")
        runPendingPrewarm()
    }

    // Calls onRoute("private" | "direct") or onRefuse(message). Never fetches directly while
    // privateOnlyFetch is on (the core refuses that too). onStage("mix" | "find"), if given,
    // hears which step is running, for the status lines.
    function withStorageRoute(cid, onRoute, onRefuse, onStage) {
        var backend = storageBackend === "http" ? "http" : "basecamp"
        var decision = Logic.decideFetchRoute(mixRouteState, Date.now(), privateOnlyFetch, backend)
        var stage = function(step) { if (typeof onStage === "function") onStage(step) }
        if (decision === "refuse") {
            onRefuse(Logic.formatPrivateRouteUnavailable())
            return
        }
        var goDirect = function() {
            if (backend === "http") {
                onRoute("direct")
                return
            }
            stage("find")
            fetchDirectManifest(cid, function(ok, detail) {
                if (ok) onRoute("direct")
                else onRefuse(String(detail || "Storage found no peer with this file"))
            })
        }
        if (decision === "direct") {
            goDirect()
            return
        }
        stage("mix")
        runPrivateProbe(cid, function(ok) {
            var route = Logic.routeAfterProbe(ok, privateOnlyFetch)
            if (route === "refuse") {
                onRefuse(Logic.formatPrivateRouteUnavailable())
                return
            }
            if (route === "direct") {
                goDirect()
                return
            }
            onRoute(route)
        })
    }

    // ── Prewarm (0.4.13): while pages are fetched directly, ask Storage for the manifests of the
    // current folder's pages, stylesheets and media and of its subfolder lists, a few at a time, so the
    // next click doesn't wait for Storage's ~30 s provider lookup. Same site, same direct route as
    // the page itself (already labelled DIRECT); never while Mix works or Only fetch privately is on.
    function runPendingPrewarm() {
        var pw = pendingPrewarm
        if (!pw || !navLive(pw)) return
        if (!Logic.shouldPrewarm(mixRouteState, Date.now(), privateOnlyFetch, storageBackend)) return
        pendingPrewarm = null
        for (var i = 0; i < pw.lists.length; i++) {
            if (pw.lists[i]) prewarmFolder(pw.tabId, pw.navSeq, pw.lists[i], 0)
        }
    }

    // The loading screen's live status line (which step, which file, how long, how many bytes).
    function setLoadStage(tabId, navSeq, stage) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        var prev = t.loadStage || null
        var next = Object.assign({}, stage || {})
        // Keep the step's start time while the same step continues for the same file.
        if (prev && prev.step === next.step && prev.file === next.file && prev.startedAt) next.startedAt = prev.startedAt
        if (!next.startedAt) next.startedAt = Date.now()
        patchTabById(tabId, { loadStage: next })
    }

    function prewarmFolder(tabId, navSeq, list, depth) {
        if (!Logic.shouldPrewarm(mixRouteState, Date.now(), privateOnlyFetch, storageBackend)) return
        if (!bridgeReady || !basecampStorageReady) return
        var sel = Logic.selectPrewarmEntries(list)
        var st = prewarmState
        var navKey = tabId + ":" + navSeq
        if (st.navKey !== navKey) {
            // Per navigation: the caps and the folder lists; per session: files already asked for.
            st.navKey = navKey
            st.files = 0
            st.dirs = 0
            st.dirSeen = ({})
        }
        for (var i = 0; i < sel.files.length; i++) {
            var f = sel.files[i]
            if (st.seen[f.cid] || st.files >= Logic.PREWARM_MAX_FILES) continue
            st.seen[f.cid] = true
            st.files += 1
            st.queue.push(f.cid)
        }
        for (var j = 0; j < sel.dirs.length && depth < 2; j++) {
            var d = sel.dirs[j]
            var dk = d.cid + "|" + String(d.sha256).toLowerCase()
            if (st.dirSeen[dk] || st.dirs >= Logic.PREWARM_MAX_DIRS) continue
            st.dirSeen[dk] = true
            st.dirs += 1
            var cached = Logic.getCachedLinksEntry(linksCache, d.cid, d.sha256)
            if (cached.hit) {
                prewarmFolder(tabId, navSeq, cached.list, depth + 1)
                continue
            }
            prewarmDir(tabId, navSeq, d, depth + 1)
        }
        pumpPrewarm()
    }

    // Folder lists are tiny: fetch and verify them now (same path as a page's folder lookups),
    // so the walk later finds them in the verified cache, then warm their files.
    function prewarmDir(tabId, navSeq, entry, depth) {
        var waitKey = entry.cid + "|" + String(entry.sha256).toLowerCase()
        var waiter = {
            onDir: function(parsed) {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                prewarmFolder(tabId, navSeq, parsed, depth)
            },
            onError: function() {}
        }
        var waiting = Logic.safeMapGet(pendingDirResolves, waitKey)
        if (waiting) {
            waiting.push(waiter)
            return
        }
        Logic.safeMapSet(pendingDirResolves, waitKey, [waiter])
        startBasecampDownload(tabId, navSeq, entry.cid, entry.sha256, readerSiteBase, "/" + String(entry.name || ""), null, false, {
            purpose: "asset_dir",
            dirWaitKey: waitKey,
        })
    }

    function pumpPrewarm() {
        var st = prewarmState
        while (st.inFlight < Logic.PREWARM_CONCURRENCY && st.queue.length > 0) {
            var cid = st.queue.shift()
            if (directManifestWaits[cid] || Logic.openManifestRequests(manifestLedger, cid, false) > 0) continue
            st.inFlight += 1
            fetchDirectManifest(cid, null)
            if (directManifestWaits[cid]) directManifestWaits[cid].prewarm = true
            else st.inFlight -= 1
        }
    }

    function prewarmDone() {
        prewarmState.inFlight = Math.max(0, prewarmState.inFlight - 1)
        pumpPrewarm()
    }

    // The page's route is "direct" as soon as one of its files came directly (sticky per navigation).
    function noteFetchRoute(tabId, navSeq, route) {
        if (!route) return
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        var merged = Logic.mergeFetchRoute(t.fetchRoute, route)
        if (merged !== String(t.fetchRoute || "")) patchTabById(tabId, { fetchRoute: merged })
    }

    function takeIgnoredDoneFailure(sid) {
        var n = Number(ignoredDoneFailures[sid] || 0)
        if (n <= 0) return false
        if (n === 1) delete ignoredDoneFailures[sid]
        else ignoredDoneFailures[sid] = n - 1
        return true
    }

    function issueStorageDownload(dl) {
        dl.startedAt = Date.now()
        if (dl.stageFile) setLoadStage(dl.tabId, dl.navSeq, { step: "download", file: dl.stageFile, bytes: 0, total: Number(manifestSizes[dl.cid] || 0) })
        var dlId = Logic.registerActiveDownload(activeDownloads, dl)
        if (!downloadSweepTimer.running) downloadSweepTimer.start()
        // Security (Finding 11): never advertised; private (Mix) unless the route fell back to direct.
        var isPriv = dl.route === "private" ? "true" : "false"
        callCore("lns_browser_core", "storage_download_chunks", [dl.cid, "false", "65536", isPriv, "false"], function() {}, function(err) {
            if (!navLive(dl)) return
            var failedDl = Logic.removeActiveDownload(activeDownloads, dlId) || dl
            if (!hasActiveDownloads()) downloadSweepTimer.stop()
            if (fallBackToDirect(failedDl, err, false)) return
            if (failedDl.purpose === "asset") {
                failAssetDownloadWaiters(failedDl)
                return
            }
            if (failedDl.purpose === "asset_dir") {
                failDirResolveWaiters(failedDl.dirWaitKey)
                return
            }
            handleStorageFetchFailure(failedDl, err)
        }, dl.timeoutMs + 5000)
    }

    // A private download that failed after a good probe: try the same file directly, once.
    function fallBackToDirect(dl, detail, inFlight) {
        if (!dl || dl.route !== "private" || privateOnlyFetch) return false
        if (!Logic.isRouteFailureDetail(detail)) return false
        if (!navLive(dl)) return false
        markMixDown(String(detail || ""))
        if (inFlight) {
            var sid = String(dl.sessionId || dl.cid)
            ignoredDoneFailures[sid] = Number(ignoredDoneFailures[sid] || 0) + 1
            callCore("storage_module", "downloadCancel", [sid], function() {}, function() {}, 5000)
        }
        dl.route = "direct"
        dl.chunks = []
        dl.receivedBytes = 0
        dl.isSniffedSvg = false
        issueStorageDownload(dl)
        return true
    }

    function setPrivateOnlyFetch(on) {
        privateOnlyFetch = !!on
        notice = privateOnlyFetch
            ? "Only fetch privately (Mix) is on: when Mix can't be reached, sites don't load."
            : "Only fetch privately (Mix) is off: when Mix can't be reached, the browser fetches directly and says so."
        if (!bridgeReady) return
        callCore("lns_browser_core", "config_set", [JSON.stringify({ private_only: privateOnlyFetch })], function(v) {
            if (v && typeof v.private_only === "boolean") privateOnlyFetch = v.private_only
        }, function(err) {
            problem = "Could not save the Only fetch privately setting: " + err
        }, 5000)
    }

    function startBasecampDownload(tabId, navSeq, cid, expectedSha256, siteBase, path, manifestFiles, rootVerified, opts) {
        var extra = opts || {}
        var purpose = extra.purpose || "page"
        var expLower = String(expectedSha256 || "").trim().toLowerCase()
        var isLezCid = Boolean(Logic.lezChunkHashFromCid(cid))
        if (!Logic.isEntryPinOk(cid, expLower)) {
            if (purpose === "asset" && extra.task) {
                noteSkippedUnverifiedAsset(tabId, navSeq)
                failPrefetchTask(extra.task)
                return
            }
            if (purpose === "asset_dir") {
                failDirResolveWaiters(extra.dirWaitKey || cid)
                return
            }
            activeWalk = null
            dispatchStorageError(tabId, navSeq, cid, extra.requestedPath || path || "/", "Unverified file skipped — missing pinned 64-hex SHA-256 hash.")
            return
        }
        // Per-asset byte caps (Finding 16; lez-chunk pages/files use the 128 MiB browser cap)
        var maxBytes = 4 * 1024 * 1024
        if (purpose === "links_dir" || purpose === "asset_dir") {
            maxBytes = Logic.MAX_LINKS_LIST_BYTES
        } else if (purpose === "page") {
            maxBytes = isLezCid ? (128 * 1024 * 1024) : (512 * 1024)
        } else if (extra.assetKind === "css") {
            maxBytes = 256 * 1024
        } else if (extra.assetKind === "game_level") {
            maxBytes = 512 * 1024 // One level file of a split game (hpk.mjs LIMITS.maxLevelFileBytes)
        } else if (extra.assetKind === "game_art") {
            maxBytes = 2 * 1024 * 1024 // One art bundle of a split v3 game (hpk.mjs V3_CAPS.artBytes, the whole game's cap)
        } else if (extra.assetKind === "image" && Logic.isSvgPath(path)) {
            maxBytes = 64 * 1024
        }
        var dlAttempt = Number(extra.attempt || 0)
        var mainDoc = (purpose === "page" || purpose === "links_dir") && !extra.bgUpdate
        var stageFile = Logic.loadStageFileLabel(extra.stagePath !== undefined ? extra.stagePath : (purpose === "page" ? path : "/"), purpose)
        var dl = {
            tabId: tabId,
            navSeq: navSeq,
            game: !!(extra.game || (extra.task && extra.task.game)), // a game file: kept while its game plays (navLive)
            cid: cid,
            isLezCid: isLezCid,
            source: isLezCid ? "LEZ" : "Logos Storage",
            chunkProgram: String(extra.chunkProgram || (readerSiteInfo && readerSiteInfo.chunkProgram) || ""),
            contentType: "",
            filename: "",
            lezChunkInfo: null,
            sessionId: cid,
            expectedSha256: expLower,
            siteBase: siteBase,
            path: path || "/",
            requestedPath: extra.requestedPath || path || "/",
            chunks: [],
            receivedBytes: 0,
            maxBytes: maxBytes,
            isSniffedSvg: false,
            manifestFiles: manifestFiles || null,
            rootVerified: !!rootVerified,
            rootCid: extra.rootCid || cid,
            rootSha256: extra.rootSha256 || "",
            purpose: purpose,
            dirWaitKey: extra.dirWaitKey || (cid + "|" + expLower),
            fromLinks: !!extra.fromLinks,
            siteType: extra.siteType || "",
            folderTitle: extra.folderTitle || "",
            assetKind: extra.assetKind || "",
            assetKey: extra.assetKey || "",
            waiters: extra.task ? [Object.assign({}, extra.task, { expectedSha256: expLower })] : [],
            attempt: dlAttempt,
            timeoutMs: Logic.getStorageDownloadTimeoutMs(purpose, dlAttempt),
            bgUpdate: extra.bgUpdate || null,
            startedAt: Date.now(),
            stageFile: mainDoc ? stageFile : "",
        }

        // Security (Finding 6 & Round 2 New 8): Only coalesce concurrent fetches when tab,
        // navSeq, CID, purpose, assetKind, AND valid expectedSha256 all match identically.
        // Never overwrite an active same-CID slot for any purpose (`asset`, `asset_dir`, `page`, `links_dir`).
        var checkActiveConflictOrCoalesce = function() {
            var coal = Logic.findCoalesceableDownload(activeDownloads, dl)
            if (coal) {
                if (purpose === "asset" && extra.task) {
                    coal.waiters.push(Object.assign({}, extra.task, { expectedSha256: expLower }))
                }
                return true
            }
            if (Logic.hasConflictingActiveDownload(activeDownloads, dl)) {
                if (purpose === "asset" && extra.task) {
                    noteSkippedUnverifiedAsset(tabId, navSeq)
                    failPrefetchTask(extra.task)
                    return true
                }
                if (purpose === "asset_dir") {
                    failDirResolveWaiters(dl.dirWaitKey)
                    return true
                }
                var conflictMsg = "Conflicting concurrent download in flight for CID " + Logic.shortHash(cid)
                // Round 3 Finding 7: a background update keeps the cached older version on screen
                // and retries; it never wipes it with an error page.
                if (Logic.conflictActionForDownload(dl) === "bg_retry") {
                    handleBackgroundUpdateFailure(dl, conflictMsg, false)
                    return true
                }
                activeWalk = null
                dispatchStorageError(
                    tabId,
                    navSeq,
                    cid,
                    extra.requestedPath || path || "/",
                    conflictMsg
                )
                return true
            }
            return false
        }

        if (checkActiveConflictOrCoalesce()) return

        var beginNetworkFetch = function() {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            // Security (Round 3 Finding 2): a cached older version never fetches from the network;
            // sub-assets not already cached and verified locally are simply left out.
            if (Logic.isNetworkFetchBlockedForStale(staleCacheOnlyNav, dl)) {
                if (purpose === "asset") {
                    failAssetDownloadWaiters(dl)
                } else if (purpose === "asset_dir") {
                    failDirResolveWaiters(dl.dirWaitKey)
                }
                return
            }
            if (checkActiveConflictOrCoalesce()) return

            if (isLezCid) {
                // lez-chunk CID: route strictly to LEZ via fetch_cid_blob — NEVER contact Logos Storage.
                if (dl.stageFile) setLoadStage(tabId, navSeq, { step: "lez_chunk", file: dl.stageFile })
                callCore("lns_browser_core", "fetch_cid_blob_pdf_ref", [cid, expLower, String(maxBytes), dl.chunkProgram], function(res) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (!res || typeof res.base64 !== "string") {
                        var badMsg = "This file failed its check on LEZ: empty reply from core."
                        if (purpose === "asset") { noteSkippedUnverifiedAsset(tabId, navSeq); failAssetDownloadWaiters(dl); return }
                        if (purpose === "asset_dir") { failDirResolveWaiters(dl.dirWaitKey); return }
                        if (dl.bgUpdate) { handleBackgroundUpdateFailure(dl, badMsg, true); return }
                        activeWalk = null
                        dispatchStorageError(tabId, navSeq, cid, dl.requestedPath || path || "/", badMsg, { isLezChunk: true })
                        return
                    }
                    dl.source = String(res.source || "LEZ")
                    dl.contentType = String(res.content_type || "")
                    dl.filename = String(res.filename || "")
                    dl.lezChunkInfo = res.lez_chunk || null
                    if (purpose === "page" && !dl.bgUpdate && res.is_pdf && res.pdf_cached && Logic.isValidSha256(res.sha256)) {
                        var pdfSha = String(res.sha256).toLowerCase()
                        if (dl.expectedSha256 && dl.expectedSha256 !== pdfSha) {
                            activeWalk = null
                            dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.requestedPath || path || "/", "SHA-256 mismatch for PDF on LEZ", { isLezChunk: true })
                            return
                        }
                        attachNativePdfPage(dl.tabId, dl.navSeq, {
                            cid: dl.cid,
                            sha256: pdfSha,
                            filename: dl.filename || ("document-" + dl.cid.slice(0, 12) + ".pdf"),
                            source: dl.source,
                            path: dl.path || "/",
                            size: Number(res.size || 0),
                        }, {
                            mode: dl.fromLinks ? "links" : (dl.manifestFiles ? "manifest" : "single"),
                            source: dl.source,
                            title: dl.folderTitle || Logic.sanitizeFilenameDisplay(dl.filename || "") || "",
                            cid: dl.cid,
                            root_cid: dl.rootCid || dl.cid,
                            sha256: pdfSha,
                            root_sha256: dl.rootSha256 || pdfSha,
                            verified: true,
                            onChainVerified: false,
                            siteBase: dl.siteBase,
                            path: dl.path || "/",
                            files: dl.manifestFiles || [],
                            lezChunkInfo: dl.lezChunkInfo,
                        }, readerSiteInfo)
                        return
                    }
                    var bytes = Logic.base64ToBytes(res.base64)
                    finishBasecampDownloadBytes(dl, bytes, !!res.from_cache)
                }, function(err) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (purpose === "asset") {
                        noteSkippedUnverifiedAsset(tabId, navSeq)
                        failAssetDownloadWaiters(dl)
                        return
                    }
                    if (purpose === "asset_dir") {
                        failDirResolveWaiters(dl.dirWaitKey)
                        return
                    }
                    if (dl.bgUpdate) {
                        handleBackgroundUpdateFailure(dl, String(err || "LEZ fetch failed"), true)
                        return
                    }
                    activeWalk = null
                    dispatchStorageError(tabId, navSeq, cid, dl.requestedPath || path || "/", err, { isLezChunk: true })
                }, 90000)
                return
            }

            if (storageBackend !== "basecamp" || !basecampStorageReady) {
                var noStorMsg = storageBackend === "basecamp"
                    ? root.storageStartingMessage
                    : "No Logos Storage module is installed in Basecamp and no external Storage node is configured."
                if (purpose === "asset") {
                    failAssetDownloadWaiters(dl)
                    return
                }
                if (purpose === "asset_dir") {
                    failDirResolveWaiters(dl.dirWaitKey)
                    return
                }
                if (dl.bgUpdate) {
                    handleBackgroundUpdateFailure(dl, noStorMsg, false)
                    return
                }
                activeWalk = null
                dispatchStorageError(tabId, navSeq, cid, dl.requestedPath || path || "/", noStorMsg)
                if (storageBackend === "basecamp" && !basecampStorageStarting) startBasecampStorage()
                return
            }

            ensurePeersThen(tabId, navSeq, function() {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                if (checkActiveConflictOrCoalesce()) return
                // 0.4.11: private route (Mix) first; direct only when Mix can't be used and the
                // user allows it. A refusal ("Private route unavailable") is not retried.
                withStorageRoute(cid, function(route) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (checkActiveConflictOrCoalesce()) return
                    dl.route = route
                    issueStorageDownload(dl)
                }, function(refusal) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (purpose === "asset") {
                        failAssetDownloadWaiters(dl)
                        return
                    }
                    if (purpose === "asset_dir") {
                        failDirResolveWaiters(dl.dirWaitKey)
                        return
                    }
                    handleStorageFetchFailure(dl, refusal)
                }, function(step) {
                    if (dl.stageFile) setLoadStage(tabId, navSeq, { step: step, file: dl.stageFile })
                })
            })
        }

        // Check persistent verified on-disk cache strictly by SHA-256 (never by CID alone).
        // lez-chunk CIDs already check the Merkle-root verified disk cache inside fetch_cid_blob.
        if (!isLezCid && !extra.skipDiskCache && bridgeReady && Logic.isValidSha256(expLower) && (purpose === "page" || purpose === "links_dir" || purpose === "asset_dir")) {
            callCore("lns_browser_core", "cache_get_verified", ["", expLower, "blob"], function(res) {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                if (res && res.hit && typeof res.base64 === "string" && res.base64.length > 0) {
                    finishBasecampDownloadBytes(dl, Logic.base64ToBytes(res.base64), true)
                    return
                }
                beginNetworkFetch()
            }, function() {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                beginNetworkFetch()
            }, 5000)
            return
        }

        beginNetworkFetch()
    }

    function finishVerifiedBinaryAssetViaCore(dl) {
        if (!navLive(dl)) return
        var expSha = String(dl.expectedSha256 || "").trim().toLowerCase()
        var rawWaiters = (dl.waiters && dl.waiters.length > 0)
            ? dl.waiters
            : [{ kind: dl.assetKind, key: dl.assetKey, tabId: dl.tabId, navSeq: dl.navSeq, taskId: "", expectedSha256: expSha }]
        var waiters = []
        for (var wi = 0; wi < rawWaiters.length; wi++) {
            var wt = rawWaiters[wi]
            var wExp = String((wt && wt.expectedSha256) || "").trim().toLowerCase()
            if (Logic.isValidSha256(wExp) && wExp === expSha) {
                waiters.push(wt)
            } else {
                noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
                failPrefetchTask(wt)
            }
        }
        if (waiters.length === 0) return

        // Security (Round 2 Finding 16 & New 3/4): Offload base64 decode, SHA-256 verification,
        // image dimension check, and font SFNT name-table isolation to Rust so large binary
        // assets never block the Qt GUI thread in pure JS.
        callCore("lns_browser_core", "cache_put_verified_chunks", [JSON.stringify(dl.chunks), expSha, dl.assetKind], function(res) {
            if (!navLive(dl)) return
            if (!res || !res.file_url || String(res.file_url).indexOf("file://") !== 0 || String(res.sha256 || "").toLowerCase() !== expSha) {
                noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
                failAssetDownloadWaiters(dl)
                return
            }
            if (dl.assetKind === "image") {
                var natW = Number(res.width || 0) || null
                var natH = Number(res.height || 0) || null
                var imgPatch = { file_url: String(res.file_url), natural_width: natW, natural_height: natH }
                Logic.boundedCacheSet(imageCache, expSha, { file_url: imgPatch.file_url, natural_width: natW, natural_height: natH, sha256: expSha })
                for (var i = 0; i < waiters.length; i++) {
                    applyVerifiedImageToTab(waiters[i].tabId, waiters[i].navSeq, waiters[i].key, imgPatch)
                    completePrefetchTask(waiters[i])
                }
                return
            }
            if (dl.assetKind === "font") {
                if (!Logic.isPrivateSiteFontName(res.private_family)) {
                    noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
                    failAssetDownloadWaiters(dl)
                    return
                }
                var fontPatch = { file_url: String(res.file_url), private_family: String(res.private_family) }
                Logic.boundedCacheSet(fontCache, expSha, { file_url: fontPatch.file_url, private_family: fontPatch.private_family, sha256: expSha })
                for (var f = 0; f < waiters.length; f++) {
                    applyVerifiedFontToTab(waiters[f].tabId, waiters[f].navSeq, waiters[f].key, fontPatch)
                    completePrefetchTask(waiters[f])
                }
                return
            }
            failAssetDownloadWaiters(dl)
        }, function() {
            noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
            failAssetDownloadWaiters(dl)
        }, 20000)
    }

    function finishBasecampDownload(dl) {
        if (!navLive(dl)) return
        if (dl.route) {
            if (dl.bgUpdate) dl.bgUpdate.fetchRoute = Logic.mergeFetchRoute(dl.bgUpdate.fetchRoute, dl.route)
            else noteFetchRoute(dl.tabId, dl.navSeq, dl.route)
        }
        var looksSvg = dl.purpose === "asset" && dl.assetKind === "image" && (
            Logic.isSvgPath(dl.path) ||
            dl.isSniffedSvg ||
            (dl.chunks.length > 0 && Logic.isSvgBytes(Logic.base64ToBytes(String(dl.chunks[0]).slice(0, 1400))))
        )
        if (bridgeReady && dl.purpose === "asset" && (dl.assetKind === "font" || (dl.assetKind === "image" && !looksSvg))) {
            finishVerifiedBinaryAssetViaCore(dl)
            return
        }
        var allBytes = []
        var maxBytes = dl.maxBytes || (4 * 1024 * 1024)
        for (var i = 0; i < dl.chunks.length; i++) {
            var part = Logic.base64ToBytes(dl.chunks[i])
            if (allBytes.length + part.length > maxBytes) {
                if (dl.purpose === "asset") {
                    failAssetDownloadWaiters(dl)
                    return
                }
                if (dl.purpose === "asset_dir") {
                    failDirResolveWaiters(dl.dirWaitKey || dl.cid)
                    return
                }
                if (dl.bgUpdate) {
                    handleBackgroundUpdateFailure(dl, "Download exceeds limit of " + maxBytes + " bytes", true)
                    return
                }
                activeWalk = null
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.requestedPath || dl.path || "/", "Download exceeds limit of " + maxBytes + " bytes")
                return
            }
            for (var j = 0; j < part.length; j++) allBytes.push(part[j])
        }
        finishBasecampDownloadBytes(dl, allBytes, false)
    }

    function persistVerifiedBlobToDisk(_cid, allBytes, expectedSha256, kind) {
        if (!bridgeReady || !Logic.isValidSha256(expectedSha256)) return
        var b64 = Logic.bytesToBase64(allBytes)
        callCore("lns_browser_core", "cache_put_verified", ["", b64, expectedSha256, kind || "blob"], function() {}, function() {}, 10000)
    }

    function finishBasecampDownloadBytes(dl, allBytes, fromDiskCache) {
        if (!navLive(dl)) return
        if (dl.bgUpdate && dl.bgUpdate !== root.activeBgUpdate) return
        if (!allBytes || allBytes.length === 0) {
            if (dl.purpose === "asset") {
                failAssetDownloadWaiters(dl)
                return
            }
            if (dl.purpose === "asset_dir") {
                failDirResolveWaiters(dl.dirWaitKey || dl.cid)
                return
            }
            if (dl.bgUpdate) {
                handleBackgroundUpdateFailure(dl, "empty payload", false)
                return
            }
            handleStorageFetchFailure(dl, "empty payload")
            return
        }
        var actualHash = Logic.sha256HexBytes(allBytes)
        var isLezCid = Boolean(Logic.lezChunkHashFromCid(dl.cid))
        var pinInvalid = dl.expectedSha256
            ? (!Logic.isValidSha256(dl.expectedSha256) || actualHash !== dl.expectedSha256.toLowerCase())
            : !isLezCid
        if (pinInvalid) {
            if (dl.purpose === "asset") {
                noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
                failAssetDownloadWaiters(dl)
                return
            }
            if (dl.purpose === "asset_dir") {
                noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
                failDirResolveWaiters(dl.dirWaitKey || dl.cid)
                return
            }
            var mismatchMsg = "SHA-256 mismatch: expected " + Logic.shortHash(dl.expectedSha256) + ", got " + Logic.shortHash(actualHash)
            if (dl.bgUpdate) {
                handleBackgroundUpdateFailure(dl, mismatchMsg, true)
                return
            }
            activeWalk = null
            dispatchStorageError(
                dl.tabId, dl.navSeq, dl.cid, dl.requestedPath || dl.path || "/",
                mismatchMsg,
                isLezCid ? { isLezChunk: true } : null
            )
            return
        }
        if (dl.bgUpdate) {
            finishBackgroundUpdateBytes(dl, allBytes, actualHash, fromDiskCache)
            return
        }
        var verified = true

        // Sub-asset completion: CSS stylesheet, image/SVG, or `@font-face` font
        if (dl.purpose === "asset") {
            handleVerifiedAssetBytes(dl, allBytes, actualHash, verified)
            return
        }

        if (dl.purpose === "asset_dir") {
            var dirUtf8 = Logic.bytesToUtf8Strict(allBytes)
            if (dirUtf8.ok) {
                var parsedDir = Logic.parseLinksList(dirUtf8.text)
                if (parsedDir.ok) {
                    // Security (Finding 10): Key strictly by verified SHA-256 content hash.
                    Logic.boundedCacheSet(linksCache, actualHash, { list: parsedDir, sha256: actualHash })
                    if (!fromDiskCache) {
                        persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
                    }
                    resumeDirResolveWaiters(dl.dirWaitKey || dl.cid, parsedDir)
                    return
                }
            }
            failDirResolveWaiters(dl.dirWaitKey || dl.cid)
            return
        }

        var strictDecoded = Logic.bytesToUtf8Strict(allBytes)
        var text = strictDecoded.ok ? strictDecoded.text : Logic.bytesToUtf8(allBytes)

        if (dl.purpose === "links_dir" || (!dl.manifestFiles && !dl.fromLinks && (dl.siteType === "links" || (strictDecoded.ok && Logic.isLinksListText(strictDecoded.text))))) {
            if (!strictDecoded.ok) {
                activeWalk = null
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.requestedPath || dl.path || "/", "invalid UTF-8 in lns-links/1 list: " + strictDecoded.error)
                return
            }
            var parsedList = Logic.parseLinksList(strictDecoded.text)
            if (!parsedList.ok) {
                activeWalk = null
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.requestedPath || dl.path || "/", "invalid lns-links/1 list: " + parsedList.error)
                return
            }
            Logic.boundedCacheSet(linksCache, actualHash, { list: parsedList, sha256: actualHash })
            if (!fromDiskCache) {
                persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
            }
            if (activeWalk === null) {
                startLinksWalk(dl.tabId, dl.navSeq, parsedList, dl.siteBase, dl.path || "/", dl.cid, actualHash, true, readerSiteInfo)
            } else {
                activeWalk.rootVerified = activeWalk.rootVerified && verified
                advanceLinksWalk(parsedList)
            }
            return
        }

        if (!dl.manifestFiles && !dl.fromLinks) {
            var manifest = Logic.tryParseManifestJson(text)
            if (manifest) {
                if (!fromDiskCache) {
                    persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
                }
                activeManifest = manifest
                activeRootList = null
                var filesList = []
                for (var p in manifest.files) {
                    filesList.push({
                        path: p,
                        cid: manifest.files[p].cid,
                        sha256: manifest.files[p].sha256 || "",
                        size: Number(manifest.files[p].size || 0)
                    })
                }
                var wantPath = dl.path && dl.path !== "/" ? dl.path : (manifest.index || "/index.html")
                var entry = manifest.files[wantPath] || (wantPath.charAt(wantPath.length - 1) === "/" ? manifest.files[wantPath + "index.html"] : manifest.files[wantPath + "/index.html"])
                if (!entry || !entry.cid) {
                    dispatchNotFound(dl.tabId, dl.navSeq, wantPath, dl.siteBase, false)
                    return
                }
                if (!Logic.isEntryPinOk(entry.cid, entry.sha256)) {
                    dispatchStorageError(dl.tabId, dl.navSeq, entry.cid, wantPath, "Unverified file skipped — manifest entry has no pinned SHA-256 hash.")
                    return
                }
                startBasecampDownload(dl.tabId, dl.navSeq, entry.cid, entry.sha256 || "", dl.siteBase, wantPath, filesList, verified, {
                    purpose: "page",
                    rootCid: dl.cid,
                    rootSha256: actualHash,
                    requestedPath: wantPath
                })
                return
            }
            if (dl.path && dl.path !== "/" && dl.path !== "/index.html") {
                dispatchNotFound(dl.tabId, dl.navSeq, dl.path, dl.siteBase, true)
                return
            }
        }

        // Persist verified page blob to disk cache (never write unverified bytes)
        if (!fromDiskCache) {
            persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
        }

        var pageSource = dl.source || (isLezCid ? "LEZ" : "Logos Storage")
        var pageMeta = {
            mode: dl.fromLinks ? "links" : (dl.manifestFiles ? "manifest" : "single"),
            source: pageSource,
            title: dl.folderTitle || Logic.sanitizeFilenameDisplay(dl.filename || "") || "",
            cid: dl.cid,
            root_cid: dl.rootCid || dl.cid,
            sha256: actualHash,
            root_sha256: dl.rootSha256 || actualHash,
            verified: (dl.fromLinks || dl.manifestFiles) ? (dl.rootVerified && verified) : verified,
            onChainVerified: false,
            siteBase: dl.siteBase,
            path: dl.path,
            files: dl.manifestFiles || [],
            lezChunkInfo: dl.lezChunkInfo || null,
        }

        // Unified MIME handling for standalone/single-file and folder-entry blobs (images, SVGs, plain text, binary)
        var bareMime = String(dl.contentType || "").split(";")[0].trim().toLowerCase()
        var sniffedRaster = Logic.sniffImageMimeBytes(allBytes)
        var isDeclaredRaster = bareMime === "image/png" || bareMime === "image/jpeg" || bareMime === "image/gif" || bareMime === "image/webp"
        var effRasterMime = isDeclaredRaster ? bareMime : ((!bareMime || bareMime === "application/octet-stream") ? sniffedRaster : "")

        if (effRasterMime) {
            if (isDeclaredRaster && sniffedRaster !== bareMime) {
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.path || "/", "file bytes do not match declared MIME `" + bareMime + "`", isLezCid ? { isLezChunk: true } : null)
                return
            }
            var dims = Logic.validateImageDimensions(allBytes)
            if (!dims.ok) {
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.path || "/", dims.error || "invalid image dimensions", isLezCid ? { isLezChunk: true } : null)
                return
            }
            var imgTitle = Logic.sanitizeFilenameDisplay(dl.filename || "") || ("Image " + dl.cid.slice(0, 12))
            var escImgTitle = Logic.escapeHtml(imgTitle)
            var imgWrapHtml = "<!doctype html><html><head><title>" + escImgTitle + "</title><style>body{margin:0;padding:24px;text-align:center;}img{max-width:100%;height:auto;}</style></head><body><img src=\"cid://" + dl.cid + "\" alt=\"" + escImgTitle + "\"></body></html>"
            var imgB64 = Logic.bytesToBase64(allBytes)
            callCore("lns_browser_core", "cache_put_verified", ["", imgB64, actualHash, "image"], function(cRes) {
                if (!navLive(dl)) return
                var imgMap = Logic.createSafeMap()
                if (cRes && cRes.file_url && String(cRes.file_url).indexOf("file://") === 0) {
                    Logic.safeMapSet(imgMap, "cid://" + dl.cid, {
                        file_url: String(cRes.file_url),
                        natural_width: Number(cRes.width || dims.width || 0) || null,
                        natural_height: Number(cRes.height || dims.height || 0) || null,
                    })
                }
                renderHtmlStatic(dl.tabId, dl.navSeq, imgWrapHtml, Logic.createSafeMap(), Object.assign({}, pageMeta, {
                    title: imgTitle,
                    imageDataMap: imgMap,
                }), readerSiteInfo)
            }, function(errMsg) {
                if (!navLive(dl)) return
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.path || "/", errMsg || "Could not cache image", isLezCid ? { isLezChunk: true } : null)
            }, 15000)
            return
        }

        if (bareMime === "image/svg+xml" || Logic.isSvgPath(dl.path)) {
            if (allBytes.length > 65536 || !Logic.isSvgBytes(allBytes) || !strictDecoded.ok) {
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.path || "/", "file bytes are not a valid SVG image (max 64 KiB)", isLezCid ? { isLezChunk: true } : null)
                return
            }
            var svgTitle = Logic.sanitizeFilenameDisplay(dl.filename || "") || ("SVG " + dl.cid.slice(0, 12))
            var escSvgTitle = Logic.escapeHtml(svgTitle)
            var svgWrapHtml = "<!doctype html><html><head><title>" + escSvgTitle + "</title><style>body{margin:0;padding:24px;text-align:center;}</style></head><body><img src=\"cid://" + dl.cid + "\" alt=\"" + escSvgTitle + "\"></body></html>"
            var finishSvg = function(svgPatch) {
                if (!navLive(dl)) return
                if (!svgPatch || svgPatch.kind !== "svg" || Logic.toArray(svgPatch.ops).length === 0) {
                    dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.path || "/", "SVG contains unsafe or unsupported content", isLezCid ? { isLezChunk: true } : null)
                    return
                }
                var svgMap = Logic.createSafeMap()
                Logic.safeMapSet(svgMap, "cid://" + dl.cid, svgPatch)
                renderHtmlStatic(dl.tabId, dl.navSeq, svgWrapHtml, Logic.createSafeMap(), Object.assign({}, pageMeta, {
                    title: svgTitle,
                    imageDataMap: svgMap,
                }), readerSiteInfo)
            }
            var defaultFill = colorSchemeName === "dark" ? "#e7e2d9" : "#1b1a17"
            if (bridgeReady) {
                callCore("lns_browser_core", "parse_svg_bytes", [strictDecoded.text, defaultFill], finishSvg, function() {
                    finishSvg(Logic.parseStandaloneSvgToNodePatch(strictDecoded.text, defaultFill))
                }, 8000)
            } else {
                finishSvg(Logic.parseStandaloneSvgToNodePatch(strictDecoded.text, defaultFill))
            }
            return
        }

        if (bareMime === "text/plain") {
            if (!strictDecoded.ok) {
                dispatchStorageError(dl.tabId, dl.navSeq, dl.cid, dl.path || "/", "text/plain file is not valid UTF-8", isLezCid ? { isLezChunk: true } : null)
                return
            }
            var txtTitle = Logic.sanitizeFilenameDisplay(dl.filename || "") || ("Text " + dl.cid.slice(0, 12))
            var txtHtml = "<!doctype html><html><head><title>" + Logic.escapeHtml(txtTitle) + "</title></head><body><pre><code>" + Logic.escapeHtml(strictDecoded.text) + "</code></pre></body></html>"
            renderHtmlStatic(dl.tabId, dl.navSeq, txtHtml, Logic.createSafeMap(), Object.assign({}, pageMeta, { title: txtTitle }), readerSiteInfo)
            return
        }

        // The real hook. Verified bytes that start with "HPK1" are a game:
        // header flags 0 = a bundled pack (plays as one file), 1 = the art file of a split game (its levels
        // are fetched by name from this same pinned listing as the player reaches them; a split v3 game file
        // also has art/<sha16>.hpk bundles fetched the same way), 2 = one level file, 4 = one art bundle
        // (a card says so for both). A card for the file stays under the player.
        var gameKind = gameFileKind(allBytes)
        if (gameKind >= 0) {
            openGamePage(dl, allBytes, actualHash, pageSource, pageMeta, readerSiteInfo, gameKind)
            return
        }

        var isTextOrMarkup = !bareMime
            || bareMime === "text/html"
            || bareMime === "application/xhtml+xml"
            || bareMime === "text/markdown"
            || bareMime === "text/x-markdown"
            || bareMime === "application/json"
            || bareMime.indexOf("text/") === 0
        if (!isTextOrMarkup || !strictDecoded.ok) {
            if (Logic.isPdfContent(bareMime, dl.path, allBytes) && Logic.isPdfBytes(allBytes)) {
                var rawPdfName = Logic.sanitizeFilenameDisplay(dl.filename || "")
                var pdfNameCheck = rawPdfName ? Logic.validateSaveFilename(rawPdfName) : { ok: false }
                var safePdfName = pdfNameCheck.ok ? pdfNameCheck.filename : ("document-" + dl.cid.slice(0, 12) + ".pdf")
                attachNativePdfPage(dl.tabId, dl.navSeq, {
                    cid: dl.cid,
                    sha256: actualHash,
                    filename: safePdfName,
                    source: pageSource,
                    path: dl.path || "/",
                    size: allBytes.length,
                }, pageMeta, readerSiteInfo)
                return
            }
            var rawCandidateName = Logic.sanitizeFilenameDisplay(dl.filename || "")
            var nameCheck = rawCandidateName ? Logic.validateSaveFilename(rawCandidateName) : { ok: false }
            var safeBinName = nameCheck.ok ? nameCheck.filename : ("file-" + dl.cid.slice(0, 12) + ".bin")
            attachFallbackCardPage(dl.tabId, dl.navSeq, {
                cid: dl.cid,
                sha256: actualHash,
                filename: safeBinName,
                mime: bareMime || "application/octet-stream",
                source: pageSource,
                path: dl.path || "/",
                size: allBytes.length,
            }, Object.assign({}, pageMeta, {
                title: safeBinName,
            }), readerSiteInfo)
            return
        }

        beginHtmlRenderWithParallelAssets(dl.tabId, dl.navSeq, text, pageMeta, readerSiteInfo)
    }

    // ── Bounded Parallel Prefetch & Fast HTML+CSS First Paint ────────────
    function beginHtmlRenderWithParallelAssets(tabId, navSeq, rawHtml, meta, siteInfoObj) {
        var canFetchSiteAssets = (storageBackend === "basecamp" && basecampStorageReady)
            || Boolean(activeRootList || activeManifest || (meta && meta.source === "LEZ"))
        var htmlSheets = canFetchSiteAssets ? Logic.extractHtmlStylesheetRefs(rawHtml, meta.path || "/") : []
        var htmlImages = canFetchSiteAssets ? Logic.extractHtmlImageRefs(rawHtml, meta.path || "/") : []

        // Security (Findings 6 & 11): Never fetch arbitrary unpinned Storage `cid://` subresources.
        var fetchableSheets = []
        for (var i = 0; i < htmlSheets.length; i++) {
            var s = htmlSheets[i]
            if (s.src_cid) {
                noteSkippedUnverifiedAsset(tabId, navSeq)
                continue
            }
            if (s.src_path && (activeRootList || activeManifest)) {
                fetchableSheets.push(s)
            }
        }
        var fetchableImages = []
        for (var j = 0; j < htmlImages.length; j++) {
            var im = htmlImages[j]
            if (im.src_chunk && im.src_cid && Logic.lezChunkHashFromCid(im.src_cid)) {
                fetchableImages.push(im)
                continue
            }
            if (im.src_cid) {
                noteSkippedUnverifiedAsset(tabId, navSeq)
                continue
            }
            if (im.src_path && (activeRootList || activeManifest)) {
                fetchableImages.push(im)
            }
        }

        if (fetchableSheets.length === 0) {
            renderHtmlStatic(tabId, navSeq, rawHtml, Logic.createSafeMap(), meta, siteInfoObj)
            for (var k = 0; k < fetchableImages.length; k++) {
                Logic.enqueuePrefetchTask(prefetchPool, {
                    kind: "image",
                    key: fetchableImages[k].key,
                    srcCid: fetchableImages[k].src_chunk ? (fetchableImages[k].src_cid || "") : "",
                    srcPath: fetchableImages[k].src_path || "",
                    tabId: tabId,
                    navSeq: navSeq,
                })
            }
            pumpPrefetchPool()
            return
        }

        // Wait for linked stylesheets in parallel (bounded at 6) while starting image fetches concurrently;
        // render immediately once stylesheets settle (or when cssWaitTimer fires as a safety fallback).
        var expectedKeys = []
        for (var m = 0; m < fetchableSheets.length; m++) {
            expectedKeys.push(fetchableSheets[m].key)
        }
        pendingCssRender = {
            tabId: tabId,
            navSeq: navSeq,
            rawHtml: rawHtml,
            meta: meta,
            siteInfo: siteInfoObj,
            expectedKeys: expectedKeys,
            settledKeys: Logic.createSafeMap(),
            stylesheetsMap: Logic.createSafeMap(),
        }
        cssWaitTimer.restart()

        for (var sIdx = 0; sIdx < fetchableSheets.length; sIdx++) {
            Logic.enqueuePrefetchTask(prefetchPool, {
                kind: "css",
                key: fetchableSheets[sIdx].key,
                srcCid: "",
                srcPath: fetchableSheets[sIdx].src_path || "",
                tabId: tabId,
                navSeq: navSeq,
            })
        }
        for (var imIdx = 0; imIdx < fetchableImages.length; imIdx++) {
            Logic.enqueuePrefetchTask(prefetchPool, {
                kind: "image",
                key: fetchableImages[imIdx].key,
                srcCid: fetchableImages[imIdx].src_chunk ? (fetchableImages[imIdx].src_cid || "") : "",
                srcPath: fetchableImages[imIdx].src_path || "",
                tabId: tabId,
                navSeq: navSeq,
            })
        }
        pumpPrefetchPool()
    }

    function maybeFlushPendingCssRender() {
        var p = pendingCssRender
        if (!p) return
        for (var i = 0; i < p.expectedKeys.length; i++) {
            if (!Logic.safeMapGet(p.settledKeys, p.expectedKeys[i])) return
        }
        flushPendingCssRender(false)
    }

    function flushPendingCssRender(fromTimer) {
        var p = pendingCssRender
        if (!p) return
        cssWaitTimer.stop()
        pendingCssRender = null
        if (p.tabId !== root.activeNavTabId || p.navSeq !== root.activeNavSeq) return
        renderHtmlStatic(p.tabId, p.navSeq, p.rawHtml, p.stylesheetsMap, p.meta, p.siteInfo)
    }

    function onCssAssetResolved(tabId, navSeq, key, cssText) {
        var p = pendingCssRender
        if (p && p.tabId === tabId && p.navSeq === navSeq) {
            Logic.safeMapSet(p.stylesheetsMap, key, cssText)
            Logic.safeMapSet(p.settledKeys, key, true)
            maybeFlushPendingCssRender()
            return
        }
        applyVerifiedCssToTab(tabId, navSeq, key, cssText)
    }

    function onCssAssetFailed(tabId, navSeq, key) {
        var p = pendingCssRender
        if (p && p.tabId === tabId && p.navSeq === navSeq) {
            Logic.safeMapSet(p.settledKeys, key, true)
            maybeFlushPendingCssRender()
        }
    }

    // ── Verified Site Sub-Asset Queue (Stylesheets, Images, `@font-face` Fonts) ─
    function queueStaticAssetsForTab(tabId, navSeq, doc) {
        if (!doc) return
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        if (storageBackend === "http" && !Logic.isLezSource(t)) return
        if (!((storageBackend === "basecamp" && basecampStorageReady) || activeRootList || activeManifest || Logic.isLezSource(t))) return
        if (!prefetchPool) prefetchPool = Logic.createPrefetchPool(Logic.DEFAULT_MAX_CONCURRENT_PREFETCH)

        // 1. Linked site stylesheets (site-local verified paths only; refuse unpinned Storage cid://)
        var sheets = Logic.toArray(doc.stylesheets)
        for (var i = 0; i < sheets.length; i++) {
            var sKey = Logic.assetRefKey(sheets[i])
            if (!sKey || Logic.safeMapGet(t.stylesheetsMap, sKey) !== undefined) continue
            if (sheets[i].src_cid) {
                noteSkippedUnverifiedAsset(tabId, navSeq)
                continue
            }
            if (sheets[i].src_path && (activeRootList || activeManifest)) {
                Logic.enqueuePrefetchTask(prefetchPool, {
                    kind: "css",
                    key: sKey,
                    srcCid: "",
                    srcPath: sheets[i].src_path || "",
                    tabId: tabId,
                    navSeq: navSeq,
                })
            }
        }

        // 2. Site images (raster -> verified file://, SVG -> safe Canvas ops; refuse unpinned Storage cid://)
        var imgs = Logic.toArray(doc.images)
        for (var j = 0; j < imgs.length; j++) {
            var iKey = Logic.assetRefKey(imgs[j])
            if (!iKey || Logic.safeMapGet(t.imageDataMap, iKey) !== undefined) continue
            if (imgs[j].src_chunk) {
                var chunkImgCid = Logic.cidFromLezChunkHash(imgs[j].src_chunk)
                if (chunkImgCid) {
                    Logic.enqueuePrefetchTask(prefetchPool, {
                        kind: "image",
                        key: iKey,
                        srcCid: chunkImgCid,
                        srcPath: "",
                        tabId: tabId,
                        navSeq: navSeq,
                    })
                } else {
                    noteSkippedUnverifiedAsset(tabId, navSeq)
                }
                continue
            }
            if (imgs[j].src_cid) {
                noteSkippedUnverifiedAsset(tabId, navSeq)
                continue
            }
            if (imgs[j].src_path && (activeRootList || activeManifest)) {
                Logic.enqueuePrefetchTask(prefetchPool, {
                    kind: "image",
                    key: iKey,
                    srcCid: "",
                    srcPath: imgs[j].src_path || "",
                    tabId: tabId,
                    navSeq: navSeq,
                })
            }
        }

        // 3. Site `@font-face` fonts (verified file:// only; refuse unpinned Storage cid://)
        var fts = Logic.toArray(doc.fonts)
        for (var k = 0; k < fts.length; k++) {
            if (!fts[k] || fts[k].file_url) continue
            var fKey = Logic.assetRefKey(fts[k])
            if (!fKey || Logic.safeMapGet(t.fontUrlMap, fKey) !== undefined) continue
            if (fts[k].src_cid) {
                noteSkippedUnverifiedAsset(tabId, navSeq)
                continue
            }
            if (fts[k].src_path && (activeRootList || activeManifest)) {
                Logic.enqueuePrefetchTask(prefetchPool, {
                    kind: "font",
                    key: fKey,
                    srcCid: "",
                    srcPath: fts[k].src_path || "",
                    tabId: tabId,
                    navSeq: navSeq,
                })
            }
        }

        pumpPrefetchPool()
    }

    function completePrefetchTask(task) {
        if (task && task.taskId && prefetchPool) {
            Logic.finishPrefetchTask(prefetchPool, task.taskId)
        }
        pumpPrefetchPool()
    }

    function failPrefetchTask(task) {
        if (task && task.kind === "css") {
            onCssAssetFailed(task.tabId, task.navSeq, task.key)
        }
        if (task && (task.kind === "game_level" || task.kind === "game_art") && typeof task.onFail === "function") {
            task.onFail("not in this site's listing, not fetched, or it failed its SHA-256 check")
        }
        completePrefetchTask(task)
    }

    function failAssetDownloadWaiters(dl) {
        var waiters = (dl && dl.waiters && dl.waiters.length > 0) ? dl.waiters : []
        for (var i = 0; i < waiters.length; i++) {
            failPrefetchTask(waiters[i])
        }
        if (waiters.length === 0) pumpPrefetchPool()
    }

    function pumpPrefetchPool() {
        if (!prefetchPool) return
        var batch = Logic.takeNextPrefetchBatch(prefetchPool)
        for (var i = 0; i < batch.length; i++) {
            startPrefetchTask(batch[i])
        }
    }

    function startPrefetchTask(task) {
        if (!task || !navLive(task)) {
            completePrefetchTask(task)
            return
        }
        // Security (Findings 6 & 11): Never fetch arbitrary unpinned Storage `cid://` subresources.
        // Self-verifying `lez-chunk` CIDs (from `lezchunk:<hex>` image refs) verify via LEZ manifest+Merkle root.
        if (task.srcCid) {
            if (Logic.lezChunkHashFromCid(task.srcCid)) {
                startAssetCidDownload(task, task.srcCid, "")
                return
            }
            noteSkippedUnverifiedAsset(task.tabId, task.navSeq)
            failPrefetchTask(task)
            return
        }
        if (task.srcPath && activeManifest && activeManifest.files) {
            var mEntry = activeManifest.files[task.srcPath]
            if (mEntry && mEntry.cid && Logic.isEntryPinOk(mEntry.cid, mEntry.sha256)) {
                startAssetCidDownload(task, mEntry.cid, mEntry.sha256 || "")
                return
            }
            noteSkippedUnverifiedAsset(task.tabId, task.navSeq)
            failPrefetchTask(task)
            return
        }
        if (task.srcPath && activeRootList) {
            var norm = Logic.normalizePath(task.srcPath)
            if (!norm.ok) {
                failPrefetchTask(task)
                return
            }
            task.segments = norm.segments
            task.trailingSlash = norm.trailingSlash
            task.stepIndex = 0
            task.depth = 0
            stepAssetResolveTask(task, activeRootList)
            return
        }
        failPrefetchTask(task)
    }

    function stepAssetResolveTask(task, list) {
        if (!task || !navLive(task)) {
            completePrefetchTask(task)
            return
        }
        var step = Logic.stepLinksResolve(list, task.segments, task.stepIndex, task.trailingSlash)
        if (step.action === "found") {
            if (!Logic.isEntryPinOk(step.entry.cid, step.entry.sha256)) {
                noteSkippedUnverifiedAsset(task.tabId, task.navSeq)
                failPrefetchTask(task)
                return
            }
            startAssetCidDownload(task, step.entry.cid, step.entry.sha256 || "")
            return
        }
        if (step.action === "fetch_dir") {
            task.depth += 1
            if (task.depth > Logic.MAX_LINKS_DEPTH) {
                failPrefetchTask(task)
                return
            }
            if (!Logic.isEntryPinOk(step.cid, step.sha256)) {
                noteSkippedUnverifiedAsset(task.tabId, task.navSeq)
                failPrefetchTask(task)
                return
            }
            task.stepIndex = step.nextIndex
            var cachedDir = Logic.isValidSha256(step.sha256)
                ? Logic.getCachedLinksEntry(linksCache, step.cid, step.sha256)
                : { hit: false }
            if (cachedDir.hit) {
                stepAssetResolveTask(task, cachedDir.list)
                return
            }
            var waitKey = step.cid + "|" + String(step.sha256 || "").toLowerCase()
            var waiting = Logic.safeMapGet(pendingDirResolves, waitKey)
            if (waiting) {
                waiting.push(task)
                return
            }
            Logic.safeMapSet(pendingDirResolves, waitKey, [task])
            startBasecampDownload(task.tabId, task.navSeq, step.cid, step.sha256 || "", readerSiteBase, "/" + task.segments.join("/"), null, false, {
                purpose: "asset_dir",
                dirWaitKey: waitKey,
                game: !!task.game
            })
            return
        }
        failPrefetchTask(task)
    }

    function resumeDirResolveWaiters(dirWaitKey, parsedDir) {
        var waiters = Logic.safeMapGet(pendingDirResolves, dirWaitKey)
        if (waiters) delete pendingDirResolves[dirWaitKey]
        if (!waiters) return
        for (var i = 0; i < waiters.length; i++) {
            if (waiters[i] && typeof waiters[i].onDir === "function") {
                waiters[i].onDir(parsedDir)
            } else {
                stepAssetResolveTask(waiters[i], parsedDir)
            }
        }
    }

    function failDirResolveWaiters(dirWaitKey) {
        var waiters = Logic.safeMapGet(pendingDirResolves, dirWaitKey)
        if (waiters) delete pendingDirResolves[dirWaitKey]
        if (!waiters) return
        for (var i = 0; i < waiters.length; i++) {
            if (waiters[i] && typeof waiters[i].onError === "function") {
                waiters[i].onError("Could not load verified site folder listing.")
            } else {
                failPrefetchTask(waiters[i])
            }
        }
    }

    // ── Tap-to-Play Verified Same-Site Media (<video> / <audio> / WebVTT) ─
    function setMediaState(srcPath, patch) {
        if (!srcPath) return
        var key = String(srcPath)
        var next = Object.assign(Logic.createSafeMap(), root.mediaStateMap || {})
        var existing = Logic.safeMapGet(next, key) || {}
        Logic.safeMapSet(next, key, Object.assign({}, existing, patch || {}))
        root.mediaStateMap = next
    }

    function resolveSameSiteMediaEntry(relPath, tabId, navSeq, onResolved, onError) {
        if (!Logic.isSameSiteMediaPath(relPath)) {
            onError("Refused media path: only verified same-site files are allowed.")
            return
        }
        // 1. Verified SiteManifest (has CID, pinned SHA-256 or self-verifying lez-chunk CID, and declared file size)
        if (activeManifest && activeManifest.files) {
            var mEnt = Logic.safeMapGet(activeManifest.files, relPath)
            if (!mEnt || !mEnt.cid) {
                onError("Media file " + relPath + " was not found in the verified site manifest.")
                return
            }
            if (!Logic.isEntryPinOk(mEnt.cid, mEnt.sha256)) {
                onError("Unverified media skipped: " + relPath + " has no pinned SHA-256 hash.")
                return
            }
            onResolved({
                cid: String(mEnt.cid),
                sha256: String(mEnt.sha256 || "").trim().toLowerCase(),
                size: Number(mEnt.size || 0)
            })
            return
        }

        // 2. Verified `lns-links/1` root list (walk subfolders with pinned SHA-256 or self-verifying lez-chunk CID)
        if (activeRootList) {
            var norm = Logic.normalizePath(relPath)
            if (!norm.ok) {
                onError(norm.error || "Invalid same-site media path.")
                return
            }
            var walkState = {
                segments: norm.segments,
                trailingSlash: norm.trailingSlash,
                stepIndex: 0,
                depth: 0
            }
            var stepWalk = function(list) {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                var step = Logic.stepLinksResolve(list, walkState.segments, walkState.stepIndex, walkState.trailingSlash)
                if (step.action === "found" && step.entry) {
                    if (!Logic.isEntryPinOk(step.entry.cid, step.entry.sha256)) {
                        onError("Unverified media skipped: " + relPath + " has no pinned SHA-256 hash.")
                        return
                    }
                    onResolved({
                        cid: String(step.entry.cid),
                        sha256: String(step.entry.sha256 || "").trim().toLowerCase(),
                        size: Number(step.entry.size || 0)
                    })
                    return
                }
                if (step.action === "fetch_dir") {
                    walkState.depth += 1
                    if (walkState.depth > Logic.MAX_LINKS_DEPTH) {
                        onError("Site folder nesting exceeds safety limit.")
                        return
                    }
                    if (!Logic.isEntryPinOk(step.cid, step.sha256)) {
                        onError("Unverified media skipped: parent folder has no pinned SHA-256 hash.")
                        return
                    }
                    walkState.stepIndex = step.nextIndex
                    var cachedDir = Logic.isValidSha256(step.sha256)
                        ? Logic.getCachedLinksEntry(linksCache, step.cid, step.sha256)
                        : { hit: false }
                    if (cachedDir.hit) {
                        stepWalk(cachedDir.list)
                        return
                    }
                    if (storageBackend !== "basecamp" && !Logic.lezChunkHashFromCid(step.cid)) {
                        onError("Media subfolder resolution requires Basecamp Storage or a site manifest.")
                        return
                    }
                    var waitKey = step.cid + "|" + String(step.sha256 || "").toLowerCase()
                    var waiter = {
                        onDir: function(parsedDir) { stepWalk(parsedDir) },
                        onError: function(errMsg) { onError(errMsg) }
                    }
                    var waiting = Logic.safeMapGet(pendingDirResolves, waitKey)
                    if (waiting) {
                        waiting.push(waiter)
                        return
                    }
                    Logic.safeMapSet(pendingDirResolves, waitKey, [waiter])
                    startBasecampDownload(tabId, navSeq, step.cid, step.sha256 || "", readerSiteBase, relPath, null, false, {
                        purpose: "asset_dir",
                        dirWaitKey: waitKey
                    })
                    return
                }
                onError("Media file " + relPath + " was not found in the site's lns-links/1 listing.")
            }
            stepWalk(activeRootList)
            return
        }

        // 3. Fallback: current pageData.files list (e.g. HTTP Storage backend)
        var pageFiles = activeTabFiles
        for (var i = 0; i < pageFiles.length; i++) {
            var f = pageFiles[i]
            if (f && String(f.path || "") === relPath) {
                if (!f.cid || !Logic.isEntryPinOk(f.cid, f.sha256)) {
                    onError("Unverified media skipped: " + relPath + " has no pinned SHA-256 hash.")
                    return
                }
                onResolved({
                    cid: String(f.cid),
                    sha256: String(f.sha256 || "").trim().toLowerCase(),
                    size: Number(f.size || 0)
                })
                return
            }
        }
        onError("Media file " + relPath + " is unavailable on this page (no verified site listing).")
    }

    // Captions: the site's WebVTT track, fetched only when asked, checked against its SHA-256 and
    // shown as text in the Captions panel (the system player is not given the track).
    function requestMediaCaptions(trackPath, trackLabel, mediaLabel) {
        captionsTitle = "Captions" + (trackLabel ? (" (" + Logic.sanitizeDisplayText(trackLabel, 60) + ")") : "")
            + (mediaLabel ? (": " + Logic.sanitizeDisplayText(mediaLabel, 120)) : "")
        captionsText = ""
        captionsStatus = "Downloading the captions and checking their SHA-256 hash…"
        captionsPath = String(trackPath || "")
        captionsPanelOpen = true
        if (!Logic.isSameSiteMediaPath(trackPath)) { captionsFailed("Only captions from this site can be shown."); return }
        if (!bridgeReady) { captionsFailed("The browser core is not loaded."); return }
        var tabId = root.activeNavTabId
        var navSeq = root.activeNavSeq
        resolveSameSiteMediaEntry(trackPath, tabId, navSeq, function(entry) {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            var isLezEntry = Boolean(Logic.lezChunkHashFromCid(entry.cid))
            if (!isLezEntry) {
                if (storageBackend === "none") { captionsFailed("No Logos Storage backend is available."); return }
                if (storageBackend === "basecamp" && !basecampStorageReady) { captionsFailed(root.storageStartingMessage); return }
            }
            var fetchWithRoute = function(route) {
                if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                callCore("lns_browser_core", "fetch_verified_media", [entry.cid, entry.sha256, "captions", String(entry.size || 0), route === "private" ? "true" : "false"], function(info) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (info && info.done) {
                        if (info.mode !== "reused" && info.source !== "LEZ" && !isLezEntry) noteFetchRoute(tabId, navSeq, route)
                        showVerifiedCaptions(trackPath, info.vtt_text ? String(info.vtt_text) : "")
                        return
                    }
                    if (info && info.media_id && info.cid) {
                        Logic.registerActiveMediaFetch(root.activeMediaFetches, {
                            mediaId: String(info.media_id),
                            sessionId: String(info.session_id || info.cid),
                            cid: String(info.cid),
                            sha256: String(info.sha256 || entry.sha256),
                            kind: "captions",
                            srcPath: trackPath,
                            mediaSrcPath: trackPath,
                            size: Number(entry.size || 0),
                            tabId: tabId,
                            navSeq: navSeq,
                            route: route,
                            retryDirect: route === "private" ? function() { fetchWithRoute("direct") } : null,
                            startedAt: Date.now()
                        })
                        if (!mediaSweepTimer.running) mediaSweepTimer.start()
                        return
                    }
                    captionsFailed("Unexpected reply from the browser core.")
                }, function(errMsg) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    if (route === "private" && !privateOnlyFetch && Logic.isRouteFailureDetail(errMsg)) {
                        markMixDown("captions: " + String(errMsg || ""))
                        fetchWithRoute("direct")
                        return
                    }
                    captionsFailed(String(errMsg || "Could not load the captions."))
                }, 60000)
            }
            if (isLezEntry) {
                // lez-chunk CIDs route strictly to LEZ — never probe or contact Logos Storage.
                fetchWithRoute("lez")
                return
            }
            var start = function() {
                withStorageRoute(entry.cid, fetchWithRoute, function(refusal) {
                    if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
                    captionsFailed(refusal)
                })
            }
            if (storageBackend === "basecamp") ensurePeersThen(tabId, navSeq, start)
            else start()
        }, function(resolveErr) {
            if (tabId !== root.activeNavTabId || navSeq !== root.activeNavSeq) return
            captionsFailed(String(resolveErr || "Could not find the captions file."))
        })
    }

    function showVerifiedCaptions(trackPath, vttText) {
        if (!captionsPanelOpen || trackPath !== captionsPath) return
        var res = Logic.captionsAsText(vttText)
        if (!res.ok) { captionsFailed("The captions file is not WebVTT: " + res.error); return }
        captionsText = res.text
        captionsStatus = "Checked against its SHA-256 hash. " + res.cueCount + (res.cueCount === 1 ? " caption." : " captions.")
            + " Your computer's player does not show this track."
        notice = "Captions loaded."
    }

    function captionsFailed(msg) {
        captionsText = ""
        captionsStatus = Logic.sanitizeDisplayText(String(msg || "Could not load the captions."), 300)
    }

    // A checked copy (token from the core, never a path) goes to the computer's own player.
    function openVerifiedMedia(srcPath, info, tabId, navSeq) {
        var token = (info && info.token) ? String(info.token) : ""
        if (!/^[A-Za-z0-9]{1,64}$/.test(token)) {
            setMediaState(srcPath, { status: "error", error: "The browser core did not return a checked file." })
            return
        }
        setMediaState(srcPath, {
            status: "opening",
            size: Number((info && info.size) || 0),
            durationMs: Number((info && info.duration_ms) || 0),
            error: ""
        })
        callCore("lns_browser_core", "open_verified_media", [token], function(res) {
            setMediaState(srcPath, {
                status: "opened",
                size: Number((res && res.size) || (info && info.size) || 0),
                durationMs: Number((res && res.duration_ms) || (info && info.duration_ms) || 0),
                error: ""
            })
            if (tabId === root.activeNavTabId && navSeq === root.activeNavSeq) notice = "Opened in your computer's player."
        }, function(errMsg) {
            setMediaState(srcPath, { status: "error", error: String(errMsg || "Could not open the file in your computer's player.") })
        }, 30000)
    }

    // 0.4.13: bytes/total of a media download (downloadToUrl progress events).
    function noteMediaProgress(sessionId, bytes, total) {
        var mf = Logic.findActiveMediaFetchBySession(root.activeMediaFetches, sessionId)
        if (!mf) return false
        mf.lastProgressAt = Date.now()
        if (mf.kind !== "captions") {
            var t = total > 0 ? total : Number(mf.size || 0)
            setMediaState(mf.srcPath, { stage: "download", bytes: bytes, total: t })
        }
        return true
    }

    function mediaAttemptIsCurrent(srcPath, attempt) {
        return Number(mediaAttempts[srcPath] || 0) === attempt
    }

    function requestVerifiedMediaPlayback(srcPath, mediaKind, trackPath, declaredSize) {
        if (!Logic.isSameSiteMediaPath(srcPath)) {
            setMediaState(srcPath, { status: "error", error: "Only verified same-site media files can be played." })
            return
        }
        var preCap = Logic.checkMediaSizeCap(declaredSize, maxMediaMb)
        if (!preCap.allowed) {
            setMediaState(srcPath, { status: "error", error: preCap.message })
            return
        }
        if (!bridgeReady) {
            setMediaState(srcPath, { status: "error", error: "Run inside Basecamp with `lns_browser_core` loaded." })
            return
        }
        var tabId = root.activeNavTabId
        var navSeq = root.activeNavSeq
        var kind = mediaKind === "audio" ? "audio" : "video"
        // Each press is an attempt; Cancel ends it, and every late answer for it is dropped.
        var attempt = Number(mediaAttempts[srcPath] || 0) + 1
        mediaAttempts[srcPath] = attempt
        var firstStep = Logic.decideFetchRoute(mixRouteState, Date.now(), privateOnlyFetch, storageBackend === "http" ? "http" : "basecamp") === "probe" ? "mix" : "find"
        var current = function() { return tabId === root.activeNavTabId && navSeq === root.activeNavSeq && mediaAttemptIsCurrent(srcPath, attempt) }
        setMediaState(srcPath, {
            status: "loading",
            stage: firstStep,
            stageStartedAt: Date.now(),
            bytes: 0,
            total: Number(declaredSize || 0),
            size: Number(declaredSize || 0),
            error: ""
        })
        resolveSameSiteMediaEntry(srcPath, tabId, navSeq, function(entry) {
            if (!current()) return
            var isLezEntry = Boolean(Logic.lezChunkHashFromCid(entry.cid))
            if (!isLezEntry) {
                if (storageBackend === "none") {
                    setMediaState(srcPath, { status: "error", error: "No Logos Storage backend is available to fetch media." })
                    return
                }
                if (storageBackend === "basecamp" && !basecampStorageReady) {
                    setMediaState(srcPath, { status: "error", error: root.storageStartingMessage })
                    return
                }
            }
            var knownSize = Number(entry.size || declaredSize || 0)
            var capCheck = Logic.checkMediaSizeCap(knownSize, root.maxMediaMb)
            if (!capCheck.allowed) {
                setMediaState(srcPath, { status: "error", size: knownSize, error: capCheck.message })
                return
            }
            var fetchWithRoute = function(route) {
                if (!current()) return
                var total = Number(manifestSizes[entry.cid] || knownSize || 0)
                setMediaState(srcPath, { stage: isLezEntry ? "lez_chunk" : "download", stageStartedAt: Date.now(), bytes: 0, total: total })
                callCore("lns_browser_core", "fetch_verified_media", [entry.cid, entry.sha256, kind, String(knownSize), route === "private" ? "true" : "false"], function(info) {
                    if (!current()) {
                        if (info && info.media_id) callCore("lns_browser_core", "abort_staged_media", [String(info.media_id)], function() {}, function() {}, 5000)
                        return
                    }
                    if (info && info.done) {
                        if (info.mode !== "reused" && info.source !== "LEZ" && !isLezEntry) noteFetchRoute(tabId, navSeq, route)
                        openVerifiedMedia(srcPath, info, tabId, navSeq)
                        return
                    }
                    if (info && info.media_id && info.cid) {
                        Logic.registerActiveMediaFetch(root.activeMediaFetches, {
                            mediaId: String(info.media_id),
                            sessionId: String(info.session_id || info.cid),
                            cid: String(info.cid),
                            sha256: String(info.sha256 || entry.sha256),
                            kind: kind,
                            srcPath: srcPath,
                            mediaSrcPath: srcPath,
                            size: knownSize,
                            tabId: tabId,
                            navSeq: navSeq,
                            route: route,
                            retryDirect: route === "private" ? function() { fetchWithRoute("direct") } : null,
                            startedAt: Date.now(),
                            attempt: attempt
                        })
                        if (!mediaSweepTimer.running) mediaSweepTimer.start()
                        return
                    }
                    setMediaState(srcPath, { status: "error", error: "Unexpected media fetch reply from core." })
                }, function(errMsg) {
                    if (!current()) return
                    if (route === "private" && !privateOnlyFetch && Logic.isRouteFailureDetail(errMsg)) {
                        markMixDown("media: " + String(errMsg || ""))
                        fetchWithRoute("direct")
                        return
                    }
                    setMediaState(srcPath, { status: "error", error: String(errMsg || "Media fetch failed.") })
                }, 120000)
            }
            if (isLezEntry) {
                // lez-chunk CIDs route strictly to LEZ — never probe or contact Logos Storage.
                fetchWithRoute("lez")
                return
            }
            var startCoreFetch = function() {
                if (!current()) return
                withStorageRoute(entry.cid, fetchWithRoute, function(refusal) {
                    if (!current()) return
                    setMediaState(srcPath, { status: "error", error: refusal })
                }, function(step) {
                    if (!current()) return
                    setMediaState(srcPath, { stage: step, stageStartedAt: Date.now() })
                })
            }
            if (storageBackend === "basecamp") {
                ensurePeersThen(tabId, navSeq, startCoreFetch)
            } else {
                startCoreFetch()
            }
        }, function(resolveErr) {
            if (!current()) return
            setMediaState(srcPath, { status: "error", error: String(resolveErr || "Could not locate media file.") })
        })
    }

    function cancelVerifiedMediaPlayback(srcPath) {
        if (!srcPath) return
        // Ends the attempt even before a download exists (while Mix is tried or the file is found).
        mediaAttempts[srcPath] = Number(mediaAttempts[srcPath] || 0) + 1
        var active = Logic.listActiveMediaFetches(root.activeMediaFetches)
        for (var i = 0; i < active.length; i++) {
            var mf = active[i]
            if (mf && (mf.srcPath === srcPath || mf.mediaSrcPath === srcPath)) {
                Logic.removeActiveMediaFetch(root.activeMediaFetches, mf.mediaId)
                if (mf.mediaId && root.bridgeReady) {
                    callCore("lns_browser_core", "abort_staged_media", [mf.mediaId], function() {}, function() {}, 5000)
                }
            }
        }
        if (!Logic.hasActiveMediaFetches(root.activeMediaFetches)) mediaSweepTimer.stop()
        setMediaState(srcPath, { status: "idle", error: "" })
    }

    function applySvgTextToTasks(_cid, actualHash, svgText, tasks) {
        var finishAll = function(svgPatch) {
            if (svgPatch && svgPatch.kind === "svg" && Logic.toArray(svgPatch.ops).length > 0) {
                Logic.boundedCacheSet(imageCache, actualHash, { svg: svgPatch, sha256: actualHash })
                for (var i = 0; i < tasks.length; i++) {
                    applyVerifiedImageToTab(tasks[i].tabId, tasks[i].navSeq, tasks[i].key, svgPatch)
                    completePrefetchTask(tasks[i])
                }
            } else {
                for (var j = 0; j < tasks.length; j++) {
                    failPrefetchTask(tasks[j])
                }
            }
        }
        if (bridgeReady) {
            callCore("lns_browser_core", "parse_svg_bytes", [svgText, "#18202c"], function(res) {
                finishAll(res)
            }, function() {
                finishAll(Logic.parseStandaloneSvgToNodePatch(svgText, "#18202c"))
            }, 8000)
        } else {
            finishAll(Logic.parseStandaloneSvgToNodePatch(svgText, "#18202c"))
        }
    }

    function startAssetCidDownload(task, cid, expectedSha) {
        if (!navLive(task)) {
            completePrefetchTask(task)
            return
        }
        var expSha = String(expectedSha || "").trim().toLowerCase()
        if (!Logic.isEntryPinOk(cid, expSha)) {
            noteSkippedUnverifiedAsset(task.tabId, task.navSeq)
            failPrefetchTask(task)
            return
        }
        var hasSha = Logic.isValidSha256(expSha)

        // 1. In-memory verified cache check (strictly keyed by lowercased 64-hex SHA-256)
        if (hasSha && task.kind === "image") {
            var imgHit = Logic.getCachedImageEntry(imageCache, cid, expSha)
            if (imgHit.hit) {
                if (imgHit.svg) {
                    applyVerifiedImageToTab(task.tabId, task.navSeq, task.key, imgHit.svg)
                    completePrefetchTask(task)
                    return
                }
                if (imgHit.file_url) {
                    var rawImgEnt = Logic.safeMapGet(imageCache, expSha)
                    var imgPatchMem = {
                        file_url: imgHit.file_url,
                        natural_width: (rawImgEnt && rawImgEnt.natural_width) || null,
                        natural_height: (rawImgEnt && rawImgEnt.natural_height) || null
                    }
                    applyVerifiedImageToTab(task.tabId, task.navSeq, task.key, imgPatchMem)
                    completePrefetchTask(task)
                    return
                }
            }
        }
        if (hasSha && task.kind === "font") {
            var fEntry = Logic.safeMapGet(fontCache, expSha)
            if (fEntry && fEntry.file_url && fEntry.sha256 === expSha && Logic.isPrivateSiteFontName(fEntry.private_family)) {
                applyVerifiedFontToTab(task.tabId, task.navSeq, task.key, { file_url: fEntry.file_url, private_family: fEntry.private_family })
                completePrefetchTask(task)
                return
            }
        }
        if (hasSha && task.kind === "css") {
            var cEntry = Logic.safeMapGet(cssCache, expSha)
            if (cEntry && typeof cEntry.text === "string" && cEntry.sha256 === expSha) {
                onCssAssetResolved(task.tabId, task.navSeq, task.key, cEntry.text)
                completePrefetchTask(task)
                return
            }
        }

        var fetchFromStorage = function() {
            if (!navLive(task)) {
                completePrefetchTask(task)
                return
            }
            startBasecampDownload(task.tabId, task.navSeq, cid, expSha, readerSiteBase, task.srcPath || "/", null, false, {
                purpose: "asset",
                assetKind: task.kind,
                assetKey: task.key,
                task: task,
                skipDiskCache: true,
            })
        }

        // 2. Persistent verified disk cache check (strictly by SHA-256; core re-hashes on every read)
        if (hasSha && bridgeReady) {
            var isSvg = task.kind === "image" && Logic.isSvgPath(task.srcPath)
            var diskKind = task.kind === "font" ? "font" : (task.kind === "image" && !isSvg ? "image" : "blob")
            callCore("lns_browser_core", "cache_get_verified", ["", expSha, diskKind], function(res) {
                if (!navLive(task)) {
                    completePrefetchTask(task)
                    return
                }
                if (res && res.hit && res.sha256 === expSha) {
                    if (task.kind === "font" && res.file_url && Logic.isPrivateSiteFontName(res.private_family)) {
                        var fontHit = { file_url: String(res.file_url), private_family: String(res.private_family) }
                        Logic.boundedCacheSet(fontCache, expSha, { file_url: fontHit.file_url, private_family: fontHit.private_family, sha256: expSha })
                        applyVerifiedFontToTab(task.tabId, task.navSeq, task.key, fontHit)
                        completePrefetchTask(task)
                        return
                    }
                    if (task.kind === "image" && !isSvg && res.file_url) {
                        var diskW = Number(res.width || 0) || null
                        var diskH = Number(res.height || 0) || null
                        var imgDisk = { file_url: String(res.file_url), natural_width: diskW, natural_height: diskH }
                        Logic.boundedCacheSet(imageCache, expSha, { file_url: imgDisk.file_url, natural_width: diskW, natural_height: diskH, sha256: expSha })
                        applyVerifiedImageToTab(task.tabId, task.navSeq, task.key, imgDisk)
                        completePrefetchTask(task)
                        return
                    }
                    if (task.kind === "image" && isSvg && typeof res.text === "string" && res.text.length > 0 && res.text.length <= 65536) {
                        applySvgTextToTasks("", expSha, res.text, [task])
                        return
                    }
                    if (task.kind === "css" && typeof res.text === "string") {
                        Logic.boundedCacheSet(cssCache, expSha, { text: res.text, sha256: expSha })
                        onCssAssetResolved(task.tabId, task.navSeq, task.key, res.text)
                        completePrefetchTask(task)
                        return
                    }
                }
                fetchFromStorage()
            }, function() {
                fetchFromStorage()
            }, 5000)
            return
        }

        fetchFromStorage()
    }

    function handleVerifiedAssetBytes(dl, allBytes, actualHash, isVerified) {
        if (!isVerified || !Logic.isValidSha256(actualHash)) {
            noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
            failAssetDownloadWaiters(dl)
            return
        }
        var kind = dl.assetKind
        var isLezCid = Boolean(Logic.lezChunkHashFromCid(dl.cid))
        var rawWaiters = (dl.waiters && dl.waiters.length > 0)
            ? dl.waiters
            : [{ kind: kind, key: dl.assetKey, tabId: dl.tabId, navSeq: dl.navSeq, taskId: "", expectedSha256: dl.expectedSha256 }]
        // Security (Finding 6): Verify every waiter's pinned SHA-256 individually against actualHash
        // (self-verifying lez-chunk CIDs allow an empty pin, while any provided pin MUST match).
        var waiters = []
        for (var wi = 0; wi < rawWaiters.length; wi++) {
            var wt = rawWaiters[wi]
            var wExp = String((wt && wt.expectedSha256) || "").trim().toLowerCase()
            var waiterOk = wExp ? (Logic.isValidSha256(wExp) && wExp === actualHash) : isLezCid
            if (waiterOk) {
                waiters.push(wt)
            } else {
                noteSkippedUnverifiedAsset(dl.tabId, dl.navSeq)
                failPrefetchTask(wt)
            }
        }
        if (waiters.length === 0) return

        if (kind === "game_level" || kind === "game_art") { // A split game's level file or art bundle, checked against its pin
            var levelBytes = allBytes instanceof Uint8Array ? allBytes : new Uint8Array(allBytes) // downloads arrive as plain arrays
            for (var gw = 0; gw < waiters.length; gw++) {
                if (typeof waiters[gw].onBytes === "function") waiters[gw].onBytes(levelBytes)
                completePrefetchTask(waiters[gw])
            }
            return
        }

        if (kind === "css") {
            var dec = Logic.bytesToUtf8Strict(allBytes)
            if (dec.ok && allBytes.length <= 262144) {
                Logic.boundedCacheSet(cssCache, actualHash, { text: dec.text, sha256: actualHash })
                persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
                for (var i = 0; i < waiters.length; i++) {
                    onCssAssetResolved(waiters[i].tabId, waiters[i].navSeq, waiters[i].key, dec.text)
                    completePrefetchTask(waiters[i])
                }
                return
            }
            failAssetDownloadWaiters(dl)
            return
        }

        if (kind === "image") {
            // Standalone `.svg` images go through the safe SVG Canvas path (never `data:` URLs)
            if (Logic.isSvgPath(dl.path) || Logic.isSvgBytes(allBytes)) {
                if (allBytes.length <= 65536) {
                    var svgDec = Logic.bytesToUtf8Strict(allBytes)
                    if (svgDec.ok) {
                        persistVerifiedBlobToDisk("", allBytes, actualHash, "blob")
                        applySvgTextToTasks("", actualHash, svgDec.text, waiters)
                        return
                    }
                }
                failAssetDownloadWaiters(dl)
                return
            }

            // Raster images: validate header dimensions BEFORE caching/decoding (Finding 9)
            var mime = Logic.sniffImageMimeBytes(allBytes)
            var dims = mime ? Logic.validateImageDimensions(allBytes) : { ok: false }
            if (mime && dims.ok && bridgeReady) {
                var imgB64 = Logic.bytesToBase64(allBytes)
                callCore("lns_browser_core", "cache_put_verified", ["", imgB64, actualHash, "image"], function(res) {
                    if (res && res.file_url && String(res.file_url).indexOf("file://") === 0) {
                        var natW = Number(res.width || dims.width || 0) || null
                        var natH = Number(res.height || dims.height || 0) || null
                        var imgObj = { file_url: String(res.file_url), natural_width: natW, natural_height: natH }
                        Logic.boundedCacheSet(imageCache, actualHash, { file_url: imgObj.file_url, natural_width: natW, natural_height: natH, sha256: actualHash })
                        for (var w = 0; w < waiters.length; w++) {
                            applyVerifiedImageToTab(waiters[w].tabId, waiters[w].navSeq, waiters[w].key, imgObj)
                            completePrefetchTask(waiters[w])
                        }
                    } else {
                        failAssetDownloadWaiters(dl)
                    }
                }, function() {
                    failAssetDownloadWaiters(dl)
                }, 15000)
                return
            }
            failAssetDownloadWaiters(dl)
            return
        }

        if (kind === "font") {
            // Fonts: write ONLY verified isolated bytes to disk cache and load via `file://` URL + private family
            if (bridgeReady) {
                var fontB64 = Logic.bytesToBase64(allBytes)
                callCore("lns_browser_core", "cache_put_verified", ["", fontB64, actualHash, "font"], function(res) {
                    if (res && res.file_url && String(res.file_url).indexOf("file://") === 0 && Logic.isPrivateSiteFontName(res.private_family)) {
                        var fontObj = { file_url: String(res.file_url), private_family: String(res.private_family) }
                        Logic.boundedCacheSet(fontCache, actualHash, { file_url: fontObj.file_url, private_family: fontObj.private_family, sha256: actualHash })
                        for (var f = 0; f < waiters.length; f++) {
                            applyVerifiedFontToTab(waiters[f].tabId, waiters[f].navSeq, waiters[f].key, fontObj)
                            completePrefetchTask(waiters[f])
                        }
                    } else {
                        failAssetDownloadWaiters(dl)
                    }
                }, function() {
                    failAssetDownloadWaiters(dl)
                }, 15000)
                return
            }
            failAssetDownloadWaiters(dl)
            return
        }

        failAssetDownloadWaiters(dl)
    }

    function applyVerifiedCssToTab(tabId, navSeq, key, cssText) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        var nextSheets = Object.assign(Logic.createSafeMap(), t.stylesheetsMap || {})
        Logic.safeMapSet(nextSheets, key, cssText)
        patchTabById(tabId, { stylesheetsMap: nextSheets })
        if (t.rawHtml) {
            rerenderTabStatic(tabId, navSeq, currentViewportWidth())
        }
    }

    function applyVerifiedImageToTab(tabId, navSeq, key, fileUrlOrSvg) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        // Security (Round 2 New 4 & New 9): Enforce page-wide raster pixel budget (64 MP)
        // and page-wide SVG op/path-byte budget across all fetched images & standalone SVGs.
        if (Logic.safeMapGet(t.imageDataMap, key) === undefined) {
            var budget = t.assetBudget || Logic.createPageAssetBudget(0, 0)
            if (fileUrlOrSvg && typeof fileUrlOrSvg === "object" && fileUrlOrSvg.kind === "svg") {
                if (!Logic.consumeSvgWorkBudget(budget, fileUrlOrSvg)) return
            } else if (fileUrlOrSvg && typeof fileUrlOrSvg === "object" && fileUrlOrSvg.natural_width && fileUrlOrSvg.natural_height) {
                if (!Logic.consumeImagePixelBudget(budget, fileUrlOrSvg.natural_width, fileUrlOrSvg.natural_height)) return
            }
        }
        var nextImgs = Object.assign(Logic.createSafeMap(), t.imageDataMap || {})
        Logic.safeMapSet(nextImgs, key, fileUrlOrSvg)
        if (t.staticDoc) {
            var patched = Logic.patchStaticDocAssets(t.staticDoc, nextImgs, t.fontUrlMap)
            patchTabById(tabId, { imageDataMap: nextImgs, staticDoc: patched })
        } else {
            patchTabById(tabId, { imageDataMap: nextImgs })
        }
    }

    function applyVerifiedFontToTab(tabId, navSeq, key, fontEntry) {
        var idx = findTabIndexById(tabId)
        if (idx === -1) return
        var t = tabs[idx]
        if (!t || t.navSeq !== navSeq) return
        var nextFonts = Object.assign(Logic.createSafeMap(), t.fontUrlMap || {})
        Logic.safeMapSet(nextFonts, key, fontEntry)
        if (t.staticDoc) {
            var patched = Logic.patchStaticDocAssets(t.staticDoc, t.imageDataMap, nextFonts)
            patchTabById(tabId, { fontUrlMap: nextFonts, staticDoc: patched })
        } else {
            patchTabById(tabId, { fontUrlMap: nextFonts })
        }
    }

    // ── The Finisher claim (docs/GAME-REPLAY.md §3) ───────────────────────────────────────
    /** Hands a won run to `lez.game.finish` (Logos Pioneers stores the replay and claims); the answer goes back to the
     *  player that asked, for the run that asked (a restart or a closed player drops it). */
    function claimGameFinish(player, serial, replay) {
        var answer = function(ok, message, state, number) {
            if (gameTestLoader.item === player && player) player.claimAnswered(serial, ok, message, state || "", number || "")
        }
        if (!player || !player.finish) return
        var text = String(replay || "")
        if (text === "" || text.length > Logic.INTENT_MAX_STRING_CHARS) { answer(false, Logic.GAME_FINISH_TOO_LONG); return }
        if (!bridgeReady || !logos.request) { answer(false, Logic.GAME_FINISH_NO_PROVIDER); return }
        var params = Logic.gameFinishParams(player.gameRoot, player.finish.gameId, player.gameName, player.finish.title, text)
        try {
            logos.request(Logic.GAME_FINISH_INTENT, params, function(a, b, c) {
                var r = Logic.gameFinishAnswer(a, b, c)
                answer(r.ok, r.message, r.state, r.number)
            })
        } catch (e) {
            answer(false, "Basecamp could not open Logos Pioneers: " + String(e && e.message ? e.message : e).slice(0, 200))
        }
    }

    // ── Publish & Settings ───────────────────────────────────────────────
    function handoffToNames(intentParams, summaryLabel) {
        lastDeepLink = Logic.buildPublishDeepLink(intentParams)
        if (!bridgeReady || !logos.request) {
            loading = false
            problem = "Basecamp intent bridge unavailable. Copy the deep link below to finish in Names."
            return
        }
        notice = summaryLabel + " Opening Names to verify ownership & approve..."
        logos.request("names.publish_site", intentParams, function(a, b, c) {
            var res = Logic.intentResult(a, b, c)
            loading = false
            if (res.ok) {
                problem = ""
                notice = "Published on-chain to lns://" + intentParams.name + "!"
                publishOpen = false
                openUrlInNativeTab("lns://" + intentParams.name)
            } else {
                notice = ""
                problem = Logic.intentErrorText(res.error, "Names")
            }
        })
    }

    function publishAndBind() {
        var name = Logic.normalizeName(pubName)
        if (!name || !Logic.isValidName(name)) {
            problem = "Enter a valid LNS name (e.g. helloworld)."
            return
        }
        pubName = name
        loading = true
        problem = ""
        notice = ""
        lastDeepLink = ""

        resolveNameWithRetry(name, function(record) {
            if (!record) {
                loading = false
                problem = "LNS name \"" + name + "\" is not registered on LEZ yet. Register it in Names first."
                return
            }

            if (pubMode === "page") {
                if (!pubHtml.trim()) { loading = false; problem = "Paste HTML content first."; return }
                if (Logic.utf8ToBytes(pubHtml).length > 78 * 1024) {
                    loading = false
                    problem = "HTML exceeds the 78 KB on-chain SetPage limit. Switch to Logos Storage CID mode."
                    return
                }
                var intentProblem = Logic.onChainPageIntentProblem(pubHtml)
                if (intentProblem) { loading = false; problem = intentProblem; return }
                handoffToNames({ name: name, html: pubHtml, return_app: "lns_browser" }, "Prepared on-chain HTML page.")
                return
            }

            if (storageBackend === "basecamp") {
                if (!basecampStorageReady) {
                    loading = false
                    problem = "Basecamp's Storage node is not ready yet. Start it in Settings or switch to On-Chain HTML (≤ 78 KB)."
                    return
                }
                if (pubLocalPath.trim().length > 0) {
                    callCore("lns_browser_core", "storage_upload_url", [pubLocalPath.trim(), "65536", "true"], function(sessionId) {
                        activeUpload = { sessionId: String(sessionId), name: name, sha256: "", mode: "url", sentChunk: true }
                        notice = "Uploading file to Basecamp Logos Storage (advertising to P2P network)..."
                    }, function(err) {
                        loading = false
                        problem = "Basecamp Storage upload failed: " + err
                    }, 30000)
                } else {
                    if (!pubHtml.trim()) { loading = false; problem = "Paste HTML content or enter a file path first."; return }
                    var hashHex = Logic.sha256HexUtf8(pubHtml)
                    callCore("lns_browser_core", "storage_upload_init", ["index.html", "65536", "true"], function(sessionId) {
                        var sid = String(sessionId)
                        activeUpload = { sessionId: sid, name: name, sha256: hashHex, mode: "chunks", sentChunk: true }
                        notice = "Uploading HTML to Basecamp Logos Storage (advertising to P2P network)..."
                        callCore("storage_module", "uploadChunk", [sid, pubHtml], function() {}, function(err) {
                            activeUpload = null
                            loading = false
                            problem = "Basecamp Storage uploadChunk failed: " + err
                        }, 30000)
                    }, function(err) {
                        loading = false
                        problem = "Basecamp Storage uploadInit failed: " + err
                    }, 30000)
                }
                return
            }

            if (storageBackend === "http" && storageApiInput.trim() !== "") {
                if (storageInfo && storageInfo.mock) {
                    loading = false
                    problem = "Refused to publish to the local stand-in mock. Use Basecamp's built-in Storage module, a real Logos Storage node, or On-Chain HTML."
                    return
                }
                var doneUpload = function(uploaded) {
                    lastPublished = uploaded
                    var built = Logic.buildProfileEntries(uploaded.root_cid, uploaded.sha256, uploaded.mode)
                    if (!built.ok) { loading = false; problem = built.error; return }
                    handoffToNames({
                        name: name,
                        cid: uploaded.root_cid,
                        sha256: uploaded.sha256,
                        site_type: uploaded.mode || "single",
                        return_app: "lns_browser"
                    }, "Uploaded to Logos Storage (" + Logic.shortHash(uploaded.root_cid) + ").")
                }
                if (pubLocalPath.trim().length > 0) {
                    callCore("lns_browser_core", "publish_path", [pubLocalPath.trim(), pubTitle.trim()], doneUpload, function(err) {
                        loading = false; problem = err
                    }, 120000)
                } else {
                    callCore("lns_browser_core", "publish_html", [pubHtml, pubTitle.trim()], doneUpload, function(err) {
                        loading = false; problem = err
                    }, 60000)
                }
                return
            }

            loading = false
            problem = "No real Logos Storage node is configured. Install Basecamp's Storage module, enter a real Logos Storage URL in Settings, or switch to On-Chain HTML (≤ 78 KB)."
        }, function(err) {
            loading = false
            problem = "Could not check LNS name: " + err
        })
    }

    // Round 3 Finding 4: the built-in seed peer toggle is saved at once and forces a fresh dial.
    function setUseDefaultSeedPeer(on) {
        useDefaultSeedPeer = !!on
        forceStoragePeerRedial()
        if (!bridgeReady) return
        callCore("lns_browser_core", "config_set", [JSON.stringify({ use_default_seed_peer: useDefaultSeedPeer })], function(v) {
            if (v && typeof v.use_default_seed_peer === "boolean") useDefaultSeedPeer = v.use_default_seed_peer
            notice = useDefaultSeedPeer ? "Built-in seed peer turned on." : "Built-in seed peer turned off."
            if (basecampStorageReady) connectStoragePeers(null)
        }, function(err) {
            problem = "Could not save the seed peer setting: " + err
        }, 5000)
    }

    // Reduce motion / More contrast: saved at once; the page re-renders through mediaSchemeParam
    function setReduceMotion(on) {
        reduceMotion = !!on
        notice = reduceMotion ? "Reduce motion turned on." : "Reduce motion turned off."
        if (!bridgeReady) return
        callCore("lns_browser_core", "config_set", [JSON.stringify({ reduce_motion: reduceMotion })], function(v) {
            if (v && typeof v.reduce_motion === "boolean") reduceMotion = v.reduce_motion
        }, function(err) {
            problem = "Could not save the reduce motion setting: " + err
        }, 5000)
    }
    function setMoreContrast(on) {
        moreContrastSetting = !!on
        notice = moreContrastSetting ? "More contrast turned on." : "More contrast turned off."
        if (!bridgeReady) return
        callCore("lns_browser_core", "config_set", [JSON.stringify({ more_contrast: moreContrastSetting })], function(v) {
            if (v && typeof v.more_contrast === "boolean") moreContrastSetting = v.more_contrast
        }, function(err) {
            problem = "Could not save the more contrast setting: " + err
        }, 5000)
    }

    // Page text size: saved at once (like the seed peer toggle), page re-lays out at once
    function setPageTextPercent(p) {
        var next = Logic.clampPageTextPercent(p)
        if (next === pageTextPercent) {
            notice = next >= Logic.PAGE_TEXT_PERCENT_MAX ? "Page text is at its largest size (" + next + "%)."
                : (next <= Logic.PAGE_TEXT_PERCENT_MIN ? "Page text is at its smallest size (" + next + "%)." : "Page text size " + next + "%.")
            return
        }
        pageTextPercent = next
        notice = "Page text size " + next + "%."
        if (!bridgeReady) return
        callCore("lns_browser_core", "config_set", [JSON.stringify({ page_text_percent: next })], function(v) {
            if (v && v.page_text_percent !== undefined) pageTextPercent = Logic.clampPageTextPercent(v.page_text_percent)
        }, function(err) {
            problem = "Could not save the page text size: " + err
        }, 5000)
    }

    function setMaxMediaMb(mb) {
        var next = Logic.clampMaxMediaMb(mb)
        if (next === maxMediaMb) {
            notice = next >= Logic.MAX_MAX_MEDIA_MB
                ? ("Media size limit is at its maximum (" + next + " MB).")
                : (next <= Logic.MIN_MAX_MEDIA_MB
                    ? ("Media size limit is at its minimum (" + next + " MB).")
                    : ("Media size limit " + next + " MB."))
            return
        }
        maxMediaMb = next
        notice = "Media size limit set to " + next + " MB."
        if (!bridgeReady) return
        callCore("lns_browser_core", "config_set", [JSON.stringify({ max_media_mb: next })], function(v) {
            if (v && v.max_media_mb !== undefined) maxMediaMb = Logic.clampMaxMediaMb(v.max_media_mb)
        }, function(err) {
            problem = "Could not save the media size limit: " + err
        }, 5000)
    }

    function saveSettings() {
        var trimmed = storageApiInput.trim()
        if (Logic.isPort8080Url(trimmed)) {
            problem = "Port 8080 is used by the Logos Blockchain node, not Logos Storage."
            return
        }
        var peersParsed = Logic.parseStoragePeers(storagePeersInput)
        if (!peersParsed.ok) {
            problem = "Storage peers invalid: " + peersParsed.errors.join("; ")
            return
        }
        var payload = JSON.stringify({
            storage_api: trimmed,
            storage_peers_text: peersParsed.peers.map(function(p) { return p.line }).join("\n"),
            use_default_seed_peer: useDefaultSeedPeer
        })
        callCore("lns_browser_core", "config_set", [payload], function(v) {
            storageApiInput = v && v.storage_api ? v.storage_api : ""
            if (v && typeof v.storage_peers_text === "string") storagePeersInput = v.storage_peers_text
            if (v && typeof v.use_default_seed_peer === "boolean") useDefaultSeedPeer = v.use_default_seed_peer
            forceStoragePeerRedial()
            problem = ""
            if (storageApiInput === "") {
                storageBackend = basecampStorageInstalled ? "basecamp" : "none"
                notice = basecampStorageInstalled ? "Saved settings (using Basecamp's built-in Logos Storage module)." : "Saved settings."
                if (basecampStorageReady) connectStoragePeers(null)
            } else {
                storageBackend = "http"
                notice = "Saved settings (external Storage API: " + storageApiInput + ")."
                refreshHttpStorageStatus()
            }
            settingsOpen = false
        }, function(err) {
            problem = err
        })
    }

    // ── Keyboard Shortcuts ───────────────────────────────────────────────
    Shortcut { sequences: ["Ctrl+L"]; onActivated: { urlEdit.forceActiveFocus(); urlEdit.selectAll() } }
    Shortcut { sequences: ["Ctrl+T"]; onActivated: root.openNewTab("", true) }
    Shortcut { sequences: ["Ctrl+W"]; onActivated: if (root.activeTabIndex >= 0) root.closeTabByUser(root.activeTabIndex) }
    Shortcut { sequences: ["Ctrl+R"]; onActivated: root.reloadOrStop() }
    Shortcut { sequences: ["Ctrl+["]; onActivated: root.goBack() }
    Shortcut { sequences: ["Ctrl+]"]; onActivated: root.goForward() }
    Shortcut {
        sequences: ["Ctrl+F"]
        onActivated: {
            root.closeAllPopups()
            root.findOpen = true
            Qt.callLater(function() { findInput.forceActiveFocus(); findInput.selectAll() })
        }
    }
    Shortcut {
        sequences: ["Ctrl+Y"]
        onActivated: root.openHistoryPage()
    }
    Shortcut {
        sequences: ["Ctrl+Shift+R"]
        onActivated: root.toggleReadingMode()
    }
    Shortcut {
        sequences: ["Ctrl++", "Ctrl+="]
        onActivated: {
            if (root.activeTabReadingMode) root.stepReadingFontSize(Logic.READING_FONT_SIZE_STEP)
            else if (root.activeTab) root.setZoom(root.activeTab.zoomPercent + 10)
        }
    }
    Shortcut {
        sequences: ["Ctrl+-"]
        onActivated: {
            if (root.activeTabReadingMode) root.stepReadingFontSize(-Logic.READING_FONT_SIZE_STEP)
            else if (root.activeTab) root.setZoom(root.activeTab.zoomPercent - 10)
        }
    }
    Shortcut {
        sequences: ["Ctrl+0"]
        onActivated: {
            if (root.activeTabReadingMode) root.resetReadingFontSize()
            else if (root.activeTab) root.setZoom(100)
        }
    }
    // The Browser went to the back: another Basecamp app took the keyboard (focus left the Browser), another program is
    // in front, or the window was hidden or minimised. A running game pauses and says so (P or a click plays on).
    // Each signal counts only once it has been seen in its "in front" state, so a host that never reports one
    // never pauses a game. Checked after a short settle, so focus passing between two items is not "away".
    property bool hostAway: false
    // Basecamp (0.2.0+) sets the context property isActiveTab on each app: false while another app's tab is in front.
    // A hidden tab keeps its focus item and keeps drawing (seen on Basecamp 0.4.2), so focus and window state alone
    // can't tell; the timer re-reads it while a game is open, in case Basecamp added it after this binding ran.
    property bool hostTabActive: typeof isActiveTab === "undefined" ? true : !!isActiveTab
    onHostTabActiveChanged: hostAwayTimer.restart()
    Timer {
        interval: 500; repeat: true; running: root.gameTestOpen
        onTriggered: if (typeof isActiveTab !== "undefined" && root.hostTabActive !== !!isActiveTab) root.hostTabActive = !!isActiveTab
    }
    property bool hostFocusSeen: false
    property bool hostAppSeenActive: false
    property bool hostWindowSeenActive: false
    function itemInsideBrowser(it) {
        for (var p = it; p; p = p.parent) if (p === root) return true
        return false
    }
    function updateHostAway() {
        var w = root.Window.window
        var inside = itemInsideBrowser(w ? w.activeFocusItem : null)
        if (inside) hostFocusSeen = true
        var appActive = Qt.application.state === Qt.ApplicationActive
        if (appActive) hostAppSeenActive = true
        var winActive = !!(w && w.active)
        if (winActive) hostWindowSeenActive = true
        var vis = w ? w.visibility : Window.Windowed
        hostAway = !root.visible || !hostTabActive || vis === Window.Hidden || vis === Window.Minimized
            || (hostAppSeenActive && !appActive) || (hostWindowSeenActive && !winActive) || (hostFocusSeen && !inside)
    }
    onHostAwayChanged: {
        if (!gameTestOpen || !gameTestLoader.item) return
        if (hostAway) gameTestLoader.item.hostPause()
        else if (!gameOffTab) Qt.callLater(focusActiveViewport) // back from another Basecamp app: the keys are the game's
    }
    onVisibleChanged: hostAwayTimer.restart()
    Timer { id: hostAwayTimer; interval: 250; onTriggered: root.updateHostAway() }
    Connections {
        target: root.Window.window
        ignoreUnknownSignals: true
        function onActiveFocusItemChanged() { hostAwayTimer.restart() }
        function onActiveChanged() { hostAwayTimer.restart() }
        function onVisibilityChanged() { hostAwayTimer.restart() }
    }
    Connections {
        target: Qt.application
        function onStateChanged() { hostAwayTimer.restart() }
    }

    // Something the Escape shortcut below closes is open: the game (which takes Esc to close itself) lets it go first.
    readonly property bool escapeClosesPanel: addFavoriteOpen || renameFavoriteTarget !== null || menuOpen || navDropdownMode !== ""
        || tileMenuTarget !== null || historyClearConfirm || findOpen || pendingDownload !== null || pendingExternalUrl !== ""
        || downloadsDrawerOpen || settingsOpen || publishOpen || verifiedDrawerOpen || filesDrawerOpen
    Shortcut {
        sequences: ["Escape"]
        onActivated: {
            if (root.addFavoriteOpen) {
                root.addFavoriteOpen = false
                root.focusActiveViewport()
            } else if (root.renameFavoriteTarget !== null) {
                root.renameFavoriteTarget = null
                root.focusActiveViewport()
            } else if (root.menuOpen) {
                root.closeAllPopups()
                if (menuBtn) menuBtn.forceActiveFocus()
            } else if (root.navDropdownMode !== "") {
                var wasMode = root.navDropdownMode
                root.closeAllPopups()
                if (wasMode === "forward" && fwdBtn) fwdBtn.forceActiveFocus()
                else if (backBtn) backBtn.forceActiveFocus()
            } else if (root.tileMenuTarget !== null) {
                root.closeAllPopups()
                root.focusActiveViewport()
            } else if (root.historyClearConfirm) {
                root.historyClearConfirm = false
            } else if (root.findOpen) {
                root.findOpen = false
                root.focusActiveViewport()
            } else if (root.pendingDownload !== null) {
                root.pendingDownload = null
            } else if (root.pendingExternalUrl !== "") {
                root.pendingExternalUrl = ""
            } else if (root.downloadsDrawerOpen) {
                root.downloadsDrawerOpen = false
                if (root.gameTestOpen) root.focusActiveViewport() // back to the game, which stays
            } else if (root.settingsOpen) {
                root.settingsOpen = false
                if (root.gameTestOpen) root.focusActiveViewport()
            } else if (root.publishOpen) {
                root.publishOpen = false
                if (root.gameTestOpen) root.focusActiveViewport()
            } else if (root.verifiedDrawerOpen) {
                root.verifiedDrawerOpen = false
                if (verBadge && verBadge.visible) verBadge.forceActiveFocus()
            } else if (root.filesDrawerOpen) {
                root.filesDrawerOpen = false
            } else if (urlEdit && urlEdit.activeFocus) {
                root.leaveAddressBar()
            }
        }
    }

    // Left / Right keyboard navigation for the standalone PDF viewer when no text field or drawer has focus.
    Shortcut {
        sequences: ["Left"]
        context: Qt.WindowShortcut
        enabled: standalonePdfView.visible && !root.hasModalDialog && !root.findOpen && !root.settingsOpen && !root.publishOpen && !(urlEdit && urlEdit.activeFocus)
        onActivated: standalonePdfView.goPreviousPage()
    }
    Shortcut {
        sequences: ["Right"]
        context: Qt.WindowShortcut
        enabled: standalonePdfView.visible && !root.hasModalDialog && !root.findOpen && !root.settingsOpen && !root.publishOpen && !(urlEdit && urlEdit.activeFocus)
        onActivated: standalonePdfView.goNextPage()
    }

    // ── Native In-Tab Browser UI ─────────────────────────────────────────
    Rectangle {
        anchors.fill: parent
        color: root.slate

        ColumnLayout {
            anchors.fill: parent
            spacing: 0
            enabled: !root.hasModalDialog

            // 1. Tab Strip
            Rectangle {
                id: tabStripBar
                Layout.fillWidth: true
                height: px(36)
                color: root.card
                Accessible.role: Accessible.PageTabList
                Accessible.name: "Browser tabs"

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: px(8)
                    anchors.rightMargin: px(8)
                    spacing: px(4)

                    Flickable {
                        id: tabStripFlick
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        contentWidth: tabRow.implicitWidth
                        clip: true

                        Row {
                            id: tabRow
                            height: parent.height
                            spacing: px(4)
                            y: px(4)

                            Repeater {
                                model: root.tabs
                                delegate: Rectangle {
                                    id: tabDelegate
                                    required property var modelData
                                    required property int index
                                    readonly property bool isCurrent: index === root.activeTabIndex
                                    readonly property bool hasSiteIcon: !!(modelData && modelData.url && modelData.kind !== "internal")
                                    readonly property string tabAvatarUrl: (hasSiteIcon && !modelData.noSiteState) ? root.avatarUrlFor(modelData.host || modelData.url) : ""
                                    readonly property string tabLabel: Logic.formatTabTitle(modelData)
                                    width: Math.max(px(120), Math.min(px(220), tabTitleTxt.implicitWidth + (hasSiteIcon ? px(62) : px(44))))
                                    height: px(28)
                                    radius: px(7)
                                    color: isCurrent ? root.slate : root.raised
                                    border.color: isCurrent ? root.brass : root.line
                                    activeFocusOnTab: true
                                    onActiveFocusChanged: if (activeFocus) root.ensureHorizontalVisible(tabStripFlick, tabDelegate)
                                    Keys.onReturnPressed: function(event) { root.selectTab(index); event.accepted = true }
                                    Keys.onEnterPressed: function(event) { root.selectTab(index); event.accepted = true }
                                    Keys.onSpacePressed: function(event) { root.selectTab(index); event.accepted = true }
                                    Accessible.role: Accessible.PageTab
                                    Accessible.name: tabLabel
                                    Accessible.description: isCurrent ? "Current tab" : "Switch to tab"
                                    Accessible.selected: isCurrent
                                    Accessible.focusable: true
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: root.selectTab(index)

                                    RowLayout {
                                        anchors.fill: parent
                                        anchors.leftMargin: px(8)
                                        anchors.rightMargin: px(6)
                                        spacing: px(6)

                                        // Tab favicon (verified avatar or stable colored first-letter square)
                                        Rectangle {
                                            visible: hasSiteIcon
                                            Layout.preferredWidth: px(16); Layout.preferredHeight: px(16)
                                            width: px(16); height: px(16); radius: px(4)
                                            color: tabAvatarImg.visible ? root.card : Logic.siteColorForName(modelData.host || modelData.url)
                                            clip: true
                                            Layout.alignment: Qt.AlignVCenter
                                            Accessible.ignored: true

                                            Loader {
                                                id: tabAvatarImg
                                                anchors.fill: parent
                                                property string rawAvatarUrl: tabAvatarUrl
                                                property string resolvedSource: ""
                                                property int reqGen: 0
                                                property bool alive: true
                                                property bool readyInit: false
                                                function releaseSource() {
                                                    var prev = resolvedSource
                                                    resolvedSource = ""
                                                    if (prev !== "") root.releaseRasterImage(prev)
                                                }
                                                function refreshSource() {
                                                    reqGen += 1
                                                    var gen = reqGen
                                                    releaseSource()
                                                    if (rawAvatarUrl === "") return
                                                    root.resolveRasterImage(rawAvatarUrl, function(res) {
                                                        if (!alive || gen !== reqGen) {
                                                            if (res && res.ok && res.source) root.releaseRasterImage(res.source)
                                                            return
                                                        }
                                                        if (res && res.ok && res.source) resolvedSource = res.source
                                                    })
                                                }
                                                onRawAvatarUrlChanged: if (readyInit) refreshSource()
                                                Component.onCompleted: { readyInit = true; refreshSource() }
                                                Component.onDestruction: { alive = false; reqGen += 1; releaseSource() }
                                                active: resolvedSource !== ""
                                                visible: active && item !== null && item.status === Image.Ready
                                                sourceComponent: Image {
                                                    source: tabAvatarImg.resolvedSource
                                                    fillMode: Image.PreserveAspectCrop
                                                    asynchronous: true
                                                    sourceSize.width: 64
                                                    sourceSize.height: 64
                                                    Accessible.ignored: true
                                                    onStatusChanged: if (status === Image.Error) tabAvatarImg.releaseSource()
                                                }
                                            }

                                            Text {
                                                anchors.centerIn: parent
                                                visible: !tabAvatarImg.visible
                                                textFormat: Text.PlainText
                                                text: Logic.siteInitial(modelData.title, modelData.host, modelData.url)
                                                color: "#ffffff"
                                                font.pixelSize: px(10)
                                                font.bold: true
                                                Accessible.ignored: true
                                            }
                                        }

                                        Text {
                                            id: tabTitleTxt
                                            Layout.fillWidth: true
                                            textFormat: Text.PlainText
                                            text: (modelData.loading ? "◌ " : "") + tabDelegate.tabLabel
                                            color: root.ink
                                            font.pixelSize: px(12)
                                            font.bold: isCurrent
                                            elide: Text.ElideRight
                                            Accessible.ignored: true
                                        }

                                        Rectangle {
                                            id: closeTabBtn
                                            width: px(18); height: px(18); radius: px(4)
                                            color: "transparent"
                                            activeFocusOnTab: true
                                            onActiveFocusChanged: if (activeFocus) root.ensureHorizontalVisible(tabStripFlick, tabDelegate)
                                            Keys.onReturnPressed: function(event) { root.closeTabByUser(index); root.focusPageLater(); event.accepted = true }
                                            Keys.onEnterPressed: function(event) { root.closeTabByUser(index); root.focusPageLater(); event.accepted = true }
                                            Keys.onSpacePressed: function(event) { root.closeTabByUser(index); root.focusPageLater(); event.accepted = true }
                                            Accessible.role: Accessible.Button
                                            Accessible.name: "Close tab " + tabDelegate.tabLabel
                                            Accessible.focusable: true
                                            Accessible.focused: activeFocus
                                            Accessible.onPressAction: { root.closeTabByUser(index); root.focusPageLater() }
                                            Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(10); Accessible.ignored: true }
                                            MouseArea {
                                                anchors.fill: parent
                                                cursorShape: Qt.PointingHandCursor
                                                onClicked: function(mouse) { mouse.accepted = true; root.closeTabByUser(index) }
                                            }
                                            Rectangle {
                                                visible: closeTabBtn.activeFocus
                                                anchors.fill: parent
                                                radius: closeTabBtn.radius
                                                color: "transparent"
                                                border.width: 2
                                                border.color: root.focusRing
                                                z: 20
                                                Accessible.ignored: true
                                            }
                                        }
                                    }

                                    MouseArea {
                                        anchors.fill: parent
                                        anchors.rightMargin: px(24)
                                        cursorShape: Qt.PointingHandCursor
                                        onClicked: root.selectTab(index)
                                    }

                                    Rectangle {
                                        visible: tabDelegate.activeFocus
                                        anchors.fill: parent
                                        radius: tabDelegate.radius
                                        color: "transparent"
                                        border.width: 2
                                        border.color: root.focusRing
                                        z: 20
                                        Accessible.ignored: true
                                    }
                                }
                            }
                        }
                    }

                    Rectangle {
                        id: newTabBtn
                        width: px(28); height: px(28); radius: px(6)
                        color: root.raised; border.color: root.line
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.openNewTab("", true); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.openNewTab("", true); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.openNewTab("", true); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "New tab"
                        Accessible.description: "Open a new tab (Ctrl+T)"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.openNewTab("", true)
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "+"; color: root.ink; font.pixelSize: px(15); font.bold: true; Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.openNewTab("", true) }
                        Rectangle {
                            visible: newTabBtn.activeFocus
                            anchors.fill: parent
                            radius: newTabBtn.radius
                            color: "transparent"
                            border.width: 2
                            border.color: root.focusRing
                            z: 20
                            Accessible.ignored: true
                        }
                    }
                }

                Rectangle {
                    anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
                    height: 1; color: root.line
                    Accessible.ignored: true
                }
            }

            // 2. Navigation & Address Toolbar (one row: Back, Forward, Reload/Stop, Home, Address Bar, ⋯ Menu)
            Rectangle {
                id: navToolbar
                Layout.fillWidth: true
                height: px(46)
                color: root.slate
                Accessible.role: Accessible.ToolBar
                Accessible.name: "Navigation toolbar"

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: root.narrowToolbar ? px(6) : px(10)
                    anchors.rightMargin: root.narrowToolbar ? px(6) : px(10)
                    spacing: px(6)

                    // Back (click goes back; press-and-hold, right-click, or Down arrow opens Back list)
                    Rectangle {
                        id: backBtn
                        readonly property bool canBack: Logic.canTabGoBack(root.activeTab)
                        Layout.preferredWidth: px(32); Layout.preferredHeight: px(32)
                        width: px(32); height: px(32); radius: px(7)
                        color: root.navDropdownMode === "back" ? root.card : root.raised
                        border.color: root.navDropdownMode === "back" ? root.brass : root.line
                        opacity: canBack ? 1.0 : 0.4
                        activeFocusOnTab: canBack
                        Keys.onReturnPressed: function(event) { if (canBack) { root.navDropdownMode = ""; root.goBack(); event.accepted = true } }
                        Keys.onEnterPressed: function(event) { if (canBack) { root.navDropdownMode = ""; root.goBack(); event.accepted = true } }
                        Keys.onSpacePressed: function(event) { if (canBack) { root.navDropdownMode = ""; root.goBack(); event.accepted = true } }
                        Keys.onDownPressed: function(event) { if (canBack) { root.openNavDropdown("back", true); event.accepted = true } }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Back"
                        Accessible.description: canBack ? "Go back (Ctrl+[). Press Down arrow for back history." : "Back unavailable"
                        Accessible.focusable: canBack
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: if (canBack) { root.navDropdownMode = ""; root.goBack() }
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "←"; color: root.ink; font.pixelSize: px(14); Accessible.ignored: true }
                        MouseArea {
                            anchors.fill: parent
                            enabled: backBtn.canBack
                            acceptedButtons: Qt.LeftButton | Qt.RightButton
                            pressAndHoldInterval: 350
                            cursorShape: Qt.PointingHandCursor
                            property bool heldOpen: false
                            onPressed: function(mouse) {
                                heldOpen = false
                                if (mouse.button === Qt.RightButton) {
                                    root.openNavDropdown("back", false)
                                }
                            }
                            onPressAndHold: function(mouse) {
                                if (mouse.button === Qt.LeftButton) {
                                    heldOpen = true
                                    root.openNavDropdown("back", false)
                                }
                            }
                            onClicked: function(mouse) {
                                if (mouse.button === Qt.LeftButton && !heldOpen) {
                                    root.navDropdownMode = ""
                                    root.goBack()
                                }
                            }
                        }
                        Rectangle {
                            visible: backBtn.activeFocus
                            anchors.fill: parent
                            radius: backBtn.radius
                            color: "transparent"
                            border.width: 2
                            border.color: root.focusRing
                            z: 20
                            Accessible.ignored: true
                        }
                    }

                    // Forward (click goes forward; press-and-hold, right-click, or Down arrow opens Forward list)
                    Rectangle {
                        id: fwdBtn
                        objectName: "lnsb.fwdBtn"
                        visible: !root.narrowToolbar // narrow: Ctrl+] still goes forward
                        readonly property bool canFwd: Logic.canTabGoForward(root.activeTab)
                        Layout.preferredWidth: px(32); Layout.preferredHeight: px(32)
                        width: px(32); height: px(32); radius: px(7)
                        color: root.navDropdownMode === "forward" ? root.card : root.raised
                        border.color: root.navDropdownMode === "forward" ? root.brass : root.line
                        opacity: canFwd ? 1.0 : 0.4
                        activeFocusOnTab: canFwd
                        Keys.onReturnPressed: function(event) { if (canFwd) { root.navDropdownMode = ""; root.goForward(); event.accepted = true } }
                        Keys.onEnterPressed: function(event) { if (canFwd) { root.navDropdownMode = ""; root.goForward(); event.accepted = true } }
                        Keys.onSpacePressed: function(event) { if (canFwd) { root.navDropdownMode = ""; root.goForward(); event.accepted = true } }
                        Keys.onDownPressed: function(event) { if (canFwd) { root.openNavDropdown("forward", true); event.accepted = true } }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Forward"
                        Accessible.description: canFwd ? "Go forward (Ctrl+]). Press Down arrow for forward history." : "Forward unavailable"
                        Accessible.focusable: canFwd
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: if (canFwd) { root.navDropdownMode = ""; root.goForward() }
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "→"; color: root.ink; font.pixelSize: px(14); Accessible.ignored: true }
                        MouseArea {
                            anchors.fill: parent
                            enabled: fwdBtn.canFwd
                            acceptedButtons: Qt.LeftButton | Qt.RightButton
                            pressAndHoldInterval: 350
                            cursorShape: Qt.PointingHandCursor
                            property bool heldOpen: false
                            onPressed: function(mouse) {
                                heldOpen = false
                                if (mouse.button === Qt.RightButton) {
                                    root.openNavDropdown("forward", false)
                                }
                            }
                            onPressAndHold: function(mouse) {
                                if (mouse.button === Qt.LeftButton) {
                                    heldOpen = true
                                    root.openNavDropdown("forward", false)
                                }
                            }
                            onClicked: function(mouse) {
                                if (mouse.button === Qt.LeftButton && !heldOpen) {
                                    root.navDropdownMode = ""
                                    root.goForward()
                                }
                            }
                        }
                        Rectangle {
                            visible: fwdBtn.activeFocus
                            anchors.fill: parent
                            radius: fwdBtn.radius
                            color: "transparent"
                            border.width: 2
                            border.color: root.focusRing
                            z: 20
                            Accessible.ignored: true
                        }
                    }

                    // Reload / Stop
                    Rectangle {
                        id: reloadBtn
                        objectName: "lnsb.reloadBtn"
                        Layout.preferredWidth: px(32); Layout.preferredHeight: px(32)
                        width: px(32); height: px(32); radius: px(7)
                        color: root.raised; border.color: root.line
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.closeAllPopups(); root.reloadOrStop(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.closeAllPopups(); root.reloadOrStop(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.closeAllPopups(); root.reloadOrStop(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: (root.activeTab && root.activeTab.loading) ? "Stop loading" : "Reload"
                        Accessible.description: "Reload or stop current page (Ctrl+R)"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: { root.closeAllPopups(); root.reloadOrStop() }
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: (root.activeTab && root.activeTab.loading) ? "✕" : "↻"; color: root.ink; font.pixelSize: px(14); Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: { root.closeAllPopups(); root.reloadOrStop() } }
                        Rectangle {
                            visible: reloadBtn.activeFocus
                            anchors.fill: parent
                            radius: reloadBtn.radius
                            color: "transparent"
                            border.width: 2
                            border.color: root.focusRing
                            z: 20
                            Accessible.ignored: true
                        }
                    }

                    // Home (Favorites)
                    Rectangle {
                        id: homeBtn
                        objectName: "lnsb.homeBtn"
                        visible: !root.narrowToolbar // narrow: a new tab (+) opens Favorites
                        Layout.preferredWidth: px(32); Layout.preferredHeight: px(32)
                        width: px(32); height: px(32); radius: px(7)
                        color: root.activeTabIsNewTab ? root.card : root.raised
                        border.color: root.activeTabIsNewTab ? root.brass : root.line
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.goHome(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.goHome(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.goHome(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Home"
                        Accessible.description: "Show Favorites start page"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.goHome()
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "⌂"; color: root.activeTabIsNewTab ? root.brass : root.ink; font.pixelSize: px(15); Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.goHome() }
                        Rectangle {
                            visible: homeBtn.activeFocus
                            anchors.fill: parent
                            radius: homeBtn.radius
                            color: "transparent"
                            border.width: 2
                            border.color: root.focusRing
                            z: 20
                            Accessible.ignored: true
                        }
                    }

                    // Map (Logos Map's screen in a tab)
                    Rectangle {
                        id: mapBtn
                        objectName: "lnsb.mapBtn"
                        visible: !root.narrowToolbar
                        Layout.preferredWidth: px(32); Layout.preferredHeight: px(32)
                        width: px(32); height: px(32); radius: px(7)
                        color: root.activeTabIsMap ? root.card : root.raised
                        border.color: root.activeTabIsMap ? root.brass : root.line
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.openMapTab(null); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.openMapTab(null); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.openMapTab(null); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Map"
                        Accessible.description: "Show Logos Map in a tab"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.openMapTab(null)
                        Image { anchors.centerIn: parent; width: px(20); height: px(20); source: "map-tab.png"; sourceSize.width: 64; sourceSize.height: 64; fillMode: Image.PreserveAspectFit; smooth: true; mipmap: true; Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.openMapTab(null) }
                        Rectangle { visible: mapBtn.activeFocus; anchors.fill: parent; radius: mapBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }

                    // Address Bar with Verified ✓ Badge + Favorite ☆ Star (Enter navigates, Escape leaves)
                    Rectangle {
                        objectName: "lnsb.addressBar"
                        Layout.fillWidth: true
                        Layout.minimumWidth: px(120)
                        clip: true // a long address scrolls inside the field, never over the buttons
                        Layout.preferredHeight: px(34)
                        height: px(34)
                        radius: px(8)
                        color: root.card
                        border.width: urlEdit.activeFocus ? 2 : 1
                        border.color: urlEdit.activeFocus ? root.focusRing : root.line

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: px(8)
                            anchors.rightMargin: px(6)
                            spacing: px(6)

                            // Verified badge: driven strictly by activeBadge state (Finding 7)
                            Rectangle {
                                id: verBadge
                                visible: root.activeBadge.visible
                                readonly property bool big: (root.badgeExpanded || activeFocus) && root.activeBadge.verified
                                // narrow: the lez-chunk label shrinks to ✓ too; DIRECT (not fetched privately) always shows
                                readonly property bool small: root.activeBadge.verified && !big && !root.activeBadge.direct && (root.narrowToolbar || !root.activeBadge.lezChunk)
                                implicitWidth: small ? px(20) : verTxt.implicitWidth + px(14)
                                Layout.preferredWidth: implicitWidth
                                height: px(20)
                                radius: height / 2
                                Behavior on implicitWidth { id: badgeWidthBehavior; enabled: !root.reduceMotion; NumberAnimation { duration: 320; easing.type: Easing.OutCubic } }
                                color: root.activeBadge.verified ? root.good : (root.activeBadge.stale ? root.brass : root.raised)
                                border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : (root.verifiedDrawerOpen ? root.brass : "transparent")
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.verifiedDrawerOpen = !root.verifiedDrawerOpen; event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.verifiedDrawerOpen = !root.verifiedDrawerOpen; event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.verifiedDrawerOpen = !root.verifiedDrawerOpen; event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: root.activeBadgeA11y.name
                                Accessible.description: root.activeBadgeA11y.description
                                Accessible.focusable: visible
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.verifiedDrawerOpen = !root.verifiedDrawerOpen

                                Text {
                                    id: verTxt
                                    anchors.centerIn: parent
                                    textFormat: Text.PlainText
                                    text: (verBadge.small && root.narrowToolbar) ? "✓" : root.activeBadge.label
                                    color: (root.activeBadge.verified || root.activeBadge.stale) ? root.slate : root.dim
                                    font.family: root.mono
                                    font.pixelSize: px(11)
                                    font.bold: true
                                    Accessible.ignored: true
                                }
                                MouseArea {
                                    anchors.fill: parent
                                    cursorShape: Qt.PointingHandCursor
                                    hoverEnabled: true
                                    onEntered: if (root.activeBadge.verified) root.badgeExpanded = true
                                    onExited: if (!root.verifiedDrawerOpen) badgeShrinkTimer.restart()
                                    onClicked: root.verifiedDrawerOpen = !root.verifiedDrawerOpen
                                }
                            }

                            TextInput {
                                id: urlEdit
                                objectName: "lnsb.address"
                                Layout.fillWidth: true
                                verticalAlignment: TextInput.AlignVCenter
                                color: root.ink
                                font.family: root.mono
                                font.pixelSize: px(13)
                                selectByMouse: true
                                activeFocusOnTab: true
                                text: root.urlInput
                                onTextEdited: root.urlInput = text
                                onAccepted: root.navigateInActiveTab(text, true)
                                // Select the whole address when the bar gains focus (click, Tab or Ctrl+L),
                                // so it can be copied at once with Cmd+C
                                onActiveFocusChanged: if (activeFocus) Qt.callLater(function() { if (urlEdit.activeFocus) urlEdit.selectAll() })
                                Keys.onEscapePressed: function(event) {
                                    root.leaveAddressBar()
                                    event.accepted = true
                                }
                                Accessible.role: Accessible.EditableText
                                Accessible.name: "Address bar"
                                Accessible.description: "Enter an LNS address (such as lns://nameswallet) or CID and press Enter. Press Escape to leave."
                                Accessible.editable: true
                                Accessible.focusable: true
                                Accessible.focused: activeFocus

                                Text {
                                    anchors.verticalCenter: parent.verticalCenter
                                    visible: urlEdit.text.length === 0
                                    textFormat: Text.PlainText
                                    text: "Enter LNS address (e.g. lns://nameswallet)"
                                    color: root.dim
                                    font.family: root.mono
                                    font.pixelSize: px(12)
                                    Accessible.ignored: true
                                }
                            }

                            // Favorite Star inside address bar at right
                            Rectangle {
                                id: favStarBtn
                                visible: root.activeTabHasSite
                                Layout.preferredWidth: px(26); Layout.preferredHeight: px(26)
                                width: px(26); height: px(26); radius: px(6)
                                color: "transparent"
                                readonly property bool starred: root.activeTab ? Logic.isBookmarked(root.bookmarks, root.activeTab.url) : false
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.toggleCurrentBookmark(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.toggleCurrentBookmark(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.toggleCurrentBookmark(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.checkable: true
                                Accessible.checked: starred
                                Accessible.name: starred ? "Remove from Favorites" : "Add to Favorites"
                                Accessible.focusable: visible
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.toggleCurrentBookmark()
                                Accessible.onToggleAction: root.toggleCurrentBookmark()
                                Text {
                                    anchors.centerIn: parent
                                    textFormat: Text.PlainText
                                    text: parent.starred ? "★" : "☆"
                                    color: parent.starred ? root.brass : root.dim
                                    font.pixelSize: px(15)
                                    Accessible.ignored: true
                                }
                                MouseArea {
                                    anchors.fill: parent
                                    cursorShape: Qt.PointingHandCursor
                                    onClicked: root.toggleCurrentBookmark()
                                }
                                Rectangle {
                                    visible: favStarBtn.activeFocus
                                    anchors.fill: parent
                                    radius: favStarBtn.radius
                                    color: "transparent"
                                    border.width: 2
                                    border.color: root.focusRing
                                    z: 20
                                    Accessible.ignored: true
                                }
                            }
                        }
                    }

                    // Reading View Toggle Button (per-tab, Ctrl+Shift+R)
                    Rectangle {
                        id: readerModeBtn
                        objectName: "lnsb.readerBtn"
                        visible: !root.narrowToolbar // narrow: Reading View is in the ⋯ menu
                        readonly property bool canRead: root.activeTabCanRead
                        readonly property bool isReading: root.activeTabReadingMode
                        implicitWidth: readerBtnTxt.implicitWidth + px(16)
                        Layout.preferredWidth: implicitWidth
                        Layout.preferredHeight: px(32)
                        width: implicitWidth; height: px(32); radius: px(7)
                        color: isReading ? root.brass : root.raised
                        border.color: isReading ? root.brass : root.line
                        opacity: canRead ? 1.0 : 0.4
                        activeFocusOnTab: canRead
                        Keys.onReturnPressed: function(event) { if (canRead) { root.toggleReadingMode(); event.accepted = true } }
                        Keys.onEnterPressed: function(event) { if (canRead) { root.toggleReadingMode(); event.accepted = true } }
                        Keys.onSpacePressed: function(event) { if (canRead) { root.toggleReadingMode(); event.accepted = true } }
                        Accessible.role: Accessible.Button
                        Accessible.checkable: true
                        Accessible.checked: isReading
                        Accessible.name: isReading ? "Exit reading view" : "Reading view"
                        Accessible.description: canRead ? "Toggle single-column reading view for this tab (Ctrl+Shift+R)" : "Reading view unavailable on this page"
                        Accessible.focusable: canRead
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: if (canRead) root.toggleReadingMode()
                        Text {
                            id: readerBtnTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Reader"
                            color: readerModeBtn.isReading ? root.slate : root.ink
                            font.pixelSize: px(12)
                            font.bold: readerModeBtn.isReading
                            Accessible.ignored: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            enabled: readerModeBtn.canRead
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.toggleReadingMode()
                        }
                        Rectangle {
                            visible: readerModeBtn.activeFocus
                            anchors.fill: parent
                            radius: readerModeBtn.radius
                            color: "transparent"
                            border.width: 2
                            border.color: root.focusRing
                            z: 20
                            Accessible.ignored: true
                        }
                    }

                    // Single ⋯ Menu Button
                    Rectangle {
                        id: menuBtn
                        objectName: "lnsb.menuBtn"
                        Layout.preferredWidth: px(32); Layout.preferredHeight: px(32)
                        width: px(32); height: px(32); radius: px(7)
                        color: root.menuOpen ? root.brass : root.raised
                        border.color: root.menuOpen ? root.brass : root.line
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.openBrowserMenu(true); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.openBrowserMenu(true); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.openBrowserMenu(true); event.accepted = true }
                        Keys.onDownPressed: function(event) { if (!root.menuOpen) root.openBrowserMenu(true); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Browser menu"
                        Accessible.description: "Open menu for History, Favorites, Downloads, Find, Publish, and Settings"
                        Accessible.focusable: true
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.openBrowserMenu(true)
                        Text {
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "⋯"
                            color: root.menuOpen ? root.slate : root.ink
                            font.pixelSize: px(16)
                            font.bold: true
                            Accessible.ignored: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.openBrowserMenu(false)
                        }
                        Rectangle {
                            visible: menuBtn.activeFocus
                            anchors.fill: parent
                            radius: menuBtn.radius
                            color: "transparent"
                            border.width: 2
                            border.color: root.focusRing
                            z: 20
                            Accessible.ignored: true
                        }
                    }
                }
            }

            // 3. 2px Progress Bar
            Rectangle {
                Layout.fillWidth: true
                height: 2
                color: root.line
                Accessible.role: Accessible.ProgressBar
                Accessible.name: "Page loading progress"
                Accessible.ignored: !(root.activeTab && root.activeTab.loading)
                Rectangle {
                    height: parent.height
                    width: (root.activeTab && root.activeTab.loading)
                        ? parent.width * Math.max(0.1, Math.min(1.0, (root.activeTab.loadProgress || 20) / 100.0))
                        : 0
                    color: root.brass
                    Behavior on width { id: loadBarBehavior; enabled: !root.reduceMotion; NumberAnimation { duration: 120 } }
                    Accessible.ignored: true
                }
            }

            // 4. Docked Find Bar
            Rectangle {
                visible: root.findOpen
                Layout.fillWidth: true
                height: px(36)
                color: root.card; border.color: root.line
                Accessible.role: Accessible.ToolBar
                Accessible.name: "Find in page"

                RowLayout {
                    anchors.fill: parent; anchors.leftMargin: px(12); anchors.rightMargin: px(12); spacing: px(8)
                    Text { textFormat: Text.PlainText; text: "Find:"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                    Rectangle {
                        Layout.preferredWidth: px(240); height: px(24); radius: px(6)
                        color: root.slate
                        border.width: findInput.activeFocus ? 2 : 1
                        border.color: findInput.activeFocus ? root.focusRing : root.line
                        TextInput {
                            id: findInput
                            anchors.fill: parent; anchors.margins: px(4)
                            color: root.ink; font.pixelSize: px(11); selectByMouse: true
                            activeFocusOnTab: true
                            text: root.findQuery
                            onTextEdited: { root.findQuery = text; root.runFind() }
                            onAccepted: root.runFind()
                            Keys.onEscapePressed: function(event) { root.findOpen = false; root.focusActiveViewport(); event.accepted = true }
                            Accessible.role: Accessible.EditableText
                            Accessible.searchEdit: true
                            Accessible.name: "Find in page"
                            Accessible.editable: true
                            Accessible.focusable: root.findOpen
                            Accessible.focused: activeFocus
                        }
                    }
                    Text {
                        textFormat: Text.PlainText; text: root.findStatus; color: root.dim; font.family: root.mono; font.pixelSize: px(11)
                        Accessible.role: Accessible.StaticText
                        Accessible.name: root.findStatus
                    }
                    Item { Layout.fillWidth: true }
                    Rectangle {
                        id: closeFindBtn
                        width: px(22); height: px(22); radius: px(4); color: root.raised
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.findOpen = false; root.focusActiveViewport(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.findOpen = false; root.focusActiveViewport(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.findOpen = false; root.focusActiveViewport(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Close find bar"
                        Accessible.focusable: root.findOpen
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: { root.findOpen = false; root.focusActiveViewport() }
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(10); Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.findOpen = false }
                        Rectangle { visible: closeFindBtn.activeFocus; anchors.fill: parent; radius: closeFindBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                }
            }

            // 5. External https:// Click-to-Confirm Strip
            Rectangle {
                visible: root.pendingExternalUrl.length > 0
                Layout.fillWidth: true
                implicitHeight: extRow.implicitHeight + px(14)
                color: root.card; border.color: root.brass
                Accessible.role: Accessible.AlertMessage
                Accessible.name: "External web link: " + root.pendingExternalUrl

                RowLayout {
                    id: extRow
                    anchors.fill: parent; anchors.margins: px(7); spacing: px(8)
                    Text {
                        Layout.fillWidth: true
                        textFormat: Text.PlainText
                        text: "External web link: " + root.pendingExternalUrl
                        color: root.ink; font.family: root.mono; font.pixelSize: px(11); elide: Text.ElideMiddle
                        Accessible.role: Accessible.StaticText
                        Accessible.name: text
                    }
                    Rectangle {
                        id: openExtBtn
                        implicitWidth: openExtTxt.implicitWidth + px(14); height: px(26); radius: px(6); color: root.brass
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.openExternalUrl(root.pendingExternalUrl); root.pendingExternalUrl = ""; event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.openExternalUrl(root.pendingExternalUrl); root.pendingExternalUrl = ""; event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.openExternalUrl(root.pendingExternalUrl); root.pendingExternalUrl = ""; event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Open external link in browser"
                        Accessible.focusable: root.pendingExternalUrl.length > 0
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: { root.openExternalUrl(root.pendingExternalUrl); root.pendingExternalUrl = "" }
                        Text { id: openExtTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Open in Browser"; color: root.slate; font.bold: true; font.pixelSize: px(11); Accessible.ignored: true }
                        MouseArea {
                            anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                root.openExternalUrl(root.pendingExternalUrl)
                                root.pendingExternalUrl = ""
                            }
                        }
                        Rectangle { visible: openExtBtn.activeFocus; anchors.fill: parent; radius: openExtBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                    Rectangle {
                        id: copyExtBtn
                        implicitWidth: copyExtTxt.implicitWidth + px(12); height: px(26); radius: px(6); color: root.raised; border.color: root.line
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.copyText(root.pendingExternalUrl); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.copyText(root.pendingExternalUrl); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.copyText(root.pendingExternalUrl); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Copy external link"
                        Accessible.focusable: root.pendingExternalUrl.length > 0
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.copyText(root.pendingExternalUrl)
                        Text { id: copyExtTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Copy Link"; color: root.ink; font.pixelSize: px(11); Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.copyText(root.pendingExternalUrl) }
                        Rectangle { visible: copyExtBtn.activeFocus; anchors.fill: parent; radius: copyExtBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                    Rectangle {
                        id: dismissExtBtn
                        width: px(24); height: px(24); radius: px(5); color: root.raised
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.pendingExternalUrl = ""; event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.pendingExternalUrl = ""; event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.pendingExternalUrl = ""; event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Dismiss external link bar"
                        Accessible.focusable: root.pendingExternalUrl.length > 0
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.pendingExternalUrl = ""
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.pendingExternalUrl = "" }
                        Rectangle { visible: dismissExtBtn.activeFocus; anchors.fill: parent; radius: dismissExtBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                }
            }

            // 5b. Download Click-to-Confirm Strip (Finding 13: shows real filename, CID & SHA-256)
            Rectangle {
                visible: root.pendingDownload !== null
                Layout.fillWidth: true
                implicitHeight: dlConfirmRow.implicitHeight + px(14)
                color: root.card; border.color: root.brass
                Accessible.role: Accessible.AlertMessage
                Accessible.name: dlConfirmTxt.text

                RowLayout {
                    id: dlConfirmRow
                    anchors.fill: parent; anchors.margins: px(7); spacing: px(8)
                    Text {
                        id: dlConfirmTxt
                        Layout.fillWidth: true
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: root.pendingDownload
                            ? ("Confirm download to ~/Downloads: " + Logic.sanitizeFilenameDisplay(root.pendingDownload.filename)
                                + (root.pendingDownload.source ? ("  ·  Source: " + root.pendingDownload.source) : "")
                                + "  ·  CID: " + Logic.shortHash(root.pendingDownload.cid, 10, 6)
                                + (root.pendingDownload.sha256 ? ("  ·  SHA-256: " + Logic.shortHash(root.pendingDownload.sha256, 12, 8)) : ""))
                            : ""
                        color: root.ink; font.family: root.mono; font.pixelSize: px(11)
                        Accessible.role: Accessible.StaticText
                        Accessible.name: text
                    }
                    Rectangle {
                        id: confirmDlBtn
                        implicitWidth: confirmDlTxt.implicitWidth + px(14); height: px(26); radius: px(6); color: root.brass
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.confirmPendingDownload(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.confirmPendingDownload(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.confirmPendingDownload(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Confirm Save"
                        Accessible.focusable: root.pendingDownload !== null
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.confirmPendingDownload()
                        Text { id: confirmDlTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Confirm Save"; color: root.slate; font.bold: true; font.pixelSize: px(11); Accessible.ignored: true }
                        MouseArea {
                            anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                            onClicked: root.confirmPendingDownload()
                        }
                        Rectangle { visible: confirmDlBtn.activeFocus; anchors.fill: parent; radius: confirmDlBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                    Rectangle {
                        id: cancelDlBtn
                        implicitWidth: cancelDlTxt.implicitWidth + px(12); height: px(26); radius: px(6); color: root.raised; border.color: root.line
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.pendingDownload = null; event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.pendingDownload = null; event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.pendingDownload = null; event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Cancel download"
                        Accessible.focusable: root.pendingDownload !== null
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.pendingDownload = null
                        Text { id: cancelDlTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Cancel"; color: root.ink; font.pixelSize: px(11); Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.pendingDownload = null }
                        Rectangle { visible: cancelDlBtn.activeFocus; anchors.fill: parent; radius: cancelDlBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                }
            }

            // 6. Download Banner Strip
            Rectangle {
                visible: root.downloadBanner !== null
                Layout.fillWidth: true
                implicitHeight: dlStripCol.implicitHeight + px(12)
                color: root.card
                border.color: root.downloadBanner && root.downloadBanner.failed ? root.alarm : (root.downloadBanner && root.downloadBanner.verified ? root.good : root.line)
                Accessible.role: Accessible.AlertMessage
                Accessible.name: root.downloadBanner ? ((root.downloadBanner.status || "") + " " + (root.downloadBanner.message || "")) : ""

                ColumnLayout {
                    id: dlStripCol
                    anchors.fill: parent; anchors.margins: px(6); spacing: px(4)
                    RowLayout {
                        Layout.fillWidth: true; spacing: px(8)
                        Text {
                            textFormat: Text.PlainText
                            text: root.downloadBanner ? root.downloadBanner.status : ""
                            color: root.downloadBanner && root.downloadBanner.failed ? root.alarm : (root.downloadBanner && root.downloadBanner.verified ? root.good : root.brass)
                            font.bold: true; font.pixelSize: px(11)
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        Text {
                            Layout.fillWidth: true
                            textFormat: Text.PlainText
                            text: root.downloadBanner ? root.downloadBanner.message : ""
                            color: root.ink; font.family: root.mono; font.pixelSize: px(11); elide: Text.ElideMiddle
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        Rectangle {
                            id: dismissDlBannerBtn
                            width: px(22); height: px(22); radius: px(4); color: root.raised
                            activeFocusOnTab: true
                            Keys.onReturnPressed: function(event) { root.downloadBanner = null; event.accepted = true }
                            Keys.onEnterPressed: function(event) { root.downloadBanner = null; event.accepted = true }
                            Keys.onSpacePressed: function(event) { root.downloadBanner = null; event.accepted = true }
                            Accessible.role: Accessible.Button
                            Accessible.name: "Dismiss download status"
                            Accessible.focusable: root.downloadBanner !== null
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: root.downloadBanner = null
                            Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(10); Accessible.ignored: true }
                            MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.downloadBanner = null }
                            Rectangle { visible: dismissDlBannerBtn.activeFocus; anchors.fill: parent; radius: dismissDlBannerBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                        }
                    }
                    ProgressBar {
                        visible: !!root.downloadBanner && !!root.downloadBanner.active
                        Layout.fillWidth: true
                        indeterminate: true
                        Accessible.role: Accessible.ProgressBar
                        Accessible.name: "Download in progress"
                    }
                }
            }

            // 6b. Verified Downloads Chrome Bar (Finding 15 & Round 2 New 5: fixed-height,
            // horizontally scrollable, capped at 16 verified pinned items with short labels)
            Rectangle {
                visible: root.activeTabVerifiedDownloads.length > 0 && root.activeTab !== null && root.activeTab.staticDoc !== null
                Layout.fillWidth: true
                height: px(36)
                color: root.card; border.color: root.line
                clip: true
                Accessible.role: Accessible.ToolBar
                Accessible.name: "Verified downloads"

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: px(8)
                    anchors.rightMargin: px(8)
                    spacing: px(8)

                    Text {
                        textFormat: Text.PlainText
                        text: "Verified Downloads:"
                        color: root.dim; font.bold: true; font.pixelSize: px(11)
                        Layout.alignment: Qt.AlignVCenter
                        Accessible.ignored: true
                    }

                    Flickable {
                        id: dlBarFlick
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        contentWidth: dlChromeRow.implicitWidth
                        contentHeight: height
                        clip: true
                        flickableDirection: Flickable.HorizontalFlick

                        Row {
                            id: dlChromeRow
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: px(8)

                            Repeater {
                                model: root.activeTabVerifiedDownloads
                                delegate: Rectangle {
                                    id: dlPillBtn
                                    required property var modelData
                                    readonly property string pillLabel: "Save " + (modelData.displayLabel || Logic.sanitizeFilenameDisplay(modelData.filename || "file"))
                                    width: Math.min(px(260), dlItemTxt.implicitWidth + px(16))
                                    height: px(24); radius: px(6)
                                    color: root.raised; border.color: root.brass
                                    activeFocusOnTab: true
                                    onActiveFocusChanged: if (activeFocus) root.ensureHorizontalVisible(dlBarFlick, dlPillBtn)
                                    Keys.onReturnPressed: function(event) { root.requestNativeDownload(modelData); event.accepted = true }
                                    Keys.onEnterPressed: function(event) { root.requestNativeDownload(modelData); event.accepted = true }
                                    Keys.onSpacePressed: function(event) { root.requestNativeDownload(modelData); event.accepted = true }
                                    Accessible.role: Accessible.Button
                                    Accessible.name: pillLabel
                                    Accessible.description: "Download SHA-256 verified file to Downloads folder"
                                    Accessible.focusable: true
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: root.requestNativeDownload(modelData)
                                    Text {
                                        id: dlItemTxt
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.left: parent.left
                                        anchors.right: parent.right
                                        anchors.leftMargin: px(8)
                                        anchors.rightMargin: px(8)
                                        textFormat: Text.PlainText
                                        elide: Text.ElideRight
                                        text: dlPillBtn.pillLabel
                                        color: root.ink; font.family: root.mono; font.pixelSize: px(11)
                                        Accessible.ignored: true
                                    }
                                    MouseArea {
                                        anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                        onClicked: root.requestNativeDownload(modelData)
                                    }
                                    Rectangle { visible: dlPillBtn.activeFocus; anchors.fill: parent; radius: dlPillBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                }
                            }
                        }
                    }
                }
            }

            // 6c. Older Cached Version Bar (shown when displaying last verified version while newer root loads)
            Rectangle {
                visible: root.activeTab !== null
                    && root.activeTab.staleVersion !== null
                    && root.activeTab.staticDoc !== null
                    && !root.activeTab.storageError
                    && !root.activeTab.notFoundState
                Layout.fillWidth: true
                implicitHeight: staleVersionRow.implicitHeight + px(12)
                color: root.card
                border.color: root.brass
                Accessible.role: Accessible.AlertMessage
                Accessible.name: staleVersionTxt.text

                RowLayout {
                    id: staleVersionRow
                    anchors.fill: parent; anchors.margins: px(6); spacing: px(8)
                    Text {
                        id: staleVersionTxt
                        Layout.fillWidth: true
                        wrapMode: Text.WordWrap
                        textFormat: Text.PlainText
                        text: (root.activeTab && root.activeTab.staleVersion)
                            ? Logic.formatStaleVersionBanner(root.activeTab.staleVersion, Date.now(), false)
                            : ""
                        color: root.ink
                        font.pixelSize: px(11)
                        Accessible.role: Accessible.StaticText
                        Accessible.name: text
                    }
                    Rectangle {
                        id: staleRetryBtn
                        visible: !!(root.activeTab && root.activeTab.staleVersion && root.activeTab.staleVersion.status !== "loading")
                        implicitWidth: staleRetryTxt.implicitWidth + px(14)
                        height: px(24); radius: px(6)
                        color: root.brass
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.retryActiveBackgroundUpdate(); event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.retryActiveBackgroundUpdate(); event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.retryActiveBackgroundUpdate(); event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Retry"
                        Accessible.description: "Retry loading the latest version of this page"
                        Accessible.focusable: visible
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: root.retryActiveBackgroundUpdate()
                        Text {
                            id: staleRetryTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: "Retry"
                            color: root.slate
                            font.bold: true
                            font.pixelSize: px(11)
                            Accessible.ignored: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.retryActiveBackgroundUpdate()
                        }
                        Rectangle { visible: staleRetryBtn.activeFocus; anchors.fill: parent; radius: staleRetryBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                }
            }

            // 7. Error / Notice Banner
            Rectangle {
                id: noticeBanner
                readonly property bool showNotice: Logic.shouldShowNoticeBanner(root.notice, root.activeTab)
                visible: root.problem.length > 0 || showNotice
                Layout.fillWidth: true
                implicitHeight: msgRow.implicitHeight + px(10)
                color: root.card
                border.color: root.problem.length > 0 ? root.alarm : root.good
                Accessible.role: Accessible.AlertMessage
                Accessible.name: root.problem.length > 0 ? ("Error: " + root.problem) : (noticeBanner.showNotice ? root.notice : "")

                RowLayout {
                    id: msgRow
                    anchors.fill: parent; anchors.margins: px(5); spacing: px(8)
                    Text {
                        Layout.fillWidth: true; wrapMode: Text.WordWrap
                        textFormat: Text.PlainText
                        text: root.problem.length > 0 ? root.problem : (noticeBanner.showNotice ? root.notice : "")
                        color: root.problem.length > 0 ? root.alarm : root.good
                        font.pixelSize: px(11)
                        Accessible.role: Accessible.StaticText
                        Accessible.name: text
                    }
                    Rectangle {
                        id: dismissNoticeBtn
                        width: px(22); height: px(22); radius: px(4); color: root.raised
                        activeFocusOnTab: true
                        Keys.onReturnPressed: function(event) { root.problem = ""; root.notice = ""; event.accepted = true }
                        Keys.onEnterPressed: function(event) { root.problem = ""; root.notice = ""; event.accepted = true }
                        Keys.onSpacePressed: function(event) { root.problem = ""; root.notice = ""; event.accepted = true }
                        Accessible.role: Accessible.Button
                        Accessible.name: "Dismiss message"
                        Accessible.focusable: noticeBanner.visible
                        Accessible.focused: activeFocus
                        Accessible.onPressAction: { root.problem = ""; root.notice = "" }
                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(10); Accessible.ignored: true }
                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: { root.problem = ""; root.notice = "" } }
                        Rectangle { visible: dismissNoticeBtn.activeFocus; anchors.fill: parent; radius: dismissNoticeBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                    }
                }
            }

            // 7b. Captions panel: a site's WebVTT track, checked against its SHA-256, as plain text
            Rectangle {
                id: captionsPanel
                visible: root.captionsPanelOpen
                Layout.fillWidth: true
                implicitHeight: Math.min(px(320), capPanelCol.implicitHeight + px(24))
                color: root.card; border.color: root.line
                Accessible.role: Accessible.Pane
                Accessible.name: root.captionsTitle || "Captions"

                Flickable {
                    id: capFlick
                    anchors.fill: parent; anchors.margins: px(12)
                    contentWidth: width; contentHeight: capPanelCol.implicitHeight; clip: true

                    ColumnLayout {
                        id: capPanelCol
                        width: parent.width; spacing: px(8)

                        RowLayout {
                            Layout.fillWidth: true
                            Text { textFormat: Text.PlainText; text: root.captionsTitle || "Captions"; color: root.ink; font.bold: true; font.pixelSize: px(14); elide: Text.ElideRight; Layout.fillWidth: true; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }
                            Rectangle {
                                id: closeCapPanelBtn
                                Layout.preferredWidth: px(24); Layout.preferredHeight: px(24)
                                width: px(24); height: px(24); radius: px(5); color: root.raised
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.captionsPanelOpen = false; event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.captionsPanelOpen = false; event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.captionsPanelOpen = false; event.accepted = true }
                                Keys.onEscapePressed: function(event) { root.captionsPanelOpen = false; event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Close captions"
                                Accessible.focusable: root.captionsPanelOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.captionsPanelOpen = false
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.captionsPanelOpen = false }
                                Rectangle { visible: closeCapPanelBtn.activeFocus; anchors.fill: parent; radius: closeCapPanelBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }
                        Text {
                            textFormat: Text.PlainText
                            text: root.captionsStatus
                            color: root.dim; font.pixelSize: px(12); wrapMode: Text.WordWrap; Layout.fillWidth: true
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        TextEdit {
                            id: captionsBody
                            visible: root.captionsText !== ""
                            Layout.fillWidth: true
                            textFormat: TextEdit.PlainText
                            readOnly: true
                            selectByMouse: true
                            wrapMode: TextEdit.Wrap
                            text: root.captionsText
                            color: root.ink
                            font.family: root.sans
                            font.pixelSize: Math.round(px(13) * root.pageTextScale)
                            activeFocusOnTab: visible
                            Accessible.role: Accessible.StaticText
                            Accessible.name: "Captions text"
                            Accessible.description: text
                            Rectangle { visible: captionsBody.activeFocus; anchors.fill: parent; anchors.margins: -px(3); color: "transparent"; border.width: 2; border.color: root.focusRing; radius: px(4); Accessible.ignored: true }
                        }
                    }
                }
            }

            // 8. Collapsible Downloads Panel (opened from ⋯ → Downloads)
            Rectangle {
                visible: root.downloadsDrawerOpen
                Layout.fillWidth: true
                implicitHeight: Math.min(px(280), dlPanelCol.implicitHeight + px(24))
                color: root.card; border.color: root.line
                Accessible.role: Accessible.Pane
                Accessible.name: "Downloads"

                Flickable {
                    anchors.fill: parent; anchors.margins: px(12)
                    contentWidth: width; contentHeight: dlPanelCol.implicitHeight; clip: true

                    ColumnLayout {
                        id: dlPanelCol
                        width: parent.width; spacing: px(8)

                        RowLayout {
                            Layout.fillWidth: true
                            Text { textFormat: Text.PlainText; text: "Downloads"; color: root.ink; font.bold: true; font.pixelSize: px(14); Layout.fillWidth: true; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }
                            Text { textFormat: Text.PlainText; text: root.downloadsDir || "~/Downloads"; color: root.dim; font.family: root.mono; font.pixelSize: px(11); Accessible.role: Accessible.StaticText; Accessible.name: text }
                            Rectangle {
                                id: closeDlPanelBtn
                                Layout.preferredWidth: px(24); Layout.preferredHeight: px(24)
                                width: px(24); height: px(24); radius: px(5); color: root.raised
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.downloadsDrawerOpen = false; event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.downloadsDrawerOpen = false; event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.downloadsDrawerOpen = false; event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Close downloads panel"
                                Accessible.focusable: root.downloadsDrawerOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.downloadsDrawerOpen = false
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.downloadsDrawerOpen = false }
                                Rectangle { visible: closeDlPanelBtn.activeFocus; anchors.fill: parent; radius: closeDlPanelBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }

                        Text {
                            visible: root.recentDownloads.length === 0 && root.activeTabVerifiedDownloads.length === 0
                            textFormat: Text.PlainText
                            text: "No downloads yet. Verified downloads are saved to your Downloads folder after SHA-256 verification."
                            color: root.dim; font.pixelSize: px(12); wrapMode: Text.WordWrap; Layout.fillWidth: true
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }

                        Repeater {
                            model: root.recentDownloads
                            delegate: Rectangle {
                                required property var modelData
                                Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                                color: root.slate; border.color: root.line
                                Accessible.role: Accessible.ListItem
                                Accessible.name: (modelData.filename || "") + ", " + (modelData.status || "") + (modelData.timeLabel ? (", " + modelData.timeLabel) : "")
                                RowLayout {
                                    anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10); spacing: px(8)
                                    Text { textFormat: Text.PlainText; text: modelData.filename || ""; color: root.ink; font.family: root.mono; font.pixelSize: px(12); elide: Text.ElideMiddle; Layout.fillWidth: true; Accessible.ignored: true }
                                    Text { textFormat: Text.PlainText; text: modelData.status || ""; color: modelData.failed ? root.alarm : root.good; font.pixelSize: px(12); font.bold: true; Accessible.ignored: true }
                                    Text { textFormat: Text.PlainText; text: modelData.timeLabel || ""; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                                }
                            }
                        }
                    }
                }
            }

            // 8b. Collapsible Settings Panel
            Rectangle {
                visible: root.settingsOpen
                Layout.fillWidth: true
                implicitHeight: Math.min(px(420), cfgFlick.contentHeight + px(20))
                color: root.card; border.color: root.line
                Accessible.role: Accessible.Pane
                Accessible.name: "Browser and Logos Storage Settings"

                Flickable {
                    id: cfgFlick
                    anchors.fill: parent; anchors.margins: px(10)
                    contentWidth: width; contentHeight: cfgCol.implicitHeight; clip: true

                    ColumnLayout {
                        id: cfgCol
                        width: parent.width; spacing: px(8)

                        Text { textFormat: Text.PlainText; text: "Browser & Logos Storage Settings"; color: root.ink; font.bold: true; font.pixelSize: px(13); Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }
                        // 0.5.0: the network names are looked up on (networks/*.json or the user's own profile).
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.ink; font.pixelSize: px(12)
                            textFormat: Text.PlainText
                            text: root.networkSummaryText
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        Flow {
                            Layout.fillWidth: true; spacing: px(6)
                            visible: root.networkProfile !== null && root.networkProfile.networks.length > 1
                            Repeater {
                                model: root.networkProfile ? root.networkProfile.networks : []
                                delegate: Rectangle {
                                    id: netBtn
                                    required property var modelData
                                    readonly property bool current: root.networkProfile !== null && root.networkProfile.name === modelData.name
                                    implicitWidth: netBtnTxt.implicitWidth + px(18); height: px(28); radius: px(6)
                                    color: current ? root.brass : root.raised
                                    border.width: activeFocus ? 2 : 1
                                    border.color: activeFocus ? root.focusRing : root.line
                                    activeFocusOnTab: true
                                    Keys.onReturnPressed: function(event) { if (!netBtn.current) root.useNetwork(netBtn.modelData.name); event.accepted = true }
                                    Keys.onEnterPressed: function(event) { if (!netBtn.current) root.useNetwork(netBtn.modelData.name); event.accepted = true }
                                    Keys.onSpacePressed: function(event) { if (!netBtn.current) root.useNetwork(netBtn.modelData.name); event.accepted = true }
                                    Accessible.role: Accessible.RadioButton
                                    Accessible.checkable: true
                                    Accessible.checked: current
                                    Accessible.name: "Network: " + modelData.label + (modelData.ready ? "" : " (no Names registry yet)")
                                    Accessible.focusable: root.settingsOpen
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: if (!netBtn.current) root.useNetwork(netBtn.modelData.name)
                                    Text { id: netBtnTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: netBtn.modelData.label + (netBtn.modelData.ready ? "" : " (no registry yet)"); color: netBtn.current ? root.slate : root.ink; font.bold: netBtn.current; font.pixelSize: px(11); Accessible.ignored: true }
                                    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: if (!netBtn.current) root.useNetwork(netBtn.modelData.name) }
                                }
                            }
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.pixelSize: px(10)
                            textFormat: Text.PlainText
                            visible: root.networkProfile !== null && root.networkProfile.user_dir !== ""
                            text: root.networkProfile ? ("Names are looked up through the Names app, on the network Names is set to; this browser refuses a lookup when its network has no registry or Names reads another one. To fill in or change a network (for example a registry moved to a new program id), put <name>.json in " + root.networkProfile.user_dir + "; it replaces the built-in profile of that name.") : ""
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        // Page text size: page text only (boxes keep their size), on top of zoom; saved
                        RowLayout {
                            Layout.fillWidth: true; spacing: px(8)
                            Text { textFormat: Text.PlainText; text: "Page text size"; color: root.ink; font.pixelSize: px(12); Accessible.ignored: true }
                            Rectangle {
                                id: textSmallerBtn
                                implicitWidth: px(36); height: px(28); radius: px(6); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setPageTextPercent(root.pageTextPercent - 10); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setPageTextPercent(root.pageTextPercent - 10); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setPageTextPercent(root.pageTextPercent - 10); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Smaller page text"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setPageTextPercent(root.pageTextPercent - 10)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "A−"; color: root.ink; font.pixelSize: px(12); font.bold: true; Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setPageTextPercent(root.pageTextPercent - 10) }
                                Rectangle { visible: textSmallerBtn.activeFocus; anchors.fill: parent; radius: textSmallerBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Text {
                                id: pageTextValue
                                textFormat: Text.PlainText
                                text: root.pageTextPercent + "%"
                                color: root.ink; font.family: root.mono; font.pixelSize: px(12)
                                Layout.preferredWidth: px(44); horizontalAlignment: Text.AlignHCenter
                                Accessible.role: Accessible.StaticText
                                Accessible.name: "Page text size " + text
                            }
                            Rectangle {
                                id: textLargerBtn
                                implicitWidth: px(36); height: px(28); radius: px(6); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setPageTextPercent(root.pageTextPercent + 10); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setPageTextPercent(root.pageTextPercent + 10); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setPageTextPercent(root.pageTextPercent + 10); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Larger page text"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setPageTextPercent(root.pageTextPercent + 10)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "A+"; color: root.ink; font.pixelSize: px(12); font.bold: true; Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setPageTextPercent(root.pageTextPercent + 10) }
                                Rectangle { visible: textLargerBtn.activeFocus; anchors.fill: parent; radius: textLargerBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Rectangle {
                                id: textResetBtn
                                implicitWidth: px(56); height: px(28); radius: px(6); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setPageTextPercent(100); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setPageTextPercent(100); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setPageTextPercent(100); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Reset page text size to 100%"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setPageTextPercent(100)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "Reset"; color: root.ink; font.pixelSize: px(12); font.bold: true; Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setPageTextPercent(100) }
                                Rectangle { visible: textResetBtn.activeFocus; anchors.fill: parent; radius: textResetBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Item { Layout.fillWidth: true }
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.pixelSize: px(11)
                            textFormat: Text.PlainText
                            text: "Makes page text larger or smaller without zooming the whole page (zoom is ⌘+ / ⌘−). " + (Theme.typography && Theme.typography.scale && Number(Theme.typography.scale) !== 1 ? ("Basecamp's text size (" + Math.round(Number(Theme.typography.scale) * 100) + "%) is applied as well.") : "")
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        // Reduce motion / More contrast (Basecamp's Qt cannot read the system settings)
                        RowLayout {
                            Layout.fillWidth: true; spacing: root.px(8)
                            Rectangle {
                                id: reduceMotionToggle
                                width: root.px(16); height: root.px(16); radius: root.px(3)
                                color: root.reduceMotion ? root.brass : root.slate
                                border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setReduceMotion(!root.reduceMotion); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setReduceMotion(!root.reduceMotion); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setReduceMotion(!root.reduceMotion); event.accepted = true }
                                Accessible.role: Accessible.CheckBox
                                Accessible.checkable: true
                                Accessible.checked: root.reduceMotion
                                Accessible.name: "Reduce motion"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setReduceMotion(!root.reduceMotion)
                                Accessible.onToggleAction: root.setReduceMotion(!root.reduceMotion)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: root.reduceMotion ? "✓" : ""; color: root.slate; font.bold: true; font.pixelSize: root.px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setReduceMotion(!root.reduceMotion) }
                            }
                            Text {
                                Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.ink; font.pixelSize: root.px(11)
                                textFormat: Text.PlainText
                                text: "Reduce motion: pages get prefers-reduced-motion: reduce, and the browser's own animations stop"
                                Accessible.ignored: true
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setReduceMotion(!root.reduceMotion) }
                            }
                        }
                        RowLayout {
                            Layout.fillWidth: true; spacing: root.px(8)
                            Rectangle {
                                id: moreContrastToggle
                                width: root.px(16); height: root.px(16); radius: root.px(3)
                                color: root.moreContrastSetting ? root.brass : root.slate
                                border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setMoreContrast(!root.moreContrastSetting); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setMoreContrast(!root.moreContrastSetting); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setMoreContrast(!root.moreContrastSetting); event.accepted = true }
                                Accessible.role: Accessible.CheckBox
                                Accessible.checkable: true
                                Accessible.checked: root.moreContrastSetting
                                Accessible.name: "More contrast"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setMoreContrast(!root.moreContrastSetting)
                                Accessible.onToggleAction: root.setMoreContrast(!root.moreContrastSetting)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: root.moreContrastSetting ? "✓" : ""; color: root.slate; font.bold: true; font.pixelSize: root.px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setMoreContrast(!root.moreContrastSetting) }
                            }
                            Text {
                                Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.ink; font.pixelSize: root.px(11)
                                textFormat: Text.PlainText
                                text: "More contrast: pages get prefers-contrast: more"
                                Accessible.ignored: true
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setMoreContrast(!root.moreContrastSetting) }
                            }
                        }

                        // Media size limit (default 50 MB; configurable; media never autoplays)
                        RowLayout {
                            Layout.fillWidth: true; spacing: root.px(8)
                            Text {
                                Layout.fillWidth: true; color: root.ink; font.pixelSize: root.px(11)
                                textFormat: Text.PlainText
                                text: "Media size limit"
                                Accessible.role: Accessible.StaticText
                                Accessible.name: "Media size limit: " + root.maxMediaMb + " megabytes"
                            }
                            Rectangle {
                                id: mediaCapSmallerBtn
                                implicitWidth: root.px(28); height: root.px(26); radius: root.px(5)
                                color: root.raised; border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : root.line
                                opacity: root.maxMediaMb > Logic.MIN_MAX_MEDIA_MB ? 1.0 : 0.45
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setMaxMediaMb(root.maxMediaMb - 10); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setMaxMediaMb(root.maxMediaMb - 10); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setMaxMediaMb(root.maxMediaMb - 10); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Decrease media size limit"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setMaxMediaMb(root.maxMediaMb - 10)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "−"; color: root.ink; font.bold: true; font.pixelSize: root.px(13); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setMaxMediaMb(root.maxMediaMb - 10) }
                            }
                            Text {
                                textFormat: Text.PlainText
                                text: root.maxMediaMb + " MB"
                                color: root.ink; font.family: root.mono; font.pixelSize: root.px(11)
                                Accessible.role: Accessible.StaticText
                                Accessible.name: root.maxMediaMb + " megabytes"
                            }
                            Rectangle {
                                id: mediaCapLargerBtn
                                implicitWidth: root.px(28); height: root.px(26); radius: root.px(5)
                                color: root.raised; border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : root.line
                                opacity: root.maxMediaMb < Logic.MAX_MAX_MEDIA_MB ? 1.0 : 0.45
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setMaxMediaMb(root.maxMediaMb + 10); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setMaxMediaMb(root.maxMediaMb + 10); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setMaxMediaMb(root.maxMediaMb + 10); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Increase media size limit"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setMaxMediaMb(root.maxMediaMb + 10)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "+"; color: root.ink; font.bold: true; font.pixelSize: root.px(13); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setMaxMediaMb(root.maxMediaMb + 10) }
                            }
                            Rectangle {
                                id: mediaCapResetBtn
                                implicitWidth: mediaCapResetTxt.implicitWidth + root.px(14); height: root.px(26); radius: root.px(5)
                                color: root.raised; border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setMaxMediaMb(Logic.DEFAULT_MAX_MEDIA_MB); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setMaxMediaMb(Logic.DEFAULT_MAX_MEDIA_MB); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setMaxMediaMb(Logic.DEFAULT_MAX_MEDIA_MB); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Reset media size limit to 50 megabytes"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setMaxMediaMb(Logic.DEFAULT_MAX_MEDIA_MB)
                                Text { id: mediaCapResetTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Reset"; color: root.ink; font.pixelSize: root.px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setMaxMediaMb(Logic.DEFAULT_MAX_MEDIA_MB) }
                            }
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.pixelSize: root.px(10)
                            textFormat: Text.PlainText
                            text: "Maximum size of a single verified video or audio file before playback (default 50 MB). Media never autoplays."
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }

                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.pixelSize: px(11)
                            textFormat: Text.PlainText
                            text: root.basecampStorageInstalled
                                ? ("Basecamp's built-in Logos Storage module is installed (" + (root.basecampStorageRunning ? "running" : "stopped") + "). It is used automatically unless you enter an external Storage API URL below.")
                                : "No Logos Storage module is installed in this Basecamp build. On-Chain HTML (≤ 78 KB) works now; for CID sites, enter a real Logos Storage node URL below (port 8080 is Logos Blockchain, not Storage)."
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        RowLayout {
                            visible: root.basecampStorageInstalled
                            spacing: px(8)
                            Rectangle {
                                id: startStBtn
                                visible: !root.basecampStorageRunning
                                implicitWidth: startStTxt.implicitWidth + px(18); height: px(28); radius: px(6); color: root.brass
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.startBasecampStorage(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.startBasecampStorage(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.startBasecampStorage(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: startStTxt.text
                                Accessible.focusable: root.settingsOpen && visible
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.startBasecampStorage()
                                Text { id: startStTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: root.basecampStorageStarting ? "Starting..." : "Start Basecamp Storage"; color: root.slate; font.bold: true; font.pixelSize: px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.startBasecampStorage() }
                                Rectangle { visible: startStBtn.activeFocus; anchors.fill: parent; radius: startStBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Rectangle {
                                id: useBcBtn
                                visible: root.storageBackend !== "basecamp"
                                implicitWidth: useBcTxt.implicitWidth + px(18); height: px(28); radius: px(6); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.storageApiInput = ""; root.saveSettings(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.storageApiInput = ""; root.saveSettings(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.storageApiInput = ""; root.saveSettings(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: useBcTxt.text
                                Accessible.focusable: root.settingsOpen && visible
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: { root.storageApiInput = ""; root.saveSettings() }
                                Text { id: useBcTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Use Basecamp Storage Module"; color: root.ink; font.pixelSize: px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: { root.storageApiInput = ""; root.saveSettings() } }
                                Rectangle { visible: useBcBtn.activeFocus; anchors.fill: parent; radius: useBcBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }

                        Text { textFormat: Text.PlainText; text: "Storage peers (one per line: peerId /ip4/…/tcp/…):"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                        Rectangle {
                            Layout.fillWidth: true; height: px(64); radius: px(6); color: root.slate
                            border.width: peersEdit.activeFocus ? 2 : 1
                            border.color: peersEdit.activeFocus ? root.focusRing : root.line
                            Flickable {
                                anchors.fill: parent; anchors.margins: px(6); contentHeight: peersEdit.implicitHeight; clip: true
                                TextEdit {
                                    id: peersEdit; width: parent.width
                                    color: root.ink; font.family: root.mono; font.pixelSize: px(11); wrapMode: TextEdit.Wrap
                                    activeFocusOnTab: true
                                    text: root.storagePeersInput; onTextChanged: root.storagePeersInput = text
                                    // Prevent Tab keyboard trap inside multiline TextEdit
                                    Keys.onTabPressed: function(event) {
                                        var nxt = nextItemInFocusChain(true)
                                        if (nxt) nxt.forceActiveFocus(Qt.TabFocusReason)
                                        event.accepted = true
                                    }
                                    Keys.onBacktabPressed: function(event) {
                                        var prev = nextItemInFocusChain(false)
                                        if (prev) prev.forceActiveFocus(Qt.BacktabFocusReason)
                                        event.accepted = true
                                    }
                                    Accessible.role: Accessible.EditableText
                                    Accessible.multiLine: true
                                    Accessible.name: "Storage peers"
                                    Accessible.description: "One per line: peerId /ip4/.../tcp/..."
                                    Accessible.editable: true
                                    Accessible.focusable: root.settingsOpen
                                    Accessible.focused: activeFocus
                                }
                            }
                        }
                        // 0.4.11: Only fetch privately (Mix), off by default.
                        RowLayout {
                            Layout.fillWidth: true; spacing: root.px(8)
                            Rectangle {
                                id: privateOnlyToggle
                                width: root.px(16); height: root.px(16); radius: root.px(3)
                                color: root.privateOnlyFetch ? root.brass : root.slate
                                border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setPrivateOnlyFetch(!root.privateOnlyFetch); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setPrivateOnlyFetch(!root.privateOnlyFetch); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setPrivateOnlyFetch(!root.privateOnlyFetch); event.accepted = true }
                                Accessible.role: Accessible.CheckBox
                                Accessible.checkable: true
                                Accessible.checked: root.privateOnlyFetch
                                Accessible.name: "Only fetch privately (Mix)"
                                Accessible.description: "Off by default. When on, the browser never fetches directly, so sites do not load while Mix can't be reached."
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setPrivateOnlyFetch(!root.privateOnlyFetch)
                                Accessible.onToggleAction: root.setPrivateOnlyFetch(!root.privateOnlyFetch)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: root.privateOnlyFetch ? "✓" : ""; color: root.slate; font.bold: true; font.pixelSize: root.px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setPrivateOnlyFetch(!root.privateOnlyFetch) }
                            }
                            Text {
                                Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.ink; font.pixelSize: root.px(11)
                                textFormat: Text.PlainText
                                text: "Only fetch privately (Mix) (off by default)"
                                Accessible.ignored: true
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setPrivateOnlyFetch(!root.privateOnlyFetch) }
                            }
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.pixelSize: root.px(11)
                            textFormat: Text.PlainText
                            text: "The browser first tries the private route (Mix), which hides which site you open from the peers your Storage node is connected to. If Mix can't be reached, it fetches directly: those peers can then see which site you opened, and the page says \"Fetched directly\". Turn this on to never fetch directly; while Mix can't be reached, sites then show \"Private route unavailable\" and do not load."
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        // Round 3 Finding 4: the built-in seed peer can be switched off (on by default).
                        RowLayout {
                            Layout.fillWidth: true; spacing: root.px(8)
                            Rectangle {
                                id: seedToggle
                                width: root.px(16); height: root.px(16); radius: root.px(3)
                                color: root.useDefaultSeedPeer ? root.brass : root.slate
                                border.width: activeFocus ? 2 : 1
                                border.color: activeFocus ? root.focusRing : root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.setUseDefaultSeedPeer(!root.useDefaultSeedPeer); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.setUseDefaultSeedPeer(!root.useDefaultSeedPeer); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.setUseDefaultSeedPeer(!root.useDefaultSeedPeer); event.accepted = true }
                                Accessible.role: Accessible.CheckBox
                                Accessible.checkable: true
                                Accessible.checked: root.useDefaultSeedPeer
                                Accessible.name: "Use the built-in seed peer when you have no peers of your own"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.setUseDefaultSeedPeer(!root.useDefaultSeedPeer)
                                Accessible.onToggleAction: root.setUseDefaultSeedPeer(!root.useDefaultSeedPeer)
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: root.useDefaultSeedPeer ? "✓" : ""; color: root.slate; font.bold: true; font.pixelSize: root.px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setUseDefaultSeedPeer(!root.useDefaultSeedPeer) }
                            }
                            Text {
                                Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.ink; font.pixelSize: root.px(11)
                                textFormat: Text.PlainText
                                text: "Use the built-in seed peer when you have no peers of your own (on by default)"
                                Accessible.ignored: true
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.setUseDefaultSeedPeer(!root.useDefaultSeedPeer) }
                            }
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.pixelSize: root.px(11)
                            textFormat: Text.PlainText
                            text: "The seed peer is a single fixed node, found by looking up seed.lnsweb.online through your DNS resolver. While it is in use, that node sees your IP address and which files you fetch from Logos Storage (pages are still checked against their SHA-256, so it cannot change what you see). With it off and no peers of your own, Storage finds peers by itself, which can be slower. Turning it off stops new dials at once; a connection already open stays until Basecamp's Storage node restarts."
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        Text {
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.pixelSize: root.px(11)
                            textFormat: Text.PlainText
                            text: {
                                var effSeed = Logic.resolveEffectiveStoragePeers(root.storagePeersInput, root.useDefaultSeedPeer)
                                if (effSeed.usingDefault) return "Built-in default seed peer is in use: " + Logic.DEFAULT_STORAGE_SEED_PEERS[0] + " (enter your own peers above to replace it)."
                                if (effSeed.seedDisabled) return "Built-in seed peer is off: no peer is dialed; Logos Storage uses its own peer discovery."
                                return "Using your custom storage peers (replaces the built-in default seed peer)."
                            }
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }
                        Text {
                            visible: root.peerConnectStatus.length > 0
                            Layout.fillWidth: true; wrapMode: Text.WordWrap; color: root.dim; font.family: root.mono; font.pixelSize: px(11)
                            textFormat: Text.PlainText
                            text: root.peerConnectStatus
                            Accessible.role: Accessible.StaticText
                            Accessible.name: text
                        }

                        Text { textFormat: Text.PlainText; text: "External Logos Storage REST API URL (optional override — never port 8080):"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                        Rectangle {
                            Layout.fillWidth: true; height: px(30); radius: px(6); color: root.slate
                            border.width: storageApiField.activeFocus ? 2 : 1
                            border.color: storageApiField.activeFocus ? root.focusRing : root.line
                            TextInput {
                                id: storageApiField
                                anchors.fill: parent; anchors.margins: px(6); color: root.ink; font.family: root.mono; font.pixelSize: px(12)
                                activeFocusOnTab: true
                                text: root.storageApiInput; onTextEdited: root.storageApiInput = text
                                onAccepted: root.saveSettings()
                                Accessible.role: Accessible.EditableText
                                Accessible.name: "External Logos Storage REST API URL"
                                Accessible.description: "Optional override URL; never port 8080"
                                Accessible.editable: true
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                            }
                        }

                        RowLayout {
                            spacing: px(8)
                            Rectangle {
                                id: saveSettingsBtn
                                width: px(110); height: px(30); radius: px(6); color: root.brass
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.saveSettings(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.saveSettings(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.saveSettings(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Save settings"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.saveSettings()
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "Save"; color: root.slate; font.bold: true; font.pixelSize: px(12); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.saveSettings() }
                                Rectangle { visible: saveSettingsBtn.activeFocus; anchors.fill: parent; radius: saveSettingsBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Rectangle {
                                id: clearApiBtn
                                visible: root.storageApiInput.length > 0
                                width: px(96); height: px(30); radius: px(6); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.storageApiInput = ""; root.saveSettings(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.storageApiInput = ""; root.saveSettings(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.storageApiInput = ""; root.saveSettings(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Clear URL"
                                Accessible.focusable: root.settingsOpen && visible
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: { root.storageApiInput = ""; root.saveSettings() }
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "Clear URL"; color: root.ink; font.pixelSize: px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: { root.storageApiInput = ""; root.saveSettings() } }
                                Rectangle { visible: clearApiBtn.activeFocus; anchors.fill: parent; radius: clearApiBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Rectangle {
                                id: closeSettingsBtn
                                width: px(76); height: px(30); radius: px(6); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.settingsOpen = false; event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.settingsOpen = false; event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.settingsOpen = false; event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Close settings"
                                Accessible.focusable: root.settingsOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.settingsOpen = false
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "Close"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.settingsOpen = false }
                                Rectangle { visible: closeSettingsBtn.activeFocus; anchors.fill: parent; radius: closeSettingsBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }
                    }
                }
            }

            // 9. Collapsible Publish Panel
            Rectangle {
                visible: root.publishOpen
                Layout.fillWidth: true
                implicitHeight: Math.min(px(360), pubCol.implicitHeight + px(22))
                color: root.card; border.color: root.brass
                Accessible.role: Accessible.Pane
                Accessible.name: "Publish LNS Website"

                ColumnLayout {
                    id: pubCol
                    anchors.fill: parent; anchors.margins: px(11); spacing: px(7)

                    Text { textFormat: Text.PlainText; text: "Publish LNS Website (hands off to Names to verify ownership & sign)"; color: root.ink; font.bold: true; font.pixelSize: px(12); Layout.fillWidth: true; wrapMode: Text.WordWrap; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }

                    RowLayout {
                        spacing: px(8)
                        Rectangle {
                            id: cidModeBtn
                            implicitWidth: cidModeTxt.implicitWidth + px(16); height: px(26); radius: px(6)
                            color: root.pubMode === "cid" ? root.brass : root.raised; border.color: root.line
                            activeFocusOnTab: true
                            Keys.onReturnPressed: function(event) { root.pubMode = "cid"; event.accepted = true }
                            Keys.onEnterPressed: function(event) { root.pubMode = "cid"; event.accepted = true }
                            Keys.onSpacePressed: function(event) { root.pubMode = "cid"; event.accepted = true }
                            Accessible.role: Accessible.RadioButton
                            Accessible.checkable: true
                            Accessible.checked: root.pubMode === "cid"
                            Accessible.name: cidModeTxt.text
                            Accessible.focusable: root.publishOpen
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: root.pubMode = "cid"
                            Text { id: cidModeTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Logos Storage CID (P2P)"; color: root.pubMode === "cid" ? root.slate : root.ink; font.bold: root.pubMode === "cid"; font.pixelSize: px(11); Accessible.ignored: true }
                            MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.pubMode = "cid" }
                            Rectangle { visible: cidModeBtn.activeFocus; anchors.fill: parent; radius: cidModeBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                        }
                        Rectangle {
                            id: pageModeBtn
                            implicitWidth: pageModeTxt.implicitWidth + px(16); height: px(26); radius: px(6)
                            color: root.pubMode === "page" ? root.brass : root.raised; border.color: root.line
                            activeFocusOnTab: true
                            Keys.onReturnPressed: function(event) { root.pubMode = "page"; event.accepted = true }
                            Keys.onEnterPressed: function(event) { root.pubMode = "page"; event.accepted = true }
                            Keys.onSpacePressed: function(event) { root.pubMode = "page"; event.accepted = true }
                            Accessible.role: Accessible.RadioButton
                            Accessible.checkable: true
                            Accessible.checked: root.pubMode === "page"
                            Accessible.name: pageModeTxt.text
                            Accessible.focusable: root.publishOpen
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: root.pubMode = "page"
                            Text { id: pageModeTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "On-Chain HTML (≤ 78 KB)"; color: root.pubMode === "page" ? root.slate : root.ink; font.bold: root.pubMode === "page"; font.pixelSize: px(11); Accessible.ignored: true }
                            MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.pubMode = "page" }
                            Rectangle { visible: pageModeBtn.activeFocus; anchors.fill: parent; radius: pageModeBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                        }
                    }

                    RowLayout {
                        Layout.fillWidth: true; spacing: px(8)
                        Text { textFormat: Text.PlainText; text: "LNS Name:"; color: root.dim; font.pixelSize: px(11); Layout.preferredWidth: px(76); Accessible.ignored: true }
                        Rectangle {
                            Layout.fillWidth: true; height: px(28); radius: px(6); color: root.slate
                            border.width: pubNameField.activeFocus ? 2 : 1
                            border.color: pubNameField.activeFocus ? root.focusRing : root.line
                            TextInput {
                                id: pubNameField
                                anchors.fill: parent; anchors.margins: px(5); color: root.ink; font.family: root.mono; font.pixelSize: px(11)
                                activeFocusOnTab: true
                                text: root.pubName; onTextEdited: root.pubName = text
                                Accessible.role: Accessible.EditableText
                                Accessible.name: "LNS Name"
                                Accessible.editable: true
                                Accessible.focusable: root.publishOpen
                                Accessible.focused: activeFocus
                            }
                        }
                    }

                    RowLayout {
                        visible: root.pubMode === "cid"
                        Layout.fillWidth: true; spacing: px(8)
                        Text { textFormat: Text.PlainText; text: "File path:"; color: root.dim; font.pixelSize: px(11); Layout.preferredWidth: px(76); Accessible.ignored: true }
                        Rectangle {
                            Layout.fillWidth: true; height: px(28); radius: px(6); color: root.slate
                            border.width: pubPathField.activeFocus ? 2 : 1
                            border.color: pubPathField.activeFocus ? root.focusRing : root.line
                            TextInput {
                                id: pubPathField
                                anchors.fill: parent; anchors.margins: px(5); color: root.ink; font.family: root.mono; font.pixelSize: px(11)
                                activeFocusOnTab: true
                                text: root.pubLocalPath; onTextEdited: root.pubLocalPath = text
                                Accessible.role: Accessible.EditableText
                                Accessible.name: "Local file path"
                                Accessible.editable: true
                                Accessible.focusable: root.publishOpen && root.pubMode === "cid"
                                Accessible.focused: activeFocus
                            }
                        }
                    }

                    Rectangle {
                        Layout.fillWidth: true; height: px(92); radius: px(6); color: root.slate
                        border.width: htmlEdit.activeFocus ? 2 : 1
                        border.color: htmlEdit.activeFocus ? root.focusRing : root.line
                        Flickable {
                            anchors.fill: parent; anchors.margins: px(5); contentHeight: htmlEdit.implicitHeight; clip: true
                            TextEdit {
                                id: htmlEdit; width: parent.width
                                color: root.ink; font.family: root.mono; font.pixelSize: px(11); wrapMode: TextEdit.Wrap
                                activeFocusOnTab: true
                                text: root.pubHtml; onTextChanged: root.pubHtml = text
                                Keys.onTabPressed: function(event) {
                                    var nxt = nextItemInFocusChain(true)
                                    if (nxt) nxt.forceActiveFocus(Qt.TabFocusReason)
                                    event.accepted = true
                                }
                                Keys.onBacktabPressed: function(event) {
                                    var prev = nextItemInFocusChain(false)
                                    if (prev) prev.forceActiveFocus(Qt.BacktabFocusReason)
                                    event.accepted = true
                                }
                                Accessible.role: Accessible.EditableText
                                Accessible.multiLine: true
                                Accessible.name: "HTML source"
                                Accessible.editable: true
                                Accessible.focusable: root.publishOpen
                                Accessible.focused: activeFocus
                            }
                        }
                    }

                    RowLayout {
                        spacing: px(8)
                        Rectangle {
                            id: pubSubmitBtn
                            implicitWidth: pubBtnTxt.implicitWidth + px(20); height: px(30); radius: px(6); color: root.brass
                            activeFocusOnTab: true
                            Keys.onReturnPressed: function(event) { if (!root.loading) { root.publishAndBind(); event.accepted = true } }
                            Keys.onEnterPressed: function(event) { if (!root.loading) { root.publishAndBind(); event.accepted = true } }
                            Keys.onSpacePressed: function(event) { if (!root.loading) { root.publishAndBind(); event.accepted = true } }
                            Accessible.role: Accessible.Button
                            Accessible.name: pubBtnTxt.text
                            Accessible.focusable: root.publishOpen && !root.loading
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: if (!root.loading) root.publishAndBind()
                            Text {
                                id: pubBtnTxt; anchors.centerIn: parent
                                textFormat: Text.PlainText
                                text: root.loading ? "Publishing..." : (root.pubMode === "cid" ? "Upload to Logos Storage & Publish" : "Publish On-Chain in Names")
                                color: root.slate; font.bold: true; font.pixelSize: px(11)
                                Accessible.ignored: true
                            }
                            MouseArea { anchors.fill: parent; enabled: !root.loading; cursorShape: Qt.PointingHandCursor; onClicked: root.publishAndBind() }
                            Rectangle { visible: pubSubmitBtn.activeFocus; anchors.fill: parent; radius: pubSubmitBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                        }
                        Rectangle {
                            id: copyDeepLinkBtn
                            visible: root.lastDeepLink.length > 0
                            implicitWidth: copyDlTxt.implicitWidth + px(14); height: px(30); radius: px(6); color: root.raised; border.color: root.line
                            activeFocusOnTab: true
                            Keys.onReturnPressed: function(event) { root.copyText(root.lastDeepLink); event.accepted = true }
                            Keys.onEnterPressed: function(event) { root.copyText(root.lastDeepLink); event.accepted = true }
                            Keys.onSpacePressed: function(event) { root.copyText(root.lastDeepLink); event.accepted = true }
                            Accessible.role: Accessible.Button
                            Accessible.name: copyDlTxt.text
                            Accessible.focusable: root.publishOpen && visible
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: root.copyText(root.lastDeepLink)
                            Text { id: copyDlTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Copy Names Deep Link"; color: root.ink; font.pixelSize: px(11); Accessible.ignored: true }
                            MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.copyText(root.lastDeepLink) }
                            Rectangle { visible: copyDeepLinkBtn.activeFocus; anchors.fill: parent; radius: copyDeepLinkBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                        }
                        Rectangle {
                            id: closePublishBtn
                            width: px(68); height: px(30); radius: px(6); color: root.raised; border.color: root.line
                            activeFocusOnTab: true
                            Keys.onReturnPressed: function(event) { root.publishOpen = false; event.accepted = true }
                            Keys.onEnterPressed: function(event) { root.publishOpen = false; event.accepted = true }
                            Keys.onSpacePressed: function(event) { root.publishOpen = false; event.accepted = true }
                            Accessible.role: Accessible.Button
                            Accessible.name: "Close publish panel"
                            Accessible.focusable: root.publishOpen
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: root.publishOpen = false
                            Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "Close"; color: root.dim; font.pixelSize: px(11); Accessible.ignored: true }
                            MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.publishOpen = false }
                            Rectangle { visible: closePublishBtn.activeFocus; anchors.fill: parent; radius: closePublishBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                        }
                    }
                }
            }

            // 10. Main Content Viewport (Left Files Drawer + Center Native StaticPage / Start Page + Right Verified Drawer)
            RowLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 0

                // Left Docked Drawer: Site Files
                Rectangle {
                    visible: root.filesDrawerOpen && root.activeTabFiles.length > 0
                    Layout.preferredWidth: px(210)
                    Layout.fillHeight: true
                    color: root.card; border.color: root.line
                    Accessible.role: Accessible.Pane
                    Accessible.name: "Site Files"

                    ColumnLayout {
                        anchors.fill: parent; anchors.margins: px(8); spacing: px(6)
                        RowLayout {
                            Layout.fillWidth: true
                            Text { textFormat: Text.PlainText; text: "Site Files"; color: root.ink; font.bold: true; font.pixelSize: px(12); Layout.fillWidth: true; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }
                            Rectangle {
                                id: closeFilesBtn
                                width: px(20); height: px(20); radius: px(4); color: root.raised
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.filesDrawerOpen = false; event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.filesDrawerOpen = false; event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.filesDrawerOpen = false; event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Close Site Files drawer"
                                Accessible.focusable: root.filesDrawerOpen && root.activeTabFiles.length > 0
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.filesDrawerOpen = false
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(10); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.filesDrawerOpen = false }
                                Rectangle { visible: closeFilesBtn.activeFocus; anchors.fill: parent; radius: closeFilesBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }
                        ListView {
                            Layout.fillWidth: true; Layout.fillHeight: true; clip: true; spacing: px(3)
                            model: root.activeTabFiles
                            Accessible.role: Accessible.List
                            Accessible.name: "Site files list"
                            delegate: Rectangle {
                                id: siteFileRow
                                required property var modelData
                                width: ListView.view.width; height: px(26); radius: px(6)
                                color: (root.activeTab && root.activeTab.path === modelData.path) ? root.raised : "transparent"
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) {
                                    if (root.activeTab && root.activeTab.siteBase) {
                                        root.navigateInActiveTab(root.activeTab.siteBase + modelData.path, true)
                                        event.accepted = true
                                    }
                                }
                                Keys.onEnterPressed: function(event) {
                                    if (root.activeTab && root.activeTab.siteBase) {
                                        root.navigateInActiveTab(root.activeTab.siteBase + modelData.path, true)
                                        event.accepted = true
                                    }
                                }
                                Keys.onSpacePressed: function(event) {
                                    if (root.activeTab && root.activeTab.siteBase) {
                                        root.navigateInActiveTab(root.activeTab.siteBase + modelData.path, true)
                                        event.accepted = true
                                    }
                                }
                                Accessible.role: Accessible.Link
                                Accessible.name: modelData.path || modelData.name || ""
                                Accessible.focusable: true
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: if (root.activeTab && root.activeTab.siteBase) {
                                    root.navigateInActiveTab(root.activeTab.siteBase + modelData.path, true)
                                }
                                Text {
                                    anchors.verticalCenter: parent.verticalCenter
                                    anchors.left: parent.left; anchors.right: parent.right; anchors.margins: px(7)
                                    textFormat: Text.PlainText
                                    text: modelData.path || modelData.name || ""
                                    color: root.ink; font.family: root.mono; font.pixelSize: px(11); elide: Text.ElideMiddle
                                    Accessible.ignored: true
                                }
                                MouseArea {
                                    anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                    onClicked: if (root.activeTab && root.activeTab.siteBase) {
                                        root.navigateInActiveTab(root.activeTab.siteBase + modelData.path, true)
                                    }
                                }
                                Rectangle { visible: siteFileRow.activeFocus; anchors.fill: parent; radius: siteFileRow.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }
                    }
                }

                // Center Native Viewport
                Item {
                    id: viewportFrame
                    Layout.fillWidth: true
                    Layout.fillHeight: true

                    // A. Native Qt Quick Static Profile v1 Renderer
                    StaticPage {
                        id: staticPageView
                        anchors.fill: parent
                        visible: root.activeTab !== null
                            && !root.activeTabIsHistory && !root.activeTabIsMap
                            && !root.activeTabReadingMode
                            && root.activeTab.staticDoc !== null
                            && !root.activeTab.pdfState
                            && !root.activeTab.fallbackCardState
                            && !root.activeTab.notFoundState
                            && !root.activeTab.storageError
                            && !root.activeTab.noSiteState
                        doc: root.activeTab ? root.activeTab.staticDoc : null
                        pageKey: root.activeTab ? (root.activeTab.id + "|" + root.activeTab.navSeq + "|" + root.activeTab.url) : ""
                        skippedUnverifiedCount: root.activeTab ? (root.activeTab.skippedUnverifiedCount || 0) : 0
                        zoomPercent: root.activeTab ? root.activeTab.zoomPercent : 100
                        defaultSans: root.sans
                        defaultMono: root.mono
                        fallbackBg: root.slate
                        fallbackFg: root.ink
                        chromeCard: root.card
                        chromeLine: root.line
                        chromeBrass: root.brass
                        chromeDim: root.dim
                        isDarkTheme: Theme.isDark
                        textScale: root.pageTextScale
                        reduceMotion: root.reduceMotion
                        maxMediaMb: root.maxMediaMb
                        mediaStateMap: root.mediaStateMap
                        fetchClock: root.fetchClock
                        imageHost: root
                        pageLang: (root.activeTab && root.activeTab.rawHtml) ? Logic.extractHtmlLang(root.activeTab.rawHtml) : ""
                        onLinkRequested: function(href) { root.handleStaticLinkActivated(href) }
                        onMediaPlayRequested: function(srcPath, mediaKind, trackPath, declaredSize) { root.requestVerifiedMediaPlayback(srcPath, mediaKind, trackPath, declaredSize) }
                        onMediaCancelRequested: function(srcPath) { root.cancelVerifiedMediaPlayback(srcPath) }
                        onMediaCaptionsRequested: function(trackPath, trackLabel, mediaLabel) { root.requestMediaCaptions(trackPath, trackLabel, mediaLabel) }
                        onPdfSaveRequested: function(cid, sha256, filename, source, path) {
                            root.requestNativeDownload({
                                href: "cid://" + cid,
                                cid: cid,
                                sha256: sha256,
                                filename: filename,
                                source: source,
                                path: path,
                                label: filename,
                            })
                        }
                        onTextCopied: function(what) { root.notice = what === "link" ? "Link address copied to clipboard." : "Copied to clipboard." }
                        onViewportResized: function(newW) {
                            if (root.activeTab && root.activeTab.rawHtml) {
                                root.rerenderTabStatic(root.activeTab.id, root.activeTab.navSeq, newW)
                            }
                        }
                    }

                    // A2. Native Qt Quick Reading View (per-tab single-column reader, persisted preferences)
                    ReadingPage {
                        id: readingPageView
                        anchors.fill: parent
                        visible: root.activeTabReadingMode
                        doc: root.activeTabReadingMode ? root.activeTab.staticDoc : null
                        pageKey: root.activeTab ? (root.activeTab.id + "|" + root.activeTab.navSeq + "|" + root.activeTab.url) : ""
                        skippedUnverifiedCount: root.activeTab ? (root.activeTab.skippedUnverifiedCount || 0) : 0
                        readingSettings: root.readingSettings
                        defaultSans: root.sans
                        defaultMono: root.mono
                        pageLang: (root.activeTab && root.activeTab.rawHtml) ? Logic.extractHtmlLang(root.activeTab.rawHtml) : ""
                        uiScale: Theme.typography.scale || 1
                        imageHost: root
                        onLinkRequested: function(href) { root.handleStaticLinkActivated(href) }
                        onSettingsChanged: function(nextSettings) { root.updateReadingSettings(nextSettings) }
                        onCloseRequested: root.toggleReadingMode()
                        onCopyAllRequested: function(plainText) { root.copyText(plainText) }
                    }

                    // A3. Native Qt Quick PDF Viewer (standalone PDF name/CID/path)
                    PdfView {
                        id: standalonePdfView
                        objectName: "lnsb.pdf.viewer"
                        anchors.fill: parent
                        embedded: false
                        visible: root.activeTab !== null
                            && !root.activeTabIsHistory && !root.activeTabIsMap
                            && !root.activeTabReadingMode
                            && root.activeTab.pdfState !== null
                            && root.activeTab.pdfState !== undefined
                            && !root.activeTab.notFoundState
                            && !root.activeTab.storageError
                            && !root.activeTab.noSiteState
                        imageHost: root
                        pdfCid: (visible && root.activeTab && root.activeTab.pdfState) ? String(root.activeTab.pdfState.cid || "") : ""
                        pdfSha256: (visible && root.activeTab && root.activeTab.pdfState) ? String(root.activeTab.pdfState.sha256 || "") : ""
                        pdfFilename: (visible && root.activeTab && root.activeTab.pdfState) ? String(root.activeTab.pdfState.filename || "") : ""
                        pdfSource: (visible && root.activeTab && root.activeTab.pdfState) ? String(root.activeTab.pdfState.source || "LEZ") : "LEZ"
                        pdfPath: (visible && root.activeTab && root.activeTab.pdfState) ? String(root.activeTab.pdfState.path || "/") : "/"
                        pdfSize: (visible && root.activeTab && root.activeTab.pdfState) ? Number(root.activeTab.pdfState.size || 0) : 0
                        pdfTitle: (visible && root.activeTab && root.activeTab.pdfState) ? String(root.activeTab.pdfState.title || "") : ""
                        pdfTabKind: (visible && root.activeTab) ? String(root.activeTab.kind || "") : ""
                        pdfTabHost: (visible && root.activeTab) ? String(root.activeTab.host || "") : ""
                        pdfRootCid: (visible && root.activeTab) ? String(root.activeTab.rootCid || "") : ""
                        isDark: Theme.isDark
                        surfaceBg: root.slate
                        cardSurface: root.card
                        cardLine: root.line
                        cardInk: root.ink
                        cardDim: root.dim
                        cardAccent: root.brass
                        focusRingColor: root.focusRing
                        focusRingHaloColor: root.focusRingHalo
                        sansFont: root.sans
                        monoFont: root.mono
                        textZoom: root.pageTextScale
                        onSaveRequested: function(cid, sha256, filename, source, path) {
                            root.requestNativeDownload({
                                href: "cid://" + cid,
                                cid: cid,
                                sha256: sha256,
                                filename: filename,
                                source: source,
                                path: path,
                                label: filename,
                            })
                        }
                        onRenderFailed: function(errorMessage) {
                            if (root.activeTab && root.activeTab.pdfState) {
                                root.fallbackPdfToBinaryCard(root.activeTab.id, root.activeTab.navSeq, root.activeTab.pdfState, errorMessage)
                            }
                        }
                    }

                    // A4. Native "not rendered inline" Fallback Card (with Save to Downloads + optional Save to my shelf)
                    Flickable {
                        id: fallbackCardView
                        objectName: "lnsb.fallback.card"
                        anchors.fill: parent
                        clip: true
                        contentWidth: width
                        contentHeight: fallbackCardBox.implicitHeight + px(64)
                        visible: root.activeTab !== null
                            && !root.activeTabIsHistory && !root.activeTabIsMap
                            && !root.activeTabReadingMode
                            && root.activeTab.fallbackCardState !== null
                            && root.activeTab.fallbackCardState !== undefined
                            && !root.activeTab.pdfState
                            && !root.activeTab.notFoundState
                            && !root.activeTab.storageError
                            && !root.activeTab.noSiteState

                        readonly property var fb: (visible && root.activeTab) ? root.activeTab.fallbackCardState : null

                        Rectangle {
                            anchors.fill: parent
                            color: root.slate
                        }

                        Rectangle {
                            id: fallbackCardBox
                            anchors.horizontalCenter: parent.horizontalCenter
                            y: px(32)
                            width: Math.min(parent.width - px(48), px(640))
                            implicitHeight: fbCol.implicitHeight + px(48)
                            radius: px(10)
                            color: root.card
                            border.width: 1
                            border.color: root.line

                            ColumnLayout {
                                id: fbCol
                                anchors.left: parent.left
                                anchors.right: parent.right
                                anchors.top: parent.top
                                anchors.margins: px(24)
                                spacing: px(12)

                                Text {
                                    objectName: "lnsb.fallback.title"
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WordWrap
                                    // a game: its name (the site's # title, or the tab's game name), not "game.hpk" (quorum r2)
                                    text: fallbackCardView.fb ? ((fallbackCardView.fb.game && fallbackCardView.fb.title) || fallbackCardView.fb.filename) : ""
                                    color: root.ink
                                    font.family: root.sans
                                    font.pixelSize: px(20)
                                    font.bold: true
                                    Accessible.role: Accessible.Heading
                                    Accessible.name: text
                                }

                                Text {
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WordWrap
                                    text: fallbackCardView.fb
                                        ? (fallbackCardView.fb.game
                                            ? ((fallbackCardView.fb.reason || "A game.") + " It was checked as it downloaded from " + fallbackCardView.fb.source + ".")
                                            : ("Verified file from " + fallbackCardView.fb.source + ". This MIME type (" + fallbackCardView.fb.mime + ") is not rendered inline; you can save the verified file to your Downloads folder."))
                                        : ""
                                    color: root.ink
                                    font.family: root.sans
                                    font.pixelSize: px(13)
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }

                                Text {
                                    visible: Boolean(fallbackCardView.fb && fallbackCardView.fb.reason && !fallbackCardView.fb.game) // a game's reason is in the line above
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WordWrap
                                    text: fallbackCardView.fb ? (fallbackCardView.fb.reason || "") : ""
                                    color: root.dim
                                    font.family: root.mono
                                    font.pixelSize: px(12)
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }

                                Text {
                                    visible: Boolean(fallbackCardView.fb && fallbackCardView.fb.size > 0)
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WrapAnywhere
                                    text: fallbackCardView.fb ? ("Size: " + fallbackCardView.fb.size + " bytes") : ""
                                    color: root.dim
                                    font.family: root.mono
                                    font.pixelSize: px(fallbackCardView.fb && fallbackCardView.fb.game ? 10 : 12)
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }

                                Text {
                                    visible: Boolean(fallbackCardView.fb && fallbackCardView.fb.cid)
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WrapAnywhere
                                    text: fallbackCardView.fb ? ("CID: " + fallbackCardView.fb.cid) : ""
                                    color: root.dim
                                    font.family: root.mono
                                    font.pixelSize: px(fallbackCardView.fb && fallbackCardView.fb.game ? 10 : 12)
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }

                                Text {
                                    visible: Boolean(fallbackCardView.fb && fallbackCardView.fb.sha256)
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WrapAnywhere
                                    text: fallbackCardView.fb ? ("SHA-256: " + fallbackCardView.fb.sha256) : ""
                                    color: root.dim
                                    font.family: root.mono
                                    font.pixelSize: px(fallbackCardView.fb && fallbackCardView.fb.game ? 10 : 12)
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }

                                Text {
                                    objectName: "lnsb.fallback.heldGame"
                                    readonly property string line: root.heldGameWarning(root.activeTab)
                                    visible: line !== ""
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WordWrap
                                    text: line
                                    color: root.ink
                                    font.family: root.sans
                                    font.pixelSize: px(13)
                                    font.bold: true
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }

                                Flow {
                                    Layout.fillWidth: true
                                    Layout.topMargin: px(4)
                                    spacing: px(10)

                                    Rectangle {
                                        id: fbPlayBtn
                                        objectName: "lnsb.fallback.play"
                                        visible: Boolean(fallbackCardView.fb && fallbackCardView.fb.game && fallbackCardView.fb.game.playable)
                                        width: fbPlayLabel.implicitWidth + px(28)
                                        height: px(36)
                                        radius: px(6)
                                        color: root.brass
                                        border.width: fbPlayBtn.activeFocus ? 2 : 0
                                        border.color: root.focusRing
                                        enabled: !root.gamePlayOpening
                                        opacity: enabled ? 1.0 : 0.7
                                        activeFocusOnTab: visible
                                        Accessible.role: Accessible.Button
                                        Accessible.name: root.gamePlayOpening ? "Opening the game" : "Play this game"
                                        Accessible.onPressAction: root.playGameCard()
                                        Keys.onReturnPressed: function(e) { root.playGameCard(); e.accepted = true }
                                        Keys.onEnterPressed: function(e) { root.playGameCard(); e.accepted = true }
                                        Keys.onSpacePressed: function(e) { root.playGameCard(); e.accepted = true }
                                        Text {
                                            id: fbPlayLabel
                                            objectName: "lnsb.fallback.playLabel"
                                            anchors.centerIn: parent
                                            textFormat: Text.PlainText
                                            text: root.gamePlayOpening ? "Opening…" : "Play"
                                            color: root.slate
                                            font.family: root.sans
                                            font.pixelSize: px(13)
                                            font.weight: Font.DemiBold
                                        }
                                        MouseArea {
                                            anchors.fill: parent
                                            enabled: fbPlayBtn.enabled
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: root.playGameCard()
                                        }
                                    }

                                    Rectangle {
                                        id: fbSaveBtn
                                        objectName: "lnsb.fallback.save"
                                        width: fbSaveLabel.implicitWidth + px(28)
                                        height: px(36)
                                        radius: px(6)
                                        // one filled button: with Play showing, Save is an outline button
                                        color: fbPlayBtn.visible ? "transparent" : "#1e66f5"
                                        border.width: fbSaveBtn.activeFocus ? 2 : (fbPlayBtn.visible ? 1 : 0)
                                        border.color: fbSaveBtn.activeFocus ? root.focusRing : root.line
                                        activeFocusOnTab: true
                                        function triggerSave() {
                                            if (fallbackCardView.fb) {
                                                root.requestNativeDownload({
                                                    href: "cid://" + fallbackCardView.fb.cid,
                                                    cid: fallbackCardView.fb.cid,
                                                    sha256: fallbackCardView.fb.sha256,
                                                    filename: fallbackCardView.fb.filename,
                                                    source: fallbackCardView.fb.source,
                                                    path: fallbackCardView.fb.path,
                                                    label: fallbackCardView.fb.filename,
                                                })
                                            }
                                        }
                                        Accessible.role: Accessible.Button
                                        Accessible.name: fallbackCardView.fb ? ("Save " + fallbackCardView.fb.filename + " to Downloads") : "Save to Downloads"
                                        Accessible.onPressAction: fbSaveBtn.triggerSave()
                                        Keys.onReturnPressed: function(e) { fbSaveBtn.triggerSave(); e.accepted = true }
                                        Keys.onEnterPressed: function(e) { fbSaveBtn.triggerSave(); e.accepted = true }
                                        Keys.onSpacePressed: function(e) { fbSaveBtn.triggerSave(); e.accepted = true }
                                        Text {
                                            id: fbSaveLabel
                                            anchors.centerIn: parent
                                            textFormat: Text.PlainText
                                            text: "Save to Downloads"
                                            color: fbPlayBtn.visible ? root.ink : "#ffffff"
                                            font.family: root.sans
                                            font.pixelSize: px(13)
                                            font.weight: Font.DemiBold
                                        }
                                        MouseArea {
                                            anchors.fill: parent
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: fbSaveBtn.triggerSave()
                                        }
                                    }

                                    Rectangle {
                                        id: fbSaveShelfBtn
                                        objectName: "lnsb.fallback.saveShelf"
                                        visible: Boolean(fallbackCardView.fb && fallbackCardView.fb.canSaveToShelf)
                                        width: fbSaveShelfLabel.implicitWidth + px(28)
                                        height: px(36)
                                        radius: px(6)
                                        color: root.card
                                        border.width: fbSaveShelfBtn.activeFocus ? 2 : 1
                                        border.color: fbSaveShelfBtn.activeFocus ? root.focusRing : root.brass
                                        enabled: Boolean(fallbackCardView.fb && !fallbackCardView.fb.shelfBusy)
                                        opacity: enabled ? 1.0 : 0.55
                                        activeFocusOnTab: visible && enabled
                                        Accessible.role: Accessible.Button
                                        Accessible.name: fallbackCardView.fb ? ("Save " + fallbackCardView.fb.filename + " to my shelf") : "Save to my shelf"
                                        Accessible.onPressAction: {
                                            if (enabled && root.activeTab) {
                                                root.saveFallbackCardToShelf(root.activeTab.id, root.activeTab.navSeq)
                                            }
                                        }
                                        Keys.onReturnPressed: function(e) {
                                            if (enabled && root.activeTab) root.saveFallbackCardToShelf(root.activeTab.id, root.activeTab.navSeq)
                                            e.accepted = true
                                        }
                                        Keys.onEnterPressed: function(e) {
                                            if (enabled && root.activeTab) root.saveFallbackCardToShelf(root.activeTab.id, root.activeTab.navSeq)
                                            e.accepted = true
                                        }
                                        Keys.onSpacePressed: function(e) {
                                            if (enabled && root.activeTab) root.saveFallbackCardToShelf(root.activeTab.id, root.activeTab.navSeq)
                                            e.accepted = true
                                        }
                                        Text {
                                            id: fbSaveShelfLabel
                                            anchors.centerIn: parent
                                            textFormat: Text.PlainText
                                            text: "Save to my shelf"
                                            color: root.ink
                                            font.family: root.sans
                                            font.pixelSize: px(13)
                                            font.weight: Font.DemiBold
                                        }
                                        MouseArea {
                                            anchors.fill: parent
                                            enabled: fbSaveShelfBtn.enabled
                                            cursorShape: fbSaveShelfBtn.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
                                            onClicked: {
                                                if (root.activeTab) {
                                                    root.saveFallbackCardToShelf(root.activeTab.id, root.activeTab.navSeq)
                                                }
                                            }
                                        }
                                    }
                                }

                                Text {
                                    id: fbShelfStatusTxt
                                    objectName: "lnsb.fallback.shelfStatus"
                                    visible: Boolean(fallbackCardView.fb && fallbackCardView.fb.shelfStatusText)
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    wrapMode: Text.WordWrap
                                    text: fallbackCardView.fb ? (fallbackCardView.fb.shelfStatusText || "") : ""
                                    color: (fallbackCardView.fb && fallbackCardView.fb.shelfStatusError)
                                        ? (Theme.isDark ? "#fca5a5" : "#b91c1c")
                                        : (Theme.isDark ? "#86efac" : "#15803d")
                                    font.family: root.sans
                                    font.pixelSize: px(13)
                                    font.weight: Font.Medium
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }
                            }
                        }
                    }

                    // B. Loading Indicator
                    Rectangle {
                        visible: root.activeTab !== null
                            && root.activeTab.loading
                            && root.activeTab.staticDoc === null
                            && !root.activeTab.pdfState
                            && !root.activeTab.fallbackCardState
                            && !root.activeTab.notFoundState
                            && !root.activeTab.storageError
                            && !root.activeTab.noSiteState
                        anchors.fill: parent
                        color: root.slate
                        Accessible.role: Accessible.AlertMessage
                        Accessible.name: "Loading and verifying " + (root.activeTab ? root.activeTab.url : "")

                        ColumnLayout {
                            anchors.centerIn: parent
                            spacing: px(10)
                            Text {
                                Layout.alignment: Qt.AlignHCenter
                                textFormat: Text.PlainText
                                text: "Loading & verifying " + (root.activeTab ? root.activeTab.url : "") + "..."
                                color: root.ink; font.family: root.mono; font.pixelSize: px(12)
                                Accessible.role: Accessible.StaticText
                                Accessible.name: text
                            }
                            // 0.4.13: the step that is running now, for which file, for how long.
                            Text {
                                id: loadStageTxt
                                Layout.alignment: Qt.AlignHCenter
                                Layout.maximumWidth: Math.max(px(200), viewportFrame.width - px(48))
                                wrapMode: Text.WordWrap
                                horizontalAlignment: Text.AlignHCenter
                                textFormat: Text.PlainText
                                text: Logic.formatLoadStage(root.activeTab ? root.activeTab.loadStage : null, root.fetchClock)
                                    || "Resolving LNS record · Checking CID & SHA-256 · Rendering LNS Static Profile v1"
                                color: root.ink; font.pixelSize: px(12)
                                Accessible.role: Accessible.StaticText
                                Accessible.name: text
                            }
                            Text {
                                Layout.alignment: Qt.AlignHCenter
                                visible: !!(root.activeTab && root.activeTab.loadStage && root.activeTab.loadStage.step === "find")
                                textFormat: Text.PlainText
                                text: "The private route (Mix) is unavailable, so this is fetched directly."
                                color: root.dim; font.pixelSize: px(11)
                                Accessible.role: Accessible.StaticText
                                Accessible.name: text
                            }
                        }
                    }

                    // C. 404 Not Found Card
                    Rectangle {
                        visible: root.activeTab !== null && !!root.activeTab.notFoundState
                        anchors.fill: parent
                        color: root.slate

                        Rectangle {
                            anchors.centerIn: parent
                            width: Math.min(parent.width - px(48), px(520))
                            implicitHeight: nfCol.implicitHeight + px(32)
                            radius: px(12); color: root.card; border.color: root.line
                            Accessible.role: Accessible.AlertMessage
                            Accessible.name: "No such page"
                            Accessible.description: nfDetailTxt.text

                            ColumnLayout {
                                id: nfCol
                                anchors.fill: parent; anchors.margins: px(16); spacing: px(10)
                                Text { textFormat: Text.PlainText; text: "No such page"; color: root.ink; font.pixelSize: px(18); font.bold: true; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 1" }
                                Text {
                                    id: nfDetailTxt
                                    Layout.fillWidth: true; wrapMode: Text.WordWrap
                                    textFormat: Text.PlainText
                                    color: root.dim; font.family: root.mono; font.pixelSize: px(12)
                                    text: (root.activeTab && root.activeTab.notFoundState)
                                        ? (root.activeTab.notFoundState.singlePage
                                            ? ("Path " + root.activeTab.notFoundState.requestedPath + " does not exist (single-page site).")
                                            : ("Path " + root.activeTab.notFoundState.requestedPath + " was not found on " + root.activeTab.notFoundState.siteBase + "."))
                                        : ""
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }
                                Rectangle {
                                    id: nfBackBtn
                                    implicitWidth: nfBackTxt.implicitWidth + px(20); height: px(32); radius: px(7); color: root.brass
                                    activeFocusOnTab: true
                                    Keys.onReturnPressed: function(event) { if (root.notFoundBack()) event.accepted = true }
                                    Keys.onEnterPressed: function(event) { if (root.notFoundBack()) event.accepted = true }
                                    Keys.onSpacePressed: function(event) { if (root.notFoundBack()) event.accepted = true }
                                    Accessible.role: Accessible.Button
                                    Accessible.name: nfBackTxt.text
                                    Accessible.focusable: root.activeTab !== null && !!root.activeTab.notFoundState
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: root.notFoundBack()
                                    Text {
                                        id: nfBackTxt; anchors.centerIn: parent
                                        objectName: "lnsb.notFound.back"
                                        textFormat: Text.PlainText
                                        text: root.notFoundBackTarget.label
                                        color: root.slate; font.bold: true; font.pixelSize: px(12)
                                        Accessible.ignored: true
                                    }
                                    MouseArea {
                                        anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                                        onClicked: root.notFoundBack()
                                    }
                                    Rectangle { visible: nfBackBtn.activeFocus; anchors.fill: parent; radius: nfBackBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                }
                            }
                        }
                    }

                    // D. Storage Error Card
                    Rectangle {
                        visible: root.activeTab !== null && !root.activeTab.notFoundState && !!root.activeTab.storageError
                        anchors.fill: parent
                        color: root.slate

                        Rectangle {
                            anchors.centerIn: parent
                            width: Math.min(parent.width - px(48), px(560))
                            implicitHeight: seCol.implicitHeight + px(32)
                            radius: px(12); color: root.card; border.color: root.alarm
                            Accessible.role: Accessible.AlertMessage
                            Accessible.name: (root.activeTab && root.activeTab.storageError && root.activeTab.storageError.isLezChunk)
                                ? "This file failed its check on LEZ"
                                : "Storage fetch failed"
                            Accessible.description: seMsgTxt.text

                            ColumnLayout {
                                id: seCol
                                anchors.fill: parent; anchors.margins: px(16); spacing: px(10)
                                Text {
                                    textFormat: Text.PlainText
                                    text: (root.activeTab && root.activeTab.storageError && root.activeTab.storageError.isLezChunk)
                                        ? "This file failed its check on LEZ"
                                        : "Storage fetch failed"
                                    color: root.alarm; font.pixelSize: px(17); font.bold: true
                                    Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 1"
                                }
                                Text {
                                    Layout.fillWidth: true; wrapMode: Text.WrapAnywhere
                                    textFormat: Text.PlainText
                                    color: root.ink; font.family: root.mono; font.pixelSize: px(11)
                                    text: (root.activeTab && root.activeTab.storageError)
                                        ? ("Path: " + root.activeTab.storageError.path + (root.activeTab.storageError.cid ? ("\nCID:  " + root.activeTab.storageError.cid) : ""))
                                        : ""
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }
                                Text {
                                    id: seMsgTxt
                                    Layout.fillWidth: true; wrapMode: Text.WordWrap
                                    textFormat: Text.PlainText
                                    color: root.dim; font.pixelSize: px(12)
                                    text: (root.activeTab && root.activeTab.storageError) ? root.activeTab.storageError.message : ""
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }
                                Rectangle {
                                    id: storageRetryBtn
                                    implicitWidth: retryTxt.implicitWidth + px(22); height: px(30); radius: px(7); color: root.brass
                                    activeFocusOnTab: true
                                    Keys.onReturnPressed: function(event) { if (root.activeTab) { root.navigateInActiveTab(root.activeTab.url, false); event.accepted = true } }
                                    Keys.onEnterPressed: function(event) { if (root.activeTab) { root.navigateInActiveTab(root.activeTab.url, false); event.accepted = true } }
                                    Keys.onSpacePressed: function(event) { if (root.activeTab) { root.navigateInActiveTab(root.activeTab.url, false); event.accepted = true } }
                                    Accessible.role: Accessible.Button
                                    Accessible.name: "Retry"
                                    Accessible.description: "Retry loading page from Logos Storage"
                                    Accessible.focusable: root.activeTab !== null && !root.activeTab.notFoundState && !!root.activeTab.storageError
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: if (root.activeTab) root.navigateInActiveTab(root.activeTab.url, false)
                                    Text { id: retryTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Retry"; color: root.slate; font.bold: true; font.pixelSize: px(12); Accessible.ignored: true }
                                    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: if (root.activeTab) root.navigateInActiveTab(root.activeTab.url, false) }
                                    Rectangle { visible: storageRetryBtn.activeFocus; anchors.fill: parent; radius: storageRetryBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                }
                            }
                        }
                    }

                    // E. No Site (identical minimal view for unregistered, registered without a site, and disabled states);
                    // a name Logos Map knows as a place shows its place page instead
                    Rectangle {
                        visible: root.activeTabNoSite
                        anchors.fill: parent
                        color: root.slate

                        PlacePage {
                            id: placePage
                            anchors.fill: parent
                            visible: hasPlace
                            name: (root.activeTabNoSite && root.activeTab.noSiteState) ? String(root.activeTab.noSiteState.name || "") : ""
                            host: root
                            uiScale: Theme.typography.scale || 1
                            ink: root.ink; dim: root.dim; card: root.card; line: root.line; raised: root.raised
                            brass: root.brass; slate: root.slate; focusRing: root.focusRing; sans: root.sans
                        }

                        Text {
                            visible: !placePage.hasPlace
                            anchors.centerIn: parent
                            width: Math.min(parent.width - px(48), px(500))
                            horizontalAlignment: Text.AlignHCenter
                            wrapMode: Text.WordWrap
                            textFormat: Text.PlainText
                            text: Logic.formatNoSiteMessage(root.activeTab)
                            color: root.dim
                            font.pixelSize: px(14)
                            Accessible.role: Accessible.AlertMessage
                            Accessible.name: text
                        }
                    }

                    // F. Home / New-Tab Page = Favorites only (left-aligned, clean browser tiles)
                    Flickable {
                        id: favoritesScroll
                        visible: root.activeTabIsNewTab
                        Accessible.role: Accessible.Pane
                        Accessible.name: "Favorites"
                        anchors.fill: parent
                        anchors.leftMargin: px(28)
                        anchors.rightMargin: px(28)
                        anchors.topMargin: px(24)
                        anchors.bottomMargin: px(24)
                        contentWidth: width
                        contentHeight: favCol.implicitHeight + px(16)
                        clip: true
                        Keys.onPressed: function(event) {
                            if (event.key === Qt.Key_Up) { root.scrollFlickableByAction(favoritesScroll, "lineUp"); event.accepted = true }
                            else if (event.key === Qt.Key_Down) { root.scrollFlickableByAction(favoritesScroll, "lineDown"); event.accepted = true }
                            else if (event.key === Qt.Key_PageUp) { root.scrollFlickableByAction(favoritesScroll, "pageUp"); event.accepted = true }
                            else if (event.key === Qt.Key_PageDown) { root.scrollFlickableByAction(favoritesScroll, "pageDown"); event.accepted = true }
                            else if (event.key === Qt.Key_Home) { root.scrollFlickableByAction(favoritesScroll, "home"); event.accepted = true }
                            else if (event.key === Qt.Key_End) { root.scrollFlickableByAction(favoritesScroll, "end"); event.accepted = true }
                            else if (event.key === Qt.Key_Space) { root.scrollFlickableByAction(favoritesScroll, (event.modifiers & Qt.ShiftModifier) ? "pageUp" : "pageDown"); event.accepted = true }
                        }

                        ColumnLayout {
                            id: favCol
                            width: Math.min(parent.width, px(960))
                            spacing: px(20)

                            Text {
                                textFormat: Text.PlainText
                                text: "Favorites"
                                color: root.ink
                                font.pixelSize: px(22)
                                font.bold: true
                                Layout.alignment: Qt.AlignLeft
                                Accessible.role: Accessible.Heading
                                Accessible.name: "Favorites"
                                Accessible.description: "Heading level 1"
                            }

                            Flow {
                                Layout.fillWidth: true
                                spacing: px(16)
                                Accessible.role: Accessible.List
                                Accessible.name: "Favorite sites"

                                Repeater {
                                    model: root.bookmarks
                                    delegate: Rectangle {
                                        id: favTile
                                        objectName: "lnsb.favorite." + index
                                        required property var modelData
                                        required property int index
                                        readonly property string favAvatarUrl: root.avatarUrlFor(modelData.name || modelData.url)
                                        readonly property bool menuActive: root.tileMenuTarget !== null && root.tileMenuTarget.url === modelData.url
                                        readonly property string tileTitle: modelData.title || modelData.name || modelData.url
                                        width: px(108)
                                        height: px(116)
                                        radius: px(12)
                                        color: (tileHoverArea.containsMouse || tileMenuBtnArea.containsMouse || menuActive || activeFocus) ? root.card : "transparent"
                                        border.color: menuActive ? root.brass : ((tileHoverArea.containsMouse || tileMenuBtnArea.containsMouse) ? root.line : "transparent")
                                        activeFocusOnTab: true
                                        onActiveFocusChanged: if (activeFocus) root.ensureVerticalVisible(favoritesScroll, favCol, favTile)
                                        Keys.onReturnPressed: function(event) { root.navigateInActiveTab(modelData.url, true); event.accepted = true }
                                        Keys.onEnterPressed: function(event) { root.navigateInActiveTab(modelData.url, true); event.accepted = true }
                                        Keys.onSpacePressed: function(event) { root.navigateInActiveTab(modelData.url, true); event.accepted = true }
                                        Accessible.role: Accessible.Link
                                        Accessible.name: tileTitle
                                        Accessible.description: modelData.url
                                        Accessible.focusable: true
                                        Accessible.focused: activeFocus
                                        Accessible.onPressAction: root.navigateInActiveTab(modelData.url, true)

                                        MouseArea {
                                            id: tileHoverArea
                                            anchors.fill: parent
                                            hoverEnabled: true
                                            acceptedButtons: Qt.LeftButton | Qt.RightButton
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: function(mouse) {
                                                if (mouse.button === Qt.RightButton) {
                                                    var pt = favTile.mapToItem(root, mouse.x, mouse.y)
                                                    root.openTileContextMenu(modelData, index, pt.x, pt.y, false)
                                                } else {
                                                    root.navigateInActiveTab(modelData.url, true)
                                                }
                                            }
                                        }

                                        ColumnLayout {
                                            anchors.horizontalCenter: parent.horizontalCenter
                                            anchors.top: parent.top
                                            anchors.topMargin: px(12)
                                            width: parent.width - px(12)
                                            spacing: px(8)

                                            // Rounded square icon (verified avatar or stable-colour first letter)
                                            Rectangle {
                                                Layout.alignment: Qt.AlignHCenter
                                                width: px(64); height: px(64); radius: px(14)
                                                color: favAvatarImg.visible ? root.card : Logic.siteColorForName(modelData.name || modelData.url)
                                                border.color: favAvatarImg.visible ? root.line : "transparent"
                                                clip: true
                                                Accessible.ignored: true

                                                Loader {
                                                    id: favAvatarImg
                                                    anchors.fill: parent
                                                    anchors.margins: px(2)
                                                    property string rawAvatarUrl: favTile.favAvatarUrl
                                                    property string resolvedSource: ""
                                                    property int reqGen: 0
                                                    property bool alive: true
                                                    property bool readyInit: false
                                                    function releaseSource() {
                                                        var prev = resolvedSource
                                                        resolvedSource = ""
                                                        if (prev !== "") root.releaseRasterImage(prev)
                                                    }
                                                    function refreshSource() {
                                                        reqGen += 1
                                                        var gen = reqGen
                                                        releaseSource()
                                                        if (rawAvatarUrl === "") return
                                                        root.resolveRasterImage(rawAvatarUrl, function(res) {
                                                            if (!alive || gen !== reqGen) {
                                                                if (res && res.ok && res.source) root.releaseRasterImage(res.source)
                                                                return
                                                            }
                                                            if (res && res.ok && res.source) resolvedSource = res.source
                                                        })
                                                    }
                                                    onRawAvatarUrlChanged: if (readyInit) refreshSource()
                                                    Component.onCompleted: { readyInit = true; refreshSource() }
                                                    Component.onDestruction: { alive = false; reqGen += 1; releaseSource() }
                                                    active: resolvedSource !== ""
                                                    visible: active && item !== null && item.status === Image.Ready
                                                    sourceComponent: Image {
                                                        source: favAvatarImg.resolvedSource
                                                        fillMode: Image.PreserveAspectCrop
                                                        asynchronous: true
                                                        sourceSize.width: 128
                                                        sourceSize.height: 128
                                                        Accessible.ignored: true
                                                        onStatusChanged: if (status === Image.Error) favAvatarImg.releaseSource()
                                                    }
                                                }

                                                Text {
                                                    anchors.centerIn: parent
                                                    visible: !favAvatarImg.visible
                                                    textFormat: Text.PlainText
                                                    text: Logic.siteInitial(modelData.title, modelData.name, modelData.url)
                                                    color: "#ffffff"
                                                    font.pixelSize: px(26)
                                                    font.bold: true
                                                    Accessible.ignored: true
                                                }
                                            }

                                            // Single-line elided title
                                            Text {
                                                Layout.fillWidth: true
                                                textFormat: Text.PlainText
                                                text: favTile.tileTitle
                                                color: root.ink
                                                font.pixelSize: px(13)
                                                horizontalAlignment: Text.AlignHCenter
                                                elide: Text.ElideRight
                                                maximumLineCount: 1
                                                Accessible.ignored: true
                                            }
                                        }

                                        // Small ⋯ button (visible on hover or keyboard focus so keyboard users can rename/remove)
                                        Rectangle {
                                            id: tileMenuBtn
                                            visible: true
                                            opacity: (tileHoverArea.containsMouse || tileMenuBtnArea.containsMouse || favTile.menuActive || favTile.activeFocus || tileMenuBtn.activeFocus) ? 1.0 : 0.0
                                            anchors.top: parent.top
                                            anchors.right: parent.right
                                            anchors.topMargin: px(6)
                                            anchors.rightMargin: px(6)
                                            width: px(22); height: px(22); radius: px(6)
                                            color: favTile.menuActive ? root.brass : root.raised
                                            border.color: root.line
                                            activeFocusOnTab: true
                                            onActiveFocusChanged: if (activeFocus) root.ensureVerticalVisible(favoritesScroll, favCol, favTile)
                                            Keys.onReturnPressed: function(event) {
                                                var pt = favTile.mapToItem(root, favTile.width - px(6), px(30))
                                                root.openTileContextMenu(modelData, index, pt.x, pt.y, true)
                                                event.accepted = true
                                            }
                                            Keys.onEnterPressed: function(event) {
                                                var pt = favTile.mapToItem(root, favTile.width - px(6), px(30))
                                                root.openTileContextMenu(modelData, index, pt.x, pt.y, true)
                                                event.accepted = true
                                            }
                                            Keys.onSpacePressed: function(event) {
                                                var pt = favTile.mapToItem(root, favTile.width - px(6), px(30))
                                                root.openTileContextMenu(modelData, index, pt.x, pt.y, true)
                                                event.accepted = true
                                            }
                                            Accessible.role: Accessible.Button
                                            Accessible.name: "Options for " + favTile.tileTitle
                                            Accessible.focusable: true
                                            Accessible.focused: activeFocus
                                            Accessible.onPressAction: {
                                                var pt = favTile.mapToItem(root, favTile.width - px(6), px(30))
                                                root.openTileContextMenu(modelData, index, pt.x, pt.y, true)
                                            }

                                            Text {
                                                anchors.centerIn: parent
                                                textFormat: Text.PlainText
                                                text: "⋯"
                                                color: favTile.menuActive ? root.slate : root.ink
                                                font.pixelSize: px(12)
                                                font.bold: true
                                                Accessible.ignored: true
                                            }

                                            MouseArea {
                                                id: tileMenuBtnArea
                                                anchors.fill: parent
                                                hoverEnabled: true
                                                cursorShape: Qt.PointingHandCursor
                                                onClicked: function(mouse) {
                                                    mouse.accepted = true
                                                    var pt = favTile.mapToItem(root, favTile.width - px(6), px(30))
                                                    root.openTileContextMenu(modelData, index, pt.x, pt.y, false)
                                                }
                                            }
                                            Rectangle { visible: tileMenuBtn.activeFocus; anchors.fill: parent; radius: tileMenuBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                        }

                                        Rectangle { visible: favTile.activeFocus; anchors.fill: parent; radius: favTile.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                    }
                                }

                                // Last "+" tile to add a favorite
                                Rectangle {
                                    id: addFavTile
                                    width: px(108)
                                    height: px(116)
                                    radius: px(12)
                                    color: (addTileArea.containsMouse || activeFocus) ? root.card : "transparent"
                                    border.color: addTileArea.containsMouse ? root.line : "transparent"
                                    activeFocusOnTab: true
                                    onActiveFocusChanged: if (activeFocus) root.ensureVerticalVisible(favoritesScroll, favCol, addFavTile)
                                    Keys.onReturnPressed: function(event) { root.openAddFavoriteDialog(); event.accepted = true }
                                    Keys.onEnterPressed: function(event) { root.openAddFavoriteDialog(); event.accepted = true }
                                    Keys.onSpacePressed: function(event) { root.openAddFavoriteDialog(); event.accepted = true }
                                    Accessible.role: Accessible.Button
                                    Accessible.name: "Add favorite"
                                    Accessible.focusable: true
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: root.openAddFavoriteDialog()

                                    ColumnLayout {
                                        anchors.horizontalCenter: parent.horizontalCenter
                                        anchors.top: parent.top
                                        anchors.topMargin: px(12)
                                        width: parent.width - px(12)
                                        spacing: px(8)

                                        Rectangle {
                                            Layout.alignment: Qt.AlignHCenter
                                            width: px(64); height: px(64); radius: px(14)
                                            color: root.card
                                            border.color: addTileArea.containsMouse ? root.brass : root.line
                                            Accessible.ignored: true
                                            Text {
                                                anchors.centerIn: parent
                                                textFormat: Text.PlainText
                                                text: "+"
                                                color: addTileArea.containsMouse ? root.brass : root.dim
                                                font.pixelSize: px(28)
                                                Accessible.ignored: true
                                            }
                                        }

                                        Text {
                                            Layout.fillWidth: true
                                            textFormat: Text.PlainText
                                            text: "Add"
                                            color: root.dim
                                            font.pixelSize: px(13)
                                            horizontalAlignment: Text.AlignHCenter
                                            elide: Text.ElideRight
                                            maximumLineCount: 1
                                            Accessible.ignored: true
                                        }
                                    }

                                    MouseArea {
                                        id: addTileArea
                                        anchors.fill: parent
                                        hoverEnabled: true
                                        cursorShape: Qt.PointingHandCursor
                                        onClicked: root.openAddFavoriteDialog()
                                    }
                                    Rectangle { visible: addFavTile.activeFocus; anchors.fill: parent; radius: addFavTile.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                }
                            }
                        }
                    }

                    // H. The Map tab (⋯ → Map, the map button, a place page's "Show on map")
                    Rectangle {
                        id: mapArea
                        objectName: "lnsb.map"
                        visible: root.activeTabIsMap
                        anchors.fill: parent
                        color: root.slate
                        Loader {
                            id: mapLoader
                            objectName: "lnsb.map.screen"
                            anchors.fill: parent
                            visible: root.mapCore === "ok"
                            onLoaded: Qt.callLater(root.giveMapPending)
                        }
                        Connections {
                            target: mapLoader.item
                            ignoreUnknownSignals: true
                            function onPageWanted(url) { root.openFromMap(url) }
                        }
                        Text {
                            objectName: "lnsb.map.line"
                            visible: root.mapCore !== "ok"
                            anchors.centerIn: parent
                            width: Math.min(parent.width - px(48), px(500))
                            horizontalAlignment: Text.AlignHCenter
                            wrapMode: Text.WordWrap
                            textFormat: Text.PlainText
                            text: root.mapCore === "checking" || root.mapCore === "" ? "Opening the map…" : Logic.mapCoreLine(root.mapCore)
                            color: root.dim
                            font.pixelSize: px(14)
                            Accessible.role: Accessible.AlertMessage
                            Accessible.name: text
                        }
                    }

                    // G. Dedicated History Page (opened from ⋯ → History or ⌘Y, shown in current tab)
                    Flickable {
                        id: historyScroll
                        visible: root.activeTabIsHistory
                        Accessible.role: Accessible.Pane
                        Accessible.name: "History"
                        anchors.fill: parent
                        anchors.leftMargin: px(28)
                        anchors.rightMargin: px(28)
                        anchors.topMargin: px(24)
                        anchors.bottomMargin: px(24)
                        contentWidth: width
                        contentHeight: historyPageCol.implicitHeight + px(24)
                        clip: true
                        Keys.onPressed: function(event) {
                            if (event.key === Qt.Key_Up) { root.scrollFlickableByAction(historyScroll, "lineUp"); event.accepted = true }
                            else if (event.key === Qt.Key_Down) { root.scrollFlickableByAction(historyScroll, "lineDown"); event.accepted = true }
                            else if (event.key === Qt.Key_PageUp) { root.scrollFlickableByAction(historyScroll, "pageUp"); event.accepted = true }
                            else if (event.key === Qt.Key_PageDown) { root.scrollFlickableByAction(historyScroll, "pageDown"); event.accepted = true }
                            else if (event.key === Qt.Key_Home) { root.scrollFlickableByAction(historyScroll, "home"); event.accepted = true }
                            else if (event.key === Qt.Key_End) { root.scrollFlickableByAction(historyScroll, "end"); event.accepted = true }
                            else if (event.key === Qt.Key_Space) { root.scrollFlickableByAction(historyScroll, (event.modifiers & Qt.ShiftModifier) ? "pageUp" : "pageDown"); event.accepted = true }
                        }

                        ScrollBar.vertical: ScrollBar {
                            policy: ScrollBar.AsNeeded
                        }

                        ColumnLayout {
                            id: historyPageCol
                            width: Math.min(parent.width, px(920))
                            spacing: px(16)

                            // Header row: "History" + "Clear history" with confirm step
                            RowLayout {
                                Layout.fillWidth: true
                                spacing: px(12)

                                Text {
                                    textFormat: Text.PlainText
                                    text: "History"
                                    color: root.ink
                                    font.pixelSize: px(22)
                                    font.bold: true
                                    Accessible.role: Accessible.Heading
                                    Accessible.name: "History"
                                    Accessible.description: "Heading level 1"
                                }

                                Item { Layout.fillWidth: true }

                                Rectangle {
                                    id: clearHistBtn
                                    visible: root.browsingHistory.length > 0 && !root.historyClearConfirm
                                    implicitWidth: clearHistBtnTxt.implicitWidth + px(20)
                                    Layout.preferredWidth: implicitWidth; Layout.preferredHeight: px(32)
                                    height: px(32); radius: px(7)
                                    color: root.raised; border.color: root.line
                                    activeFocusOnTab: true
                                    Keys.onReturnPressed: function(event) { root.historyClearConfirm = true; event.accepted = true }
                                    Keys.onEnterPressed: function(event) { root.historyClearConfirm = true; event.accepted = true }
                                    Keys.onSpacePressed: function(event) { root.historyClearConfirm = true; event.accepted = true }
                                    Accessible.role: Accessible.Button
                                    Accessible.name: "Clear history"
                                    Accessible.focusable: root.activeTabIsHistory && visible
                                    Accessible.focused: activeFocus
                                    Accessible.onPressAction: root.historyClearConfirm = true
                                    Text {
                                        id: clearHistBtnTxt
                                        anchors.centerIn: parent
                                        textFormat: Text.PlainText
                                        text: "Clear history"
                                        color: root.ink
                                        font.pixelSize: px(13)
                                        Accessible.ignored: true
                                    }
                                    MouseArea {
                                        anchors.fill: parent
                                        cursorShape: Qt.PointingHandCursor
                                        onClicked: root.historyClearConfirm = true
                                    }
                                    Rectangle { visible: clearHistBtn.activeFocus; anchors.fill: parent; radius: clearHistBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                }

                                RowLayout {
                                    visible: root.historyClearConfirm
                                    spacing: px(8)

                                    Text {
                                        textFormat: Text.PlainText
                                        text: "Clear all history? This also forgets saved older versions, cached site files, and avatars of sites that aren't Favorites. Open tabs keep their Back/Forward lists."
                                        color: root.dim
                                        font.pixelSize: px(13)
                                        wrapMode: Text.WordWrap
                                        Layout.maximumWidth: root.px(420)
                                        Accessible.role: Accessible.AlertMessage
                                        Accessible.name: text
                                    }
                                    Rectangle {
                                        id: confirmClrBtn
                                        implicitWidth: confirmClrTxt.implicitWidth + px(18)
                                        Layout.preferredWidth: implicitWidth; Layout.preferredHeight: px(30)
                                        height: px(30); radius: px(7)
                                        color: root.alarm
                                        activeFocusOnTab: true
                                        Keys.onReturnPressed: function(event) { root.clearBrowsingHistory(); event.accepted = true }
                                        Keys.onEnterPressed: function(event) { root.clearBrowsingHistory(); event.accepted = true }
                                        Keys.onSpacePressed: function(event) { root.clearBrowsingHistory(); event.accepted = true }
                                        Accessible.role: Accessible.Button
                                        Accessible.name: "Confirm clear history"
                                        Accessible.focusable: root.activeTabIsHistory && root.historyClearConfirm
                                        Accessible.focused: activeFocus
                                        Accessible.onPressAction: root.clearBrowsingHistory()
                                        Text {
                                            id: confirmClrTxt
                                            anchors.centerIn: parent
                                            textFormat: Text.PlainText
                                            text: "Confirm clear"
                                            color: "#ffffff"
                                            font.pixelSize: px(12)
                                            font.bold: true
                                            Accessible.ignored: true
                                        }
                                        MouseArea {
                                            anchors.fill: parent
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: root.clearBrowsingHistory()
                                        }
                                        Rectangle { visible: confirmClrBtn.activeFocus; anchors.fill: parent; radius: confirmClrBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                    }
                                    Rectangle {
                                        id: cancelClrBtn
                                        implicitWidth: cancelClrTxt.implicitWidth + px(16)
                                        Layout.preferredWidth: implicitWidth; Layout.preferredHeight: px(30)
                                        height: px(30); radius: px(7)
                                        color: root.raised; border.color: root.line
                                        activeFocusOnTab: true
                                        Keys.onReturnPressed: function(event) { root.historyClearConfirm = false; event.accepted = true }
                                        Keys.onEnterPressed: function(event) { root.historyClearConfirm = false; event.accepted = true }
                                        Keys.onSpacePressed: function(event) { root.historyClearConfirm = false; event.accepted = true }
                                        Accessible.role: Accessible.Button
                                        Accessible.name: "Cancel clearing history"
                                        Accessible.focusable: root.activeTabIsHistory && root.historyClearConfirm
                                        Accessible.focused: activeFocus
                                        Accessible.onPressAction: root.historyClearConfirm = false
                                        Text {
                                            id: cancelClrTxt
                                            anchors.centerIn: parent
                                            textFormat: Text.PlainText
                                            text: "Cancel"
                                            color: root.ink
                                            font.pixelSize: px(12)
                                            Accessible.ignored: true
                                        }
                                        MouseArea {
                                            anchors.fill: parent
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: root.historyClearConfirm = false
                                        }
                                        Rectangle { visible: cancelClrBtn.activeFocus; anchors.fill: parent; radius: cancelClrBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                    }
                                }
                            }

                            // Search field on top
                            Rectangle {
                                Layout.fillWidth: true
                                Layout.maximumWidth: px(460)
                                Layout.preferredHeight: px(36)
                                height: px(36); radius: px(8)
                                color: root.card
                                border.width: histSearchInput.activeFocus ? 2 : 1
                                border.color: histSearchInput.activeFocus ? root.focusRing : root.line

                                RowLayout {
                                    anchors.fill: parent
                                    anchors.leftMargin: px(10)
                                    anchors.rightMargin: px(6)
                                    spacing: px(6)

                                    TextInput {
                                        id: histSearchInput
                                        Layout.fillWidth: true
                                        verticalAlignment: TextInput.AlignVCenter
                                        color: root.ink
                                        font.pixelSize: px(13)
                                        selectByMouse: true
                                        activeFocusOnTab: true
                                        text: root.historySearchQuery
                                        onTextEdited: root.historySearchQuery = text
                                        Accessible.role: Accessible.EditableText
                                        Accessible.searchEdit: true
                                        Accessible.name: "Search history"
                                        Accessible.editable: true
                                        Accessible.focusable: root.activeTabIsHistory
                                        Accessible.focused: activeFocus

                                        Text {
                                            anchors.verticalCenter: parent.verticalCenter
                                            visible: histSearchInput.text.length === 0
                                            textFormat: Text.PlainText
                                            text: "Search history..."
                                            color: root.dim
                                            font.pixelSize: px(13)
                                            Accessible.ignored: true
                                        }
                                    }

                                    Rectangle {
                                        id: clearHistSearchBtn
                                        visible: root.historySearchQuery.length > 0
                                        Layout.preferredWidth: px(22); Layout.preferredHeight: px(22)
                                        width: px(22); height: px(22); radius: px(5)
                                        color: root.raised
                                        activeFocusOnTab: true
                                        Keys.onReturnPressed: function(event) { root.historySearchQuery = ""; event.accepted = true }
                                        Keys.onEnterPressed: function(event) { root.historySearchQuery = ""; event.accepted = true }
                                        Keys.onSpacePressed: function(event) { root.historySearchQuery = ""; event.accepted = true }
                                        Accessible.role: Accessible.Button
                                        Accessible.name: "Clear history search"
                                        Accessible.focusable: root.activeTabIsHistory && visible
                                        Accessible.focused: activeFocus
                                        Accessible.onPressAction: root.historySearchQuery = ""
                                        Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "×"; color: root.dim; font.pixelSize: px(13); Accessible.ignored: true }
                                        MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.historySearchQuery = "" }
                                        Rectangle { visible: clearHistSearchBtn.activeFocus; anchors.fill: parent; radius: clearHistSearchBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                    }
                                }
                            }

                            // Empty state
                            Text {
                                visible: root.historyGroups.length === 0
                                textFormat: Text.PlainText
                                text: root.browsingHistory.length === 0
                                    ? "No browsing history yet."
                                    : "No history entries match your search."
                                color: root.dim
                                font.pixelSize: px(14)
                                Layout.topMargin: px(8)
                                Accessible.role: Accessible.StaticText
                                Accessible.name: text
                            }

                            // Day-grouped history list
                            Repeater {
                                model: root.historyGroups
                                delegate: ColumnLayout {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    spacing: px(8)

                                    Text {
                                        textFormat: Text.PlainText
                                        text: modelData.label
                                        color: root.dim
                                        font.pixelSize: px(13)
                                        font.bold: true
                                        Layout.topMargin: px(4)
                                        Accessible.role: Accessible.Heading
                                        Accessible.name: modelData.label
                                        Accessible.description: "Heading level 2"
                                    }

                                    Rectangle {
                                        Layout.fillWidth: true
                                        implicitHeight: groupRowsCol.implicitHeight
                                        Layout.preferredHeight: groupRowsCol.implicitHeight
                                        radius: px(10)
                                        color: root.card
                                        border.color: root.line
                                        clip: true
                                        Accessible.role: Accessible.List
                                        Accessible.name: modelData.label

                                        ColumnLayout {
                                            id: groupRowsCol
                                            width: parent.width
                                            spacing: 0

                                            Repeater {
                                                model: modelData.items
                                                delegate: Rectangle {
                                                    id: histRow
                                                    required property var modelData
                                                    required property int index
                                                    readonly property string rowAvatarUrl: root.avatarUrlFor(modelData.name || modelData.url)
                                                    Layout.fillWidth: true
                                                    Layout.preferredHeight: px(42)
                                                    height: px(42)
                                                    color: (histRowArea.containsMouse || histDelArea.containsMouse || histRow.activeFocus) ? root.raised : "transparent"
                                                    activeFocusOnTab: true
                                                    onActiveFocusChanged: if (activeFocus) root.ensureVerticalVisible(historyScroll, historyPageCol, histRow)
                                                    Keys.onReturnPressed: function(event) { root.navigateInActiveTab(modelData.url, true); event.accepted = true }
                                                    Keys.onEnterPressed: function(event) { root.navigateInActiveTab(modelData.url, true); event.accepted = true }
                                                    Keys.onSpacePressed: function(event) { root.navigateInActiveTab(modelData.url, true); event.accepted = true }
                                                    Accessible.role: Accessible.Link
                                                    Accessible.name: (modelData.title || modelData.url) + (modelData.timeLabel ? (", " + modelData.timeLabel) : "")
                                                    Accessible.description: modelData.url
                                                    Accessible.focusable: true
                                                    Accessible.focused: activeFocus
                                                    Accessible.onPressAction: root.navigateInActiveTab(modelData.url, true)

                                                    Rectangle {
                                                        visible: index > 0
                                                        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                                                        height: 1; color: root.line; opacity: 0.6
                                                        Accessible.ignored: true
                                                    }

                                                    MouseArea {
                                                        id: histRowArea
                                                        anchors.fill: parent
                                                        hoverEnabled: true
                                                        cursorShape: Qt.PointingHandCursor
                                                        onClicked: root.navigateInActiveTab(modelData.url, true)
                                                    }

                                                    RowLayout {
                                                        anchors.fill: parent
                                                        anchors.leftMargin: px(12)
                                                        anchors.rightMargin: px(10)
                                                        spacing: px(10)

                                                        // Site icon (avatar or colored letter)
                                                        Rectangle {
                                                            Layout.preferredWidth: px(22); Layout.preferredHeight: px(22)
                                                            width: px(22); height: px(22); radius: px(6)
                                                            color: histRowAvatarImg.visible ? root.slate : Logic.siteColorForName(modelData.name || modelData.url)
                                                            clip: true
                                                            Accessible.ignored: true

                                                            Loader {
                                                                id: histRowAvatarImg
                                                                anchors.fill: parent
                                                                property string rawAvatarUrl: histRow.rowAvatarUrl
                                                                property string resolvedSource: ""
                                                                property int reqGen: 0
                                                                property bool alive: true
                                                                property bool readyInit: false
                                                                function releaseSource() {
                                                                    var prev = resolvedSource
                                                                    resolvedSource = ""
                                                                    if (prev !== "") root.releaseRasterImage(prev)
                                                                }
                                                                function refreshSource() {
                                                                    reqGen += 1
                                                                    var gen = reqGen
                                                                    releaseSource()
                                                                    if (rawAvatarUrl === "") return
                                                                    root.resolveRasterImage(rawAvatarUrl, function(res) {
                                                                        if (!alive || gen !== reqGen) {
                                                                            if (res && res.ok && res.source) root.releaseRasterImage(res.source)
                                                                            return
                                                                        }
                                                                        if (res && res.ok && res.source) resolvedSource = res.source
                                                                    })
                                                                }
                                                                onRawAvatarUrlChanged: if (readyInit) refreshSource()
                                                                Component.onCompleted: { readyInit = true; refreshSource() }
                                                                Component.onDestruction: { alive = false; reqGen += 1; releaseSource() }
                                                                active: resolvedSource !== ""
                                                                visible: active && item !== null && item.status === Image.Ready
                                                                sourceComponent: Image {
                                                                    source: histRowAvatarImg.resolvedSource
                                                                    fillMode: Image.PreserveAspectCrop
                                                                    asynchronous: true
                                                                    sourceSize.width: 64
                                                                    sourceSize.height: 64
                                                                    Accessible.ignored: true
                                                                    onStatusChanged: if (status === Image.Error) histRowAvatarImg.releaseSource()
                                                                }
                                                            }

                                                            Text {
                                                                anchors.centerIn: parent
                                                                visible: !histRowAvatarImg.visible
                                                                textFormat: Text.PlainText
                                                                text: Logic.siteInitial(modelData.title, modelData.name, modelData.url)
                                                                color: "#ffffff"
                                                                font.pixelSize: px(12)
                                                                font.bold: true
                                                                Accessible.ignored: true
                                                            }
                                                        }

                                                        // Title
                                                        Text {
                                                            textFormat: Text.PlainText
                                                            text: modelData.title || modelData.url
                                                            color: root.ink
                                                            font.pixelSize: px(13)
                                                            elide: Text.ElideRight
                                                            maximumLineCount: 1
                                                            Layout.maximumWidth: px(260)
                                                            Accessible.ignored: true
                                                        }

                                                        // Address in grey, elided in the middle
                                                        Text {
                                                            Layout.fillWidth: true
                                                            textFormat: Text.PlainText
                                                            text: modelData.url
                                                            color: root.dim
                                                            font.family: root.mono
                                                            font.pixelSize: px(12)
                                                            elide: Text.ElideMiddle
                                                            maximumLineCount: 1
                                                            Accessible.ignored: true
                                                        }

                                                        // Visit time on right
                                                        Text {
                                                            visible: (modelData.timeLabel || "").length > 0
                                                            textFormat: Text.PlainText
                                                            text: modelData.timeLabel || ""
                                                            color: root.dim
                                                            font.family: root.mono
                                                            font.pixelSize: px(12)
                                                            Accessible.ignored: true
                                                        }

                                                        // Small × removes that single entry (visible on hover or keyboard focus)
                                                        Rectangle {
                                                            id: histDelBtn
                                                            Layout.preferredWidth: px(24); Layout.preferredHeight: px(24)
                                                            width: px(24); height: px(24); radius: px(5)
                                                            color: (histDelArea.containsMouse || histDelBtn.activeFocus) ? root.card : "transparent"
                                                            opacity: (histRowArea.containsMouse || histDelArea.containsMouse || histRow.activeFocus || histDelBtn.activeFocus) ? 1.0 : 0.0
                                                            activeFocusOnTab: true
                                                            onActiveFocusChanged: if (activeFocus) root.ensureVerticalVisible(historyScroll, historyPageCol, histRow)
                                                            Keys.onReturnPressed: function(event) { root.removeHistoryEntry(modelData.url); root.focusPageLater(); event.accepted = true }
                                                            Keys.onEnterPressed: function(event) { root.removeHistoryEntry(modelData.url); root.focusPageLater(); event.accepted = true }
                                                            Keys.onSpacePressed: function(event) { root.removeHistoryEntry(modelData.url); root.focusPageLater(); event.accepted = true }
                                                            Accessible.role: Accessible.Button
                                                            Accessible.name: "Remove " + (modelData.title || modelData.url) + " from history"
                                                            Accessible.focusable: true
                                                            Accessible.focused: activeFocus
                                                            Accessible.onPressAction: { root.removeHistoryEntry(modelData.url); root.focusPageLater() }
                                                            Text {
                                                                anchors.centerIn: parent
                                                                textFormat: Text.PlainText
                                                                text: "×"
                                                                color: root.dim
                                                                font.pixelSize: px(15)
                                                                Accessible.ignored: true
                                                            }
                                                            MouseArea {
                                                                id: histDelArea
                                                                anchors.fill: parent
                                                                hoverEnabled: true
                                                                cursorShape: Qt.PointingHandCursor
                                                                onClicked: function(mouse) {
                                                                    mouse.accepted = true
                                                                    root.removeHistoryEntry(modelData.url)
                                                                }
                                                            }
                                                            Rectangle { visible: histDelBtn.activeFocus; anchors.fill: parent; radius: histDelBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                                        }
                                                    }

                                                    Rectangle { visible: histRow.activeFocus; anchors.fill: parent; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // 2px focus ring when Favorites or History itself has keyboard focus
                    // (after Escape from the address bar or when a dialog/menu closes)
                    Rectangle {
                        visible: favoritesScroll.activeFocus || historyScroll.activeFocus
                        anchors.fill: favoritesScroll.activeFocus ? favoritesScroll : historyScroll
                        anchors.margins: -px(6)
                        radius: px(8)
                        color: "transparent"
                        border.width: 2
                        border.color: root.focusRing
                        z: 50
                        Accessible.ignored: true
                    }

                    // the Play button's "Opening…" never stays: the address reload ends in the player, a card or an error
                    Timer { id: gamePlayOpeningTimer; interval: 20000; onTriggered: root.gamePlayOpening = false }
                    // A game opened as a page, in the built-in game player over the page area (loaded only while open).
                    Loader {
                        id: gameTestLoader
                        objectName: "lnsGameTestLoader"
                        anchors.fill: parent
                        z: 60
                        active: root.gameTestOpen
                        visible: !root.gameOffTab // kept behind another tab: hidden (and so not stepping), paused
                        source: "game/GamePlayer.qml"
                        onLoaded: {
                            var gp = root.gamePage
                            if (root.gameTestRoute === "page" && gp) { // a game opened as a page
                                item.title = gp.title
                                item.displayTitle = gp.displayTitle || "" // the title screen's name (the site's # title)
                                // the Finisher claim: the pinned root list and name; Basecamp hands at most
                                // INTENT_MAX_STRING_CHARS of one string to another app, under the spec's 256 KiB
                                item.gameRoot = gp.root || ""
                                item.gameName = gp.name || ""
                                item.browserVersion = root.browserVersion
                                item.claimMaxBytes = Math.min(item.claimMaxBytes, Logic.INTENT_MAX_STRING_CHARS)
                                if (gp.split) { item.levelLoader = gp.loader; item.artLoader = gp.artLoader; item.artBytes = gp.bytes }
                                else item.packBytes = gp.bytes
                            }
                            item.lookMemory = root.gameLooks
                            item.soundMode = root.gameSoundMode
                            item.soundCall = root.callGameAudio
                            item.forceActiveFocus()
                            root.gameTitleFromPlayer(item) // a game loaded at once (later: onLoadedChanged)
                        }
                    }
                    // Esc closes an open panel first (Settings, Downloads, Publish, a popup), then the game
                    Binding { target: gameTestLoader.item; property: "escapeYields"; value: root.escapeClosesPanel; when: gameTestLoader.item !== null }
                    Connections {
                        target: gameTestLoader.item
                        ignoreUnknownSignals: true
                        function onCloseRequested() {
                            var then = root.pendingGameLeave
                            root.pendingGameLeave = null
                            root.closeGameTest()
                            if (typeof then === "function") then() // LEAVE after Back, a tab's x, ...: that goes on now
                        }
                        function onLeaveCancelled() { root.pendingGameLeave = null }
                        function onSoundPicked(mode) { root.gameSoundMode = mode }
                        function onLoadedChanged() { root.gameTitleFromPlayer(gameTestLoader.item) }
                        // a won run's Finisher claim: hand it to the app that provides lez.game.finish (Logos Pioneers)
                        function onClaimRequested(serial, replay) { root.claimGameFinish(gameTestLoader.item, serial, replay) }
                        // remember the character picked in this game (cosmetic; core browser_state game_look)
                        function onLookPicked(key, look) {
                            var list = []
                            for (var i = 0; i < root.gameLooks.length; i++) if (root.gameLooks[i].key !== key) list.push(root.gameLooks[i])
                            list.push({ key: key, look: look })
                            root.gameLooks = list.slice(-32)
                            callCore("lns_browser_core", "browser_state_set", [JSON.stringify({ game_look: { key: key, look: look } })], function() {}, function() {}, 5000)
                        }
                    }
                }

                // Right Docked Drawer: Verified Site Inspector
                Rectangle {
                    visible: root.verifiedDrawerOpen && root.activeTabHasSite
                    Layout.preferredWidth: px(300)
                    Layout.fillHeight: true
                    color: root.card; border.color: root.line
                    Accessible.role: Accessible.Pane
                    Accessible.name: "Verified Site Inspector"

                    ColumnLayout {
                        anchors.fill: parent; anchors.margins: px(10); spacing: px(8)
                        RowLayout {
                            Layout.fillWidth: true
                            Text { textFormat: Text.PlainText; text: "Verified Site Inspector"; color: root.ink; font.bold: true; font.pixelSize: px(12); Layout.fillWidth: true; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }
                            Rectangle {
                                id: closeVerBtn
                                width: px(20); height: px(20); radius: px(4); color: root.raised
                                activeFocusOnTab: true
                                Keys.onReturnPressed: function(event) { root.verifiedDrawerOpen = false; if (verBadge && verBadge.visible) verBadge.forceActiveFocus(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.verifiedDrawerOpen = false; if (verBadge && verBadge.visible) verBadge.forceActiveFocus(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.verifiedDrawerOpen = false; if (verBadge && verBadge.visible) verBadge.forceActiveFocus(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Close Verified Site Inspector"
                                Accessible.focusable: root.verifiedDrawerOpen && root.activeTabHasSite
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.verifiedDrawerOpen = false
                                Text { anchors.centerIn: parent; textFormat: Text.PlainText; text: "✕"; color: root.dim; font.pixelSize: px(10); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.verifiedDrawerOpen = false }
                                Rectangle { visible: closeVerBtn.activeFocus; anchors.fill: parent; radius: closeVerBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }

                        Flickable {
                            Layout.fillWidth: true; Layout.fillHeight: true
                            contentWidth: width; contentHeight: verCol.implicitHeight; clip: true

                            ColumnLayout {
                                id: verCol
                                width: parent.width; spacing: px(8)

                                Text {
                                    Layout.fillWidth: true; wrapMode: Text.WordWrap
                                    textFormat: Text.PlainText
                                    color: root.activeBadge.verified ? root.good : (root.activeBadge.stale ? root.brass : root.dim)
                                    font.bold: true; font.pixelSize: px(12)
                                    text: root.activeBadge.verified
                                        ? (root.activeBadge.lezChunk
                                            ? "✓ Verified on LEZ (lez-chunk)"
                                            : "✓ Verified against LNS record SHA-256 commitment")
                                        : (root.activeBadge.stale
                                            ? "Showing older version (verified against this name's previous record; current record is still loading or unavailable)"
                                            : "Unverified (no verified SHA-256 commitment loaded)")
                                    Accessible.role: root.activeBadge.verified ? Accessible.StaticText : Accessible.AlertMessage
                                    Accessible.name: text
                                }
                                // 0.4.11: how the files of this page were fetched (private route or direct).
                                Text {
                                    id: fetchRouteLine
                                    visible: root.activeFetchRoute.visible
                                    Layout.fillWidth: true; wrapMode: Text.WordWrap
                                    textFormat: Text.PlainText
                                    color: root.ink
                                    font.bold: true; font.pixelSize: px(12)
                                    text: root.activeFetchRoute.text
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text + (root.activeFetchRoute.detail ? (". " + root.activeFetchRoute.detail) : "")
                                }
                                Text {
                                    visible: root.activeFetchRoute.visible && root.activeFetchRoute.detail.length > 0
                                    Layout.fillWidth: true; wrapMode: Text.WordWrap
                                    textFormat: Text.PlainText
                                    color: root.ink; font.pixelSize: px(11)
                                    text: root.activeFetchRoute.detail
                                    Accessible.ignored: true
                                }
                                Text {
                                    Layout.fillWidth: true; wrapMode: Text.WrapAnywhere
                                    textFormat: Text.PlainText
                                    color: root.ink; font.family: root.mono; font.pixelSize: px(10)
                                    text: "Renderer: LNS Static Profile v1 (Qt Quick)\n"
                                        + "Site:     " + (root.activeTab ? root.activeTab.siteBase : "") + "\n"
                                        + "Source:   " + (root.activeBadge.lezChunk ? "LEZ" : (root.activeTab && root.activeTab.mode === "onchain-page" ? "LEZ (on-chain)" : (root.activeTab && root.activeTab.source ? root.activeTab.source : "Logos Storage"))) + "\n"
                                        + "Mode:     " + root.activeTabMode + "\n"
                                        + (root.activeTab && root.activeTab.rootCid ? ("Root CID:\n" + root.activeTab.rootCid + "\n") : "")
                                        + (root.activeTab && root.activeTab.rootSha256 ? ("Root SHA-256:\n" + root.activeTab.rootSha256 + "\n") : "")
                                        + (root.activeTab && root.activeTab.lezChunkInfo ? (Logic.formatLezChunkPageInfo(root.activeTab.lezChunkInfo) + "\n") : "")
                                        + (root.activeTab && root.activeTab.staleVersion && root.activeTab.staleVersion.targetRootCid
                                            ? ("Pending Newer Root CID:\n" + root.activeTab.staleVersion.targetRootCid
                                                + "\nPending Newer Root SHA-256:\n" + root.activeTab.staleVersion.targetRootSha256)
                                            : "")
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }
                                Text { textFormat: Text.PlainText; text: "Security Policy"; color: root.dim; font.bold: true; font.pixelSize: px(11); Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 3" }
                                Text {
                                    Layout.fillWidth: true; wrapMode: Text.WordWrap
                                    textFormat: Text.PlainText
                                    color: root.dim; font.family: root.mono; font.pixelSize: px(10)
                                    text: "Zero JavaScript · Zero web engine · Zero external subresources · Verified site-local CSS/images/fonts only · Click-to-confirm https:// & downloads"
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }
                                Text {
                                    visible: root.activeTab && root.activeTab.staticDoc
                                    Layout.fillWidth: true; wrapMode: Text.WordWrap
                                    textFormat: Text.PlainText
                                    color: root.dim; font.family: root.mono; font.pixelSize: px(10)
                                    text: (root.activeTab && root.activeTab.staticDoc)
                                        ? ("Stylesheets: " + Logic.toArray(root.activeTab.staticDoc.stylesheets).length
                                            + "  ·  Images: " + Logic.toArray(root.activeTab.staticDoc.images).length
                                            + "  ·  Fonts: " + Logic.toArray(root.activeTab.staticDoc.fonts).length)
                                        : ""
                                    Accessible.role: Accessible.StaticText
                                    Accessible.name: text
                                }
                            }
                        }
                    }
                }
            }

            // 11. Bottom Status Bar
            Rectangle {
                Layout.fillWidth: true
                height: px(26)
                color: root.card
                Accessible.role: Accessible.StatusBar
                Accessible.name: "Browser status"

                Rectangle {
                    anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                    height: 1; color: root.line
                    Accessible.ignored: true
                }

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                    Text {
                        textFormat: Text.PlainText
                        text: root.storageBackend === "basecamp"
                            ? (root.basecampStorageRunning
                                ? ("Logos Storage: Basecamp node online" + (root.basecampPeerId ? (" (" + Logic.shortHash(root.basecampPeerId, 10, 6) + (root.basecampNetwork ? " · " + root.basecampNetwork : "") + ")") : ""))
                                : (root.basecampStorageStarting ? "Logos Storage: Starting Basecamp Storage node..." : "Logos Storage: Basecamp Storage node stopped (Settings to start)"))
                            : root.storageBackend === "http"
                                ? (root.storageInfo && root.storageInfo.online
                                    ? (root.storageInfo.mock
                                        ? ("Logos Storage: Stand-in mock (" + root.storageApiInput + ") — publishing blocked")
                                        : ("Logos Storage: External node online (" + root.storageApiInput + ")"))
                                    : ("Logos Storage: External node unreachable (" + root.storageApiInput + ")"))
                                : root.storageBackend === "checking"
                                    ? "Logos Storage: Checking Basecamp Storage module..."
                                    : "No Logos Storage module installed — On-Chain HTML (≤ 78 KB) works now"
                        color: (root.storageBackend === "basecamp" && root.basecampStorageRunning)
                            || (root.storageBackend === "http" && root.storageInfo && root.storageInfo.online && !root.storageInfo.mock)
                            ? root.good : root.dim
                        font.family: root.mono
                        font.pixelSize: px(10)
                        Accessible.role: Accessible.StaticText
                        Accessible.name: text
                    }
                    Item { Layout.fillWidth: true }
                    Text {
                        textFormat: Text.PlainText
                        objectName: "lnsb.statusBar.profile"
                        text: Logic.statusBarText(root.activeBadge) // "verified" only when the badge says so
                        color: root.dim
                        font.family: root.mono
                        font.pixelSize: px(10)
                        Accessible.role: Accessible.StaticText
                        Accessible.name: text
                    }
                }
            }
        }

        // ── Floating Overlays (Menus, Back/Forward List, Favorite Dialogs) ───

        // Click-outside backdrop to dismiss popups
        MouseArea {
            anchors.fill: parent
            visible: root.menuOpen || root.navDropdownMode !== "" || root.tileMenuTarget !== null
            onClicked: root.closeAllPopups()
        }

        // A. ⋯ Browser Menu Dropdown
        Rectangle {
            visible: root.menuOpen
            anchors.top: parent.top
            anchors.topMargin: px(84)
            anchors.right: parent.right
            anchors.rightMargin: px(10)
            width: px(224)
            implicitHeight: mainMenuCol.implicitHeight + px(12)
            radius: px(10)
            color: root.card
            border.color: root.line
            Accessible.role: Accessible.PopupMenu
            Accessible.name: "Browser menu"

            ColumnLayout {
                id: mainMenuCol
                anchors.left: parent.left; anchors.right: parent.right
                anchors.top: parent.top; anchors.margins: px(6)
                spacing: px(2)

                // Map
                Rectangle {
                    id: menuMapItem
                    objectName: "lnsb.menu.map"
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mMapArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.down: menuHistItem
                    KeyNavigation.up: menuSettingsItem
                    Keys.onReturnPressed: function(event) { root.closeAllPopups(); root.openMapTab(null); event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.closeAllPopups(); root.openMapTab(null); event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.closeAllPopups(); root.openMapTab(null); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Map"
                    Accessible.description: "Logos Map in a tab"
                    Accessible.focusable: root.menuOpen
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { root.closeAllPopups(); root.openMapTab(null) }
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "Map"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                    }
                    MouseArea { id: mMapArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: { root.closeAllPopups(); root.openMapTab(null) } }
                    Rectangle { visible: menuMapItem.activeFocus; anchors.fill: parent; radius: menuMapItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                // History (⌘Y)
                Rectangle {
                    id: menuHistItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mHistArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.down: menuFavItem
                    KeyNavigation.up: menuMapItem
                    Keys.onReturnPressed: function(event) { root.openHistoryPage(); event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.openHistoryPage(); event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.openHistoryPage(); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "History"
                    Accessible.description: "Shortcut Ctrl+Y"
                    Accessible.focusable: root.menuOpen
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: root.openHistoryPage()
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "History"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                        Text { textFormat: Text.PlainText; text: "⌘Y"; color: root.dim; font.family: root.mono; font.pixelSize: px(11); Accessible.ignored: true }
                    }
                    MouseArea { id: mHistArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: root.openHistoryPage() }
                    Rectangle { visible: menuHistItem.activeFocus; anchors.fill: parent; radius: menuHistItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                // Favorites
                Rectangle {
                    id: menuFavItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mFavArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: menuHistItem
                    KeyNavigation.down: menuDlItem
                    Keys.onReturnPressed: function(event) { root.goHome(); event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.goHome(); event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.goHome(); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Favorites"
                    Accessible.focusable: root.menuOpen
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: root.goHome()
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "Favorites"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                    }
                    MouseArea { id: mFavArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: root.goHome() }
                    Rectangle { visible: menuFavItem.activeFocus; anchors.fill: parent; radius: menuFavItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                // Downloads
                Rectangle {
                    id: menuDlItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mDlArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: menuFavItem
                    KeyNavigation.down: menuFindItem
                    Keys.onReturnPressed: function(event) { root.closeAllPopups(); root.downloadsDrawerOpen = !root.downloadsDrawerOpen; root.settingsOpen = false; root.publishOpen = false; event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.closeAllPopups(); root.downloadsDrawerOpen = !root.downloadsDrawerOpen; root.settingsOpen = false; root.publishOpen = false; event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.closeAllPopups(); root.downloadsDrawerOpen = !root.downloadsDrawerOpen; root.settingsOpen = false; root.publishOpen = false; event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Downloads"
                    Accessible.focusable: root.menuOpen
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { root.closeAllPopups(); root.downloadsDrawerOpen = !root.downloadsDrawerOpen; root.settingsOpen = false; root.publishOpen = false }
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "Downloads"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                    }
                    MouseArea {
                        id: mDlArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: { root.closeAllPopups(); root.downloadsDrawerOpen = !root.downloadsDrawerOpen; root.settingsOpen = false; root.publishOpen = false }
                    }
                    Rectangle { visible: menuDlItem.activeFocus; anchors.fill: parent; radius: menuDlItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                Rectangle { Layout.fillWidth: true; Layout.preferredHeight: 1; height: 1; color: root.line; Layout.topMargin: px(3); Layout.bottomMargin: px(3); Accessible.ignored: true }

                // Find (⌘F)
                Rectangle {
                    id: menuFindItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mFindArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: menuDlItem
                    KeyNavigation.down: menuReaderItem.visible ? menuReaderItem : (menuFilesItem.visible ? menuFilesItem : menuPubItem)
                    Keys.onReturnPressed: function(event) { root.closeAllPopups(); root.findOpen = true; Qt.callLater(function() { findInput.forceActiveFocus(); findInput.selectAll() }); event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.closeAllPopups(); root.findOpen = true; Qt.callLater(function() { findInput.forceActiveFocus(); findInput.selectAll() }); event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.closeAllPopups(); root.findOpen = true; Qt.callLater(function() { findInput.forceActiveFocus(); findInput.selectAll() }); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Find in Page"
                    Accessible.description: "Shortcut Ctrl+F"
                    Accessible.focusable: root.menuOpen
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: {
                        root.closeAllPopups()
                        root.findOpen = true
                        Qt.callLater(function() { findInput.forceActiveFocus(); findInput.selectAll() })
                    }
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "Find in Page"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                        Text { textFormat: Text.PlainText; text: "⌘F"; color: root.dim; font.family: root.mono; font.pixelSize: px(11); Accessible.ignored: true }
                    }
                    MouseArea {
                        id: mFindArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: {
                            root.closeAllPopups()
                            root.findOpen = true
                            Qt.callLater(function() { findInput.forceActiveFocus(); findInput.selectAll() })
                        }
                    }
                    Rectangle { visible: menuFindItem.activeFocus; anchors.fill: parent; radius: menuFindItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                // Reading View (⇧⌘R)
                Rectangle {
                    id: menuReaderItem
                    visible: root.activeTabCanRead
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mReaderArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: menuFindItem
                    KeyNavigation.down: menuFilesItem.visible ? menuFilesItem : menuPubItem
                    Keys.onReturnPressed: function(event) { root.toggleReadingMode(); event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.toggleReadingMode(); event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.toggleReadingMode(); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.checkable: true
                    Accessible.checked: root.activeTabReadingMode
                    Accessible.name: root.activeTabReadingMode ? "Exit Reading View" : "Reading View"
                    Accessible.description: "Shortcut Ctrl+Shift+R"
                    Accessible.focusable: root.menuOpen && visible
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: root.toggleReadingMode()
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: root.activeTabReadingMode ? "Exit Reading View" : "Reading View"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                        Text { textFormat: Text.PlainText; text: "⇧⌘R"; color: root.dim; font.family: root.mono; font.pixelSize: px(11); Accessible.ignored: true }
                    }
                    MouseArea {
                        id: mReaderArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: root.toggleReadingMode()
                    }
                    Rectangle { visible: menuReaderItem.activeFocus; anchors.fill: parent; radius: menuReaderItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                // Site Files (when current site has a file list)
                Rectangle {
                    id: menuFilesItem
                    visible: root.activeTabFiles.length > 0
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mFilesArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: menuReaderItem.visible ? menuReaderItem : menuFindItem
                    KeyNavigation.down: menuPubItem
                    Keys.onReturnPressed: function(event) { root.closeAllPopups(); root.filesDrawerOpen = !root.filesDrawerOpen; event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.closeAllPopups(); root.filesDrawerOpen = !root.filesDrawerOpen; event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.closeAllPopups(); root.filesDrawerOpen = !root.filesDrawerOpen; event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Site Files (" + root.activeTabFiles.length + ")"
                    Accessible.focusable: root.menuOpen && visible
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { root.closeAllPopups(); root.filesDrawerOpen = !root.filesDrawerOpen }
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "Site Files"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                        Text { textFormat: Text.PlainText; text: String(root.activeTabFiles.length); color: root.dim; font.family: root.mono; font.pixelSize: px(11); Accessible.ignored: true }
                    }
                    MouseArea {
                        id: mFilesArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: { root.closeAllPopups(); root.filesDrawerOpen = !root.filesDrawerOpen }
                    }
                    Rectangle { visible: menuFilesItem.activeFocus; anchors.fill: parent; radius: menuFilesItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                Rectangle { Layout.fillWidth: true; Layout.preferredHeight: 1; height: 1; color: root.line; Layout.topMargin: px(3); Layout.bottomMargin: px(3); Accessible.ignored: true }

                // Publish
                Rectangle {
                    id: menuPubItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mPubArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: menuFilesItem.visible ? menuFilesItem : (menuReaderItem.visible ? menuReaderItem : menuFindItem)
                    KeyNavigation.down: menuSettingsItem
                    Keys.onReturnPressed: function(event) { root.closeAllPopups(); root.publishOpen = !root.publishOpen; root.settingsOpen = false; root.downloadsDrawerOpen = false; event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.closeAllPopups(); root.publishOpen = !root.publishOpen; root.settingsOpen = false; root.downloadsDrawerOpen = false; event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.closeAllPopups(); root.publishOpen = !root.publishOpen; root.settingsOpen = false; root.downloadsDrawerOpen = false; event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Publish Site"
                    Accessible.focusable: root.menuOpen
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { root.closeAllPopups(); root.publishOpen = !root.publishOpen; root.settingsOpen = false; root.downloadsDrawerOpen = false }
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "Publish Site"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                    }
                    MouseArea {
                        id: mPubArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: { root.closeAllPopups(); root.publishOpen = !root.publishOpen; root.settingsOpen = false; root.downloadsDrawerOpen = false }
                    }
                    Rectangle { visible: menuPubItem.activeFocus; anchors.fill: parent; radius: menuPubItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                // Settings
                Rectangle {
                    id: menuSettingsItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(6)
                    color: (mCfgArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: menuPubItem
                    KeyNavigation.down: menuMapItem
                    Keys.onReturnPressed: function(event) { root.closeAllPopups(); root.settingsOpen = !root.settingsOpen; root.publishOpen = false; root.downloadsDrawerOpen = false; if (root.settingsOpen) Qt.callLater(function() { if (peersEdit) peersEdit.forceActiveFocus() }); event.accepted = true }
                    Keys.onEnterPressed: function(event) { root.closeAllPopups(); root.settingsOpen = !root.settingsOpen; root.publishOpen = false; root.downloadsDrawerOpen = false; if (root.settingsOpen) Qt.callLater(function() { if (peersEdit) peersEdit.forceActiveFocus() }); event.accepted = true }
                    Keys.onSpacePressed: function(event) { root.closeAllPopups(); root.settingsOpen = !root.settingsOpen; root.publishOpen = false; root.downloadsDrawerOpen = false; if (root.settingsOpen) Qt.callLater(function() { if (peersEdit) peersEdit.forceActiveFocus() }); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Settings"
                    Accessible.focusable: root.menuOpen
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { root.closeAllPopups(); root.settingsOpen = !root.settingsOpen; root.publishOpen = false; root.downloadsDrawerOpen = false }
                    RowLayout {
                        anchors.fill: parent; anchors.leftMargin: px(10); anchors.rightMargin: px(10)
                        Text { textFormat: Text.PlainText; text: "Settings"; color: root.ink; font.pixelSize: px(13); Layout.fillWidth: true; Accessible.ignored: true }
                    }
                    MouseArea {
                        id: mCfgArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: { root.closeAllPopups(); root.settingsOpen = !root.settingsOpen; root.publishOpen = false; root.downloadsDrawerOpen = false }
                    }
                    Rectangle { visible: menuSettingsItem.activeFocus; anchors.fill: parent; radius: menuSettingsItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }
            }
        }

        // B. Back / Forward Tab History Dropdown (at most 15 entries from current tab's stack)
        Rectangle {
            visible: root.navDropdownMode !== "" && root.navDropdownItems.length > 0
            x: root.navDropdownMode === "forward" ? px(48) : px(10)
            y: px(84)
            width: Math.min(root.width - px(24), px(380))
            height: Math.min(px(420), navDropCol.implicitHeight + px(12))
            radius: px(10)
            color: root.card
            border.color: root.line
            clip: true
            Accessible.role: Accessible.PopupMenu
            Accessible.name: root.navDropdownMode === "forward" ? "Forward history" : "Back history"

            Flickable {
                anchors.fill: parent; anchors.margins: px(6)
                contentWidth: width; contentHeight: navDropCol.implicitHeight
                clip: true

                ColumnLayout {
                    id: navDropCol
                    width: parent.width
                    spacing: px(2)

                    Repeater {
                        id: navDropRepeater
                        model: root.navDropdownItems
                        delegate: Rectangle {
                            id: navEntryRow
                            required property var modelData
                            required property int index
                            readonly property string navAvatarUrl: modelData.isInternal ? "" : root.avatarUrlFor(modelData.name || modelData.url)
                            Layout.fillWidth: true
                            Layout.preferredHeight: px(36)
                            height: px(36); radius: px(6)
                            color: (navEntryArea.containsMouse || activeFocus) ? root.raised : "transparent"
                            activeFocusOnTab: true
                            Keys.onUpPressed: function(event) {
                                var prevIdx = index > 0 ? (index - 1) : (navDropRepeater.count - 1)
                                var prevItem = navDropRepeater.itemAt(prevIdx)
                                if (prevItem) prevItem.forceActiveFocus()
                                event.accepted = true
                            }
                            Keys.onDownPressed: function(event) {
                                var nextIdx = (index + 1) < navDropRepeater.count ? (index + 1) : 0
                                var nextItem = navDropRepeater.itemAt(nextIdx)
                                if (nextItem) nextItem.forceActiveFocus()
                                event.accepted = true
                            }
                            Keys.onReturnPressed: function(event) { root.jumpToTabHistoryIndex(modelData.index); event.accepted = true }
                            Keys.onEnterPressed: function(event) { root.jumpToTabHistoryIndex(modelData.index); event.accepted = true }
                            Keys.onSpacePressed: function(event) { root.jumpToTabHistoryIndex(modelData.index); event.accepted = true }
                            Accessible.role: Accessible.MenuItem
                            Accessible.name: modelData.title || modelData.address
                            Accessible.description: modelData.address || ""
                            Accessible.focusable: true
                            Accessible.focused: activeFocus
                            Accessible.onPressAction: root.jumpToTabHistoryIndex(modelData.index)

                            RowLayout {
                                anchors.fill: parent
                                anchors.leftMargin: px(8); anchors.rightMargin: px(8)
                                spacing: px(8)

                                Rectangle {
                                    Layout.preferredWidth: px(18); Layout.preferredHeight: px(18)
                                    width: px(18); height: px(18); radius: px(5)
                                    color: navAvatarImg.visible ? root.slate : Logic.siteColorForName(modelData.name || modelData.url || modelData.title)
                                    clip: true
                                    Accessible.ignored: true

                                    Loader {
                                        id: navAvatarImg
                                        anchors.fill: parent
                                        property string rawAvatarUrl: navEntryRow.navAvatarUrl
                                        property string resolvedSource: ""
                                        property int reqGen: 0
                                        property bool alive: true
                                        property bool readyInit: false
                                        function releaseSource() {
                                            var prev = resolvedSource
                                            resolvedSource = ""
                                            if (prev !== "") root.releaseRasterImage(prev)
                                        }
                                        function refreshSource() {
                                            reqGen += 1
                                            var gen = reqGen
                                            releaseSource()
                                            if (rawAvatarUrl === "") return
                                            root.resolveRasterImage(rawAvatarUrl, function(res) {
                                                if (!alive || gen !== reqGen) {
                                                    if (res && res.ok && res.source) root.releaseRasterImage(res.source)
                                                    return
                                                }
                                                if (res && res.ok && res.source) resolvedSource = res.source
                                            })
                                        }
                                        onRawAvatarUrlChanged: if (readyInit) refreshSource()
                                        Component.onCompleted: { readyInit = true; refreshSource() }
                                        Component.onDestruction: { alive = false; reqGen += 1; releaseSource() }
                                        active: resolvedSource !== ""
                                        visible: active && item !== null && item.status === Image.Ready
                                        sourceComponent: Image {
                                            source: navAvatarImg.resolvedSource
                                            fillMode: Image.PreserveAspectCrop
                                            asynchronous: true
                                            sourceSize.width: 64
                                            sourceSize.height: 64
                                            Accessible.ignored: true
                                            onStatusChanged: if (status === Image.Error) navAvatarImg.releaseSource()
                                        }
                                    }

                                    Text {
                                        anchors.centerIn: parent
                                        visible: !navAvatarImg.visible
                                        textFormat: Text.PlainText
                                        text: Logic.siteInitial(modelData.title, modelData.name, modelData.url)
                                        color: "#ffffff"
                                        font.pixelSize: px(10)
                                        font.bold: true
                                        Accessible.ignored: true
                                    }
                                }

                                Text {
                                    textFormat: Text.PlainText
                                    text: modelData.title || modelData.address
                                    color: root.ink
                                    font.pixelSize: px(13)
                                    elide: Text.ElideRight
                                    maximumLineCount: 1
                                    Layout.maximumWidth: px(160)
                                    Accessible.ignored: true
                                }

                                Text {
                                    visible: (modelData.address || "").length > 0
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    text: modelData.address || ""
                                    color: root.dim
                                    font.family: root.mono
                                    font.pixelSize: px(11)
                                    elide: Text.ElideMiddle
                                    maximumLineCount: 1
                                    Accessible.ignored: true
                                }
                            }

                            MouseArea {
                                id: navEntryArea
                                anchors.fill: parent
                                hoverEnabled: true
                                cursorShape: Qt.PointingHandCursor
                                onClicked: root.jumpToTabHistoryIndex(modelData.index)
                            }
                            Rectangle { visible: navEntryRow.activeFocus; anchors.fill: parent; radius: navEntryRow.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                        }
                    }
                }
            }
        }

        // C. Favorite Tile Context Menu (Open in new tab, Rename, Remove)
        Rectangle {
            visible: root.tileMenuTarget !== null
            x: root.tileMenuTarget ? Math.max(px(12), Math.min(root.width - px(196), root.tileMenuTarget.x)) : 0
            y: root.tileMenuTarget ? Math.max(px(84), Math.min(root.height - px(136), root.tileMenuTarget.y)) : 0
            width: px(184)
            implicitHeight: tileMenuCol.implicitHeight + px(12)
            radius: px(10)
            color: root.card
            border.color: root.line
            Accessible.role: Accessible.PopupMenu
            Accessible.name: "Favorite options"

            ColumnLayout {
                id: tileMenuCol
                anchors.left: parent.left; anchors.right: parent.right
                anchors.top: parent.top; anchors.margins: px(6)
                spacing: px(2)

                Rectangle {
                    id: tileMenuNewTabItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(32); height: px(32); radius: px(6)
                    color: (tmNewTabArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.down: tileMenuRenItem
                    KeyNavigation.up: tileMenuRmItem
                    Keys.onReturnPressed: function(event) { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; root.closeAllPopups(); if (u) root.openNewTab(u, false); event.accepted = true }
                    Keys.onEnterPressed: function(event) { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; root.closeAllPopups(); if (u) root.openNewTab(u, false); event.accepted = true }
                    Keys.onSpacePressed: function(event) { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; root.closeAllPopups(); if (u) root.openNewTab(u, false); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Open in new tab"
                    Accessible.focusable: root.tileMenuTarget !== null
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; root.closeAllPopups(); if (u) root.openNewTab(u, false) }
                    Text {
                        anchors.verticalCenter: parent.verticalCenter; anchors.left: parent.left; anchors.leftMargin: px(10)
                        textFormat: Text.PlainText; text: "Open in new tab"; color: root.ink; font.pixelSize: px(13)
                        Accessible.ignored: true
                    }
                    MouseArea {
                        id: tmNewTabArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: {
                            var targetUrl = root.tileMenuTarget ? root.tileMenuTarget.url : ""
                            root.closeAllPopups()
                            if (targetUrl) root.openNewTab(targetUrl, false)
                        }
                    }
                    Rectangle { visible: tileMenuNewTabItem.activeFocus; anchors.fill: parent; radius: tileMenuNewTabItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                Rectangle {
                    id: tileMenuRenItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(32); height: px(32); radius: px(6)
                    color: (tmRenArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: tileMenuNewTabItem
                    KeyNavigation.down: tileMenuRmItem
                    Keys.onReturnPressed: function(event) { var target = root.tileMenuTarget; root.openRenameFavoriteDialog(target); event.accepted = true }
                    Keys.onEnterPressed: function(event) { var target = root.tileMenuTarget; root.openRenameFavoriteDialog(target); event.accepted = true }
                    Keys.onSpacePressed: function(event) { var target = root.tileMenuTarget; root.openRenameFavoriteDialog(target); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Rename"
                    Accessible.focusable: root.tileMenuTarget !== null
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { var target = root.tileMenuTarget; root.openRenameFavoriteDialog(target) }
                    Text {
                        anchors.verticalCenter: parent.verticalCenter; anchors.left: parent.left; anchors.leftMargin: px(10)
                        textFormat: Text.PlainText; text: "Rename"; color: root.ink; font.pixelSize: px(13)
                        Accessible.ignored: true
                    }
                    MouseArea {
                        id: tmRenArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: {
                            var target = root.tileMenuTarget
                            root.openRenameFavoriteDialog(target)
                        }
                    }
                    Rectangle { visible: tileMenuRenItem.activeFocus; anchors.fill: parent; radius: tileMenuRenItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }

                Rectangle {
                    id: tileMenuRmItem
                    Layout.fillWidth: true; Layout.preferredHeight: px(32); height: px(32); radius: px(6)
                    color: (tmRmArea.containsMouse || activeFocus) ? root.raised : "transparent"
                    activeFocusOnTab: true
                    KeyNavigation.up: tileMenuRenItem
                    KeyNavigation.down: tileMenuNewTabItem
                    Keys.onReturnPressed: function(event) { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; if (u) root.removeBookmarkUrl(u); event.accepted = true }
                    Keys.onEnterPressed: function(event) { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; if (u) root.removeBookmarkUrl(u); event.accepted = true }
                    Keys.onSpacePressed: function(event) { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; if (u) root.removeBookmarkUrl(u); event.accepted = true }
                    Accessible.role: Accessible.MenuItem
                    Accessible.name: "Remove"
                    Accessible.focusable: root.tileMenuTarget !== null
                    Accessible.focused: activeFocus
                    Accessible.onPressAction: { var u = root.tileMenuTarget ? root.tileMenuTarget.url : ""; if (u) root.removeBookmarkUrl(u) }
                    Text {
                        anchors.verticalCenter: parent.verticalCenter; anchors.left: parent.left; anchors.leftMargin: px(10)
                        textFormat: Text.PlainText; text: "Remove"; color: root.alarm; font.pixelSize: px(13)
                        Accessible.ignored: true
                    }
                    MouseArea {
                        id: tmRmArea; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: {
                            var targetUrl = root.tileMenuTarget ? root.tileMenuTarget.url : ""
                            if (targetUrl) root.removeBookmarkUrl(targetUrl)
                        }
                    }
                    Rectangle { visible: tileMenuRmItem.activeFocus; anchors.fill: parent; radius: tileMenuRmItem.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                }
            }
        }

        // D. Add Favorite Dialog
        Rectangle {
            visible: root.addFavoriteOpen
            anchors.fill: parent
            color: "#80000000"

            MouseArea { anchors.fill: parent; onClicked: root.addFavoriteOpen = false }

            FocusScope {
                id: addFavDialogScope
                anchors.centerIn: parent
                width: Math.min(parent.width - px(48), px(420))
                height: addFavCol.implicitHeight + px(36)
                Accessible.role: Accessible.Dialog
                Accessible.name: "Add Favorite"

                Rectangle {
                    anchors.fill: parent
                    radius: px(12)
                    color: root.card
                    border.color: root.line

                    MouseArea { anchors.fill: parent }

                    ColumnLayout {
                        id: addFavCol
                        anchors.left: parent.left; anchors.right: parent.right
                        anchors.top: parent.top; anchors.margins: px(18)
                        spacing: px(10)

                        Text { textFormat: Text.PlainText; text: "Add Favorite"; color: root.ink; font.pixelSize: px(16); font.bold: true; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }

                        Text { textFormat: Text.PlainText; text: "Address"; color: root.dim; font.pixelSize: px(12); Accessible.ignored: true }
                        Rectangle {
                            Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(7); color: root.slate
                            border.width: addFavUrlField.activeFocus ? 2 : 1
                            border.color: addFavUrlField.activeFocus ? root.focusRing : root.line
                            TextInput {
                                id: addFavUrlField
                                anchors.fill: parent; anchors.margins: px(7)
                                verticalAlignment: TextInput.AlignVCenter
                                color: root.ink; font.family: root.mono; font.pixelSize: px(13); selectByMouse: true
                                activeFocusOnTab: true
                                KeyNavigation.tab: addFavTitleField
                                KeyNavigation.backtab: saveAddFavBtn
                                text: root.addFavoriteUrlInput
                                onTextEdited: { root.addFavoriteUrlInput = text; root.addFavoriteError = "" }
                                onAccepted: root.submitAddFavorite()
                                Accessible.role: Accessible.EditableText
                                Accessible.name: "Address"
                                Accessible.editable: true
                                Accessible.focusable: root.addFavoriteOpen
                                Accessible.focused: activeFocus

                                Text {
                                    anchors.verticalCenter: parent.verticalCenter
                                    visible: addFavUrlField.text.length === 0
                                    textFormat: Text.PlainText
                                    text: "lns://nameswallet"
                                    color: root.dim; font.family: root.mono; font.pixelSize: px(12)
                                    Accessible.ignored: true
                                }
                            }
                        }

                        Text { textFormat: Text.PlainText; text: "Title (optional)"; color: root.dim; font.pixelSize: px(12); Accessible.ignored: true }
                        Rectangle {
                            Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(7); color: root.slate
                            border.width: addFavTitleField.activeFocus ? 2 : 1
                            border.color: addFavTitleField.activeFocus ? root.focusRing : root.line
                            TextInput {
                                id: addFavTitleField
                                anchors.fill: parent; anchors.margins: px(7)
                                verticalAlignment: TextInput.AlignVCenter
                                color: root.ink; font.pixelSize: px(13); selectByMouse: true
                                activeFocusOnTab: true
                                KeyNavigation.tab: cancelAddFavBtn
                                KeyNavigation.backtab: addFavUrlField
                                text: root.addFavoriteTitleInput
                                onTextEdited: root.addFavoriteTitleInput = text
                                onAccepted: root.submitAddFavorite()
                                Accessible.role: Accessible.EditableText
                                Accessible.name: "Title (optional)"
                                Accessible.editable: true
                                Accessible.focusable: root.addFavoriteOpen
                                Accessible.focused: activeFocus

                                Text {
                                    anchors.verticalCenter: parent.verticalCenter
                                    visible: addFavTitleField.text.length === 0
                                    textFormat: Text.PlainText
                                    text: "Names Wallet"
                                    color: root.dim; font.pixelSize: px(12)
                                    Accessible.ignored: true
                                }
                            }
                        }

                        Text {
                            visible: root.addFavoriteError.length > 0
                            Layout.fillWidth: true; wrapMode: Text.WordWrap
                            textFormat: Text.PlainText
                            text: root.addFavoriteError
                            color: root.alarm; font.pixelSize: px(12)
                            Accessible.role: Accessible.AlertMessage
                            Accessible.name: text
                        }

                        RowLayout {
                            Layout.fillWidth: true; Layout.topMargin: px(4); spacing: px(8)
                            Item { Layout.fillWidth: true }
                            Rectangle {
                                id: cancelAddFavBtn
                                implicitWidth: cancelAddFavTxt.implicitWidth + px(20); Layout.preferredWidth: implicitWidth; Layout.preferredHeight: px(32); height: px(32); radius: px(7); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                KeyNavigation.tab: saveAddFavBtn
                                KeyNavigation.backtab: addFavTitleField
                                Keys.onReturnPressed: function(event) { root.addFavoriteOpen = false; event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.addFavoriteOpen = false; event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.addFavoriteOpen = false; event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Cancel"
                                Accessible.focusable: root.addFavoriteOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.addFavoriteOpen = false
                                Text { id: cancelAddFavTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Cancel"; color: root.ink; font.pixelSize: px(13); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.addFavoriteOpen = false }
                                Rectangle { visible: cancelAddFavBtn.activeFocus; anchors.fill: parent; radius: cancelAddFavBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Rectangle {
                                id: saveAddFavBtn
                                implicitWidth: saveAddFavTxt.implicitWidth + px(24); Layout.preferredWidth: implicitWidth; Layout.preferredHeight: px(32); height: px(32); radius: px(7); color: root.brass
                                activeFocusOnTab: true
                                KeyNavigation.tab: addFavUrlField
                                KeyNavigation.backtab: cancelAddFavBtn
                                Keys.onReturnPressed: function(event) { root.submitAddFavorite(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.submitAddFavorite(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.submitAddFavorite(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Add favorite"
                                Accessible.focusable: root.addFavoriteOpen
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.submitAddFavorite()
                                Text { id: saveAddFavTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Add"; color: root.slate; font.bold: true; font.pixelSize: px(13); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.submitAddFavorite() }
                                Rectangle { visible: saveAddFavBtn.activeFocus; anchors.fill: parent; radius: saveAddFavBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }
                    }
                }
            }
        }

        // E. Rename Favorite Dialog
        Rectangle {
            visible: root.renameFavoriteTarget !== null
            anchors.fill: parent
            color: "#80000000"

            MouseArea { anchors.fill: parent; onClicked: root.renameFavoriteTarget = null }

            FocusScope {
                id: renameFavDialogScope
                anchors.centerIn: parent
                width: Math.min(parent.width - px(48), px(380))
                height: renFavCol.implicitHeight + px(36)
                Accessible.role: Accessible.Dialog
                Accessible.name: "Rename Favorite"

                Rectangle {
                    anchors.fill: parent
                    radius: px(12)
                    color: root.card
                    border.color: root.line

                    MouseArea { anchors.fill: parent }

                    ColumnLayout {
                        id: renFavCol
                        anchors.left: parent.left; anchors.right: parent.right
                        anchors.top: parent.top; anchors.margins: px(18)
                        spacing: px(10)

                        Text { textFormat: Text.PlainText; text: "Rename Favorite"; color: root.ink; font.pixelSize: px(16); font.bold: true; Accessible.role: Accessible.Heading; Accessible.name: text; Accessible.description: "Heading level 2" }

                        Rectangle {
                            Layout.fillWidth: true; Layout.preferredHeight: px(34); height: px(34); radius: px(7); color: root.slate
                            border.width: renameFavField.activeFocus ? 2 : 1
                            border.color: renameFavField.activeFocus ? root.focusRing : root.line
                            TextInput {
                                id: renameFavField
                                anchors.fill: parent; anchors.margins: px(7)
                                verticalAlignment: TextInput.AlignVCenter
                                color: root.ink; font.pixelSize: px(13); selectByMouse: true
                                activeFocusOnTab: true
                                KeyNavigation.tab: cancelRenFavBtn
                                KeyNavigation.backtab: saveRenFavBtn
                                text: root.renameFavoriteInput
                                onTextEdited: root.renameFavoriteInput = text
                                onAccepted: root.submitRenameFavorite()
                                Accessible.role: Accessible.EditableText
                                Accessible.name: "Favorite title"
                                Accessible.editable: true
                                Accessible.focusable: root.renameFavoriteTarget !== null
                                Accessible.focused: activeFocus
                            }
                        }

                        RowLayout {
                            Layout.fillWidth: true; Layout.topMargin: px(4); spacing: px(8)
                            Item { Layout.fillWidth: true }
                            Rectangle {
                                id: cancelRenFavBtn
                                implicitWidth: cancelRenTxt.implicitWidth + px(20); Layout.preferredWidth: implicitWidth; Layout.preferredHeight: px(32); height: px(32); radius: px(7); color: root.raised; border.color: root.line
                                activeFocusOnTab: true
                                KeyNavigation.tab: saveRenFavBtn
                                KeyNavigation.backtab: renameFavField
                                Keys.onReturnPressed: function(event) { root.renameFavoriteTarget = null; event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.renameFavoriteTarget = null; event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.renameFavoriteTarget = null; event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Cancel"
                                Accessible.focusable: root.renameFavoriteTarget !== null
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.renameFavoriteTarget = null
                                Text { id: cancelRenTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Cancel"; color: root.ink; font.pixelSize: px(13); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.renameFavoriteTarget = null }
                                Rectangle { visible: cancelRenFavBtn.activeFocus; anchors.fill: parent; radius: cancelRenFavBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                            Rectangle {
                                id: saveRenFavBtn
                                implicitWidth: saveRenTxt.implicitWidth + px(24); Layout.preferredWidth: implicitWidth; Layout.preferredHeight: px(32); height: px(32); radius: px(7); color: root.brass
                                activeFocusOnTab: true
                                KeyNavigation.tab: renameFavField
                                KeyNavigation.backtab: cancelRenFavBtn
                                Keys.onReturnPressed: function(event) { root.submitRenameFavorite(); event.accepted = true }
                                Keys.onEnterPressed: function(event) { root.submitRenameFavorite(); event.accepted = true }
                                Keys.onSpacePressed: function(event) { root.submitRenameFavorite(); event.accepted = true }
                                Accessible.role: Accessible.Button
                                Accessible.name: "Save favorite name"
                                Accessible.focusable: root.renameFavoriteTarget !== null
                                Accessible.focused: activeFocus
                                Accessible.onPressAction: root.submitRenameFavorite()
                                Text { id: saveRenTxt; anchors.centerIn: parent; textFormat: Text.PlainText; text: "Save"; color: root.slate; font.bold: true; font.pixelSize: px(13); Accessible.ignored: true }
                                MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: root.submitRenameFavorite() }
                                Rectangle { visible: saveRenFavBtn.activeFocus; anchors.fill: parent; radius: saveRenFavBtn.radius; color: "transparent"; border.width: 2; border.color: root.focusRing; z: 20; Accessible.ignored: true }
                            }
                        }
                    }
                }
            }
        }
    }
}
