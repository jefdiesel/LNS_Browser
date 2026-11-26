# What a no-code LNS web can still do: a map of the internet functions we cut, and what could bring each back

Status: thinking document, 2026-11-26. Companion to CAPABILITIES.md.

The LNS Browser runs no page code. That removes most of what JavaScript does on today's web.
This document goes through what websites are actually used for, one function at a time, and asks:
can it come back safely, how, and at what privacy cost?

## The main finding

Most JavaScript on ordinary websites is not doing anything special. It is used for four things:

1. **Interface behaviour**: menus, tabs, dropdowns, image viewers, sortable tables, filters.
2. **Fetching data**: prices, feeds, search results, comments.
3. **Sending things**: forms, logins, payments, posts.
4. **Tracking and ads.**

Number 1 needs no network and no page code: the browser can draw these parts itself, from
declarations in the HTML. Number 2 mostly fits "publish, don't fetch": the site publishes data
files to Storage on a schedule and the page reads its own files. Number 3 fits the Logos stack
better than the web does: the wallet, Logos Messaging and the chain. Number 4 we drop on purpose.

What genuinely does not fit is **full applications**: editors, games, real-time dashboards, email
clients. Those belong in Basecamp as apps, and a site can point to its app.

## Tiers

| Tier | What | Network | Approval |
|---|---|---|---|
| 0 | Static pages (today) | Site's own verified files | None |
| 1 | Built-in interface parts | None | None: nothing leaves the page |
| 2 | Reading live data | Site's own files, the chain, Storage | Light: shown once, mostly reads |
| 3 | Sending and signing | One named server, Messaging, wallet | Per site and per part, both texts |
| 4 | Real apps | Through Basecamp's module system | Module install path |
| Never | Page code, third-party embeds, trackers, ads, fingerprinting | | |

## Function by function

### Reading and navigating (Tier 0, Tier 1)
- **Articles, docs, blogs, portfolios, project pages:** work today.
- **Menus, tabs, accordions, dialogs, image lightbox, carousels.** Built-in parts drawn by the
  browser from markup (`<details>`, `<dialog>`, `data-lns="tabs"`). No approval needed; nothing is
  sent. *Covers most of the JavaScript on content sites.*
- **Sortable and filterable tables.** A built-in table part: click a heading to sort, a box to
  filter. Local only.
- **Search inside a site.** The publisher builds a search index file at publish time; a built-in
  search box searches it locally. No query ever leaves the computer, which is better than most
  web sites.
- **Charts.** A built-in chart part drawn from a JSON file in the site (bar, line, pie, table).
- **Maths and code.** Formulae rendered by the browser (a MathML subset); code highlighted at
  publish time, so the page stays plain HTML.

### Small calculations (Tier 1, needs care)
- **Calculators, converters, price totals, quizzes with scores.** Today these are small
  JavaScript. A safe middle ground: **spreadsheet-style formulas**. Inputs are named cells; outputs
  are formulas over them (`total = qty * price + shipping`), with arithmetic, comparisons and a
  fixed list of functions, no loops and no network. Like a spreadsheet, it always finishes and
  can only change the numbers on the page. This brings back a surprising share of "interactive"
  sites without running page code. Needs its own explainer and review; the formula language must
  stay small.

### Live data (Tier 2)
- **Prices, scores, status pages, feeds.** "Publish, don't fetch": the site owner's own cron writes
  a JSON file to Storage and updates the name record (or a fixed `data` link), and the page's
  `data` part reads it once a minute. This is also the zero-cost pattern we already use for
  hosted sites: cost is fixed by the publisher's schedule, not by visitors.
- **Third-party data (weather, exchange rates).** Same pattern: the site fetches it on its own
  machine and publishes it. The visitor's browser never contacts the third party.
- **On-chain facts** (a token balance, who owns an NFT, a vote count, a vesting schedule). A
  read-only `chain` part that reads named public accounts on LEZ and fills numbers into the page.
  *Privacy cost:* the RPC sees which accounts were read. Approval says so.
- **Maps.** A `map` part that draws tiles stored in Logos Storage (the logos-mirror OpenStreetMap
  work). No tile server, nobody sees where you looked except Storage peers serving the tiles.
- **"This site was updated".** The browser already reads the name record; it can show a dot on a
  favourite when the content hash changes. No approval needed.

### Sending, signing, talking (Tier 3)
- **Contact and order forms.** `form` to one named https server, sent only on Send. Or, more
  Logos-native, **`message`**: the form is encrypted to the site owner's key and sent over Logos
  Messaging, so no web server is needed at all and only the owner can read it.
- **Payments and shops.** `pay` through the Names Wallet SDK, confirmed in the wallet every time;
  a cart kept with `remember`.
- **Sign-in.** "Sign in with your name": the site gets a signed statement from your Names Wallet
  (your LNS name, or a per-site pseudonym so sites cannot link you), with the wallet's approval
  screen. This replaces passwords and cookies.
- **Members-only content.** The content is published encrypted; the wallet proves you hold a
  token or NFT and the browser decrypts locally (the LP-0001 private NFT gate). Nobody learns who
  read it.
- **Comments, guestbooks, forums, chat.** A `thread` part showing a Logos Messaging topic: reading
  shows posts, posting needs your approval and is signed with your name or pseudonym. Spam is
  limited by RLN memberships (the same memberships the Bubble game hands out). *Privacy cost:*
  relays see that you subscribe to a topic; Messaging's privacy features apply.
- **Uploads to the site owner** (a photo with a support request). Upload to Storage plus a
  `message` with the CID, encrypted to the owner. Later, after `message` is proven.

### Real applications (Tier 4)
- **Editors, games, dashboards, email, anything stateful and real-time.** These need code. They
  are Basecamp apps, installed through the module system and checked against the program registry
  (LP-0023 app records: a name publishes its app, `lezreg app verify` checks the package). A site
  gets an `app` part: "This site has a Basecamp app: install it", showing the verified package and
  its publisher name. The site stays a page; the code lives where code is reviewed and installed
  on purpose.

### Never
- **Page JavaScript or any page code**, signed or not.
- **Third-party embeds** (video players, social widgets, comment services from other domains).
  Replace with the site's own media, a link out, or `thread`.
- **Analytics, ads, tracking pixels, fingerprinting.** A site that wants rough visitor numbers can
  count its own Storage downloads; the browser sends nothing for this.

## The one open question: sandboxed code, ever?

Some useful pages will still want logic beyond formulas. The only acceptable form would be:
a small interpreter with **no JIT**, a hard step budget ("fuel"), no access to anything except the
built-in parts the visitor approved, and the code itself pinned by hash like every other file.
A WebAssembly interpreter of this kind is tiny compared with a web engine. It would still be page
code, which is the line the browser promises not to cross, and the Logos lead's concern stands.
**Recommendation: not now.** Revisit only if Tiers 1 to 3 leave a real, repeated gap, and then
as its own design with an outside security review.

## Proposed order

1. Tier 1 interface parts (tabs, details, dialog, lightbox, tables, site search, charts):
   biggest gain, no network, no approval.
2. `data` (publish-don't-fetch) and "this site was updated".
3. `form` / `message` and `pay` with sign-in: the shop and contact cases.
4. `thread` (comments) with RLN, `chain` reads, `map`.
5. Formulas, members-only content, `app`.

Each goes through the explainer, review and staged release in CAPABILITIES.md.
