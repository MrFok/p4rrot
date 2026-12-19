use super::history::{exact_depot, read_version, version, P4FileVersion, TEXT_LIMIT};
use super::workspace::{env_for, P4Connection};
use crate::diff::MAX_IMAGE_BYTES;
use crate::error::{AppError, AppResult};
use crate::file_tools::{preview_fingerprint, FilePair};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ShelfComparison {
    pub(super) action: String,
    pub(super) workspace_missing: bool,
    pub(super) binary: bool,
    pub(super) shelf: Option<String>,
    pub(super) workspace: Option<String>,
    pub(super) fingerprint: String,
}

struct Snapshot {
    pair: FilePair,
    action: String,
    binary: bool,
    fingerprint: String,
}

fn snapshot(
    connection: &P4Connection,
    path: &str,
    change_id: &str,
    limit: usize,
) -> AppResult<Snapshot> {
    exact_depot(path)?;
    let detail = super::shelves::shelf_detail(connection, change_id)?;
    let file = detail
        .files
        .into_iter()
        .find(|file| file.depot_path == path)
        .ok_or_else(|| AppError::msg("Choose a file from this shelf."))?;
    let limit = limit.min(if file.binary {
        MAX_IMAGE_BYTES
    } else {
        TEXT_LIMIT
    });
    let oversized = || AppError::msg("The selected file is too large to compare.");
    let before = if matches!(file.action.as_str(), "delete" | "move/delete") {
        None
    } else {
        let spec = format!("{path}@={}", detail.id);
        let cancel = crate::activity::current_cancel()
            .map(|(_, flag)| flag)
            .unwrap_or_default();
        Some(
            super::cli::private_review_read(
                &env_for(connection),
                &["print", "-q", &spec],
                limit,
                &cancel,
            )
            .map_err(|reason| match reason {
                "oversized" => oversized(),
                "timeout" if cancel.load(std::sync::atomic::Ordering::Relaxed) => {
                    AppError::Cancelled
                }
                "timeout" => AppError::msg("Reading the shelf timed out. Retry the comparison."),
                _ => AppError::msg("Could not read the shelved file. Refresh the comparison."),
            })?,
        )
    };
    let local = version(connection, path, &P4FileVersion::Workspace)?;
    if local.depot != path {
        return Err(AppError::msg(
            "The workspace mapping does not match the shelf.",
        ));
    }
    let after = if local.absent {
        None
    } else {
        let (bytes, truncated) = read_version(connection, &local, limit)?;
        if truncated {
            return Err(oversized());
        }
        Some(bytes)
    };
    let identity = serde_json::to_vec(&(
        connection,
        path,
        &detail.id,
        &file.action,
        &file.rev,
        file.binary,
        &local.local,
        before.is_some(),
        after.is_some(),
    ))
    .map_err(|_| AppError::msg("Cannot verify the selected files."))?;
    let bytes = preview_fingerprint(
        before.as_deref().unwrap_or_default(),
        after.as_deref().unwrap_or_default(),
    );
    Ok(Snapshot {
        pair: FilePair {
            path: path.into(),
            before,
            after,
            working_path: local.local,
        },
        action: file.action,
        binary: file.binary,
        fingerprint: preview_fingerprint(&identity, bytes.as_bytes()),
    })
}

impl Snapshot {
    fn preview(self) -> ShelfComparison {
        let FilePair { before, after, .. } = self.pair;
        let mut preview = ShelfComparison {
            action: self.action,
            workspace_missing: after.is_none(),
            binary: true,
            shelf: None,
            workspace: None,
            fingerprint: self.fingerprint,
        };
        if self.binary || before.iter().chain(&after).any(|bytes| bytes.contains(&0)) {
            return preview;
        }
        if let (Ok(shelf), Ok(workspace)) = (
            before.map(String::from_utf8).transpose(),
            after.map(String::from_utf8).transpose(),
        ) {
            preview.binary = false;
            preview.shelf = shelf;
            preview.workspace = workspace;
        }
        preview
    }

    fn verified_pair(mut self, swapped: bool, expected: &str) -> AppResult<FilePair> {
        if self.fingerprint != expected {
            return Err(AppError::StaleReview(
                "The shelf or workspace file changed. Refresh the comparison.",
            ));
        }
        if self.pair.before.is_none() && self.pair.after.is_none() {
            return Err(AppError::msg("Neither file is available to compare."));
        }
        if swapped {
            std::mem::swap(&mut self.pair.before, &mut self.pair.after);
            self.pair.working_path = None;
        }
        Ok(self.pair)
    }
}

pub(super) fn preview(
    connection: &P4Connection,
    path: &str,
    change_id: &str,
) -> AppResult<ShelfComparison> {
    snapshot(connection, path, change_id, MAX_IMAGE_BYTES).map(Snapshot::preview)
}

pub(super) fn verified_pair(
    connection: &P4Connection,
    path: &str,
    change_id: &str,
    swapped: bool,
    expected: &str,
    limit: usize,
) -> AppResult<FilePair> {
    snapshot(connection, path, change_id, limit)?.verified_pair(swapped, expected)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(before: Option<&[u8]>, after: Option<&[u8]>, binary: bool) -> Snapshot {
        Snapshot {
            pair: FilePair {
                path: "//depot/file".into(),
                before: before.map(Vec::from),
                after: after.map(Vec::from),
                working_path: Some("file".into()),
            },
            action: if before.is_none() { "delete" } else { "edit" }.into(),
            binary,
            fingerprint: "reviewed".into(),
        }
    }

    #[test]
    fn absent_sides_stay_distinct_from_empty_files() {
        let deletion = pair(None, Some(b""), false).preview();
        assert_eq!(deletion.shelf, None);
        assert_eq!(deletion.workspace.as_deref(), Some(""));
        assert!(!deletion.workspace_missing);
        let missing = pair(Some(b"saved"), None, false).preview();
        assert!(missing.workspace_missing);
        assert_eq!(missing.workspace, None);
        let swapped = pair(Some(b"saved"), None, false)
            .verified_pair(true, "reviewed")
            .unwrap();
        assert_eq!(swapped.before, None);
        assert_eq!(swapped.after.unwrap(), b"saved");
        assert!(swapped.working_path.is_none());
        assert!(pair(None, None, false)
            .verified_pair(false, "reviewed")
            .is_err());
    }

    #[test]
    fn binary_pairs_never_expose_text_or_replace_invalid_bytes() {
        for (bytes, declared) in [
            (b"plain".as_slice(), true),
            (b"a\0b", false),
            (b"\xff", false),
        ] {
            let source = || pair(Some(b"shelf"), Some(bytes), declared);
            let preview = source().preview();
            assert!(preview.binary);
            assert_eq!(preview.shelf, None);
            assert_eq!(preview.workspace, None);
            let swapped = source().verified_pair(true, &preview.fingerprint).unwrap();
            assert_eq!(swapped.before.unwrap(), bytes);
            assert_eq!(swapped.after.unwrap(), b"shelf");
            assert!(matches!(
                source().verified_pair(false, "stale"),
                Err(AppError::StaleReview(_))
            ));
        }
    }
}
