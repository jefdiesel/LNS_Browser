//! Native, script-free HTML + CSS layout/render tree engine for **LNS Static Profile v1**.
//!
//! Security & architecture:
//! - Parses HTML into a bounded DOM arena (`MAX_NODES`, `MAX_DEPTH`, `MAX_HTML_BYTES`).
//! - Strips `<script>`, `<iframe>`, `<object>`, `<embed>`, form controls, event handlers, and all
//!   external subresource fetches (`http://`, `https://`, `//`, `file:`, `javascript:`).
//! - Collects CSS from verified site-local `<link rel="stylesheet">` files and `<style>` blocks
//!   (`MAX_CSS_BYTES`, `MAX_CSS_RULES`).
//! - Evaluates `@media` (`max-width`, `min-width`, `prefers-color-scheme`) against the live
//!   viewport width and Basecamp theme color scheme.
//! - Resolves selectors (type, `.class`, `#id`, `*`, `:root`, `:hover`, compound, descendant,
//!   child), cascade specificity, `!important`, inline `style=""`, CSS custom properties (`var()`),
//!   and property inheritance.
//! - Outputs a clean JSON render tree (`StaticDocument`) drawn natively by Qt Quick (`StaticPage.qml`).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use serde_json::{json, Value};

use crate::sanitize::{
    decode_entities, extract_attr, extract_download_link, find_raw_close, find_tag_end,
    has_attr_flag, markdown_to_safe_html, memchr, normalize_site_path, parse_px_u32, push_escaped,
    resolve_safe_link, sanitize_svg_ops_with_fill, DownloadLink, SvgOp,
};
use crate::storage::is_valid_cid;

pub const MAX_HTML_BYTES: usize = 512 * 1024;
pub const MAX_CSS_BYTES: usize = 256 * 1024;
pub const MAX_NODES: usize = 6000;
pub const MAX_DEPTH: usize = 64;
pub const MAX_CSS_RULES: usize = 4096;
pub const MAX_TOTAL_CSS_DECLS: usize = 16_384;
pub const MAX_SELECTORS_PER_RULE: usize = 64;
pub const MAX_SELECTOR_PARTS: usize = 16;
pub const MAX_CSS_VALUE_DEPTH: usize = 8;
pub const MAX_STYLESHEETS: usize = 16;
pub const MAX_FONTS: usize = 16;
pub const MAX_VAR_DEPTH: usize = 8;
pub const MAX_VAR_VALUE_BYTES: usize = 4096;
pub const MAX_VAR_EXPANSIONS: usize = 64;
pub const MAX_NODE_CUSTOM_VARS: usize = 256;
pub const MAX_NODE_CUSTOM_VARS_BYTES: usize = 32 * 1024;
pub const MAX_MATCHED_DECLS_PER_NODE: usize = 512;
pub const MAX_TOTAL_STYLE_DECL_EVALS: usize = 250_000;
pub const MAX_TOTAL_SELECTOR_CHECKS: usize = 2_000_000;
pub const MAX_PAGE_DOWNLOADS: usize = 16;
pub const MAX_PAGE_SVG_OPS: usize = 1024;
pub const MAX_PAGE_SVG_PATH_BYTES: usize = 128 * 1024;
pub const MAX_PAGE_MEDIA: usize = 32;
pub const MAX_MEDIA_SOURCES: usize = 8;
pub const MAX_MEDIA_TRACKS: usize = 8;
/// Maximum same-site `.pdf` `<iframe>` elements kept per host page (matches the LNS web gateway).
pub const MAX_PDF_IFRAMES: usize = 4;
const MAX_TITLE: usize = 200;
const MAX_DATA_IMG_BYTES: usize = 256 * 1024;
const MAX_DATA_FONT_BYTES: usize = 512 * 1024;

const ALLOWED_TAGS: [&str; 50] = [
    "html", "head", "title", "meta", "link", "style", "body", "header", "nav", "main", "section",
    "article", "aside", "footer", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6", "p", "a",
    "strong", "b", "em", "i", "small", "code", "pre", "blockquote", "ul", "ol", "li", "dl", "dt",
    "dd", "table", "thead", "tbody", "tr", "th", "td", "img", "figure", "figcaption", "hr", "br",
    "caption",
];

const EXTRA_ALLOWED_TAGS: [&str; 8] = [
    "details", "summary", "svg", "video", "audio", "source", "track", "iframe",
];

const VOID_TAGS: [&str; 7] = ["br", "hr", "img", "meta", "link", "source", "track"];

const STRIP_CONTENT_TAGS: [&str; 15] = [
    "script", "object", "embed", "textarea", "xmp", "noembed", "noframes", "noscript",
    "plaintext", "math", "template", "canvas", "input", "select", "button",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColorScheme {
    Light,
    Dark,
}

impl ColorScheme {
    /// "dark" (optionally followed by ";contrast=more;..." media preferences) -> Dark, else Light
    pub fn from_str_lossy(s: &str) -> Self {
        if s.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("dark") {
            Self::Dark
        } else {
            Self::Light
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

/// The reader's accessibility settings for `@media` queries, as far as the app can read them.
/// Default (all false) is "no-preference" / "none".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MediaPrefs {
    /// `prefers-contrast: more` (system "Increase contrast" or the high-contrast theme)
    pub contrast_more: bool,
    /// `forced-colors: active`
    pub forced_colors: bool,
    /// `prefers-reduced-motion: reduce`
    pub reduced_motion: bool,
}

impl MediaPrefs {
    /// Reads the preferences after the colour scheme in the `color_scheme` module parameter,
    /// e.g. "dark;contrast=more;forced-colors=active;reduced-motion=reduce". Unknown or
    /// missing entries mean no preference, so a plain "dark" / "light" keeps working.
    pub fn from_scheme_param(s: &str) -> Self {
        let mut p = Self::default();
        for tok in s.split(';').skip(1).take(8) {
            match tok.trim().to_ascii_lowercase().as_str() {
                "contrast=more" => p.contrast_more = true,
                "forced-colors=active" => p.forced_colors = true,
                "reduced-motion=reduce" => p.reduced_motion = true,
                _ => {}
            }
        }
        p
    }
}

#[derive(Debug, Clone)]
pub struct RenderOptions {
    pub site_base: String,
    pub current_path: String,
    pub viewport_width: f64,
    pub color_scheme: ColorScheme,
    pub media: MediaPrefs,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            site_base: String::new(),
            current_path: "/".to_owned(),
            viewport_width: 960.0,
            color_scheme: ColorScheme::Light,
            media: MediaPrefs::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SiteAssetRef {
    pub src_path: Option<String>,
    pub src_cid: Option<String>,
    pub src_chunk: Option<String>,
}

/// Same-site media source candidate from `<video src>` / `<audio src>` / `<source src>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MediaSourceSpec {
    pub src_path: String,
    pub mime_type: Option<String>,
}

/// Same-site WebVTT caption track from `<track kind="captions" src="...">`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MediaTrackSpec {
    pub kind: String,
    pub src_path: String,
    pub srclang: Option<String>,
    pub label: Option<String>,
    pub is_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FontFaceSpec {
    pub family: String,
    pub private_family: Option<String>,
    pub src_path: Option<String>,
    pub src_cid: Option<String>,
    pub data_uri: Option<String>,
    pub file_url: Option<String>,
    pub weight: Option<String>,
    pub style: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GradientStop {
    pub color: String,
    pub pos: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LinearGradient {
    pub angle_deg: f64,
    pub stops: Vec<GradientStop>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BoxShadow {
    pub x: f64,
    pub y: f64,
    pub blur: f64,
    pub spread: f64,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GridTrack {
    pub kind: String, // "fr" | "px" | "auto"
    pub value: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedStyle {
    pub display: String,
    pub color: String,
    pub bg_color: Option<String>,
    pub bg_gradient: Option<LinearGradient>,
    pub font_family: String,
    pub font_size: f64,
    pub font_weight: u16,
    pub font_style: String,
    pub line_height: f64,
    pub letter_spacing: f64,
    pub text_align: String,
    pub text_decoration: String,
    pub text_transform: String,
    pub margin_top: f64,
    pub margin_right: f64,
    pub margin_bottom: f64,
    pub margin_left: f64,
    pub margin_auto_x: bool,
    pub margin_top_auto: bool,
    pub margin_right_auto: bool,
    pub margin_bottom_auto: bool,
    pub margin_left_auto: bool,
    pub padding_top: f64,
    pub padding_right: f64,
    pub padding_bottom: f64,
    pub padding_left: f64,
    pub border_width: f64,
    pub border_color: Option<String>,
    pub border_top_width: f64,
    pub border_top_color: Option<String>,
    pub border_right_width: f64,
    pub border_right_color: Option<String>,
    pub border_bottom_width: f64,
    pub border_bottom_color: Option<String>,
    pub border_left_width: f64,
    pub border_left_color: Option<String>,
    pub border_radius: f64,
    pub border_radius_pct: bool,
    pub width: Option<f64>,
    pub width_pct: Option<f64>,
    pub max_width: Option<f64>,
    pub min_width: Option<f64>,
    pub height: Option<f64>,
    pub min_height: Option<f64>,
    pub max_height: Option<f64>,
    pub flex_direction: String,
    pub flex_wrap: String,
    pub gap: f64,
    pub row_gap: f64,
    pub column_gap: f64,
    pub justify_content: String,
    pub align_items: String,
    pub align_self: String,
    pub align_content: String,
    pub flex_grow: f64,
    pub grid_cols: Vec<GridTrack>,
    pub opacity: f64,
    pub box_shadow: Option<BoxShadow>,
    pub object_fit: String,
    pub list_style_type: String,
    pub position: String,
    pub top: Option<f64>,
    pub right: Option<f64>,
    pub bottom: Option<f64>,
    pub left: Option<f64>,
    pub overflow: String,
    pub visibility: String,
    pub clip_hidden: bool,
    pub hover_color: Option<String>,
    pub hover_bg_color: Option<String>,
    pub hover_border_color: Option<String>,
    pub hover_border_bottom_color: Option<String>,
    pub hover_text_decoration: Option<String>,
    pub hover_opacity: Option<f64>,
}

impl ResolvedStyle {
    fn root_default(scheme: ColorScheme) -> Self {
        let (color, _bg) = match scheme {
            ColorScheme::Light => ("#18202c", "#ffffff"),
            ColorScheme::Dark => ("#e6edf7", "#0f172a"),
        };
        Self {
            display: "block".to_owned(),
            color: color.to_owned(),
            bg_color: None,
            bg_gradient: None,
            font_family: "sans-serif".to_owned(),
            font_size: 16.0,
            font_weight: 400,
            font_style: "normal".to_owned(),
            line_height: 1.5,
            letter_spacing: 0.0,
            text_align: "left".to_owned(),
            text_decoration: "none".to_owned(),
            text_transform: "none".to_owned(),
            margin_top: 0.0,
            margin_right: 0.0,
            margin_bottom: 0.0,
            margin_left: 0.0,
            margin_auto_x: false,
            margin_top_auto: false,
            margin_right_auto: false,
            margin_bottom_auto: false,
            margin_left_auto: false,
            padding_top: 0.0,
            padding_right: 0.0,
            padding_bottom: 0.0,
            padding_left: 0.0,
            border_width: 0.0,
            border_color: None,
            border_top_width: 0.0,
            border_top_color: None,
            border_right_width: 0.0,
            border_right_color: None,
            border_bottom_width: 0.0,
            border_bottom_color: None,
            border_left_width: 0.0,
            border_left_color: None,
            border_radius: 0.0,
            border_radius_pct: false,
            width: None,
            width_pct: None,
            max_width: None,
            min_width: None,
            height: None,
            min_height: None,
            max_height: None,
            flex_direction: "row".to_owned(),
            flex_wrap: "nowrap".to_owned(),
            gap: 0.0,
            row_gap: 0.0,
            column_gap: 0.0,
            justify_content: "flex-start".to_owned(),
            align_items: "stretch".to_owned(),
            align_self: "auto".to_owned(),
            align_content: "stretch".to_owned(),
            flex_grow: 0.0,
            grid_cols: Vec::new(),
            opacity: 1.0,
            box_shadow: None,
            object_fit: "contain".to_owned(),
            list_style_type: "disc".to_owned(),
            position: "static".to_owned(),
            top: None,
            right: None,
            bottom: None,
            left: None,
            overflow: "visible".to_owned(),
            visibility: "visible".to_owned(),
            clip_hidden: false,
            hover_color: None,
            hover_bg_color: None,
            hover_border_color: None,
            hover_border_bottom_color: None,
            hover_text_decoration: None,
            hover_opacity: None,
        }
    }

    fn inherit_from(parent: &Self) -> Self {
        let mut s = Self::root_default(ColorScheme::Light);
        s.color = parent.color.clone();
        s.font_family = parent.font_family.clone();
        s.font_size = parent.font_size;
        s.font_weight = parent.font_weight;
        s.font_style = parent.font_style.clone();
        s.line_height = parent.line_height;
        s.letter_spacing = parent.letter_spacing;
        s.text_align = parent.text_align.clone();
        s.text_transform = parent.text_transform.clone();
        s.list_style_type = parent.list_style_type.clone();
        s.visibility = parent.visibility.clone();
        s
    }

    fn text_child_of(parent: &Self) -> Self {
        let mut s = Self::inherit_from(parent);
        s.text_decoration = parent.text_decoration.clone();
        s.hover_color = parent.hover_color.clone();
        s.hover_text_decoration = parent.hover_text_decoration.clone();
        s
    }

    fn has_box_chrome(&self) -> bool {
        self.bg_color.is_some()
            || self.bg_gradient.is_some()
            || self.border_width > 0.0
            || self.border_top_width > 0.0
            || self.border_right_width > 0.0
            || self.border_bottom_width > 0.0
            || self.border_left_width > 0.0
            || self.box_shadow.is_some()
            || self.padding_top > 0.0
            || self.padding_right > 0.0
            || self.padding_bottom > 0.0
            || self.padding_left > 0.0
            || self.width.is_some()
            || self.width_pct.is_some()
            || self.max_width.is_some()
            || self.min_height.is_some()
            || self.height.is_some()
            || self.flex_grow > 0.0
            || self.margin_auto_x
            || self.margin_top_auto
            || self.margin_right_auto
            || self.margin_bottom_auto
            || self.margin_left_auto
            || self.hover_bg_color.is_some()
            || self.hover_border_color.is_some()
            || self.hover_border_bottom_color.is_some()
    }

    pub fn to_json(&self) -> Value {
        let grad = self.bg_gradient.as_ref().map(|g| {
            let stops: Vec<Value> = g
                .stops
                .iter()
                .map(|st| json!({ "color": st.color, "pos": st.pos }))
                .collect();
            json!({ "angle_deg": g.angle_deg, "stops": stops })
        });
        let shadow = self.box_shadow.as_ref().map(|sh| {
            json!({
                "x": sh.x,
                "y": sh.y,
                "blur": sh.blur,
                "spread": sh.spread,
                "color": sh.color,
            })
        });
        let grid_cols: Vec<Value> = self
            .grid_cols
            .iter()
            .map(|t| json!({ "kind": t.kind, "value": t.value }))
            .collect();
        json!({
            "display": self.display,
            "color": self.color,
            "bg_color": self.bg_color,
            "bg_gradient": grad,
            "font_family": self.font_family,
            "font_size": self.font_size,
            "font_weight": self.font_weight,
            "font_style": self.font_style,
            "line_height": self.line_height,
            "letter_spacing": self.letter_spacing,
            "text_align": self.text_align,
            "text_decoration": self.text_decoration,
            "text_transform": self.text_transform,
            "margin_top": self.margin_top,
            "margin_right": self.margin_right,
            "margin_bottom": self.margin_bottom,
            "margin_left": self.margin_left,
            "margin_auto_x": self.margin_auto_x,
            "margin_top_auto": self.margin_top_auto,
            "margin_right_auto": self.margin_right_auto,
            "margin_bottom_auto": self.margin_bottom_auto,
            "margin_left_auto": self.margin_left_auto,
            "padding_top": self.padding_top,
            "padding_right": self.padding_right,
            "padding_bottom": self.padding_bottom,
            "padding_left": self.padding_left,
            "border_width": self.border_width,
            "border_color": self.border_color,
            "border_top_width": self.border_top_width,
            "border_top_color": self.border_top_color,
            "border_right_width": self.border_right_width,
            "border_right_color": self.border_right_color,
            "border_bottom_width": self.border_bottom_width,
            "border_bottom_color": self.border_bottom_color,
            "border_left_width": self.border_left_width,
            "border_left_color": self.border_left_color,
            "border_radius": self.border_radius,
            "border_radius_pct": self.border_radius_pct,
            "width": self.width,
            "width_pct": self.width_pct,
            "max_width": self.max_width,
            "min_width": self.min_width,
            "height": self.height,
            "min_height": self.min_height,
            "max_height": self.max_height,
            "flex_direction": self.flex_direction,
            "flex_wrap": self.flex_wrap,
            "gap": self.gap,
            "row_gap": self.row_gap,
            "column_gap": self.column_gap,
            "justify_content": self.justify_content,
            "align_items": self.align_items,
            "align_self": self.align_self,
            "align_content": self.align_content,
            "flex_grow": self.flex_grow,
            "grid_cols": grid_cols,
            "opacity": self.opacity,
            "box_shadow": shadow,
            "object_fit": self.object_fit,
            "list_style_type": self.list_style_type,
            "position": self.position,
            "hover_color": self.hover_color,
            "hover_bg_color": self.hover_bg_color,
            "hover_border_color": self.hover_border_color,
            "hover_border_bottom_color": self.hover_border_bottom_color,
            "hover_text_decoration": self.hover_text_decoration,
            "hover_opacity": self.hover_opacity,
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct TextRun {
    pub text: String,
    pub href: Option<String>,
    pub aria_label: Option<String>,
    pub color: String,
    pub bg_color: Option<String>,
    pub font_family: String,
    pub font_size: f64,
    pub font_weight: u16,
    pub font_style: String,
    pub text_decoration: String,
    pub letter_spacing: f64,
    pub hover_color: Option<String>,
    pub is_br: bool,
    pub is_code: bool,
    /// Text that CSS hides with a "visually hidden" pattern (clip, 1px box, moved off screen):
    /// kept for screen readers (accessible names) but never drawn or copied.
    pub sr_only: bool,
}

impl TextRun {
    pub fn to_json(&self) -> Value {
        let mut v = json!({
            "text": self.text,
            "href": self.href,
            "aria_label": self.aria_label,
            "color": self.color,
            "bg_color": self.bg_color,
            "font_family": self.font_family,
            "font_size": self.font_size,
            "font_weight": self.font_weight,
            "font_style": self.font_style,
            "text_decoration": self.text_decoration,
            "letter_spacing": self.letter_spacing,
            "hover_color": self.hover_color,
            "is_br": self.is_br,
            "is_code": self.is_code,
        });
        if self.sr_only {
            v["sr_only"] = Value::Bool(true);
        }
        v
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RenderNode {
    pub kind: String, // "box" | "text" | "image" | "svg" | "hr" | "details" | "table" | "media"
    pub tag: String,
    pub style: Box<ResolvedStyle>,
    pub href: Option<String>,
    pub aria_label: Option<String>,
    pub list_marker: Option<String>,
    pub children: Vec<RenderNode>,
    pub runs: Vec<TextRun>,
    pub rich_html: Option<String>,
    pub src_path: Option<String>,
    pub src_cid: Option<String>,
    pub src_chunk: Option<String>,
    pub file_url: Option<String>,
    pub data_uri: Option<String>,
    pub alt: Option<String>,
    pub natural_width: Option<u32>,
    pub natural_height: Option<u32>,
    pub vb_x: Option<f64>,
    pub vb_y: Option<f64>,
    pub vb_w: Option<f64>,
    pub vb_h: Option<f64>,
    pub ops: Vec<SvgOp>,
    pub open: bool,
    /// details: the summary node; table: the caption node (JSON key "caption")
    pub summary: Option<Box<RenderNode>>,
    /// Visually hidden (clip / 1px / off screen): in the accessibility tree, never drawn.
    pub sr_only: bool,
    /// The element's id, so `#id` links on the same page can scroll and move focus to it.
    pub anchor_id: Option<String>,
    /// An image or media element the core refused (outside URL, cid://, bad data:).
    pub blocked: bool,
    /// The language of this part of the page (BCP 47 tag from the nearest `lang` attribute), only
    /// where it differs from the page's own `<html lang>` (see `apply_effective_lang`).
    pub lang: Option<String>,
    /// Ordered same-site sources for `kind == "media"` (`<video>` / `<audio>`).
    pub media_sources: Vec<MediaSourceSpec>,
    /// Same-site `<track kind="captions">` WebVTT tracks for `kind == "media"`.
    pub media_tracks: Vec<MediaTrackSpec>,
    /// Same-site poster image path for `<video poster="...">` (never external/cid/data).
    pub poster_path: Option<String>,
    /// Verified local `file://` URL for the poster image, if materialized.
    pub poster_file_url: Option<String>,
    /// Known byte size of the primary media file (from site manifest when available).
    pub file_size: Option<u64>,
    /// Whether `<video>`/`<audio>` had `loop` attribute.
    pub media_loop: bool,
    /// Whether `<video>`/`<audio>` had `muted` attribute (NEVER enables autoplay).
    pub media_muted: bool,
    /// Human-readable reason media playback was refused (e.g., outside URL or cid://).
    pub media_refusal_reason: Option<String>,
    /// Verified SHA-256 for `kind == "pdf"` (resolved from site links list / manifest).
    pub pdf_sha256: Option<String>,
    /// Verified filename for `kind == "pdf"`.
    pub pdf_filename: Option<String>,
    /// Verified source label (`"LEZ"` | `"Logos Storage"`) for `kind == "pdf"`.
    pub pdf_source: Option<String>,
    /// Sanitized `loading` hint (`"lazy"` | `"eager"`) for `kind == "pdf"`.
    pub pdf_loading: Option<String>,
}

impl Drop for RenderNode {
    fn drop(&mut self) {
        let mut stack = std::mem::take(&mut self.children);
        if let Some(sum) = self.summary.take() {
            stack.push(*sum);
        }
        while let Some(mut node) = stack.pop() {
            stack.append(&mut node.children);
            if let Some(sum) = node.summary.take() {
                stack.push(*sum);
            }
        }
    }
}

impl RenderNode {
    fn empty_box(tag: &str, style: ResolvedStyle) -> Self {
        Self {
            kind: "box".to_owned(),
            tag: tag.to_owned(),
            style: Box::new(style),
            href: None,
            aria_label: None,
            list_marker: None,
            children: Vec::new(),
            runs: Vec::new(),
            rich_html: None,
            src_path: None,
            src_cid: None,
            src_chunk: None,
            file_url: None,
            data_uri: None,
            alt: None,
            natural_width: None,
            natural_height: None,
            vb_x: None,
            vb_y: None,
            vb_w: None,
            vb_h: None,
            ops: Vec::new(),
            open: false,
            summary: None,
            sr_only: false,
            anchor_id: None,
            blocked: false,
            lang: None,
            media_sources: Vec::new(),
            media_tracks: Vec::new(),
            poster_path: None,
            poster_file_url: None,
            file_size: None,
            media_loop: false,
            media_muted: false,
            media_refusal_reason: None,
            pdf_sha256: None,
            pdf_filename: None,
            pdf_source: None,
            pdf_loading: None,
        }
    }

    fn to_json_shallow(&self, children: Vec<Value>, summary: Option<Value>) -> Value {
        let runs: Vec<Value> = self.runs.iter().map(TextRun::to_json).collect();
        let ops: Vec<Value> = self
            .ops
            .iter()
            .map(|op| {
                json!({
                    "op": op.op,
                    "d": op.d,
                    "x": op.x,
                    "y": op.y,
                    "w": op.w,
                    "h": op.h,
                    "rx": op.rx,
                    "r": op.r,
                    "points": op.points,
                    "fill": op.fill,
                    "stroke": op.stroke,
                    "stroke_width": op.stroke_width,
                    "stroke_linecap": op.stroke_linecap,
                    "stroke_linejoin": op.stroke_linejoin,
                    "opacity": op.opacity,
                })
            })
            .collect();
        // Never emit a `data:` URL in image node JSON; verified local `file://` URLs are used instead.
        let safe_data_uri: Option<&str> = None;
        let is_table = self.kind == "table";
        let (summary, caption) = if is_table { (None, summary) } else { (summary, None) };
        let mut v = json!({
            "kind": self.kind,
            "tag": self.tag,
            "style": self.style.to_json(),
            "href": self.href,
            "aria_label": self.aria_label,
            "list_marker": self.list_marker,
            "children": children,
            "runs": runs,
            "rich_html": self.rich_html,
            "src_path": self.src_path,
            "src_cid": self.src_cid,
            "file_url": self.file_url,
            "data_uri": safe_data_uri,
            "alt": self.alt,
            "natural_width": self.natural_width,
            "natural_height": self.natural_height,
            "vb_x": self.vb_x,
            "vb_y": self.vb_y,
            "vb_w": self.vb_w,
            "vb_h": self.vb_h,
            "ops": ops,
            "open": self.open,
            "summary": summary,
        });
        if let Some(ref c) = self.src_chunk {
            v["src_chunk"] = Value::String(c.clone());
        }
        if let Some(c) = caption {
            v["caption"] = c;
        }
        if self.sr_only {
            v["sr_only"] = Value::Bool(true);
        }
        if let Some(ref id) = self.anchor_id {
            v["anchor_id"] = Value::String(id.clone());
        }
        if self.blocked {
            v["blocked"] = Value::Bool(true);
        }
        if let Some(ref l) = self.lang {
            v["lang"] = Value::String(l.clone());
        }
        if self.kind == "media" {
            let sources_json: Vec<Value> = self
                .media_sources
                .iter()
                .map(|s| {
                    json!({
                        "src_path": s.src_path,
                        "type": s.mime_type,
                    })
                })
                .collect();
            let tracks_json: Vec<Value> = self
                .media_tracks
                .iter()
                .map(|t| {
                    json!({
                        "kind": t.kind,
                        "src_path": t.src_path,
                        "srclang": t.srclang,
                        "label": t.label,
                        "default": t.is_default,
                    })
                })
                .collect();
            v["media_sources"] = Value::Array(sources_json);
            v["media_tracks"] = Value::Array(tracks_json);
            if let Some(ref pp) = self.poster_path {
                v["poster_path"] = Value::String(pp.clone());
            }
            if let Some(ref pfu) = self.poster_file_url {
                v["poster_file_url"] = Value::String(pfu.clone());
            }
            if let Some(sz) = self.file_size {
                v["file_size"] = Value::from(sz);
            }
            if self.media_loop {
                v["media_loop"] = Value::Bool(true);
            }
            if self.media_muted {
                v["media_muted"] = Value::Bool(true);
            }
            if let Some(ref reason) = self.media_refusal_reason {
                v["media_refusal_reason"] = Value::String(reason.clone());
            }
        }
        if self.kind == "pdf" {
            if let Some(ref sha) = self.pdf_sha256 {
                v["pdf_sha256"] = Value::String(sha.clone());
            }
            if let Some(ref fname) = self.pdf_filename {
                v["pdf_filename"] = Value::String(fname.clone());
            }
            if let Some(ref src) = self.pdf_source {
                v["pdf_source"] = Value::String(src.clone());
            }
            if let Some(ref loading) = self.pdf_loading {
                v["loading"] = Value::String(loading.clone());
            }
            if let Some(sz) = self.file_size {
                v["file_size"] = Value::from(sz);
            }
        }
        v
    }

    /// Iterative post-order JSON serialization (O(1) call stack even at MAX_DEPTH).
    pub fn to_json(&self) -> Value {
        enum Frame<'a> {
            Enter(&'a RenderNode),
            Exit(&'a RenderNode, usize, bool),
        }
        let mut stack: Vec<Frame<'_>> = vec![Frame::Enter(self)];
        let mut values: Vec<Value> = Vec::new();
        while let Some(frame) = stack.pop() {
            match frame {
                Frame::Enter(node) => {
                    let child_count = node.children.len();
                    let has_summary = node.summary.is_some();
                    stack.push(Frame::Exit(node, child_count, has_summary));
                    if let Some(ref sum) = node.summary {
                        stack.push(Frame::Enter(sum));
                    }
                    for ch in node.children.iter().rev() {
                        stack.push(Frame::Enter(ch));
                    }
                }
                Frame::Exit(node, child_count, has_summary) => {
                    let summary = if has_summary { values.pop() } else { None };
                    let split_at = values.len().saturating_sub(child_count);
                    let children: Vec<Value> = values.drain(split_at..).collect();
                    values.push(node.to_json_shallow(children, summary));
                }
            }
        }
        values.pop().unwrap_or(Value::Null)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct StaticDocument {
    pub version: u32,
    pub title: Option<String>,
    pub lang: Option<String>,
    pub viewport_width: f64,
    pub color_scheme: String,
    pub truncated: bool,
    pub page_bg: String,
    pub page_bg_gradient: Option<LinearGradient>,
    pub page_color: String,
    pub stylesheets: Vec<SiteAssetRef>,
    pub fonts: Vec<FontFaceSpec>,
    pub images: Vec<SiteAssetRef>,
    pub media: Vec<String>,
    pub pdfs: Vec<String>,
    pub is_pdf_host: bool,
    pub downloads: Vec<DownloadLink>,
    pub skipped_unverified: usize,
    pub root: RenderNode,
}

impl StaticDocument {
    pub fn to_json(&self) -> Value {
        let stylesheets: Vec<Value> = self
            .stylesheets
            .iter()
            .map(|s| json!({ "src_path": s.src_path, "src_cid": s.src_cid }))
            .collect();
        let fonts: Vec<Value> = self
            .fonts
            .iter()
            .map(|f| {
                // Never emit a `data:` URL for fonts; verified local `file://` URLs are used instead.
                let safe_font_data_uri: Option<&str> = None;
                json!({
                    "family": f.family,
                    "private_family": f.private_family,
                    "src_path": f.src_path,
                    "src_cid": f.src_cid,
                    "data_uri": safe_font_data_uri,
                    "file_url": f.file_url,
                    "weight": f.weight,
                    "style": f.style,
                })
            })
            .collect();
        let images: Vec<Value> = self
            .images
            .iter()
            .map(|im| {
                if let Some(ref sc) = im.src_chunk {
                    json!({ "src_path": im.src_path, "src_cid": im.src_cid, "src_chunk": sc })
                } else {
                    json!({ "src_path": im.src_path, "src_cid": im.src_cid })
                }
            })
            .collect();
        let downloads: Vec<Value> = self
            .downloads
            .iter()
            .map(|d| {
                json!({
                    "href": d.href,
                    "cid": d.cid,
                    "path": d.path,
                    "filename": d.filename,
                    "label": d.label,
                })
            })
            .collect();
        let page_grad = self.page_bg_gradient.as_ref().map(|g| {
            let stops: Vec<Value> = g
                .stops
                .iter()
                .map(|st| json!({ "color": st.color, "pos": st.pos }))
                .collect();
            json!({ "angle_deg": g.angle_deg, "stops": stops })
        });
        json!({
            "version": self.version,
            "title": self.title,
            "lang": self.lang,
            "viewport_width": self.viewport_width,
            "color_scheme": self.color_scheme,
            "truncated": self.truncated,
            "page_bg": self.page_bg,
            "page_bg_gradient": page_grad,
            "page_color": self.page_color,
            "stylesheets": stylesheets,
            "fonts": fonts,
            "images": images,
            "media": self.media,
            "pdfs": self.pdfs,
            "is_pdf_host": self.is_pdf_host,
            "downloads": downloads,
            "skipped_unverified": self.skipped_unverified,
            "root": self.root.to_json(),
        })
    }
}

/// Renders an HTML page and its verified site stylesheets into a native static render tree.
/// Stack size for the render thread. Rendering recurses once per DOM level (bounded by
/// MAX_DEPTH); with large per-level frames a default 2 MiB thread overflowed at 55 levels.
const RENDER_STACK_BYTES: usize = 64 * 1024 * 1024;

impl StaticDocument {
    fn empty_error_doc(opts: &RenderOptions) -> Self {
        let vp_w = opts.viewport_width.clamp(320.0, 3840.0);
        let (page_color, page_bg) = match opts.color_scheme {
            ColorScheme::Light => ("#18202c".to_owned(), "#ffffff".to_owned()),
            ColorScheme::Dark => ("#e6edf7".to_owned(), "#0f172a".to_owned()),
        };
        let root_style = ResolvedStyle::root_default(opts.color_scheme);
        let mut root = RenderNode::empty_box("body", root_style.clone());
        let mut msg = RenderNode::empty_box("p", root_style);
        msg.kind = "text".to_owned();
        msg.rich_html = Some("This page could not be rendered.".to_owned());
        msg.runs.push(TextRun {
            text: "This page could not be rendered.".to_owned(),
            href: None,
            aria_label: None,
            color: page_color.clone(),
            bg_color: None,
            font_family: "sans-serif".to_owned(),
            font_size: 16.0,
            font_weight: 400,
            font_style: "normal".to_owned(),
            text_decoration: "none".to_owned(),
            letter_spacing: 0.0,
            hover_color: None,
            is_br: false,
            is_code: false,
            sr_only: false,
        });
        root.children.push(msg);
        Self {
            version: 1,
            title: None,
            lang: None,
            viewport_width: vp_w,
            color_scheme: opts.color_scheme.as_str().to_owned(),
            truncated: true,
            page_bg,
            page_bg_gradient: None,
            page_color,
            stylesheets: Vec::new(),
            fonts: Vec::new(),
            images: Vec::new(),
            media: Vec::new(),
            pdfs: Vec::new(),
            is_pdf_host: false,
            downloads: Vec::new(),
            skipped_unverified: 0,
            root,
        }
    }

    /// Resolves every `kind == "pdf"` iframe node against the site's links list / manifest,
    /// attaching verified `(cid, sha256, filename, size, source)` and dropping any PDF iframe
    /// whose target is not in the site's tree (or past `MAX_PDF_IFRAMES`). Updates `self.pdfs`
    /// and `self.is_pdf_host`.
    pub fn filter_and_resolve_pdfs<F>(&mut self, mut resolver: F)
    where
        F: FnMut(&str) -> Option<(String, Option<String>, Option<String>, Option<u64>, String)>,
    {
        let mut kept_pdfs: Vec<String> = Vec::new();
        let mut seen_pdfs: HashSet<String> = HashSet::new();
        let mut kept_count = 0usize;

        fn filter_children<F>(
            children: &mut Vec<RenderNode>,
            resolver: &mut F,
            kept_pdfs: &mut Vec<String>,
            seen_pdfs: &mut HashSet<String>,
            kept_count: &mut usize,
        ) where
            F: FnMut(&str) -> Option<(String, Option<String>, Option<String>, Option<u64>, String)>,
        {
            let mut out = Vec::with_capacity(children.len());
            for mut ch in children.drain(..) {
                if ch.kind == "pdf" {
                    if *kept_count >= MAX_PDF_IFRAMES {
                        continue;
                    }
                    let Some(src_path) = ch.src_path.clone() else {
                        continue;
                    };
                    let Some((cid, sha_opt, fname_opt, size_opt, source_label)) = resolver(&src_path) else {
                        continue;
                    };
                    *kept_count += 1;
                    if seen_pdfs.insert(src_path.clone()) {
                        kept_pdfs.push(src_path);
                    }
                    ch.src_cid = Some(cid);
                    ch.pdf_sha256 = sha_opt;
                    ch.pdf_filename = fname_opt;
                    ch.file_size = size_opt;
                    ch.pdf_source = Some(source_label);
                    out.push(ch);
                } else {
                    filter_children(&mut ch.children, resolver, kept_pdfs, seen_pdfs, kept_count);
                    if let Some(ref mut sum) = ch.summary {
                        filter_children(&mut sum.children, resolver, kept_pdfs, seen_pdfs, kept_count);
                    }
                    out.push(ch);
                }
            }
            *children = out;
        }

        filter_children(
            &mut self.root.children,
            &mut resolver,
            &mut kept_pdfs,
            &mut seen_pdfs,
            &mut kept_count,
        );
        self.pdfs = kept_pdfs;
        self.is_pdf_host = kept_count > 0;
    }
}

pub fn render_static_html(
    html: &str,
    external_stylesheets: &HashMap<String, String>,
    opts: &RenderOptions,
) -> StaticDocument {
    let html_owned = html.to_owned();
    let sheets = external_stylesheets.clone();
    let opts_owned = opts.clone();
    match std::thread::Builder::new()
        .name("lns-static-render".to_owned())
        .stack_size(RENDER_STACK_BYTES)
        .spawn(move || render_static_html_inner(&html_owned, &sheets, &opts_owned))
    {
        Ok(handle) => match handle.join() {
            Ok(doc) => doc,
            Err(_) => StaticDocument::empty_error_doc(opts),
        },
        // Security (New 6): Fail closed if the large-stack worker thread cannot spawn;
        // never fall back to executing deep DOM recursion on a small caller stack.
        Err(_) => StaticDocument::empty_error_doc(opts),
    }
}

fn render_static_html_inner(
    html: &str,
    external_stylesheets: &HashMap<String, String>,
    opts: &RenderOptions,
) -> StaticDocument {
    let vp_w = opts.viewport_width.clamp(320.0, 3840.0);
    let mut cut = html.len().min(MAX_HTML_BYTES);
    while cut > 0 && !html.is_char_boundary(cut) {
        cut -= 1;
    }
    let input = &html[..cut];
    let mut truncated = cut < html.len();

    let parsed = parse_html_dom(input, external_stylesheets, &opts.site_base, &opts.current_path);
    if parsed.truncated {
        truncated = true;
    }

    // Parse all CSS chunks in document order up to MAX_CSS_BYTES
    let mut rules: Vec<CssRule> = Vec::new();
    let mut fonts: Vec<FontFaceSpec> = Vec::new();
    let mut css_bytes_used: usize = 0;
    let mut order_counter: usize = 0;
    let mut total_decls: usize = 0;

    for (base_path, css_text) in &parsed.css_chunks {
        if css_bytes_used >= MAX_CSS_BYTES
            || rules.len() >= MAX_CSS_RULES
            || total_decls >= MAX_TOTAL_CSS_DECLS
        {
            truncated = true;
            break;
        }
        let avail = MAX_CSS_BYTES - css_bytes_used;
        let mut slice_len = css_text.len().min(avail);
        while slice_len > 0 && !css_text.is_char_boundary(slice_len) {
            slice_len -= 1;
        }
        if slice_len < css_text.len() {
            truncated = true;
        }
        css_bytes_used += slice_len;
        parse_css_chunk(
            &css_text[..slice_len],
            base_path,
            vp_w,
            opts.color_scheme,
            opts.media,
            &mut rules,
            &mut fonts,
            &mut order_counter,
            &mut total_decls,
            0,
        );
    }

    // The page's own `color-scheme` (CSS on :root/html/body wins over the meta, the last rule wins).
    let mut declared_scheme = parsed.meta_color_scheme.clone();
    let mut declared_order = 0usize;
    for rule in &rules {
        let on_root = rule.selector.parts.len() == 1 && !rule.selector.is_hover && {
            let comp = &rule.selector.parts[0].1;
            comp.id.is_none()
                && comp.classes.is_empty()
                && (comp.is_root || matches!(comp.tag.as_deref(), Some("html") | Some("body")))
        };
        if !on_root || rule.order < declared_order {
            continue;
        }
        if let Some(decl) = rule.declarations.iter().rev().find(|d| d.name == "color-scheme") {
            declared_scheme = Some(decl.value.clone());
            declared_order = rule.order;
        }
    }
    let canvas = canvas_scheme(opts.color_scheme, declared_scheme.as_deref());

    // Resolve CSS styles across the DOM arena iteratively with bounded work & layered VarScope
    let mut styles: Vec<ResolvedStyle> = vec![ResolvedStyle::root_default(canvas); parsed.nodes.len()];
    let empty_scope = Arc::new(VarScope::empty());
    let mut custom_vars: Vec<Arc<VarScope>> = vec![Arc::clone(&empty_scope); parsed.nodes.len()];

    resolve_dom_styles(
        parsed.html_idx,
        &parsed.nodes,
        &rules,
        vp_w,
        canvas,
        &mut styles,
        &mut custom_vars,
        &mut truncated,
    );

    // Collect SVG class fill hints from parsed author rules (for `<svg>` `<use class="...">`)
    let mut svg_class_fills: HashMap<String, String> = HashMap::new();
    for rule in &rules {
        if rule.selector.parts.len() == 1 && !rule.selector.is_hover {
            let comp = &rule.selector.parts[0].1;
            if comp.tag.is_none() && comp.id.is_none() && comp.classes.len() == 1 {
                for decl in rule.declarations.iter() {
                    if decl.name == "fill" || decl.name == "color" {
                        if let Some(c) = parse_css_color(&decl.value, None) {
                            svg_class_fills.insert(comp.classes[0].clone(), c);
                        }
                    }
                }
            }
        }
    }

    let body_style = styles[parsed.body_idx].clone();
    let default_bg = match canvas {
        ColorScheme::Light => "#ffffff".to_owned(),
        ColorScheme::Dark => "#0f172a".to_owned(),
    };
    let html_bg = styles[parsed.html_idx].bg_color.clone();
    let html_grad = styles[parsed.html_idx].bg_gradient.clone();
    let page_bg = body_style
        .bg_color
        .clone()
        .or(html_bg)
        .unwrap_or(default_bg);
    let page_bg_gradient = body_style.bg_gradient.clone().or(html_grad);
    let page_color = body_style.color.clone();

    let mut images: Vec<SiteAssetRef> = Vec::new();
    let mut seen_images: HashSet<String> = HashSet::new();
    let mut media: Vec<String> = Vec::new();
    let mut seen_media: HashSet<String> = HashSet::new();
    let mut pdfs: Vec<String> = Vec::new();
    let mut seen_pdfs: HashSet<String> = HashSet::new();
    let mut downloads: Vec<DownloadLink> = Vec::new();

    let mut build_ctx = BuildCtx {
        nodes: &parsed.nodes,
        styles: &styles,
        site_base: &opts.site_base,
        current_path: &opts.current_path,
        svg_class_fills: &svg_class_fills,
        images: &mut images,
        seen_images: &mut seen_images,
        media: &mut media,
        seen_media: &mut seen_media,
        pdfs: &mut pdfs,
        seen_pdfs: &mut seen_pdfs,
        pdf_count: 0,
        downloads: &mut downloads,
        has_svg: parsed.has_svg,
        svg_ops_used: 0,
        svg_path_bytes_used: 0,
    };

    let mut root = build_box_node(parsed.body_idx, None, false, &mut build_ctx);
    let is_pdf_host = build_ctx.pdf_count > 0;
    apply_effective_lang(&mut root, parsed.lang.as_deref());

    StaticDocument {
        version: 1,
        title: parsed.title,
        lang: parsed.lang,
        viewport_width: vp_w,
        color_scheme: opts.color_scheme.as_str().to_owned(),
        truncated,
        page_bg,
        page_bg_gradient,
        page_color,
        stylesheets: parsed.stylesheet_refs,
        fonts,
        images,
        media,
        pdfs,
        is_pdf_host,
        downloads,
        skipped_unverified: 0,
        root,
    }
}

/// Converts Markdown to clean HTML and renders it through the static profile renderer
/// inside the same large-stack worker thread (fail closed on spawn/panic failure).
pub fn render_static_markdown(md: &str, opts: &RenderOptions) -> StaticDocument {
    let md_owned = md.to_owned();
    let opts_owned = opts.clone();
    match std::thread::Builder::new()
        .name("lns-static-md-render".to_owned())
        .stack_size(RENDER_STACK_BYTES)
        .spawn(move || {
            let s = markdown_to_safe_html(&md_owned, &opts_owned.site_base, &opts_owned.current_path);
            let title_tag = s
                .title
                .as_deref()
                .map(|t| {
                    let mut esc = String::new();
                    push_escaped(&mut esc, t);
                    format!("<title>{esc}</title>")
                })
                .unwrap_or_default();
            let html = format!(
                "<!doctype html><html><head>{title_tag}</head><body>{}</body></html>",
                s.html
            );
            let empty = HashMap::new();
            render_static_html_inner(&html, &empty, &opts_owned)
        }) {
        Ok(handle) => match handle.join() {
            Ok(doc) => doc,
            Err(_) => StaticDocument::empty_error_doc(opts),
        },
        Err(_) => StaticDocument::empty_error_doc(opts),
    }
}

/// Extracts site-local `<link rel="stylesheet">` references from HTML without performing a full render.
pub fn extract_stylesheet_refs(html: &str, site_base: &str, current_path: &str) -> Vec<SiteAssetRef> {
    let mut cut = html.len().min(MAX_HTML_BYTES);
    while cut > 0 && !html.is_char_boundary(cut) {
        cut -= 1;
    }
    let empty = HashMap::new();
    let parsed = parse_html_dom(&html[..cut], &empty, site_base, current_path);
    parsed.stylesheet_refs
}

// ── DOM Arena & HTML Parser ────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
enum DomNodeKind {
    Document,
    Element,
    Text,
    Svg,
}

#[derive(Debug, Clone)]
struct DomNode {
    parent: Option<usize>,
    kind: DomNodeKind,
    tag: String,
    id_attr: Option<String>,
    classes: Vec<String>,
    inline_style: Option<String>,
    href: Option<String>,
    aria_label: Option<String>,
    src: Option<String>,
    alt: Option<String>,
    width_attr: Option<u32>,
    height_attr: Option<u32>,
    open_attr: bool,
    raw_attrs: String,
    text: String,
    svg_raw: Option<String>,
    children: Vec<usize>,
}

struct ParsedDom {
    nodes: Vec<DomNode>,
    html_idx: usize,
    body_idx: usize,
    title: Option<String>,
    lang: Option<String>,
    stylesheet_refs: Vec<SiteAssetRef>,
    css_chunks: Vec<(String, String)>,
    has_svg: bool,
    truncated: bool,
    /// `<meta name="color-scheme" content="…">`, when the page has one.
    meta_color_scheme: Option<String>,
}

/// The element's own `lang` attribute, cleaned (None when absent, empty or not a plain tag).
fn element_lang(node: &DomNode) -> Option<String> {
    extract_attr(&node.raw_attrs, "lang").and_then(|l| sanitize_lang_tag(&decode_entities(&l)))
}

/// Gives every render node inside an element with its own `lang` that language (inherited down the
/// tree, captions and summaries included), then drops it wherever it equals the page's `<html lang>`,
/// so the JSON carries `lang` only on the parts of the page written in another language.
fn apply_effective_lang(root: &mut RenderNode, doc_lang: Option<&str>) {
    let same_as_doc = |l: &str| doc_lang.is_some_and(|d| d.eq_ignore_ascii_case(l));
    let mut stack: Vec<(&mut RenderNode, Option<String>)> = vec![(root, None)];
    while let Some((node, inherited)) = stack.pop() {
        let eff = node.lang.take().or(inherited);
        node.lang = eff.as_deref().filter(|l| !same_as_doc(l)).map(ToOwned::to_owned);
        let RenderNode { children, summary, .. } = node;
        for c in children.iter_mut() {
            stack.push((c, eff.clone()));
        }
        if let Some(s) = summary.as_deref_mut() {
            stack.push((s, eff.clone()));
        }
    }
}

fn sanitize_lang_tag(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 35 {
        return None;
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    Some(trimmed.to_owned())
}

fn is_allowed_tag(tag: &str) -> bool {
    ALLOWED_TAGS.contains(&tag) || EXTRA_ALLOWED_TAGS.contains(&tag)
}

fn is_block_closer_for_p(tag: &str) -> bool {
    matches!(
        tag,
        "p" | "div"
            | "section"
            | "article"
            | "header"
            | "footer"
            | "main"
            | "nav"
            | "aside"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "ul"
            | "ol"
            | "dl"
            | "table"
            | "blockquote"
            | "pre"
            | "hr"
            | "figure"
            | "details"
    )
}

fn new_element_node(parent: Option<usize>, tag: &str) -> DomNode {
    DomNode {
        parent,
        kind: DomNodeKind::Element,
        tag: tag.to_owned(),
        id_attr: None,
        classes: Vec::new(),
        inline_style: None,
        href: None,
        aria_label: None,
        src: None,
        alt: None,
        width_attr: None,
        height_attr: None,
        open_attr: false,
        raw_attrs: String::new(),
        text: String::new(),
        svg_raw: None,
        children: Vec::new(),
    }
}

fn apply_element_attrs(node: &mut DomNode, attrs: &str) {
    if let Some(id) = extract_attr(attrs, "id") {
        let clean = id.trim();
        if !clean.is_empty() && clean.len() <= 128 {
            node.id_attr = Some(clean.to_owned());
        }
    }
    if let Some(cls) = extract_attr(attrs, "class") {
        for part in cls.split_whitespace().take(32) {
            if !part.is_empty() && part.len() <= 128 {
                let s = part.to_owned();
                if !node.classes.contains(&s) {
                    node.classes.push(s);
                }
            }
        }
    }
    if let Some(st) = extract_attr(attrs, "style") {
        let dec = decode_entities(&st);
        if !dec.trim().is_empty() {
            match node.inline_style {
                Some(ref mut existing) => {
                    existing.push(';');
                    existing.push_str(&dec);
                }
                None => node.inline_style = Some(dec),
            }
        }
    }
    // Support legacy body bgcolor / text attributes cleanly via inline_style
    if node.tag == "body" {
        if let Some(bg) = extract_attr(attrs, "bgcolor") {
            if let Some(c) = parse_css_color(&bg, None) {
                let extra = format!("background-color:{c}");
                node.inline_style = Some(match node.inline_style.take() {
                    Some(prev) => format!("{extra};{prev}"),
                    None => extra,
                });
            }
        }
        if let Some(fg) = extract_attr(attrs, "text") {
            if let Some(c) = parse_css_color(&fg, None) {
                let extra = format!("color:{c}");
                node.inline_style = Some(match node.inline_style.take() {
                    Some(prev) => format!("{extra};{prev}"),
                    None => extra,
                });
            }
        }
    }
    if node.tag == "a" {
        if let Some(h) = extract_attr(attrs, "href") {
            node.href = Some(decode_entities(h.trim()));
        }
    }
    if node.tag == "img" {
        if let Some(s) = extract_attr(attrs, "src") {
            node.src = Some(decode_entities(s.trim()));
        }
        if let Some(a) = extract_attr(attrs, "alt") {
            node.alt = Some(decode_entities(&a));
        }
        node.width_attr = extract_attr(attrs, "width").and_then(|v| parse_px_u32(&v));
        node.height_attr = extract_attr(attrs, "height").and_then(|v| parse_px_u32(&v));
    }
    if matches!(node.tag.as_str(), "video" | "audio" | "source" | "track") {
        if let Some(s) = extract_attr(attrs, "src") {
            node.src = Some(decode_entities(s.trim()));
        }
        if node.tag == "video" {
            node.width_attr = extract_attr(attrs, "width").and_then(|v| parse_px_u32(&v));
            node.height_attr = extract_attr(attrs, "height").and_then(|v| parse_px_u32(&v));
        }
    }
    if node.tag == "details" {
        node.open_attr = has_attr_flag(attrs, "open");
    }
    if let Some(label) = extract_attr(attrs, "aria-label") {
        let dec = decode_entities(&label);
        let clean = crate::links::clean_display_text(&dec, MAX_TITLE);
        if !clean.is_empty() {
            node.aria_label = Some(clean);
        }
    }
    node.raw_attrs = attrs.to_owned();
}

fn resolve_site_asset_ref(raw: &str, site_base: &str, current_path: &str) -> Option<SiteAssetRef> {
    let clean = decode_entities(raw.trim());
    if clean.is_empty() || clean.len() > 1024 || clean.chars().any(|c| c.is_control()) {
        return None;
    }
    if clean.len() >= 6 && clean[..6].eq_ignore_ascii_case("cid://") {
        let cid = clean[6..].split(['/', '?', '#']).next().unwrap_or("");
        if is_valid_cid(cid) {
            return Some(SiteAssetRef {
                src_path: None,
                src_cid: Some(cid.to_owned()),
                src_chunk: None,
            });
        }
        return None;
    }
    if clean.contains(':') || clean.starts_with("//") || clean.starts_with('#') {
        return None;
    }
    let path_only = clean.split(['?', '#']).next().unwrap_or("");
    if path_only.is_empty() {
        return None;
    }
    let _ = site_base; // Relative paths normalize against the site root regardless of site_base
    let resolved = if path_only.starts_with('/') {
        normalize_site_path(path_only)
    } else {
        let clean_cur = current_path.split(['?', '#']).next().unwrap_or("/");
        let dir = clean_cur.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        normalize_site_path(&format!("{dir}/{path_only}"))
    };
    Some(SiteAssetRef {
        src_path: Some(resolved),
        src_cid: None,
        src_chunk: None,
    })
}

/// Resolves a media, poster, or caption `src` strictly to a same-site normalized path.
/// Refuses outside URLs (`http://`, `https://`, `//`), direct `cid://`, `data:`, `file:`,
/// `javascript:`, `blob:`, fragments, and BiDi/control characters.
pub(crate) fn resolve_same_site_path(raw: &str, current_path: &str) -> Option<String> {
    let clean = decode_entities(raw.trim());
    if clean.is_empty()
        || clean.len() > 1024
        || clean.chars().any(crate::links::is_bidi_or_control)
    {
        return None;
    }
    if clean.contains(':') || clean.starts_with("//") || clean.starts_with('#') {
        return None;
    }
    let path_only = clean.split(['?', '#']).next().unwrap_or("");
    if path_only.is_empty() {
        return None;
    }
    let resolved = if path_only.starts_with('/') {
        normalize_site_path(path_only)
    } else {
        let clean_cur = current_path.split(['?', '#']).next().unwrap_or("/");
        let dir = clean_cur.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        normalize_site_path(&format!("{dir}/{path_only}"))
    };
    if resolved == "/" || resolved.ends_with('/') {
        return None;
    }
    Some(resolved)
}

/// Validates `<iframe src="...">` for the single allowed iframe kind (matching the LNS web
/// gateway): a same-site relative path ending in `.pdf` (case-insensitive), containing no scheme
/// (`:`), no `//`, no `..`, no backslash, no query (`?`), no fragment (`#`), and no BiDi/control
/// characters. Resolves against `current_path`.
pub(crate) fn resolve_same_site_pdf_iframe_src(raw: &str, current_path: &str) -> Option<String> {
    let clean = decode_entities(raw.trim());
    if clean.is_empty()
        || clean.len() > 1024
        || clean.chars().any(crate::links::is_bidi_or_control)
    {
        return None;
    }
    if clean.contains(':')
        || clean.contains("//")
        || clean.contains("..")
        || clean.contains('\\')
        || clean.contains('?')
        || clean.contains('#')
    {
        return None;
    }
    let resolved = if clean.starts_with('/') {
        normalize_site_path(&clean)
    } else {
        let clean_cur = current_path.split(['?', '#']).next().unwrap_or("/");
        let dir = clean_cur.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        normalize_site_path(&format!("{dir}/{clean}"))
    };
    if resolved == "/" || resolved.ends_with('/') {
        return None;
    }
    let file_name = resolved.rsplit('/').next().unwrap_or("");
    if file_name.len() <= 4 || !file_name.to_ascii_lowercase().ends_with(".pdf") {
        return None;
    }
    Some(resolved)
}

/// Keeps strictly the gateway-allowed attributes on a PDF `<iframe>`:
/// `src`, `title`, `class`, `width`, `height`, `loading`. Drops `srcdoc`, `sandbox`, `allow`,
/// `style`, `id`, and all other attributes.
fn apply_pdf_iframe_attrs(node: &mut DomNode, attrs: &str, resolved_src: String) {
    node.src = Some(resolved_src);
    if let Some(cls) = extract_attr(attrs, "class") {
        for part in cls.split_whitespace().take(32) {
            if !part.is_empty() && part.len() <= 128 {
                let s = part.to_owned();
                if !node.classes.contains(&s) {
                    node.classes.push(s);
                }
            }
        }
    }
    if let Some(title) = extract_attr(attrs, "title") {
        let dec = decode_entities(&title);
        let clean = crate::links::clean_display_text(&dec, MAX_TITLE);
        if !clean.is_empty() {
            node.aria_label = Some(clean);
        }
    }
    node.width_attr = extract_attr(attrs, "width").and_then(|v| parse_px_u32(&v));
    node.height_attr = extract_attr(attrs, "height").and_then(|v| parse_px_u32(&v));
    if let Some(loading) = extract_attr(attrs, "loading") {
        let low = decode_entities(loading.trim()).to_ascii_lowercase();
        if low == "lazy" || low == "eager" {
            node.raw_attrs = format!("loading=\"{low}\"");
        }
    }
}

fn parse_html_dom(
    input: &str,
    external_stylesheets: &HashMap<String, String>,
    site_base: &str,
    current_path: &str,
) -> ParsedDom {
    let mut nodes: Vec<DomNode> = Vec::with_capacity(128);
    // 0: Document, 1: html, 2: body
    nodes.push(DomNode {
        parent: None,
        kind: DomNodeKind::Document,
        tag: "#document".to_owned(),
        id_attr: None,
        classes: Vec::new(),
        inline_style: None,
        href: None,
        aria_label: None,
        src: None,
        alt: None,
        width_attr: None,
        height_attr: None,
        open_attr: false,
        raw_attrs: String::new(),
        text: String::new(),
        svg_raw: None,
        children: vec![1],
    });
    let mut html_node = new_element_node(Some(0), "html");
    html_node.children.push(2);
    nodes.push(html_node);
    nodes.push(new_element_node(Some(1), "body"));

    let html_idx = 1usize;
    let body_idx = 2usize;
    let mut meta_color_scheme: Option<String> = None;

    let mut stack: Vec<usize> = vec![body_idx];
    let mut in_head = false;
    let mut title: Option<String> = None;
    let mut lang: Option<String> = None;
    let mut stylesheet_refs: Vec<SiteAssetRef> = Vec::new();
    let mut seen_sheets: HashSet<String> = HashSet::new();
    let mut css_chunks: Vec<(String, String)> = Vec::new();
    let mut has_svg = false;
    let mut truncated = false;
    let mut pdf_iframe_count = 0usize;

    let bytes = input.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        if nodes.len() >= MAX_NODES {
            truncated = true;
            break;
        }
        if bytes[i] != b'<' {
            let end = memchr(bytes, i, b'<').unwrap_or(bytes.len());
            if !in_head {
                let decoded = decode_entities(&input[i..end]);
                if !decoded.is_empty() {
                    let parent = *stack.last().unwrap_or(&body_idx);
                    let idx = nodes.len();
                    nodes.push(DomNode {
                        parent: Some(parent),
                        kind: DomNodeKind::Text,
                        tag: "#text".to_owned(),
                        id_attr: None,
                        classes: Vec::new(),
                        inline_style: None,
                        href: None,
                        aria_label: None,
                        src: None,
                        alt: None,
                        width_attr: None,
                        height_attr: None,
                        open_attr: false,
                        raw_attrs: String::new(),
                        text: decoded,
                        svg_raw: None,
                        children: Vec::new(),
                    });
                    nodes[parent].children.push(idx);
                }
            }
            i = end;
            continue;
        }

        // Comment <!-- ... -->
        if input[i..].starts_with("<!--") {
            i = input[i + 4..]
                .find("-->")
                .map(|off| i + 4 + off + 3)
                .unwrap_or(bytes.len());
            continue;
        }
        // Doctype / PI
        if bytes.get(i + 1).is_some_and(|&b| b == b'!' || b == b'?') {
            i = memchr(bytes, i + 2, b'>').map(|p| p + 1).unwrap_or(bytes.len());
            continue;
        }

        let Some(gt) = find_tag_end(bytes, i + 1) else {
            break;
        };
        let tag_start = i;
        let tag_body = input[i + 1..gt].trim();
        i = gt + 1;
        if tag_body.is_empty() {
            continue;
        }

        let is_close = tag_body.starts_with('/');
        let is_self_closing = !is_close && tag_body.ends_with('/');
        let rest = if is_close {
            tag_body[1..].trim_start()
        } else {
            tag_body.trim_end_matches('/').trim()
        };
        let name_end = rest
            .find(|c: char| c.is_ascii_whitespace() || c == '/')
            .unwrap_or(rest.len());
        let tag_name = rest[..name_end].to_ascii_lowercase();
        let attrs = &rest[name_end..];

        if tag_name.is_empty() {
            continue;
        }

        // Strip forbidden / raw scriptable elements with content
        if !is_close && STRIP_CONTENT_TAGS.contains(&tag_name.as_str()) {
            // `input` and `embed` are void: they have no closing tag, so searching for one would
            // swallow the rest of the page.
            if !is_self_closing && tag_name != "input" && tag_name != "embed" {
                let (_, next_i) = find_raw_close(input, i, &tag_name);
                i = next_i;
            }
            continue;
        }

        // <iframe>: drop inner fallback content always; keep ONLY same-site relative `.pdf`
        // iframes (up to MAX_PDF_IFRAMES = 4) with strictly allowlisted attributes.
        if tag_name == "iframe" {
            if !is_close {
                if !is_self_closing {
                    let (_, next_i) = find_raw_close(input, i, "iframe");
                    i = next_i;
                }
                if !in_head && pdf_iframe_count < MAX_PDF_IFRAMES {
                    if let Some(raw_src) = extract_attr(attrs, "src") {
                        if let Some(resolved_src) =
                            resolve_same_site_pdf_iframe_src(&raw_src, current_path)
                        {
                            let parent = *stack.last().unwrap_or(&body_idx);
                            let mut node = new_element_node(Some(parent), "iframe");
                            apply_pdf_iframe_attrs(&mut node, attrs, resolved_src);
                            let idx = nodes.len();
                            nodes.push(node);
                            nodes[parent].children.push(idx);
                            pdf_iframe_count += 1;
                        }
                    }
                }
            }
            continue;
        }

        // <head> / </head>
        if tag_name == "head" {
            in_head = !is_close;
            continue;
        }

        // <title>
        if !is_close && tag_name == "title" {
            let (content_end, next_i) = find_raw_close(input, i, "title");
            if title.is_none() {
                let raw_t = decode_entities(input[i..content_end].trim());
                // Security (Round 3 Finding 5): strip BiDi/control characters from <title>.
                let clean_t = crate::links::clean_display_text(&raw_t, MAX_TITLE);
                if !clean_t.is_empty() {
                    title = Some(clean_t);
                }
            }
            i = next_i;
            continue;
        }

        // <style>
        if !is_close && tag_name == "style" {
            let (content_end, next_i) = find_raw_close(input, i, "style");
            let css_slice = &input[i..content_end];
            if !css_slice.trim().is_empty() {
                css_chunks.push((current_path.to_owned(), css_slice.to_owned()));
            }
            i = next_i;
            continue;
        }

        // <link rel="stylesheet" href="...">
        if !is_close && tag_name == "link" {
            if let Some(rel) = extract_attr(attrs, "rel") {
                let is_sheet = rel
                    .split_whitespace()
                    .any(|tok| tok.eq_ignore_ascii_case("stylesheet"));
                if is_sheet && stylesheet_refs.len() < MAX_STYLESHEETS {
                    if let Some(href) = extract_attr(attrs, "href") {
                        if let Some(asset_ref) = resolve_site_asset_ref(&href, site_base, current_path) {
                            let key = asset_ref
                                .src_path
                                .clone()
                                .or_else(|| asset_ref.src_cid.as_ref().map(|c| format!("cid://{c}")))
                                .unwrap_or_default();
                            if !key.is_empty() && seen_sheets.insert(key.clone()) {
                                if let Some(css_body) = external_stylesheets.get(&key).or_else(|| {
                                    asset_ref
                                        .src_cid
                                        .as_ref()
                                        .and_then(|c| external_stylesheets.get(c))
                                }) {
                                    let base = asset_ref
                                        .src_path
                                        .clone()
                                        .unwrap_or_else(|| current_path.to_owned());
                                    css_chunks.push((base, css_body.clone()));
                                }
                                stylesheet_refs.push(asset_ref);
                            }
                        }
                    }
                }
            }
            continue;
        }

        // <meta>
        if tag_name == "meta" {
            if extract_attr(attrs, "name").is_some_and(|n| n.trim().eq_ignore_ascii_case("color-scheme")) {
                if let Some(content) = extract_attr(attrs, "content") {
                    meta_color_scheme = Some(decode_entities(&content));
                }
            }
            continue;
        }

        // <html>
        if tag_name == "html" {
            if !is_close {
                apply_element_attrs(&mut nodes[html_idx], attrs);
                if lang.is_none() {
                    if let Some(raw_lang) = extract_attr(attrs, "lang") {
                        lang = sanitize_lang_tag(&decode_entities(&raw_lang));
                    }
                }
            }
            continue;
        }

        // <body>
        if tag_name == "body" {
            in_head = false;
            if !is_close {
                apply_element_attrs(&mut nodes[body_idx], attrs);
                stack.truncate(1);
                stack[0] = body_idx;
            }
            continue;
        }

        if in_head {
            continue;
        }

        // Inline <svg>...</svg>
        if !is_close && tag_name == "svg" {
            let (svg_slice, next_i) = if is_self_closing {
                (&input[tag_start..gt + 1], gt + 1)
            } else {
                let (_, end_i) = find_raw_close(input, i, "svg");
                (&input[tag_start..end_i], end_i)
            };
            i = next_i;
            let parent = *stack.last().unwrap_or(&body_idx);
            let mut node = new_element_node(Some(parent), "svg");
            node.kind = DomNodeKind::Svg;
            apply_element_attrs(&mut node, attrs);
            node.svg_raw = Some(svg_slice.to_owned());
            let idx = nodes.len();
            nodes.push(node);
            nodes[parent].children.push(idx);
            has_svg = true;
            continue;
        }

        // Ignore unknown tags safely (content inside unknown non-script container tags stays readable)
        if !is_allowed_tag(&tag_name) {
            continue;
        }

        if is_close {
            // Find matching tag on stack (never pop root body_idx at index 0)
            if let Some(pos) = stack
                .iter()
                .enumerate()
                .skip(1)
                .rev()
                .find(|(_, &nid)| nodes[nid].tag == tag_name)
                .map(|(p, _)| p)
            {
                stack.truncate(pos);
            }
            continue;
        }

        // Implicit HTML auto-closing for unclosed p / li / dt / dd / tr / td / th
        if let Some(&top) = stack.last() {
            let top_tag = nodes[top].tag.as_str();
            let auto_close = (top_tag == "p" && is_block_closer_for_p(&tag_name))
                || (top_tag == "li" && tag_name == "li")
                || ((top_tag == "dt" || top_tag == "dd") && (tag_name == "dt" || tag_name == "dd"))
                || ((top_tag == "td" || top_tag == "th")
                    && matches!(tag_name.as_str(), "td" | "th" | "tr"))
                || (top_tag == "tr" && tag_name == "tr");
            if auto_close && stack.len() > 1 {
                stack.pop();
            }
        }

        if stack.len() >= MAX_DEPTH {
            truncated = true;
            continue;
        }

        let parent = *stack.last().unwrap_or(&body_idx);
        let mut node = new_element_node(Some(parent), &tag_name);
        apply_element_attrs(&mut node, attrs);
        let idx = nodes.len();
        nodes.push(node);
        nodes[parent].children.push(idx);

        if !is_self_closing && !VOID_TAGS.contains(&tag_name.as_str()) {
            stack.push(idx);
        }
    }

    ParsedDom {
        nodes,
        html_idx,
        body_idx,
        title,
        lang,
        stylesheet_refs,
        css_chunks,
        has_svg,
        truncated,
        meta_color_scheme,
    }
}

/// The scheme a page is drawn in where it sets no colours of its own. As in any browser, that is
/// light (white page, dark text) unless the page asks for dark with `color-scheme` (a `<meta>` or
/// the property on `:root`, `html` or `body`): "dark" alone is always dark, "light dark" follows the
/// reader. A page that sets no background used to get the app's dark theme here, while the phone
/// shows it on white. `@media (prefers-color-scheme)` still follows the reader either way.
fn canvas_scheme(reader: ColorScheme, declared: Option<&str>) -> ColorScheme {
    let Some(declared) = declared else { return ColorScheme::Light };
    let words: Vec<String> = declared.split_whitespace().map(|w| w.to_ascii_lowercase()).collect();
    let dark = words.iter().any(|w| w == "dark");
    let light = words.iter().any(|w| w == "light");
    if dark && (!light || reader == ColorScheme::Dark) {
        ColorScheme::Dark
    } else {
        ColorScheme::Light
    }
}

// ── CSS Parser, Media Queries, @font-face & Selectors ─────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Combinator {
    Descendant,
    Child,
}

#[derive(Debug, Clone, Default)]
struct CompoundSelector {
    tag: Option<String>,
    id: Option<String>,
    classes: Vec<String>,
    is_root: bool,
    is_hover: bool,
    unsupported: bool,
}

#[derive(Debug, Clone)]
struct Selector {
    parts: Vec<(Option<Combinator>, CompoundSelector)>,
    specificity: (u16, u16, u16),
    is_hover: bool,
    unsupported: bool,
}

#[derive(Debug, Clone)]
struct CssDecl {
    name: String,
    value: String,
    important: bool,
}

#[derive(Debug, Clone)]
struct CssRule {
    selector: Selector,
    declarations: Arc<Vec<CssDecl>>,
    order: usize,
}

fn strip_css_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        if let Some(end) = rest[start + 2..].find("*/") {
            rest = &rest[start + 2 + end + 2..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

fn find_matching_brace(s: &str, open_idx: usize) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut depth: usize = 0;
    let mut quote: Option<u8> = None;
    let mut i = open_idx;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
        } else {
            match b {
                b'"' | b'\'' => quote = Some(b),
                b'{' => depth += 1,
                b'}' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        return Some(i);
                    }
                }
                _ => {}
            }
        }
        i += 1;
    }
    None
}

fn find_next_delimiter(s: &str, start: usize) -> Option<(usize, u8)> {
    let bytes = s.as_bytes();
    let mut quote: Option<u8> = None;
    let mut paren_depth: usize = 0;
    let mut i = start;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
        } else {
            match b {
                b'"' | b'\'' => quote = Some(b),
                b'(' => paren_depth += 1,
                b')' => paren_depth = paren_depth.saturating_sub(1),
                b'{' | b';' if paren_depth == 0 => return Some((i, b)),
                _ => {}
            }
        }
        i += 1;
    }
    None
}

fn parse_css_chunk(
    raw_css: &str,
    base_path: &str,
    viewport_width: f64,
    color_scheme: ColorScheme,
    media: MediaPrefs,
    rules: &mut Vec<CssRule>,
    fonts: &mut Vec<FontFaceSpec>,
    order_counter: &mut usize,
    total_decls: &mut usize,
    depth: usize,
) {
    if depth > 4 {
        return;
    }
    let cleaned = strip_css_comments(raw_css);
    let mut pos = 0usize;
    let bytes = cleaned.as_bytes();

    while pos < bytes.len() && rules.len() < MAX_CSS_RULES && *total_decls < MAX_TOTAL_CSS_DECLS {
        while pos < bytes.len() && (bytes[pos].is_ascii_whitespace() || bytes[pos] == b'}') {
            pos += 1;
        }
        if pos >= bytes.len() {
            break;
        }

        let Some((delim_pos, delim)) = find_next_delimiter(&cleaned, pos) else {
            break;
        };
        let prelude = cleaned[pos..delim_pos].trim();

        if delim == b';' {
            // Statement at-rule (e.g. @import, @charset) — ignore safely
            pos = delim_pos + 1;
            continue;
        }

        let Some(close_pos) = find_matching_brace(&cleaned, delim_pos) else {
            break;
        };
        let block = &cleaned[delim_pos + 1..close_pos];
        pos = close_pos + 1;

        if prelude.is_empty() {
            continue;
        }

        if prelude.starts_with('@') {
            let lower_pre = prelude.to_ascii_lowercase();
            if lower_pre.starts_with("@media") {
                let query = prelude[6..].trim();
                if matches_media_query_with(query, viewport_width, color_scheme, media) {
                    parse_css_chunk(
                        block,
                        base_path,
                        viewport_width,
                        color_scheme,
                        media,
                        rules,
                        fonts,
                        order_counter,
                        total_decls,
                        depth + 1,
                    );
                }
            } else if lower_pre.starts_with("@font-face") {
                if fonts.len() < MAX_FONTS {
                    if let Some(ff) = parse_font_face_block(block, base_path) {
                        fonts.push(ff);
                    }
                }
            }
            // All other @-rules (@keyframes, @supports, @layer, etc.) are ignored safely
            continue;
        }

        let decl_budget = MAX_TOTAL_CSS_DECLS.saturating_sub(*total_decls);
        let decls = parse_css_declarations_capped(block, false, decl_budget);
        if decls.is_empty() {
            continue;
        }
        *total_decls = total_decls.saturating_add(decls.len());
        let shared_decls = Arc::new(decls);

        for sel_raw in split_top_level(prelude, ',').into_iter().take(MAX_SELECTORS_PER_RULE) {
            if rules.len() >= MAX_CSS_RULES {
                break;
            }
            if let Some(sel) = parse_selector(sel_raw.trim()) {
                if !sel.unsupported && !sel.parts.is_empty() {
                    *order_counter += 1;
                    rules.push(CssRule {
                        selector: sel,
                        declarations: Arc::clone(&shared_decls),
                        order: *order_counter,
                    });
                }
            }
        }
    }
}

fn split_top_level(input: &str, sep: char) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut paren_depth: usize = 0;

    for ch in input.chars() {
        if let Some(q) = quote {
            cur.push(ch);
            if ch == q {
                quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => {
                quote = Some(ch);
                cur.push(ch);
            }
            '(' => {
                paren_depth += 1;
                cur.push(ch);
            }
            ')' => {
                paren_depth = paren_depth.saturating_sub(1);
                cur.push(ch);
            }
            c if c == sep && paren_depth == 0 => {
                parts.push(std::mem::take(&mut cur));
            }
            _ => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    parts
}

fn parse_css_declarations(block: &str, allow_font_url: bool) -> Vec<CssDecl> {
    parse_css_declarations_capped(block, allow_font_url, 512)
}

fn parse_css_declarations_capped(block: &str, allow_font_url: bool, max_decls: usize) -> Vec<CssDecl> {
    let mut out = Vec::new();
    if max_decls == 0 {
        return out;
    }
    for raw in split_top_level(block, ';') {
        if out.len() >= max_decls {
            break;
        }
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((k_raw, v_raw)) = trimmed.split_once(':') else {
            continue;
        };
        let key_trim = k_raw.trim();
        if key_trim.is_empty() {
            continue;
        }
        let is_custom = key_trim.starts_with("--");
        let name = if is_custom {
            key_trim.to_owned()
        } else {
            key_trim.to_ascii_lowercase()
        };

        let mut val = v_raw.trim();
        let mut important = false;
        let low_val = val.to_ascii_lowercase();
        if let Some(idx) = low_val.rfind("!important") {
            if val[idx + 10..].trim().is_empty() {
                important = true;
                val = val[..idx].trim();
            }
        }
        if val.is_empty() {
            continue;
        }

        // Security gate: block script/external CSS constructs
        let check = val.to_ascii_lowercase();
        if check.contains("expression(")
            || check.contains("javascript:")
            || check.contains("http://")
            || check.contains("https://")
            || check.contains("@import")
            || (!allow_font_url && check.contains("url("))
        {
            continue;
        }
        out.push(CssDecl {
            name,
            value: val.to_owned(),
            important,
        });
    }
    out
}

fn is_generic_font_family(name: &str) -> bool {
    matches!(
        name.trim().to_ascii_lowercase().as_str(),
        "sans-serif"
            | "serif"
            | "monospace"
            | "system-ui"
            | "-apple-system"
            | "blinkmacsystemfont"
            | "ui-sans-serif"
            | "ui-serif"
            | "ui-monospace"
            | "ui-rounded"
            | "cursive"
            | "fantasy"
            | "emoji"
            | "math"
            | "fangsong"
            | "inherit"
            | "initial"
            | "unset"
            | "revert"
    )
}

fn parse_font_face_block(block: &str, base_path: &str) -> Option<FontFaceSpec> {
    let decls = parse_css_declarations(block, true);
    let mut family: Option<String> = None;
    let mut weight: Option<String> = None;
    let mut style: Option<String> = None;
    let mut src_val: Option<String> = None;

    for d in decls {
        match d.name.as_str() {
            "font-family" => {
                let clean = unquote_css_ident(&d.value);
                if !clean.is_empty()
                    && clean.len() <= 80
                    && !is_generic_font_family(&clean)
                    && !crate::cache::is_reserved_chrome_font_family(&clean)
                {
                    family = Some(clean);
                }
            }
            "font-weight" => weight = Some(d.value.to_ascii_lowercase()),
            "font-style" => style = Some(d.value.to_ascii_lowercase()),
            "src" => src_val = Some(d.value),
            _ => {}
        }
    }

    let family = family?;
    let src_raw = src_val?;

    // Extract url(...) candidates from src (may be comma-separated)
    let mut best_path: Option<String> = None;
    let mut best_cid: Option<String> = None;
    let mut best_data: Option<String> = None;

    for item in split_top_level(&src_raw, ',') {
        let lower = item.to_ascii_lowercase();
        let Some(u_start) = lower.find("url(") else {
            continue;
        };
        let after = &item[u_start + 4..];
        let Some(u_end) = after.find(')') else {
            continue;
        };
        let inner = unquote_css_ident(after[..u_end].trim());
        if inner.is_empty() || inner.len() > MAX_DATA_FONT_BYTES || inner.chars().any(|c| c.is_control()) {
            continue;
        }
        let low_inner = inner.to_ascii_lowercase();
        if low_inner.starts_with("http://")
            || low_inner.starts_with("https://")
            || low_inner.starts_with("//")
            || low_inner.starts_with("file:")
            || low_inner.starts_with("javascript:")
        {
            continue;
        }
        if low_inner.starts_with("data:") {
            let allowed = [
                "data:font/ttf;base64,",
                "data:font/otf;base64,",
                "data:font/woff;base64,",
                "data:font/woff2;base64,",
                "data:application/x-font-ttf;base64,",
                "data:application/font-woff;base64,",
            ]
            .iter()
            .find(|&&p| low_inner.starts_with(p));
            if let Some(prefix) = allowed {
                let payload = &inner[prefix.len()..];
                if !payload.is_empty()
                    && payload
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'\n' | b'\r'))
                {
                    best_data = Some(inner);
                    break;
                }
            }
            continue;
        }
        if low_inner.starts_with("cid://") {
            let cid = inner[6..].split(['/', '?', '#']).next().unwrap_or("");
            if is_valid_cid(cid) {
                best_cid = Some(cid.to_owned());
                break;
            }
            continue;
        }
        if inner.contains(':') {
            continue;
        }
        let path_only = inner.split(['?', '#']).next().unwrap_or("");
        if path_only.is_empty() {
            continue;
        }
        let resolved = if path_only.starts_with('/') {
            normalize_site_path(path_only)
        } else {
            let clean_base = base_path.split(['?', '#']).next().unwrap_or("/");
            let dir = clean_base.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
            normalize_site_path(&format!("{dir}/{path_only}"))
        };
        best_path = Some(resolved);
        // Prefer ttf/otf immediately if found
        let ext = path_only.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        if matches!(ext.as_str(), "ttf" | "otf") {
            break;
        }
    }

    if best_path.is_none() && best_cid.is_none() && best_data.is_none() {
        return None;
    }

    Some(FontFaceSpec {
        family,
        private_family: None,
        src_path: best_path,
        src_cid: best_cid,
        data_uri: best_data,
        file_url: None,
        weight,
        style,
    })
}

fn unquote_css_ident(s: &str) -> String {
    let t = s.trim();
    if (t.starts_with('"') && t.ends_with('"') && t.len() >= 2)
        || (t.starts_with('\'') && t.ends_with('\'') && t.len() >= 2)
    {
        t[1..t.len() - 1].trim().to_owned()
    } else {
        t.to_owned()
    }
}

pub(crate) fn matches_media_query_with(query_list: &str, viewport_width: f64, color_scheme: ColorScheme, media: MediaPrefs) -> bool {
    let trimmed = query_list.trim();
    if trimmed.is_empty() {
        return true;
    }
    for branch in trimmed.split(',') {
        if matches_single_media_branch(branch.trim(), viewport_width, color_scheme, media) {
            return true;
        }
    }
    false
}

fn matches_single_media_branch(branch: &str, viewport_width: f64, color_scheme: ColorScheme, media: MediaPrefs) -> bool {
    let low = branch.to_ascii_lowercase();
    if low.is_empty() || low == "all" || low == "screen" {
        return true;
    }
    if low == "print" {
        return false;
    }
    let (negated, rest) = if let Some(r) = low.strip_prefix("not ") {
        (true, r.trim())
    } else if let Some(r) = low.strip_prefix("only ") {
        (false, r.trim())
    } else {
        (false, low.as_str())
    };

    let mut matched = true;
    // Split on `and` outside parentheses
    let mut parts: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut depth = 0usize;
    let tokens: Vec<&str> = rest.split_whitespace().collect();
    for tok in tokens {
        for ch in tok.chars() {
            if ch == '(' {
                depth += 1;
            } else if ch == ')' {
                depth = depth.saturating_sub(1);
            }
        }
        if depth == 0 && tok == "and" {
            if !cur.trim().is_empty() {
                parts.push(std::mem::take(&mut cur));
            }
        } else {
            if !cur.is_empty() {
                cur.push(' ');
            }
            cur.push_str(tok);
        }
    }
    if !cur.trim().is_empty() {
        parts.push(cur);
    }

    for part in parts {
        let p = part.trim();
        if p == "all" || p == "screen" {
            continue;
        }
        if p == "print" {
            matched = false;
            break;
        }
        if p.starts_with('(') && p.ends_with(')') {
            let inner = p[1..p.len() - 1].trim();
            if !eval_media_feature(inner, viewport_width, color_scheme, media) {
                matched = false;
                break;
            }
        } else {
            matched = false;
            break;
        }
    }

    if negated {
        !matched
    } else {
        matched
    }
}

fn eval_media_feature(inner: &str, viewport_width: f64, color_scheme: ColorScheme, media: MediaPrefs) -> bool {
    let Some((feat, val)) = inner.split_once(':') else {
        // Boolean form: `(prefers-contrast)` is true unless the value would be no-preference
        return match inner.trim() {
            "prefers-contrast" => media.contrast_more || media.forced_colors,
            "forced-colors" => media.forced_colors,
            "prefers-reduced-motion" => media.reduced_motion,
            "prefers-color-scheme" => true,
            _ => false,
        };
    };
    let f = feat.trim();
    let v = val.trim();
    match f {
        "max-width" => parse_length_px(v, 16.0, viewport_width)
            .map(|px| viewport_width <= px)
            .unwrap_or(false),
        "min-width" => parse_length_px(v, 16.0, viewport_width)
            .map(|px| viewport_width >= px)
            .unwrap_or(false),
        "prefers-color-scheme" => match v {
            "dark" => color_scheme == ColorScheme::Dark,
            "light" => color_scheme == ColorScheme::Light,
            _ => false,
        },
        // Media Queries 5. `custom` matches only with forced colours, which this browser never
        // applies; `less` is not read from the system.
        "prefers-contrast" => match v {
            "more" => media.contrast_more,
            "no-preference" => !media.contrast_more && !media.forced_colors,
            "custom" => media.forced_colors,
            _ => false,
        },
        "forced-colors" => match v {
            "active" => media.forced_colors,
            "none" => !media.forced_colors,
            _ => false,
        },
        "prefers-reduced-motion" => match v {
            "reduce" => media.reduced_motion,
            "no-preference" => !media.reduced_motion,
            _ => false,
        },
        _ => false,
    }
}

fn parse_selector(raw: &str) -> Option<Selector> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    // Reject attribute selectors / sibling combinators cleanly by marking unsupported
    if s.contains('[') || s.contains('+') || s.contains('~') {
        return Some(Selector {
            parts: Vec::new(),
            specificity: (0, 0, 0),
            is_hover: false,
            unsupported: true,
        });
    }

    let mut parts: Vec<(Option<Combinator>, CompoundSelector)> = Vec::new();
    let bytes = s.as_bytes();
    let mut i = 0usize;
    let mut next_comb: Option<Combinator> = None;

    while i < bytes.len() {
        let mut saw_ws = false;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            saw_ws = true;
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        if bytes[i] == b'>' {
            next_comb = Some(Combinator::Child);
            i += 1;
            continue;
        }
        if !parts.is_empty() && next_comb.is_none() && saw_ws {
            next_comb = Some(Combinator::Descendant);
        }

        let start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
            i += 1;
        }
        let token = &s[start..i];
        if parts.len() >= MAX_SELECTOR_PARTS {
            return Some(Selector {
                parts: Vec::new(),
                specificity: (0, 0, 0),
                is_hover: false,
                unsupported: true,
            });
        }
        let comp = parse_compound_selector(token);
        if comp.unsupported {
            return Some(Selector {
                parts: Vec::new(),
                specificity: (0, 0, 0),
                is_hover: false,
                unsupported: true,
            });
        }
        parts.push((next_comb.take(), comp));
    }

    if parts.is_empty() {
        return None;
    }

    let mut ids: u16 = 0;
    let mut classes: u16 = 0;
    let mut tags: u16 = 0;
    let mut is_hover = false;

    for (_, comp) in &parts {
        if comp.id.is_some() {
            ids = ids.saturating_add(1);
        }
        classes = classes.saturating_add(comp.classes.len() as u16);
        if comp.is_root {
            classes = classes.saturating_add(1);
        }
        if comp.is_hover {
            classes = classes.saturating_add(1);
            is_hover = true;
        }
        if comp.tag.is_some() {
            tags = tags.saturating_add(1);
        }
    }

    Some(Selector {
        parts,
        specificity: (ids, classes, tags),
        is_hover,
        unsupported: false,
    })
}

fn parse_compound_selector(token: &str) -> CompoundSelector {
    let mut comp = CompoundSelector::default();
    let bytes = token.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        match bytes[i] {
            b'*' => {
                i += 1;
            }
            b'#' => {
                i += 1;
                let start = i;
                while i < bytes.len() && !matches!(bytes[i], b'.' | b'#' | b':') {
                    i += 1;
                }
                let id = &token[start..i];
                if id.is_empty() {
                    comp.unsupported = true;
                    return comp;
                }
                comp.id = Some(id.to_owned());
            }
            b'.' => {
                i += 1;
                let start = i;
                while i < bytes.len() && !matches!(bytes[i], b'.' | b'#' | b':') {
                    i += 1;
                }
                let cls = &token[start..i];
                if cls.is_empty() {
                    comp.unsupported = true;
                    return comp;
                }
                comp.classes.push(cls.to_owned());
            }
            b':' => {
                // Pseudo-element `::...` is unsupported
                if bytes.get(i + 1) == Some(&b':') {
                    comp.unsupported = true;
                    return comp;
                }
                i += 1;
                let start = i;
                while i < bytes.len() && !matches!(bytes[i], b'.' | b'#' | b':') {
                    i += 1;
                }
                let pseudo = token[start..i].to_ascii_lowercase();
                match pseudo.as_str() {
                    "root" => comp.is_root = true,
                    "hover" => comp.is_hover = true,
                    "link" => {}
                    _ => {
                        comp.unsupported = true;
                        return comp;
                    }
                }
            }
            _ => {
                let start = i;
                while i < bytes.len() && !matches!(bytes[i], b'.' | b'#' | b':') {
                    i += 1;
                }
                let tag = token[start..i].to_ascii_lowercase();
                if tag.is_empty()
                    || !tag
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                {
                    comp.unsupported = true;
                    return comp;
                }
                comp.tag = Some(tag);
            }
        }
    }
    comp
}

fn compound_matches(comp: &CompoundSelector, node: &DomNode) -> bool {
    if node.kind != DomNodeKind::Element && node.kind != DomNodeKind::Svg {
        return false;
    }
    if comp.is_root && node.tag != "html" {
        return false;
    }
    if let Some(ref tag) = comp.tag {
        if node.tag != *tag {
            return false;
        }
    }
    if let Some(ref id) = comp.id {
        if node.id_attr.as_deref() != Some(id.as_str()) {
            return false;
        }
    }
    for cls in &comp.classes {
        if !node.classes.iter().any(|c| c == cls) {
            return false;
        }
    }
    true
}

fn selector_matches(sel: &Selector, node_idx: usize, nodes: &[DomNode]) -> bool {
    if sel.unsupported || sel.parts.is_empty() {
        return false;
    }
    let last_idx = sel.parts.len() - 1;
    if !compound_matches(&sel.parts[last_idx].1, &nodes[node_idx]) {
        return false;
    }
    if last_idx == 0 {
        return true;
    }
    // Collect ancestor chain into fixed stack arrays (zero heap allocations, bounded by MAX_DEPTH + 4)
    const MAX_CHAIN: usize = MAX_DEPTH + 4;
    let mut chain = [0usize; MAX_CHAIN];
    let mut n = 0usize;
    let mut cur = Some(node_idx);
    while let Some(id) = cur {
        if n >= MAX_CHAIN {
            break;
        }
        chain[n] = id;
        n += 1;
        cur = nodes[id].parent;
    }
    let mut prev = [false; MAX_CHAIN];
    let mut curr = [false; MAX_CHAIN];
    for c in 0..n {
        prev[c] = compound_matches(&sel.parts[0].1, &nodes[chain[c]]);
    }
    for p in 1..sel.parts.len() {
        curr[..n].fill(false);
        let (comb, ref comp) = sel.parts[p];
        match comb {
            Some(Combinator::Child) => {
                for c in 0..n {
                    if c + 1 < n && prev[c + 1] && compound_matches(comp, &nodes[chain[c]]) {
                        curr[c] = true;
                    }
                }
            }
            Some(Combinator::Descendant) | None => {
                let mut any_above = false;
                for c in (0..n).rev() {
                    if any_above && compound_matches(comp, &nodes[chain[c]]) {
                        curr[c] = true;
                    }
                    if prev[c] {
                        any_above = true;
                    }
                }
            }
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[0]
}

// ── Cascade, Custom Properties (`var()`), and Value Parsers ────────────────

fn ua_defaults_for_tag(tag: &str, scheme: ColorScheme) -> Vec<(&'static str, &'static str)> {
    let is_dark = scheme == ColorScheme::Dark;
    match tag {
        "html" => vec![("display", "block")],
        "body" => vec![
            ("display", "block"),
            ("margin", "0"),
            ("color", if is_dark { "#e6edf7" } else { "#18202c" }),
            ("background-color", if is_dark { "#0f172a" } else { "#ffffff" }),
            ("font-family", "sans-serif"),
            ("font-size", "16px"),
            ("line-height", "1.5"),
        ],
        "h1" => vec![
            ("display", "block"),
            ("font-size", "32px"),
            ("font-weight", "700"),
            ("line-height", "1.2"),
            ("margin-top", "20px"),
            ("margin-bottom", "12px"),
        ],
        "h2" => vec![
            ("display", "block"),
            ("font-size", "24px"),
            ("font-weight", "700"),
            ("line-height", "1.25"),
            ("margin-top", "18px"),
            ("margin-bottom", "10px"),
        ],
        "h3" => vec![
            ("display", "block"),
            ("font-size", "20px"),
            ("font-weight", "600"),
            ("line-height", "1.3"),
            ("margin-top", "16px"),
            ("margin-bottom", "8px"),
        ],
        "h4" => vec![
            ("display", "block"),
            ("font-size", "16px"),
            ("font-weight", "600"),
            ("line-height", "1.35"),
            ("margin-top", "14px"),
            ("margin-bottom", "6px"),
        ],
        "h5" => vec![
            ("display", "block"),
            ("font-size", "14px"),
            ("font-weight", "600"),
            ("line-height", "1.4"),
            ("margin-top", "12px"),
            ("margin-bottom", "4px"),
        ],
        "h6" => vec![
            ("display", "block"),
            ("font-size", "13px"),
            ("font-weight", "600"),
            ("line-height", "1.4"),
            ("margin-top", "10px"),
            ("margin-bottom", "4px"),
        ],
        "p" => vec![("display", "block"), ("margin-bottom", "12px")],
        "a" => vec![
            ("display", "inline"),
            ("color", if is_dark { "#60a5fa" } else { "#2563eb" }),
            ("text-decoration", "underline"),
        ],
        "strong" | "b" => vec![("display", "inline"), ("font-weight", "700")],
        "em" | "i" => vec![("display", "inline"), ("font-style", "italic")],
        "small" => vec![("display", "inline"), ("font-size", "13px")],
        "code" => vec![
            ("display", "inline"),
            ("font-family", "monospace"),
            ("font-size", "14px"),
        ],
        "pre" => vec![
            ("display", "block"),
            ("font-family", "monospace"),
            ("font-size", "13px"),
            ("padding", "12px"),
            ("margin-bottom", "12px"),
            ("border-radius", "6px"),
            ("background-color", if is_dark { "#1e293b" } else { "#f1f5f9" }),
        ],
        "blockquote" => vec![
            ("display", "block"),
            ("margin-top", "12px"),
            ("margin-bottom", "12px"),
            ("padding", "8px 16px"),
            ("border-left", if is_dark { "3px solid #475569" } else { "3px solid #94a3b8" }),
        ],
        "ul" => vec![
            ("display", "block"),
            ("list-style-type", "disc"),
            ("margin-bottom", "12px"),
            ("padding-left", "20px"),
        ],
        "ol" => vec![
            ("display", "block"),
            ("list-style-type", "decimal"),
            ("margin-bottom", "12px"),
            ("padding-left", "20px"),
        ],
        "li" => vec![("display", "block"), ("margin-bottom", "4px")],
        "dl" => vec![("display", "block"), ("margin-bottom", "12px")],
        "dt" => vec![
            ("display", "block"),
            ("font-weight", "700"),
            ("margin-top", "8px"),
        ],
        "dd" => vec![
            ("display", "block"),
            ("margin-left", "20px"),
            ("margin-bottom", "6px"),
        ],
        "figure" => vec![
            ("display", "block"),
            ("margin-top", "12px"),
            ("margin-bottom", "12px"),
        ],
        "video" | "audio" => vec![
            ("display", "block"),
            ("margin-top", "8px"),
            ("margin-bottom", "12px"),
        ],
        "figcaption" => vec![
            ("display", "block"),
            ("font-size", "13px"),
            ("margin-top", "6px"),
        ],
        "table" => vec![("display", "block"), ("margin-bottom", "16px")],
        "caption" => vec![
            ("display", "block"),
            ("text-align", "center"),
            ("padding-bottom", "6px"),
        ],
        "th" => vec![
            ("display", "block"),
            ("font-weight", "700"),
            ("padding", "8px 10px"),
            ("text-align", "left"),
        ],
        "td" => vec![("display", "block"), ("padding", "8px 10px")],
        "hr" => vec![
            ("display", "block"),
            ("margin-top", "16px"),
            ("margin-bottom", "16px"),
            ("height", "1px"),
            ("background-color", if is_dark { "#334155" } else { "#cbd5e1" }),
        ],
        "details" => vec![("display", "block"), ("margin-bottom", "12px")],
        "summary" => vec![("display", "block"), ("font-weight", "600")],
        "span" | "br" => vec![("display", "inline")],
        "img" | "svg" => vec![("display", "inline-block")],
        _ => vec![("display", "block")],
    }
}

trait VarLookup {
    fn get_var(&self, name: &str) -> Option<&str>;
}

impl VarLookup for HashMap<String, String> {
    fn get_var(&self, name: &str) -> Option<&str> {
        self.get(name).map(String::as_str)
    }
}

struct VarScope {
    parent: Option<Arc<VarScope>>,
    own: HashMap<String, String>,
    total_bytes: usize,
    total_count: usize,
}

impl VarScope {
    fn empty() -> Self {
        Self {
            parent: None,
            own: HashMap::new(),
            total_bytes: 0,
            total_count: 0,
        }
    }
}

impl VarLookup for VarScope {
    fn get_var(&self, name: &str) -> Option<&str> {
        let mut cur: Option<&VarScope> = Some(self);
        while let Some(scope) = cur {
            if let Some(val) = scope.own.get(name) {
                return Some(val.as_str());
            }
            cur = scope.parent.as_deref();
        }
        None
    }
}

struct LayeredVarLookup<'a> {
    own: &'a HashMap<String, String>,
    parent: &'a VarScope,
}

impl<'a> VarLookup for LayeredVarLookup<'a> {
    fn get_var(&self, name: &str) -> Option<&str> {
        if let Some(val) = self.own.get(name) {
            return Some(val.as_str());
        }
        self.parent.get_var(name)
    }
}

struct MatchedDecl<'a> {
    important: bool,
    origin: u8, // 0 = UA, 1 = author stylesheet, 2 = inline style
    specificity: (u16, u16, u16),
    order: usize,
    name: &'a str,
    value: &'a str,
}

fn resolve_dom_styles(
    root_idx: usize,
    nodes: &[DomNode],
    rules: &[CssRule],
    viewport_width: f64,
    scheme: ColorScheme,
    styles: &mut [ResolvedStyle],
    custom_vars: &mut [Arc<VarScope>],
    truncated: &mut bool,
) {
    let mut total_decl_evals: usize = 0;
    let mut total_selector_checks: usize = 0;
    let mut work_stack: Vec<(usize, Option<usize>)> = vec![(root_idx, None)];

    while let Some((node_idx, parent_idx)) = work_stack.pop() {
        let node = &nodes[node_idx];

        // Inherit custom variables via persistent layered VarScope (O(1), NEVER clones parent HashMap)
        let parent_scope: Arc<VarScope> = parent_idx
            .map(|p| Arc::clone(&custom_vars[p]))
            .unwrap_or_else(|| Arc::new(VarScope::empty()));
        let mut vars = Arc::clone(&parent_scope);
        let parent_font_size = parent_idx.map(|p| styles[p].font_size).unwrap_or(16.0);

        let mut style = match parent_idx {
            Some(p) => ResolvedStyle::inherit_from(&styles[p]),
            None => ResolvedStyle::root_default(scheme),
        };

        if node.kind == DomNodeKind::Text {
            if let Some(p) = parent_idx {
                style.text_decoration = styles[p].text_decoration.clone();
                style.hover_color = styles[p].hover_color.clone();
            }
        }

        if node.kind == DomNodeKind::Element || node.kind == DomNodeKind::Svg {
            let ua_defaults = ua_defaults_for_tag(&node.tag, scheme);
            let inline_decls = node
                .inline_style
                .as_deref()
                .map(|s| parse_css_declarations_capped(s, false, 128))
                .unwrap_or_default();

            let mut normal_decls: Vec<MatchedDecl<'_>> = Vec::with_capacity(ua_defaults.len() + 16);
            let mut hover_decls: Vec<MatchedDecl<'_>> = Vec::new();

            // 1. UA defaults (borrowed &'static str)
            for (idx, &(k, v)) in ua_defaults.iter().enumerate() {
                normal_decls.push(MatchedDecl {
                    important: false,
                    origin: 0,
                    specificity: (0, 0, 0),
                    order: idx,
                    name: k,
                    value: v,
                });
            }

            // 2. Author stylesheet rules: deduplicate shared selector-list Arcs and bound total work
            if total_decl_evals < MAX_TOTAL_STYLE_DECL_EVALS
                && total_selector_checks < MAX_TOTAL_SELECTOR_CHECKS
            {
                let mut normal_blocks: Vec<((u16, u16, u16), usize, &[CssDecl])> = Vec::new();
                let mut hover_blocks: Vec<((u16, u16, u16), usize, &[CssDecl])> = Vec::new();
                let mut last_normal_ptr: Option<*const Vec<CssDecl>> = None;
                let mut last_hover_ptr: Option<*const Vec<CssDecl>> = None;

                for rule in rules {
                    if total_selector_checks >= MAX_TOTAL_SELECTOR_CHECKS {
                        *truncated = true;
                        break;
                    }
                    total_selector_checks += 1;
                    if selector_matches(&rule.selector, node_idx, nodes) {
                        let ptr = Arc::as_ptr(&rule.declarations);
                        let key = (rule.selector.specificity, rule.order);
                        if rule.selector.is_hover {
                            if last_hover_ptr == Some(ptr) {
                                if let Some(last) = hover_blocks.last_mut() {
                                    if key > (last.0, last.1) {
                                        last.0 = key.0;
                                        last.1 = key.1;
                                    }
                                }
                            } else {
                                hover_blocks.push((key.0, key.1, rule.declarations.as_slice()));
                                last_hover_ptr = Some(ptr);
                            }
                        } else if last_normal_ptr == Some(ptr) {
                            if let Some(last) = normal_blocks.last_mut() {
                                if key > (last.0, last.1) {
                                    last.0 = key.0;
                                    last.1 = key.1;
                                }
                            }
                        } else {
                            normal_blocks.push((key.0, key.1, rule.declarations.as_slice()));
                            last_normal_ptr = Some(ptr);
                        }
                    }
                }

                let mut node_author_decls = 0usize;
                'normal_outer: for (spec, order, decls) in normal_blocks {
                    for d in decls {
                        if node_author_decls >= MAX_MATCHED_DECLS_PER_NODE
                            || total_decl_evals >= MAX_TOTAL_STYLE_DECL_EVALS
                        {
                            *truncated = true;
                            break 'normal_outer;
                        }
                        node_author_decls += 1;
                        total_decl_evals += 1;
                        normal_decls.push(MatchedDecl {
                            important: d.important,
                            origin: 1,
                            specificity: spec,
                            order,
                            name: d.name.as_str(),
                            value: d.value.as_str(),
                        });
                    }
                }

                let mut node_hover_decls = 0usize;
                'hover_outer: for (spec, order, decls) in hover_blocks {
                    for d in decls {
                        if node_hover_decls >= MAX_MATCHED_DECLS_PER_NODE
                            || total_decl_evals >= MAX_TOTAL_STYLE_DECL_EVALS
                        {
                            *truncated = true;
                            break 'hover_outer;
                        }
                        node_hover_decls += 1;
                        total_decl_evals += 1;
                        hover_decls.push(MatchedDecl {
                            important: d.important,
                            origin: 1,
                            specificity: spec,
                            order,
                            name: d.name.as_str(),
                            value: d.value.as_str(),
                        });
                    }
                }
            }

            // 3. Inline style=""
            for (idx, d) in inline_decls.iter().enumerate() {
                normal_decls.push(MatchedDecl {
                    important: d.important,
                    origin: 2,
                    specificity: (u16::MAX, 0, 0),
                    order: idx,
                    name: d.name.as_str(),
                    value: d.value.as_str(),
                });
            }

            normal_decls.sort_by_key(|d| (d.important, d.origin, d.specificity, d.order));

            // Pass 1: apply custom properties (`--*`) in cascade order into a small delta map
            // without ever cloning the parent's HashMap.
            let has_custom = normal_decls.iter().any(|d| d.name.starts_with("--"));
            if has_custom {
                let mut own_vars: HashMap<String, String> = HashMap::new();
                let mut cur_bytes = parent_scope.total_bytes;
                let mut cur_count = parent_scope.total_count;
                for d in &normal_decls {
                    if d.name.starts_with("--") {
                        let resolved_val = {
                            let lookup = LayeredVarLookup {
                                own: &own_vars,
                                parent: parent_scope.as_ref(),
                            };
                            resolve_css_vars_lookup(d.value, &lookup, 0)
                        };
                        let (is_same, old_bytes, is_existing) = {
                            let existing = own_vars
                                .get(d.name)
                                .map(String::as_str)
                                .or_else(|| parent_scope.get_var(d.name));
                            (
                                existing == Some(resolved_val.as_str()),
                                existing.map(|old| d.name.len() + old.len()).unwrap_or(0),
                                existing.is_some(),
                            )
                        };
                        if is_same {
                            continue;
                        }
                        let new_bytes = d.name.len() + resolved_val.len();
                        let next_total = cur_bytes
                            .saturating_sub(old_bytes)
                            .saturating_add(new_bytes);
                        if (is_existing || cur_count < MAX_NODE_CUSTOM_VARS)
                            && next_total <= MAX_NODE_CUSTOM_VARS_BYTES
                        {
                            if !is_existing {
                                cur_count += 1;
                            }
                            cur_bytes = next_total;
                            own_vars.insert(d.name.to_owned(), resolved_val);
                        }
                    }
                }
                if !own_vars.is_empty() {
                    vars = Arc::new(VarScope {
                        parent: Some(Arc::clone(&parent_scope)),
                        own: own_vars,
                        total_bytes: cur_bytes,
                        total_count: cur_count,
                    });
                }
            }

            // Pass 2: apply `font-size` and `color` first so `em` lengths and `currentColor`
            // on the same element always resolve against the element's own computed values.
            for d in &normal_decls {
                if d.name == "font-size" {
                    let resolved = resolve_css_vars_lookup(d.value, vars.as_ref(), 0);
                    if let Some(sz) = parse_font_size(&resolved, parent_font_size, viewport_width) {
                        style.font_size = sz;
                    }
                } else if d.name == "color" {
                    let resolved = resolve_css_vars_lookup(d.value, vars.as_ref(), 0);
                    if let Some(c) = parse_css_color(&resolved, Some(&style.color)) {
                        style.color = c;
                    }
                }
            }

            // Pass 3: apply all normal properties
            for d in &normal_decls {
                if d.name.starts_with("--") || d.name == "font-size" || d.name == "color" {
                    continue;
                }
                let resolved = resolve_css_vars_lookup(d.value, vars.as_ref(), 0);
                apply_css_property(&mut style, d.name, &resolved, parent_font_size, viewport_width);
            }

            // Pass 4: apply `:hover` overrides (color, background-color, border-color, text-decoration, opacity)
            if !hover_decls.is_empty() {
                hover_decls.sort_by_key(|d| (d.important, d.origin, d.specificity, d.order));
                for d in &hover_decls {
                    let resolved = resolve_css_vars_lookup(d.value, vars.as_ref(), 0);
                    match d.name {
                        "color" => {
                            if let Some(c) = parse_css_color(&resolved, Some(&style.color)) {
                                style.hover_color = Some(c);
                            }
                        }
                        "background" | "background-color" => {
                            if let Some(c) = parse_css_color(&resolved, Some(&style.color)) {
                                style.hover_bg_color = Some(c);
                            }
                        }
                        "border-color" => {
                            if let Some(c) = parse_css_color(&resolved, Some(&style.color)) {
                                style.hover_border_color = Some(c);
                            }
                        }
                        "border-bottom-color" => {
                            if let Some(c) = parse_css_color(&resolved, Some(&style.color)) {
                                style.hover_border_bottom_color = Some(c);
                            }
                        }
                        "border-bottom" => {
                            if let Some((_, Some(c))) =
                                parse_border_shorthand(&resolved, style.font_size, viewport_width, &style.color)
                            {
                                style.hover_border_bottom_color = Some(c);
                            }
                        }
                        "text-decoration" => {
                            let low = resolved.trim().to_ascii_lowercase();
                            if matches!(low.as_str(), "none" | "underline" | "line-through") {
                                style.hover_text_decoration = Some(low);
                            }
                        }
                        "opacity" => {
                            if let Ok(n) = resolved.trim().parse::<f64>() {
                                style.hover_opacity = Some(n.clamp(0.0, 1.0));
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        styles[node_idx] = style;
        custom_vars[node_idx] = vars;

        for &child_idx in nodes[node_idx].children.iter().rev() {
            work_stack.push((child_idx, Some(node_idx)));
        }
    }
}

fn push_str_capped(out: &mut String, s: &str, max_bytes: usize) {
    if out.len() >= max_bytes {
        return;
    }
    let avail = max_bytes - out.len();
    if s.len() <= avail {
        out.push_str(s);
    } else {
        let mut cut = avail;
        while cut > 0 && !s.is_char_boundary(cut) {
            cut -= 1;
        }
        out.push_str(&s[..cut]);
    }
}

fn resolve_css_vars_into<V: VarLookup>(
    val: &str,
    vars: &V,
    depth: usize,
    out: &mut String,
    expansions: &mut usize,
) {
    if out.len() >= MAX_VAR_VALUE_BYTES {
        return;
    }
    if depth >= MAX_VAR_DEPTH || *expansions >= MAX_VAR_EXPANSIONS || !val.contains("var(") {
        push_str_capped(out, val, MAX_VAR_VALUE_BYTES);
        return;
    }
    let mut rest = val;
    while let Some(pos) = rest.find("var(") {
        push_str_capped(out, &rest[..pos], MAX_VAR_VALUE_BYTES);
        if out.len() >= MAX_VAR_VALUE_BYTES {
            return;
        }
        let after = &rest[pos + 4..];
        let Some(end_paren) = find_matching_paren(after) else {
            push_str_capped(out, &rest[pos..], MAX_VAR_VALUE_BYTES);
            return;
        };
        if *expansions >= MAX_VAR_EXPANSIONS {
            return;
        }
        *expansions += 1;
        let inner = &after[..end_paren];
        let (var_name, fallback) = match split_first_top_level_comma(inner) {
            Some((a, b)) => (a.trim(), Some(b.trim())),
            None => (inner.trim(), None),
        };
        if let Some(found) = vars.get_var(var_name) {
            resolve_css_vars_into(found, vars, depth + 1, out, expansions);
        } else if let Some(fb) = fallback {
            resolve_css_vars_into(fb, vars, depth + 1, out, expansions);
        }
        rest = &after[end_paren + 1..];
    }
    push_str_capped(out, rest, MAX_VAR_VALUE_BYTES);
}

fn resolve_css_vars_lookup<V: VarLookup>(val: &str, vars: &V, depth: usize) -> String {
    let mut out = String::with_capacity(val.len().min(MAX_VAR_VALUE_BYTES));
    let mut expansions = 0usize;
    resolve_css_vars_into(val, vars, depth, &mut out, &mut expansions);
    out
}

pub(crate) fn resolve_css_vars(val: &str, vars: &HashMap<String, String>, depth: usize) -> String {
    resolve_css_vars_lookup(val, vars, depth)
}

fn find_matching_paren(s: &str) -> Option<usize> {
    let mut depth = 1usize;
    for (idx, ch) in s.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return Some(idx);
                }
            }
            _ => {}
        }
    }
    None
}

fn split_first_top_level_comma(s: &str) -> Option<(&str, &str)> {
    let mut depth = 0usize;
    for (idx, ch) in s.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => return Some((&s[..idx], &s[idx + 1..])),
            _ => {}
        }
    }
    None
}

fn apply_css_property(
    style: &mut ResolvedStyle,
    name: &str,
    val: &str,
    _parent_font_size: f64,
    viewport_width: f64,
) {
    let em = style.font_size;
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return;
    }
    match name {
        "display" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(
                low.as_str(),
                "block" | "inline" | "inline-block" | "flex" | "inline-flex" | "grid" | "inline-grid" | "none"
            ) {
                style.display = low;
            }
        }
        "list-style-type" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(
                low.as_str(),
                "none" | "disc" | "circle" | "square" | "decimal"
            ) {
                style.list_style_type = low;
            }
        }
        "list-style" => {
            let low = trimmed.to_ascii_lowercase();
            for tok in low.split_whitespace() {
                if matches!(tok, "none" | "disc" | "circle" | "square" | "decimal") {
                    style.list_style_type = tok.to_owned();
                    break;
                }
            }
        }
        "position" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(
                low.as_str(),
                "static" | "relative" | "absolute" | "fixed" | "sticky"
            ) {
                style.position = low;
            }
        }
        "top" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.top = None;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.top = Some(px.clamp(-10000.0, 10000.0));
            }
        }
        "right" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.right = None;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.right = Some(px.clamp(-10000.0, 10000.0));
            }
        }
        "bottom" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.bottom = None;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.bottom = Some(px.clamp(-10000.0, 10000.0));
            }
        }
        "left" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.left = None;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.left = Some(px.clamp(-10000.0, 10000.0));
            }
        }
        "inset" => {
            let toks: Vec<&str> = trimmed.split_whitespace().collect();
            let (t, r, b, l) = expand_4_sides(&toks);
            if let Some(v) = t.and_then(|s| parse_length_px(s, em, viewport_width)) {
                style.top = Some(v.clamp(-10000.0, 10000.0));
            }
            if let Some(v) = r.and_then(|s| parse_length_px(s, em, viewport_width)) {
                style.right = Some(v.clamp(-10000.0, 10000.0));
            }
            if let Some(v) = b.and_then(|s| parse_length_px(s, em, viewport_width)) {
                style.bottom = Some(v.clamp(-10000.0, 10000.0));
            }
            if let Some(v) = l.and_then(|s| parse_length_px(s, em, viewport_width)) {
                style.left = Some(v.clamp(-10000.0, 10000.0));
            }
        }
        "overflow" | "overflow-x" | "overflow-y" => {
            let low = trimmed.to_ascii_lowercase();
            let first = low.split_whitespace().next().unwrap_or("");
            if matches!(first, "visible" | "hidden" | "clip" | "scroll" | "auto") {
                style.overflow = first.to_owned();
            }
        }
        "visibility" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(low.as_str(), "visible" | "hidden" | "collapse") {
                style.visibility = low;
            }
        }
        "clip" => {
            let low = trimmed.to_ascii_lowercase();
            if low == "auto" {
                style.clip_hidden = false;
            } else if low.starts_with("rect(") {
                let inner = low
                    .trim_start_matches("rect(")
                    .trim_end_matches(')')
                    .replace(',', " ");
                let nums: Vec<f64> = inner
                    .split_whitespace()
                    .filter_map(|t| parse_length_px(t, em, viewport_width))
                    .collect();
                if nums.len() == 4
                    && (nums[0] == nums[2] || nums[1] == nums[3] || nums.iter().all(|&v| v <= 1.0))
                {
                    style.clip_hidden = true;
                }
            }
        }
        "clip-path" => {
            let low = trimmed.to_ascii_lowercase();
            if low == "none" {
                style.clip_hidden = false;
            } else if low.contains("inset(50%") || low.contains("inset(100%") {
                style.clip_hidden = true;
            }
        }
        "color" => {
            if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.color = c;
            }
        }
        "background-color" => {
            let low = trimmed.to_ascii_lowercase();
            if low == "transparent" || low == "none" {
                style.bg_color = None;
            } else if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.bg_color = Some(c);
                style.bg_gradient = None;
            }
        }
        "background" => {
            let low = trimmed.to_ascii_lowercase();
            if low == "none" || low == "transparent" {
                style.bg_color = None;
                style.bg_gradient = None;
            } else if let Some(grad) = parse_linear_gradient(trimmed, &style.color) {
                style.bg_gradient = Some(grad);
                style.bg_color = None;
            } else if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.bg_color = Some(c);
                style.bg_gradient = None;
            }
        }
        "font-family" => {
            let clean: String = trimmed
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | ',' | '-' | '_' | '\'' | '"'))
                .take(160)
                .collect();
            if !clean.trim().is_empty() {
                style.font_family = clean.trim().to_owned();
            }
        }
        "font-weight" => {
            let low = trimmed.to_ascii_lowercase();
            let w = match low.as_str() {
                "normal" => Some(400),
                "bold" | "bolder" => Some(700),
                "lighter" => Some(300),
                _ => low.parse::<u16>().ok().filter(|&n| (100..=900).contains(&n)),
            };
            if let Some(weight) = w {
                style.font_weight = weight;
            }
        }
        "font-style" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(low.as_str(), "normal" | "italic" | "oblique") {
                style.font_style = low;
            }
        }
        "line-height" => {
            let low = trimmed.to_ascii_lowercase();
            if low == "normal" {
                style.line_height = 1.4;
            } else if let Some(pct) = low.strip_suffix('%') {
                if let Ok(n) = pct.trim().parse::<f64>() {
                    style.line_height = (n / 100.0).clamp(0.8, 4.0);
                }
            } else if let Some(px) = parse_length_px(&low, em, viewport_width) {
                if em > 0.0 {
                    style.line_height = (px / em).clamp(0.8, 4.0);
                }
            } else if let Ok(unitless) = low.parse::<f64>() {
                style.line_height = unitless.clamp(0.8, 4.0);
            }
        }
        "letter-spacing" => {
            let low = trimmed.to_ascii_lowercase();
            if low == "normal" {
                style.letter_spacing = 0.0;
            } else if let Some(px) = parse_length_px(&low, em, viewport_width) {
                style.letter_spacing = px.clamp(-4.0, 24.0);
            }
        }
        "text-align" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(low.as_str(), "left" | "center" | "right" | "justify") {
                style.text_align = low;
            } else if low == "start" {
                style.text_align = "left".to_owned();
            } else if low == "end" {
                style.text_align = "right".to_owned();
            }
        }
        "text-decoration" => {
            let low = trimmed.to_ascii_lowercase();
            if low.contains("none") {
                style.text_decoration = "none".to_owned();
            } else if low.contains("underline") {
                style.text_decoration = "underline".to_owned();
            } else if low.contains("line-through") {
                style.text_decoration = "line-through".to_owned();
            }
        }
        "text-transform" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(low.as_str(), "none" | "uppercase" | "lowercase" | "capitalize") {
                style.text_transform = low;
            }
        }
        "margin" => {
            let toks: Vec<&str> = trimmed.split_whitespace().collect();
            let (t, r, b, l) = expand_4_sides(&toks);
            if let Some(v) = t {
                if v.eq_ignore_ascii_case("auto") {
                    style.margin_top_auto = true;
                    style.margin_top = 0.0;
                } else if let Some(px) = parse_length_px(v, em, viewport_width) {
                    style.margin_top_auto = false;
                    style.margin_top = px.clamp(-200.0, 400.0);
                }
            }
            if let Some(v) = r {
                if v.eq_ignore_ascii_case("auto") {
                    style.margin_right_auto = true;
                    style.margin_right = 0.0;
                } else if let Some(px) = parse_length_px(v, em, viewport_width) {
                    style.margin_right_auto = false;
                    style.margin_right = px.clamp(-200.0, 400.0);
                }
            }
            if let Some(v) = b {
                if v.eq_ignore_ascii_case("auto") {
                    style.margin_bottom_auto = true;
                    style.margin_bottom = 0.0;
                } else if let Some(px) = parse_length_px(v, em, viewport_width) {
                    style.margin_bottom_auto = false;
                    style.margin_bottom = px.clamp(-200.0, 400.0);
                }
            }
            if let Some(v) = l {
                if v.eq_ignore_ascii_case("auto") {
                    style.margin_left_auto = true;
                    style.margin_left = 0.0;
                } else if let Some(px) = parse_length_px(v, em, viewport_width) {
                    style.margin_left_auto = false;
                    style.margin_left = px.clamp(-200.0, 400.0);
                }
            }
            style.margin_auto_x = style.margin_left_auto && style.margin_right_auto;
        }
        "margin-top" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.margin_top_auto = true;
                style.margin_top = 0.0;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.margin_top_auto = false;
                style.margin_top = px.clamp(-200.0, 400.0);
            }
        }
        "margin-right" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.margin_right_auto = true;
                style.margin_right = 0.0;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.margin_right_auto = false;
                style.margin_right = px.clamp(-200.0, 400.0);
            }
            style.margin_auto_x = style.margin_left_auto && style.margin_right_auto;
        }
        "margin-bottom" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.margin_bottom_auto = true;
                style.margin_bottom = 0.0;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.margin_bottom_auto = false;
                style.margin_bottom = px.clamp(-200.0, 400.0);
            }
        }
        "margin-left" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.margin_left_auto = true;
                style.margin_left = 0.0;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.margin_left_auto = false;
                style.margin_left = px.clamp(-200.0, 400.0);
            }
            style.margin_auto_x = style.margin_left_auto && style.margin_right_auto;
        }
        "padding" => {
            let toks: Vec<&str> = trimmed.split_whitespace().collect();
            let (t, r, b, l) = expand_4_sides(&toks);
            if let Some(px) = t.and_then(|v| parse_length_px(v, em, viewport_width)) {
                style.padding_top = px.clamp(0.0, 400.0);
            }
            if let Some(px) = r.and_then(|v| parse_length_px(v, em, viewport_width)) {
                style.padding_right = px.clamp(0.0, 400.0);
            }
            if let Some(px) = b.and_then(|v| parse_length_px(v, em, viewport_width)) {
                style.padding_bottom = px.clamp(0.0, 400.0);
            }
            if let Some(px) = l.and_then(|v| parse_length_px(v, em, viewport_width)) {
                style.padding_left = px.clamp(0.0, 400.0);
            }
        }
        "padding-top" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.padding_top = px.clamp(0.0, 400.0);
            }
        }
        "padding-right" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.padding_right = px.clamp(0.0, 400.0);
            }
        }
        "padding-bottom" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.padding_bottom = px.clamp(0.0, 400.0);
            }
        }
        "padding-left" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.padding_left = px.clamp(0.0, 400.0);
            }
        }
        "border" => {
            if let Some((w, c)) = parse_border_shorthand(trimmed, em, viewport_width, &style.color) {
                style.border_width = w;
                style.border_color = c;
            }
        }
        "border-width" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.border_width = px.clamp(0.0, 32.0);
            }
        }
        "border-color" => {
            if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.border_color = Some(c);
            }
        }
        "border-style" => {
            if trimmed.eq_ignore_ascii_case("none") || trimmed.eq_ignore_ascii_case("hidden") {
                style.border_width = 0.0;
            }
        }
        "border-top" => {
            if let Some((w, c)) = parse_border_shorthand(trimmed, em, viewport_width, &style.color) {
                style.border_top_width = w;
                style.border_top_color = c;
            }
        }
        "border-top-width" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.border_top_width = px.clamp(0.0, 32.0);
            }
        }
        "border-top-color" => {
            if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.border_top_color = Some(c);
            }
        }
        "border-right" => {
            if let Some((w, c)) = parse_border_shorthand(trimmed, em, viewport_width, &style.color) {
                style.border_right_width = w;
                style.border_right_color = c;
            }
        }
        "border-right-width" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.border_right_width = px.clamp(0.0, 32.0);
            }
        }
        "border-right-color" => {
            if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.border_right_color = Some(c);
            }
        }
        "border-bottom" => {
            if let Some((w, c)) = parse_border_shorthand(trimmed, em, viewport_width, &style.color) {
                style.border_bottom_width = w;
                style.border_bottom_color = c;
            }
        }
        "border-bottom-width" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.border_bottom_width = px.clamp(0.0, 32.0);
            }
        }
        "border-bottom-color" => {
            if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.border_bottom_color = Some(c);
            }
        }
        "border-left" => {
            if let Some((w, c)) = parse_border_shorthand(trimmed, em, viewport_width, &style.color) {
                style.border_left_width = w;
                style.border_left_color = c;
            }
        }
        "border-left-width" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.border_left_width = px.clamp(0.0, 32.0);
            }
        }
        "border-left-color" => {
            if let Some(c) = parse_css_color(trimmed, Some(&style.color)) {
                style.border_left_color = Some(c);
            }
        }
        "border-radius" => {
            let first = trimmed.split_whitespace().next().unwrap_or("");
            if let Some(pct) = first.strip_suffix('%') {
                if let Ok(n) = pct.trim().parse::<f64>() {
                    style.border_radius = n.clamp(0.0, 50.0);
                    style.border_radius_pct = true;
                }
            } else if let Some(px) = parse_length_px(first, em, viewport_width) {
                style.border_radius = px.clamp(0.0, 9999.0);
                style.border_radius_pct = false;
            }
        }
        "width" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.width = None;
                style.width_pct = None;
            } else if let Some(pct) = trimmed.strip_suffix('%') {
                if let Ok(n) = pct.trim().parse::<f64>() {
                    style.width_pct = Some(n.clamp(1.0, 100.0));
                    style.width = None;
                }
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.width = Some(px.clamp(0.0, 4000.0));
                style.width_pct = None;
            }
        }
        "max-width" => {
            if trimmed.eq_ignore_ascii_case("none") {
                style.max_width = None;
            } else if let Some(pct) = trimmed.strip_suffix('%') {
                if let Ok(n) = pct.trim().parse::<f64>() {
                    style.max_width = Some((viewport_width * n / 100.0).clamp(0.0, 4000.0));
                }
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.max_width = Some(px.clamp(0.0, 4000.0));
            }
        }
        "min-width" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.min_width = Some(px.clamp(0.0, 4000.0));
            }
        }
        "height" => {
            if trimmed.eq_ignore_ascii_case("auto") {
                style.height = None;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.height = Some(px.clamp(0.0, 4000.0));
            }
        }
        "min-height" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.min_height = Some(px.clamp(0.0, 4000.0));
            }
        }
        "max-height" => {
            if trimmed.eq_ignore_ascii_case("none") {
                style.max_height = None;
            } else if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.max_height = Some(px.clamp(0.0, 4000.0));
            }
        }
        "flex-direction" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(low.as_str(), "row" | "column") {
                style.flex_direction = low;
            }
        }
        "flex-wrap" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(low.as_str(), "nowrap" | "wrap") {
                style.flex_wrap = low;
            }
        }
        "gap" => {
            let toks: Vec<&str> = trimmed.split_whitespace().collect();
            if let Some(first) = toks.first().and_then(|v| parse_length_px(v, em, viewport_width)) {
                let g = first.clamp(0.0, 200.0);
                style.gap = g;
                style.row_gap = g;
                style.column_gap = toks
                    .get(1)
                    .and_then(|v| parse_length_px(v, em, viewport_width))
                    .map(|c| c.clamp(0.0, 200.0))
                    .unwrap_or(g);
            }
        }
        "row-gap" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.row_gap = px.clamp(0.0, 200.0);
            }
        }
        "column-gap" => {
            if let Some(px) = parse_length_px(trimmed, em, viewport_width) {
                style.column_gap = px.clamp(0.0, 200.0);
            }
        }
        "justify-content" => {
            let low = trimmed.to_ascii_lowercase();
            let norm = match low.as_str() {
                "flex-start" | "start" => Some("flex-start"),
                "center" => Some("center"),
                "flex-end" | "end" => Some("flex-end"),
                "space-between" => Some("space-between"),
                "space-around" => Some("space-around"),
                "space-evenly" => Some("space-evenly"),
                _ => None,
            };
            if let Some(jc) = norm {
                style.justify_content = jc.to_owned();
            }
        }
        "align-items" => {
            let low = trimmed.to_ascii_lowercase();
            let norm = match low.as_str() {
                "stretch" => Some("stretch"),
                "flex-start" | "start" => Some("flex-start"),
                "center" => Some("center"),
                "flex-end" | "end" => Some("flex-end"),
                "baseline" => Some("baseline"),
                _ => None,
            };
            if let Some(ai) = norm {
                style.align_items = ai.to_owned();
            }
        }
        "align-self" => {
            let low = trimmed.to_ascii_lowercase();
            let norm = match low.as_str() {
                "auto" => Some("auto"),
                "stretch" => Some("stretch"),
                "flex-start" | "start" => Some("flex-start"),
                "center" => Some("center"),
                "flex-end" | "end" => Some("flex-end"),
                "baseline" => Some("baseline"),
                _ => None,
            };
            if let Some(al) = norm {
                style.align_self = al.to_owned();
            }
        }
        "align-content" => {
            let low = trimmed.to_ascii_lowercase();
            let norm = match low.as_str() {
                "stretch" => Some("stretch"),
                "flex-start" | "start" => Some("flex-start"),
                "center" => Some("center"),
                "flex-end" | "end" => Some("flex-end"),
                "space-between" => Some("space-between"),
                "space-around" => Some("space-around"),
                "space-evenly" => Some("space-evenly"),
                _ => None,
            };
            if let Some(ac) = norm {
                style.align_content = ac.to_owned();
            }
        }
        "place-items" => {
            if let Some(first) = trimmed.split_whitespace().next() {
                let low = first.to_ascii_lowercase();
                let norm = match low.as_str() {
                    "stretch" => Some("stretch"),
                    "flex-start" | "start" => Some("flex-start"),
                    "center" => Some("center"),
                    "flex-end" | "end" => Some("flex-end"),
                    "baseline" => Some("baseline"),
                    _ => None,
                };
                if let Some(ai) = norm {
                    style.align_items = ai.to_owned();
                }
            }
        }
        "flex" | "flex-grow" => {
            let low = trimmed.to_ascii_lowercase();
            if low == "none" {
                style.flex_grow = 0.0;
            } else if low == "auto" {
                style.flex_grow = 1.0;
            } else if let Some(first) = low.split_whitespace().next() {
                if let Ok(n) = first.parse::<f64>() {
                    style.flex_grow = n.clamp(0.0, 100.0);
                }
            }
        }
        "grid-template-columns" => {
            let tracks = parse_grid_template_columns(trimmed, em, viewport_width);
            if !tracks.is_empty() {
                style.grid_cols = tracks;
            }
        }
        "opacity" => {
            if let Ok(n) = trimmed.parse::<f64>() {
                style.opacity = n.clamp(0.0, 1.0);
            }
        }
        "box-shadow" => {
            if trimmed.eq_ignore_ascii_case("none") {
                style.box_shadow = None;
            } else if let Some(sh) = parse_box_shadow(trimmed, em, viewport_width, &style.color) {
                style.box_shadow = Some(sh);
            }
        }
        "object-fit" => {
            let low = trimmed.to_ascii_lowercase();
            if matches!(low.as_str(), "contain" | "cover" | "fill" | "none" | "scale-down") {
                style.object_fit = low;
            }
        }
        _ => {}
    }
}

fn expand_4_sides<'a>(toks: &[&'a str]) -> (Option<&'a str>, Option<&'a str>, Option<&'a str>, Option<&'a str>) {
    match toks.len() {
        0 => (None, None, None, None),
        1 => (Some(toks[0]), Some(toks[0]), Some(toks[0]), Some(toks[0])),
        2 => (Some(toks[0]), Some(toks[1]), Some(toks[0]), Some(toks[1])),
        3 => (Some(toks[0]), Some(toks[1]), Some(toks[2]), Some(toks[1])),
        _ => (Some(toks[0]), Some(toks[1]), Some(toks[2]), Some(toks[3])),
    }
}

fn parse_font_size(raw: &str, parent_font_size: f64, viewport_width: f64) -> Option<f64> {
    let low = raw.trim().to_ascii_lowercase();
    let keyword = match low.as_str() {
        "xx-small" => Some(10.0),
        "x-small" => Some(11.0),
        "small" => Some(13.0),
        "medium" => Some(16.0),
        "large" => Some(18.0),
        "x-large" => Some(24.0),
        "xx-large" => Some(32.0),
        "smaller" => Some(parent_font_size * 0.85),
        "larger" => Some(parent_font_size * 1.2),
        _ => None,
    };
    if let Some(k) = keyword {
        return Some(k.clamp(8.0, 96.0));
    }
    if let Some(pct) = low.strip_suffix('%') {
        let n: f64 = pct.trim().parse().ok()?;
        return Some((parent_font_size * n / 100.0).clamp(8.0, 96.0));
    }
    parse_length_px(&low, parent_font_size, viewport_width).map(|px| px.clamp(8.0, 96.0))
}

fn parse_length_px(raw: &str, em_px: f64, viewport_width: f64) -> Option<f64> {
    parse_length_px_depth(raw, em_px, viewport_width, 0)
}

fn parse_length_px_depth(raw: &str, em_px: f64, viewport_width: f64, depth: usize) -> Option<f64> {
    if depth > MAX_CSS_VALUE_DEPTH {
        return None;
    }
    let low = raw.trim().to_ascii_lowercase();
    if low == "0" {
        return Some(0.0);
    }
    if let Some(inner) = low.strip_prefix("clamp(").and_then(|s| s.strip_suffix(')')) {
        let args = split_top_level(inner, ',');
        if args.len() == 3 {
            let lo = parse_length_expr_px_depth(&args[0], em_px, viewport_width, depth + 1)?;
            let mid = parse_length_expr_px_depth(&args[1], em_px, viewport_width, depth + 1)?;
            let hi = parse_length_expr_px_depth(&args[2], em_px, viewport_width, depth + 1)?;
            return Some(mid.max(lo).min(hi));
        }
        return None;
    }
    if let Some(inner) = low.strip_prefix("min(").and_then(|s| s.strip_suffix(')')) {
        let args = split_top_level(inner, ',');
        let mut best: Option<f64> = None;
        for a in args {
            if let Some(v) = parse_length_expr_px_depth(&a, em_px, viewport_width, depth + 1) {
                best = Some(best.map_or(v, |cur| cur.min(v)));
            }
        }
        return best;
    }
    if let Some(inner) = low.strip_prefix("max(").and_then(|s| s.strip_suffix(')')) {
        let args = split_top_level(inner, ',');
        let mut best: Option<f64> = None;
        for a in args {
            if let Some(v) = parse_length_expr_px_depth(&a, em_px, viewport_width, depth + 1) {
                best = Some(best.map_or(v, |cur| cur.max(v)));
            }
        }
        return best;
    }
    if let Some(inner) = low.strip_prefix("calc(").and_then(|s| s.strip_suffix(')')) {
        return parse_length_expr_px_depth(inner, em_px, viewport_width, depth + 1);
    }
    if let Some(n) = low.strip_suffix("px") {
        return n.trim().parse::<f64>().ok().filter(|v| v.is_finite());
    }
    if let Some(n) = low.strip_suffix("rem") {
        return n.trim().parse::<f64>().ok().filter(|v| v.is_finite()).map(|v| v * 16.0);
    }
    if let Some(n) = low.strip_suffix("em") {
        return n.trim().parse::<f64>().ok().filter(|v| v.is_finite()).map(|v| v * em_px);
    }
    if let Some(n) = low.strip_suffix("ch") {
        return n
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v * em_px * 0.55);
    }
    if let Some(n) = low.strip_suffix("vw") {
        return n
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v * viewport_width / 100.0);
    }
    if let Some(n) = low.strip_suffix("pt") {
        return n
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v * 1.3333);
    }
    None
}

fn parse_length_expr_px_depth(raw: &str, em_px: f64, viewport_width: f64, depth: usize) -> Option<f64> {
    if depth > MAX_CSS_VALUE_DEPTH {
        return None;
    }
    let trimmed = raw.trim();
    if let Some(v) = parse_length_px_depth(trimmed, em_px, viewport_width, depth + 1) {
        return Some(v);
    }
    // Simple additive expressions like `1.45rem + 2.1vw` or `100% - 12px`
    let mut sum = 0.0;
    let mut sign = 1.0;
    let mut saw_term = false;
    for tok in trimmed.split_whitespace() {
        if tok == "+" {
            sign = 1.0;
        } else if tok == "-" {
            sign = -1.0;
        } else if let Some(v) = parse_length_px_depth(tok, em_px, viewport_width, depth + 1) {
            sum += sign * v;
            saw_term = true;
            sign = 1.0;
        } else if let Some(pct) = tok.strip_suffix('%').and_then(|s| s.parse::<f64>().ok()) {
            sum += sign * (viewport_width * pct / 100.0);
            saw_term = true;
            sign = 1.0;
        } else {
            return None;
        }
    }
    if saw_term && sum.is_finite() {
        Some(sum)
    } else {
        None
    }
}

fn tokenize_css_value(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0usize;
    for ch in raw.chars() {
        if ch == '(' {
            depth += 1;
            cur.push(ch);
        } else if ch == ')' {
            depth = depth.saturating_sub(1);
            cur.push(ch);
        } else if ch.is_ascii_whitespace() && depth == 0 {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn parse_border_shorthand(
    raw: &str,
    em: f64,
    viewport_width: f64,
    current_color: &str,
) -> Option<(f64, Option<String>)> {
    let low = raw.trim().to_ascii_lowercase();
    if low == "none" || low == "0" {
        return Some((0.0, None));
    }
    let mut width: f64 = 1.0;
    let mut color: Option<String> = None;
    let mut is_none = false;

    for tok in tokenize_css_value(raw) {
        let t = tok.to_ascii_lowercase();
        if t == "none" || t == "hidden" {
            is_none = true;
        } else if matches!(t.as_str(), "solid" | "dashed" | "dotted" | "double") {
            // supported border style keyword
        } else if t == "thin" {
            width = 1.0;
        } else if t == "medium" {
            width = 2.0;
        } else if t == "thick" {
            width = 3.0;
        } else if let Some(px) = parse_length_px(&t, em, viewport_width) {
            width = px.clamp(0.0, 32.0);
        } else if let Some(c) = parse_css_color(&tok, Some(current_color)) {
            color = Some(c);
        }
    }
    if is_none || width <= 0.0 {
        Some((0.0, None))
    } else {
        Some((width, color.or_else(|| Some(current_color.to_owned()))))
    }
}

fn parse_box_shadow(
    raw: &str,
    em: f64,
    viewport_width: f64,
    current_color: &str,
) -> Option<BoxShadow> {
    // Use first shadow if comma-separated
    let first = split_top_level(raw, ',').into_iter().next()?;
    let mut nums: Vec<f64> = Vec::new();
    let mut color: Option<String> = None;

    for tok in tokenize_css_value(&first) {
        if tok.eq_ignore_ascii_case("inset") {
            return None;
        }
        if let Some(px) = parse_length_px(&tok, em, viewport_width) {
            nums.push(px);
        } else if let Some(c) = parse_css_color(&tok, Some(current_color)) {
            color = Some(c);
        }
    }
    if nums.len() < 2 {
        return None;
    }
    Some(BoxShadow {
        x: nums[0].clamp(-64.0, 64.0),
        y: nums[1].clamp(-64.0, 64.0),
        blur: nums.get(2).copied().unwrap_or(0.0).clamp(0.0, 64.0),
        spread: nums.get(3).copied().unwrap_or(0.0).clamp(-32.0, 32.0),
        color: color.unwrap_or_else(|| "rgba(0,0,0,0.22)".to_owned()),
    })
}

fn parse_linear_gradient(raw: &str, current_color: &str) -> Option<LinearGradient> {
    let low = raw.to_ascii_lowercase();
    let pos = low.find("linear-gradient(")?;
    let after = &raw[pos + 16..];
    let end = find_matching_paren(after)?;
    let inner = &after[..end];
    let args = split_top_level(inner, ',');
    if args.len() < 2 {
        return None;
    }

    let mut angle_deg = 180.0_f64;
    let mut start_idx = 0usize;
    let first = args[0].trim().to_ascii_lowercase();

    if let Some(deg) = first.strip_suffix("deg") {
        if let Ok(a) = deg.trim().parse::<f64>() {
            angle_deg = a.rem_euclid(360.0);
            start_idx = 1;
        }
    } else if first.starts_with("to ") {
        let dir = first[3..].trim();
        let parsed = match dir {
            "top" => Some(0.0),
            "right" => Some(90.0),
            "bottom" => Some(180.0),
            "left" => Some(270.0),
            "top right" | "right top" => Some(45.0),
            "bottom right" | "right bottom" => Some(135.0),
            "bottom left" | "left bottom" => Some(225.0),
            "top left" | "left top" => Some(315.0),
            _ => None,
        };
        if let Some(a) = parsed {
            angle_deg = a;
            start_idx = 1;
        }
    }

    let mut raw_stops: Vec<(String, Option<f64>)> = Vec::new();
    for arg in &args[start_idx..] {
        let toks = tokenize_css_value(arg.trim());
        if toks.is_empty() {
            continue;
        }
        let Some(col) = parse_css_color(&toks[0], Some(current_color)) else {
            continue;
        };
        let pos_opt = toks.get(1).and_then(|t| {
            t.strip_suffix('%')
                .and_then(|n| n.trim().parse::<f64>().ok())
                .map(|p| (p / 100.0).clamp(0.0, 1.0))
        });
        raw_stops.push((col, pos_opt));
    }

    if raw_stops.len() < 2 {
        return None;
    }

    let n = raw_stops.len();
    let mut stops = Vec::with_capacity(n);
    for (idx, (color, p_opt)) in raw_stops.into_iter().enumerate() {
        let pos = p_opt.unwrap_or_else(|| {
            if n <= 1 {
                0.0
            } else {
                idx as f64 / (n - 1) as f64
            }
        });
        stops.push(GradientStop { color, pos });
    }
    Some(LinearGradient { angle_deg, stops })
}

fn parse_grid_template_columns(raw: &str, em: f64, viewport_width: f64) -> Vec<GridTrack> {
    parse_grid_template_columns_depth(raw, em, viewport_width, 0)
}

fn parse_grid_template_columns_depth(
    raw: &str,
    em: f64,
    viewport_width: f64,
    depth: usize,
) -> Vec<GridTrack> {
    if depth > MAX_CSS_VALUE_DEPTH {
        return Vec::new();
    }
    let mut tracks = Vec::new();
    for tok in tokenize_css_value(raw) {
        let low = tok.to_ascii_lowercase();
        if let Some(rest) = low.strip_prefix("repeat(").and_then(|s| s.strip_suffix(')')) {
            if let Some((count_str, pattern)) = split_first_top_level_comma(rest) {
                let c_trim = count_str.trim();
                let pat_trim = pattern.trim();
                if c_trim == "auto-fit" || c_trim == "auto-fill" {
                    let min_px = extract_minmax_min_px(pat_trim, em, viewport_width).unwrap_or(240.0);
                    let usable = (viewport_width - 48.0).max(min_px);
                    let count = (usable / min_px.max(80.0)).floor().clamp(1.0, 12.0) as usize;
                    for _ in 0..count {
                        tracks.push(GridTrack {
                            kind: "fr".to_owned(),
                            value: 1.0,
                        });
                    }
                } else if let Ok(n) = c_trim.parse::<usize>() {
                    let capped = n.clamp(1, 12);
                    let sub = parse_grid_template_columns_depth(pat_trim, em, viewport_width, depth + 1);
                    for _ in 0..capped {
                        for t in &sub {
                            if tracks.len() < 12 {
                                tracks.push(t.clone());
                            }
                        }
                    }
                }
            }
            continue;
        }
        if let Some(t) = parse_single_grid_track_depth(&low, em, viewport_width, depth + 1) {
            if tracks.len() < 12 {
                tracks.push(t);
            }
        }
    }
    tracks
}

fn extract_minmax_min_px(pat: &str, em: f64, viewport_width: f64) -> Option<f64> {
    let inner = pat.strip_prefix("minmax(")?.strip_suffix(')')?;
    let (min_s, _) = split_first_top_level_comma(inner)?;
    parse_length_px(min_s.trim(), em, viewport_width)
}

fn parse_single_grid_track_depth(
    low: &str,
    em: f64,
    viewport_width: f64,
    depth: usize,
) -> Option<GridTrack> {
    if depth > MAX_CSS_VALUE_DEPTH {
        return None;
    }
    if low == "auto" {
        return Some(GridTrack {
            kind: "auto".to_owned(),
            value: 1.0,
        });
    }
    if let Some(inner) = low.strip_prefix("minmax(").and_then(|s| s.strip_suffix(')')) {
        if let Some((_, max_s)) = split_first_top_level_comma(inner) {
            return parse_single_grid_track_depth(max_s.trim(), em, viewport_width, depth + 1);
        }
    }
    if let Some(fr) = low.strip_suffix("fr") {
        let n: f64 = fr.trim().parse().ok()?;
        if n > 0.0 && n.is_finite() {
            return Some(GridTrack {
                kind: "fr".to_owned(),
                value: n.clamp(0.1, 24.0),
            });
        }
    }
    if let Some(px) = parse_length_px(low, em, viewport_width) {
        if px > 0.0 {
            return Some(GridTrack {
                kind: "px".to_owned(),
                value: px.clamp(16.0, 2400.0),
            });
        }
    }
    None
}

pub(crate) fn parse_css_color(raw: &str, current_color: Option<&str>) -> Option<String> {
    parse_css_color_depth(raw, current_color, 0)
}

fn parse_css_color_depth(raw: &str, current_color: Option<&str>, depth: usize) -> Option<String> {
    if depth > MAX_CSS_VALUE_DEPTH {
        return None;
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let low = trimmed.to_ascii_lowercase();
    if low == "transparent" {
        return Some("transparent".to_owned());
    }
    if low == "currentcolor" {
        return current_color.map(ToOwned::to_owned);
    }

    // Check color-mix(in srgb, <c1> <pct>%, <c2>)
    if let Some(inner) = low.strip_prefix("color-mix(").and_then(|s| s.strip_suffix(')')) {
        return parse_color_mix_depth(inner, current_color, depth + 1);
    }

    // Check rgb() / rgba() / hsl() / hsla()
    if let Some(inner) = low.strip_prefix("rgba(").and_then(|s| s.strip_suffix(')')) {
        return parse_rgb_fn(inner);
    }
    if let Some(inner) = low.strip_prefix("rgb(").and_then(|s| s.strip_suffix(')')) {
        return parse_rgb_fn(inner);
    }
    if let Some(inner) = low.strip_prefix("hsla(").and_then(|s| s.strip_suffix(')')) {
        return parse_hsl_fn(inner);
    }
    if let Some(inner) = low.strip_prefix("hsl(").and_then(|s| s.strip_suffix(')')) {
        return parse_hsl_fn(inner);
    }

    // For shorthand tokens like `#ffffff no-repeat`, inspect first token
    let token = low.split_whitespace().next()?;
    if let Some(hex) = token.strip_prefix('#') {
        if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return None;
        }
        let chars: Vec<char> = hex.chars().collect();
        match chars.len() {
            3 => {
                return Some(format!(
                    "#{0}{0}{1}{1}{2}{2}",
                    chars[0], chars[1], chars[2]
                ));
            }
            4 => {
                let r = u8::from_str_radix(&format!("{0}{0}", chars[0]), 16).ok()?;
                let g = u8::from_str_radix(&format!("{0}{0}", chars[1]), 16).ok()?;
                let b = u8::from_str_radix(&format!("{0}{0}", chars[2]), 16).ok()?;
                let a = u8::from_str_radix(&format!("{0}{0}", chars[3]), 16).ok()? as f64 / 255.0;
                return Some(format_rgba(r, g, b, a));
            }
            6 => return Some(format!("#{hex}")),
            8 => {
                let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
                let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
                let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
                let a = u8::from_str_radix(&hex[6..8], 16).ok()? as f64 / 255.0;
                return Some(format_rgba(r, g, b, a));
            }
            _ => return None,
        }
    }

    named_css_color(token).map(ToOwned::to_owned)
}

fn format_rgba(r: u8, g: u8, b: u8, a: f64) -> String {
    let alpha = a.clamp(0.0, 1.0);
    if alpha <= 0.0005 {
        "transparent".to_owned()
    } else if alpha >= 0.999 {
        format!("#{r:02x}{g:02x}{b:02x}")
    } else {
        let rounded = (alpha * 1000.0).round() / 1000.0;
        format!("rgba({r},{g},{b},{rounded})")
    }
}

fn color_to_rgb_tuple(css: &str) -> Option<(f64, f64, f64)> {
    let hex = css.trim().strip_prefix('#')?;
    if hex.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&hex[0..2], 16).ok()? as f64;
    let g = u8::from_str_radix(&hex[2..4], 16).ok()? as f64;
    let b = u8::from_str_radix(&hex[4..6], 16).ok()? as f64;
    Some((r, g, b))
}

fn parse_color_mix_depth(
    inner: &str,
    current_color: Option<&str>,
    depth: usize,
) -> Option<String> {
    if depth > MAX_CSS_VALUE_DEPTH {
        return None;
    }
    let parts = split_top_level(inner, ',');
    if parts.len() != 3 {
        return None;
    }
    let parse_side = |s: &str| -> Option<(String, Option<f64>)> {
        let toks = tokenize_css_value(s.trim());
        if toks.is_empty() {
            return None;
        }
        let col = parse_css_color_depth(&toks[0], current_color, depth + 1)?;
        let pct = toks
            .get(1)
            .and_then(|t| t.strip_suffix('%'))
            .and_then(|n| n.trim().parse::<f64>().ok())
            .map(|p| (p / 100.0).clamp(0.0, 1.0));
        Some((col, pct))
    };
    let (c1_str, p1_opt) = parse_side(&parts[1])?;
    let (c2_str, p2_opt) = parse_side(&parts[2])?;
    let (r1, g1, b1) = color_to_rgb_tuple(&c1_str)?;
    let (r2, g2, b2) = color_to_rgb_tuple(&c2_str)?;
    let w1 = match (p1_opt, p2_opt) {
        (Some(a), Some(b)) if a + b > 0.0 => a / (a + b),
        (Some(a), None) => a,
        (None, Some(b)) => 1.0 - b,
        _ => 0.5,
    };
    let w2 = 1.0 - w1;
    let r = (r1 * w1 + r2 * w2).clamp(0.0, 255.0).round() as u8;
    let g = (g1 * w1 + g2 * w2).clamp(0.0, 255.0).round() as u8;
    let b = (b1 * w1 + b2 * w2).clamp(0.0, 255.0).round() as u8;
    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

fn parse_rgb_fn(inner: &str) -> Option<String> {
    let normalized = inner.replace('/', " ").replace(',', " ");
    let parts: Vec<&str> = normalized.split_whitespace().collect();
    if parts.len() < 3 {
        return None;
    }
    let parse_chan = |s: &str| -> Option<u8> {
        if let Some(pct) = s.strip_suffix('%') {
            let n: f64 = pct.parse().ok()?;
            Some(((n / 100.0) * 255.0).clamp(0.0, 255.0).round() as u8)
        } else {
            let n: f64 = s.parse().ok()?;
            Some(n.clamp(0.0, 255.0).round() as u8)
        }
    };
    let r = parse_chan(parts[0])?;
    let g = parse_chan(parts[1])?;
    let b = parse_chan(parts[2])?;
    let a = if let Some(a_str) = parts.get(3) {
        if let Some(pct) = a_str.strip_suffix('%') {
            pct.parse::<f64>().ok()? / 100.0
        } else {
            a_str.parse::<f64>().ok()?
        }
    } else {
        1.0
    };
    Some(format_rgba(r, g, b, a))
}

fn parse_hsl_fn(inner: &str) -> Option<String> {
    let normalized = inner.replace('/', " ").replace(',', " ");
    let parts: Vec<&str> = normalized.split_whitespace().collect();
    if parts.len() < 3 {
        return None;
    }
    let h: f64 = parts[0].trim_end_matches("deg").parse().ok()?;
    let s: f64 = parts[1].strip_suffix('%')?.parse::<f64>().ok()? / 100.0;
    let l: f64 = parts[2].strip_suffix('%')?.parse::<f64>().ok()? / 100.0;
    let a = if let Some(a_str) = parts.get(3) {
        if let Some(pct) = a_str.strip_suffix('%') {
            pct.parse::<f64>().ok()? / 100.0
        } else {
            a_str.parse::<f64>().ok()?
        }
    } else {
        1.0
    };
    let s = s.clamp(0.0, 1.0);
    let l = l.clamp(0.0, 1.0);
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let h_prime = (h.rem_euclid(360.0)) / 60.0;
    let x = c * (1.0 - (h_prime % 2.0 - 1.0).abs());
    let (r1, g1, b1) = match h_prime as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = l - c / 2.0;
    let r = ((r1 + m) * 255.0).clamp(0.0, 255.0).round() as u8;
    let g = ((g1 + m) * 255.0).clamp(0.0, 255.0).round() as u8;
    let b = ((b1 + m) * 255.0).clamp(0.0, 255.0).round() as u8;
    Some(format_rgba(r, g, b, a))
}

fn named_css_color(name: &str) -> Option<&'static str> {
    let hex = match name {
        "white" => "#ffffff",
        "black" => "#000000",
        "red" => "#dc2626",
        "blue" => "#2563eb",
        "green" => "#16a34a",
        "yellow" => "#eab308",
        "orange" => "#ea580c",
        "purple" => "#9333ea",
        "pink" => "#ec4899",
        "gray" | "grey" => "#6b7280",
        "lightgray" | "lightgrey" => "#d1d5db",
        "darkgray" | "darkgrey" => "#4b5563",
        "dimgray" | "dimgrey" => "#696969",
        "slategray" | "slategrey" => "#64748b",
        "navy" => "#1e3a8a",
        "teal" => "#0d9488",
        "cyan" | "aqua" => "#06b6d4",
        "magenta" | "fuchsia" => "#d946ef",
        "silver" => "#cbd5e1",
        "maroon" => "#7f1d1d",
        "olive" => "#65a30d",
        "lime" => "#22c55e",
        "gold" => "#f59e0b",
        "indigo" => "#4f46e5",
        "crimson" => "#dc143c",
        "coral" => "#ff7f50",
        "tomato" => "#ff6347",
        "ivory" => "#fffff0",
        "beige" => "#f5f5dc",
        "khaki" => "#f0e68c",
        "plum" => "#dda0dd",
        "salmon" => "#fa8072",
        "tan" => "#d2b48c",
        "violet" => "#8b5cf6",
        "steelblue" => "#4682b4",
        "dodgerblue" => "#1e90ff",
        "rebeccapurple" => "#663399",
        "whitesmoke" => "#f5f5f5",
        "snow" => "#fffafa",
        "mintcream" => "#f5fffa",
        "aliceblue" => "#f0f8ff",
        "midnightblue" => "#191970",
        "darkslategray" | "darkslategrey" => "#2f4f4f",
        _ => return None,
    };
    Some(hex)
}

// ── Render Tree Construction ───────────────────────────────────────────────

struct BuildCtx<'a> {
    nodes: &'a [DomNode],
    styles: &'a [ResolvedStyle],
    site_base: &'a str,
    current_path: &'a str,
    svg_class_fills: &'a HashMap<String, String>,
    images: &'a mut Vec<SiteAssetRef>,
    seen_images: &'a mut HashSet<String>,
    media: &'a mut Vec<String>,
    seen_media: &'a mut HashSet<String>,
    pdfs: &'a mut Vec<String>,
    seen_pdfs: &'a mut HashSet<String>,
    pdf_count: usize,
    downloads: &'a mut Vec<DownloadLink>,
    has_svg: bool,
    svg_ops_used: usize,
    svg_path_bytes_used: usize,
}

fn is_inline_tag(tag: &str) -> bool {
    matches!(tag, "span" | "a" | "strong" | "b" | "em" | "i" | "small" | "code" | "br")
}

fn apply_text_transform(text: &str, transform: &str) -> String {
    match transform {
        "uppercase" => text.to_uppercase(),
        "lowercase" => text.to_lowercase(),
        "capitalize" => {
            let mut out = String::with_capacity(text.len());
            let mut new_word = true;
            for ch in text.chars() {
                if ch.is_whitespace() {
                    new_word = true;
                    out.push(ch);
                } else if new_word {
                    for up in ch.to_uppercase() {
                        out.push(up);
                    }
                    new_word = false;
                } else {
                    out.push(ch);
                }
            }
            out
        }
        _ => text.to_owned(),
    }
}

fn collapse_whitespace(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_ws = false;
    for ch in s.chars() {
        if ch.is_whitespace() {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(ch);
            prev_ws = false;
        }
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HiddenMode {
    Shown,
    /// `display: none`, `visibility: hidden|collapse`, or an absolutely placed box at opacity 0:
    /// hidden from everyone, dropped from the tree.
    Removed,
    /// The common "visually hidden" patterns (clip, 1px box with overflow hidden, moved off
    /// screen, `sr-only`/`visually-hidden` classes): kept for screen readers, never drawn.
    VisuallyHidden,
}

fn hidden_mode(style: &ResolvedStyle, node: &DomNode, has_svg: bool) -> HiddenMode {
    if style.display == "none" || style.visibility == "hidden" || style.visibility == "collapse" {
        return HiddenMode::Removed;
    }
    if matches!(style.position.as_str(), "absolute" | "fixed") && style.opacity <= 0.0 {
        return HiddenMode::Removed;
    }
    if is_visually_hidden_or_offscreen(style) || is_sr_only(node, has_svg) {
        return HiddenMode::VisuallyHidden;
    }
    HiddenMode::Shown
}

/// Same-page fragment link (`#id`): kept as "#id" so the browser can scroll to and focus the
/// element (skip links). Only ASCII letters, digits, `-`, `_`, `.`, `:` (max 128).
fn same_page_fragment(raw: &str) -> Option<String> {
    let t = decode_entities(raw.trim());
    let frag = t.strip_prefix('#')?;
    if frag.is_empty() || frag.len() > 128 {
        return None;
    }
    if !frag.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':')) {
        return None;
    }
    Some(format!("#{frag}"))
}

fn clean_anchor_id(raw: Option<&String>) -> Option<String> {
    let id = raw?;
    if id.is_empty() || id.len() > 128 || !id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':')) {
        return None;
    }
    Some(id.clone())
}

fn is_sr_only(node: &DomNode, has_svg: bool) -> bool {
    if !has_svg {
        return false;
    }
    node.classes.iter().any(|c| {
        let low = c.to_ascii_lowercase();
        matches!(low.as_str(), "sr" | "sr-only" | "visually-hidden")
    })
}

/// Returns true when CSS places an element out of visual sight (`display: none`,
/// `visibility: hidden`, `clip: rect(0 0 0 0)`, `clip-path: inset(50%)`,
/// `width: 1px; height: 1px; overflow: hidden`, or `position: absolute`/`fixed` shifted
/// completely outside its container such as `.site-skip { position: absolute; top: -100px }`).
fn is_visually_hidden_or_offscreen(style: &ResolvedStyle) -> bool {
    if style.display == "none"
        || style.visibility == "hidden"
        || style.visibility == "collapse"
        || style.clip_hidden
    {
        return true;
    }
    if matches!(style.overflow.as_str(), "hidden" | "clip")
        && style.width.is_some_and(|w| w <= 1.0)
        && style.height.is_some_and(|h| h <= 1.0)
    {
        return true;
    }
    if matches!(style.position.as_str(), "absolute" | "fixed") {
        if style.opacity <= 0.0 {
            return true;
        }
        let est_h = style.height.unwrap_or_else(|| {
            (style.padding_top
                + style.padding_bottom
                + style.font_size * style.line_height
                + style.border_width * 2.0
                + style.border_top_width
                + style.border_bottom_width)
                .max(20.0)
        });
        let est_w = style.width.unwrap_or(160.0);
        if style.top.is_some_and(|t| t <= -est_h) {
            return true;
        }
        if style.left.is_some_and(|l| l <= -est_w || l <= -100.0) {
            return true;
        }
    }
    false
}

fn resolve_img_node(node_idx: usize, inherited_href: Option<&str>, ctx: &mut BuildCtx) -> Option<RenderNode> {
    let node = &ctx.nodes[node_idx];
    let style = ctx.styles[node_idx].clone();
    if is_visually_hidden_or_offscreen(&style) {
        return None;
    }
    // A refused image (no or unusable src, outside URL, bad data:) keeps a placeholder carrying
    // its alt text, drawn like an image that failed to load. Decorative (alt="") images and
    // images without alt stay dropped. The placeholder has no source and is never fetched.
    let placeholder = |node: &DomNode, style: ResolvedStyle| -> Option<RenderNode> {
        let alt = node.alt.as_deref().map(str::trim).unwrap_or("");
        if alt.is_empty() {
            return None;
        }
        let mut rn = RenderNode::empty_box("img", style);
        rn.kind = "image".to_owned();
        rn.href = inherited_href.map(ToOwned::to_owned);
        rn.aria_label = node.aria_label.clone();
        rn.lang = element_lang(node);
        rn.alt = Some(alt.to_owned());
        rn.natural_width = node.width_attr;
        rn.natural_height = node.height_attr;
        rn.blocked = true;
        Some(rn)
    };
    let Some(raw_src) = node.src.as_deref().map(str::trim) else {
        return placeholder(node, style);
    };
    if raw_src.is_empty() || raw_src.chars().any(|c| c.is_control()) {
        return placeholder(node, style);
    }

    let mut data_uri = None;
    let mut src_cid = None;
    let mut src_path = None;
    let mut src_chunk = None;

    let low = raw_src.to_ascii_lowercase();
    if low.starts_with("data:image/") {
        if raw_src.len() > MAX_DATA_IMG_BYTES {
            return placeholder(node, style);
        }
        let Some(allowed_prefix) = [
            "data:image/png;base64,",
            "data:image/jpeg;base64,",
            "data:image/gif;base64,",
            "data:image/webp;base64,",
        ]
        .iter()
        .find(|&&p| low.starts_with(p)) else {
            return placeholder(node, style);
        };
        let payload = &raw_src[allowed_prefix.len()..];
        if payload.is_empty()
            || !payload
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'\n' | b'\r'))
        {
            return placeholder(node, style);
        }
        data_uri = Some(raw_src.to_owned());
    } else if let Some(rest) = low.strip_prefix("lezchunk:") {
        let handle = rest.trim();
        if !crate::links::is_valid_sha256(handle) {
            return placeholder(node, style);
        }
        let clean = handle.to_owned();
        let key = format!("lezchunk:{clean}");
        if ctx.seen_images.insert(key) {
            ctx.images.push(SiteAssetRef {
                src_path: None,
                src_cid: None,
                src_chunk: Some(clean.clone()),
            });
        }
        src_chunk = Some(clean);
    } else if let Some(asset_ref) = resolve_site_asset_ref(raw_src, ctx.site_base, ctx.current_path) {
        let key = asset_ref
            .src_path
            .clone()
            .or_else(|| asset_ref.src_cid.as_ref().map(|c| format!("cid://{c}")))
            .unwrap_or_default();
        if !key.is_empty() && ctx.seen_images.insert(key) {
            ctx.images.push(asset_ref.clone());
        }
        src_path = asset_ref.src_path;
        src_cid = asset_ref.src_cid;
    } else {
        return placeholder(node, style);
    }

    let mut rn = RenderNode::empty_box("img", style);
    rn.kind = "image".to_owned();
    rn.href = inherited_href.map(ToOwned::to_owned);
    rn.aria_label = node.aria_label.clone();
    rn.lang = element_lang(node);
    rn.data_uri = data_uri;
    rn.src_cid = src_cid;
    rn.src_path = src_path;
    rn.src_chunk = src_chunk;
    rn.alt = node.alt.clone();
    rn.natural_width = node.width_attr;
    rn.natural_height = node.height_attr;
    Some(rn)
}

fn collect_dom_plain_text(node_idx: usize, nodes: &[DomNode], max_chars: usize) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut stack: Vec<usize> = nodes[node_idx].children.iter().rev().copied().collect();
    let mut visited = 0usize;
    while let Some(idx) = stack.pop() {
        if visited >= 256 {
            break;
        }
        visited += 1;
        let n = &nodes[idx];
        if n.kind == DomNodeKind::Text {
            let trimmed = n.text.trim();
            if !trimmed.is_empty() {
                parts.push(trimmed.to_owned());
            }
        } else if !matches!(n.tag.as_str(), "source" | "track") {
            for &ch in n.children.iter().rev() {
                stack.push(ch);
            }
        }
    }
    crate::links::clean_display_text(&parts.join(" "), max_chars)
}

fn sanitize_mime_hint(raw: &str) -> Option<String> {
    let clean = raw.trim().to_ascii_lowercase();
    if clean.is_empty() || clean.len() > 128 {
        return None;
    }
    if clean.chars().any(crate::links::is_bidi_or_control) {
        return None;
    }
    // Keep only safe MIME type + optional codec parameter characters
    if !clean.bytes().all(|b| {
        b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'/' | b'-' | b'+' | b'.' | b';' | b' ' | b'=' | b'"' | b',' | b'_'
            )
    }) {
        return None;
    }
    Some(clean)
}

/// Builds a `kind: "media"` render node for `<video>` / `<audio>`:
/// - Same-site files only (rejects `http://`, `https://`, `//`, `cid://`, `data:`, etc.).
/// - Tap-to-play only: `autoplay` (even when `muted`) and `preload` are strictly ignored.
/// - Parses `<source src="..." type="...">` children and `<track kind="captions" src="..." ...>` WebVTT tracks.
/// - Same-site `<video poster="...">` is queued via `ctx.images` (never external/`cid://`/`data:`).
fn resolve_media_node(node_idx: usize, ctx: &mut BuildCtx) -> Option<RenderNode> {
    let node = &ctx.nodes[node_idx];
    let is_video = node.tag == "video";
    let is_audio = node.tag == "audio";
    if !is_video && !is_audio {
        return None;
    }
    let style = ctx.styles[node_idx].clone();
    if is_visually_hidden_or_offscreen(&style) {
        return None;
    }

    let mut sources: Vec<MediaSourceSpec> = Vec::new();
    let mut seen_src: HashSet<String> = HashSet::new();
    let mut rejected_external_or_invalid = false;

    // Direct `src` attribute on `<video>` / `<audio>`
    if let Some(ref raw_src) = node.src {
        let trimmed = raw_src.trim();
        if !trimmed.is_empty() {
            if let Some(path) = resolve_same_site_path(trimmed, ctx.current_path) {
                if seen_src.insert(path.clone()) {
                    sources.push(MediaSourceSpec {
                        src_path: path,
                        mime_type: None,
                    });
                }
            } else {
                rejected_external_or_invalid = true;
            }
        }
    }

    // Child `<source>` and `<track>` elements
    let mut tracks: Vec<MediaTrackSpec> = Vec::new();
    let mut seen_tracks: HashSet<String> = HashSet::new();
    let children = node.children.clone();
    for ch_idx in children {
        let ch = &ctx.nodes[ch_idx];
        if ch.tag == "source" {
            if sources.len() >= MAX_MEDIA_SOURCES {
                continue;
            }
            if let Some(ref raw_src) = ch.src {
                let trimmed = raw_src.trim();
                if !trimmed.is_empty() {
                    if let Some(path) = resolve_same_site_path(trimmed, ctx.current_path) {
                        if seen_src.insert(path.clone()) {
                            let mime = extract_attr(&ch.raw_attrs, "type")
                                .and_then(|t| sanitize_mime_hint(&decode_entities(&t)));
                            sources.push(MediaSourceSpec {
                                src_path: path,
                                mime_type: mime,
                            });
                        }
                    } else {
                        rejected_external_or_invalid = true;
                    }
                }
            }
        } else if ch.tag == "track" {
            if tracks.len() >= MAX_MEDIA_TRACKS {
                continue;
            }
            let kind_attr = extract_attr(&ch.raw_attrs, "kind")
                .map(|k| decode_entities(k.trim()).to_ascii_lowercase())
                .unwrap_or_else(|| "subtitles".to_owned());
            if kind_attr != "captions" {
                continue;
            }
            let Some(raw_src) = ch.src.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let Some(path) = resolve_same_site_path(raw_src, ctx.current_path) else {
                continue;
            };
            if !seen_tracks.insert(path.clone()) {
                continue;
            }
            let srclang = extract_attr(&ch.raw_attrs, "srclang")
                .and_then(|l| sanitize_lang_tag(&decode_entities(&l)));
            let label = extract_attr(&ch.raw_attrs, "label")
                .map(|l| crate::links::clean_display_text(&decode_entities(&l), 80))
                .filter(|s| !s.is_empty());
            let is_default = has_attr_flag(&ch.raw_attrs, "default");
            tracks.push(MediaTrackSpec {
                kind: "captions".to_owned(),
                src_path: path,
                srclang,
                label,
                is_default,
            });
        }
    }

    // Same-site poster image (`<video poster="...">` only; never external, `cid://`, or `data:`)
    let mut poster_path: Option<String> = None;
    if is_video {
        if let Some(raw_poster) = extract_attr(&node.raw_attrs, "poster") {
            if let Some(p) = resolve_same_site_path(&raw_poster, ctx.current_path) {
                if ctx.seen_images.insert(p.clone()) {
                    ctx.images.push(SiteAssetRef {
                        src_path: Some(p.clone()),
                        src_cid: None,
                        src_chunk: None,
                    });
                }
                poster_path = Some(p);
            }
        }
    }

    let title_attr = extract_attr(&node.raw_attrs, "title")
        .map(|t| crate::links::clean_display_text(&decode_entities(&t), MAX_TITLE))
        .filter(|s| !s.is_empty());
    let fallback_text = {
        let t = collect_dom_plain_text(node_idx, ctx.nodes, MAX_TITLE);
        if t.is_empty() { None } else { Some(t) }
    };

    // Intentionally ignore `autoplay` (even when `muted`) and `preload` — always tap-to-play.
    let media_loop = has_attr_flag(&node.raw_attrs, "loop");
    let media_muted = has_attr_flag(&node.raw_attrs, "muted");

    let mut rn = RenderNode::empty_box(&node.tag, style);
    rn.kind = "media".to_owned();
    rn.aria_label = node.aria_label.clone().or(title_attr);
    rn.alt = fallback_text;
    rn.lang = element_lang(node);
    rn.anchor_id = clean_anchor_id(node.id_attr.as_ref());
    rn.natural_width = node.width_attr;
    rn.natural_height = node.height_attr;
    rn.poster_path = poster_path;
    rn.media_loop = media_loop;
    rn.media_muted = media_muted;

    if let Some(primary) = sources.first() {
        let primary_path = primary.src_path.clone();
        if ctx.media.len() < MAX_PAGE_MEDIA && ctx.seen_media.insert(primary_path.clone()) {
            ctx.media.push(primary_path.clone());
        }
        rn.src_path = Some(primary_path);
        rn.media_sources = sources;
        rn.media_tracks = tracks;
        rn.blocked = false;
        Some(rn)
    } else if rejected_external_or_invalid {
        rn.blocked = true;
        rn.media_refusal_reason = Some(
            "Media refused: only same-site files are allowed (outside URLs and direct cid:// sources are blocked)."
                .to_owned(),
        );
        Some(rn)
    } else if rn.aria_label.is_some() || rn.alt.is_some() {
        rn.blocked = true;
        rn.media_refusal_reason = Some("No playable same-site media source.".to_owned());
        Some(rn)
    } else {
        None
    }
}

/// Builds a `kind: "pdf"` render node for an allowed same-site relative `.pdf` `<iframe>`.
/// Enforces the 4-iframe per-page cap and keeps only `src`, `title`, `class`, `width`, `height`,
/// and `loading`.
fn resolve_pdf_iframe_node(node_idx: usize, ctx: &mut BuildCtx) -> Option<RenderNode> {
    let node = &ctx.nodes[node_idx];
    if node.tag != "iframe" || ctx.pdf_count >= MAX_PDF_IFRAMES {
        return None;
    }
    let style = ctx.styles[node_idx].clone();
    if is_visually_hidden_or_offscreen(&style) {
        return None;
    }
    let raw_src = node.src.as_deref()?;
    let resolved_path = resolve_same_site_pdf_iframe_src(raw_src, ctx.current_path)?;
    ctx.pdf_count += 1;
    if ctx.seen_pdfs.insert(resolved_path.clone()) {
        ctx.pdfs.push(resolved_path.clone());
    }
    let loading = extract_attr(&node.raw_attrs, "loading")
        .map(|v| v.trim().to_ascii_lowercase())
        .filter(|v| v == "lazy" || v == "eager");
    let mut rn = RenderNode::empty_box("iframe", style);
    rn.kind = "pdf".to_owned();
    rn.src_path = Some(resolved_path);
    rn.aria_label = node.aria_label.clone();
    rn.natural_width = node.width_attr;
    rn.natural_height = node.height_attr;
    rn.pdf_loading = loading;
    Some(rn)
}

fn resolve_svg_node(node_idx: usize, inherited_href: Option<&str>, ctx: &mut BuildCtx) -> Option<RenderNode> {
    let node = &ctx.nodes[node_idx];
    let style = ctx.styles[node_idx].clone();
    if is_visually_hidden_or_offscreen(&style) {
        return None;
    }
    if ctx.svg_ops_used >= MAX_PAGE_SVG_OPS || ctx.svg_path_bytes_used >= MAX_PAGE_SVG_PATH_BYTES {
        return None;
    }
    let raw_svg = node.svg_raw.as_deref()?;
    let block = sanitize_svg_ops_with_fill(raw_svg, &node.raw_attrs, &style.color, ctx.svg_class_fills)?;
    if block.kind != "svg" {
        return None;
    }
    let mut kept_ops = Vec::new();
    for op in block.ops {
        if ctx.svg_ops_used >= MAX_PAGE_SVG_OPS {
            break;
        }
        let op_bytes = op.d.as_deref().map(str::len).unwrap_or(0)
            + op.points.as_deref().map(str::len).unwrap_or(0);
        if ctx.svg_path_bytes_used.saturating_add(op_bytes) > MAX_PAGE_SVG_PATH_BYTES {
            break;
        }
        ctx.svg_ops_used += 1;
        ctx.svg_path_bytes_used = ctx.svg_path_bytes_used.saturating_add(op_bytes);
        kept_ops.push(op);
    }
    if kept_ops.is_empty() {
        return None;
    }
    let mut rn = RenderNode::empty_box("svg", style);
    rn.kind = "svg".to_owned();
    rn.href = inherited_href.map(ToOwned::to_owned);
    rn.aria_label = node.aria_label.clone().or_else(|| block.alt.clone());
    rn.lang = element_lang(node);
    rn.alt = block.alt;
    rn.natural_width = block.width;
    rn.natural_height = block.height;
    rn.vb_x = block.vb_x;
    rn.vb_y = block.vb_y;
    rn.vb_w = block.vb_w;
    rn.vb_h = block.vb_h;
    rn.ops = kept_ops;
    Some(rn)
}

fn build_text_node(
    tag: &str,
    style: ResolvedStyle,
    mut runs: Vec<TextRun>,
    preserve_ws: bool,
    parent_box_href: Option<&str>,
) -> Option<RenderNode> {
    if !preserve_ws {
        // Trim leading whitespace on the first drawn run and trailing whitespace on the last
        // (visually hidden runs are not drawn, so they never shift the visible text).
        while let Some(i) = runs.iter().position(|r| !r.sr_only) {
            if runs[i].is_br {
                break;
            }
            let trimmed = runs[i].text.trim_start().to_owned();
            if trimmed.is_empty() {
                runs.remove(i);
            } else {
                runs[i].text = trimmed;
                break;
            }
        }
        while let Some(i) = runs.iter().rposition(|r| !r.sr_only) {
            if runs[i].is_br {
                break;
            }
            let trimmed = runs[i].text.trim_end().to_owned();
            if trimmed.is_empty() {
                runs.remove(i);
            } else {
                runs[i].text = trimmed;
                break;
            }
        }
        // Hidden-only text keeps its words for screen readers
        for r in runs.iter_mut().filter(|r| r.sr_only && !r.is_br) {
            let t = r.text.trim();
            if t.is_empty() {
                r.text.clear();
            }
        }
        runs.retain(|r| !(r.sr_only && !r.is_br && r.text.is_empty()));
    }
    if runs.is_empty() {
        return None;
    }
    let all_hidden = runs.iter().all(|r| r.sr_only);

    // Determine if the entire text node is a single uniform link (judged on the drawn runs;
    // a hidden-only node is judged on its hidden runs)
    let judged: Vec<&TextRun> = runs.iter().filter(|r| all_hidden || !r.sr_only).collect();
    let first_href = judged.first().and_then(|r| r.href.clone());
    let single_link_href = if first_href.is_some()
        && judged.iter().all(|r| r.is_br || r.href == first_href)
    {
        first_href
    } else {
        None
    };

    let rich_html = build_rich_html_from_runs(&runs, &style, preserve_ws, parent_box_href);

    let mut rn = RenderNode::empty_box(tag, style);
    rn.kind = "text".to_owned();
    rn.href = single_link_href;
    rn.runs = runs;
    rn.rich_html = Some(rich_html);
    rn.sr_only = all_hidden;
    Some(rn)
}

fn build_rich_html_from_runs(
    runs: &[TextRun],
    block_style: &ResolvedStyle,
    preserve_ws: bool,
    parent_box_href: Option<&str>,
) -> String {
    let mut out = String::new();
    let all_hidden = runs.iter().all(|r| r.sr_only);
    for run in runs {
        if run.sr_only && !all_hidden {
            continue;
        }
        if run.is_br {
            out.push_str("<br>");
            continue;
        }
        let emit_anchor = run.href.is_some()
            && !(parent_box_href.is_some() && run.href.as_deref() == parent_box_href);
        let mut span_styles: Vec<String> = Vec::new();
        if run.color != block_style.color || emit_anchor {
            span_styles.push(format!("color:{}", run.color));
        }
        if let Some(ref bg) = run.bg_color {
            span_styles.push(format!("background-color:{bg}"));
        }
        if run.font_weight != block_style.font_weight {
            span_styles.push(format!("font-weight:{}", run.font_weight));
        }
        if run.font_style != block_style.font_style {
            span_styles.push(format!("font-style:{}", run.font_style));
        }
        if (run.font_size - block_style.font_size).abs() > 0.5 {
            span_styles.push(format!("font-size:{}px", run.font_size.round() as i32));
        }
        if run.font_family != block_style.font_family {
            let fam = run.font_family.replace('"', "").replace('\'', "");
            if !fam.is_empty() {
                span_styles.push(format!("font-family:{fam}"));
            }
        }
        if emit_anchor {
            if run.text_decoration != "none" {
                span_styles.push(format!("text-decoration:{}", run.text_decoration));
            } else {
                span_styles.push("text-decoration:none".to_owned());
            }
        } else if run.text_decoration != block_style.text_decoration && run.text_decoration != "none" {
            span_styles.push(format!("text-decoration:{}", run.text_decoration));
        }

        if emit_anchor {
            if let Some(ref href) = run.href {
                out.push_str("<a href=\"");
                push_escaped(&mut out, href);
                out.push('"');
                if !span_styles.is_empty() {
                    out.push_str(" style=\"");
                    push_escaped(&mut out, &span_styles.join(";"));
                    out.push('"');
                }
                out.push('>');
            }
        } else if !span_styles.is_empty() {
            out.push_str("<span style=\"");
            push_escaped(&mut out, &span_styles.join(";"));
            out.push_str("\">");
        }

        if preserve_ws {
            for ch in run.text.chars() {
                match ch {
                    '\n' => out.push_str("<br>"),
                    ' ' => out.push_str("&nbsp;"),
                    '&' => out.push_str("&amp;"),
                    '<' => out.push_str("&lt;"),
                    '>' => out.push_str("&gt;"),
                    '"' => out.push_str("&quot;"),
                    '\'' => out.push_str("&#39;"),
                    _ => out.push(ch),
                }
            }
        } else {
            push_escaped(&mut out, &run.text);
        }

        if emit_anchor {
            out.push_str("</a>");
        } else if !span_styles.is_empty() {
            out.push_str("</span>");
        }
    }
    out
}

fn collect_inline_runs(
    node_idx: usize,
    inherited_href: Option<&str>,
    inherited_aria_label: Option<&str>,
    preserve_ws: bool,
    runs: &mut Vec<TextRun>,
    ctx: &mut BuildCtx,
) {
    match hidden_mode(&ctx.styles[node_idx], &ctx.nodes[node_idx], ctx.has_svg) {
        HiddenMode::Removed => {}
        HiddenMode::Shown => collect_inline_runs_shown(node_idx, inherited_href, inherited_aria_label, preserve_ws, runs, ctx),
        HiddenMode::VisuallyHidden => {
            let start = runs.len();
            collect_inline_runs_shown(node_idx, inherited_href, inherited_aria_label, preserve_ws, runs, ctx);
            for r in &mut runs[start..] {
                r.sr_only = true;
            }
        }
    }
}

fn collect_inline_runs_shown(
    node_idx: usize,
    inherited_href: Option<&str>,
    inherited_aria_label: Option<&str>,
    preserve_ws: bool,
    runs: &mut Vec<TextRun>,
    ctx: &mut BuildCtx,
) {
    let node = &ctx.nodes[node_idx];
    let style = &ctx.styles[node_idx];
    if node.kind == DomNodeKind::Text {
        let raw = if preserve_ws {
            node.text.clone()
        } else {
            collapse_whitespace(&node.text)
        };
        if raw.is_empty() {
            return;
        }
        let transformed = apply_text_transform(&raw, &style.text_transform);
        runs.push(TextRun {
            text: transformed,
            href: inherited_href.map(ToOwned::to_owned),
            aria_label: inherited_aria_label.map(ToOwned::to_owned),
            color: style.color.clone(),
            bg_color: None,
            font_family: style.font_family.clone(),
            font_size: style.font_size,
            font_weight: style.font_weight,
            font_style: style.font_style.clone(),
            text_decoration: style.text_decoration.clone(),
            letter_spacing: style.letter_spacing,
            hover_color: style.hover_color.clone(),
            is_br: false,
            is_code: false,
            sr_only: false,
        });
        return;
    }

    if node.tag == "br" {
        runs.push(TextRun {
            text: "\n".to_owned(),
            href: inherited_href.map(ToOwned::to_owned),
            aria_label: inherited_aria_label.map(ToOwned::to_owned),
            color: style.color.clone(),
            bg_color: None,
            font_family: style.font_family.clone(),
            font_size: style.font_size,
            font_weight: style.font_weight,
            font_style: style.font_style.clone(),
            text_decoration: "none".to_owned(),
            letter_spacing: 0.0,
            hover_color: None,
            is_br: true,
            is_code: false,
            sr_only: false,
        });
        return;
    }

    let mut active_href = inherited_href.map(ToOwned::to_owned);
    let mut active_aria_label = inherited_aria_label.map(ToOwned::to_owned);
    if node.tag == "a" {
        if let Some(frag) = node.href.as_deref().and_then(same_page_fragment) {
            active_href = Some(frag);
        } else if let Some(ref raw_h) = node.href {
            if let Some(safe) = resolve_safe_link(raw_h, ctx.site_base, ctx.current_path) {
                if ctx.downloads.len() < MAX_PAGE_DOWNLOADS {
                    if let Some(dl) = extract_download_link(&safe, &node.raw_attrs, ctx.site_base) {
                        if !ctx.downloads.iter().any(|d| d.href == dl.href && d.filename == dl.filename) {
                            ctx.downloads.push(dl);
                        }
                    }
                }
                active_href = Some(safe);
                // A link's accessible name comes only from its own aria-label (else its text).
                // aria-label on a generic inline element (span, em) names nothing in ARIA, so it
                // is not passed down to runs or to a link nested inside it.
                active_aria_label = node.aria_label.clone();
            }
        }
    }

    let is_code = node.tag == "code";
    let inline_bg = style.bg_color.clone();
    let start_len = runs.len();
    let children = node.children.clone();
    for ch in children {
        collect_inline_runs(
            ch,
            active_href.as_deref(),
            active_aria_label.as_deref(),
            preserve_ws,
            runs,
            ctx,
        );
    }
    if inline_bg.is_some() || is_code {
        for r in &mut runs[start_len..] {
            if inline_bg.is_some() && r.bg_color.is_none() {
                r.bg_color = inline_bg.clone();
            }
            if is_code {
                r.is_code = true;
            }
        }
    }
}

fn contains_block_or_media_child(node_idx: usize, ctx: &BuildCtx) -> bool {
    for &ch in &ctx.nodes[node_idx].children {
        let n = &ctx.nodes[ch];
        if n.kind == DomNodeKind::Text {
            continue;
        }
        let st = &ctx.styles[ch];
        if is_visually_hidden_or_offscreen(st) {
            continue;
        }
        if n.kind == DomNodeKind::Svg
            || n.tag == "img"
            || n.tag == "video"
            || n.tag == "audio"
            || n.tag == "iframe"
            || n.tag == "hr"
            || n.tag == "details"
            || n.tag == "table"
        {
            return true;
        }
        if !is_inline_tag(&n.tag)
            || matches!(
                st.display.as_str(),
                "block" | "flex" | "inline-flex" | "grid" | "inline-grid" | "inline-block"
            )
        {
            return true;
        }
        if contains_block_or_media_child(ch, ctx) {
            return true;
        }
    }
    false
}

fn build_box_node(
    node_idx: usize,
    inherited_href: Option<&str>,
    parent_preserve_ws: bool,
    ctx: &mut BuildCtx,
) -> RenderNode {
    let node = &ctx.nodes[node_idx];
    let style = ctx.styles[node_idx].clone();
    let preserve_ws = parent_preserve_ws || node.tag == "pre";

    let mut active_href = inherited_href.map(ToOwned::to_owned);
    if node.tag == "a" {
        if let Some(frag) = node.href.as_deref().and_then(same_page_fragment) {
            active_href = Some(frag);
        } else if let Some(ref raw_h) = node.href {
            if let Some(safe) = resolve_safe_link(raw_h, ctx.site_base, ctx.current_path) {
                if ctx.downloads.len() < MAX_PAGE_DOWNLOADS {
                    if let Some(dl) = extract_download_link(&safe, &node.raw_attrs, ctx.site_base) {
                        if !ctx.downloads.iter().any(|d| d.href == dl.href && d.filename == dl.filename) {
                            ctx.downloads.push(dl);
                        }
                    }
                }
                active_href = Some(safe);
            }
        }
    }

    let is_flex_or_grid = matches!(
        style.display.as_str(),
        "flex" | "inline-flex" | "grid" | "inline-grid"
    );
    let is_ordered_list = node.tag == "ol";
    let is_unordered_list = node.tag == "ul";

    let mut out_children: Vec<RenderNode> = Vec::new();
    let mut pending_runs: Vec<TextRun> = Vec::new();
    let mut ol_counter: usize = 0;
    let text_child_style = ResolvedStyle::text_child_of(&style);
    let box_handles_href = active_href.as_deref();
    let node_aria_label = node.aria_label.clone();
    let inherited_link_label = if node.tag == "a" {
        node_aria_label.as_deref()
    } else {
        None
    };

    let dom_children = node.children.clone();
    for ch_idx in dom_children {
        let ch = &ctx.nodes[ch_idx];
        let ch_style = &ctx.styles[ch_idx];
        match hidden_mode(ch_style, ch, ctx.has_svg) {
            HiddenMode::Removed => continue,
            HiddenMode::VisuallyHidden if ch.kind != DomNodeKind::Text => {
                // Kept for screen readers, never drawn: inline text joins the runs (marked
                // sr_only), a block becomes an sr_only node. Hidden media stays dropped.
                if ch.kind == DomNodeKind::Svg
                    || ch.tag == "img"
                    || ch.tag == "video"
                    || ch.tag == "audio"
                    || ch.tag == "source"
                    || ch.tag == "track"
                {
                    continue;
                }
                let pending_has_visible_text = pending_runs.iter().any(|r| !r.sr_only && !r.is_br && !r.text.trim().is_empty());
                if ch.tag == "a" && ch.href.is_some() && !pending_has_visible_text && !contains_block_or_media_child(ch_idx, ctx) {
                    // A hidden link at the start of a block (a skip link): its own node, so it
                    // can take keyboard focus without merging into the text that follows.
                    if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                        out_children.push(tn);
                    }
                    let mut link_runs: Vec<TextRun> = Vec::new();
                    collect_inline_runs(ch_idx, active_href.as_deref(), inherited_link_label, preserve_ws, &mut link_runs, ctx);
                    if let Some(tn) = build_text_node("a", text_child_style.clone(), link_runs, preserve_ws, box_handles_href) {
                        out_children.push(tn);
                    }
                    continue;
                }
                if !is_flex_or_grid && is_inline_tag(&ch.tag) && !contains_block_or_media_child(ch_idx, ctx) {
                    collect_inline_runs(
                        ch_idx,
                        active_href.as_deref(),
                        inherited_link_label,
                        preserve_ws,
                        &mut pending_runs,
                        ctx,
                    );
                    continue;
                }
                if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                    out_children.push(tn);
                }
                let mut hidden_rn = build_box_node(ch_idx, active_href.as_deref(), preserve_ws, ctx);
                hidden_rn.sr_only = true;
                out_children.push(hidden_rn);
                continue;
            }
            _ => {}
        }

        if ch.kind == DomNodeKind::Text {
            if is_flex_or_grid && ch.text.trim().is_empty() {
                continue;
            }
            collect_inline_runs(
                ch_idx,
                active_href.as_deref(),
                inherited_link_label,
                preserve_ws,
                &mut pending_runs,
                ctx,
            );
            continue;
        }

        if ch.kind == DomNodeKind::Svg {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                out_children.push(tn);
            }
            if let Some(svg_rn) = resolve_svg_node(ch_idx, active_href.as_deref(), ctx) {
                out_children.push(svg_rn);
            }
            continue;
        }

        if ch.tag == "img" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                out_children.push(tn);
            }
            if let Some(img_rn) = resolve_img_node(ch_idx, active_href.as_deref(), ctx) {
                out_children.push(img_rn);
            }
            continue;
        }

        if ch.tag == "video" || ch.tag == "audio" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                out_children.push(tn);
            }
            if let Some(media_rn) = resolve_media_node(ch_idx, ctx) {
                out_children.push(media_rn);
            }
            continue;
        }

        if ch.tag == "iframe" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                out_children.push(tn);
            }
            if let Some(pdf_rn) = resolve_pdf_iframe_node(ch_idx, ctx) {
                out_children.push(pdf_rn);
            }
            continue;
        }

        if ch.tag == "source" || ch.tag == "track" {
            continue;
        }

        if ch.tag == "hr" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                out_children.push(tn);
            }
            let mut hr = RenderNode::empty_box("hr", ch_style.clone());
            hr.kind = "hr".to_owned();
            out_children.push(hr);
            continue;
        }

        if ch.tag == "details" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                out_children.push(tn);
            }
            out_children.push(build_details_node(ch_idx, active_href.as_deref(), ctx));
            continue;
        }

        if ch.tag == "table" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
                out_children.push(tn);
            }
            out_children.push(build_table_node(ch_idx, active_href.as_deref(), ctx));
            continue;
        }

        // Keep inline elements (code, a, strong, b, em, i, small, span, br) in the inline text
        // flow even when styled with background-color/padding/etc., unless they are direct flex/grid
        // items, explicitly given a box display (`block`/`inline-block`/`flex`/`grid`), or wrap a
        // block/media descendant.
        let treat_as_inline = !is_flex_or_grid
            && is_inline_tag(&ch.tag)
            && ch_style.display == "inline"
            && !contains_block_or_media_child(ch_idx, ctx);

        if treat_as_inline {
            collect_inline_runs(
                ch_idx,
                active_href.as_deref(),
                inherited_link_label,
                preserve_ws,
                &mut pending_runs,
                ctx,
            );
            continue;
        }

        // Flush accumulated inline runs before a block/flex/grid child
        if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), preserve_ws, box_handles_href) {
            out_children.push(tn);
        }

        let mut child_rn = build_box_node(ch_idx, active_href.as_deref(), preserve_ws, ctx);
        if ch.tag == "li" {
            let list_type = ctx.styles[ch_idx].list_style_type.as_str();
            if list_type == "none" {
                child_rn.list_marker = None;
            } else if is_ordered_list || list_type == "decimal" {
                ol_counter += 1;
                child_rn.list_marker = Some(format!("{ol_counter}."));
            } else if is_unordered_list {
                let marker = match list_type {
                    "circle" => "◦",
                    "square" => "▪",
                    _ => "•",
                };
                child_rn.list_marker = Some(marker.to_owned());
            }
        }
        out_children.push(child_rn);
    }

    if let Some(tn) = build_text_node(&node.tag, text_child_style, pending_runs, preserve_ws, box_handles_href) {
        out_children.push(tn);
    }

    // Compact optimization: plain typography blocks (p, h1-h6, figcaption, dt, dd) with no box chrome
    // and a single text child collapse directly into that text node (keeping margins/alignment/font).
    if matches!(
        node.tag.as_str(),
        "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "figcaption" | "caption" | "dt" | "dd"
    ) && !is_flex_or_grid
        && !style.has_box_chrome()
        && active_href.is_none()
        && out_children.len() == 1
        && out_children[0].kind == "text"
    {
        let mut only = out_children.remove(0);
        only.tag = node.tag.clone();
        only.style = Box::new(style);
        if only.aria_label.is_none() {
            only.aria_label = node_aria_label;
        }
        only.anchor_id = clean_anchor_id(node.id_attr.as_ref());
        only.lang = element_lang(node);
        return only;
    }

    let mut box_rn = RenderNode::empty_box(&node.tag, style);
    box_rn.href = active_href;
    box_rn.aria_label = node_aria_label;
    box_rn.children = out_children;
    box_rn.anchor_id = clean_anchor_id(node.id_attr.as_ref());
    box_rn.lang = element_lang(node);
    box_rn
}

fn build_details_node(node_idx: usize, inherited_href: Option<&str>, ctx: &mut BuildCtx) -> RenderNode {
    let node = &ctx.nodes[node_idx];
    let style = ctx.styles[node_idx].clone();
    let details_aria_label = node.aria_label.clone();
    let details_lang = element_lang(node);
    let text_child_style = ResolvedStyle::text_child_of(&style);
    let open = node.open_attr;
    let mut summary_node: Option<RenderNode> = None;
    let mut body_children: Vec<RenderNode> = Vec::new();
    let mut pending_runs: Vec<TextRun> = Vec::new();

    let dom_children = node.children.clone();
    for ch_idx in dom_children {
        let ch = &ctx.nodes[ch_idx];
        let ch_style = &ctx.styles[ch_idx];
        if is_visually_hidden_or_offscreen(ch_style) {
            continue;
        }
        if ch.tag == "summary" && summary_node.is_none() {
            summary_node = Some(build_box_node(ch_idx, inherited_href, false, ctx));
            continue;
        }
        if ch.tag == "video" || ch.tag == "audio" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), false, None) {
                body_children.push(tn);
            }
            if let Some(media_rn) = resolve_media_node(ch_idx, ctx) {
                body_children.push(media_rn);
            }
            continue;
        }
        if ch.tag == "iframe" {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), false, None) {
                body_children.push(tn);
            }
            if let Some(pdf_rn) = resolve_pdf_iframe_node(ch_idx, ctx) {
                body_children.push(pdf_rn);
            }
            continue;
        }
        if ch.tag == "source" || ch.tag == "track" {
            continue;
        }
        let treat_as_inline = ch.kind == DomNodeKind::Text
            || (is_inline_tag(&ch.tag)
                && ch_style.display == "inline"
                && !contains_block_or_media_child(ch_idx, ctx));
        if treat_as_inline {
            collect_inline_runs(ch_idx, inherited_href, None, false, &mut pending_runs, ctx);
        } else {
            if let Some(tn) = build_text_node("span", text_child_style.clone(), std::mem::take(&mut pending_runs), false, None) {
                body_children.push(tn);
            }
            body_children.push(build_box_node(ch_idx, inherited_href, false, ctx));
        }
    }
    if let Some(tn) = build_text_node("span", text_child_style, pending_runs, false, None) {
        body_children.push(tn);
    }

    let fallback_summary = summary_node.unwrap_or_else(|| {
        let mut s_style = ResolvedStyle::text_child_of(&style);
        s_style.font_weight = 600;
        let run = TextRun {
            text: "Details".to_owned(),
            href: None,
            aria_label: None,
            color: s_style.color.clone(),
            bg_color: None,
            font_family: s_style.font_family.clone(),
            font_size: s_style.font_size,
            font_weight: 600,
            font_style: "normal".to_owned(),
            text_decoration: "none".to_owned(),
            letter_spacing: 0.0,
            hover_color: None,
            is_br: false,
            is_code: false,
            sr_only: false,
        };
        build_text_node("summary", s_style, vec![run], false, None).unwrap()
    });

    let mut rn = RenderNode::empty_box("details", style);
    rn.kind = "details".to_owned();
    rn.aria_label = details_aria_label;
    rn.lang = details_lang;
    rn.open = open;
    rn.summary = Some(Box::new(fallback_summary));
    rn.children = body_children;
    rn
}

fn build_table_node(node_idx: usize, inherited_href: Option<&str>, ctx: &mut BuildCtx) -> RenderNode {
    let style = ctx.styles[node_idx].clone();
    let table_aria_label = ctx.nodes[node_idx].aria_label.clone();
    let mut rows: Vec<RenderNode> = Vec::new();
    collect_table_rows(node_idx, inherited_href, &mut rows, ctx);
    // <caption>: the first one, drawn above the rows and used as the table's accessible name
    let caption_idx = ctx.nodes[node_idx].children.iter().copied().find(|&c| {
        ctx.nodes[c].tag == "caption" && hidden_mode(&ctx.styles[c], &ctx.nodes[c], ctx.has_svg) == HiddenMode::Shown
    });
    let caption = caption_idx.map(|c| build_box_node(c, inherited_href, false, ctx));
    let mut rn = RenderNode::empty_box("table", style);
    rn.kind = "table".to_owned();
    rn.aria_label = table_aria_label;
    rn.children = rows;
    rn.summary = caption.map(Box::new);
    rn.anchor_id = clean_anchor_id(ctx.nodes[node_idx].id_attr.as_ref());
    rn.lang = element_lang(&ctx.nodes[node_idx]);
    rn
}

fn collect_table_rows(
    container_idx: usize,
    inherited_href: Option<&str>,
    rows: &mut Vec<RenderNode>,
    ctx: &mut BuildCtx,
) {
    let dom_children = ctx.nodes[container_idx].children.clone();
    for ch_idx in dom_children {
        let ch = &ctx.nodes[ch_idx];
        if is_visually_hidden_or_offscreen(&ctx.styles[ch_idx]) {
            continue;
        }
        if ch.tag == "thead" || ch.tag == "tbody" {
            collect_table_rows(ch_idx, inherited_href, rows, ctx);
        } else if ch.tag == "tr" {
            let mut row_rn = RenderNode::empty_box("tr", ctx.styles[ch_idx].clone());
            let cell_indices = ch.children.clone();
            for c_idx in cell_indices {
                let cell = &ctx.nodes[c_idx];
                if (cell.tag == "th" || cell.tag == "td")
                    && !is_visually_hidden_or_offscreen(&ctx.styles[c_idx])
                {
                    row_rn
                        .children
                        .push(build_box_node(c_idx, inherited_href, false, ctx));
                }
            }
            if !row_rn.children.is_empty() {
                rows.push(row_rn);
            }
        }
    }
}

/// Validates font magic bytes (`ttf`, `otf`, `woff`, `woff2`) and returns the canonical extension.
pub fn sniff_font_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 4 {
        return None;
    }
    match &bytes[..4] {
        [0x00, 0x01, 0x00, 0x00] | b"true" => Some("ttf"),
        b"OTTO" => Some("otf"),
        b"wOFF" => Some("woff"),
        b"wOF2" => Some("woff2"),
        _ => None,
    }
}

/// Decodes standard Base64 (ignoring ASCII whitespace) for verified font caching.
pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.len() % 4 != 0 {
        return Err("invalid base64 length".to_owned());
    }
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.chunks(4) {
        let a = val(chunk[0]).ok_or_else(|| "invalid base64 byte".to_owned())?;
        let b = val(chunk[1]).ok_or_else(|| "invalid base64 byte".to_owned())?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or_else(|| "invalid base64 byte".to_owned())?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or_else(|| "invalid base64 byte".to_owned())?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opts(width: f64, scheme: ColorScheme) -> RenderOptions {
        RenderOptions {
            site_base: "lns://demo".to_owned(),
            current_path: "/index.html".to_owned(),
            viewport_width: width,
            color_scheme: scheme,
            media: MediaPrefs::default(),
        }
    }

    /// A page with no colours of its own shows on white in a dark reader, as on the phone and in any
    /// browser (a ChunkTech folder site showed on the dark theme in Basecamp, on white on Android).
    #[test]
    fn pages_are_white_unless_they_ask_for_dark() {
        let plain = "<html><head><title>t</title></head><body><h1>Hi</h1><p>text</p></body></html>";
        let doc = render_static_html(plain, &HashMap::new(), &opts(960.0, ColorScheme::Dark));
        assert_eq!(doc.page_bg, "#ffffff");
        assert_eq!(doc.page_color, "#18202c");
        assert_eq!(doc.color_scheme, "dark", "still reports the reader's preference");

        let meta_both = "<html><head><meta name=\"color-scheme\" content=\"light dark\"></head><body><p>x</p></body></html>";
        let dark = render_static_html(meta_both, &HashMap::new(), &opts(960.0, ColorScheme::Dark));
        assert_eq!(dark.page_bg, "#0f172a");
        assert_eq!(dark.page_color, "#e6edf7");
        let light = render_static_html(meta_both, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(light.page_bg, "#ffffff");

        let css_dark = "<html><head><style>:root { color-scheme: dark; }</style></head><body><p>x</p></body></html>";
        let forced = render_static_html(css_dark, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(forced.page_bg, "#0f172a");

        // The reader's preference still reaches `@media (prefers-color-scheme: dark)`.
        let media = "<html><head><style>@media (prefers-color-scheme: dark) { body { background: #000000; color: #eeeeee; } }</style></head><body><p>x</p></body></html>";
        let by_media = render_static_html(media, &HashMap::new(), &opts(960.0, ColorScheme::Dark));
        assert_eq!(by_media.page_bg, "#000000");
        assert_eq!(by_media.page_color, "#eeeeee");
    }

    #[test]
    fn parses_html_structure_specificity_and_cascade() {
        let html = r##"<!doctype html>
        <html>
        <head>
          <title>Cascade Test</title>
          <style>
            p { color: #111111; font-size: 16px; }
            .note { color: #222222; }
            #lead { color: #333333; }
            div > p.note { font-weight: 700; }
            section p { letter-spacing: 1px; }
          </style>
        </head>
        <body>
          <section>
            <div>
              <p id="lead" class="note">Priority wins</p>
              <p class="note" style="color: #444444">Inline wins</p>
            </div>
          </section>
        </body>
        </html>"##;

        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(doc.title.as_deref(), Some("Cascade Test"));
        assert_eq!(doc.version, 1);

        let section = &doc.root.children[0];
        assert_eq!(section.tag, "section");
        let div = &section.children[0];
        let p1 = &div.children[0];
        let p2 = &div.children[1];

        // #lead beats .note and p
        assert_eq!(p1.style.color, "#333333");
        // div > p.note matched child combinator
        assert_eq!(p1.style.font_weight, 700);
        // section p matched descendant combinator
        assert_eq!(p1.style.letter_spacing, 1.0);
        // inline style beats .note
        assert_eq!(p2.style.color, "#444444");
    }

    #[test]
    fn resolves_inheritance_and_custom_properties_with_fallback_and_cycle_guard() {
        let html = r##"<!doctype html>
        <html>
        <head>
          <style>
            :root {
              --brand: #0055ff;
              --ink: #1e293b;
              --nested: var(--brand);
              --loop-a: var(--loop-b);
              --loop-b: var(--loop-a);
            }
            body { color: var(--ink); font-family: "SiteSans", sans-serif; padding: 20px; }
            .card { background: var(--missing, #f8fafc); border: 1px solid var(--nested); }
            .card .title { color: var(--brand); text-transform: uppercase; }
            .bad-cycle { color: var(--loop-a); }
          </style>
        </head>
        <body>
          <div class="card">
            <h2 class="title">Hello world</h2>
            <p>Inherited ink & font</p>
            <p class="bad-cycle">Fallback stays inherited</p>
          </div>
        </body>
        </html>"##;

        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(doc.page_color, "#1e293b");
        let card = &doc.root.children[0];
        // padding is NOT inherited from body
        assert_eq!(card.style.padding_top, 0.0);
        // fallback from var(--missing, #f8fafc)
        assert_eq!(card.style.bg_color.as_deref(), Some("#f8fafc"));
        // nested var(--nested) -> var(--brand) -> #0055ff
        assert_eq!(card.style.border_color.as_deref(), Some("#0055ff"));
        // child h2 inherits font-family and transforms text to uppercase
        let h2 = &card.children[0];
        assert_eq!(h2.style.color, "#0055ff");
        assert!(h2.style.font_family.contains("SiteSans"));
        assert_eq!(h2.runs[0].text, "HELLO WORLD");
        // child p inherits color & font-family from body
        let p = &card.children[1];
        assert_eq!(p.style.color, "#1e293b");
        assert!(p.style.font_family.contains("SiteSans"));
        // cyclic var() does not infinite loop and keeps inherited color
        let p_cycle = &card.children[2];
        assert_eq!(p_cycle.style.color, "#1e293b");
    }

    #[test]
    fn evaluates_media_queries_for_viewport_width_and_color_scheme() {
        let html = r##"<!doctype html>
        <html>
        <head>
          <style>
            :root { --bg: #ffffff; --fg: #111111; }
            .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
            @media (prefers-color-scheme: dark) {
              :root { --bg: #0b1120; --fg: #f8fafc; }
            }
            @media (max-width: 640px) {
              .grid { grid-template-columns: 1fr; gap: 8px; }
            }
            body { background: var(--bg); color: var(--fg); }
          </style>
        </head>
        <body>
          <div class="grid"><div>A</div><div>B</div><div>C</div></div>
        </body>
        </html>"##;

        let wide_light = render_static_html(html, &HashMap::new(), &opts(1024.0, ColorScheme::Light));
        assert_eq!(wide_light.page_bg, "#ffffff");
        assert_eq!(wide_light.page_color, "#111111");
        assert_eq!(wide_light.root.children[0].style.grid_cols.len(), 3);
        assert_eq!(wide_light.root.children[0].style.gap, 16.0);

        let narrow_dark = render_static_html(html, &HashMap::new(), &opts(520.0, ColorScheme::Dark));
        assert_eq!(narrow_dark.page_bg, "#0b1120");
        assert_eq!(narrow_dark.page_color, "#f8fafc");
        assert_eq!(narrow_dark.root.children[0].style.grid_cols.len(), 1);
        assert_eq!(narrow_dark.root.children[0].style.gap, 8.0);
    }

    #[test]
    fn supports_linked_site_stylesheets_gradients_flex_hover_and_local_fonts() {
        let html = r##"<!doctype html>
        <html>
        <head>
          <link rel="stylesheet" href="./styles.css">
          <link rel="stylesheet" href="https://evil.example/track.css">
        </head>
        <body>
          <nav class="nav"><a href="guide.html">Guide</a></nav>
          <section class="hero"><h1>Logos</h1></section>
        </body>
        </html>"##;

        let css = r##"
          @font-face {
            font-family: "SiteDisplay";
            src: url("./fonts/display.ttf") format("truetype");
            font-weight: 700;
          }
          @font-face {
            font-family: "BlockedFont";
            src: url("https://fonts.evil.example/evil.woff2");
          }
          .nav { display: flex; flex-direction: row; justify-content: space-between; align-items: center; gap: 12px; }
          .nav a { color: #1d4ed8; text-decoration: none; padding: 6px 10px; border-radius: 8px; }
          .nav a:hover { color: #ffffff; background-color: #1d4ed8; }
          .hero {
            background: linear-gradient(135deg, #0f172a 0%, #1d4ed8 100%);
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
            max-width: 900px;
            margin: 0 auto;
            min-height: 220px;
          }
        "##;

        let mut sheets = HashMap::new();
        sheets.insert("/styles.css".to_owned(), css.to_owned());

        let doc = render_static_html(html, &sheets, &opts(1000.0, ColorScheme::Light));
        // Only local stylesheet is recorded; https:// link is ignored
        assert_eq!(doc.stylesheets.len(), 1);
        assert_eq!(doc.stylesheets[0].src_path.as_deref(), Some("/styles.css"));
        // Only local @font-face is accepted; https:// font is rejected
        assert_eq!(doc.fonts.len(), 1);
        assert_eq!(doc.fonts[0].family, "SiteDisplay");
        assert_eq!(doc.fonts[0].src_path.as_deref(), Some("/fonts/display.ttf"));

        let nav = &doc.root.children[0];
        assert_eq!(nav.style.display, "flex");
        assert_eq!(nav.style.justify_content, "space-between");
        let link_box = &nav.children[0];
        assert_eq!(link_box.href.as_deref(), Some("lns://demo/guide.html"));
        assert_eq!(link_box.style.hover_color.as_deref(), Some("#ffffff"));
        assert_eq!(link_box.style.hover_bg_color.as_deref(), Some("#1d4ed8"));

        let hero = &doc.root.children[1];
        assert!(hero.style.margin_auto_x);
        assert_eq!(hero.style.max_width, Some(900.0));
        assert_eq!(hero.style.min_height, Some(220.0));
        let grad = hero.style.bg_gradient.as_ref().expect("gradient parsed");
        assert_eq!(grad.angle_deg, 135.0);
        assert_eq!(grad.stops.len(), 2);
        assert_eq!(grad.stops[0].color, "#0f172a");
        assert_eq!(grad.stops[1].color, "#1d4ed8");
        let sh = hero.style.box_shadow.as_ref().expect("box-shadow parsed");
        assert_eq!(sh.y, 8.0);
        assert_eq!(sh.blur, 24.0);
    }

    #[test]
    fn strips_unsafe_input_scripts_iframes_external_assets_and_respects_caps() {
        let html = r##"<!doctype html>
        <html>
        <head>
          <script>window.location = "https://evil.example";</script>
          <style>
            @import url("https://evil.example/a.css");
            body { background-image: url(https://track.example/bg.png); color: #111; }
            .x { width: expression(alert(1)); opacity: 0.8; }
          </style>
        </head>
        <body>
          <iframe src="https://evil.example">hidden</iframe>
          <img src="https://track.example/pixel.png" alt="tracker">
          <img src="./photo.png" style="object-fit: cover; width: 320px; height: 180px;" alt="Local">
          <svg><script>alert(1)</script><rect width="10" height="10"/></svg>
          <svg viewBox="0 0 20 20" fill="#0055ff"><circle cx="10" cy="10" r="8"/></svg>
          <p class="x" onclick="alert(1)">
            <a href="javascript:alert(1)">Bad</a>
            <a href="http://insecure.example">HTTP</a>
            <a href="https://nameswallet.app/browser">Safe External</a>
          </p>
          <unknown-widget data-x="1">Safe text</unknown-widget>
        </body>
        </html>"##;

        let doc = render_static_html(html, &HashMap::new(), &opts(800.0, ColorScheme::Light));
        let json_str = doc.to_json().to_string();
        assert!(!json_str.contains("evil.example"));
        assert!(!json_str.contains("track.example"));
        assert!(!json_str.contains("insecure.example"));
        assert!(!json_str.contains("javascript:"));
        assert!(!json_str.contains("onclick"));
        // Local image allowed with object-fit: cover
        assert_eq!(doc.images.len(), 1);
        assert_eq!(doc.images[0].src_path.as_deref(), Some("/photo.png"));
        let img = doc.root.children.iter().find(|n| n.kind == "image" && !n.blocked).unwrap();
        assert_eq!(img.style.object_fit, "cover");
        // The outside tracker image is refused: only a placeholder with its alt text, no URL
        let tracker = doc.root.children.iter().find(|n| n.kind == "image" && n.blocked).expect("placeholder");
        assert_eq!(tracker.alt.as_deref(), Some("tracker"));
        // Malicious SVG dropped, safe SVG kept
        let svgs: Vec<&RenderNode> = doc.root.children.iter().filter(|n| n.kind == "svg").collect();
        assert_eq!(svgs.len(), 1);
        assert_eq!(svgs[0].ops.len(), 1);
        assert_eq!(svgs[0].ops[0].op, "circle");
        // Safe https link kept
        assert!(json_str.contains("https://nameswallet.app/browser"));
    }

    #[test]
    fn enforces_node_cap_and_builds_tables_details_and_lists() {
        let html = r##"<!doctype html>
        <html><body>
          <details open><summary>FAQ</summary><p>Answer here</p></details>
          <ol><li>First</li><li>Second</li></ol>
          <table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>CID</td><td>Verified</td></tr></tbody></table>
        </body></html>"##;
        let doc = render_static_html(html, &HashMap::new(), &opts(900.0, ColorScheme::Light));
        assert_eq!(doc.root.children[0].kind, "details");
        assert!(doc.root.children[0].open);
        assert!(doc.root.children[0].summary.is_some());
        let ol = &doc.root.children[1];
        assert_eq!(ol.children[0].list_marker.as_deref(), Some("1."));
        assert_eq!(ol.children[1].list_marker.as_deref(), Some("2."));
        let table = &doc.root.children[2];
        assert_eq!(table.kind, "table");
        assert_eq!(table.children.len(), 2);

        // Node cap test (> MAX_NODES)
        let mut huge = String::from("<html><body>");
        for _ in 0..(MAX_NODES + 200) {
            huge.push_str("<div>x</div>");
        }
        huge.push_str("</body></html>");
        let capped = render_static_html(&huge, &HashMap::new(), &opts(800.0, ColorScheme::Light));
        assert!(capped.truncated);
    }

    #[test]
    fn font_magic_sniffer_and_base64_decode_work() {
        assert_eq!(sniff_font_extension(&[0x00, 0x01, 0x00, 0x00, 0x00]), Some("ttf"));
        assert_eq!(sniff_font_extension(b"OTTO\x00\x01"), Some("otf"));
        assert_eq!(sniff_font_extension(b"wOFF\x00\x01"), Some("woff"));
        assert_eq!(sniff_font_extension(b"wOF2\x00\x01"), Some("woff2"));
        assert_eq!(sniff_font_extension(b"<script>alert(1)</script>"), None);
        assert_eq!(base64_decode("SGVsbG8=").unwrap(), b"Hello");
    }

    #[test]
    fn keeps_styled_inline_elements_in_text_flow_without_splitting_paragraphs() {
        let html = r##"<!doctype html>
        <html>
        <head>
          <style>
            code { background-color: #f1f5f9; color: #1d4ed8; font-family: monospace; font-size: 13px; }
            .hl { background-color: #fef08a; padding: 2px 4px; }
            a { color: #1d4ed8; }
            footer { display: flex; flex-direction: row; justify-content: space-between; }
          </style>
        </head>
        <body>
          <p>Selectors, <code>var()</code> fallbacks, <strong>bold</strong>, <em>italic</em>, <span class="hl">highlighted</span>, <small>tiny</small>, and <a href="lns://demo/guide.html">inline links</a> stay together.</p>
          <figcaption>Verified image (<code>object-fit: cover</code>)</figcaption>
          <footer>
            <span>Resize window to test <code>@media</code></span>
            <span><a href="lns://nameswallet">lns://nameswallet</a></span>
          </footer>
        </body>
        </html>"##;

        let doc = render_static_html(html, &HashMap::new(), &opts(1100.0, ColorScheme::Light));
        assert_eq!(doc.root.children.len(), 3);

        // <p> with styled <code>, <strong>, <em>, <span class="hl">, <small>, <a> must collapse into ONE text node
        let p = &doc.root.children[0];
        assert_eq!(p.kind, "text");
        assert_eq!(p.tag, "p");
        let combined: String = p.runs.iter().map(|r| r.text.as_str()).collect();
        assert!(combined.contains("var()"));
        assert!(combined.contains("highlighted"));
        assert!(combined.contains("inline links"));
        let code_run = p.runs.iter().find(|r| r.text == "var()").expect("inline code run");
        assert!(code_run.is_code);
        assert_eq!(code_run.bg_color.as_deref(), Some("#f1f5f9"));
        assert_eq!(code_run.color, "#1d4ed8");
        let rich = p.rich_html.as_deref().unwrap_or("");
        assert!(rich.contains("background-color:#f1f5f9"));
        assert!(rich.contains("href=\"lns://demo/guide.html\""));

        // <figcaption> with <code> stays a single text node
        let figcap = &doc.root.children[1];
        assert_eq!(figcap.kind, "text");
        assert_eq!(figcap.tag, "figcaption");
        assert!(figcap.runs.iter().any(|r| r.is_code && r.text == "object-fit: cover"));

        // <footer> flex children keep inline <code> inside the first <span> without splitting into block children
        let footer = &doc.root.children[2];
        assert_eq!(footer.kind, "box");
        assert_eq!(footer.style.display, "flex");
        assert_eq!(footer.children.len(), 2);
        let left_span = &footer.children[0];
        assert_eq!(left_span.children.len(), 1);
        assert_eq!(left_span.children[0].kind, "text");
        assert!(left_span.children[0].runs.iter().any(|r| r.is_code && r.text == "@media"));
    }

    #[test]
    fn flex_nav_links_hero_buttons_and_badges_preserve_text_and_clean_child_styles() {
        let html = r##"<!doctype html>
        <html>
        <head>
          <style>
            .topbar { display: flex; flex-direction: row; justify-content: space-between; align-items: center; padding: 14px 18px; }
            .nav-links { display: flex; flex-direction: row; flex-wrap: wrap; gap: 10px; }
            .nav-links > a { color: #0f172a; text-decoration: none; padding: 6px 12px; border-radius: 8px; }
            .nav-links > a.active { background-color: #dbeafe; color: #1d4ed8; }
            .nav-links > a:hover { background-color: #1d4ed8; color: #ffffff; }
            .hero-actions { display: flex; flex-direction: row; flex-wrap: wrap; gap: 12px; }
            .btn { display: inline-block; padding: 10px 18px; border-radius: 9px; background-color: #ffffff; color: #0f172a; text-decoration: none; }
            .btn:hover { background-color: #dbeafe; color: #1e3a8a; }
            .badges { display: flex; flex-direction: row; flex-wrap: wrap; gap: 8px; }
            .badge { background-color: #dbeafe; color: #1d4ed8; padding: 4px 10px; border-radius: 9999px; font-size: 12px; font-weight: 700; }
          </style>
        </head>
        <body>
          <header class="topbar">
            <div class="brand">LNS STATIC PROFILE</div>
            <nav class="nav-links">
              <a class="active" href="./index.html">Home</a>
              <a href="./guide.html">Typography &amp; Elements</a>
              <a href="./gallery.html">Media &amp; Grid</a>
            </nav>
          </header>
          <div class="hero-actions">
            <a class="btn" href="./guide.html">Explore Elements &rarr;</a>
            <a class="btn" href="./gallery.html">View Media Gallery</a>
          </div>
          <div class="badges">
            <span class="badge">HTML5 Subset</span>
            <span class="badge">Flexbox</span>
            <span class="badge">CSS Grid</span>
            <span class="badge">Dark Mode</span>
          </div>
        </body>
        </html>"##;

        let doc = render_static_html(html, &HashMap::new(), &opts(1100.0, ColorScheme::Light));

        // 1. Topbar has brand + nav-links with 3 link boxes, each containing a text child
        let topbar = &doc.root.children[0];
        assert_eq!(topbar.tag, "header");
        assert_eq!(topbar.children.len(), 2);
        let nav = &topbar.children[1];
        assert_eq!(nav.tag, "nav");
        assert_eq!(nav.children.len(), 3);
        let home_link = &nav.children[0];
        assert_eq!(home_link.kind, "box");
        assert_eq!(home_link.href.as_deref(), Some("lns://demo/index.html"));
        assert_eq!(home_link.style.padding_left, 12.0);
        assert_eq!(home_link.style.padding_right, 12.0);
        assert_eq!(home_link.children.len(), 1);
        let home_text = &home_link.children[0];
        assert_eq!(home_text.kind, "text");
        assert_eq!(home_text.runs[0].text, "Home");
        // Child text node must NOT duplicate parent box padding/margin/bg, and must inherit hover_color
        assert_eq!(home_text.style.padding_left, 0.0);
        assert_eq!(home_text.style.margin_top, 0.0);
        assert_eq!(home_text.style.bg_color, None);
        assert_eq!(home_text.style.hover_color.as_deref(), Some("#ffffff"));
        // Redundant <a href> wrapper omitted in rich_html because parent link box handles clicks/hover
        assert_eq!(home_text.rich_html.as_deref(), Some("Home"));

        // 2. Hero action buttons carry link href on box + clean text child
        let actions = &doc.root.children[1];
        assert_eq!(actions.children.len(), 2);
        let btn0 = &actions.children[0];
        assert_eq!(btn0.style.display, "inline-block");
        assert_eq!(btn0.style.padding_left, 18.0);
        assert_eq!(btn0.href.as_deref(), Some("lns://demo/guide.html"));
        assert_eq!(btn0.children.len(), 1);
        assert_eq!(btn0.children[0].kind, "text");
        assert_eq!(btn0.children[0].runs[0].text, "Explore Elements →");
        assert_eq!(btn0.children[0].rich_html.as_deref(), Some("Explore Elements →"));
        assert_eq!(btn0.children[0].style.padding_left, 0.0);

        // 3. Badge pills each have box padding + clean text child
        let badges = &doc.root.children[2];
        assert_eq!(badges.children.len(), 4);
        let labels: Vec<&str> = badges
            .children
            .iter()
            .map(|b| {
                assert_eq!(b.kind, "box");
                assert_eq!(b.style.padding_left, 10.0);
                assert_eq!(b.style.padding_right, 10.0);
                assert_eq!(b.children.len(), 1);
                assert_eq!(b.children[0].kind, "text");
                assert_eq!(b.children[0].style.padding_left, 0.0);
                b.children[0].runs[0].text.as_str()
            })
            .collect();
        assert_eq!(labels, vec!["HTML5 Subset", "Flexbox", "CSS Grid", "Dark Mode"]);
    }

    #[test]
    fn real_nameswallet_patterns_list_style_transparent_currentcolor_skip_link_and_line_height() {
        let html = include_str!("../testdata/static-profile/site-chrome.html");
        let doc = render_static_html(html, &HashMap::new(), &opts(1080.0, ColorScheme::Light));
        let json_str = doc.to_json().to_string();

        // 1. Skip link (.site-skip top:-100px) and .visually-hidden (clip: rect(0 0 0 0), 1x1 overflow:hidden)
        // stay in the tree for screen readers but are marked sr_only (never drawn, never in layout)
        let _ = &json_str;
        let skip = doc.root.children.iter().find(|n| n.runs.iter().any(|r| r.text.contains("Skip to content"))).expect("skip link kept");
        assert!(skip.sr_only, "off-screen skip link is not drawn");
        assert_eq!(skip.href.as_deref(), Some("#main"), "same-page skip link keeps its fragment");
        let vh = doc.root.children.iter().find(|n| n.runs.iter().any(|r| r.text.contains("Visually hidden screen-reader announcement"))).expect("visually hidden text kept");
        assert!(vh.sr_only && vh.href.is_none(), "visually hidden text is a separate, undrawn node");
        let drawn: Vec<&RenderNode> = doc.root.children.iter().filter(|n| !n.sr_only).collect();
        assert!(drawn.iter().all(|n| !n.runs.iter().any(|r| r.text.contains("Skip to content"))));

        // 2. Header: inline-flex brand with svg-file logo + flex nav list with list-style: none and transparent borders
        let header = doc.root.children.iter().find(|n| n.tag == "header").expect("header");
        let top_in = &header.children[0];
        let brand = &top_in.children[0];
        assert_eq!(brand.tag, "a");
        assert_eq!(brand.style.display, "inline-flex");
        assert!((brand.style.font_size - 17.0).abs() < 0.01); // 1.0625rem = 17px
        assert!((brand.style.line_height - 1.0).abs() < 0.01);
        let logo_img = brand.children.iter().find(|n| n.tag == "img").expect("logo img");
        assert_eq!(logo_img.src_path.as_deref(), Some("/mark.svg"));
        assert_eq!(logo_img.natural_width, Some(28));
        assert_eq!(logo_img.natural_height, Some(28));

        let nav = &top_in.children[1];
        let nav_ul = &nav.children[0];
        assert_eq!(nav_ul.tag, "ul");
        assert_eq!(nav_ul.style.list_style_type, "none");
        assert_eq!(nav_ul.style.display, "flex");
        for li in &nav_ul.children {
            assert_eq!(li.tag, "li");
            assert_eq!(li.list_marker, None, "list-style: none must remove bullet marker");
        }
        // Current nav link uses `border-bottom: 2px solid currentColor; color: var(--orange-text)`
        // Even though border-bottom appeared BEFORE color in CSS, currentColor MUST resolve to #b4481c!
        let cur_link = &nav_ul.children[0].children[0];
        assert_eq!(cur_link.style.color, "#b4481c");
        assert_eq!(cur_link.style.border_bottom_color.as_deref(), Some("#b4481c"));
        // Regular nav links use `border-bottom: 2px solid transparent`, `.9375rem` (15px), `line-height: 1.2`
        let home_link = &nav_ul.children[1].children[0];
        assert_eq!(home_link.style.border_bottom_color.as_deref(), Some("transparent"));
        assert_eq!(home_link.style.hover_border_bottom_color.as_deref(), Some("#d6d1c4"));
        assert!((home_link.style.font_size - 15.0).abs() < 0.01);
        assert!((home_link.style.line_height - 1.2).abs() < 0.01);

        // 3. Main: doors3 grid list has list-style: none (no bullets), plain-list keeps "•" bullets
        let main = doc.root.children.iter().find(|n| n.tag == "main").expect("main");
        let doors3 = main.children.iter().find(|n| n.tag == "ul" && n.style.display == "grid").expect("doors3 ul");
        assert_eq!(doors3.children.len(), 3);
        for card in &doors3.children {
            assert_eq!(card.list_marker, None, "ul.doors3 must have no bullet markers");
        }
        // dcard-main border-color uses color-mix(in srgb, var(--orange) 55%, var(--line))
        assert!(doors3.children[0].style.border_color.as_deref().is_some_and(|c| c.starts_with('#')));

        let plain_ul = main.children.iter().find(|n| n.tag == "ul" && n.style.display == "block").expect("plain ul");
        assert_eq!(plain_ul.children[0].list_marker.as_deref(), Some("•"));

        // 4. Alpha-0 colors normalize to "transparent"
        assert_eq!(parse_css_color("rgba(255, 0, 0, 0)", None).as_deref(), Some("transparent"));
        assert_eq!(parse_css_color("#ff000000", None).as_deref(), Some("transparent"));
        assert_eq!(parse_css_color("hsla(120, 100%, 50%, 0)", None).as_deref(), Some("transparent"));
    }

    #[test]
    fn round_native_3_auto_margins_alignment_min_height_and_equal_height_cards_from_site_css() {
        // 1. Check updated site-chrome.html patterns (header, 3 different-length cards, min-height box)
        let html = include_str!("../testdata/static-profile/site-chrome.html");
        let doc = render_static_html(html, &HashMap::new(), &opts(1080.0, ColorScheme::Light));

        let header = doc.root.children.iter().find(|n| n.tag == "header").expect("header");
        let top_in = &header.children[0];
        assert_eq!(top_in.style.display, "flex");
        assert_eq!(top_in.style.flex_wrap, "wrap");
        assert_eq!(top_in.style.align_items, "center");
        let nav = &top_in.children[1];
        assert!(nav.style.margin_left_auto, ".site-nav must have margin_left_auto: true");
        assert!(!nav.style.margin_right_auto);

        let main = doc.root.children.iter().find(|n| n.tag == "main").expect("main");
        let doors3 = main.children.iter().find(|n| n.tag == "ul" && n.style.display == "grid").expect("doors3");
        assert_eq!(doors3.style.align_items, "stretch");
        assert_eq!(doors3.children.len(), 3);

        for card in &doors3.children {
            assert_eq!(card.style.display, "flex");
            assert_eq!(card.style.flex_direction, "column");
            assert_eq!(card.style.align_items, "flex-start");
            let body = &card.children[0];
            assert_eq!(body.style.flex_grow, 1.0, ".dcard-body must have flex_grow == 1.0");
            assert_eq!(body.style.width_pct, Some(100.0));
            let site_on = &card.children[1];
            assert!(site_on.style.margin_top_auto, ".dcard .site-on must have margin_top_auto: true");
            assert_eq!(site_on.style.align_self, "stretch");
            assert_eq!(site_on.style.display, "flex");
            assert_eq!(site_on.style.flex_wrap, "wrap");
            assert_eq!(site_on.style.align_content, "center");
            assert_eq!(site_on.style.align_items, "baseline");
            // min-height: 3.4em at .875rem (14px) = 47.6px
            assert!(
                site_on.style.min_height.is_some_and(|h| (h - 47.6).abs() < 0.2),
                "expected min-height ~47.6px, got {:?}",
                site_on.style.min_height
            );
            let btn = &card.children[2];
            assert_eq!(btn.style.display, "inline-flex");
            assert_eq!(btn.style.align_items, "center");
            assert_eq!(btn.style.justify_content, "center");
            assert_eq!(btn.style.min_height, Some(44.0));
        }

        // 2. Check exact site-css/tokens.css + chrome.css + site.css cascade & margin-left: 0 override
        let tokens_css = include_str!("../testdata/site-css/tokens.css");
        let chrome_css = include_str!("../testdata/site-css/chrome.css");
        let site_css = include_str!("../testdata/site-css/site.css");
        let mut sheets = HashMap::new();
        sheets.insert("/tokens.css".to_owned(), tokens_css.to_owned());
        sheets.insert("/chrome.css".to_owned(), chrome_css.to_owned());
        sheets.insert("/site.css".to_owned(), site_css.to_owned());

        let page = r##"<!doctype html><html><head>
          <link rel="stylesheet" href="/tokens.css">
          <link rel="stylesheet" href="/chrome.css">
          <link rel="stylesheet" href="/site.css">
        </head><body>
          <header class="site-top"><div class="site-top-in">
            <a class="site-brand" href="/">Names Wallet</a>
            <nav class="site-nav"><ul><li><a href="/a">A</a></li></ul></nav>
          </div></header>
          <main class="wrap"><ul class="doors3">
            <li class="dcard dcard-main">
              <div class="dcard-body"><h2>One</h2><p>Short</p></div>
              <p class="site-on">Runs on <b>Logos testnet</b></p>
              <a class="site-btn site-btn-primary" href="/go">Start</a>
            </li>
          </ul></main>
        </body></html>"##;

        let wide = render_static_html(page, &sheets, &opts(1080.0, ColorScheme::Light));
        let w_top_in = &wide.root.children[0].children[0];
        assert_eq!(w_top_in.style.align_items, "center");
        assert!(w_top_in.children[1].style.margin_left_auto);
        let w_card = &wide.root.children[1].children[0].children[0];
        assert_eq!(w_card.children[0].style.flex_grow, 1.0);
        assert!(w_card.children[1].style.margin_top_auto);
        assert_eq!(w_card.children[1].style.align_self, "stretch");
        assert_eq!(w_card.children[1].style.align_content, "center");
        assert_eq!(w_card.children[1].style.align_items, "baseline");

        // On narrow viewport (<700px), chrome.css sets `.site-nav { margin: -6px }` which clears margin_left_auto
        let narrow = render_static_html(page, &sheets, &opts(500.0, ColorScheme::Light));
        let n_nav = &narrow.root.children[0].children[0].children[1];
        assert!(!n_nav.style.margin_left_auto, "shorthand margin: -6px must clear margin_left_auto");
    }

    #[test]
    fn security_finding3_var_billion_laughs_and_selector_list_cloning_are_bounded() {
        // 1. CSS var() Billion Laughs chain (--a0 .. --a10, each 10x previous)
        let mut css = String::from(":root { --a0: AAAAAAAAAA;");
        for i in 1..=10 {
            let prev = format!("var(--a{})", i - 1);
            css.push_str(&format!(
                " --a{i}: {p} {p} {p} {p} {p} {p} {p} {p} {p} {p};",
                p = prev
            ));
        }
        css.push_str(" } body { font-family: var(--a10); }");
        let html = format!("<!doctype html><html><head><style>{css}</style></head><body><p>ok</p></body></html>");
        let doc = render_static_html(&html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert!(doc.root.style.font_family.len() <= MAX_VAR_VALUE_BYTES);

        // Direct resolve_css_vars cap check
        let mut vars = HashMap::new();
        vars.insert("--big".to_owned(), "X".repeat(2000));
        let expanded = resolve_css_vars("var(--big) var(--big) var(--big) var(--big)", &vars, 0);
        assert!(expanded.len() <= MAX_VAR_VALUE_BYTES);

        // 2. Selector-list declaration cloning bomb (2000 selectors x 1000 decls)
        let selectors = vec!["div"; 2000].join(",");
        let decls = "color:#111;".repeat(1000);
        let bomb_css = format!("{selectors} {{ {decls} }}");
        let mut sheets = HashMap::new();
        sheets.insert("/bomb.css".to_owned(), bomb_css);
        let bomb_html = r#"<!doctype html><html><head><link rel="stylesheet" href="/bomb.css"></head><body><div>hi</div></body></html>"#;
        let doc2 = render_static_html(bomb_html, &sheets, &opts(960.0, ColorScheme::Light));
        assert_eq!(doc2.root.children.len(), 1);
    }

    #[test]
    fn security_finding4_descendant_selector_matching_is_linear_on_deep_dom() {
        // 60 nested <div> elements (within MAX_DEPTH=64)
        let mut html = String::from("<!doctype html><html><head><style>");
        // 15-part failing descendant selector (within MAX_SELECTOR_PARTS=16; would be >10^13 recursive calls with backtracking)
        html.push_str("p div div div div div div div div div div div div div div { color: #ff0000; }");
        // 21-part failing descendant selector (also capped by MAX_SELECTOR_PARTS)
        html.push_str("p div div div div div div div div div div div div div div div div div div div div { color: #00ff00; }");
        // Valid mixed child + descendant selector must still match accurately
        html.push_str("section > div span { color: #0055ff; }");
        html.push_str("</style></head><body>");
        for _ in 0..55 {
            html.push_str("<div>");
        }
        html.push_str("leaf");
        for _ in 0..55 {
            html.push_str("</div>");
        }
        html.push_str("<section><div><div><span>matched</span></div></div></section>");
        html.push_str("</body></html>");

        let doc = render_static_html(&html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        let json = doc.to_json().to_string();
        assert!(!json.contains("#ff0000"));
        assert!(!json.contains("#00ff00"));
        assert!(json.contains("#0055ff"));
    }

    #[test]
    fn security_finding5_recursive_css_value_parsers_enforce_depth_limits_without_stack_overflow() {
        // 1. Deeply nested calc() / min() / max() / clamp()
        let deep_calc = format!("{}1px{}", "calc(".repeat(10_000), ")".repeat(10_000));
        assert_eq!(parse_length_px(&deep_calc, 16.0, 960.0), None);
        let deep_min = format!("{}1px{}", "min(".repeat(10_000), ")".repeat(10_000));
        assert_eq!(parse_length_px(&deep_min, 16.0, 960.0), None);
        // Valid shallow calc still works
        assert_eq!(parse_length_px("calc(10px + 20px)", 16.0, 960.0), Some(30.0));

        // 2. Deeply nested repeat() and minmax() in grid-template-columns
        let deep_repeat = format!("{}1fr{}", "repeat(1,".repeat(10_000), ")".repeat(10_000));
        assert!(parse_grid_template_columns(&deep_repeat, 16.0, 960.0).is_empty());
        let deep_minmax = format!("{}1fr{}", "minmax(1px,".repeat(10_000), ")".repeat(10_000));
        assert!(parse_grid_template_columns(&deep_minmax, 16.0, 960.0).is_empty());
        assert_eq!(parse_grid_template_columns("repeat(3, 1fr)", 16.0, 960.0).len(), 3);

        // 3. Deeply nested color-mix()
        let deep_mix = format!(
            "{}#ffffff{}",
            "color-mix(in srgb, ".repeat(5_000),
            ", #000000)".repeat(5_000)
        );
        assert_eq!(parse_css_color(&deep_mix, None), None);
        assert!(parse_css_color("color-mix(in srgb, #ffffff 50%, #000000)", None).is_some());
    }

    #[test]
    fn security_finding12_font_face_rejects_generic_family_names() {
        let html = r##"<!doctype html><html><head><style>
            @font-face { font-family: "sans-serif"; src: url("./evil.ttf"); }
            @font-face { font-family: "monospace"; src: url("./evil2.ttf"); }
            @font-face { font-family: "system-ui"; src: url("./evil3.ttf"); }
            @font-face { font-family: "Menlo"; src: url("./evil4.ttf"); }
            @font-face { font-family: "Avenir Next"; src: url("./evil5.ttf"); }
            @font-face { font-family: "SiteDisplay"; src: url("./good.ttf"); }
        </style></head><body><p>Hello</p></body></html>"##;
        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(doc.fonts.len(), 1);
        assert_eq!(doc.fonts[0].family, "SiteDisplay");
    }

    #[test]
    fn security_round2_selector_list_amplification_and_custom_vars_finish_fast() {
        // Adversarial PoC from RECHECK.md New 2:
        // 64 comma-separated selectors x 16,384 decls + 32 KiB :root custom vars on 6,000 <div>s
        let mut root_vars = String::from(":root {");
        for i in 0..32 {
            root_vars.push_str(&format!(" --pad{i}: {};", "A".repeat(900)));
        }
        root_vars.push_str(" } ");
        let selectors = vec!["div"; MAX_SELECTORS_PER_RULE].join(",");
        let mut decls = String::with_capacity(MAX_TOTAL_CSS_DECLS * 8);
        for i in 0..4096 {
            decls.push_str(&format!("color:#{:06x};", i % 0xffffff));
        }
        let css = format!("{root_vars}{selectors} {{ {decls} }} div {{ --x: 1; }}");
        let mut html = String::from("<!doctype html><html><head></head><body>");
        for _ in 0..MAX_NODES {
            html.push_str("<div>a</div>");
        }
        html.push_str("</body></html>");

        let mut sheets = HashMap::new();
        sheets.insert("/bomb.css".to_owned(), css);
        let page = format!(
            r#"<!doctype html><html><head><link rel="stylesheet" href="/bomb.css"></head><body>{}</body></html>"#,
            "<div>a</div>".repeat(MAX_NODES)
        );
        let _ = html;

        let started = std::time::Instant::now();
        let doc = render_static_html(&page, &sheets, &opts(960.0, ColorScheme::Light));
        let elapsed = started.elapsed();
        assert!(
            elapsed < std::time::Duration::from_secs(3),
            "resolve_dom_styles took too long on adversarial selector-list bomb: {:?}",
            elapsed
        );
        assert!(doc.truncated, "work-bounded bomb page should report truncated");
    }

    #[test]
    fn security_round2_downloads_capped_and_bidi_stripped_in_static_render() {
        let mut html = String::from("<!doctype html><html><body>");
        html.push_str(
            r#"<a href="./p.command" download="Report_&#x202E;fdp.command">First</a>"#,
        );
        for i in 0..1000 {
            html.push_str(&format!(
                r#"<a href="./f{i}.lgx" download="file_{i}.lgx">Save {i}</a>"#
            ));
        }
        html.push_str("</body></html>");

        let doc = render_static_html(&html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(doc.downloads.len(), MAX_PAGE_DOWNLOADS);
        assert_eq!(doc.downloads[0].filename, "Report_fdp.command");
        assert!(!doc.downloads[0].filename.contains('\u{202E}'));
    }

    #[test]
    fn security_round2_max_depth_html_and_markdown_json_safe_on_small_stack() {
        // Run the entire path (render + to_json + serde_json::to_string + Drop) on a small 1 MiB stack
        let handle = std::thread::Builder::new()
            .name("small-stack-test".to_owned())
            .stack_size(1024 * 1024)
            .spawn(|| {
                let mut html = String::from("<!doctype html><html><body>");
                for _ in 0..(MAX_DEPTH + 10) {
                    html.push_str("<div>");
                }
                html.push_str("<p>deep leaf</p>");
                for _ in 0..(MAX_DEPTH + 10) {
                    html.push_str("</div>");
                }
                html.push_str("</body></html>");

                let doc = render_static_html(&html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
                let json_val = doc.to_json();
                let serialized = serde_json::to_string(&json_val).unwrap();
                assert!(serialized.contains("deep leaf"));
                drop(json_val);
                drop(doc);

                // Markdown path also executes safely on small stack
                let md = "# Heading\n\n- Item 1\n- [Link](https://nameswallet.app/browser)\n";
                let md_doc = render_static_markdown(md, &opts(960.0, ColorScheme::Light));
                let md_json = serde_json::to_string(&md_doc.to_json()).unwrap();
                assert!(md_json.contains("Heading"));
            })
            .expect("spawn small stack thread");
        handle.join().expect("small stack thread must not overflow");
    }

    fn walk_nodes<'a>(n: &'a RenderNode, out: &mut Vec<&'a RenderNode>) {
        out.push(n);
        if let Some(ref s) = n.summary {
            walk_nodes(s, out);
        }
        for c in &n.children {
            walk_nodes(c, out);
        }
    }

    fn text_of(n: &RenderNode) -> String {
        let mut all = Vec::new();
        walk_nodes(n, &mut all);
        all.iter().flat_map(|m| m.runs.iter()).map(|r| r.text.as_str()).collect()
    }

    #[test]
    fn a11y_refused_images_keep_alt_placeholder() {
        let html = r##"<body>
          <img src="https://elsewhere.example/a.png" alt="Harbor at dawn" width="200" height="100">
          <img src="data:image/svg+xml;base64,PHN2Zz4=" alt="Bad data image">
          <img src="data:image/png;base64,***" alt="Broken payload">
          <img alt="No source at all">
          <img src="https://elsewhere.example/deco.png" alt="">
          <img src="https://elsewhere.example/none.png">
          <img src="./ok.png" alt="Local">
        </body>"##;
        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        let mut all = Vec::new();
        walk_nodes(&doc.root, &mut all);
        let imgs: Vec<&&RenderNode> = all.iter().filter(|n| n.kind == "image").collect();
        let alts: Vec<&str> = imgs.iter().map(|n| n.alt.as_deref().unwrap_or("")).collect();
        assert_eq!(alts, vec!["Harbor at dawn", "Bad data image", "Broken payload", "No source at all", "Local"], "decorative and alt-less refused images stay dropped");
        for n in &imgs[..4] {
            assert!(n.blocked, "refused image is marked blocked");
            assert!(n.src_path.is_none() && n.src_cid.is_none() && n.data_uri.is_none(), "placeholder has no source");
        }
        assert_eq!(imgs[0].natural_width, Some(200));
        assert!(!imgs[4].blocked);
        assert_eq!(doc.images.len(), 1, "only the local image is fetched");
        let j = doc.to_json().to_string();
        assert!(j.contains("\"blocked\":true"));
        assert!(!j.contains("elsewhere.example"), "the refused URL is not passed on");
    }

    #[test]
    fn a11y_table_caption_is_kept() {
        let html = r##"<table id="t1"><caption>Opening <b>hours</b></caption><thead><tr><th>Day</th><th>Time</th></tr></thead>
          <tbody><tr><td>Mon</td><td>9-5</td></tr></tbody></table>"##;
        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        let table = doc.root.children.iter().find(|n| n.kind == "table").expect("table");
        assert_eq!(table.children.len(), 2, "rows unchanged");
        let cap = table.summary.as_deref().expect("caption node");
        assert_eq!(cap.tag, "caption");
        assert_eq!(text_of(cap), "Opening hours");
        assert_eq!(cap.style.text_align, "center");
        let j = doc.to_json();
        let tj = &j["root"]["children"][0];
        assert_eq!(tj["kind"], "table");
        assert!(tj["caption"].is_object() && tj["summary"].is_null(), "table caption is emitted as \"caption\"");
        assert_eq!(tj["anchor_id"], "t1");
        // no caption: nothing added
        let doc2 = render_static_html("<table><tr><td>x</td></tr></table>", &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert!(doc2.root.children[0].summary.is_none());
        assert!(doc2.to_json()["root"]["children"][0].get("caption").is_none());
    }

    #[test]
    fn a11y_visually_hidden_text_and_skip_links_stay_for_screen_readers() {
        let css = r##"
          .skip { position: absolute; left: -9999px; top: 8px; }
          .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
          .gone { display: none; }
          .invisible { visibility: hidden; }
        "##;
        let html = format!(r##"<html><head><style>{css}</style></head><body>
          <a class="skip" href="#main">Skip to content</a>
          <h2 class="vh">Site navigation</h2>
          <p>Price <span class="vh">in dollars</span> 5 <span class="gone">secret</span><span class="invisible">ghost</span></p>
          <p><span class="vh">Note:</span> Spaced text</p>
          <main id="main"><h1 id="top-title">Title</h1><p>Body</p></main>
          <a href="#bad id">Bad</a>
        </body></html>"##);
        let doc = render_static_html(&html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        let kids = &doc.root.children;
        let skip = &kids[0];
        assert!(skip.sr_only && skip.kind == "text");
        assert_eq!(skip.href.as_deref(), Some("#main"));
        let nav_h = kids.iter().find(|n| n.sr_only && text_of(n).contains("Site navigation")).expect("hidden heading kept");
        assert_eq!(nav_h.tag, "h2");
        let price = kids.iter().find(|n| n.runs.iter().any(|r| r.text.contains("Price"))).expect("price paragraph");
        assert!(!price.sr_only);
        assert_eq!(price.rich_html.as_deref(), Some("Price  5"), "hidden span is not drawn (same rich text as before)");
        assert!(price.runs.iter().any(|r| r.sr_only && r.text.contains("in dollars")), "but stays in the runs for the accessible name");
        let j = doc.to_json().to_string();
        assert!(!j.contains("secret") && !j.contains("ghost"), "display:none and visibility:hidden stay dropped");
        let spaced = kids.iter().find(|n| n.runs.iter().any(|r| r.text.contains("Spaced"))).unwrap();
        assert_eq!(spaced.rich_html.as_deref(), Some("Spaced text"), "a hidden first run never leaves a leading space");
        let main = kids.iter().find(|n| n.tag == "main").expect("main");
        assert_eq!(main.anchor_id.as_deref(), Some("main"));
        assert_eq!(main.children[0].anchor_id.as_deref(), Some("top-title"), "collapsed heading keeps its id");
        assert!(j.contains("\"sr_only\":true") && j.contains("\"anchor_id\":\"main\""));
        let mut all = Vec::new();
        walk_nodes(&doc.root, &mut all);
        assert!(!all.iter().any(|n| n.href.as_deref().is_some_and(|h| h.contains("bad"))), "unsafe fragment is not a link");
        assert!(!all.iter().any(|n| n.runs.iter().any(|r| r.href.as_deref().is_some_and(|h| h.contains("bad")))));
    }

    #[test]
    fn a11y_media_features_follow_reader_preferences() {
        let css = r##"
          p { color: #111111; }
          @media (prefers-contrast: more) { p { color: #000000; } }
          @media (forced-colors: active) { h1 { color: #222222; } }
          @media (prefers-reduced-motion: reduce) { h2 { color: #333333; } }
          @media (prefers-reduced-motion: no-preference) { h3 { color: #444444; } }
          @media (prefers-contrast) { h4 { color: #555555; } }
        "##;
        let html = format!("<html><head><style>{css}</style></head><body><p>a</p><h1>b</h1><h2>c</h2><h3>d</h3><h4>e</h4></body></html>");
        let color_of = |doc: &StaticDocument, tag: &str| doc.root.children.iter().find(|n| n.tag == tag).map(|n| n.style.color.clone()).unwrap();
        let plain = render_static_html(&html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(color_of(&plain, "p"), "#111111", "no preference by default");
        assert_ne!(color_of(&plain, "h1"), "#222222");
        assert_ne!(color_of(&plain, "h2"), "#333333");
        assert_eq!(color_of(&plain, "h3"), "#444444");
        assert_ne!(color_of(&plain, "h4"), "#555555");

        let prefs = MediaPrefs::from_scheme_param("dark;contrast=more;reduced-motion=reduce;forced-colors=active;bogus");
        assert_eq!(prefs, MediaPrefs { contrast_more: true, forced_colors: true, reduced_motion: true });
        assert_eq!(ColorScheme::from_str_lossy("dark;contrast=more"), ColorScheme::Dark);
        assert_eq!(MediaPrefs::from_scheme_param("dark"), MediaPrefs::default());
        let mut o = opts(960.0, ColorScheme::Light);
        o.media = MediaPrefs { contrast_more: true, forced_colors: false, reduced_motion: true };
        let more = render_static_html(&html, &HashMap::new(), &o);
        assert_eq!(color_of(&more, "p"), "#000000");
        assert_eq!(color_of(&more, "h2"), "#333333");
        assert_ne!(color_of(&more, "h3"), "#444444");
        assert_eq!(color_of(&more, "h4"), "#555555");
        assert_ne!(color_of(&more, "h1"), "#222222", "forced colours never set by the browser");
    }

    #[test]
    fn element_lang_is_kept_where_it_differs_from_the_page() {
        let html = r##"<!doctype html>
        <html lang="en">
        <body>
          <p>Hello</p>
          <p lang="fr">Bonjour</p>
          <div lang="de" style="border:1px solid #000"><h2>Hallo</h2><p lang="EN">Back in English</p><p>Noch Deutsch</p></div>
          <table lang="es"><caption>Horario</caption><tr><th>Día</th></tr><tr><td>Lunes</td></tr></table>
          <details lang="it"><summary>Apri</summary><p>Testo</p></details>
          <img src="https://outside.test/x.png" alt="Porte rouge" lang="fr">
          <p lang="bad tag!">Ignored tag</p>
        </body>
        </html>"##;
        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(doc.lang.as_deref(), Some("en"));
        let kids = &doc.root.children;
        assert_eq!(doc.root.lang, None, "body is in the page language");
        assert_eq!(kids[0].lang, None, "plain paragraph: page language, no lang emitted");
        assert_eq!(kids[1].lang.as_deref(), Some("fr"));
        let div = &kids[2];
        assert_eq!(div.lang.as_deref(), Some("de"));
        assert_eq!(div.children[0].tag, "h2");
        assert_eq!(div.children[0].lang.as_deref(), Some("de"), "inherited from the div");
        assert_eq!(div.children[1].lang, None, "lang=EN matches the page (case-insensitive)");
        assert_eq!(div.children[2].lang.as_deref(), Some("de"));
        let table = &kids[3];
        assert_eq!(table.kind, "table");
        assert_eq!(table.lang.as_deref(), Some("es"));
        assert_eq!(table.summary.as_ref().unwrap().lang.as_deref(), Some("es"), "caption inherits");
        assert_eq!(table.children[1].children[0].lang.as_deref(), Some("es"), "cells inherit");
        let details = &kids[4];
        assert_eq!(details.kind, "details");
        assert_eq!(details.lang.as_deref(), Some("it"));
        assert_eq!(details.summary.as_ref().unwrap().lang.as_deref(), Some("it"));
        let img = kids.iter().find(|n| n.kind == "image").expect("refused image keeps its alt");
        assert_eq!(img.lang.as_deref(), Some("fr"));
        let bad = kids.iter().find(|n| n.runs.iter().any(|r| r.text.contains("Ignored tag"))).unwrap();
        assert_eq!(bad.lang, None, "an unsafe tag is dropped, not passed on");
        let j = doc.to_json();
        assert_eq!(j["root"]["children"][1]["lang"], "fr");
        assert!(j["root"]["children"][0].get("lang").is_none(), "no lang key where it equals the page");

        // A page with no <html lang>: every element lang is kept as written
        let doc2 = render_static_html(r##"<p lang="ja">こんにちは</p><p>x</p>"##, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(doc2.root.children[0].lang.as_deref(), Some("ja"));
        assert_eq!(doc2.root.children[1].lang, None);
    }

    #[test]
    fn preserves_html_lang_and_aria_label_in_render_tree() {
        let html = r##"<!doctype html>
        <html lang="fr-CA">
        <head><title>Bonjour</title></head>
        <body>
          <nav aria-label="Main sections">
            <a href="./home.html" style="display:inline-block" aria-label="Go home">Home</a>
          </nav>
          <p>See <a href="./next.html" aria-label="Next chapter">→</a> now.</p>
          <svg viewBox="0 0 20 20" aria-label="Site logo"><circle cx="10" cy="10" r="8"/></svg>
        </body>
        </html>"##;
        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert_eq!(doc.lang.as_deref(), Some("fr-CA"));
        let json_val = doc.to_json();
        assert_eq!(json_val["lang"].as_str(), Some("fr-CA"));

        let nav = &doc.root.children[0];
        assert_eq!(nav.tag, "nav");
        assert_eq!(nav.aria_label.as_deref(), Some("Main sections"));
        let box_link = &nav.children[0];
        assert_eq!(box_link.aria_label.as_deref(), Some("Go home"));

        let p = &doc.root.children[1];
        let inline_link_run = p
            .runs
            .iter()
            .find(|r| r.href.as_deref() == Some("lns://demo/next.html"))
            .expect("inline link run");
        assert_eq!(inline_link_run.aria_label.as_deref(), Some("Next chapter"));

        // aria-label on a plain span must not rename a link inside it
        let html2 = r##"<p>Go <span aria-label="ignored"><a href="./x.html">Plain</a></span>.</p>"##;
        let doc2 = render_static_html(html2, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        fn first_link_run(n: &RenderNode) -> Option<&TextRun> {
            n.runs
                .iter()
                .find(|r| r.href.is_some())
                .or_else(|| n.children.iter().find_map(first_link_run))
        }
        let run2 = first_link_run(&doc2.root).expect("link run");
        assert_eq!(run2.text.trim(), "Plain");
        assert_eq!(run2.aria_label, None);

        let svg = &doc.root.children[2];
        assert_eq!(svg.kind, "svg");
        assert_eq!(svg.alt.as_deref(), Some("Site logo"));
        assert_eq!(svg.aria_label.as_deref(), Some("Site logo"));
    }

    #[test]
    fn media_parses_same_site_video_audio_sources_tracks_and_posters_without_autoplay() {
        let html = r##"<!doctype html>
        <html lang="en">
        <body>
          <video id="demo-vid" autoplay muted loop preload="auto" poster="./thumb.png" width="640" height="360" aria-label="Launch talk">
            <source src="https://evil.example/tracker.mp4" type="video/mp4">
            <source src="./media/talk.mp4" type="video/mp4">
            <source src="media/talk.webm" type="video/webm">
            <track kind="captions" src="./media/talk.vtt" srclang="en" label="English" default>
            <track kind="captions" src="https://evil.example/sub.vtt" srclang="fr" label="Evil">
            <track kind="metadata" src="./media/meta.vtt">
            Fallback description
          </video>
          <audio src="../clips/theme.ogg" autoplay muted title="Theme song"></audio>
        </body>
        </html>"##;

        let mut o = opts(960.0, ColorScheme::Light);
        o.current_path = "/posts/hello.html".to_owned();
        let doc = render_static_html(html, &HashMap::new(), &o);

        // Video node
        let vid = &doc.root.children[0];
        assert_eq!(vid.kind, "media");
        assert_eq!(vid.tag, "video");
        assert!(!vid.blocked);
        assert_eq!(vid.anchor_id.as_deref(), Some("demo-vid"));
        assert_eq!(vid.aria_label.as_deref(), Some("Launch talk"));
        assert_eq!(vid.alt.as_deref(), Some("Fallback description"));
        assert_eq!(vid.src_path.as_deref(), Some("/posts/media/talk.mp4"));
        assert_eq!(vid.media_sources.len(), 2, "external source dropped, 2 same-site kept");
        assert_eq!(vid.media_sources[0].src_path, "/posts/media/talk.mp4");
        assert_eq!(vid.media_sources[0].mime_type.as_deref(), Some("video/mp4"));
        assert_eq!(vid.media_sources[1].src_path, "/posts/media/talk.webm");
        assert_eq!(vid.poster_path.as_deref(), Some("/posts/thumb.png"));
        assert_eq!(vid.natural_width, Some(640));
        assert_eq!(vid.natural_height, Some(360));
        assert!(vid.media_loop);
        assert!(vid.media_muted);

        // Captions track: only same-site kind="captions" kept; external and metadata tracks dropped
        assert_eq!(vid.media_tracks.len(), 1);
        assert_eq!(vid.media_tracks[0].kind, "captions");
        assert_eq!(vid.media_tracks[0].src_path, "/posts/media/talk.vtt");
        assert_eq!(vid.media_tracks[0].srclang.as_deref(), Some("en"));
        assert_eq!(vid.media_tracks[0].label.as_deref(), Some("English"));
        assert!(vid.media_tracks[0].is_default);

        // Poster is queued through doc.images (same-site verified image pipeline)
        assert_eq!(doc.images.len(), 1);
        assert_eq!(doc.images[0].src_path.as_deref(), Some("/posts/thumb.png"));

        // Audio node resolves ../ relative path cleanly
        let aud = &doc.root.children[1];
        assert_eq!(aud.kind, "media");
        assert_eq!(aud.tag, "audio");
        assert!(!aud.blocked);
        assert_eq!(aud.src_path.as_deref(), Some("/clips/theme.ogg"));
        assert_eq!(aud.aria_label.as_deref(), Some("Theme song"));

        // doc.media lists unique same-site media paths
        assert_eq!(doc.media, vec!["/posts/media/talk.mp4", "/clips/theme.ogg"]);

        // JSON never leaks external URLs and never emits autoplay
        let j = doc.to_json();
        let j_str = j.to_string();
        assert!(!j_str.contains("evil.example"));
        assert!(!j_str.contains("autoplay"));
        assert!(!j_str.contains("preload"));
    }

    #[test]
    fn media_refuses_external_cid_data_and_protocol_relative_sources() {
        let html = r##"<!doctype html>
        <html><body>
          <video src="https://cdn.example/video.mp4" poster="https://cdn.example/p.jpg" aria-label="Outside video"></video>
          <audio src="http://insecure.example/song.mp3"></audio>
          <video><source src="cid://z4W2jMediaCid0000000000000000000000000000000000"></video>
          <audio src="data:audio/mpeg;base64,SUQz"></audio>
          <video src="//cdn.example/proto.webm"></video>
        </body></html>"##;

        let doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert!(doc.media.is_empty(), "no non-same-site media path may be queued");
        assert!(doc.images.is_empty(), "outside poster must never be queued");
        assert_eq!(doc.root.children.len(), 5, "refused media stays as blocked placeholder");
        for node in &doc.root.children {
            assert_eq!(node.kind, "media");
            assert!(node.blocked, "every non-same-site media element must be marked blocked");
            assert!(node.src_path.is_none());
            assert!(node.media_sources.is_empty());
            assert!(node.poster_path.is_none());
            assert!(node.media_refusal_reason.is_some());
        }
        let j_str = doc.to_json().to_string();
        assert!(!j_str.contains("cdn.example"));
        assert!(!j_str.contains("insecure.example"));
        assert!(!j_str.contains("z4W2jMediaCid"));
        assert!(!j_str.contains("data:audio"));
    }

    #[test]
    fn lezchunk_img_refs_parse_valid_handles_and_block_invalid_ones() {
        let handle = "5ea980077776c210f5678c42457751b8c3a1e9543d37c67d843736fbded38155";
        let html = format!(
            r##"<!doctype html><html><body>
              <img src="lezchunk:{}" alt="Valid chunk img">
              <img src="lezchunk:not-a-64-hex-handle" alt="Bad chunk img">
              <link rel="stylesheet" href="lezchunk:{}">
            </body></html>"##,
            handle.to_uppercase(),
            handle
        );
        let doc = render_static_html(&html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        // Only the valid <img> produces a SiteAssetRef; <link> never accepts lezchunk:
        assert!(doc.stylesheets.is_empty());
        assert_eq!(doc.images.len(), 1);
        assert_eq!(doc.images[0].src_chunk.as_deref(), Some(handle));
        assert!(doc.images[0].src_path.is_none() && doc.images[0].src_cid.is_none());

        let imgs: Vec<&RenderNode> = doc.root.children.iter().filter(|n| n.kind == "image").collect();
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0].src_chunk.as_deref(), Some(handle));
        assert!(!imgs[0].blocked);
        assert!(imgs[1].src_chunk.is_none());
        assert!(imgs[1].blocked);
        assert_eq!(imgs[1].alt.as_deref(), Some("Bad chunk img"));
    }

    #[test]
    fn pdf_iframe_allows_only_same_site_relative_pdfs_and_drops_unsafe_ones() {
        let html = r##"<!doctype html>
        <html lang="en"><head><meta charset="utf-8"><title>Farewell</title>
        <style>iframe.lns-pdf{display:block;width:100%;border:0}</style>
        </head><body>
          <iframe class="lns-pdf" src="farewell.pdf" title="Farewell PDF" width="800" height="1040" loading="lazy" srcdoc="<script>alert(1)</script>" sandbox="allow-scripts" allow="camera">fallback hidden</iframe>
          <iframe src="https://evil.example/a.pdf">blocked</iframe>
          <iframe src="//evil.example/a.pdf">blocked</iframe>
          <iframe src="../secret.pdf">blocked</iframe>
          <iframe src="farewell.pdf?dl=1">blocked</iframe>
          <iframe src="farewell.pdf#page=2">blocked</iframe>
          <iframe src="page.html">blocked</iframe>
          <iframe src="cid://z4W2jPdfCid000000000000000000000000000000000000">blocked</iframe>
          <embed src="farewell.pdf" type="application/pdf">
          <object data="farewell.pdf" type="application/pdf">obj hidden</object>
          <iframe src="sub/two.PDF" title="Two"></iframe>
          <iframe src="three.pdf"></iframe>
          <iframe src="four.pdf"></iframe>
          <iframe src="five.pdf"></iframe>
        </body></html>"##;
        let mut doc = render_static_html(html, &HashMap::new(), &opts(960.0, ColorScheme::Light));
        assert!(doc.is_pdf_host);
        assert_eq!(doc.pdfs, vec!["/farewell.pdf", "/sub/two.PDF", "/three.pdf", "/four.pdf"]);
        let pdf_nodes: Vec<&RenderNode> = doc.root.children.iter().filter(|n| n.kind == "pdf").collect();
        assert_eq!(pdf_nodes.len(), 4, "at most 4 PDF iframes kept; 5th dropped");
        assert_eq!(pdf_nodes[0].src_path.as_deref(), Some("/farewell.pdf"));
        assert_eq!(pdf_nodes[0].aria_label.as_deref(), Some("Farewell PDF"));
        assert_eq!(pdf_nodes[0].natural_width, Some(800));
        assert_eq!(pdf_nodes[0].natural_height, Some(1040));
        assert_eq!(pdf_nodes[0].pdf_loading.as_deref(), Some("lazy"));
        let j_str = doc.to_json().to_string();
        assert!(!j_str.contains("evil.example"));
        assert!(!j_str.contains("fallback hidden"));
        assert!(!j_str.contains("obj hidden"));
        assert!(!j_str.contains("srcdoc"));
        assert!(!j_str.contains("allow-scripts"));
        assert!(!j_str.contains("five.pdf"));

        // filter_and_resolve_pdfs drops any PDF not in the site's links tree.
        doc.filter_and_resolve_pdfs(|path| {
            if path == "/farewell.pdf" {
                Some((
                    "zz3MgqSM57Y167qWgdmpmtomg2zAiBd3uhVXBfaiUNC3NKHyZLjC2".to_owned(),
                    Some("a".repeat(64)),
                    Some("farewell.pdf".to_owned()),
                    Some(2_276_462),
                    "LEZ".to_owned(),
                ))
            } else {
                None
            }
        });
        assert!(doc.is_pdf_host);
        assert_eq!(doc.pdfs, vec!["/farewell.pdf"]);
        let kept: Vec<&RenderNode> = doc.root.children.iter().filter(|n| n.kind == "pdf").collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].pdf_source.as_deref(), Some("LEZ"));
        assert_eq!(kept[0].file_size, Some(2_276_462));
    }
}
