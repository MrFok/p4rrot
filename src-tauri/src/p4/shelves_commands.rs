use crate::{blocking, error::AppResult, p4};

#[tauri::command]
pub(crate) async fn p4_list_shelves(
    connection: p4::P4Connection,
    user: String,
    client: String,
    before: Option<u64>,
) -> AppResult<p4::P4ChangePage> {
    blocking(move || p4::list_shelves(&connection, &user, &client, before)).await
}

#[tauri::command]
pub(crate) async fn p4_shelf_detail(
    connection: p4::P4Connection,
    change_id: String,
    pending: Option<bool>,
) -> AppResult<p4::P4Changelist> {
    blocking(move || {
        if pending.unwrap_or(false) {
            p4::pending_shelf_detail(&connection, &change_id)
        } else {
            p4::shelf_detail(&connection, &change_id)
        }
    })
    .await
}

#[tauri::command]
pub(crate) async fn p4_shelf_diff(
    connection: p4::P4Connection,
    depot_path: String,
    change_id: String,
    ignore_whitespace: Option<bool>,
) -> AppResult<p4::P4OpenedDiff> {
    blocking(move || {
        p4::shelf_diff(
            &connection,
            &depot_path,
            &change_id,
            ignore_whitespace.unwrap_or(false),
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn p4_compare_shelf(
    connection: p4::P4Connection,
    depot_path: String,
    change_id: String,
) -> AppResult<super::shelf_comparison::ShelfComparison> {
    blocking(move || super::shelf_comparison::preview(&connection, &depot_path, &change_id)).await
}

#[tauri::command]
pub(crate) async fn p4_shelve(
    connection: p4::P4Connection,
    change_id: String,
    files: Vec<String>,
    fingerprint: Option<String>,
    whole_change: Option<bool>,
    expected_stream: Option<p4::workspace::P4StreamChange>,
) -> AppResult<()> {
    blocking(move || {
        p4::shelve(
            &connection,
            &change_id,
            &files,
            fingerprint.as_deref(),
            whole_change.unwrap_or(false),
            expected_stream.as_ref(),
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn p4_delete_shelf(
    connection: p4::P4Connection,
    change_id: String,
    fingerprint: String,
) -> AppResult<()> {
    blocking(move || p4::delete_shelf(&connection, &change_id, &fingerprint)).await
}

#[tauri::command]
pub(crate) async fn p4_submit_shelf(
    connection: p4::P4Connection,
    change_id: String,
    description: String,
    fingerprint: String,
    jobs: Option<p4::P4JobEdit>,
) -> AppResult<()> {
    blocking(move || {
        p4::submit_shelf(
            &connection,
            &change_id,
            &description,
            &fingerprint,
            jobs.as_ref(),
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn p4_preview_unshelve(
    connection: p4::P4Connection,
    request: p4::P4UnshelveRequest,
) -> AppResult<p4::P4OperationPreview> {
    blocking(move || p4::preview_unshelve(&connection, &request)).await
}

#[tauri::command]
pub(crate) async fn p4_restore_shelf(
    connection: p4::P4Connection,
    request: p4::P4UnshelveRequest,
    fingerprint: Option<String>,
) -> AppResult<Vec<String>> {
    blocking(move || p4::restore_shelf(&connection, &request, fingerprint.as_deref())).await
}
