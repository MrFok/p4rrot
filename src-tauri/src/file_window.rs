use crate::{blocking, desktop_command_enabled, p4, prefs::LanguagePreference};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use tauri::{AppHandle, State, WebviewWindow, WebviewWindowBuilder};

const PREFIX: &str = "file-view-";

pub fn allowed(label: &str, command: &str) -> bool {
    if label == "main" {
        return desktop_command_enabled(command);
    }
    label.starts_with(PREFIX) && matches!(command, "read_file_window" | "sync_window_chrome")
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Target {
    History { path: String },
    Opened { path: String },
    Revision { path: String, revision: String },
    Shelf { path: String, change_id: String },
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayOptions {
    language: LanguagePreference,
    code_font_family: String,
    code_font_size: u8,
    diff_split: bool,
    diff_ignore_whitespace: bool,
}

#[derive(Clone)]
struct Request {
    connection: p4::P4Connection,
    target: Target,
    display: DisplayOptions,
}

#[derive(Default)]
pub struct FileWindows(Mutex<HashMap<String, Request>>);

impl FileWindows {
    pub fn remove(&self, label: &str) {
        if let Ok(mut windows) = self.0.lock() {
            windows.remove(label);
        }
    }
}

#[tauri::command]
pub async fn p4_open_file_window(
    app: AppHandle,
    windows: State<'_, FileWindows>,
    connection: p4::P4Connection,
    target: Target,
    display: DisplayOptions,
) -> Result<(), &'static str> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let label = format!("{PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let error = "Cannot open file view";
    windows.0.lock().map_err(|_| error)?.insert(
        label.clone(),
        Request {
            connection,
            target,
            display,
        },
    );
    let result = WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::default())
        .title("p4rrot")
        .inner_size(1000., 720.)
        .min_inner_size(600., 360.)
        .build();
    match result {
        Ok(window) => {
            crate::silence_browser_shortcuts(&window);
            Ok(())
        }
        Err(_) => {
            windows.remove(&label);
            Err(error)
        }
    }
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Content {
    History { page: p4::P4RevisionPage },
    Diff { diff: p4::P4OpenedDiff },
}

#[derive(Serialize)]
pub struct Document {
    client: String,
    target: Target,
    display: DisplayOptions,
    content: Content,
}

impl Request {
    fn read(self) -> crate::AppResult<Document> {
        let Self {
            connection,
            target,
            display,
        } = self;
        let ignore = display.diff_ignore_whitespace;
        let content = match &target {
            Target::History { path } => Content::History {
                page: p4::filelog(&connection, path, None)?,
            },
            Target::Opened { path } => Content::Diff {
                diff: p4::opened_diff(&connection, path, ignore)?,
            },
            Target::Revision { path, revision } => Content::Diff {
                diff: p4::P4OpenedDiff::File(p4::revision_diff(
                    &connection,
                    path,
                    revision,
                    ignore,
                )?),
            },
            Target::Shelf { path, change_id } => Content::Diff {
                diff: p4::P4OpenedDiff::File(p4::shelf_diff(&connection, path, change_id, ignore)?),
            },
        };
        Ok(Document {
            client: connection.client,
            target,
            display,
            content,
        })
    }
}

#[tauri::command]
pub async fn read_file_window(
    window: WebviewWindow,
    windows: State<'_, FileWindows>,
) -> Result<Document, &'static str> {
    let error = "Cannot read file view";
    let request = windows
        .0
        .lock()
        .map_err(|_| error)?
        .get(window.label())
        .cloned()
        .ok_or(error)?;
    blocking(move || request.read()).await.map_err(|_| error)
}

#[test]
fn only_main_can_choose_a_file_or_modify_a_workspace() {
    assert!(allowed("main", "p4_open_file_window"));
    assert!(!allowed("main", "read_file_window"));
    assert!(allowed("file-view-1", "read_file_window"));
    assert!(!allowed("other", "read_file_window"));
    for command in [
        "p4_open_file_window",
        "p4_filelog",
        "p4_submit",
        "save_session",
        "get_prefs",
        "open_in_editor",
    ] {
        assert!(!allowed("file-view-1", command));
    }
}
