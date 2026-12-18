use std::collections::{hash_map::DefaultHasher, HashSet};
use std::hash::{Hash, Hasher};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::client::{block, set_block};
use super::parse::spec_field;
use super::review::run;
use super::P4Connection;
use crate::error::{AppError, AppResult};

#[cfg(test)]
pub(super) mod isolated;

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct JobLink {
    id: String,
    status: String,
}

#[derive(Deserialize)]
pub struct P4JobEdit {
    fingerprint: String,
    links: Vec<JobLink>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct P4ChangeJobs {
    fingerprint: String,
    pub(super) description: String,
    links: Vec<JobLink>,
    statuses: Vec<String>,
    default_status: Option<String>,
}

#[derive(Serialize)]
pub struct P4Job {
    id: String,
    status: String,
    description: String,
}

#[derive(Serialize)]
pub struct P4JobPage {
    jobs: Vec<P4Job>,
    more: bool,
}

fn valid_word(value: &str) -> bool {
    !value.is_empty()
        && !value
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '#' | '"'))
}

fn job_links(spec: &str) -> AppResult<Vec<JobLink>> {
    block(spec, "Jobs")
        .iter()
        .map(|line| {
            let mut words = line
                .split('#')
                .next()
                .unwrap_or_default()
                .split_whitespace();
            let id = words.next().unwrap_or_default();
            let status = words.next().unwrap_or_default();
            if !valid_word(id) || !valid_word(status) || words.next().is_some() {
                return Err(AppError::msg("Cannot read job fixes from this changelist."));
            }
            Ok(JobLink {
                id: id.into(),
                status: status.into(),
            })
        })
        .collect()
}

pub(super) fn form_description(spec: &str) -> String {
    spec.lines()
        .skip_while(|line| !line.starts_with("Description:"))
        .skip(1)
        .take_while(|line| line.is_empty() || line.starts_with(char::is_whitespace))
        .map(|line| line.strip_prefix('\t').unwrap_or(line))
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_owned()
}

// Tagged jobs carry the server's field definitions, even for users without jobspec access.
fn field<'a>(definition: &'a str, code: &str) -> Option<&'a str> {
    definition
        .split(";;")
        .find(|field| field.split(';').any(|part| part == code))
}

fn field_name<'a>(definition: &'a str, code: &str, fallback: &'a str) -> &'a str {
    field(definition, code)
        .and_then(|part| part.split(';').next())
        .unwrap_or(fallback)
}

fn fix_options(definition: &str) -> (Vec<String>, Option<String>) {
    let Some(status) = field(definition, "code:102") else {
        return (Vec::new(), None);
    };
    let mut values: Vec<_> = status
        .split(';')
        .find_map(|v| v.strip_prefix("val:"))
        .unwrap_or_default()
        .split('/')
        .filter(|v| valid_word(v) && !matches!(*v, "ignore" | "same"))
        .map(str::to_owned)
        .collect();
    let default = status
        .split(';')
        .find_map(|v| v.strip_prefix("pre:"))
        .and_then(|preset| preset.split_once(",fix/"))
        .map(|(_, fix)| fix)
        .unwrap_or("closed");
    values.push("same".into());
    let default = values.iter().find(|v| v.as_str() == default).cloned();
    (values, default)
}

fn rows(connection: &P4Connection, query: &str, limit: &str) -> AppResult<Vec<Value>> {
    let mut args = vec!["-Mj", "-ztag", "jobs", "-m", limit];
    if !query.is_empty() {
        args.extend(["-e", query]);
    }
    records(connection, &args)
}

fn records(connection: &P4Connection, args: &[&str]) -> AppResult<Vec<Value>> {
    run(connection, args)?
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| {
            let row: Value = serde_json::from_str(line)
                .map_err(|_| AppError::msg("Cannot read Perforce jobs."))?;
            if row.get("severity").is_some() {
                return Err(AppError::msg("Cannot read Perforce jobs."));
            }
            Ok(row)
        })
        .collect()
}

fn definition(rows: &[Value]) -> &str {
    rows.iter()
        .find_map(|row| row.get("specdef")?.as_str())
        .unwrap_or_default()
}

pub fn search_jobs(connection: &P4Connection, query: &str) -> AppResult<P4JobPage> {
    if query.len() > 1024 || query.chars().any(char::is_control) {
        return Err(AppError::msg("Enter a shorter, single-line job search."));
    }
    let results = rows(connection, query.trim(), "51")?;
    let schema = definition(&results);
    let id = field_name(schema, "code:101", "Job");
    let status = field_name(schema, "code:102", "Status");
    let description = field_name(schema, "code:105", "Description");
    let jobs = results
        .iter()
        .take(50)
        .filter_map(|row| {
            let id = row.get(id)?.as_str()?;
            if !valid_word(id) {
                return None;
            }
            Some(P4Job {
                id: id.into(),
                status: row[status].as_str().unwrap_or_default().into(),
                description: row[description]
                    .as_str()
                    .unwrap_or_default()
                    .trim()
                    .chars()
                    .take(240)
                    .collect(),
            })
        })
        .collect();
    Ok(P4JobPage {
        jobs,
        more: results.len() > 50,
    })
}

#[derive(Serialize)]
pub struct JobDetail {
    status: String,
    description: String,
    user: String,
    priority: String,
}

fn validate_job(id: &str) -> AppResult<()> {
    if id.is_empty()
        || id.len() > 256
        || !id
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(AppError::msg("Choose a valid job ID."));
    }
    Ok(())
}

pub fn job_detail(connection: &P4Connection, id: &str) -> AppResult<JobDetail> {
    validate_job(id)?;
    let sample = rows(connection, "", "1")?;
    let name = field_name(definition(&sample), "code:101", "Job");
    let result = records(
        connection,
        &[
            "-Mj",
            "-ztag",
            "jobs",
            "-l",
            "-m",
            "1",
            "-e",
            &format!("{name}={id}"),
        ],
    )?;
    let row = result
        .first()
        .filter(|row| row[name].as_str() == Some(id))
        .ok_or_else(|| AppError::msg("Job unavailable."))?;
    let value = |key: &str| row[key].as_str().unwrap_or_default().trim().to_owned();
    let schema = definition(&result);
    Ok(JobDetail {
        status: value(field_name(schema, "code:102", "Status")),
        description: value(field_name(schema, "code:105", "Description")),
        user: value(field_name(schema, "code:103", "User")),
        priority: value("Priority"),
    })
}

pub fn job_changes(connection: &P4Connection, id: &str) -> AppResult<Vec<String>> {
    validate_job(id)?;
    records(connection, &["-Mj", "-ztag", "fixes", "-j", id, "-m", "51"])?
        .iter()
        .map(|row| {
            row["Change"]
                .as_str()
                .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
                .map(str::to_owned)
                .ok_or_else(|| AppError::msg("Cannot read linked change."))
        })
        .collect()
}

pub fn submitted_jobs(connection: &P4Connection, id: &str) -> AppResult<P4JobPage> {
    if !id.bytes().all(|c| c.is_ascii_digit()) || id.parse::<i64>().unwrap_or_default() <= 0 {
        return Err(AppError::msg("Choose a numbered changelist."));
    }
    let fixes = records(connection, &["-Mj", "-ztag", "fixes", "-c", id, "-m", "51"])?;
    let mut jobs = Vec::new();
    for row in fixes.iter().take(50) {
        let key = row["Job"]
            .as_str()
            .filter(|key| valid_word(key))
            .ok_or_else(|| AppError::msg("Cannot read Perforce jobs."))?;
        jobs.push(P4Job {
            id: key.into(),
            status: row["Status"].as_str().unwrap_or_default().into(),
            description: String::new(),
        });
    }
    if !jobs.is_empty() {
        let sample = rows(connection, "", "1")?;
        let field = field_name(definition(&sample), "code:101", "Job");
        for group in jobs.chunks_mut(12) {
            let query = group
                .iter()
                .filter(|job| validate_job(&job.id).is_ok())
                .map(|job| format!("{field}={}", job.id))
                .collect::<Vec<_>>()
                .join(" | ");
            if query.is_empty() {
                continue;
            }
            let result = rows(connection, &query, "51")?;
            let description = field_name(definition(&result), "code:105", "Description");
            let status = field_name(definition(&result), "code:102", "Status");
            for job in group {
                if let Some(row) = result
                    .iter()
                    .find(|row| row[field].as_str() == Some(&job.id))
                {
                    job.description = row[description]
                        .as_str()
                        .unwrap_or_default()
                        .trim()
                        .chars()
                        .take(240)
                        .collect();
                    if let Some(value) = row[status].as_str() {
                        job.status = value.to_owned();
                    }
                }
            }
        }
    }
    Ok(P4JobPage {
        jobs,
        more: fixes.len() > 50,
    })
}

fn read_form(connection: &P4Connection, id: &str) -> AppResult<String> {
    if !id.bytes().all(|c| c.is_ascii_digit()) || id.parse::<i64>().unwrap_or_default() <= 0 {
        return Err(AppError::msg("Choose a numbered changelist."));
    }
    let spec = run(connection, &["change", "-s", "-o", id])?;
    if spec_field(&spec, "Change") != id
        || spec_field(&spec, "Status") != "pending"
        || spec_field(&spec, "User") != connection.user
        || spec_field(&spec, "Client") != connection.client
    {
        return Err(AppError::msg(
            "Choose your own pending changelist in this workspace.",
        ));
    }
    Ok(spec)
}

fn fingerprint(connection: &P4Connection, spec: &str) -> String {
    let mut hash = DefaultHasher::new();
    (
        &connection.port,
        &connection.user,
        &connection.client,
        &connection.root,
        spec,
    )
        .hash(&mut hash);
    format!("{:016x}", hash.finish())
}

pub fn change_jobs(connection: &P4Connection, id: &str) -> AppResult<P4ChangeJobs> {
    let spec = read_form(connection, id)?;
    let (statuses, default_status) = rows(connection, "", "1")
        .map(|records| fix_options(definition(&records)))
        .unwrap_or_default();
    Ok(P4ChangeJobs {
        fingerprint: fingerprint(connection, &spec),
        description: form_description(&spec),
        links: job_links(&spec)?,
        statuses,
        default_status,
    })
}

fn check_form(connection: &P4Connection, spec: &str, edit: &P4JobEdit) -> AppResult<()> {
    if fingerprint(connection, spec) != edit.fingerprint {
        return Err(AppError::StaleReview(
            "The changelist changed. Refresh and reopen it before saving.",
        ));
    }
    Ok(())
}

pub(super) fn edited_form(
    connection: &P4Connection,
    id: &str,
    edit: &P4JobEdit,
) -> AppResult<String> {
    let spec = read_form(connection, id)?;
    check_form(connection, &spec, edit)?;
    let current = job_links(&spec)?;
    if current == edit.links {
        return Ok(spec);
    }
    let existing: HashSet<_> = current.iter().map(|link| link.id.as_str()).collect();
    let mut seen = HashSet::new();
    let mut additions = Vec::new();
    let mut lines = Vec::new();
    for link in &edit.links {
        if !valid_word(&link.id)
            || !valid_word(&link.status)
            || link.status == "ignore"
            || !seen.insert(&link.id)
        {
            return Err(AppError::msg("Choose unique jobs and valid fix statuses."));
        }
        if !existing.contains(link.id.as_str()) {
            validate_job(&link.id)?;
            additions.push(link.id.as_str());
        }
        lines.push(format!("{} {}", link.id, link.status));
    }
    // A missing job can produce a warning while the change itself is saved.
    for batch in additions.chunks(3) {
        let page = search_jobs(connection, &batch.join("|"))?;
        if batch
            .iter()
            .any(|id| !page.jobs.iter().any(|job| job.id == *id))
        {
            return Err(AppError::StaleReview(
                "A job is no longer available. Refresh the job search.",
            ));
        }
    }
    if !additions.is_empty() {
        check_form(connection, &read_form(connection, id)?, edit)?;
    }
    Ok(set_block(&spec, "Jobs", &lines))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_renamed_status_and_fix_preset() {
        let definition =
            "Issue;code:101;;State;code:102;type:select;pre:active,fix/done;val:active/done;;";
        assert_eq!(field_name(definition, "code:101", "Job"), "Issue");
        assert_eq!(
            fix_options(definition),
            (
                vec!["active".into(), "done".into(), "same".into()],
                Some("done".into())
            )
        );
        assert_eq!(
            fix_options("Status;code:102;pre:open;val:open/closed;;")
                .1
                .as_deref(),
            Some("closed")
        );
        assert_eq!(fix_options("").1, None);
    }

    #[test]
    fn keeps_description_indentation_and_blank_lines() {
        let spec = "Description:\n\tSummary\n\t\n\t  details\n\nJobs:\n\tjob42 same\n";
        assert_eq!(form_description(spec), "Summary\n\n  details");
    }

    #[test]
    fn reads_fix_statuses_without_description_comments() {
        let spec = "Description:\n\tJobs: example\nJobs:\n\tABC-42 same\t# Issue summary\n\tjob21 suspended\nFiles:\n\t//depot/path # edit\n";
        let links = job_links(spec).unwrap();
        assert_eq!(links.len(), 2);
        assert_eq!(links[0].status, "same");
        assert_eq!(links[1].id, "job21");
        assert!(job_links("Jobs:\n\tABC-42 missing status\n").is_err());
    }
}
