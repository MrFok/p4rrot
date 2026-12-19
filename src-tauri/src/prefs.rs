use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::error::AppResult;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelLayouts {
    #[serde(default)]
    pub history_shell: HashMap<String, f64>,
    #[serde(default)]
    pub history: HashMap<String, f64>,
    #[serde(default)]
    pub history_details: HashMap<String, f64>,
    #[serde(default)]
    pub changes: HashMap<String, f64>,
    #[serde(default)]
    pub stash: HashMap<String, f64>,
    #[serde(default)]
    pub stash_details: HashMap<String, f64>,
    #[serde(default)]
    pub files: HashMap<String, f64>,
    #[serde(default)]
    pub file_history: HashMap<String, f64>,
    #[serde(default)]
    pub p4_files: HashMap<String, f64>,
    #[serde(default)]
    pub p4_submitted: HashMap<String, f64>,
    #[serde(default)]
    pub p4_submitted_details: HashMap<String, f64>,
    #[serde(default)]
    pub p4_file_history: HashMap<String, f64>,
    #[serde(default)]
    pub p4_pending: HashMap<String, f64>,
    #[serde(default)]
    pub p4_shelves: HashMap<String, f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPrefs {
    #[serde(default, deserialize_with = "code_font_family")]
    pub code_font_family: String,
    #[serde(
        default = "default_code_font_size",
        deserialize_with = "code_font_size"
    )]
    pub code_font_size: u8,
    #[serde(default)]
    pub language: LanguagePreference,
    #[serde(default)]
    pub http_proxy: crate::network::HttpProxy,
    #[serde(default)]
    pub git_avatar_provider: GitAvatarProvider,
    #[serde(default)]
    pub p4_avatar_provider: P4AvatarProvider,
    #[serde(default = "default_terminal_id")]
    pub terminal_id: String,
    #[serde(default = "default_editor_id")]
    pub editor_id: String,
    #[serde(default = "default_sidebar_order")]
    pub sidebar_order: Vec<String>,
    #[serde(default = "default_p4_sidebar_order")]
    pub p4_sidebar_order: Vec<String>,
    #[serde(default)]
    pub p4_tree_order: P4TreeOrder,
    #[serde(default)]
    pub panel_layouts: PanelLayouts,
    #[serde(default)]
    pub pull_rebase: bool,
    #[serde(default)]
    pub changes_tree: bool,
    #[serde(default)]
    pub diff_split: bool,
    #[serde(default)]
    pub diff_compact: bool,
    #[serde(default)]
    pub diff_ignore_whitespace: bool,
    /// Minutes between background fetches; 0 turns them off.
    #[serde(default = "default_auto_fetch_minutes")]
    pub auto_fetch_minutes: u32,
    #[serde(default)]
    pub fetch_prune: bool,
    /// Empty uses the `git` executable on PATH.
    #[serde(default)]
    pub git_path: String,
    /// User-added executables. The PATH entry is not stored here.
    #[serde(default)]
    pub extra_git_paths: Vec<String>,
    /// Empty uses the `p4` executable on PATH.
    #[serde(default)]
    pub p4_path: String,
    /// External P4 merge tool id or executable path; empty discovers P4Merge.
    #[serde(default)]
    pub p4_merge_tool: String,
    #[serde(default)]
    pub p4_diff_tool: String,
    #[serde(default)]
    pub p4_auto_resolve_after_sync: bool,
    #[serde(default)]
    pub p4_confirm_large_sync: bool,
    #[serde(default)]
    pub automatic_updates: bool,
    #[serde(default = "default_p4_sync_file_limit")]
    pub p4_sync_file_limit: u32,
    /// User-added p4 executables. The PATH entry is not stored here.
    #[serde(default)]
    pub extra_p4_paths: Vec<String>,
    /// Default server for a new Perforce workspace.
    #[serde(default)]
    pub p4_port: String,
    /// Default user for a new Perforce workspace.
    #[serde(default)]
    pub p4_user: String,
    /// Empty leaves charset unset. Otherwise a value such as `utf8`.
    #[serde(default)]
    pub p4_charset: String,
    /// Minutes between background refreshes of an open Perforce workspace; 0 turns them off.
    #[serde(default = "default_p4_refresh_minutes")]
    pub p4_refresh_minutes: u32,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AvatarProvider {
    #[default]
    Builtin,
    Github,
    Gitlab,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum GitAvatarProvider {
    #[default]
    Auto,
    Builtin,
    Github,
    Gitlab,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum P4AvatarProvider {
    #[default]
    Builtin,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum P4TreeOrder {
    WorkspaceFirst,
    #[default]
    #[serde(other)]
    DepotFirst,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub enum LanguagePreference {
    #[serde(rename = "en")]
    English,
    #[serde(rename = "zh-CN")]
    SimplifiedChinese,
    #[default]
    #[serde(rename = "system", other)]
    System,
}

fn default_code_font_size() -> u8 {
    13
}

fn code_font_size<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u8, D::Error> {
    Ok(serde_json::Value::deserialize(d)?
        .as_f64()
        .map(|size| size.clamp(11.0, 18.0).round() as u8)
        .unwrap_or_else(default_code_font_size))
}

fn code_font_family<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let value = serde_json::Value::deserialize(d)?;
    let family = value.as_str().unwrap_or_default().trim();
    Ok(
        if family
            .chars()
            .all(|c| c.is_alphanumeric() || " ._-".contains(c))
        {
            family.chars().take(100).collect()
        } else {
            String::new()
        },
    )
}

fn default_p4_sync_file_limit() -> u32 {
    1000
}

fn default_p4_refresh_minutes() -> u32 {
    60
}

fn default_auto_fetch_minutes() -> u32 {
    60
}

fn default_terminal_id() -> String {
    "auto".to_string()
}

fn default_editor_id() -> String {
    "system".to_string()
}

fn default_sidebar_order() -> Vec<String> {
    vec![
        "changes".to_string(),
        "history".to_string(),
        "stash".to_string(),
        "files".to_string(),
    ]
}

fn default_p4_sidebar_order() -> Vec<String> {
    ["pending", "submitted", "shelves", "workspace"]
        .into_iter()
        .map(String::from)
        .collect()
}

impl Default for AppPrefs {
    fn default() -> Self {
        Self {
            code_font_family: String::new(),
            code_font_size: default_code_font_size(),
            language: LanguagePreference::default(),
            http_proxy: crate::network::HttpProxy::default(),
            git_avatar_provider: GitAvatarProvider::default(),
            p4_avatar_provider: P4AvatarProvider::default(),
            terminal_id: default_terminal_id(),
            editor_id: default_editor_id(),
            sidebar_order: default_sidebar_order(),
            p4_sidebar_order: default_p4_sidebar_order(),
            p4_tree_order: P4TreeOrder::default(),
            panel_layouts: PanelLayouts::default(),
            pull_rebase: false,
            changes_tree: false,
            diff_split: false,
            diff_compact: false,
            diff_ignore_whitespace: false,
            auto_fetch_minutes: default_auto_fetch_minutes(),
            fetch_prune: false,
            git_path: String::new(),
            extra_git_paths: Vec::new(),
            p4_path: String::new(),
            p4_merge_tool: String::new(),
            p4_diff_tool: String::new(),
            p4_auto_resolve_after_sync: false,
            p4_confirm_large_sync: false,
            automatic_updates: false,
            p4_sync_file_limit: default_p4_sync_file_limit(),
            extra_p4_paths: Vec::new(),
            p4_port: String::new(),
            p4_user: String::new(),
            p4_charset: String::new(),
            p4_refresh_minutes: default_p4_refresh_minutes(),
        }
    }
}

fn prefs_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|err| {
        crate::error::AppError::msg(format!("Could not resolve app data directory: {err}"))
    })?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join("prefs.json"))
}

pub fn load_prefs(app: &AppHandle) -> AppResult<AppPrefs> {
    let path = prefs_path(app)?;
    load_prefs_file(&path)
}

fn load_prefs_file(path: &Path) -> AppResult<AppPrefs> {
    let data = match fs::read_to_string(path) {
        Ok(data) => data,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(AppPrefs::default())
        }
        Err(error) => return Err(error.into()),
    };
    Ok(serde_json::from_str(&data).unwrap_or_default())
}

pub fn save_prefs(app: &AppHandle, mut prefs: AppPrefs) -> AppResult<AppPrefs> {
    prefs.http_proxy = crate::network::normalize_proxy(prefs.http_proxy)?;
    let path = prefs_path(app)?;
    crate::fsutil::write_atomic(
        &path,
        serde_json::to_string_pretty(&prefs)
            .unwrap_or_else(|_| "{}".into())
            .as_bytes(),
    )?;
    Ok(prefs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updates_require_explicit_opt_in() {
        let legacy: AppPrefs = serde_json::from_str("{}").unwrap();
        assert!(!legacy.automatic_updates);
        assert!(!AppPrefs::default().automatic_updates);
        let enabled: AppPrefs = serde_json::from_str(r#"{"automaticUpdates":true}"#).unwrap();
        assert!(enabled.automatic_updates);
        assert_eq!(
            serde_json::to_value(enabled).unwrap()["automaticUpdates"],
            true
        );
    }

    #[test]
    fn compact_review_preserves_legacy_layout_and_whitespace_preferences() {
        let mut prefs: AppPrefs =
            serde_json::from_str(r#"{"diffSplit":true,"diffIgnoreWhitespace":true}"#).unwrap();
        assert!(!prefs.diff_compact);
        prefs.diff_compact = true;
        let wire = serde_json::to_value(prefs).unwrap();
        assert_eq!(wire["diffCompact"], true);
        let restored: AppPrefs = serde_json::from_value(wire).unwrap();
        assert!(restored.diff_split && restored.diff_compact && restored.diff_ignore_whitespace);
    }

    #[test]
    fn tree_order_defaults_to_depot_and_round_trips_workspace_first() {
        let mut prefs: AppPrefs = serde_json::from_str("{}").unwrap();
        assert_eq!(prefs.p4_tree_order, P4TreeOrder::DepotFirst);
        prefs.p4_tree_order = P4TreeOrder::WorkspaceFirst;
        let wire = serde_json::to_value(prefs).unwrap();
        assert_eq!(wire["p4TreeOrder"], "workspaceFirst");
        let restored: AppPrefs = serde_json::from_value(wire).unwrap();
        assert_eq!(restored.p4_tree_order, P4TreeOrder::WorkspaceFirst);
    }

    #[test]
    fn sidebar_orders_are_saved_independently_and_missing_perforce_order_uses_defaults() {
        let mut prefs: AppPrefs =
            serde_json::from_str(r#"{"sidebarOrder":["files","history","changes","stash"]}"#)
                .unwrap();
        assert_eq!(prefs.p4_sidebar_order, default_p4_sidebar_order());
        prefs.p4_sidebar_order.reverse();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("prefs.json");
        fs::write(&path, serde_json::to_vec(&prefs).unwrap()).unwrap();
        let restored = load_prefs_file(&path).unwrap();
        assert_eq!(
            restored.sidebar_order,
            ["files", "history", "changes", "stash"]
        );
        assert_eq!(restored.p4_sidebar_order, prefs.p4_sidebar_order);
    }

    #[test]
    fn avatar_preferences_are_separate_and_default_to_auto_git_and_builtin_perforce() {
        let prefs: AppPrefs = serde_json::from_str("{}").unwrap();
        assert_eq!(prefs.git_avatar_provider, GitAvatarProvider::Auto);
        assert_eq!(prefs.p4_avatar_provider, P4AvatarProvider::Builtin);
        let prefs: AppPrefs =
            serde_json::from_str(r#"{"gitAvatarProvider":"gitlab","p4AvatarProvider":"builtin"}"#)
                .unwrap();
        assert_eq!(prefs.git_avatar_provider, GitAvatarProvider::Gitlab);
        assert_eq!(prefs.p4_avatar_provider, P4AvatarProvider::Builtin);
        assert!(serde_json::from_str::<AppPrefs>(r#"{"p4AvatarProvider":"github"}"#).is_err());
    }

    #[test]
    fn legacy_analytics_setting_is_discarded() {
        let prefs: AppPrefs =
            serde_json::from_str(r#"{"analyticsEnabled":true,"autoFetchMinutes":15}"#).unwrap();
        assert_eq!(prefs.auto_fetch_minutes, 15);
        assert!(serde_json::to_value(prefs)
            .unwrap()
            .get("analyticsEnabled")
            .is_none());
    }

    #[test]
    fn saved_preferences_distinguish_first_launch_from_corrupt_data() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("prefs.json");
        assert_eq!(
            load_prefs_file(&path).unwrap().auto_fetch_minutes,
            default_auto_fetch_minutes()
        );
        fs::write(&path, r#"{"autoFetchMinutes":15}"#).unwrap();
        assert_eq!(load_prefs_file(&path).unwrap().auto_fetch_minutes, 15);

        for data in ["", "{", "null", r#"{"autoFetchMinutes":"invalid"}"#] {
            fs::write(&path, data).unwrap();
            let recovered = load_prefs_file(&path).unwrap();
            assert_eq!(recovered.auto_fetch_minutes, default_auto_fetch_minutes());
            assert_eq!(recovered.language, LanguagePreference::System);
        }
    }

    #[test]
    fn unreadable_saved_preferences_are_not_treated_as_a_first_launch() {
        let directory = tempfile::tempdir().unwrap();
        assert!(load_prefs_file(directory.path()).is_err());
        let path = directory.path().join("prefs.json");
        fs::write(&path, [0xff, 0xfe]).unwrap();
        assert!(load_prefs_file(&path).is_err());
    }

    #[test]
    fn code_font_preferences() {
        let legacy: AppPrefs = serde_json::from_str("{}").unwrap();
        assert_eq!(legacy.code_font_size, 13);
        assert_eq!(AppPrefs::default().code_font_size, 13);
        assert!(legacy.code_font_family.is_empty());
        for (size, expected) in [
            ("-1", 11),
            ("999", 18),
            ("13.5", 14),
            ("12", 12),
            ("null", 13),
        ] {
            let json = format!(r#"{{"codeFontFamily":" Fira Code ","codeFontSize":{size}}}"#);
            let prefs: AppPrefs = serde_json::from_str(&json).unwrap();
            let saved = serde_json::to_value(prefs).unwrap();
            assert_eq!(saved["codeFontSize"], expected);
            assert_eq!(saved["codeFontFamily"], "Fira Code");
        }
    }

    #[test]
    fn language_defaults_preserve_older_and_unknown_preferences() {
        for text in [
            r#"{"autoFetchMinutes":15}"#,
            r#"{"language":"fr","autoFetchMinutes":15}"#,
        ] {
            let prefs: AppPrefs = serde_json::from_str(text).unwrap();
            assert_eq!(prefs.language, LanguagePreference::System);
            assert_eq!(prefs.auto_fetch_minutes, 15);
        }
        let prefs: AppPrefs = serde_json::from_str(r#"{"language":"zh-CN"}"#).unwrap();
        assert_eq!(prefs.language, LanguagePreference::SimplifiedChinese);
        assert_eq!(serde_json::to_value(prefs).unwrap()["language"], "zh-CN");
    }

    #[test]
    fn p4_panel_layouts_round_trip_and_default_when_omitted() {
        let omitted: AppPrefs = serde_json::from_str(r#"{"panelLayouts":{}}"#).unwrap();
        assert!(omitted.panel_layouts.p4_files.is_empty());
        assert!(omitted.panel_layouts.p4_submitted.is_empty());
        assert!(omitted.panel_layouts.p4_submitted_details.is_empty());
        assert!(omitted.panel_layouts.p4_file_history.is_empty());
        assert!(omitted.panel_layouts.p4_pending.is_empty());
        assert!(omitted.panel_layouts.p4_shelves.is_empty());

        let mut layouts = PanelLayouts::default();
        layouts.p4_files.insert("p4-tree".into(), 25.0);
        layouts
            .p4_submitted
            .insert("p4-submitted-list".into(), 45.0);
        layouts
            .p4_submitted_details
            .insert("p4-submitted-files".into(), 30.0);
        layouts
            .p4_file_history
            .insert("p4-file-history".into(), 50.0);
        layouts.p4_pending.insert("p4-pending-tree".into(), 40.0);
        layouts.p4_shelves.insert("p4-shelves-list".into(), 38.0);

        let raw = serde_json::to_string(&layouts).unwrap();
        let wire: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(wire["p4Files"]["p4-tree"], 25.0);
        assert_eq!(wire["p4Submitted"]["p4-submitted-list"], 45.0);
        assert_eq!(wire["p4SubmittedDetails"]["p4-submitted-files"], 30.0);
        assert_eq!(wire["p4FileHistory"]["p4-file-history"], 50.0);
        assert_eq!(wire["p4Pending"]["p4-pending-tree"], 40.0);
        assert_eq!(wire["p4Shelves"]["p4-shelves-list"], 38.0);

        let restored: PanelLayouts = serde_json::from_str(&raw).unwrap();
        assert_eq!(restored.p4_files.get("p4-tree"), Some(&25.0));
        assert_eq!(restored.p4_shelves.get("p4-shelves-list"), Some(&38.0));
    }
}
