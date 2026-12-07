//! The network the browser looks LNS names up on: one profile in the format of the Names
//! repo's `networks/*.json` (name, rpc, lez_version, channel_id, zone_id, programs.registry).
//!
//! Built in: `networks/*.json` next to this crate, copies of the repository's `networks/`
//! folder (a test checks they match). A file `~/.config/lns-browser/networks/<name>.json`
//! replaces the built-in profile of that name, or adds a new one, without a rebuild. The
//! profile in use is the one saved in `config.json` (`network`), else `index.json`'s default.
//!
//! In Basecamp the lookup itself runs in the Names module, on the network Names is set to.
//! The browser uses its profile to refuse a lookup when the profile names no registry, and
//! to check that Names reads the same registry (QML compares it with Names' `get_config`).

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

const INDEX: &str = include_str!("../networks/index.json");
const BUILT_IN: [(&str, &str); 2] = [
    ("nameswallet-test", include_str!("../networks/nameswallet-test.json")),
    ("lez-testnet", include_str!("../networks/lez-testnet.json")),
];
/// At most this many user profiles are read from the user folder.
const MAX_USER_PROFILES: usize = 32;
/// A profile file larger than this is not read.
const MAX_PROFILE_BYTES: u64 = 16 * 1024;
/// At most this many lez-chunk program ids are read from `programs.lez_chunk`.
pub const MAX_LEZ_CHUNK_PROGRAMS: usize = 8;

const BASE58: &str = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    pub name: String,
    pub label: String,
    pub about: String,
    pub lez_version: String,
    pub rpc: String,
    pub channel_id: String,
    pub zone_id: String,
    /// Empty when the network has no Names registry yet.
    pub registry: String,
    /// Accepted `lez-chunk` program ids for files stored on LEZ (empty when none is deployed).
    /// `programs.lez_chunk` in the profile is a list (a single string is read as a list of one);
    /// a file is accepted when its manifest was sent to any of them.
    pub lez_chunk: Vec<String>,
    /// "built in", or the file it was read from.
    pub source: String,
}

fn is_hex64(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A base58 account id of 32 bytes (32 to 44 characters), as LEZ prints program ids.
pub fn is_program_id(text: &str) -> bool {
    (32..=44).contains(&text.len()) && text.chars().all(|c| BASE58.contains(c))
}

fn is_profile_name(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 48
        && text.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !text.starts_with('-')
        && !text.ends_with('-')
}

/// `https://…`, or `http://` to this computer only.
fn is_allowed_rpc(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    if lower.contains(char::is_whitespace) || lower.contains('@') {
        return false;
    }
    if let Some(rest) = lower.strip_prefix("https://") {
        return !rest.is_empty() && !rest.starts_with('/');
    }
    ["http://127.0.0.1", "http://localhost"].iter().any(|p| {
        lower.strip_prefix(p).is_some_and(|rest| rest.is_empty() || rest.starts_with(':') || rest.starts_with('/'))
    })
}

impl Profile {
    /// A profile from its JSON text; `source` says where it came from, for errors.
    pub fn parse(text: &str, source: &str) -> Result<Self, String> {
        let json: Value =
            serde_json::from_str(text).map_err(|_| format!("the network profile {source} isn't JSON"))?;
        let text_of = |value: &Value| value.as_str().map(str::trim).unwrap_or_default().to_owned();
        let name = text_of(&json["name"]);
        if !is_profile_name(&name) {
            return Err(format!(
                "the network profile {source} needs a name of lowercase letters, digits and dashes"
            ));
        }
        let rpc = text_of(&json["rpc"]);
        if !is_allowed_rpc(&rpc) {
            return Err(format!(
                "rpc in the network profile {source} must start with https:// (or http://127.0.0.1 / http://localhost)"
            ));
        }
        let zone_id = text_of(&json["zone_id"]).trim_start_matches("0x").to_ascii_lowercase();
        if !zone_id.is_empty() && !is_hex64(&zone_id) {
            return Err(format!("zone_id in the network profile {source} isn't 64 hex characters"));
        }
        let channel_id = text_of(&json["channel_id"]).trim_start_matches("0x").to_ascii_lowercase();
        if !channel_id.is_empty() && !is_hex64(&channel_id) {
            return Err(format!("channel_id in the network profile {source} isn't 64 hex characters"));
        }
        let registry = text_of(&json["programs"]["registry"]);
        if !registry.is_empty() && !is_program_id(&registry) {
            return Err(format!(
                "programs.registry in the network profile {source} isn't a program id (base58, 32 to 44 characters)"
            ));
        }
        let lez_chunk = parse_lez_chunk_programs(&json["programs"]["lez_chunk"], source)?;
        let label = match text_of(&json["label"]) {
            l if l.is_empty() => name.clone(),
            l => l.chars().filter(|c| !c.is_control()).take(120).collect(),
        };
        Ok(Self {
            name,
            label,
            about: text_of(&json["about"]).chars().filter(|c| !c.is_control()).take(600).collect(),
            lez_version: text_of(&json["lez_version"]).chars().take(16).collect(),
            rpc,
            channel_id,
            zone_id,
            registry,
            lez_chunk,
            source: source.to_owned(),
        })
    }

    /// Whether names can be looked up on this network.
    pub fn ready(&self) -> bool {
        !self.registry.is_empty()
    }

    /// Why names can't be looked up on this network, in plain words; empty when they can.
    pub fn problem(&self) -> String {
        if self.ready() {
            return String::new();
        }
        format!(
            "{} has no Names registry set yet, so lns:// names can't be looked up on it. \
             Pick another network in Settings, or put the registry's program id in this network's profile.",
            self.label
        )
    }

    pub fn to_json(&self) -> Value {
        json!({
            "name": self.name,
            "label": self.label,
            "about": self.about,
            "lez_version": self.lez_version,
            "rpc": self.rpc,
            "channel_id": self.channel_id,
            "zone_id": self.zone_id,
            "registry": self.registry,
            "lez_chunk": self.lez_chunk,
            "source": self.source,
            "ready": self.ready(),
            "problem": self.problem(),
        })
    }
}

/// `programs.lez_chunk`: a list of program ids, or (older profiles) one string. Empty strings
/// are skipped, duplicates dropped; anything else that isn't a program id refuses the profile.
fn parse_lez_chunk_programs(value: &Value, source: &str) -> Result<Vec<String>, String> {
    let bad = || {
        format!(
            "programs.lez_chunk in the network profile {source} isn't a program id (base58, 32 to 44 characters) or a list of them"
        )
    };
    let items: Vec<&Value> = match value {
        Value::Null => Vec::new(),
        Value::String(_) => vec![value],
        Value::Array(list) => list.iter().collect(),
        _ => return Err(bad()),
    };
    if items.len() > MAX_LEZ_CHUNK_PROGRAMS {
        return Err(format!(
            "programs.lez_chunk in the network profile {source} lists more than {MAX_LEZ_CHUNK_PROGRAMS} programs"
        ));
    }
    let mut out: Vec<String> = Vec::new();
    for item in items {
        let id = item.as_str().ok_or_else(bad)?.trim();
        if id.is_empty() {
            continue;
        }
        if !is_program_id(id) {
            return Err(bad());
        }
        if !out.iter().any(|known| known == id) {
            out.push(id.to_owned());
        }
    }
    Ok(out)
}

/// The built-in profile's name `index.json` makes the default.
pub fn default_name() -> String {
    let index: Value = serde_json::from_str(INDEX).expect("networks/index.json is JSON");
    index["default"].as_str().expect("networks/index.json has a default").to_owned()
}

pub fn built_in() -> Vec<Profile> {
    BUILT_IN
        .iter()
        .map(|(name, text)| Profile::parse(text, &format!("{name} (built in)")).expect("built-in profiles parse"))
        .map(|mut p| {
            p.source = "built in".to_owned();
            p
        })
        .collect()
}

/// Every profile: the built-in ones, each replaced by a user file of the same name if that
/// file reads, then the user's other profiles by name. Files that don't read are reported in
/// `skipped` (`"<file>: <why>"`) and left out.
pub fn list(user_dir: Option<&Path>) -> (Vec<Profile>, Vec<String>) {
    let mut profiles = built_in();
    let mut skipped = Vec::new();
    let Some(dir) = user_dir else {
        return (profiles, skipped);
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (profiles, skipped);
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("json"))
        .collect();
    files.sort();
    for path in files.into_iter().take(MAX_USER_PROFILES) {
        let shown = path.to_string_lossy().into_owned();
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_owned();
        let meta = match std::fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if !meta.is_file() {
            skipped.push(format!("{shown}: not a regular file"));
            continue;
        }
        if meta.len() > MAX_PROFILE_BYTES {
            skipped.push(format!("{shown}: larger than 16 KB"));
            continue;
        }
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(e) => {
                skipped.push(format!("{shown}: {e}"));
                continue;
            }
        };
        match Profile::parse(&text, &shown) {
            Ok(p) if p.name != stem => {
                skipped.push(format!("{shown}: its name is {}, not {stem}", p.name));
            }
            Ok(p) => match profiles.iter_mut().find(|known| known.name == p.name) {
                Some(known) => *known = p,
                None => profiles.push(p),
            },
            Err(e) => skipped.push(e),
        }
    }
    (profiles, skipped)
}

/// The profile called `selected` (empty: the default one). An unknown name falls back to the
/// default profile, and says so in the second value.
pub fn select(selected: &str, user_dir: Option<&Path>) -> (Profile, Vec<Profile>, Vec<String>) {
    let (profiles, mut skipped) = list(user_dir);
    let wanted = if selected.trim().is_empty() { default_name() } else { selected.trim().to_owned() };
    let found = profiles.iter().find(|p| p.name == wanted).cloned();
    let active = match found {
        Some(p) => p,
        None => {
            skipped.push(format!("no network called {wanted}; using {}", default_name()));
            let default = default_name();
            profiles
                .iter()
                .find(|p| p.name == default)
                .cloned()
                .expect("the default network is built in")
        }
    };
    (active, profiles, skipped)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "lns-net-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn built_in_profiles_parse_and_default_is_official_testnet() {
        let all = built_in();
        assert_eq!(all.len(), 2);
        assert_eq!(default_name(), "lez-testnet");
        let ours = all.iter().find(|p| p.name == "nameswallet-test").unwrap();
        assert_eq!(ours.rpc, "https://lez.nameswallet.app/");
        assert_eq!(ours.registry, "6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA");
        assert!(ours.lez_chunk.is_empty());
        assert!(ours.ready());
        assert_eq!(ours.problem(), "");
        let official = all.iter().find(|p| p.name == "lez-testnet").unwrap();
        assert_eq!(official.rpc, "https://testnet.lez.logos.co/");
        assert_eq!(official.channel_id, "0404040404040404040404040404040404040404040404040404040404040404");
        assert_eq!(official.zone_id, "52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb");
        assert_eq!(official.registry, "7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U");
        assert_eq!(
            official.lez_chunk,
            vec![
                "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE".to_owned(),
                "Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb".to_owned()
            ]
        );
        assert!(official.ready());
        assert_eq!(official.problem(), "");
    }

    #[test]
    fn index_lists_exactly_the_built_in_profiles() {
        let index: Value = serde_json::from_str(INDEX).unwrap();
        let listed: Vec<&str> = index["networks"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
        let built: Vec<&str> = BUILT_IN.iter().map(|(n, _)| *n).collect();
        assert_eq!(listed, built);
        for (name, text) in BUILT_IN {
            assert_eq!(Profile::parse(text, name).unwrap().name, name, "file name matches the profile's name");
        }
    }

    #[test]
    fn parse_refuses_bad_values() {
        let ok = r#"{"name":"x","rpc":"https://a.example/","programs":{"registry":""}}"#;
        assert!(Profile::parse(ok, "t").is_ok());
        for (bad, why) in [
            (r#"{"name":"","rpc":"https://a/"}"#, "needs a name"),
            (r#"{"name":"Bad Name","rpc":"https://a/"}"#, "needs a name"),
            (r#"{"name":"x","rpc":"http://example.com/"}"#, "must start with https://"),
            (r#"{"name":"x","rpc":"https://user@a/"}"#, "must start with https://"),
            (r#"{"name":"x","rpc":"https://a/","zone_id":"abc"}"#, "zone_id"),
            (r#"{"name":"x","rpc":"https://a/","channel_id":"zz"}"#, "channel_id"),
            (r#"{"name":"x","rpc":"https://a/","programs":{"registry":"0OIl-not-base58-0OIl-not-base58-00"}}"#, "isn't a program id"),
            (r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":"0OIl-not-base58-0OIl-not-base58-00"}}"#, "isn't a program id"),
            (r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE","0OIl-not-base58-0OIl-not-base58-00"]}}"#, "isn't a program id"),
            (r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":[7]}}"#, "isn't a program id"),
            (r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":{"a":"b"}}}"#, "isn't a program id"),
            (r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":["","","","","","","","",""]}}"#, "more than 8"),
            ("not json", "isn't JSON"),
        ] {
            let e = Profile::parse(bad, "t").unwrap_err();
            assert!(e.contains(why), "{bad}: {e}");
        }
        // programs.lez_chunk: one string (older profiles) or a list; duplicates and blanks dropped.
        let one = Profile::parse(
            r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":" G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE "}}"#,
            "t",
        )
        .unwrap();
        assert_eq!(one.lez_chunk, vec!["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE".to_owned()]);
        let two = Profile::parse(
            r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":["G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE","","7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U","G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE"]}}"#,
            "t",
        )
        .unwrap();
        assert_eq!(
            two.lez_chunk,
            vec![
                "G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE".to_owned(),
                "7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U".to_owned()
            ]
        );
        assert_eq!(two.to_json()["lez_chunk"], serde_json::json!(two.lez_chunk));
        let none = Profile::parse(r#"{"name":"x","rpc":"https://a/","programs":{"lez_chunk":""}}"#, "t").unwrap();
        assert!(none.lez_chunk.is_empty());
        let local = r#"{"name":"local","rpc":"http://127.0.0.1:3040","programs":{"registry":"6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA"}}"#;
        assert!(Profile::parse(local, "t").unwrap().ready());
        assert!(Profile::parse(r#"{"name":"x","rpc":"http://localhost.evil.com/"}"#, "t").is_err());
    }

    #[test]
    fn user_file_replaces_a_built_in_profile_and_adds_new_ones() {
        let dir = tmp_dir("user");
        // The official testnet gets its registry from the user's own file, no rebuild.
        std::fs::write(
            dir.join("lez-testnet.json"),
            r#"{"name":"lez-testnet","label":"Official","rpc":"https://testnet.lez.logos.co/","zone_id":"52a0e23142834d7fd34215a14622015982d3c0b2e5c0252a74addf9bb6671bcb","programs":{"registry":"6Yxj5k8AiuBSuMAYVQFGrYKjJGUSSaWWgoB9D9XXN3gA"}}"#,
        )
        .unwrap();
        std::fs::write(dir.join("mine.json"), r#"{"name":"mine","rpc":"https://rpc.example/","programs":{"registry":""}}"#).unwrap();
        std::fs::write(dir.join("wrongname.json"), r#"{"name":"other","rpc":"https://rpc.example/"}"#).unwrap();
        std::fs::write(dir.join("broken.json"), "{").unwrap();
        let (all, skipped) = list(Some(&dir));
        let official = all.iter().find(|p| p.name == "lez-testnet").unwrap();
        assert!(official.ready());
        assert_eq!(official.label, "Official");
        assert!(official.source.ends_with("lez-testnet.json"));
        assert!(all.iter().any(|p| p.name == "mine" && !p.ready()));
        assert_eq!(all.iter().filter(|p| p.name == "lez-testnet").count(), 1);
        assert_eq!(skipped.len(), 2, "{skipped:?}");
        assert!(skipped.iter().any(|s| s.contains("its name is other")));
        assert!(skipped.iter().any(|s| s.contains("isn't JSON")));

        let (active, _, _) = select("lez-testnet", Some(&dir));
        assert!(active.ready());
        let (fallback, _, notes) = select("nope", Some(&dir));
        assert_eq!(fallback.name, "lez-testnet");
        assert!(notes.iter().any(|n| n.contains("no network called nope")));
        let (default, _, _) = select("", None);
        assert_eq!(default.name, "lez-testnet");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn json_view_has_problem_text_for_an_empty_registry() {
        let (official, _, _) = select("lez-testnet", None);
        let v = official.to_json();
        assert_eq!(v["ready"], true);
        assert_eq!(v["channel_id"], "0404040404040404040404040404040404040404040404040404040404040404");
        assert_eq!(v["registry"], "7UDc3BkLYFtZnzrztiui4zZidXAcGYg1LVGbk3xqTB3U");
        assert_eq!(v["problem"], "");
        assert_eq!(v["source"], "built in");

        let empty = Profile::parse(
            r#"{"name":"empty","label":"Empty testnet","rpc":"https://empty.example/","programs":{"registry":""}}"#,
            "built in",
        )
        .unwrap();
        let ev = empty.to_json();
        assert_eq!(ev["ready"], false);
        assert_eq!(ev["registry"], "");
        assert!(ev["problem"].as_str().unwrap().starts_with("Empty testnet"));
    }
}
