# LNS Static Profile v1 (`STATIC-PROFILE.md`)

**LNS Static Profile v1** is the native, script-free rendering profile for `lns://` and `cid://` websites inside Basecamp's `lns_browser`.

Every page is rendered natively with **Qt Quick** (`Rectangle`, `Text`, `Image`, `Canvas`, `Column`, `Row`, `Flow`, `GridLayout`, `Flickable`) inside the Basecamp tab — with **no web engine**, **no JavaScript**, and **zero external network requests**. Every site file (HTML, CSS, images, fonts) is fetched from Logos Storage (or on-chain `SetPage`) and verified by its CID and SHA-256 commitment before use.

Anything outside this profile is **ignored safely**: never executed, never fetched, and never allowed to leak data outside Basecamp.

---

## 1. Security Invariants

1. **No JavaScript ever.** `<script>`, `javascript:` URLs, inline event handlers (`on*=`), `expression()`, and all scripting APIs are stripped and never executed.
2. **No external subresources.** External `http://` and `https://` URLs are forbidden in `<link>`, `<img>`, `@font-face`, and CSS `url(...)`. Only verified site-local relative paths, `cid://` references, and safe inline `data:` assets are loaded.
3. **Hyperlinks (`<a>`).**
   - `lns://...`, `cid://...`, and site-relative paths navigate inside the browser.
   - `https://...` (well-formed, no embedded credentials) opens a click-to-confirm bar (`Open in Browser` / `Copy Link`) and is never auto-fetched.
   - `http://`, `javascript:`, `data:`, `file:`, `mailto:`, `basecamp:`, and credentialed URLs are stripped.
4. **Content integrity.** Every fetched page, stylesheet, image, font, and binary download is verified against its CID and pinned SHA-256 hash when present.
5. **Resource caps.** Inputs exceeding profile caps are safely truncated or rejected without crashing or stalling Basecamp.

### Resource Caps

| Limit | Value | Scope |
| --- | --- | --- |
| `MAX_HTML_BYTES` | 512 KiB | Input HTML document |
| `MAX_CSS_BYTES` | 256 KiB | Combined `<style>` + linked stylesheets |
| `MAX_NODES` | 6,000 | Parsed DOM nodes per page |
| `MAX_DEPTH` | 64 | Maximum DOM nesting depth |
| `MAX_CSS_RULES` | 4,096 | Parsed CSS style rules |
| `MAX_STYLESHEETS` | 16 | Linked `<link rel="stylesheet">` files per page |
| `MAX_FONTS` | 16 | `@font-face` declarations per page |
| `MAX_VAR_DEPTH` | 8 | Recursive `var()` expansion limit |
| `MAX_SVG_BYTES` | 64 KiB | Per inline `<svg>` block (max 512 draw ops) |
| `MAX_IMAGE_BYTES` | 4 MiB | Per verified raster image (`png`, `jpeg`, `gif`, `webp`) |
| `MAX_FONT_BYTES` | 4 MiB | Per verified site font (`ttf`, `otf`, `woff`, `woff2`) |

---

## 2. Supported HTML Elements

### Document & Metadata
| Element | Supported Attributes | Notes |
| --- | --- | --- |
| `html` | `lang`, `class`, `id` | Root container (`:root` matches `html`) |
| `head` | — | Parsed for `title`, `meta`, `link`, `style` |
| `title` | — | Page/tab title (capped at 200 chars) |
| `meta` | `charset` | UTF-8 declaration (other `meta` tags ignored; `http-equiv="refresh"` stripped) |
| `link` | `rel="stylesheet"`, `href` | Site-local relative paths or `cid://` only; external URLs ignored |
| `style` | — | Inline CSS parsed in document order |

### Structure & Landmarks
`body`, `header`, `nav`, `main`, `section`, `article`, `aside`, `footer`, `div`, `span`

### Headings & Typography
`h1`, `h2`, `h3`, `h4`, `h5`, `h6`, `p`, `a`, `strong`, `b`, `em`, `i`, `small`, `code`, `pre`, `blockquote`, `br`, `hr`

### Lists & Definitions
`ul`, `ol`, `li`, `dl`, `dt`, `dd`

### Tables
`table`, `thead`, `tbody`, `tr`, `th`, `td`

### Media & Interactive Disclosure
| Element | Supported Attributes | Notes |
| --- | --- | --- |
| `img` | `src`, `alt`, `width`, `height`, `class`, `id`, `style` | Verified site-relative path, `cid://`, or `data:image/(png\|jpeg\|gif\|webp);base64,...` |
| `figure`, `figcaption` | Global (`id`, `class`, `style`) | Block container + caption |
| `details`, `summary` | `open` (on `details`), global | Native zero-JS collapsible disclosure widget |
| `svg` | `viewBox`, `width`, `height`, `fill`, `aria-label`, `class`, `id`, `style` | Safe geometric subset only: `<defs>`, `<path>`, `<use href="#id">`, `<rect>`, `<circle>`, `<polygon>`, `translate(x,y)`, `fill`, `opacity`. Scripts, `<foreignObject>`, `<image>`, `<animate>`, `<set>`, external URLs, and `on*=` reject the SVG |

### Global Allowed Attributes
`id`, `class`, `style`, `aria-label` (plus `href` and `download` on `a`).

### Stripped / Ignored Elements
- **Stripped with content:** `script`, `iframe`, `object`, `embed`, `textarea`, `xmp`, `noembed`, `noframes`, `noscript`, `plaintext`, `math`, `template`, `canvas`, `audio`, `video`, `source`, `track`, `input`, `select`.
- **Ignored safely:** Any other HTML element (e.g. `form`, `button`, unknown custom tags) is ignored safely without executing scripts or triggering network fetches.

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

Unsupported pseudo-classes/pseudo-elements (e.g. `::before`, `::after`, `:nth-child(...)`) are ignored safely without matching unintended elements.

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
- Conditions may be combined with `and` (and comma-separated OR lists), with optional `screen` / `all` media types.
- Basecamp re-evaluates `@media` rules automatically when the viewport resizes or Basecamp's light/dark theme changes.

### `@font-face`
```css
@font-face {
  font-family: "SiteDisplay";
  src: url("./fonts/site-display.ttf") format("truetype");
  font-weight: 400;
  font-style: normal;
}
```
- `src` URLs are restricted strictly to **verified site-local paths**, **`cid://`**, or **inline `data:font/(ttf|otf|woff|woff2);base64,...`**.
- Font bytes are magic-byte validated (`ttf`, `otf`, `woff`, `woff2`), SHA-256 verified, cached locally by hash, and loaded via Qt Quick `FontLoader`.
- External URLs (`http://`, `https://`, `//`) are rejected.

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

### Rejected CSS Constructs
`url(http://...)`, `url(https://...)`, `@import`, `expression()`, `javascript:`, and unsupported properties/at-rules are safely ignored.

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
  "downloads": [],
  "root": {
    "kind": "box",
    "tag": "body",
    "style": { "...resolved CSS properties..." },
    "children": []
  }
}
```

Node kinds:
- `"box"` — Container box (`block`, `flex`, `grid`, `inline-block`), optional `href`, optional `list_marker`, `style`, `children`.
- `"text"` — Inline text group with structured `runs: TextRun[]`, pre-sanitized `rich_html`, `style`, and optional single-link `href`.
- `"image"` — Verified image with `src_path`, `src_cid`, `data_uri`, `alt`, `natural_width`, `natural_height`, `style`, optional `href`.
- `"svg"` — Safe inline SVG Canvas ops (`vb_x/y/w/h`, `width`, `height`, `alt`, `ops`, `style`, optional `href`).
- `"hr"` — Horizontal rule (`style`).
- `"details"` — Collapsible disclosure (`open`, `summary`, `children`, `style`).
- `"table"` — Structured table (`children` of `tr` rows containing `th`/`td` cell boxes, `style`).
