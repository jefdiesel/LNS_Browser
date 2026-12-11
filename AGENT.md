# AGENT.md — Authoring & Publishing `lns://` Websites

This document defines the exact rules, constraints, and workflows for AI agents creating and publishing websites on **Logos Names (LNS)** (`lns://<name>`).

---

## 1. Hosting Modes

Every `lns://<name>` site uses one of two content-verified hosting modes on **LEZ 0.4**:

| Mode | Where bytes live | Size limit | Best for | On-chain fields |
| --- | --- | --- | --- | --- |
| **On-Chain `SetPage`** | Encrypted directly inside the LNS name's on-chain Page account (`MAX_SEALED_PAGE_LEN = 80 * 1024` bytes; keep raw HTML **≤ 78 KB**) | ~78 KB raw UTF-8 HTML | Single-page sites, manifestos, announcements, landing pages that need zero storage node | `names page set <name>` / `set_page` |
| **Logos Storage CID** | Content-addressed on a Logos Storage node (`single` HTML file or `logos-site` v1 multi-file manifest), pinned by hash on the LNS profile | Unlimited (keep assets lean for fast sync) | Multi-page sites, images, CSS/JS bundles, docs, web apps | `cid`, `cid.sha256`, `cid.type` (`single` or `manifest`) |

> **Rule of thumb:** If a page is a self-contained single HTML document under **78 KB**, it can be published in *either* mode. If it has multiple files or exceeds 78 KB, use **Logos Storage CID**.

---

## 2. Non-Negotiable Security & Zero-Leak Rules

Both the localhost `lns-browser` and the native Basecamp `lns_browser` enforce strict zero-leak sandboxing (`default-src 'none'` / `connect-src 'none'` / `Referrer-Policy: no-referrer`):

1. **Zero external subresources.** NEVER include external `<script src="...">`, `<link rel="stylesheet" href="https://...">`, Google Fonts, CDN images (`<img src="https://...">`), external `<iframe src="...">`, CSS `url(https://...)`, or `fetch("https://...")`. They are blocked by CSP and stripped by the Basecamp sanitizer.
2. **Self-contained assets only.**
   - Inline `<style>...</style>` (or relative `./style.css` in a CID manifest).
   - Use **inline `<svg>`** (pure geometric paths/shapes — no `<script>`, `<foreignObject>`, event handlers, or external URLs) or **`data:image/png;base64,...`** for graphics.
   - Use system font stacks (`system-ui, -apple-system, sans-serif` / `ui-monospace, monospace`).
3. **Hyperlinks (`<a>`):**
   - **Internal LNS links:** `lns://<name>` or `lns://<name>/path.html` or relative `/about.html`.
   - **Direct CID links:** `cid://<cid>` or `cid://<cid>/file.html`.
   - **External web links:** `https://...` ONLY (e.g. `<a href="https://nameswallet.app/browser">`). Never use `http://`, `javascript:`, `data:`, `file:`, or credentialed URLs (`https://user:pass@...`). Both browsers intercept `https://` clicks and show a user confirmation bar (`Open in browser` / `Copy`, `noopener noreferrer`).

---

## 3. Cross-Renderer Compatibility (Full Browser + Basecamp Native Viewer)

Pages can be viewed in **two** renderers:
1. **Localhost `lns-browser` (`http://127.0.0.1:7777`)** — full HTML5/CSS/inline SVG/JS inside a zero-network sandboxed `<iframe>`.
2. **Basecamp native `lns_browser`** — zero-JS Qt RichText + safe color palette + native inline `<svg>` / `data:image/*` blocks.

To ensure your page looks great in **both**:

- **Set page palette explicitly on `body` and `a`** using hex colors (`#rrggbb`) in `<style>`:
  ```css
  body { background: #ffffff; color: #18202c; }
  a { color: #0055ff; }
  ```
- **Use semantic HTML tags** from the Basecamp allowlist: `h1`–`h6`, `p`, `ul`, `ol`, `li`, `b`/`strong`, `i`/`em`, `u`, `small`, `code`, `pre`, `blockquote`, `table`/`thead`/`tbody`/`tr`/`th`/`td`, `div`, `span`, `a`, `br`, `hr`.
- **Inline `<svg>` graphics:** Always include `xmlns="http://www.w3.org/2000/svg"`, explicit `viewBox="0 0 W H"`, `aria-label="..."`, and an explicit hex `fill="#0055ff"` (or class `fill` rule in `<style>`). Never put `<script>` or `on*=` attributes inside `<svg>`.
- **Accessible fallback heading:** If your hero is an `<svg>` banner, include `<h1 class="sr">Page Title</h1>` with `.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); }` — Basecamp automatically hides `.sr` when the `<svg>` renders and keeps it visible if no `<svg>` is present.
- **No JS required for core content:** Progressive enhancement is fine for the localhost browser, but core text and links must exist in static HTML so Basecamp (which runs zero JS) renders the complete page.

---

## 4. Minimal Reference Template

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Hello World</title>
  <style>
    body { background: #ffffff; color: #18202c; font-family: system-ui, sans-serif; margin: 0; padding: 48px 24px; }
    main { max-width: 720px; margin: 0 auto; }
    h1 { color: #0055ff; }
    a { color: #0055ff; font-weight: 600; }
    code { background: #f2f5fa; color: #0044cc; padding: 2px 6px; border-radius: 4px; }
  </style>
</head>
<body>
  <main>
    <h1>Hello World</h1>
    <p>This page is hosted on <code>lns://helloworld</code> with zero external dependencies.</p>
    <p><a href="https://nameswallet.app/browser">Open the LNS Browser &rarr;</a></p>
  </main>
</body>
</html>
```

---

## 5. Publishing Workflows

### A. Never Bypass Names Ownership Checks
The `names` core module refuses state-mutating calls (`set_profile`, `set_page`) from any module other than `names_ui`. Agents and external tools must publish through **one** of these sanctioned paths:

1. **Basecamp Deep Link (`names.publish_site`) — Recommended for GUI / Browser / WYSIWYG:**
   Encode a JSON payload as **base64url** (no padding) into:
   ```text
   basecamp://intent/names.publish_site?p=<base64url(JSON)>
   ```
   **CID payload:**
   ```json
   {
     "name": "helloworld",
     "cid": "z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP",
     "sha256": "cf7f4efa13d714d8e7b4af39d8e3c6bf8ba07daf938ba7c42b78c2cc8790d490",
     "site_type": "single",
     "return_app": "lns_browser"
   }
   ```
   **On-chain `SetPage` payload (≤ 78 KB HTML):**
   ```json
   {
     "name": "helloworld",
     "html": "<!doctype html>...",
     "return_app": "lns_browser"
   }
   ```
   Names verifies that the user's wallet owns `name`, displays a single-click approval card with fee estimate (preserving existing bio/avatar/profile entries), signs & broadcasts, and returns to `lns_browser`.

2. **CLI Publish (Logos Storage + Names CLI):**
   ```bash
   # 1. Upload file or directory to local Logos Storage node and print CID + SHA-256
   lns-browser publish ./my-site --name helloworld --title "Hello World"

   # 2. Commit CID + SHA-256 on chain using the Names CLI (uses your wallet)
   names profile helloworld --cid <ROOT_CID> --set cid.sha256=<SHA256> --set cid.type=single
   ```

3. **Localhost HTTP API (`POST http://127.0.0.1:7777/api/publish`):**
   ```json
   {
     "name": "helloworld",
     "title": "Hello World",
     "files": {
       "/index.html": "<!doctype html>..."
     }
   }
   ```
   Returns `{ ok, mode, rootCid, sha256, cidUrl, namesCommand, deepLink }`.

4. **Visual WYSIWYG Builder:**
   Open `http://127.0.0.1:7777/editor` (source: `src/ui/editor.html`) to build pages visually with live Browser + Basecamp previews, byte-budget gauge, pixel-art SVG generator, CID upload, and one-click Names deep-link publishing.

---

## 6. Pre-Publish Verification Checklist for Agents

Before handing a page to the user or publishing:
- [ ] **No external URLs** in `src=`, `href=` on `<link>`, CSS `url()`, or `<script>`.
- [ ] **Only `lns://`, `cid://`, relative paths, or `https://`** in `<a href>`.
- [ ] **Byte size verified:** `Buffer.byteLength(html, "utf8") <= 78000` if targeting on-chain `SetPage`.
- [ ] **Explicit colors:** `body { background: #...; color: #...; }` and `a { color: #...; }` set if a light or custom theme is intended.
- [ ] **Inline SVG validated:** no `<script>`, no `on*=` attributes, explicit `viewBox` and `fill`.
- [ ] **SHA-256 recorded:** when publishing to Logos Storage CID, always include both `cid` and `cid.sha256` (plus `cid.type`) so browsers show `SHA-256 ✓`.

---

## 7. Live chain data in LNS pages

Pages hosted on `lns://` run under a strict Content-Security-Policy (`connect-src 'self'`), which intentionally blocks direct `fetch("https://...")` requests to external hosts. To let explorers, dashboards, and app directories read live LEZ 0.4 chain state without weakening CSP, the LNS Browser exposes a **read-only chain door** on the page's own origin.

### The door

- **Endpoint:** `POST /_logos/rpc` (same origin; the browser's `<head>` prelude automatically maps root-relative `fetch()` paths to the page's `/<token>/` session prefix, and `connect-src 'self'` already permits it).
- **Discovery global:** Every HTML page served by the LNS Browser defines a read-only, non-configurable `window.__LNS_RPC__ = "/_logos/rpc"`.
- **Protocol:** Standard LEZ 0.4 JSON-RPC 2.0 over HTTP `POST` (`Content-Type: application/json`).
- **Limits:** Single JSON-RPC 2.0 request or a batch of at most **20** requests; maximum request body **16 KB**; rate-limited per site token (**20 requests/second, burst 40**); **10 s** upstream timeout; **4 MB** response cap. Upstream timeouts or non-200 HTTP failures are returned as standard JSON-RPC error objects.
- **Upstream URL:** Forwarded to the user's configured HTTPS RPC endpoint in LNS Browser Settings (default `https://lez.nameswallet.app/`, `https://` only). `getBlock` responses are cached by block number because finalized blocks never change.

### One-line pattern for pages

Use this pattern so the exact same build works both inside the LNS Browser and on the HTTPS web:

```js
const RPC = window.__LNS_RPC__ || 'https://lez.nameswallet.app/';

async function rpcCall(method, params = []) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || 'RPC error');
  return data.result;
}
```

### Method allowlist

Only these **7** read-only LEZ 0.4 methods are forwarded:

- `getAccount`
- `getAccountView`
- `getBlock`
- `getBlockRange` (capped at **100** blocks per call)
- `getLastBlockId`
- `getTransaction`
- `getChannelId`

### What is refused and why

- **Any method outside the allowlist** — including `bridge_faucet`, any `send*` or `submit*` method, signing/wallet methods, or unknown method names — is rejected locally with JSON-RPC error `"method not allowed in LNS pages"` and is **never** forwarded to the RPC. Static LNS pages must stay strictly read-only; transactions and signing belong in Basecamp apps behind explicit user approval.
- **`getBlockRange` spans over 100 blocks**, **batches over 20 requests**, **request bodies over 16 KB**, and **traffic exceeding the per-site rate limit** are refused locally with a JSON-RPC error to prevent abuse and denial-of-service against the user's RPC endpoint.
- **`POST` on any path other than `/_logos/rpc`** continues to return `405 Method Not Allowed`, and direct calls to external `https://` URLs continue to be blocked by CSP.

### Privacy note

Before forwarding an allowed call to the configured RPC URL, the browser strips all page and browser context: **no cookies, no `Origin`, no `Referer`, no wallet or user identity**, and a fixed generic `User-Agent` (`lns-browser-rpc/1.0`). Only the sanitized JSON-RPC body and `Content-Type: application/json` leave the browser.

As on the open web, **the configured RPC server still sees which blocks, transactions, and accounts a page reads** (along with the requester's network IP); nothing else leaves. Users who want full query privacy can point the RPC URL in LNS Browser Settings to their own HTTPS LEZ node.

---

## 8. Writing sites for the LNS static profile

By design, Basecamp's default LNS Browser renders pages **natively in Qt Quick** using **LNS Static Profile v1** (see [`STATIC-PROFILE.md`](./STATIC-PROFILE.md)) — with **no web engine**, **no JavaScript**, and **zero external network requests**. Every file (HTML, linked CSS, images, fonts) is verified by its Logos Storage CID and SHA-256 hash before a single pixel is drawn.

### What works

- **Semantic HTML:** `html`, `head`, `title`, `meta charset`, `link rel="stylesheet"` (site-local or `cid://`), `style`, `body`, `header`, `nav`, `main`, `section`, `article`, `aside`, `footer`, `div`, `span`, `h1`–`h6`, `p`, `a`, `strong`/`b`, `em`/`i`, `small`, `code`, `pre`, `blockquote`, `ul`/`ol`/`li`, `dl`/`dt`/`dd`, `table`/`caption`/`thead`/`tbody`/`tr`/`th`/`td`, `img`, `figure`/`figcaption`, `hr`, `br`, `details`/`summary` (native zero-JS disclosure toggle!), and safe inline `<svg>` (paths, rects, circles, polygons, `<defs>`/`<use>`).
- **Modern CSS layout & theming:**
  - Selectors: type, `.class`, `#id`, `*`, compound, descendant (`nav a`), child (`nav > a`), `:root`, `:hover` on links/boxes, specificity, `!important`, inline `style=""`, and inheritance.
  - Layout: `display: block | inline | inline-block | flex | grid | none`, `flex-direction`, `flex-wrap`, `gap` / `row-gap` / `column-gap`, `justify-content`, `align-items`, `flex: <n>`, `grid-template-columns` (`px`, `fr`, `repeat(n, ...)`, `repeat(auto-fit, minmax(..., 1fr))`), `width`, `max-width`, `min-height`, `margin` (including `margin: 0 auto`), `padding`, `border`, `border-radius`.
  - Visuals & typography: `color`, `background-color`, `background: linear-gradient(...)`, `box-shadow`, `opacity`, `object-fit` on `img`, `font-size`, `font-weight`, `font-style`, `line-height`, `letter-spacing`, `text-align`, `text-decoration`, `text-transform`, and site-local `@font-face` fonts (`.ttf`, `.otf`, `.woff`, `.woff2` from the site's own verified files).
  - Responsive & dark mode: CSS custom properties (`--*` + `var(--name, fallback)`) and `@media (max-width / min-width / prefers-color-scheme: dark | light / prefers-contrast: more)` — automatically re-evaluated on resize, Basecamp theme switches and the system contrast setting. `prefers-reduced-motion` and `forced-colors` are always `no-preference` / `none` (Qt exposes no such setting).
- **Accessibility the browser keeps:** page text is selectable and copyable; "visually hidden" text (clip / 1px / offscreen / `sr-only`) stays for screen readers without being drawn; a skip link `<a href="#main">` works with the keyboard (Tab shows it, Enter moves to the element with `id="main"`); an image the browser refuses keeps its `alt` text; a `<caption>` names its table.

### Starter template

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>My LNS Site</title>
  <style>
    :root {
      --bg: #f8fafc; --card: #ffffff; --ink: #0f172a; --muted: #475569;
      --border: #cbd5e1; --accent: #1d4ed8;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b1120; --card: #111827; --ink: #f1f5f9; --muted: #94a3b8;
        --border: #334155; --accent: #60a5fa;
      }
    }
    body { margin: 0; padding: 28px 20px; background: var(--bg); color: var(--ink); font-family: sans-serif; }
    main { max-width: 880px; margin: 0 auto; }
    nav { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 24px; }
    nav > a { color: var(--accent); text-decoration: none; font-weight: 600; }
    nav > a:hover { text-decoration: underline; }
    .hero { background: linear-gradient(135deg, #0f172a, #1d4ed8); color: #ffffff; padding: 32px; border-radius: 14px; margin-bottom: 24px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 18px; }
    @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <main>
    <nav>
      <strong>My LNS Site</strong>
      <a href="lns://nameswallet">Names Wallet</a>
    </nav>
    <section class="hero">
      <h1>Hello from LNS Static Profile v1</h1>
      <p>Zero JavaScript. Zero web engine. Verified by SHA-256.</p>
    </section>
    <section class="grid">
      <article class="card"><h3>Fast</h3><p>Native Qt Quick rendering inside Basecamp.</p></article>
      <article class="card"><h3>Private</h3><p>No external requests or scripts ever run.</p></article>
      <article class="card"><h3>Verifiable</h3><p>Every asset is pinned to its CID &amp; SHA-256.</p></article>
    </section>
  </main>
</body>
</html>
```

### What is ignored and why (no scripts by design)

- **All JavaScript (`<script>`, `on*=` attributes, `javascript:` URLs):** Stripped and never executed. Embedded web engines carry a huge privacy and security attack surface (fingerprinting, JIT/renderer CVEs, covert network beacons). LNS sites are static documents by design; interactive disclosures work via native `<details>`/`<summary>` and multi-page navigation via plain `<a href>`.
- **External subresources (`https://` stylesheets, images, fonts, CSS `url(https://...)`, `@import`):** Ignored and never fetched, preventing IP/tracking leaks to third-party servers. Bundle all CSS, images, and fonts inside your site CID (or inline `<style>`, `<svg>`, and `data:image/*`).
- **Forms and embeds (`<form>`, `<input>`, `<iframe>`, `<object>`, `<embed>`, `<canvas>`):** Ignored safely.
- **Video and audio (`<video>`, `<audio>`, `<source>`, `<track kind="captions">`):** Same-site files only. Basecamp shows a card with the poster, title and size; Play downloads the whole file, checks its SHA-256 and opens it in the computer's default player (nothing autoplays). Keep files under 50 MB (the default limit), give the element an `aria-label` or `title`, and add a WebVTT captions track and a transcript on the page.
- **Unsupported CSS selectors/properties** (e.g. `position: fixed/absolute`, CSS animations/transforms, `::before`/`::after`, `:nth-child()`): Ignored gracefully without breaking surrounding layout.

---

## 9. Files on LEZ (`lez-chunk`)

When a file is stored permanently on LEZ v0.4.1 with `lez-chunk`, bind its 64-hex manifest transaction hash to an LNS name:

```bash
names set-text <name> chunk <handle>
# Optional override if using a non-default lez-chunk deployment:
names set-text <name> chunk.program <program_id>
```

- **No Logos Storage required:** LNS Browser fetches the manifest and piece transactions directly from the active network profile's LEZ RPC, accepting any program in the profile's `programs.lez_chunk` list (on `lez-testnet`: format 1 `G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE` and format 2 `Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb`; the list lives in `networks/lez-testnet.json` and its copy `basecamp-module/rust-lib/networks/lez-testnet.json`), with every piece on the manifest's program. It verifies every public transaction, Merkle leaf and Merkle root over the stored bytes, decompresses format 2 zstd files capped at `original_size`, checks the length and whole-file SHA-256, and caches the verified stored bytes by Merkle root.
- **Formats:** lez-chunk format 1 (raw, pieces <= 64 KiB) and format 2 (pieces <= 448 KiB, `encoding` 0 = raw or 1 = zstd of the whole file, `original_size`); other versions and encodings are refused.
- **Inline images in `lez-chunk` HTML:** HTML files hosted via `lez-chunk` may reference other `lez-chunk` images with `<img src="lezchunk:<64-hex-handle>" alt="...">` (strictly `<img>` only; external URLs and scripts remain stripped).
- **Supported MIME types:** `text/html` / `application/xhtml+xml` (LNS Static Profile v1), `application/pdf` (rendered natively page-by-page via bundled poppler tools and `SandboxImages`, with Save fallback), `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/svg+xml` (≤ 64 KiB, sanitized to Canvas ops), `text/plain`, and a verified download card (**Save to Downloads**) for any other MIME type.
- **Browser limits:** `<= 128 MiB` per file (stored and original size), `<= 128` pieces per page view (HTML + referenced `lezchunk:` images combined), `<= 4` concurrent RPC calls. Any failed check shows **"This file failed its check on LEZ"** and renders nothing.

