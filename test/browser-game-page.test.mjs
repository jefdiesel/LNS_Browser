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
