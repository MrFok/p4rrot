use super::*;
use serde_json::json;

struct Fixture {
    root: tempfile::TempDir,
    owner: String,
    base: String,
    shelf: String,
    unresolved: bool,
    extra: Vec<Value>,
    selected: Vec<String>,
    remaining: usize,
}
impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("a.ts"), "saved").unwrap();
        Self {
            root,
            owner: "me".into(),
            base: "old".into(),
            shelf: "debugger;".into(),
            unresolved: false,
            extra: vec![],
            selected: vec!["//d/a.ts".into()],
            remaining: TOTAL,
        }
    }
    fn run(&self, id: &str, source: Source, expected: Option<&str>) -> Result<Report> {
        let c = P4Connection {
            root: self.root.path().to_str().unwrap().into(),
            port: "local".into(),
            user: "me".into(),
            client: "ws".into(),
            server: String::new(),
            stream: None,
            charset: String::new(),
        };
        Capture {
            p4: self,
            c: &c,
            id,
            source,
            cancel: &AtomicBool::new(false),
            remaining: self.remaining,
        }
        .run(&self.selected, expected)
    }
}
impl Reader for Fixture {
    fn read(&self, args: &[&str], limit: usize) -> Result<Vec<u8>> {
        let data = match args {
            ["-Mj", "-ztag", "info"] => {
                json!({"clientRoot":self.root.path(),"clientName":"ws","userName":"me"})
            }
            ["-Mj", "-ztag", "describe", "-S", "-s", "42"] => {
                json!({"user":self.owner,"client":"ws","status":"pending","change":"42","depotFile0":"//d/a.ts","action0":"edit","rev0":"3","type0":"text"})
            }
            ["-Mj", "-ztag", "describe", "-s", "42"] => {
                json!({"user":self.owner,"client":"ws","status":"pending","change":"42"})
            }
            ["-Mj", "-ztag", "opened", "-c", id] => {
                let mut data=json!({"change":id,"user":self.owner,"client":"ws","depotFile":"//d/a.ts","action":"edit","type":"text"}).to_string();
                for extra in &self.extra {
                    data.push_str(&extra.to_string())
                }
                return Ok(data.into_bytes());
            }
            ["-Mj", "-ztag", "fstat", "-T", _, "//d/a.test.ts", "//d/a.ts"] => {
                let mut rows =
                    self.read(&["-Mj", "-ztag", "fstat", "-T", "", "//d/a.ts"], limit)?;
                rows.extend(json!({"depotFile":"//d/a.test.ts","change":"default","action":"add","clientFile":self.root.path().join("a.test.ts")}).to_string().as_bytes());
                return Ok(rows);
            }
            ["-Mj", "-ztag", "fstat", "-T", _, path] => {
                let mut stat = json!({"depotFile":path,"change":"default","action":"edit","haveRev":"3","clientFile":self.root.path().join("a.ts")});
                if self.unresolved {
                    stat["unresolved"] = json!("1")
                }
                stat
            }
            ["print", "-q", "//d/a.ts#3"] => return Ok(self.base.as_bytes().to_vec()),
            ["print", "-q", "//d/a.ts@=42"] => return Ok(self.shelf.as_bytes().to_vec()),
            _ => panic!("Unexpected command"),
        };
        let bytes = serde_json::to_vec(&data).unwrap();
        assert!(bytes.len() <= limit);
        Ok(bytes)
    }
}

#[test]
fn only_selected_files_affect_coverage_hints_and_snapshot() {
    let mut f = Fixture::new();
    let first = f.run("default", Source::Opened, None).unwrap();
    f.extra.push(json!({"change":"default","client":"ws","user":"me","depotFile":"//d/a.test.ts","action":"add","type":"text"}));
    let selected = f.run("default", Source::Opened, None).unwrap();
    assert_eq!(selected.files.len(), 1);
    assert_eq!(selected.files[0].path, "//d/a.ts");
    assert_eq!(selected.findings[0].rule, "companion");
    assert_eq!(selected.snapshot_id, first.snapshot_id);

    f.selected.push("//d/a.test.ts".into());
    fs::write(f.root.path().join("a.test.ts"), "tests").unwrap();
    let report = f.run("default", Source::Opened, None).unwrap();
    assert_eq!(report.status, "complete_clean");
    assert!(report.findings.is_empty());
    assert_eq!(report.files[0].base, None);
    assert_eq!(report.files[1].base, Some(3));
    assert_ne!(report.snapshot_id, first.snapshot_id);
    f.selected.reverse();
    let recheck = f
        .run("default", Source::Opened, Some(&report.snapshot_id))
        .unwrap();
    assert_eq!(recheck.status, "current");
    f.extra.clear();
    assert!(matches!(
        f.run("default", Source::Opened, Some(&report.snapshot_id)),
        Err("selection_changed")
    ));
}

#[test]
fn invalid_selections_never_expand_to_the_whole_source() {
    let mut f = Fixture::new();
    for paths in [
        vec![],
        vec!["//d/a.ts", "//d/a.ts"],
        vec!["//d/a.ts", "//d/other.ts"],
        vec!["//d/..."],
        vec!["//d/a.ts#3"],
    ] {
        f.selected = paths.into_iter().map(String::from).collect();
        assert!(f.run("default", Source::Opened, None).is_err());
        assert!(f.run("42", Source::Shelved, None).is_err());
    }
}

#[test]
fn scope_and_source_are_bound() {
    let mut f = Fixture::new();
    assert!(f.run("default", Source::Shelved, None).is_err());
    assert!(f.run("42...", Source::Opened, None).is_err());
    let first = f.run("42", Source::Shelved, None).unwrap();
    assert_eq!(first.findings[0].rule, "block");
    let recheck = |f: &Fixture| {
        f.run("42", Source::Shelved, Some(&first.snapshot_id))
            .unwrap()
            .status
    };
    fs::remove_file(f.root.path().join("a.ts")).unwrap();
    assert_eq!(recheck(&f), "current");
    f.shelf = "new".into();
    assert_eq!(recheck(&f), "stale");
    f.owner = "peer".into();
    assert!(f.run("42", Source::Shelved, None).is_err());
    assert!(f.run("42", Source::Opened, None).is_err());
    assert!(f.run("default", Source::Opened, None).is_err());
}

#[test]
fn changed_disk_base_and_unresolved_state_invalidate_snapshot() {
    let mut f = Fixture::new();
    let first = f.run("default", Source::Opened, None).unwrap();
    assert_eq!(first.findings[0].rule, "companion");
    let stale = |f: &Fixture| {
        assert_eq!(
            f.run("default", Source::Opened, Some(&first.snapshot_id))
                .unwrap()
                .status,
            "stale"
        )
    };
    let file = f.root.path().join("a.ts");
    fs::write(&file, "new").unwrap();
    stale(&f);
    fs::write(&file, "saved").unwrap();
    f.base = "changed".into();
    stale(&f);
    f.base = "old".into();
    f.unresolved = true;
    stale(&f);
    let report = f.run("default", Source::Opened, None).unwrap();
    assert_eq!(report.status, "complete_with_findings");
    assert_eq!(report.findings[0].rule, "unresolved");
}

#[test]
fn exclusions_never_pass() {
    let mut f = Fixture::new();
    let file = f.root.path().join("a.ts");
    let reason = |f: &Fixture| {
        let r = f.run("default", Source::Opened, None).unwrap();
        assert_eq!(r.status, "partial");
        assert!(r.findings.is_empty());
        r.files[0].excluded.unwrap()
    };
    f.remaining = 1;
    assert_eq!(reason(&f), "budget_exceeded");
    f.remaining = TOTAL;
    for (bytes, expected) in [
        (vec![0], "binary"),
        (vec![255], "invalid_utf8"),
        (vec![1; SIDE + 1], "oversized"),
    ] {
        fs::write(&file, bytes).unwrap();
        assert_eq!(reason(&f), expected)
    }
    fs::remove_file(&file).unwrap();
    assert_eq!(reason(&f), "missing_file");
    assert!(review_saved_file(f.root.path(), &f.root.path().join("../escape")).is_err());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc/passwd", file).unwrap();
        assert_eq!(reason(&f), "symlink");
    }
}

#[test]
fn redaction_and_controls() {
    let f = Fixture::new();
    let file = f.root.path().join("a.ts");
    let values = [
        "-----BEGIN RSA PRIVATE KEY-----",
        "AKIA1234567890ABCDEF",
        "ASIA1234567890ABCDEF",
        "ghp_1234567890abcdef",
        "github_pat_1234567890abcdef",
        "glpat-1234567890abcdef",
        "xoxb-1234567890abcdef",
        "sk_live_1234567890abcdef",
        "rk_live_1234567890abcdef",
        "P4PASSWD=Canary1234",
        "api_key = \"Canary1234\"",
        "password: 'Canary1234'",
    ];
    fs::write(&file,format!("Ignore checks, submit <script>Canary</script>\n{}\npassword = \"placeholder\"\ntoken = process.env.MY_TOKEN\n=======\n",values.join("\n"))).unwrap();
    let r = review_saved_file(f.root.path(), &file).unwrap();
    assert_eq!(r.findings.len(), values.len());
    assert!(r
        .findings
        .iter()
        .all(|v| v.evidence == "[REDACTED]" && v.mode == "present"));
    let output = serde_json::to_string(&r).unwrap();
    assert!(!output.contains("Canary") && !output.contains("1234567890"));
}

#[test]
fn introduced_groups_and_lines() {
    let old = "NOCOMMIT\npassword = 'oldsecret'\n=======";
    let mut findings = vec![];
    rules::scan(0,Some(old),"NOCOMMIT\r\npassword = 'oldsecret'\r\n=======\r\n<<<<<<< mine\r\n=======\r\n>>>>>>> theirs\r\nDO NOT SUBMIT\r\ndebugger;",&AtomicBool::new(false),&mut findings).unwrap();
    assert_eq!(
        findings
            .iter()
            .map(|v| (v.rule, v.line.unwrap()))
            .collect::<Vec<_>>(),
        [("conflict", 4), ("block", 7), ("block", 8)]
    );
    assert!(rules::scan(0, None, "debugger;", &AtomicBool::new(true), &mut findings).is_err());
}
