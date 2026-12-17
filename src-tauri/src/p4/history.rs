//! Explicit file versions shared by text, image and workspace comparisons.

use super::cli;
use super::parse::{file_type_is_binary, parse_ztag, valid_depot_path};
use super::review::run;
use super::workspace::{
    content_file_diff, env_for, workspace_directory_path, workspace_file_spec, P4Connection,
};
use crate::diff::FileDiff;
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const TEXT_LIMIT: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum P4FileVersion {
    Revision {
        depot_path: String,
        revision: String,
    },
    Workspace,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct P4CompareRequest {
    pub path: String,
    pub base: P4FileVersion,
    pub head: P4FileVersion,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum P4Comparison {
    Diff {
        diff: FileDiff,
    },
    Text {
        path: String,
        before: String,
        after: String,
        fingerprint: String,
    },
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct P4BlameLine {
    pub line: usize,
    pub change: String,
    pub user: String,
    pub time: String,
    pub content: String,
}

pub fn annotate(
    connection: &P4Connection,
    depot_path: &str,
    revision: &str,
) -> AppResult<Vec<P4BlameLine>> {
    let source = version(
        connection,
        depot_path,
        &P4FileVersion::Revision {
            depot_path: depot_path.to_string(),
            revision: revision.to_string(),
        },
    )?;
    if source.absent || source.binary {
        return Err(AppError::msg(
            "Select a live text revision for line history.",
        ));
    }
    let (bytes, truncated) = read_version(connection, &source, TEXT_LIMIT)?;
    if truncated || bytes.split(|byte| *byte == b'\n').count() > 20_000 {
        return Err(AppError::msg(
            "Line history is limited to 2 MiB and 20000 lines.",
        ));
    }
    if bytes.contains(&0) || std::str::from_utf8(&bytes).is_err() {
        return Err(AppError::msg(
            "Select a live text revision for line history.",
        ));
    }
    let output = run(
        connection,
        &[
            "-ztag",
            "annotate",
            "-i",
            "-u",
            source.spec.as_deref().unwrap(),
        ],
    )?;
    parse_annotations(&output)
}

fn parse_annotations(output: &str) -> AppResult<Vec<P4BlameLine>> {
    let mut lines = Vec::new();
    let (mut change, mut user, mut time) = (String::new(), String::new(), String::new());
    for raw in output.lines() {
        let Some(tag) = raw.strip_prefix("... ") else {
            continue;
        };
        let (key, value) = tag.split_once(' ').unwrap_or((tag, ""));
        match key {
            "upper" => {
                change.clear();
                user.clear();
                time.clear();
            }
            "lower" => change = value.to_string(),
            "user" => user = value.to_string(),
            "time" => time = value.to_string(),
            "data" => {
                if change.is_empty()
                    || !change.bytes().all(|byte| byte.is_ascii_digit())
                    || user.is_empty()
                {
                    return Err(AppError::msg("Perforce returned incomplete line history."));
                }
                lines.push(P4BlameLine {
                    line: lines.len() + 1,
                    change: change.clone(),
                    user: user.clone(),
                    time: time.clone(),
                    content: value.to_string(),
                });
            }
            _ => {}
        }
    }
    Ok(lines)
}

pub(super) struct Version {
    pub depot: String,
    pub spec: Option<String>,
    pub local: Option<PathBuf>,
    pub absent: bool,
    pub binary: bool,
    pub size: Option<u64>,
}

pub(super) fn exact_depot(path: &str) -> AppResult<()> {
    if !path.starts_with("//")
        || !valid_depot_path(path)
        || path.contains(['*', '#', '@'])
        || path.contains("...")
    {
        return Err(AppError::msg(
            "Choose one depot file without wildcards or revision suffixes.",
        ));
    }
    Ok(())
}

pub(super) fn revision_number(value: &str) -> AppResult<u64> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(AppError::msg("Enter a non-negative file revision."));
    }
    value
        .parse()
        .map_err(|_| AppError::msg("Enter a non-negative file revision."))
}

fn field(record: &super::parse::ZtagRecord, key: &str) -> String {
    record.get(key).cloned().unwrap_or_default()
}

pub(super) fn mapped_local(connection: &P4Connection, path: &str) -> AppResult<(String, PathBuf)> {
    let input = workspace_file_spec(&connection.root, path);
    let output = run(connection, &["-ztag", "where", &input])?;
    let records = parse_ztag(&output)
        .into_iter()
        .filter(|record| !record.contains_key("unmap"))
        .collect::<Vec<_>>();
    if records.len() != 1 {
        return Err(AppError::msg(
            "Choose a file mapped once by this workspace view.",
        ));
    }
    let depot = field(&records[0], "depotFile");
    exact_depot(&depot)?;
    let local = PathBuf::from(field(&records[0], "path"));
    if !local.is_absolute() {
        return Err(AppError::msg("That path is not in this workspace."));
    }
    let parent = local
        .parent()
        .and_then(|parent| parent.ancestors().find(|path| path.exists()))
        .ok_or_else(|| AppError::msg("That path is not in this workspace."))?;
    workspace_directory_path(Path::new(&connection.root), parent.to_path_buf())?;
    Ok((depot, local))
}

pub(super) fn version(
    connection: &P4Connection,
    path: &str,
    version: &P4FileVersion,
) -> AppResult<Version> {
    match version {
        P4FileVersion::Revision {
            depot_path,
            revision,
        } => {
            exact_depot(depot_path)?;
            let number = revision_number(revision)?;
            if number == 0 {
                return Ok(Version {
                    depot: depot_path.clone(),
                    spec: None,
                    local: None,
                    absent: true,
                    binary: false,
                    size: Some(0),
                });
            }
            let spec = format!("{depot_path}#{number}");
            let output = run(connection, &["-ztag", "files", &spec])?;
            let record = parse_ztag(&output)
                .into_iter()
                .next()
                .ok_or_else(|| AppError::msg("The selected file revision is unavailable."))?;
            Ok(Version {
                depot: depot_path.clone(),
                spec: Some(spec),
                local: None,
                absent: matches!(
                    field(&record, "action").as_str(),
                    "delete" | "move/delete" | "purge"
                ),
                binary: file_type_is_binary(&field(&record, "type")),
                size: None,
            })
        }
        P4FileVersion::Workspace => {
            let (depot, local) = mapped_local(connection, path)?;
            match fs::symlink_metadata(&local) {
                Ok(metadata) if metadata.is_file() => Ok(Version {
                    depot,
                    local: Some(local),
                    spec: None,
                    absent: false,
                    binary: false,
                    size: Some(metadata.len()),
                }),
                Ok(_) => Err(AppError::msg("Choose a regular workspace file.")),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Version {
                    depot,
                    local: Some(local),
                    spec: None,
                    absent: true,
                    binary: false,
                    size: Some(0),
                }),
                Err(error) => Err(error.into()),
            }
        }
    }
}

pub(super) fn read_version(
    connection: &P4Connection,
    version: &Version,
    limit: usize,
) -> AppResult<(Vec<u8>, bool)> {
    if version.absent {
        return Ok((Vec::new(), false));
    }
    if let Some(local) = &version.local {
        let mut bytes = Vec::new();
        fs::File::open(local)?
            .take((limit + 1) as u64)
            .read_to_end(&mut bytes)?;
        let truncated = bytes.len() > limit;
        bytes.truncate(limit);
        return Ok((bytes, truncated));
    }
    cli::read_file_prefix(
        &env_for(connection),
        version
            .spec
            .as_deref()
            .ok_or_else(|| AppError::msg("The selected file revision is unavailable."))?,
        limit,
    )
}

fn empty_diff(path: &str, binary: bool) -> FileDiff {
    FileDiff {
        path: path.to_string(),
        old_path: None,
        binary,
        truncated: false,
        lines: Vec::new(),
    }
}

pub fn compare_files(
    connection: &P4Connection,
    request: &P4CompareRequest,
    ignore_whitespace: bool,
) -> AppResult<P4Comparison> {
    let base = version(connection, &request.path, &request.base)?;
    let head = version(connection, &request.path, &request.head)?;
    let path = if head.depot.is_empty() {
        &base.depot
    } else {
        &head.depot
    };
    if base.binary || head.binary {
        return Ok(P4Comparison::Diff {
            diff: empty_diff(path, true),
        });
    }
    if base.absent || head.absent {
        let workspace = base.local.is_some() || head.local.is_some();
        if base.absent && head.absent && !workspace {
            return Ok(P4Comparison::Diff {
                diff: empty_diff(path, false),
            });
        }
        let side = if base.absent { &head } else { &base };
        let (bytes, truncated) = read_version(connection, side, TEXT_LIMIT)?;
        if workspace && !truncated {
            return Ok(if head.absent {
                workspace_comparison(path, bytes, Vec::new())
            } else {
                workspace_comparison(path, Vec::new(), bytes)
            });
        }
        return Ok(P4Comparison::Diff {
            diff: content_file_diff(path, &bytes, truncated, false, head.absent),
        });
    }
    if let (Some(before), Some(after)) = (&base.spec, &head.spec) {
        let diff = cli::preview_diff(
            &env_for(connection),
            &["diff2", cli::unified_diff(ignore_whitespace), before, after],
            path,
        )?;
        return Ok(P4Comparison::Diff { diff });
    }
    if base.size.is_some_and(|size| size > TEXT_LIMIT as u64)
        || head.size.is_some_and(|size| size > TEXT_LIMIT as u64)
    {
        return Err(AppError::msg(
            "Workspace text comparison is limited to 2 MiB per file.",
        ));
    }
    let (before, before_truncated) = read_version(connection, &base, TEXT_LIMIT)?;
    let (after, after_truncated) = read_version(connection, &head, TEXT_LIMIT)?;
    if before_truncated || after_truncated {
        return Err(AppError::msg(
            "Workspace text comparison is limited to 2 MiB per file.",
        ));
    }
    Ok(workspace_comparison(path, before, after))
}

fn workspace_comparison(path: &str, before: Vec<u8>, after: Vec<u8>) -> P4Comparison {
    let text = |bytes: Vec<u8>| String::from_utf8(bytes).ok().filter(|s| !s.contains('\0'));
    let (Some(before), Some(after)) = (text(before), text(after)) else {
        return P4Comparison::Diff {
            diff: empty_diff(path, true),
        };
    };
    P4Comparison::Text {
        path: path.to_owned(),
        fingerprint: crate::file_tools::preview_fingerprint(before.as_bytes(), after.as_bytes()),
        before,
        after,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_preview_binds_the_external_pair_even_when_one_side_is_missing() {
        use crate::file_tools::FilePair;
        for before in [None, Some(b"original\n".to_vec())] {
            let mut pair = FilePair {
                path: "//depot/file".into(),
                before,
                after: Some(b"edited\r\n".to_vec()),
                working_path: None,
            };
            let result = workspace_comparison(
                &pair.path,
                pair.before.clone().unwrap_or_default(),
                pair.after.clone().unwrap(),
            );
            let wire = serde_json::to_value(result).unwrap();
            let fingerprint = wire["fingerprint"].as_str().unwrap();
            pair.verify_preview(fingerprint).unwrap();
            pair.after = Some(b"edited\n".to_vec());
            assert!(pair.verify_preview(fingerprint).is_err());
        }
    }

    #[test]
    fn one_sided_previews_mark_only_real_missing_newlines() {
        for deleted in [false, true] {
            let preview = |bytes: &[u8], truncated| {
                content_file_diff("//depot/file", bytes, truncated, false, deleted)
            };
            let diff = preview(b"x", false);
            assert_eq!(diff.lines[1].kind, if deleted { "delete" } else { "add" });
            assert_eq!(diff.lines[2].kind, "meta");
            assert_eq!(diff.lines[2].old_lineno, None);
            assert_eq!(diff.lines[2].new_lineno, None);
            assert_eq!(preview(b"x\n", false).lines.len(), 2);
            assert_eq!(preview(b"x", true).lines.len(), 2);
            assert_eq!(preview(b"", false).lines.len(), 1);
            assert!(preview(b"\xff", false).binary);
            assert!(preview(b"\0", false).binary);
        }
    }

    #[test]
    fn revision_selectors_are_explicit_and_reject_command_or_revision_injection() {
        assert_eq!(revision_number("0").unwrap(), 0);
        assert_eq!(revision_number("42").unwrap(), 42);
        for value in ["-1", "head", "1,9", "1@42", "", " 2"] {
            assert!(revision_number(value).is_err());
        }
        assert!(exact_depot("//depot/file%23%40.txt").is_ok());
        for path in [
            "//depot/...",
            "//depot/*.txt",
            "//depot/file#1",
            "//depot/file@42",
            "relative.txt",
        ] {
            assert!(exact_depot(path).is_err());
        }
    }
}

#[cfg(test)]
mod annotation_tests {
    #[test]
    fn annotations_keep_source_whitespace_and_skip_file_metadata() {
        let output = "... depotFile //depot/file\n... time 100\n\n... upper 9\n... lower 3\n... user alice\n... time 2026/01/01 10:00:00\n... data   indented \n\n... upper 9\n... lower 8\n... user bob\n... time 2026/01/02 10:00:00\n... data \n";
        let lines = super::parse_annotations(output).unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].change, "3");
        assert_eq!(lines[0].content, "  indented ");
        assert_eq!(lines[1].content, "");
        assert_eq!(lines[1].line, 2);
        assert_eq!(lines[1].user, "bob");
        assert!(super::parse_annotations("... data missing metadata").is_err());
    }
}
