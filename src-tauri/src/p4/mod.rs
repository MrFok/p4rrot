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
pub use jobs::{change_jobs, search_jobs, P4ChangeJobs, P4JobEdit, P4JobPage};
mod offline;
pub use offline::{offline_edit, offline_list};
mod operations;
mod parse;
pub(crate) mod presubmit;
mod review;
mod scan_review;
pub use scan_review::FileApproval;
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
    submitted, sync, OpenedFile, P4Auth, P4ChangePage, P4Changelist, P4CheckedConnection,
    P4Connection, P4CreateRequest, P4DepotEntry, P4Describe, P4DirEntry, P4EntryStatus,
    P4FileSearch, P4GetRevision, P4HistoryCursor, P4Location, P4ManualResolve, P4Open,
    P4OpenedDiff, P4PathHistoryRequest, P4ResolveView, P4RevisionPage, P4StreamOption,
    P4SyncResult, RevisionOutput, WorkspaceSearch,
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
    assert_eq!(history.changes.len(), 3);
    assert_eq!(history.changes[2].description.trim(), "Initial change");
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
    let folder = std::path::Path::new(&root).join("art");
    let notes = folder.join("notes.txt");
    let scopes = [folder.to_str().unwrap().to_owned()];
    offline_edit(&root, "art/notes.txt").unwrap();
    std::fs::write(&notes, "edited while offline").unwrap();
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
