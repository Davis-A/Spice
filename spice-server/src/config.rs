//! Server configuration, from a TOML file. The database holds data only.
//!
//! The file is `--config PATH`, else `$SPICE_CONFIG`, else `./spice-server.toml`; only `--config` must exist.
//! `SPICE_PUBLIC_URL`, `SPICE_WEB_APP_URL`, `SPICE_ANDROID_APK_URL`, `SPICE_LISTEN` and `SPICE_DATABASE` override
//! the file (handy in a container).

use serde::Deserialize;
use std::path::{Path, PathBuf};

pub const DEFAULT_FILE: &str = "spice-server.toml";

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct File {
    public_url: Option<String>,
    web_app_url: Option<String>,
    android_apk_url: Option<String>,
    log_updates: Option<bool>,
    listen: Option<String>,
    database: Option<String>,
    #[serde(default)]
    invites: InviteFile,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct InviteFile {
    expire_days: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct Config {
    /// The address phones use to reach the server; it goes into invites. Required for `invite`.
    pub public_url: Option<String>,
    /// Where the web app (spice-pwa) is hosted, if anywhere: invite pages link to it, and `invite --pwa` uses it.
    pub web_app_url: Option<String>,
    /// Where the Android app's APK can be downloaded, if anywhere: invite pages offer "Get Spice for Android".
    pub android_apk_url: Option<String>,
    /// Log every update request in full, with anything refused (default on; `log_updates = false` turns it off).
    pub log_updates: bool,
    pub listen: String,
    /// Resolved against the config file's directory.
    pub database: PathBuf,
    pub invite_expire_days: i64,
    /// Where it came from, for messages.
    pub source: Option<PathBuf>,
}

impl Config {
    /// Load the config file (see the module docs), then apply environment overrides.
    pub fn load(path: Option<&str>) -> Result<Config, String> {
        let mut c = Config::load_file(path)?;
        let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
        if let Some(u) = env("SPICE_PUBLIC_URL") {
            c.public_url = Some(u.trim_end_matches('/').to_string());
        }
        if let Some(u) = env("SPICE_WEB_APP_URL") {
            c.web_app_url = Some(u)
        }
        if let Some(u) = env("SPICE_ANDROID_APK_URL") {
            c.android_apk_url = Some(u)
        }
        for (name, url) in [("web_app_url", &c.web_app_url), ("android_apk_url", &c.android_apk_url)] {
            if let Some(u) = url
                && !(u.starts_with("https://") || u.starts_with("http://"))
            {
                return Err(format!("{name} must start with https:// (or http://): {u}"));
            }
        }
        if let Some(l) = env("SPICE_LISTEN") {
            c.listen = l;
        }
        if let Some(d) = env("SPICE_DATABASE") {
            c.database = d.into();
        }
        Ok(c)
    }

    fn load_file(path: Option<&str>) -> Result<Config, String> {
        let (file, source) = match path {
            Some(p) => (Some(PathBuf::from(p)), true),
            None => {
                let p =
                    std::env::var("SPICE_CONFIG").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from(DEFAULT_FILE));
                (p.exists().then_some(p), false)
            }
        };
        let Some(file) = file else { return Ok(Config::from_file(File::default(), None)) };
        let text = std::fs::read_to_string(&file)
            .map_err(|e| if source { format!("can't read {}: {e}", file.display()) } else { e.to_string() })?;
        let parsed: File = toml::from_str(&text).map_err(|e| format!("{}: {e}", file.display()))?;
        if let Some(d) = parsed.invites.expire_days
            && !(1..=365).contains(&d)
        {
            return Err(format!("{}: invites.expire_days must be from 1 to 365", file.display()));
        }
        Ok(Config::from_file(parsed, Some(file)))
    }

    fn from_file(f: File, source: Option<PathBuf>) -> Config {
        let dir = source.as_deref().and_then(Path::parent).map(Path::to_path_buf).unwrap_or_default();
        let db = PathBuf::from(f.database.unwrap_or_else(|| "spice.db".into()));
        Config {
            public_url: f.public_url.map(|u| u.trim_end_matches('/').to_string()),
            web_app_url: f.web_app_url,
            android_apk_url: f.android_apk_url,
            log_updates: f.log_updates.unwrap_or(true),
            listen: f.listen.unwrap_or_else(|| "127.0.0.1:8787".into()),
            database: if db.is_absolute() { db } else { dir.join(db) },
            invite_expire_days: f.invites.expire_days.unwrap_or(7),
            source,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_resolves_paths() {
        let f: File = toml::from_str(
            "public_url = \"https://spice.example.net/\"\ndatabase = \"data/s.db\"\n[invites]\nexpire_days = 3\n",
        )
        .unwrap();
        let c = Config::from_file(f, Some(PathBuf::from("/etc/spice/spice-server.toml")));
        assert_eq!(c.public_url.as_deref(), Some("https://spice.example.net"));
        assert_eq!(c.database, PathBuf::from("/etc/spice/data/s.db"));
        assert_eq!(c.invite_expire_days, 3);
        assert_eq!(c.listen, "127.0.0.1:8787");
        assert_eq!(c.web_app_url, None);
        let f: File = toml::from_str("web_app_url = \"https://me.github.io/Spice/\"\n").unwrap();
        assert_eq!(Config::from_file(f, None).web_app_url.as_deref(), Some("https://me.github.io/Spice/"));
        assert_eq!(c.android_apk_url, None);
        assert!(c.log_updates);
        let f: File = toml::from_str("log_updates = false\n").unwrap();
        assert!(!Config::from_file(f, None).log_updates);
        let f: File = toml::from_str("android_apk_url = \"https://files.example.net/spice.apk\"\n").unwrap();
        assert_eq!(Config::from_file(f, None).android_apk_url.as_deref(), Some("https://files.example.net/spice.apk"));
        assert!(toml::from_str::<File>("pubic_url = \"typo\"").is_err(), "typos are errors");
    }
}
