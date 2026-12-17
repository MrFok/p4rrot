use super::{Finding, Result};
use regex::Regex;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    LazyLock,
};

static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}\b|(?:ghp_|github_pat_|glpat-|xox[baprs]-|[sr]k_live_)[a-zA-Z0-9_-]{10,})"
).unwrap()
});
static ASSIGN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r#"(?i)(?:^|[^\w]|_)(?:p4passwd|password|passwd|api[-_]?key|(?:access[-_]?)?token|secret)["']?\s*[:=]\s*(?:"([^"]{4,})"|'([^']{4,})'|([a-z0-9_+/=-]{8,})(?:\s|$|[,;]))"#
).unwrap()
});
static BLOCK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(?:DO\s+NOT\s+SUBMIT|NOCOMMIT)\b|\bdebugger\s*;").unwrap());

fn secret(line: &str) -> bool {
    TOKEN.is_match(line)
        || ASSIGN.captures_iter(line).any(|m| {
            let literal = m
                .iter()
                .skip(1)
                .flatten()
                .next()
                .unwrap()
                .as_str()
                .to_ascii_lowercase();
            ![
                "example",
                "dummy",
                "placeholder",
                "changeme",
                "replace",
                "your",
                "redacted",
                "getenv",
                "env(",
                "process.env",
                "os.environ",
                "$",
                "<",
                "{{",
                "xxxx",
                "****",
            ]
            .iter()
            .any(|s| literal.starts_with(s))
                && !matches!(
                    literal.as_str(),
                    "password" | "secret" | "undefined" | "null"
                )
        })
}

// Recover an exact longest common subsequence only within the changed window.
fn introduced(old: &[&str], new: &[&str], cancel: &AtomicBool) -> Result<Vec<bool>> {
    let mut changed = vec![false; new.len()];
    let start = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let end = old[start..]
        .iter()
        .rev()
        .zip(new[start..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let a = &old[start..old.len() - end];
    let b = &new[start..new.len() - end];
    let width = b.len() + 1;
    let size = (a.len() + 1).saturating_mul(width);
    if size > 4_000_000 {
        return Err("budget_exceeded");
    }
    let mut lengths = vec![0u32; size];
    for (i, x) in a.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        for (j, y) in b.iter().enumerate() {
            let k = (i + 1) * width + j + 1;
            lengths[k] = if x == y {
                lengths[k - width - 1] + 1
            } else {
                lengths[k - 1].max(lengths[k - width])
            };
        }
    }
    let (mut i, mut j) = (a.len(), b.len());
    while j > 0 {
        let k = i * width + j;
        if i > 0 && a[i - 1] == b[j - 1] {
            i -= 1;
            j -= 1
        } else if i > 0 && lengths[k - width] > lengths[k - 1] {
            i -= 1
        } else {
            j -= 1;
            changed[start + j] = true
        }
    }
    Ok(changed)
}

pub(super) fn scan(
    file: usize,
    before: Option<&str>,
    after: &str,
    cancel: &AtomicBool,
    findings: &mut Vec<Finding>,
) -> Result<()> {
    let lines = |s: &str| s.lines().take(100_001).count();
    if lines(after) > 100_000 || before.is_some_and(|s| lines(s) > 100_000) {
        return Err("budget_exceeded");
    }
    let new: Vec<_> = after.lines().collect();
    let changed = match before {
        Some(old) => introduced(&old.lines().collect::<Vec<_>>(), &new, cancel)?,
        None => vec![true; new.len()],
    };
    let mut group = None;
    let mut report = |rule, severity, line| {
        if findings.len() >= 5000 {
            return Err("budget_exceeded");
        }
        findings.push(Finding {
            file,
            line: Some(line),
            rule,
            severity,
            mode: if before.is_some() {
                "introduced"
            } else {
                "present"
            },
            evidence: if rule == "secret" { "[REDACTED]" } else { "" },
        });
        Ok(())
    };
    for (i, line) in new.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        if changed[i] {
            if secret(line) {
                report("secret", "error", i + 1)?
            }
            if BLOCK.is_match(line) {
                report("block", "warning", i + 1)?
            }
        }
        let marker = line.trim_end();
        if marker == "<<<<<<<" || marker.starts_with("<<<<<<< ") {
            group = Some((i, None))
        } else if marker == "=======" {
            if let Some((_, mid)) = &mut group {
                *mid = Some(i)
            }
        } else if marker == ">>>>>>>" || marker.starts_with(">>>>>>> ") {
            if let Some((start, Some(mid))) = group.take() {
                if let Some(first) = [start, mid, i].into_iter().find(|&n| changed[n]) {
                    report("conflict", "error", first + 1)?
                }
            }
        }
    }
    Ok(())
}

pub(super) fn companion(path: &str) -> Option<String> {
    let (stem, ext) = path.rsplit_once('.')?;
    (matches!(ext, "ts" | "tsx" | "js" | "jsx")
        && !stem.ends_with(".test")
        && !stem.ends_with(".spec")
        && !stem.ends_with(".d")
        && !path.contains("/__tests__/"))
    .then(|| format!("{stem}.test.{ext}"))
}
