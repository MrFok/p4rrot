use crate::{
    activity::ReadCancellation, blocking, desktop_command_enabled, diff::FileDiff, p4,
    prefs::LanguagePreference,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use tauri::{AppHandle, State, WebviewWindow, WebviewWindowBuilder};

const PREFIX: &str = "file-view-";
const MAX_SNAPSHOT_LINES: usize = 4_000;
const MAX_SNAPSHOT_BYTES: usize = 16 * 1024 * 1024;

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
    History {
        path: String,
    },
    Opened {
        path: String,
    },
    Revision {
        path: String,
        revision: String,
    },
    Shelf {
        path: String,
        change_id: String,
    },
    Pinned {
        path: String,
        captions: Option<[String; 2]>,
    },
}

#[derive(Deserialize)]
pub struct Snapshot {
    client: String,
    diff: FileDiff,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayOptions {
    language: LanguagePreference,
    code_font_family: String,
    code_font_size: u8,
    diff_split: bool,
    #[serde(default)]
    diff_compact: bool,
    diff_ignore_whitespace: bool,
}

enum Source {
    Perforce(p4::P4Connection),
    Pinned(Snapshot),
}

struct Request {
    source: Source,
    target: Target,
    display: DisplayOptions,
    reads: ReadCancellation,
}

#[derive(Default)]
pub struct FileWindows(Mutex<HashMap<String, Arc<Request>>>);

impl FileWindows {
    pub fn remove(&self, label: &str) {
        let mut windows = self.0.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(request) = windows.remove(label) {
            request.reads.cancel();
        }
    }
}

#[tauri::command]
pub async fn p4_open_file_window(
    app: AppHandle,
    windows: State<'_, FileWindows>,
    connection: Option<p4::P4Connection>,
    snapshot: Option<Snapshot>,
    target: Target,
    display: DisplayOptions,
) -> Result<(), &'static str> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let label = format!("{PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let error = "Cannot open file view";
    let request = Request::new(target, display, connection, snapshot)?;
    let maximized = matches!(request.source, Source::Pinned(_));
    windows
        .0
        .lock()
        .map_err(|_| error)?
        .insert(label.clone(), Arc::new(request));
    let result = WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::default())
        .title("p4rrot")
        .inner_size(1000., 720.)
        .min_inner_size(600., 360.)
        .maximized(maximized)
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
    fn new(
        target: Target,
        display: DisplayOptions,
        connection: Option<p4::P4Connection>,
        snapshot: Option<Snapshot>,
    ) -> Result<Self, &'static str> {
        let source = match (&target, snapshot, connection) {
            (Target::Pinned { path, .. }, Some(snapshot), None) => {
                let lines = &snapshot.diff.lines;
                if snapshot.diff.path != *path
                    || lines.len() > MAX_SNAPSHOT_LINES
                    || lines.iter().map(|line| line.content.len()).sum::<usize>()
                        > MAX_SNAPSHOT_BYTES
                {
                    return Err("Invalid pinned diff");
                }
                Source::Pinned(snapshot)
            }
            (Target::Pinned { .. }, _, _) => return Err("Invalid pinned diff"),
            (_, None, Some(connection)) => Source::Perforce(connection),
            _ => return Err("Invalid file view"),
        };
        Ok(Self {
            source,
            target,
            display,
            reads: ReadCancellation::default(),
        })
    }

    fn read(&self) -> crate::AppResult<Document> {
        let (client, content) = match &self.source {
            Source::Pinned(snapshot) => (
                &snapshot.client,
                Content::Diff {
                    diff: p4::P4OpenedDiff::File(snapshot.diff.clone()),
                },
            ),
            Source::Perforce(connection) => (
                &connection.client,
                self.reads.run(|| self.read_source(connection))?,
            ),
        };
        Ok(Document {
            client: client.clone(),
            target: self.target.clone(),
            display: self.display.clone(),
            content,
        })
    }

    fn read_source(&self, connection: &p4::P4Connection) -> crate::AppResult<Content> {
        let ignore = self.display.diff_ignore_whitespace;
        Ok(match &self.target {
            Target::History { path } => Content::History {
                page: p4::filelog(connection, path, None)?,
            },
            Target::Opened { path } => Content::Diff {
                diff: p4::opened_diff(connection, path, ignore)?,
            },
            Target::Revision { path, revision } => Content::Diff {
                diff: p4::P4OpenedDiff::File(p4::revision_diff(
                    connection, path, revision, ignore,
                )?),
            },
            Target::Shelf { path, change_id } => Content::Diff {
                diff: p4::shelf_diff(connection, path, change_id, ignore)?,
            },
            Target::Pinned { .. } => return Err(crate::AppError::msg("Missing pinned diff")),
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
fn removing_one_window_cancels_its_running_and_queued_reads_only() {
    use crate::activity;
    use serde_json::{from_value, json};

    let windows = FileWindows::default();
    let connection: p4::P4Connection = from_value(json!({
        "root": "/work", "port": "server", "user": "sample", "client": "fixture",
        "charset": "", "stream": null, "server": ""
    }))
    .unwrap();
    let display: DisplayOptions = from_value(json!({
        "language": "en", "codeFontFamily": "", "codeFontSize": 13,
        "diffSplit": true, "diffIgnoreWhitespace": false
    }))
    .unwrap();
    let open = |label: &str| {
        let target = Target::History {
            path: "//depot/...".into(),
        };
        let request = Arc::new(
            Request::new(target, display.clone(), Some(connection.clone()), None).unwrap(),
        );
        windows
            .0
            .lock()
            .unwrap()
            .insert(label.into(), request.clone());
        request
    };
    let first = open("file-view-first");
    let second = open("file-view-second");
    activity::with_cancel(Some("independent-operation"), || {
        let running = first.reads.run(|| {
            second.reads.run(|| {
                windows.remove("file-view-first");
                activity::check_cancelled()
            })?;
            activity::check_cancelled()
        });
        assert!(running.unwrap_err().is_cancelled());
        assert!(matches!(first.read(), Err(crate::AppError::Cancelled)));
        assert!(matches!(second.read(), Err(crate::AppError::Message(_))));
        activity::check_cancelled()
    })
    .unwrap();
}

#[test]
fn pinned_diff_round_trips_the_displayed_order_without_a_connection() {
    use serde_json::{from_value, json, to_value};

    let target = json!({
        "kind": "pinned", "path": "a.txt", "captions": ["Workspace file", "#7"]
    });
    let display = json!({
        "language": "en", "codeFontFamily": "", "codeFontSize": 13,
        "diffSplit": true, "diffCompact": false, "diffIgnoreWhitespace": true
    });
    let diff = json!({
        "path": "a.txt", "oldPath": null, "binary": false, "truncated": true,
        "lines": [
            { "kind": "delete", "content": "workspace", "oldLineno": 1, "newLineno": null },
            { "kind": "add", "content": "revision", "oldLineno": null, "newLineno": 1 }
        ]
    });
    let request = Request::new(
        from_value(target.clone()).unwrap(),
        from_value(display.clone()).unwrap(),
        None,
        Some(from_value(json!({ "client": "fixture", "diff": diff })).unwrap()),
    )
    .unwrap();
    let document = to_value(request.read().unwrap()).unwrap();
    assert_eq!(document["target"], target);
    assert_eq!(document["display"], display);
    assert_eq!(document["content"]["diff"], diff);
    assert_eq!(document["client"], "fixture");
    assert_eq!(to_value(request.read().unwrap()).unwrap(), document);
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
