// Names Browser 0.6.4: pages around games, the logic parts (basecamp/qml/logic.mjs).
//
//   node --test test/browser-game-page.test.mjs
//
// A links list with no index page: game.hpk opens as its index; otherwise its entries are listed; the "No such
// page" button never reloads the page that was not found.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as Logic from "../basecamp/qml/logic.mjs"

const CID = (n) => "zDvZRwzmFolderEntry" + String(n).padStart(4, "0")
const SHA = (c) => c.repeat(64)
const list = (lines) => {
  const r = Logic.parseLinksList("# lns-links/1\n" + lines.join("\n") + "\n")
  assert.equal(r.ok, true, r.error)
  return r
}

test("a folder with no index page but a game.hpk opens the game, exactly as `# index game.hpk` would", () => {
  const plain = list([`game.hpk ${CID(1)} ${SHA("a")}`, `art/ ${CID(2)} ${SHA("b")}`, `levels/ ${CID(3)} ${SHA("c")}`, `SPLIT.txt ${CID(4)} ${SHA("d")}`])
  const named = list(["# index game.hpk", `game.hpk ${CID(1)} ${SHA("a")}`, `art/ ${CID(2)} ${SHA("b")}`, `levels/ ${CID(3)} ${SHA("c")}`, `SPLIT.txt ${CID(4)} ${SHA("d")}`])
  const a = Logic.stepLinksResolve(plain, [], 0, false)
  const b = Logic.stepLinksResolve(named, [], 0, false)
  assert.equal(a.action, "found")
  assert.equal(a.entry.name, "game.hpk")
  assert.equal(a.resolvedPath, "/game.hpk")
  assert.equal(a.canonicalUrlPath, "/", "the address stays the site's root")
  assert.deepEqual(a, b, "the same step as a list that names it")
  const viaSync = Logic.resolveLinksSync(plain, "/", null, null)
  assert.equal(viaSync.ok, true)
  assert.equal(viaSync.entry.name, "game.hpk")
  // a subfolder that is a game works the same: /v3/ with game.hpk
  const sub = Logic.stepLinksResolve(plain, ["v3"], 1, true)
  assert.equal(sub.action, "found")
  assert.equal(sub.resolvedPath, "/v3/game.hpk")
  assert.equal(sub.canonicalUrlPath, "/v3/")
})

test("an index page still wins over game.hpk; a missing named index falls back to game.hpk; a folder named game.hpk does not count", () => {
  const site = list([`index.html ${CID(1)} ${SHA("a")}`, `game.hpk ${CID(2)} ${SHA("b")}`])
  assert.equal(Logic.stepLinksResolve(site, [], 0, false).entry.name, "index.html")
  const missing = list(["# index home.html", `game.hpk ${CID(2)} ${SHA("b")}`])
  assert.equal(Logic.stepLinksResolve(missing, [], 0, false).entry.name, "game.hpk")
  const dirNamed = list([`game.hpk/ ${CID(2)} ${SHA("b")}`, `notes.txt ${CID(3)} ${SHA("c")}`])
  const r = Logic.stepLinksResolve(dirNamed, [], 0, false)
  assert.equal(r.action, "not_found")
  assert.equal(r.isDirectory, true)
})

test("a folder with neither lists its entries (with the list's title); an empty one stays 'No such page'", () => {
  const files = list(["# title Effects game", `art/ ${CID(2)} ${SHA("b")}`, `levels/ ${CID(3)} ${SHA("c")}`, `readme.txt ${CID(4)} ${SHA("d")}`])
  const step = Logic.stepLinksResolve(files, [], 0, false)
  assert.equal(step.action, "not_found")
  assert.equal(step.isDirectory, true)
  assert.equal(step.folderTitle, "Effects game")
  assert.equal(step.folderEntries.length, 3)
  const html = Logic.folderListingHtml("lns://effects", step.canonicalUrlPath, step.folderEntries, step.folderTitle)
  assert.ok(html.startsWith("<!doctype html>"))
  assert.match(html, /<title>Effects game<\/title>/)
  assert.match(html, /<h1>Effects game<\/h1>/)
  assert.match(html, /has no index page/)
  assert.ok(html.includes('<a href="lns://effects/art/">art/</a>'), html)
  assert.ok(html.includes('<a href="lns://effects/levels/">levels/</a>'))
  assert.ok(html.includes('<a href="lns://effects/readme.txt">readme.txt</a>'))
  // every link parses as an address the browser opens
  for (const m of html.matchAll(/href="([^"]+)"/g)) assert.equal(Logic.parseUrl(m[1]).ok, true, m[1])
  // in a subfolder, by CID, with no title
  const sub = Logic.folderListingHtml("cid://" + CID(9) + "/", "/levels", [{ name: "lab-1.hpk", kind: "file" }], "")
  assert.ok(sub.includes('<a href="cid://' + CID(9) + '/levels/lab-1.hpk">lab-1.hpk</a>'), sub)
  assert.match(sub, /<h1>Files in \/levels\/<\/h1>/)
  assert.equal(Logic.folderListingHtml("lns://x", "/", [], "t"), null, "nothing to list")
  const empty = Logic.parseLinksList("# lns-links/1\n")
  assert.equal(Logic.stepLinksResolve(empty, [], 0, false).folderEntries.length, 0)
})

test("the listing escapes names and titles, and lists at most MAX_FOLDER_LISTING entries", () => {
  const t = Logic.folderListingHtml("lns://x", "/", [{ name: "a&b.txt", kind: "file" }, { name: "<bad>", kind: "file" }], "Tom & <Jerry>")
  assert.ok(t.includes('<a href="lns://x/a&amp;b.txt">a&amp;b.txt</a>'))
  assert.ok(!t.includes("<bad>"), "an invalid name is skipped")
  assert.match(t, /<h1>Tom &amp; &lt;Jerry&gt;<\/h1>/)
  const many = []
  for (let i = 0; i < Logic.MAX_FOLDER_LISTING + 7; i++) many.push({ name: "f" + i + ".txt", kind: "file" })
  const h = Logic.folderListingHtml("lns://x", "/", many, "")
  assert.equal((h.match(/<li>/g) || []).length, Logic.MAX_FOLDER_LISTING)
  assert.match(h, /And 7 more not shown\./)
})

test("'No such page': the button goes to the site's root, but never reloads the root itself", () => {
  const sub = { requestedPath: "/missing.html", siteBase: "lns://manings", singlePage: false }
  assert.deepEqual(Logic.notFoundBackTarget(sub, "lns://manings/missing.html", true), { action: "root", label: "Back to lns://manings/" })
  const atRoot = { requestedPath: "/", siteBase: "lns://manings", singlePage: false }
  assert.deepEqual(Logic.notFoundBackTarget(atRoot, "lns://manings/", true), { action: "back", label: "Go back" })
  assert.deepEqual(Logic.notFoundBackTarget(atRoot, "lns://manings", false), { action: "home", label: "Go to Favorites" })
  // the address is the root even when the requested path says otherwise (a trailing slash, a fragment)
  assert.equal(Logic.notFoundBackTarget({ requestedPath: "/x", siteBase: "lns://m" }, "lns://m/#top", true).action, "back")
  assert.equal(Logic.notFoundBackTarget(null, "", false).action, "home")
})

const NET = { label: "LEZ testnet", rpc: "https://rpc.example", registry: "38jEfVV1RegistryAAAAAAAAAAAAAAAAAAAAAAAAAh2gq", problem: "" }

test("after a network switch the notice agrees with the Settings panel: no 'now looked up' when nothing is", () => {
  const other = Logic.namesNetworkCheck(NET, { registry: "OtherRegistryBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", names_sequencer: "https://other" })
  assert.equal(other.state, "mismatch")
  const r = Logic.networkSwitchResult(NET, other, "")
  assert.equal(r.notice, "", "no green 'Names are now looked up on …'")
  assert.equal(r.problem, other.message)
  assert.match(r.problem, /nothing was looked up/)
  assert.equal(Logic.networkSummary(NET, other).includes("nothing was looked up"), true, "the panel says the same")
  // the same network: the notice is right
  const same = Logic.namesNetworkCheck(NET, { registry: NET.registry })
  assert.deepEqual(Logic.networkSwitchResult(NET, same, ""), { problem: "", notice: "Names are now looked up on LEZ testnet." })
  // Names' registry unknown: no claim that names are looked up on it; the panel's reason is in the notice
  const unknown = Logic.namesNetworkCheck(NET, null)
  const u = Logic.networkSwitchResult(NET, unknown, "")
  assert.equal(u.problem, "")
  assert.ok(!u.notice.includes("are now looked up"), u.notice)
  assert.ok(u.notice.startsWith("This browser now uses LEZ testnet. Couldn't read which registry Names uses"), u.notice)
  // a network with no registry yet, or none read
  assert.deepEqual(Logic.networkSwitchResult({ label: "x", registry: "", problem: "No registry yet." }, unknown, ""), { problem: "No registry yet.", notice: "" })
  assert.equal(Logic.networkSwitchResult(null, unknown, "timed out").problem, "Could not read the network profile: timed out")
  // what a lookup does after the switch matches what the notice said
  assert.equal(Logic.networkLookupGate(NET, other).ok, false)
  assert.equal(Logic.networkLookupGate(NET, same).ok, true)
})

test("the status bar says 'SHA-256 verified' only on a verified page", () => {
  const base = "LNS Static Profile v1 · Native Qt Quick · Zero JS"
  const page = { url: "lns://jef/", kind: "lns", verified: true, staticDoc: { t: 1 } }
  assert.equal(Logic.statusBarText(Logic.formatBadgeState(page, false)), base + " · SHA-256 verified")
  assert.equal(Logic.statusBarText(Logic.formatBadgeState({ url: "", kind: "internal" }, false)), base, "New Tab")
  assert.equal(Logic.statusBarText(Logic.formatBadgeState({ url: "lns://jef/", kind: "lns", verified: false, storageError: "no peers" }, false)), base, "an error page")
  assert.equal(Logic.statusBarText(Logic.formatBadgeState({ url: "lns://jef/x", kind: "lns", verified: true, staticDoc: null, notFoundState: { requestedPath: "/x" } }, false)), base, "No such page")
  assert.equal(Logic.statusBarText(Logic.formatBadgeState({ url: "lns://jef/", kind: "lns", loading: true }, false)), base, "loading")
  assert.equal(Logic.statusBarText({ verified: true, lezChunk: true }), "on LEZ (lez-chunk) · " + base + " · Verified")
  assert.equal(Logic.statusBarText({ verified: false, lezChunk: true }), base)
  assert.equal(Logic.statusBarText(null), base)
})

test("Find in Page says plainly when a page has no text to search", () => {
  const game = { fallbackCardState: { filename: "game.hpk", game: { kind: 1, playable: true } } }
  assert.equal(Logic.findStatusWithoutText(game, "coin", false), "A game page has no text to search.")
  assert.equal(Logic.findStatusWithoutText({ staticDoc: { t: 1 } }, "coin", true), "A game page has no text to search.", "the player over a page")
  assert.equal(Logic.findStatusWithoutText({ staticDoc: { t: 1 } }, "coin", false), null, "a page with text: count")
  assert.equal(Logic.findStatusWithoutText(game, "  ", false), "", "no query, no line")
  assert.equal(Logic.findStatusWithoutText({ pdfState: { pages: 2 } }, "x", false), "Find in Page can't search inside a PDF.")
  assert.equal(Logic.findStatusWithoutText({ fallbackCardState: { filename: "a.zip" } }, "x", false), "This file is not shown as text, so there is nothing to search.")
  assert.equal(Logic.findStatusWithoutText({ url: "" }, "x", false), "This page has no text to search.")
  assert.equal(Logic.findStatusWithoutText(null, "x", false), "This page has no text to search.")
})
