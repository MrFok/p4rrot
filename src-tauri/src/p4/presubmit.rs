mod rules;
#[cfg(test)]
mod tests;

use super::{cli, workspace::env_for, P4Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::{Component, Path},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, &'static str>;
const SIDE: usize = 2 * 1024 * 1024;
const TOTAL: usize = 16 * 1024 * 1024;
const FILES: usize = 200;
const VERSION: &str = "local-1";

#[derive(Serialize, Deserialize, Copy, Clone, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Source {
    Opened,
    Shelved,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Member {
    path: String,
    action: String,
    kind: String,
    base: Option<u64>,
    mapping: String,
    unresolved: bool,
    excluded: Option<&'static str>,
    left_hash: Option<String>,
    right_hash: Option<String>,
    #[serde(skip)]
    text: Option<(String, String)>,
}

#[derive(Serialize)]
struct Finding {
    file: usize,
    line: Option<usize>,
    rule: &'static str,
    severity: &'static str,
    mode: &'static str,
    evidence: &'static str,
}
impl Finding {
    fn metadata(file: usize, rule: &'static str, severity: &'static str) -> Self {
        Self {
            file,
            rule,
            severity,
            line: None,
            mode: "metadata",
            evidence: "",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    snapshot_id: String,
    status: &'static str,
    files: Vec<Member>,
    findings: Vec<Finding>,
}

trait Reader {
    fn read(&self, args: &[&str], limit: usize) -> Result<Vec<u8>>;
    fn records(&self, args: &[&str]) -> Result<Vec<Value>> {
        let args = [&["-Mj", "-ztag"][..], args].concat();
        let bytes = self.read(&args, SIDE)?;
        let rows = serde_json::Deserializer::from_slice(&bytes)
            .into_iter::<Value>()
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| "read_failed")?;
        if args[2] == "opened"
            && rows.len() == 1
            && rows[0]["generic"] == 17
            && rows[0]["severity"] == 2
        {
            return Ok(vec![]);
        }
        if rows
            .iter()
            .any(|v| !v.is_object() || v.get("severity").is_some() || v.get("data").is_some())
        {
            return Err("read_failed");
        }
        Ok(rows)
    }
    fn one(&self, args: &[&str]) -> Result<Value> {
        let mut rows = self.records(args)?;
        if rows.len() != 1 {
            return Err("read_failed");
        }
        Ok(rows.pop().unwrap())
    }
}

struct PrivateReader<'a> {
    env: cli::P4Env,
    cancel: &'a AtomicBool,
}
impl Reader for PrivateReader<'_> {
    fn read(&self, args: &[&str], limit: usize) -> Result<Vec<u8>> {
        check(self.cancel)?;
        cli::private_review_read(&self.env, args, limit, self.cancel)
    }
}
fn check(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        Err("cancelled")
    } else {
        Ok(())
    }
}

fn field<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}
fn member(row: &Value, suffix: &str) -> Result<Member> {
    let get = |name: &str| field(row, &format!("{name}{suffix}"));
    let path = get("depotFile");
    super::history::exact_depot(path).map_err(|_| "invalid_path")?;
    if path.contains(['?', '\\', '\n', '\r', '\0']) || path.contains("%%") {
        return Err("invalid_path");
    }
    let action = get("action");
    Ok(Member {
        path: path.into(),
        action: action.into(),
        kind: get("type").into(),
        base: if action == "add" {
            None
        } else {
            get("rev").parse().ok().filter(|n| *n > 0)
        },
        ..Default::default()
    })
}

fn membership(p4: &impl Reader, c: &P4Connection, id: &str, source: Source) -> Result<Vec<Member>> {
    if (id == "default" && source != Source::Opened)
        || (id != "default"
            && (!id.bytes().all(|b| b.is_ascii_digit()) || id.parse::<u64>().unwrap_or(0) == 0))
        || [&c.user, &c.client, &c.port]
            .iter()
            .any(|s| s.trim().is_empty())
        || !Path::new(&c.root).is_absolute()
    {
        return Err("invalid_scope");
    }
    let info = p4.one(&["info"])?;
    if info["userName"] != c.user
        || info["clientStream"].as_str().filter(|s| !s.is_empty())
            != c.stream.as_deref().filter(|s| !s.is_empty())
        || info["clientName"] != c.client
        || fs::canonicalize(field(&info, "clientRoot")).map_err(|_| "invalid_scope")?
            != fs::canonicalize(&c.root).map_err(|_| "invalid_scope")?
    {
        return Err("invalid_scope");
    }
    let mut files = vec![];
    let stream = |row: &Value| Member {
        path: field(row, "stream").into(),
        action: "stream".into(),
        base: field(row, "streamHaveChange").parse().ok(),
        excluded: Some("stream_spec"),
        ..Default::default()
    };
    if id != "default" {
        let row = if source == Source::Shelved {
            p4.one(&["describe", "-S", "-s", id])?
        } else {
            p4.one(&["describe", "-s", id])?
        };
        if row["change"] != id
            || row["user"] != c.user
            || row["client"] != c.client
            || row["status"] != "pending"
        {
            return Err("invalid_scope");
        }
        if source == Source::Shelved {
            if row.get("stream").is_some() {
                files.push(stream(&row))
            }
            for key in row.as_object().ok_or("read_failed")?.keys() {
                if let Some(index) = key.strip_prefix("depotFile") {
                    files.push(member(&row, index)?);
                }
            }
        }
    }
    if source == Source::Opened {
        for row in p4.records(&["opened", "-c", id])? {
            let is_stream = row.get("stream").is_some() && row.get("depotFile").is_none();
            if (row["change"] != id
                && !(id == "default" && is_stream && row.get("change").is_none()))
                || (row["user"] != c.user && !(is_stream && row.get("user").is_none()))
                || (row["client"] != c.client && !(is_stream && row.get("client").is_none()))
            {
                return Err("invalid_scope");
            }
            if is_stream {
                files.push(stream(&row))
            } else {
                files.push(member(&row, "")?)
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    if files.windows(2).any(|w| w[0].path == w[1].path) {
        return Err("invalid_scope");
    }
    Ok(files)
}

fn disk(root: &Path, path: &Path, limit: usize) -> Result<Vec<u8>> {
    if !root.is_absolute() {
        return Err("invalid_path");
    }
    let relative = path.strip_prefix(root).map_err(|_| "invalid_path")?;
    let mut current = root.to_owned();
    reject_link(root)?;
    for component in relative.components() {
        let Component::Normal(name) = component else {
            return Err("invalid_path");
        };
        if name.to_string_lossy().contains(['*', '?', ':'])
            || name.to_string_lossy().contains("...")
        {
            return Err("invalid_path");
        }
        current.push(name);
        reject_link(&current)?;
    }
    let resolved = current.canonicalize().map_err(|_| "missing_file")?;
    if !resolved.starts_with(root.canonicalize().map_err(|_| "invalid_path")?)
        || !resolved.is_file()
    {
        return Err("invalid_path");
    }
    let file = fs::File::open(resolved).map_err(|_| "missing_file")?;
    let mut bytes = vec![];
    file.take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "read_failed")?;
    if bytes.len() > limit {
        return Err("oversized");
    }
    Ok(bytes)
}

fn reject_link(path: &Path) -> Result<()> {
    let meta = path.symlink_metadata().map_err(|_| "missing_file")?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("symlink");
        }
    }
    if meta.is_symlink() {
        return Err("symlink");
    }
    Ok(())
}

fn bounded_disk(root: &str, path: &str, limit: usize, cancel: &AtomicBool) -> Result<Vec<u8>> {
    let (send, recv) = std::sync::mpsc::channel();
    let (root, path) = (root.to_owned(), path.to_owned());
    let start = Instant::now();
    std::thread::spawn(move || {
        let _ = send.send(disk(Path::new(&root), Path::new(&path), limit));
    });
    loop {
        check(cancel)?;
        if start.elapsed() > Duration::from_secs(10) {
            return Err("timeout");
        }
        match recv.recv_timeout(Duration::from_millis(25)) {
            Ok(result) => return result,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(_) => return Err("read_failed"),
        }
    }
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn decode(bytes: Vec<u8>) -> Result<String> {
    if bytes.contains(&0) {
        return Err("binary");
    }
    String::from_utf8(bytes).map_err(|_| "invalid_utf8")
}

struct Capture<'a, R> {
    p4: &'a R,
    c: &'a P4Connection,
    id: &'a str,
    source: Source,
    cancel: &'a AtomicBool,
    remaining: usize,
}
impl<R: Reader> Capture<'_, R> {
    fn side(&mut self, spec: &str, local: bool) -> Result<Vec<u8>> {
        let limit = self.remaining.min(SIDE);
        if limit == 0 {
            return Err("budget_exceeded");
        }
        let result = if local {
            bounded_disk(&self.c.root, spec, limit, self.cancel)
        } else {
            self.p4.read(&["print", "-q", spec], limit)
        };
        let bytes = match result {
            Err("oversized") if limit < SIDE => return Err("budget_exceeded"),
            other => other?,
        };
        if bytes.len() > limit {
            return Err("oversized");
        }
        self.remaining -= bytes.len();
        Ok(bytes)
    }

    fn map_opened(&self, batch: &mut [Member]) -> Result<()> {
        let mut args = vec![
            "fstat",
            "-T",
            "depotFile,clientFile,action,change,haveRev,unresolved",
        ];
        args.extend(
            batch
                .iter()
                .filter(|m| m.excluded.is_none())
                .map(|m| m.path.as_str()),
        );
        if args.len() == 3 {
            return Ok(());
        }
        let mut by_path = HashMap::new();
        for stat in self.p4.records(&args)? {
            let path = field(&stat, "depotFile").to_owned();
            if path.is_empty() || by_path.insert(path, stat).is_some() {
                return Err("read_failed");
            }
        }
        for m in batch.iter_mut().filter(|m| m.excluded.is_none()) {
            let Some(stat) = by_path.remove(&m.path) else {
                m.excluded = Some("read_failed");
                continue;
            };
            if stat["action"] != m.action || stat["change"] != self.id {
                m.excluded = Some("read_failed");
                continue;
            }
            m.unresolved = stat.get("unresolved").is_some() && stat["unresolved"] != "0";
            m.mapping = field(&stat, "clientFile").into();
            m.base = if m.action == "add" {
                None
            } else {
                field(&stat, "haveRev").parse().ok().filter(|n| *n > 0)
            };
        }
        Ok(())
    }

    fn capture(&mut self, m: &mut Member) -> Result<()> {
        let path = &m.path;
        if !matches!(m.action.as_str(), "add" | "edit" | "delete") {
            return Err("move_or_integrate");
        }
        if m.kind.contains("symlink") {
            return Err("symlink");
        }
        if super::parse::file_type_is_binary(&m.kind) {
            return Err("binary");
        }
        if m.action != "add" && m.base.is_none() {
            return Err("missing_base");
        }
        let right = match (m.action.as_str(), self.source) {
            ("delete", _) => vec![],
            (_, Source::Opened) => self.side(&m.mapping, true)?,
            (_, Source::Shelved) => self.side(&format!("{path}@={}", self.id), false)?,
        };
        m.right_hash = Some(digest(&right));
        let left = match m.base {
            Some(rev) => self.side(&format!("{path}#{rev}"), false)?,
            None => vec![],
        };
        m.left_hash = Some(digest(&left));
        m.text = Some((decode(left)?, decode(right)?));
        Ok(())
    }

    fn run(mut self, selected_paths: &[String], recheck: Option<&str>) -> Result<Report> {
        let selected: HashSet<_> = selected_paths.iter().map(String::as_str).collect();
        if selected.is_empty() || selected.len() != selected_paths.len() {
            return Err("invalid_scope");
        }
        let mut files = membership(self.p4, self.c, self.id, self.source)?;
        files.retain(|file| file.action != "stream" && selected.contains(file.path.as_str()));
        if files.len() != selected.len() {
            return Err("selection_changed");
        }
        if self.source == Source::Opened {
            let count = files.len().min(FILES);
            for batch in files[..count].chunks_mut(24) {
                check(self.cancel)?;
                if let Err(reason) = self.map_opened(batch) {
                    for file in batch.iter_mut().filter(|m| m.excluded.is_none()) {
                        file.excluded = Some(reason);
                    }
                }
            }
        }
        for (i, m) in files.iter_mut().enumerate() {
            check(self.cancel)?;
            if i >= FILES || self.remaining == 0 {
                m.excluded = Some("budget_exceeded")
            } else if m.excluded.is_none() {
                m.excluded = self.capture(m).err()
            }
        }
        check(self.cancel)?;
        let manifest = serde_json::to_vec(&(VERSION, self.c, self.id, self.source, &files))
            .map_err(|_| "read_failed")?;
        let snapshot_id = digest(&manifest);
        let mut findings = vec![];
        if let Some(expected) = recheck {
            return Ok(Report {
                status: if expected == snapshot_id {
                    "current"
                } else {
                    "stale"
                },
                snapshot_id,
                files: vec![],
                findings,
            });
        }
        for (i, m) in files.iter_mut().enumerate() {
            if m.unresolved {
                findings.push(Finding::metadata(i, "unresolved", "error"))
            }
            if let Some((left, right)) = m.text.take() {
                m.excluded = rules::scan(i, Some(&left), &right, self.cancel, &mut findings).err();
                check(self.cancel)?;
            }
        }
        let status = if files.is_empty() {
            "empty"
        } else if files.iter().any(|m| m.excluded.is_some()) {
            "partial"
        } else {
            for (i, m) in files.iter().enumerate() {
                if m.action != "delete"
                    && rules::companion(&m.path).is_some_and(|test| {
                        !files.iter().any(|f| f.path == test && f.action != "delete")
                    })
                {
                    findings.push(Finding::metadata(i, "companion", "info"))
                }
            }
            if findings.is_empty() {
                "complete_clean"
            } else {
                "complete_with_findings"
            }
        };
        Ok(Report {
            snapshot_id,
            status,
            files,
            findings,
        })
    }
}

static RUNS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Default::default);

async fn execute(
    connection: P4Connection,
    change_id: String,
    source: Source,
    selected_paths: Vec<String>,
    run_id: String,
    expected: Option<String>,
) -> Result<Report> {
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut runs = RUNS.lock().map_err(|_| "failed")?;
        if run_id.is_empty() || runs.contains_key(&run_id) {
            return Err("failed");
        }
        runs.insert(run_id.clone(), cancel.clone());
    }
    let flag = cancel.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let reader = PrivateReader {
            env: env_for(&connection),
            cancel: &flag,
        };
        Capture {
            p4: &reader,
            c: &connection,
            id: &change_id,
            source,
            cancel: &flag,
            remaining: TOTAL,
        }
        .run(&selected_paths, expected.as_deref())
    })
    .await;
    RUNS.lock().map_err(|_| "failed")?.remove(&run_id);
    check(&cancel)?;
    result.map_err(|_| "failed")?
}

#[tauri::command]
pub(crate) async fn p4_presubmit_review(
    connection: P4Connection,
    change_id: String,
    source: Source,
    selected_paths: Vec<String>,
    run_id: String,
) -> Result<Report> {
    execute(connection, change_id, source, selected_paths, run_id, None).await
}
#[tauri::command]
pub(crate) async fn p4_presubmit_recheck(
    connection: P4Connection,
    change_id: String,
    source: Source,
    selected_paths: Vec<String>,
    run_id: String,
    snapshot_id: String,
) -> Result<bool> {
    match execute(
        connection,
        change_id,
        source,
        selected_paths,
        run_id,
        Some(snapshot_id),
    )
    .await
    {
        Ok(report) => Ok(report.status == "current"),
        Err("selection_changed") => Ok(false),
        Err(reason) => Err(reason),
    }
}
#[tauri::command]
pub(crate) fn p4_presubmit_cancel(run_id: String) {
    if let Ok(runs) = RUNS.lock() {
        if let Some(cancel) = runs.get(&run_id) {
            cancel.store(true, Ordering::Relaxed)
        }
    }
}

pub fn review_saved_file(root: &Path, path: &Path) -> Result<Report> {
    let bytes = bounded_disk(
        root.to_str().ok_or("invalid_path")?,
        path.to_str().ok_or("invalid_path")?,
        SIDE,
        &AtomicBool::new(false),
    )?;
    let snapshot_id = digest(
        &serde_json::to_vec(&(VERSION, "present", root, path, digest(&bytes)))
            .map_err(|_| "invalid_path")?,
    );
    let mut findings = vec![];
    rules::scan(
        0,
        None,
        &decode(bytes)?,
        &AtomicBool::new(false),
        &mut findings,
    )?;
    let file = Member {
        path: path.to_string_lossy().into_owned(),
        action: "present".into(),
        ..Default::default()
    };
    Ok(Report {
        snapshot_id,
        status: if findings.is_empty() {
            "complete_clean"
        } else {
            "complete_with_findings"
        },
        files: vec![file],
        findings,
    })
}
