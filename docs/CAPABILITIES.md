# LNS Browser: site capabilities (design)

Status: design, not built. 2026-11-26.

## The rule

An LNS page never runs its own code. A page gets nothing beyond drawing verified HTML, CSS,
images and fonts, unless:

1. the browser ships a **built-in part** for that function (code we wrote, reviewed and tested),
2. the site **asks** for it in its signed name record, with a **reason in its own words**, and
3. **you approve** it, after reading what it does in plain words.

Every approval is tied to the exact version of the site (its content hash). A new version that
asks for more must ask you again.

There is no capability that runs a page's JavaScript, WebAssembly or any other page code. That is
not a missing feature: it is the line this browser does not cross. Sites that need real code
belong in Basecamp as apps, which go through the module install path.

## Two explanations for every capability

Each request shows you two texts, side by side, always both:

- **What it does (ours).** Fixed text written by the browser's developers for each built-in part.
  The site cannot change it. It says what the part can do and what it can never do.
- **Why this site wants it (theirs).** The site owner's reason, written by them, shown as plain
  text. Required: a request with no reason is refused, by the publisher before it is sent and by
  the browser if one slips through.

So you always see the honest description of the power and the site's own claim about why it needs
it. If the two don't match, you have your answer.

## The first built-in parts

Each entry: what it does, its limits, what it can never do, and the fixed text you see.

### `form`: send a form to one server
- **Does:** the page marks a form; the browser draws it. When you press its Send button, the
  browser posts the fields to the one https address named in the request.
- **Limits:** one address per form, fixed in the signed record (the page cannot change it). Sent
  only when you press Send. Text fields only; no files in v1. The browser shows the address on the
  Send button.
- **Never:** sends anything without your press, sends to any other address, adds cookies or
  hidden fields, reads anything outside the form.
- **You see:** "Sends what you type in this form to *shop-orders.example*, only when you press
  Send. Nothing else is sent."

### `pay`: ask your Names Wallet for a payment
- **Does:** the page shows a pay button with an amount and a recipient name. Pressing it opens the
  Names Wallet's own approval screen, through the Wallet SDK.
- **Limits:** a per-payment cap in the request (for example 50 LEZ). Every payment is still
  confirmed by you in the wallet, every time. Recipient is an LNS name or account fixed in the
  page's verified content.
- **Never:** pays without the wallet's confirmation, sees your balance, keys or other accounts,
  raises its own cap.
- **You see:** "Can ask your Names Wallet for payments of up to 50 LEZ to *shop*. You confirm each
  payment in the wallet."

### `data`: live numbers or text from the site's own files
- **Does:** fills marked spots in the page (a price, a status line, a table) from a JSON file the
  site publishes, re-read on a timer.
- **Limits:** only the site's own files, verified against the name record, as every page file is.
  At most once a minute. At most 64 KB per file.
- **Never:** reads any other site's files or any internet address, sends anything, runs code.
- **You see:** "Updates parts of this page from the site's own verified file, at most once a
  minute. Nothing is sent from your computer."

### `remember`: small local settings for this site
- **Does:** keeps up to 64 KB of values the page marks (a cart, a chosen theme) on your computer,
  for this site only.
- **Limits:** this site only, this computer only. Cleared from the site's menu at any time, and
  when you remove the site from history.
- **Never:** is sent anywhere, is readable by another site, survives "clear site data".
- **You see:** "Remembers small settings for this site on this computer, like a cart. Never sent
  anywhere; you can clear it any time."

### `media`: play audio or video from the site's own files
- **Does:** plays the site's verified audio or video files when you press play.
- **Limits:** only verified files of this site; no autoplay; size caps per file.
- **Never:** streams from other addresses, records anything, plays without your press.
- **You see:** "Plays this site's own audio and video when you press play."

(Opening an https link in your normal browser already exists and asks every time; it stays outside
this list.)

## How a site asks

In the name record, next to `cid` and `cid.sha256`, one entry `caps` holding a JSON list. Each
item names a built-in part, its settings, and the required `why`:

```json
[
  {"cap": "form", "to": "https://shop-orders.example/order",
   "why": "So you can send us your order and delivery address."},
  {"cap": "pay", "max": "50", "to": "shop",
   "why": "So you can pay for your order from your Names Wallet."},
  {"cap": "data", "file": "/price.json", "every": 60,
   "why": "Shows today's prices without republishing the site."}
]
```

- `why`: required, plain text, at most 280 characters, shown exactly as written (no links, no
  formatting).
- Unknown `cap` names are ignored and shown as "this site asked for something this browser does not
  have".
- The publisher (`lns publish`) checks the list before sending: every item needs a known part,
  valid settings and a `why`.

## When you are asked

- **First visit** to a site that asks for anything: one screen listing each request with both
  texts and its own Allow / Don't allow switch. Nothing is on until you allow it.
- **Approvals are stored against the site's content hash and its `caps` list.**
  - New version, same requests: nothing to approve again.
  - New version asking for more, or for something different: you are asked again for the changes
    only.
  - New version asking for less: the dropped approvals are removed.
- **Site settings page** (from the address bar): every approval for this site, each with a switch
  and both texts.

## Adding a new built-in part (for browser developers)

A new capability is a change to the browser, never something a site can add. Each one needs an
explainer in the repository, `docs/capabilities/<name>.md`, before any code is merged, with:

1. **What users see:** the exact fixed text for the approval screen.
2. **What it can do:** precisely, with every limit.
3. **What it can never do:** the promises the code must keep.
4. **Threat review:** a hostile site, a hostile Storage node and a hostile name lookup; what each
   could try and why it fails.
5. **Request format:** its `caps` settings and how the publisher validates them.
6. **Tests:** one per limit and per "never" promise.

A part ships only after an independent security review of its explainer and code, like the
browser's security rounds. The explainer is what users and reviewers check the code against.

## Site SDK (for people building sites)

Pages run no code, so the SDK is not a script library. It is everything a site builder needs to
use the built-in parts correctly:

1. **Markup.** A small set of HTML attributes the browser recognises and draws itself, for
   example:
   ```html
   <form data-lns="form" data-lns-name="order"> ... </form>
   <button data-lns="pay" data-lns-name="order" data-lns-amount="12">Buy</button>
   <span data-lns="data" data-lns-src="/price.json#/today">loading</span>
   ```
   Every marked element must still read sensibly when its capability is refused or not
   supported; the browser then shows it as "turned off" with the reason.
2. **`lns caps` in the publisher CLI.**
   - `lns caps add form --to https://shop-orders.example/order --why "..."` writes a request.
   - `lns caps check` checks the site before publishing: every marked element has a request,
     every request is used, every `why` is present, every setting is within its part's limits.
   - `lns caps preview` prints the exact approval screen visitors will see, both texts, so the
     builder reads it before anyone else does.
   - `lns publish` refuses to send a site that fails `lns caps check`.
3. **Local preview in the browser.** Open a site from a local folder to see the parts drawn and
   the approval screen, without publishing. Local previews are labelled as such and never get
   real payments (the pay button shows what it would ask for).
4. **A starter site** with one example of each part, and its `caps` list.
5. **Reference pages** generated from each part's explainer (`docs/capabilities/<name>.md`), so
   the docs and the review use the same text.

## Adding features step by step

Built-in parts grow in small, numbered steps, so sites and browsers can move at different speeds
without surprises.

- **Versions per part.** Each part has a version, `form/1`, `pay/1`. A change that lets a part do
  more (for example files in forms) is a new version, `form/2`, and sites must ask for it, and
  visitors approve it, again. Changes that only narrow a part stay in the same version.
- **Sites say what they need.** A request may name the lowest version it needs
  (`"cap": "form/2"`). A browser without it shows "this site needs a newer LNS Browser for: send
  files with a form" and keeps the rest of the site working. The browser never tells the site
  which parts or versions it has: sites cannot fingerprint visitors this way.
- **Stages for a new part or version:**
  1. **Explainer** written and agreed (the six sections above).
  2. **Built behind a setting**, "Try new site features", off by default and marked as new.
  3. **Independent security review** of the code against its explainer.
  4. **On by default** in the next release, listed in the release notes with its fixed text.
- **Removing a part:** it keeps working for two releases; the approval screen says it is being
  removed; then it is shown as "no longer supported".
- **Release notes** list every part added, widened, narrowed or removed, with the new fixed text.

## First releases (proposed order)

1. `data` and `form`: the simplest, no wallet involved.
2. `pay`: hooks the Names Wallet SDK's request and approval flow into the page.
3. `remember`.
4. `media`.

Each goes through the four stages above before it is on by default.

## Asking for a new feature (for site builders)

Site builders cannot add parts themselves, but they can ask, and we build it with them:

1. **Ask.** Open a "New site feature" issue on the browser repository. The form asks what the site
   needs to do, why the existing parts are not enough, a link to the site (or a draft), and a
   first try at the plain text visitors would see.
2. **We answer within a week:** yes (and which release it aims at), "an existing part can do it"
   (and how), or no, with the reason, for example when it would need page code.
3. **We write the explainer together.** The maintainers draft `docs/capabilities/<name>.md` from
   the request; the requester checks it fits their site. The explainer is agreed before any code.
4. **We build it; they try it first.** It lands behind "Try new site features", and the requester
   tests it on their site with local preview, then live.
5. **Review, then release** through the four stages above. The release notes credit the request
   and the site that asked.

Requests stay public, so others who need the same thing join the same issue instead of opening
new ones.
