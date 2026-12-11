# LNS Static Profile v1 (`STATIC-PROFILE.md`)

**LNS Static Profile v1** is the native, script-free rendering profile for `lns://` websites inside Basecamp's `lns_browser` (direct `cid://` navigation is refused because bare CIDs have no pinned SHA-256 hash).

Every page is rendered natively with **Qt Quick** (`Rectangle`, `Text`, `Image`, `Canvas`, `Column`, `Row`, `Flow`, `GridLayout`, `Flickable`) inside the Basecamp tab — with **no web engine**, **no JavaScript engine for pages**, and **no network requests from pages**. Every file from Logos Storage (HTML, CSS, images, fonts) is checked against the SHA-256 pinned in the LNS record (or its folder list) returned by your LEZ RPC before use — only the pinned SHA-256 is verified, never the CID multihash. Small on-chain pages (`SetPage`) and name icons come directly from the LNS record through the RPC.

Anything outside this profile is **dropped or ignored safely**: never executed and never fetched.

---

## 1. Security Invariants

1. **No page JavaScript ever.** `<script>`, `javascript:` URLs, inline event handlers (`on*=`), `expression()`, and all scripting APIs are stripped and never executed. There is no JavaScript engine for pages (Qt Quick's own runtime runs only the browser interface).
2. **No external or unpinned subresources.** External `http://`, `https://`, and `//` URLs and `cid://` references are refused in `<link>`, `<img>`, `<video>`, `<audio>`, `<source>`, `<track>`, `@font-face`, and CSS. CSS `url(...)` is accepted **only inside `@font-face`** (dropped in all other declarations, even for site-relative paths). Only verified site-relative paths that resolve to a SHA-256-pinned entry and safe inline `data:` assets are loaded.
3. **Hyperlinks (`<a>`).**
   - `lns://...` and site-relative paths navigate inside the browser.
   - `cid://...` links are parsed in markup, but **direct `cid://` navigation is refused** because bare CIDs have no pinned SHA-256 hash and CID multihashes are never verified.
   - `https://...` (well-formed, no embedded credentials) opens a click-to-confirm bar (`Open in Browser` / `Copy Link`) and is never auto-fetched.
   - Same-page fragment-only anchors (`#top`) are kept only in the Names Browser's static renderer, where they scroll to and focus the element with that `id` (skip links, tables of contents); ids are ASCII letters, digits, `-`, `_`, `.`, `:`. `http://`, `javascript:`, `data:`, `file:`, `mailto:`, `basecamp:`, and credentialed URLs are stripped.
4. **Content integrity.** Every root list, folder list, page, stylesheet, image, font, video or audio file, captions file and binary download fetched from Logos Storage must have a pinned SHA-256 hash in the LNS record (or its folder list) returned by your LEZ RPC and is checked against that SHA-256 before being shown, cached, or saved (entries or roots without a pinned SHA-256 are refused). **Only SHA-256 is checked — the CID multihash is never verified** (CIDs are checked only for 8–128 ASCII alphanumeric syntax). Small on-chain pages and avatars come directly from the LNS record through the RPC.
5. **Resource caps.** Inputs exceeding profile caps are safely truncated or rejected without crashing or stalling Basecamp.

### Resource Caps

| Limit | Value | Scope |
| --- | --- | --- |
| `MAX_HTML_BYTES` | 512 KiB | Input HTML document |
| `MAX_CSS_BYTES` | 256 KiB | Combined `<style>` + linked stylesheets |
| `MAX_NODES` | 6,000 | Parsed DOM nodes per page |
| `MAX_DEPTH` | 64 | Maximum DOM nesting depth |
| `MAX_CSS_RULES` | 4,096 | Parsed CSS style rules |
| `MAX_CSS_DECLARATIONS` | 16,384 | Parsed CSS declarations per page |
| `MAX_SELECTORS_PER_RULE` | 64 | Selectors per CSS rule (max 16 parts per selector) |
| `MAX_STYLESHEETS` | 16 | Linked `<link rel="stylesheet">` files per page |
| `MAX_FONTS` | 16 | `@font-face` declarations per page |
| `MAX_VAR_DEPTH` | 8 | Recursive `var()` expansion limit |
| `MAX_CSS_VALUE_DEPTH` | 8 | Nesting depth for `calc()`, `repeat()`, and `color-mix()` |
| `MAX_SVG_BYTES` | 64 KiB | Per inline `<svg>` block or SVG image file |
| `MAX_SVG_OPS` | 256 | Drawing operations per SVG (1,024 ops and 128 KiB path data per page; 64 KiB path data, 128 `<defs>` entries, 64 `<use>` expansions, and 4,096 `polygon` tokens per SVG; 2,048 px max canvas dimension; 100:1 max `viewBox` aspect ratio) |
| `MAX_IMAGE_BYTES` | 4 MiB | Per verified raster image (`png`, `jpeg`, `gif`, `webp`; max 4,096 px per side, 16 MP per image, 64 MP per-page budget [note: cached images can bring counted pixels to ~128 MP, still capped at 16 MP/image and 2,048 px decode]; inline `data:image/*` capped at 256 KiB) |
| `MAX_FONT_BYTES` | 4 MiB | Per verified site font (**raw `ttf` and `otf` only**; `woff` and `woff2` are rejected by the font cache; inline `data:` font capped at 512 KiB) |
| Download buttons | 16 | Verified download buttons per page |
| Media size limit | 50 MB (Settings, 1–500 MB) | Per `video`/`audio` file, checked before the download when the site lists the size and again on the downloaded file; up to 32 media elements, 8 `source` and 8 `track` per element; WebVTT captions ≤ 512 KiB |
| `MAX_PDF_IFRAMES` | 4 | Same-site relative `.pdf` `<iframe>` elements per host page (must resolve in the site's links list / manifest; LEZ files up to 128 MiB; rendered page PNGs ≤ 6 MiB / 4,096 px / 16 MP, 20 s per-page timeout) |
| Link / URL length | 1,024 B / 2,048 B | Max link target / address length |

---

## 2. Supported HTML Elements

### Document & Metadata
| Element | Supported Attributes | Notes |
| --- | --- | --- |
| `html` | `lang`, `class`, `id` | Root container (`:root` matches `html`). `lang` (a plain BCP 47 tag) on `html` or any other element is kept: parts in another language than the page carry it in the render tree and say so in their accessible description ("Language: fr"); Qt 6.9 has no per-item language for screen readers |
| `head` | — | Parsed for `title`, `meta`, `link`, `style` |
| `title` | — | Page/tab title (capped at 200 chars) |
| `meta` | `charset` | UTF-8 declaration (other `meta` tags ignored; `http-equiv="refresh"` stripped) |
| `link` | `rel="stylesheet"`, `href` | Verified site-relative paths only; `cid://` and external URLs are refused |
| `style` | — | Inline CSS parsed in document order |

### Structure & Landmarks
`body`, `header`, `nav`, `main`, `section`, `article`, `aside`, `footer`, `div`, `span`

### Headings & Typography
`h1`, `h2`, `h3`, `h4`, `h5`, `h6`, `p`, `a`, `strong`, `b`, `em`, `i`, `small`, `code`, `pre`, `blockquote`, `br`, `hr`

### Lists & Definitions
`ul`, `ol`, `li`, `dl`, `dt`, `dd`

### Tables
`table`, `caption`, `thead`, `tbody`, `tr`, `th`, `td` (the first `caption` is drawn above the rows and names the table for screen readers; each cell's accessible name includes its column header)

### Media & Interactive Disclosure
| Element | Supported Attributes | Notes |
| --- | --- | --- |
| `img` | `src`, `alt`, `width`, `height`, `class`, `id`, `style` | Verified site-relative path (`png`, `jpeg`, `gif`, `webp`, or `svg` ≤ 64 KiB) or inline `data:image/(png\|jpeg\|gif\|webp);base64,...` (≤ 256 KiB); `cid://` and external URLs are refused |
| `figure`, `figcaption` | Global (`id`, `class`, `style`) | Block container + caption |
| `details`, `summary` | `open` (on `details`), global | Native zero-JS collapsible disclosure widget |
| `video`, `audio` | `src`, `poster` (on `video`), `width`, `height`, `title`, `aria-label`, global | Same-site files only (`cid://`, `data:` and outside URLs are refused). Drawn as a card: the poster (same-site, checked like any image), the title (`aria-label`, then `title`, then the file name), the file size when the site lists it, and a Play button. Play downloads the whole file (up to Settings > Media size limit, 50 MB by default), checks its SHA-256, and opens the checked copy in the computer's default player. `autoplay`, `preload`, `controls`, `loop` and `muted` are ignored: nothing starts until the user presses Play. The text inside the element (for browsers that cannot play) is not drawn. |
| `source` | `src`, `type` (inside `video`/`audio`) | The first same-site source is the one played; others are ignored |
| `track` | `kind="captions"`, `src`, `srclang`, `label`, `default` | Same-site WebVTT (≤ 512 KiB). A Captions button shows the checked file as text in the browser; the system player is not given the track. Other kinds are ignored |
| `iframe` | `src`, `title`, `class`, `width`, `height`, `loading` | Kept **only** when `src` is a same-site relative path ending in `.pdf` (case-insensitive) with no scheme, no `//`, no `..`, no query (`?`) or fragment (`#`), and resolves to a verified file in the site's links list or manifest (at most 4 per page; inner fallback content and all other attributes such as `srcdoc`, `sandbox`, `allow` are stripped). Shown natively as an embedded PDF viewer block (sized by `width`/`height` or page width × 1.3), rendering verified pages lazily via bundled `pdfinfo`/`pdftoppm` and `SandboxImages`, or falling back to a "not rendered inline" card with Save. Every other `iframe`, `embed`, and `object` is dropped with its content |
| `svg` | `viewBox`, `width`, `height`, `fill`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `opacity`, `transform="translate(x,y)"`, `aria-label`, `class`, `id`, `style` | Safe geometric subset only: `svg`, `defs`, `g`, `path`, `use href="#id"`, `rect` (with `rx`/`ry`), `circle`, `polygon`. Rejected wholesale if text contains `<script`, `<foreignObject`, `<iframe`, `<embed`, `<object`, `<image`, `<animate`, `<set`, `<!ENTITY`, `<!DOCTYPE`, `javascript:`, `http://`, `https://`, `data:`, `file:`, `url(http`, `url(data`, or inline `on*=` (case-insensitive); standard `xmlns` and `xmlns:xlink` are allowed |

### Global Allowed Attributes
`id`, `class`, `style`, `aria-label` (plus `href` and `download` on `a`).

### Stripped / Ignored Elements
- **Stripped with content:** `script`, `object`, `embed`, `textarea`, `xmp`, `noembed`, `noframes`, `noscript`, `plaintext`, `math`, `template`, `canvas`, `input`, `select`, `button`, and every `iframe` outside the single allowed same-site relative `.pdf` rule above.
- **Ignored safely (content kept):** Any other HTML element (e.g. `form`, `label`, `u`, unknown custom tags) has its tag ignored while its inner text is drawn as ordinary text, without executing scripts or triggering network fetches.
- **Hidden content:** Boxes hidden by CSS with `display: none` or `visibility: hidden`/`collapse` (or an `absolute`/`fixed` box at `opacity: 0`) are dropped. Content hidden with the "visually hidden" patterns (`clip`, `clip-path: inset(50%)`, 1×1 `overflow: hidden`, offscreen `absolute`/`fixed`, `sr-only`/`visually-hidden` classes) is kept for screen readers but never drawn: a hidden link (such as a skip link) is in the Tab order and shows itself while focused.
- **Refused images:** An `img` the client will not load (outside URL, unsupported or bad `data:`) keeps its `alt` text as a placeholder, drawn like an image that failed to load; with an empty or missing `alt` it is dropped.

---

## 3. Supported CSS

### Selectors & Specificity
| Selector | Example | Specificity `(id, class, type)` |
| --- | --- | --- |
| Universal | `*` | `(0, 0, 0)` |
| Type | `h1`, `nav`, `a` | `(0, 0, 1)` |
| Class | `.card`, `.btn-primary` | `(0, 1, 0)` |
| ID | `#hero` | `(1, 0, 0)` |
| `:root` | `:root` | `(0, 1, 0)` (matches `html`) |
| `:hover` | `a:hover`, `.card:hover` | `(0, 1, 0)` (applied on pointer hover for links/boxes) |
| Compound | `div.card#featured` | Sum of simple parts |
| Descendant | `nav a`, `.grid .card p` | Sum of compounds |
| Child | `nav > a`, `.list > li` | Sum of compounds |
| Selector list | `h1, h2, .title` | Evaluated independently per selector |

Unsupported pseudo-classes/pseudo-elements (e.g. `::before`, `::after`, `:nth-child(...)`), attribute selectors, and sibling combinators are ignored safely without matching unintended elements.

### Cascade & Inheritance
- Cascade order: UA defaults → author stylesheets (`<link>` and `<style>` in document order) → inline `style=""` → `!important` declarations. Ties are broken by specificity, then source order.
- Inherited properties: `color`, `font-family`, `font-size`, `font-weight`, `font-style`, `line-height`, `letter-spacing`, `text-align`, `text-transform`, and custom properties (`--*`).

### CSS Custom Properties (`var()`)
- Define custom properties on `:root` or any ancestor: `--accent: #0055ff;`.
- Reference with `var(--accent)` or `var(--accent, #2563eb)`.
- Nested `var()` references resolve up to depth 8 with cycle protection.

### `@media` Queries
- Supported features:
  - `(max-width: <length>)` (`px`, `rem`, `em`)
  - `(min-width: <length>)` (`px`, `rem`, `em`)
  - `(prefers-color-scheme: dark)` and `(prefers-color-scheme: light)`
  - `(prefers-contrast: more | no-preference)`: `more` when the system asks for more contrast (macOS "Increase contrast", read through Qt 6.10+), Basecamp's high-contrast theme is on, or the browser's Settings > More contrast is on
  - `(prefers-reduced-motion: reduce | no-preference)`: `reduce` when the browser's Settings > Reduce motion is on (Basecamp's Qt 6.9 cannot read the system setting), else `no-preference`; the setting also stops the browser's own animations
  - `(forced-colors: active | none)`: always `none` (the browser never forces colours)
- Conditions may be combined with `and` (and comma-separated OR lists), with optional `screen` / `all` media types.
- Basecamp re-evaluates `@media` rules automatically when the viewport resizes, Basecamp's theme changes, or the system contrast setting changes.

### `@font-face`
```css
@font-face {
  font-family: "SiteDisplay";
  src: url("./fonts/site-display.ttf") format("truetype");
  font-weight: 400;
  font-style: normal;
}
```
- `src` URLs are restricted strictly to **verified site-relative paths** or **inline base64 `data:` font URLs** (≤ 512 KiB). `cid://` and external URLs (`http://`, `https://`, `//`) are rejected. `@font-face` is the only place in CSS where `url(...)` is accepted.
- Although the CSS parser recognizes `data:font/(ttf|otf|woff|woff2)` prefixes (as well as `application/x-font-ttf` and `application/font-woff`), the core font cache/isolator (`sanitize_and_isolate_font` in `cache.rs`) **rejects WOFF and WOFF2** and loads **raw TrueType (`.ttf`) and OpenType (`.otf`) SFNT files only**.
- Font bytes are SHA-256 verified (for Storage files), magic-byte validated as raw TTF/OTF, checked against reserved system and interface family names, isolated by rewriting the `name` table to `lns-<first 12 hex of SHA-256>`, cached locally by SHA-256, and loaded via Qt Quick `FontLoader`.

### Supported CSS Properties

| Category | Properties | Supported Values |
| --- | --- | --- |
| **Colors & Backgrounds** | `color`, `background-color`, `background` | `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`, `hsla()`, named CSS colors, `transparent`, `currentColor`; `background` also supports `linear-gradient([angle \| to <side>], stop1, stop2, ...)` |
| **Typography** | `font-family`, `font-size`, `font-weight`, `font-style`, `line-height`, `letter-spacing`, `text-align`, `text-decoration`, `text-transform` | Site `@font-face` families + generics (`sans-serif`, `serif`, `monospace`, `system-ui`, `ui-sans-serif`, `ui-serif`, `ui-monospace`); sizes in `px`/`rem`/`em`/`%`; weights `normal`/`bold`/`100`–`900`; styles `normal`/`italic`/`oblique`; unitless/`px`/`em`/`%` line-height; `left`/`center`/`right`/`justify`; `none`/`underline`/`line-through`; `none`/`uppercase`/`lowercase`/`capitalize` |
| **Box Model** | `margin`, `margin-top/right/bottom/left`, `padding`, `padding-top/right/bottom/left`, `border`, `border-width/color/style`, `border-top/right/bottom/left`, `border-radius` | 1–4 value shorthands in `px`/`rem`/`em`; `margin: 0 auto` horizontal centering; solid borders; single canonical radius (pill `9999px` / `50%` supported) |
| **Sizing** | `width`, `max-width`, `min-width`, `height`, `min-height`, `max-height` | `px`, `rem`, `em`, `%`, `vw`, `auto` |
| **Layout** | `display`, `flex-direction`, `flex-wrap`, `gap`, `row-gap`, `column-gap`, `justify-content`, `align-items`, `flex` (`flex: <n>`) | `display`: `block`, `inline`, `inline-block`, `flex`, `grid`, `none`; `flex-direction`: `row`, `column`; `flex-wrap`: `nowrap`, `wrap`; `justify-content`: `flex-start`, `center`, `flex-end`, `space-between`, `space-around`, `space-evenly`; `align-items`: `stretch`, `flex-start`, `center`, `flex-end` |
| **CSS Grid** | `grid-template-columns` | Fixed `px`, proportional `fr`, `auto`, `repeat(n, <track>)`, `repeat(auto-fit\|auto-fill, minmax(<px>, 1fr))` |
| **Visual Effects** | `opacity`, `box-shadow` | `opacity`: `0`–`1`; `box-shadow`: `offset-x offset-y [blur] [spread] color` or `none` (rendered as native drop-shadow layer) |
| **Images** | `object-fit` | `contain`, `cover`, `fill`, `none`, `scale-down` |
| **Lists** | `list-style`, `list-style-type` | `none`, `disc`, `circle`, `square`, `decimal` |

### Rejected CSS Constructs
Any declaration containing `url(...)` outside `@font-face` (even for a site-relative path — there are no CSS background images), `http://`, `https://`, `@import`, `expression()`, or `javascript:`, as well as unsupported properties and at-rules, is dropped.

---

## 4. Render Tree JSON Contract (`version: 1`)

`lns_browser_core.render_static_page(html, stylesheets_json, site_base, path, viewport_width, color_scheme)` returns:

```json
{
  "version": 1,
  "title": "Page Title",
  "viewport_width": 960,
  "color_scheme": "dark",
  "truncated": false,
  "page_bg": "#0f172a",
  "page_bg_gradient": null,
  "page_color": "#e2e8f0",
  "stylesheets": [{ "src_path": "/styles.css", "src_cid": null }],
  "fonts": [{ "family": "SiteDisplay", "src_path": "/fonts/site.ttf", "src_cid": null, "data_uri": null, "file_url": null, "weight": "400", "style": "normal" }],
  "images": [{ "src_path": "/hero.png", "src_cid": null }],
  "pdfs": ["/farewell.pdf"],
  "is_pdf_host": true,
  "downloads": [],
  "root": {
    "kind": "box",
    "tag": "body",
    "style": { "...resolved CSS properties..." },
    "children": []
  }
}
```

(`src_cid` remains in the schema for compatibility but is never fetched; `cid://` subresources are refused.)

Node kinds:
- `"box"` — Container box (`block`, `flex`, `grid`, `inline-block`), optional `href`, optional `list_marker`, `style`, `children`.
- `"text"` — Inline text group with structured `runs: TextRun[]`, pre-sanitized `rich_html`, `style`, and optional single-link `href`.
- `"image"` — Verified image with `src_path`, `src_cid`, `data_uri`, `alt`, `natural_width`, `natural_height`, `style`, optional `href`.
- `"svg"` — Safe inline SVG Canvas ops (`vb_x/y/w/h`, `width`, `height`, `alt`, `ops`, `style`, optional `href`).
- `"hr"` — Horizontal rule (`style`).
- `"details"` — Collapsible disclosure (`open`, `summary`, `children`, `style`).
- `"table"` — Structured table (`children` of `tr` rows containing `th`/`td` cell boxes, `style`).
- `"pdf"` — Embedded same-site PDF viewer block from an allowed `<iframe src="...pdf">` (`src_path`, `src_cid`, `pdf_sha256`, `pdf_filename`, `pdf_source`, `file_size`, `aria_label`, `natural_width`, `natural_height`, `loading`, `style`).
