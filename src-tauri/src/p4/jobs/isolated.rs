use super::*;
use crate::p4::{
    cli::run_p4_ok, new_change, save_change, submit, workspace::env_for, P4SubmitSelection,
};

pub(in crate::p4) fn check_jobs(connection: &P4Connection) {
    assert!(connection.port.starts_with("127.0.0.1:"));
    assert_eq!(connection.root, std::env::var("P4RROT_TEST_ROOT").unwrap());
    let env = env_for(connection);
    let issue = "fixture-541";
    let job = format!("Job: {issue}\nStatus: open\nUser: sample\nDescription:\n\tSynthetic link\n");
    run_p4_ok(&env, &["job", "-i"], Some(&job)).unwrap();
    let status = || {
        search_jobs(connection, issue)
            .unwrap()
            .jobs
            .remove(0)
            .status
    };
    let id = new_change(connection, "Job check").unwrap();
    let path = std::path::Path::new(&connection.root).join("job-fixture.txt");
    std::fs::write(&path, "test\n").unwrap();
    run(connection, &["add", "-c", &id, "job-fixture.txt"]).unwrap();
    let files = vec!["//depot/job-fixture.txt".to_owned()];
    let selection = P4SubmitSelection {
        selected_paths: Some(files.clone()),
        expected_paths: Some(files),
        expected_actions: vec!["add".into()],
        expected_stream: None,
        move_unchecked_to_default: None,
    };
    let read = || change_jobs(connection, &id).unwrap();
    let initial = read();
    assert_eq!(initial.default_status.as_deref(), Some("closed"));
    assert!(initial.statuses.iter().any(|s| s == "suspended"));
    assert!(initial.links.is_empty());
    let mut edit = P4JobEdit {
        fingerprint: initial.fingerprint,
        links: vec![JobLink {
            id: issue.into(),
            status: "same".into(),
        }],
    };
    save_change(connection, &id, "Linked", Some(&edit)).unwrap();
    let saved = read();
    assert_eq!(saved.links, edit.links);
    let detail = job_detail(connection, issue).unwrap();
    assert_eq!(detail.description, "Synthetic link");
    assert_eq!(detail.user, "sample");
    assert_eq!(job_changes(connection, issue).unwrap(), [id.as_str()]);
    assert!(job_detail(connection, "missing-541").is_err());
    assert_eq!(saved.description, "Linked");
    assert_eq!(status(), "open");
    assert!(matches!(
        submit(connection, &id, "Stale", Some(&edit), &selection),
        Err(AppError::StaleReview(_))
    ));
    assert_eq!(read().description, "Linked");

    edit.fingerprint = saved.fingerprint;
    edit.links.clear();
    save_change(connection, &id, "Removed", Some(&edit)).unwrap();
    let removed = read();
    assert!(removed.links.is_empty());
    assert!(job_changes(connection, issue).unwrap().is_empty());
    edit.fingerprint = removed.fingerprint;
    edit.links.push(JobLink {
        id: "missing-541".into(),
        status: "suspended".into(),
    });
    assert!(save_change(connection, &id, "Missing job", Some(&edit)).is_err());
    assert_eq!(read().description, "Removed");
    edit.links[0].id = issue.into();
    submit(connection, &id, "Submitted", Some(&edit), &selection).unwrap();
    assert_eq!(status(), "suspended");
    let ids = job_changes(connection, issue).unwrap();
    let linked = submitted_jobs(connection, &ids[0]).unwrap();
    assert_eq!(linked.jobs.len(), 1);
    assert_eq!(linked.jobs[0].id, issue);
    assert_eq!(linked.jobs[0].description, "Synthetic link");
    assert_eq!(linked.jobs[0].status, "suspended");
}
