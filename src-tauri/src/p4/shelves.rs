//! Server-wide shelf discovery and restoration into a workspace.

mod restore;
use super::parse::{indexed_groups, parse_ztag, ZtagRecord};
use super::review::{allow_empty, number, run};
use super::workspace::{
    annotate_pending, change_from_record, files_from_groups, P4ChangePage, P4Changelist,
    P4Connection,
};
use crate::error::{AppError, AppResult};
pub use restore::{preview_unshelve, restore_shelf, P4UnshelveRequest};
use sha2::{Digest, Sha256};

pub fn list_shelves(
    connection: &P4Connection,
    user: &str,
    client: &str,
    before: Option<u64>,
) -> AppResult<P4ChangePage> {
    list_shelves_with(user, client, before, &mut |args| run(connection, args))
}

fn list_shelves_with(
    user: &str,
    client: &str,
    before: Option<u64>,
    run: &mut impl FnMut(&[&str]) -> AppResult<String>,
) -> AppResult<P4ChangePage> {
    let mut limit = 51usize;
    if [user, client]
        .iter()
        .any(|value| value.starts_with('-') || value.chars().any(char::is_whitespace))
    {
        return Err(AppError::msg("Choose a Perforce user or workspace name."));
    }
    if before.is_some_and(|id| id <= 1) {
        return Ok(P4ChangePage {
            changes: Vec::new(),
            has_more: false,
            scanned_through: None,
        });
    }
    loop {
        let count = limit.to_string();
        let mut args = vec!["-ztag", "changes", "-s", "shelved", "-L", "-m", &count];
        if !user.trim().is_empty() {
            args.extend(["-u", user.trim()]);
        }
        if !client.trim().is_empty() {
            args.extend(["-c", client.trim()]);
        }
        // File revision ranges only select submitted changes. Shelf pagination
        // scans metadata and filters by the changelist id instead.
        let output = allow_empty(run(&args))?;
        let records = parse_ztag(&output);
        let rows = records
            .iter()
            .filter(|record| record.contains_key("change"))
            .collect::<Vec<_>>();
        let mut changes = rows
            .iter()
            .map(|record| change_from_record(record, Vec::new(), true))
            .filter(|change| {
                before.is_none_or(|id| change.id.parse::<u64>().is_ok_and(|change| change < id))
            })
            .collect::<Vec<_>>();
        if changes.len() > 50 || rows.len() < limit {
            let has_more = changes.len() > 50;
            changes.truncate(50);
            let scanned_through = changes.last().and_then(|change| change.id.parse().ok());
            return Ok(P4ChangePage {
                changes,
                has_more,
                scanned_through,
            });
        }
        limit = limit
            .checked_mul(2)
            .filter(|limit| *limit <= 100_000)
            .ok_or_else(|| {
                AppError::msg("Too many shelves. Filter by user or workspace, or open a changelist by number.")
            })?;
    }
}

fn shelf_record(connection: &P4Connection, change: &str) -> AppResult<(String, P4Changelist)> {
    let id = number(change)?;
    let output = run(connection, &["-Mj", "-ztag", "describe", "-S", "-s", &id])?;
    let record: ZtagRecord = serde_json::from_str(&output)
        .map_err(|_| AppError::msg("Cannot read the shelved changelist."))?;
    if record.get("change") != Some(&id) || !record.contains_key("shelved") {
        return Err(AppError::msg("This changelist has no shelf."));
    }
    let groups = indexed_groups(&record);
    let files = files_from_groups(connection, &groups, true);
    if files.is_empty() && !record.contains_key("stream") {
        return Err(AppError::msg("This changelist has no shelved files."));
    }
    let mut detail = change_from_record(&record, files, true);
    detail.shelf_fingerprint = shelf_fingerprint(connection, &record, &groups, &detail);
    Ok((output, detail))
}

fn shelf_fingerprint(
    connection: &P4Connection,
    record: &ZtagRecord,
    groups: &[ZtagRecord],
    detail: &P4Changelist,
) -> Option<String> {
    let digest = |value: &String| {
        value.len() == 32
            && value.bytes().all(|byte| byte.is_ascii_hexdigit())
            && value.bytes().any(|byte| byte != b'0')
    };
    let file_count = record
        .keys()
        .filter(|key| key.starts_with("depotFile"))
        .count();
    if detail.status != "pending"
        || detail.user != connection.user
        || detail.client != connection.client
        || file_count != detail.files.len()
        || (record.contains_key("stream")
            && (detail.shelved_stream.is_none() || !digest(record.get("streamSpecDigest")?)))
    {
        return None;
    }
    let mut files = Vec::with_capacity(file_count);
    for group in groups
        .iter()
        .filter(|group| group.contains_key("depotFile"))
    {
        let action = group.get("action")?;
        let kind = group.get("type")?;
        let rev = group.get("rev")?.parse::<u64>().ok()?;
        if action.is_empty()
            || kind.is_empty()
            || (!matches!(action.as_str(), "delete" | "move/delete")
                && !digest(group.get("digest")?))
        {
            return None;
        }
        files.push((
            group.get("depotFile")?,
            action,
            kind,
            rev,
            group.get("digest"),
            group.get("fileSize"),
        ));
    }
    let snapshot = serde_json::to_vec(&(
        connection,
        &detail.id,
        &detail.shelved_stream,
        record.get("streamSpecDigest"),
        files,
    ))
    .ok()?;
    Some(format!("{:x}", Sha256::digest(snapshot)))
}

pub fn shelf_detail(connection: &P4Connection, change: &str) -> AppResult<P4Changelist> {
    shelf_record(connection, change).map(|(_, detail)| detail)
}

pub(super) fn verify_shelf(
    connection: &P4Connection,
    change: &str,
    fingerprint: &str,
) -> AppResult<()> {
    let current = shelf_detail(connection, change)?;
    if current.shelf_fingerprint.as_deref() != Some(fingerprint) {
        return Err(AppError::StaleReview(
            "The shelf changed or could not be verified. Refresh and review it again.",
        ));
    }
    Ok(())
}

pub fn pending_shelf_detail(connection: &P4Connection, change: &str) -> AppResult<P4Changelist> {
    let mut detail = shelf_detail(connection, change)?;
    detail
        .files
        .sort_by_cached_key(|file| file.depot_path.to_lowercase());
    annotate_pending(connection, std::slice::from_mut(&mut detail));
    Ok(detail)
}

#[cfg(test)]
pub(super) fn check_shelf_submission(connection: &P4Connection) {
    use super::workspace::{delete_shelf, new_change, shelve, submit_shelf};

    assert!(connection.port.starts_with("127.0.0.1:"));
    assert_eq!(connection.root, std::env::var("P4RROT_TEST_ROOT").unwrap());
    let id = new_change(connection, "Original shelf").unwrap();
    let file = "shelf-review.txt";
    let path = std::path::Path::new(&connection.root).join(file);
    std::fs::write(&path, "first").unwrap();
    run(connection, &["add", "-c", &id, file]).unwrap();
    run(connection, &["shelve", "-c", &id]).unwrap();
    let reviewed = pending_shelf_detail(connection, &id).unwrap();
    let fingerprint = reviewed.shelf_fingerprint.unwrap();

    let depot = &reviewed.files[0].depot_path;
    let compare = || super::shelf_comparison::preview(connection, depot, &id).unwrap();
    let original = compare();
    assert_eq!(original.action, "add");
    assert_eq!(original.shelf.as_deref(), Some("first"));
    let verify = |preview: &super::shelf_comparison::ShelfComparison| {
        super::shelf_comparison::verified_pair(
            connection,
            depot,
            &id,
            false,
            &preview.fingerprint,
            1024,
        )
    };
    std::fs::write(&path, "other").unwrap();
    assert!(matches!(verify(&original), Err(AppError::StaleReview(_))));
    let changed = compare();
    assert_eq!(changed.workspace.as_deref(), Some("other"));
    run(connection, &["shelve", "-f", "-c", &id]).unwrap();
    assert!(matches!(verify(&changed), Err(AppError::StaleReview(_))));
    std::fs::write(&path, "third").unwrap();
    let files = [reviewed.files[0].depot_path.clone()];
    for whole_change in [false, true] {
        let result = shelve(
            connection,
            &id,
            &files,
            Some(&fingerprint),
            whole_change,
            None,
        );
        assert!(matches!(result, Err(AppError::StaleReview(_))));
    }
    assert!(matches!(
        delete_shelf(connection, &id, &fingerprint),
        Err(AppError::StaleReview(_))
    ));
    assert_eq!(
        run(connection, &["print", "-q", &format!("{}@={id}", files[0])]).unwrap(),
        "other"
    );
    run(connection, &["revert", "-c", &id, file]).unwrap();
    assert!(matches!(
        submit_shelf(connection, &id, "Stale description", &fingerprint, None),
        Err(AppError::StaleReview(_))
    ));
    let current = pending_shelf_detail(connection, &id).unwrap();
    assert_eq!(current.description, "Original shelf");
    assert_eq!(current.files[0].rev, reviewed.files[0].rev);
    let fresh = current.shelf_fingerprint.unwrap();
    assert_ne!(fresh, fingerprint);
    submit_shelf(connection, &id, "Reviewed shelf", &fresh, None).unwrap();
    assert_eq!(
        run(connection, &["print", "-q", "//depot/shelf-review.txt"]).unwrap(),
        "other"
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_shelves_by_metadata_without_submitted_file_revision_ranges() {
        let mut limits = Vec::new();
        let page = list_shelves_with("alice", "workstation", Some(60), &mut |args| {
            assert!(!args.iter().any(|arg| arg.starts_with("//")));
            assert!(args.windows(2).any(|pair| pair == ["-u", "alice"]));
            assert!(args.windows(2).any(|pair| pair == ["-c", "workstation"]));
            let limit = args[args.iter().position(|arg| *arg == "-m").unwrap() + 1].parse::<usize>().unwrap();
            limits.push(limit);
            Ok((1..=120).rev().take(limit).map(|id| format!("... change {id}\n... user alice\n... client dev-pc\n... status pending\n\n")).collect())
        }).unwrap();
        assert_eq!(limits, [51, 102, 204]);
        assert_eq!(page.changes.len(), 50);
        assert_eq!(page.changes.first().unwrap().id, "59");
        assert_eq!(page.scanned_through, Some(10));
        assert!(page.has_more);
    }

    #[test]
    fn returns_the_last_page_and_propagates_permission_errors() {
        let page = list_shelves_with("", "", Some(3), &mut |_| {
            Ok("... change 8\n\n... change 2\n\n".into())
        })
        .unwrap();
        assert_eq!(page.changes.len(), 1);
        assert!(!page.has_more);
        assert!(list_shelves_with("", "", None, &mut |_| Err(AppError::msg(
            "Permission denied"
        )))
        .is_err());
    }

    #[test]
    fn rejects_invalid_shelf_filters_before_running_a_command() {
        for (user, client) in [
            ("-alice", ""),
            ("", "-workspace"),
            ("a b", ""),
            ("", "a\nb"),
        ] {
            assert!(list_shelves_with(user, client, None, &mut |_| {
                panic!("Invalid filters must not reach Perforce")
            })
            .is_err());
        }
    }
}
