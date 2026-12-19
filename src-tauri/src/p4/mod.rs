mod clean;
mod cli;
pub use clean::{apply_clean, preview_clean, P4CleanPreview, P4CleanRequest};
mod client;
pub use client::{save_workspace, workspace_settings, P4WorkspaceEdit, P4WorkspaceSettings};
mod external;
mod history;
mod images;
pub use external::external_file_pair;
mod integration;
mod jobs;
pub use history::{annotate, compare_files, P4BlameLine, P4CompareRequest, P4Comparison};
pub use images::{image_pair, P4FileSource};
pub use integration::{
    apply_integration, preview_integration, P4IntegrationPreview, P4IntegrationRequest,
};
pub use jobs::{change_jobs, search_jobs, submitted_jobs, P4ChangeJobs, P4JobEdit, P4JobPage};
pub use jobs::{job_changes, job_detail, JobDetail};
mod offline;
pub use offline::{offline_edit, offline_list};
mod operations;
mod parse;
pub(crate) mod presubmit;
mod review;
mod scan_review;
pub use scan_review::FileApproval;
mod shelf_comparison;
mod shelves;
pub(crate) mod shelves_commands;
mod specs;
pub use specs::{
    apply_label_tag, delete_spec, label_files, list_specs, preview_label_tag, read_spec, save_spec,
    P4LabelFiles, P4LabelTagPreview, P4LabelTagRequest, P4Spec, P4SpecEdit, P4SpecKind, P4SpecPage,
};
mod stream_work;
pub use stream_work::{
    apply_stream_work, preview_stream_work, stream_change_diff, stream_work, P4StreamDiffRequest,
    P4StreamWork, P4StreamWorkPreview, P4StreamWorkRequest,
};
mod stream_specs;
mod streams;
pub use stream_specs::{
    delete_stream_spec, new_stream_spec, read_stream_spec, save_stream_spec, P4StreamSetup,
    P4StreamSpec, P4StreamSpecEdit,
};
mod sync_output;
pub use sync_output::SyncSummary;
mod switch;
pub use review::{apply_reconcile, preview_reconcile, P4ReconcilePreview};
pub use shelves::{
    list_shelves, pending_shelf_detail, preview_unshelve, restore_shelf, shelf_detail,
    P4UnshelveRequest,
};
pub use streams::{apply_stream, preview_stream, P4StreamPreview, P4StreamRequest};
pub use switch::{apply_switch, P4SwitchRequest};
mod workspace;
pub(crate) use workspace::probe_workspace;

pub use cli::{
    active_p4, check_p4_executable, p4_on_path, prepare_p4_prefs, set_p4_executable, LoginStep,
};
pub use operations::{
    apply_integrate, apply_undo, preview_integrate, preview_undo, P4IntegrateRequest,
    P4OperationPreview, P4UndoRequest,
};
pub use parse::normalize_charset;
pub use workspace::{
    cancel_depot_search, check_connection, create_workspace, delete_change, delete_shelf, describe,
    file_action, filelog, get_revision, list_depot, list_depot_dirs, list_dir, list_streams,
    list_user_clients, list_users, listing_status, locate, login, manual_resolve_apply,
    manual_resolve_external, manual_resolve_view, move_file, new_change, open_workspace,
    opened_diff, path_history, pending_files, prepare_client, refresh_pending, reopen,
    resolve_accept, resolve_view, revert, revert_unchanged, revision_diff, revision_targets,
    save_change, search_depot, search_submitted, shelf_diff, shelve, submit, submit_shelf,
    submitted, sync, sync_count, OpenedFile, P4Auth, P4ChangePage, P4Changelist,
    P4CheckedConnection, P4Connection, P4CreateRequest, P4DepotEntry, P4Describe, P4DirEntry,
    P4EntryStatus, P4FileSearch, P4GetRevision, P4HistoryCursor, P4Location, P4ManualResolve,
    P4Open, P4OpenedDiff, P4PathHistoryRequest, P4ResolveView, P4RevisionPage, P4StreamOption,
    P4SubmitSelection, P4SyncResult, RevisionOutput, WorkspaceSearch,
};

#[test]
#[ignore = "requires the disposable server created by scripts/test-p4.mjs"]
fn isolated_perforce_workspace() {
    let root = std::env::var("P4RROT_TEST_ROOT").unwrap();
    let P4Open::Login { connection } = open_workspace(&root, |_, _| {}).unwrap() else {
        panic!("expected a password challenge");
    };
    assert!(connection.port.starts_with("127.0.0.1:"));
    let wrong = "Incorrect!Fixture123";
    let error = login(&connection, wrong, "").unwrap_err().to_string();
    assert!(error.contains("sign-in failed"));
    assert!(!error.contains(wrong));
    let secret = std::env::var("P4RROT_TEST_PASSWORD").unwrap();
    assert_eq!(login(&connection, &secret, "").unwrap(), LoginStep::Ready);
    let P4Open::Ready {
        connection,
        pending,
    } = open_workspace(&root, |_, _| {}).unwrap()
    else {
        panic!("test workspace requires login");
    };
    assert_eq!(connection.client, "test-client");
    let folder = std::path::Path::new(&root).join("Project Files").join("ui");
    let spec = folder.join("...");
    for source in [spec.to_str().unwrap(), "//depot/Project Files/ui/..."] {
        let mapped = workspace::locate(&connection, source).unwrap();
        assert_eq!(mapped.depot, "//depot/Project Files/ui");
        assert_eq!(std::path::Path::new(&mapped.local), folder);
    }
    let change = pending
        .iter()
        .find(|c| c.description.contains("CR-482"))
        .unwrap();
    assert!(change.shelved);
    assert_eq!(change.files.len(), 1);
    assert_eq!(change.files[0].depot_path, "//depot/hello.txt");
    assert_eq!(change.files[0].action, "edit");
    check_team_shelves(&connection);
    let history = submitted(&connection, "", "", 20, None).unwrap();
    assert_eq!(history.changes.len(), 4);
    assert_eq!(history.changes[0].client, "peer-client");
    assert_eq!(history.changes[3].description.trim(), "Initial change");
    let path = "//depot/hello.txt".to_owned();
    let rev = |number: &str| history::P4FileVersion::Revision {
        depot_path: path.clone(),
        revision: number.into(),
    };
    for (head, expected) in [
        (rev("3"), "third"),
        (history::P4FileVersion::Workspace, "third\nworking"),
    ] {
        let request = P4CompareRequest {
            path: path.clone(),
            base: rev("1"),
            head,
        };
        compare_files(&connection, &request, false).unwrap();
        let pair =
            external_file_pair(&connection, &P4FileSource::Compare { request }, 1024).unwrap();
        let text = |bytes| String::from_utf8(bytes).unwrap().replace("\r\n", "\n");
        assert_eq!(text(pair.before.unwrap()).trim(), "first");
        assert_eq!(text(pair.after.unwrap()).trim(), expected);
    }
    let local = list_dir(&connection, "", |_| {}).unwrap();
    let depot = list_depot(&connection, "//depot").unwrap();
    for entries in [local, depot] {
        assert!(entries.iter().any(|entry| entry.name == "hello.txt"));
    }

    assert!(connection.port.starts_with("127.0.0.1:"));
    assert_eq!(connection.root, root);
    check_competing_edits(&connection);
    check_sync_count(&connection, &history.changes[3].id);
    let folder = std::path::Path::new(&root).join("art");
    let notes = folder.join("notes.txt");
    let scopes = [folder.to_str().unwrap().to_owned()];
    offline_edit(&root, "art/notes.txt").unwrap();
    std::fs::write(&notes, vec![b'x'; 2 * 1024 * 1024 + 1]).unwrap();
    let mut one_sided = P4CompareRequest {
        path: "//depot/art/notes.txt".into(),
        base: history::P4FileVersion::Revision {
            depot_path: "//depot/art/notes.txt".into(),
            revision: "0".into(),
        },
        head: history::P4FileVersion::Workspace,
    };
    for _ in 0..2 {
        let error = compare_files(&connection, &one_sided, false).unwrap_err();
        assert!(error.to_string().contains("2 MiB"));
        std::mem::swap(&mut one_sided.base, &mut one_sided.head);
    }
    std::fs::write(&notes, "edited while offline").unwrap();
    let preview = opened_diff(&connection, "//depot/art/notes.txt", false).unwrap();
    let P4OpenedDiff::Compared { diff, action, .. } = preview else {
        panic!("expected an unopened workspace comparison");
    };
    assert!(action.is_empty());
    assert!(diff
        .lines
        .iter()
        .any(|line| line.kind == "add" && line.content == "edited while offline"));
    let review = preview_reconcile(&connection, &scopes, |_| {}).unwrap();
    assert_eq!(review.files.len(), 1);
    let item = &review.files[0];
    assert_eq!(item.file.depot_path, "//depot/art/notes.txt");
    assert_eq!(item.file.action, "edit");
    let approved = [FileApproval {
        path: item.file.path.clone(),
        fingerprint: item.fingerprint.clone(),
    }];
    assert_eq!(
        preview_reconcile(&connection, &scopes, |_| {})
            .unwrap()
            .files
            .len(),
        1
    );
    apply_reconcile(
        &connection,
        &approved,
        "default",
        &review.fingerprint,
        &scopes,
    )
    .unwrap();
    assert!(preview_reconcile(&connection, &scopes, |_| {})
        .unwrap()
        .files
        .is_empty());
    assert_eq!(
        std::fs::read_to_string(notes).unwrap(),
        "edited while offline"
    );
    check_partial_reconcile(&connection);
    jobs::isolated::check_jobs(&connection);
    check_partial_submit(&connection);
    shelves::check_shelf_submission(&connection);
}

#[cfg(test)]
fn check_sync_count(connection: &P4Connection, initial_change: &str) {
    let notes = std::path::Path::new(&connection.root).join("art/notes.txt");
    let paths = ["//depot/art/notes.txt".to_owned()];
    assert_eq!(sync_count(connection, &paths, None).unwrap(), 0);
    review::run(connection, &["sync", "//depot/art/notes.txt#none"]).unwrap();

    let rows = listing_status(connection, "art", false).unwrap();
    let absent = rows
        .iter()
        .find(|row| std::path::Path::new(&row.path) == notes)
        .unwrap();
    assert!(absent.mapped_head);
    assert_eq!(absent.flags.have_rev, Some(0));
    assert!(!notes.exists());
    let have = || review::run(connection, &["have", "//depot/..."]).unwrap();
    let before = have();
    assert_eq!(sync_count(connection, &[], None).unwrap(), 1);
    assert_eq!(sync_count(connection, &paths, None).unwrap(), 1);
    let local = [notes.to_str().unwrap().to_owned()];
    assert_eq!(sync_count(connection, &local, None).unwrap(), 1);
    let mut request: P4GetRevision = serde_json::from_value(serde_json::json!({
        "paths": [], "changeId": initial_change, "mode": "latest", "value": "",
        "force": false, "safe": false, "changelistFilesOnly": false,
        "removeNotInLabel": false, "preview": false
    }))
    .unwrap();
    assert_eq!(sync_count(connection, &[], Some(&request)).unwrap(), 1);
    request.change_id = None;
    request.recursive = true;
    request.paths.push("//depot/partial".into());
    assert_eq!(sync_count(connection, &[], Some(&request)).unwrap(), 0);
    assert_eq!(have(), before);
    assert!(!notes.exists());

    let id = "stop-workspace-sync";
    let stopped = crate::activity::with_cancel(Some(id), || {
        sync(connection, &[], false, |line| {
            if line == "0% Syncing" {
                assert!(crate::activity::cancel_activity(id));
            }
        })
    });
    assert!(stopped.unwrap_err().is_cancelled());
    assert_eq!(have(), before);
    assert!(!notes.exists());

    let result = sync(connection, &[], false, |_| {}).unwrap();
    assert!(!result.output.failed);
    assert!(notes.is_file());
    assert_eq!(sync_count(connection, &[], None).unwrap(), 0);

    let sibling = std::path::Path::new(&connection.root).join("partial/editable.txt");
    let sibling_path = "//depot/partial/editable.txt";
    review::run(
        connection,
        &[
            "sync",
            "//depot/art/notes.txt#none",
            "//depot/partial/editable.txt#none",
        ],
    )
    .unwrap();
    let folder = ["//depot/art/...".to_owned()];
    assert_eq!(sync_count(connection, &folder, None).unwrap(), 1);
    assert!(
        !sync(connection, &folder, false, |_| {})
            .unwrap()
            .output
            .failed
    );
    assert!(notes.is_file());
    assert!(!sibling.exists());
    assert!(
        !sync(connection, &[sibling_path.into()], false, |_| {})
            .unwrap()
            .output
            .failed
    );
    assert!(sibling.is_file());
}

#[cfg(test)]
fn check_partial_submit(connection: &P4Connection) {
    assert!(connection.port.starts_with("127.0.0.1:"));
    assert_eq!(connection.root, std::env::var("P4RROT_TEST_ROOT").unwrap());
    let id = new_change(connection, "Before selection").unwrap();
    let paths = ["checked file.txt", "later.txt", "keep.txt"].map(|name| {
        std::fs::write(std::path::Path::new(&connection.root).join(name), name).unwrap();
        review::run(connection, &["add", "-c", &id, name]).unwrap();
        format!("//depot/{name}")
    });
    let opened = |change: &str| {
        refresh_pending(connection, |_| {})
            .unwrap()
            .into_iter()
            .find(|item| item.id == change)
            .unwrap()
            .files
            .into_iter()
            .map(|file| (file.depot_path, file.action))
            .unzip::<_, _, Vec<_>, Vec<_>>()
    };
    let numbered = |expected: &[String], consent| {
        submit(
            connection,
            &id,
            "Only checked",
            None,
            &P4SubmitSelection {
                selected_paths: Some(paths[..1].to_vec()),
                expected_paths: Some(expected.to_vec()),
                expected_actions: vec!["add".into(); expected.len()],
                move_unchecked_to_default: Some(consent),
                ..Default::default()
            },
        )
    };
    let before = opened(&id);
    assert_eq!(before.0.len(), 3);
    assert!(numbered(&paths, false).is_err());
    assert!(numbered(&paths[..2], true).is_err());
    shelve(connection, &id, &paths[..1], None, false, None).unwrap();
    let fingerprint = shelf_detail(connection, &id)
        .unwrap()
        .shelf_fingerprint
        .unwrap();
    assert!(matches!(
        shelve(connection, &id, &paths[..2], Some(&fingerprint), true, None),
        Err(crate::error::AppError::StaleReview(_))
    ));
    let shelf = shelf_detail(connection, &id).unwrap();
    assert_eq!(shelf.files.len(), 1);
    assert_eq!(shelf.files[0].depot_path, paths[0]);
    shelve(connection, &id, &paths, Some(&fingerprint), true, None).unwrap();
    let updated = shelf_detail(connection, &id).unwrap();
    assert_eq!(updated.files.len(), 3);
    assert!(numbered(&paths, true).is_err());
    assert_eq!(opened(&id), before);
    assert_eq!(
        change_jobs(connection, &id).unwrap().description,
        "Before selection"
    );
    let fingerprint = updated.shelf_fingerprint.unwrap();
    delete_shelf(connection, &id, &fingerprint).unwrap();

    let checked = std::path::Path::new(&connection.root).join("checked file.txt");
    std::fs::remove_file(&checked).unwrap();
    assert!(numbered(&paths, true).is_err());
    assert_eq!(opened(&id).0, paths[..1]);
    let (moved, _) = opened("default");
    assert!(moved.contains(&paths[1]));
    assert!(moved.contains(&paths[2]));

    std::fs::write(checked, "checked file.txt").unwrap();
    assert!(numbered(&paths, true).is_err());
    reopen(connection, &id, &paths[1..]).unwrap();
    numbered(&paths, true).unwrap();
    let submitted_change = submitted(connection, "", "", 1, None)
        .unwrap()
        .changes
        .remove(0);
    let detail = describe(connection, &submitted_change.id).unwrap().change;
    assert_eq!(detail.description.trim(), "Only checked");
    assert_eq!(detail.files.len(), 1);
    assert_eq!(detail.files[0].depot_path, paths[0]);

    let (mut default, actions) = opened("default");
    assert!(default.contains(&paths[1]));
    assert!(default.contains(&paths[2]));
    submit(
        connection,
        "default",
        "One more",
        None,
        &P4SubmitSelection {
            selected_paths: Some(paths[1..2].to_vec()),
            expected_paths: Some(default.clone()),
            expected_actions: actions,
            ..Default::default()
        },
    )
    .unwrap();
    default.retain(|path| path != &paths[1]);
    assert_eq!(opened("default").0, default);
    assert_eq!(
        review::run(connection, &["print", "-q", &paths[1]]).unwrap(),
        "later.txt"
    );
}

#[cfg(test)]
fn check_competing_edits(connection: &P4Connection) {
    use std::fs;

    let folder = std::path::Path::new(&connection.root).join("resolve");
    let scope = "//depot/resolve/...";
    let manual = "//depot/resolve/manual.txt";
    let yours = "//depot/resolve/yours.txt";
    let theirs = "//depot/resolve/theirs.txt";
    let clean = "//depot/resolve/clean.txt";
    let binary = "//depot/resolve/data.bin";
    let check_pending = |unresolved: bool| {
        let pending = refresh_pending(connection, |_| {}).unwrap();
        let change = pending
            .iter()
            .find(|change| change.id == "default")
            .unwrap();
        for path in [manual, yours, theirs, clean, binary] {
            let file = change
                .files
                .iter()
                .find(|file| file.depot_path == path)
                .unwrap();
            assert_eq!(file.action, "edit", "{path}");
            assert_eq!(file.flags.conflict, unresolved, "{path}");
            assert_eq!(file.status == "conflict", unresolved, "{path}");
        }
    };

    let check_revisions = |have| {
        for (directory, depot) in [("resolve", false), ("//depot/resolve", true)] {
            let rows = listing_status(connection, directory, depot).unwrap();
            let row = rows
                .iter()
                .find(|row| row.path.ends_with("manual.txt"))
                .unwrap();
            assert_eq!(row.flags.have_rev, Some(have));
            assert_eq!(row.flags.head_rev, Some(2));
            assert_eq!(row.flags.stale, have < 2);
        }
    };
    check_revisions(1);
    let preview = serde_json::to_value(opened_diff(connection, manual, false).unwrap()).unwrap();
    assert_eq!(preview["baseRevision"], 1);
    assert_eq!(preview["path"], manual);
    let synced = sync(connection, &[scope.into()], false, |_| {}).unwrap();
    assert!(!synced.output.failed);
    let scoped = sync(connection, &["//depot/art/...".into()], true, |_| {}).unwrap();
    assert_eq!(scoped.auto_resolve.unwrap().resolved, 0);
    check_pending(true);
    let view = resolve_view(connection, manual, false).unwrap();
    assert_eq!(view.pending_resolves, 1);
    assert!(view.content && view.comparable && view.working_copy);
    assert_eq!(view.incoming_spec, format!("{manual}#2"));
    assert!(!view.auto_mergeable);
    for (kind, text) in [("delete", "incoming"), ("add", "local")] {
        assert!(view
            .diff
            .lines
            .iter()
            .any(|line| line.kind == kind && line.content == text));
    }
    let snapshot = manual_resolve_view(connection, manual).unwrap();
    assert_eq!(snapshot.base, "base");
    assert_eq!(snapshot.yours, "local");
    assert_eq!(snapshot.theirs, "incoming");
    let local = folder.join("manual.txt");
    let fingerprint = snapshot.fingerprint;
    assert_eq!(fs::read(&local).unwrap(), b"local");
    let reopened = manual_resolve_view(connection, manual).unwrap();
    assert_eq!(reopened.fingerprint, fingerprint);
    let error = resolve_accept(connection, manual, "merge").unwrap_err();
    assert_eq!(error.to_string(), crate::error::P4_RESOLVE_CONFLICTS);
    assert!(
        manual_resolve_apply(connection, manual, "<<<<<<< ours\n", &reopened.fingerprint).is_err()
    );
    assert_eq!(fs::read(&local).unwrap(), b"local");

    fs::write(&local, "later edit").unwrap();
    let error =
        manual_resolve_apply(connection, manual, "stale", &reopened.fingerprint).unwrap_err();
    assert_eq!(error.to_string(), review::STALE);
    assert_eq!(fs::read(&local).unwrap(), b"later edit");
    let fresh = manual_resolve_view(connection, manual).unwrap();
    assert_eq!(fresh.yours, "later edit");
    let eol = if cfg!(windows) { "\r\n" } else { "\n" };
    let preview = resolve_view(connection, clean, false).unwrap();
    assert!(preview.auto_mergeable);
    assert_eq!(
        fs::read_to_string(folder.join("clean.txt")).unwrap(),
        ["local", "middle", "last", ""].join(eol)
    );
    let raw = resolve_view(connection, binary, false).unwrap();
    assert!(raw.diff.binary);
    assert!(!raw.content && !raw.auto_mergeable);
    assert!(manual_resolve_view(connection, binary).is_err());
    assert_eq!(fs::read(folder.join("data.bin")).unwrap(), [0, 2, 255]);
    check_pending(true);

    let merged = "later edit + incoming\r\n";
    manual_resolve_apply(connection, manual, merged, &fresh.fingerprint).unwrap();
    assert!(resolve_accept(connection, manual, "theirs").is_err());
    assert_eq!(fs::read(&local).unwrap(), merged.as_bytes());
    resolve_accept(connection, yours, "yours").unwrap();
    assert_eq!(fs::read(folder.join("yours.txt")).unwrap(), b"local");
    resolve_accept(connection, theirs, "theirs").unwrap();
    assert_eq!(fs::read(folder.join("theirs.txt")).unwrap(), b"incoming");
    resolve_accept(connection, clean, "merge").unwrap();
    assert_eq!(
        fs::read_to_string(folder.join("clean.txt")).unwrap(),
        ["local", "middle", "incoming", ""].join(eol)
    );
    resolve_accept(connection, binary, "theirs").unwrap();
    assert_eq!(fs::read(folder.join("data.bin")).unwrap(), [0, 3, 255]);
    check_pending(false);
    check_revisions(2);
    assert!(review::run(connection, &["-ztag", "resolve", "-n", scope])
        .unwrap()
        .trim()
        .is_empty());
}

#[cfg(test)]
fn check_team_shelves(connection: &P4Connection) {
    let remote = std::env::var("P4RROT_TEST_PEER_SHELF").unwrap();
    let shelves = |user, client| {
        list_shelves(connection, user, client, None)
            .unwrap()
            .changes
    };
    assert_eq!(shelves("", "").len(), 2);
    for (user, client) in [("peer", ""), ("", "peer-client"), ("peer", "peer-client")] {
        let rows = shelves(user, client);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, remote);
        assert_eq!(rows[0].user, "peer");
        assert_eq!(rows[0].client, "peer-client");
        assert!(rows[0].shelved);
    }
    assert!(shelves("peer", "test-client").is_empty());
    let detail = shelf_detail(connection, &remote).unwrap();
    assert_eq!(detail.id, remote);
    assert_eq!(detail.user, "peer");
    assert_eq!(detail.client, "peer-client");
    assert_eq!(detail.description.trim(), "Peer notes");
    assert!(detail.shelved);
    assert_eq!(detail.files.len(), 1);
    assert_eq!(detail.files[0].depot_path, "//depot/art/notes.txt");
    assert_eq!(detail.files[0].action, "edit");
    assert!(detail.files[0].shelved);
    let preview = serde_json::to_value(
        shelf_diff(connection, &detail.files[0].depot_path, &remote, false).unwrap(),
    )
    .unwrap();
    assert_eq!(preview["baseRevision"], 1);

    let path = &detail.files[0].depot_path;
    let comparison =
        serde_json::to_value(shelf_comparison::preview(connection, path, &remote).unwrap())
            .unwrap();
    let text = |value: &serde_json::Value| value.as_str().unwrap().replace("\r\n", "\n");
    assert_eq!(text(&comparison["shelf"]), "original\npeer edit\n");
    assert_eq!(text(&comparison["workspace"]), "original\n");
    for swapped in [false, true] {
        let source = serde_json::from_value(serde_json::json!({
            "kind": "shelfWorkspace", "path": path, "changeId": remote,
            "swapped": swapped, "fingerprint": comparison["fingerprint"],
        }))
        .unwrap();
        let pair = external_file_pair(connection, &source, 1024).unwrap();
        let (left, right) = if swapped {
            ("workspace", "shelf")
        } else {
            ("shelf", "workspace")
        };
        assert_eq!(
            pair.before.unwrap(),
            comparison[left].as_str().unwrap().as_bytes()
        );
        assert_eq!(
            pair.after.unwrap(),
            comparison[right].as_str().unwrap().as_bytes()
        );
    }
    let local = std::path::Path::new(&connection.root).join("art/notes.txt");
    assert_eq!(
        std::fs::read(local).unwrap(),
        comparison["workspace"].as_str().unwrap().as_bytes()
    );
    assert!(shelf_comparison::preview(connection, "//depot/hello.txt", &remote).is_err());
}

#[cfg(test)]
fn check_partial_reconcile(connection: &P4Connection) {
    let folder = std::path::Path::new(&connection.root).join("partial");
    let paths = ["partial/editable.txt", "partial/exclusive.txt"].map(|relative| {
        offline_edit(&connection.root, relative).unwrap();
        let path = std::path::Path::new(&connection.root).join(relative);
        std::fs::write(&path, "edited while offline").unwrap();
        path.to_str().unwrap().to_owned()
    });
    let scopes = [folder.to_str().unwrap().to_owned()];
    let error = preview_reconcile(connection, &scopes, |_| {}).unwrap_err();
    assert!(error.to_string().contains("exclusive.txt"), "{error}");

    // Apply rechecks the preview, so exercise the mutating batch directly too.
    let args = ["-ztag", "reconcile", "-e", "-a", "-d", "-c", "default"].map(str::to_owned);
    let error = review::run_files(connection, &args, &paths).unwrap_err();
    assert!(error.to_string().contains("exclusive.txt"), "{error}");
    let opened = review::run(connection, &["opened", "-a", "//depot/partial/..."]).unwrap();
    for (file, owner) in [
        ("editable.txt", "sample@test-client"),
        ("exclusive.txt", "peer@peer-client"),
    ] {
        assert!(
            opened
                .lines()
                .any(|line| line.contains(file) && line.contains(owner)),
            "{opened}"
        );
    }
}
