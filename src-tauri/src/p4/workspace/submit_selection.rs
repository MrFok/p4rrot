use super::{run_ok, spec_field, valid_depot_path, AppError, AppResult, P4Env};
use crate::p4::stream_specs::stream_path;
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const INVALID: &str = "Select files from the current changelist and try again.";
const CHANGED: &str = "The changelist changed. Refresh it and review the selected files again.";
const STREAM_CHANGED: &str =
    "The changelist's stream changed. Refresh and review the changelist before submitting.";
const CONSENT: &str = "Confirm moving unchecked files to the default changelist before submitting.";
const SHELF: &str = "Cannot submit opened files while the changelist has a shelf.";
const UNSUPPORTED: &str =
    "Submit the whole changelist when it includes moves or a stream definition.";

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct P4SubmitSelection {
    pub selected_paths: Option<Vec<String>>,
    pub expected_paths: Option<Vec<String>>,
    pub expected_actions: Vec<String>,
    pub expected_stream: Option<String>,
    pub move_unchecked_to_default: Option<bool>,
}

pub(super) struct Selection<'a> {
    id: &'a str,
    selected: HashSet<&'a str>,
    expected: HashMap<&'a str, &'a str>,
    expected_stream: Option<&'a str>,
}

impl P4SubmitSelection {
    pub(super) fn validate<'a>(&'a self, id: &'a str) -> AppResult<Selection<'a>> {
        let move_unchecked = self.move_unchecked_to_default.unwrap_or(false);
        let expected_stream = self.expected_stream.as_deref();
        let (selected, expected_paths) = match (&self.selected_paths, &self.expected_paths) {
            (Some(selected), Some(expected)) => (paths(selected)?, expected),
            _ => return Err(AppError::msg(INVALID)),
        };
        if expected_paths.len() != self.expected_actions.len() {
            return Err(AppError::msg(INVALID));
        }
        let mut expected = HashMap::with_capacity(expected_paths.len());
        for (path, action) in expected_paths.iter().zip(&self.expected_actions) {
            if !valid_path(path)
                || action.trim().is_empty()
                || expected.insert(path.as_str(), action.as_str()).is_some()
            {
                return Err(AppError::msg(INVALID));
            }
        }
        if let Some(stream) = expected_stream {
            stream_path(stream)?;
        }
        if (selected.is_empty() && !expected.is_empty())
            || selected.iter().any(|path| !expected.contains_key(path))
            || (id != "default" && crate::p4::review::number(id)? != id)
        {
            return Err(AppError::msg(INVALID));
        }
        // Perforce reopens omitted numbered files in default even if submit later fails.
        if id != "default" && selected.len() < expected.len() && !move_unchecked {
            return Err(AppError::msg(CONSENT));
        }
        Ok(Selection {
            id,
            selected,
            expected,
            expected_stream,
        })
    }
}

impl Selection<'_> {
    fn partial(&self) -> bool {
        self.selected.len() < self.expected.len()
    }

    pub(super) fn prepare(&self, env: &P4Env, spec: &str) -> AppResult<String> {
        let default = self.id == "default";
        if spec_field(spec, "Change") != if default { "new" } else { self.id }
            || spec_field(spec, "Status") != if default { "new" } else { "pending" }
            || spec_field(spec, "User") != env.user
            || spec_field(spec, "Client") != env.client
        {
            return Err(AppError::msg(CHANGED));
        }
        let form = self.filter(spec)?;
        if !default {
            let raw = run_ok(env, &["-Mj", "-ztag", "describe", "-s", self.id], None)?;
            self.check_pending(env, &raw)?;
        }
        Ok(form)
    }

    fn check_pending(&self, env: &P4Env, raw: &str) -> AppResult<()> {
        let row: Value = serde_json::from_str(raw).map_err(|_| AppError::msg(CHANGED))?;
        if row["change"] != self.id
            || row["status"] != "pending"
            || row["client"] != env.client
            || row["user"] != env.user
            || row.get("severity").is_some()
        {
            return Err(AppError::msg(CHANGED));
        }
        if row.get("shelved").is_some() {
            return Err(AppError::msg(SHELF));
        }
        if self.partial() && row.get("stream").is_some() {
            return Err(AppError::msg(UNSUPPORTED));
        }
        let mut remaining = self.expected.clone();
        for (key, value) in row.as_object().ok_or_else(|| AppError::msg(CHANGED))? {
            if let Some(index) = key.strip_prefix("depotFile") {
                let path = value.as_str().ok_or_else(|| AppError::msg(CHANGED))?;
                let action = row[format!("action{index}")]
                    .as_str()
                    .ok_or_else(|| AppError::msg(CHANGED))?;
                if remaining.remove(path) != Some(action) {
                    return Err(AppError::msg(CHANGED));
                }
                if self.partial() {
                    check_action(action)?;
                }
            }
        }
        if !remaining.is_empty() {
            return Err(AppError::msg(CHANGED));
        }
        Ok(())
    }

    fn filter(&self, spec: &str) -> AppResult<String> {
        let mut remaining = self.expected.clone();
        let mut form = String::with_capacity(spec.len());
        let mut in_files = false;
        let mut found = false;
        let mut stream = None;
        for raw in spec.split_inclusive('\n') {
            let line = raw.trim_end_matches(['\n', '\r']);
            if line.contains(['\r', '\0']) {
                return Err(AppError::msg(CHANGED));
            }
            if !line.is_empty() && !line.starts_with([' ', '\t']) {
                in_files = line.starts_with("Files:");
                if in_files {
                    if found || line.trim_end() != "Files:" {
                        return Err(AppError::msg(CHANGED));
                    }
                    found = true;
                }
                if let Some(value) = line.strip_prefix("Stream:") {
                    if stream.replace(value.trim()).is_some() {
                        return Err(AppError::msg(STREAM_CHANGED));
                    }
                }
            } else if in_files && !line.is_empty() {
                let (path, action) = line
                    .strip_prefix('\t')
                    .and_then(|line| line.split_once("\t# "))
                    .ok_or_else(|| AppError::msg(CHANGED))?;
                if remaining.remove(path) != Some(action) {
                    return Err(AppError::msg(CHANGED));
                }
                if self.partial() {
                    check_action(action)?;
                }
                if !self.selected.contains(path) {
                    continue;
                }
            }
            form.push_str(raw);
        }
        if stream != self.expected_stream {
            return Err(AppError::msg(STREAM_CHANGED));
        }
        if stream.is_some() && self.partial() {
            return Err(AppError::msg(UNSUPPORTED));
        }
        if !remaining.is_empty() || (self.expected.is_empty() && stream.is_none()) {
            return Err(AppError::msg(CHANGED));
        }
        Ok(form)
    }
}

fn valid_path(path: &str) -> bool {
    valid_depot_path(path)
        && path.trim() == path
        && !path.contains("...")
        && !path.contains('\u{fffd}')
}

fn paths(paths: &[String]) -> AppResult<HashSet<&str>> {
    let mut unique = HashSet::new();
    for path in paths {
        if !valid_path(path) || !unique.insert(path.as_str()) {
            return Err(AppError::msg(INVALID));
        }
    }
    Ok(unique)
}

fn check_action(action: &str) -> AppResult<()> {
    match action {
        "add" | "edit" | "delete" | "branch" | "integrate" => Ok(()),
        "move/add" | "move/delete" => Err(AppError::msg(UNSUPPORTED)),
        _ => Err(AppError::msg(CHANGED)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FORM: &str = "Description:\r\n\tFiles:\r\n\t//depot/b\t# edit\r\n\r\nFiles:\r\n\t//depot/b\t# edit\r\n\t//depot/a file\t# add\r\n\r\nJobs:\r\n\tissue same\r\n";

    fn selection(selected: &[String], expected: &[String]) -> P4SubmitSelection {
        P4SubmitSelection {
            selected_paths: Some(selected.to_vec()),
            expected_paths: Some(expected.to_vec()),
            expected_actions: expected
                .iter()
                .map(|path| if path == "//depot/b" { "edit" } else { "add" }.to_owned())
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn requires_both_lists_with_unique_exact_paths() {
        let all = ["//depot/a file", "//depot/b"].map(String::from);
        let mut request = P4SubmitSelection::default();
        assert!(request.validate("default").is_err());
        request.selected_paths = Some(all.to_vec());
        assert!(request.validate("default").is_err());
        request.expected_paths = request.selected_paths.take();
        assert!(request.validate("default").is_err());
        request.selected_paths = Some(all.to_vec());
        assert!(request.validate("default").is_err());
        request.expected_actions = vec!["add".into(), "".into()];
        assert!(request.validate("default").is_err());
        assert!(selection(&[], &all).validate("default").is_err());
        assert!(selection(&all[..1], &all).validate("42").is_err());
        for path in [
            "//depot/B",
            "//depot/...",
            "//depot/b#1",
            "//depot/b\n",
            "b",
        ] {
            let other = [path.to_string()];
            assert!(selection(&other, &all).validate("default").is_err());
        }
        let duplicate = [all[0].clone(), all[0].clone()];
        assert!(selection(&duplicate, &all).validate("default").is_err());
        assert!(selection(&all[..1], &duplicate)
            .validate("default")
            .is_err());
    }

    #[test]
    fn filters_only_server_file_rows_and_rejects_stale_or_ambiguous_forms() {
        let all = ["//depot/a file", "//depot/b"].map(String::from);
        let mut request = selection(&all[..1], &all);
        request.move_unchecked_to_default = Some(true);
        let subset = request.validate("42").unwrap();
        assert_eq!(
            subset.filter(FORM).unwrap(),
            FORM.replace("\r\nFiles:\r\n\t//depot/b\t# edit\r\n", "\r\nFiles:\r\n")
        );
        for changed in [
            FORM.replace("//depot/b", "//depot/c"),
            FORM.replace("\t//depot/b\t# edit\r\n", ""),
            FORM.replace("# edit", "# move/delete"),
            FORM.replace("# edit", "# delete"),
            FORM.replace("# add", "# edit"),
            FORM.replace("# add", "# move/add"),
            format!("Stream:\t//streams/main\n{FORM}"),
            format!("{FORM}Files:\n\t//depot/extra\t# edit\n"),
            format!("{FORM}\tbad\rFiles:\n"),
        ] {
            assert!(subset.filter(&changed).is_err());
        }
        let mut request = selection(&all, &all);
        for id in ["default", "42"] {
            let full = request.validate(id).unwrap();
            assert!(full.filter(&FORM.replace("# edit", "# delete")).is_err());
        }
        let moves = FORM
            .replace("# edit", "# move/delete")
            .replace("# add", "# move/add");
        request.expected_actions = vec!["move/add".into(), "move/delete".into()];
        let full = request.validate("42").unwrap();
        assert_eq!(full.filter(&moves).unwrap(), moves);
        request.selected_paths.as_mut().unwrap().pop();
        assert!(request.validate("default").unwrap().filter(&moves).is_err());
    }

    #[test]
    fn matches_the_reviewed_stream_exactly_including_absence() {
        let mut request: P4SubmitSelection = serde_json::from_value(serde_json::json!({
            "selectedPaths": ["//depot/a file", "//depot/b"],
            "expectedPaths": ["//depot/a file", "//depot/b"],
            "expectedActions": ["add", "edit"],
            "expectedStream": "//streams/main",
            "moveUncheckedToDefault": true
        }))
        .unwrap();
        let stream = "Stream:\t//streams/main\r\n";
        let form = format!("{stream}{FORM}");
        let full = request.validate("42").unwrap();
        assert_eq!(full.filter(&form).unwrap(), form);
        for stale in [
            FORM.to_owned(),
            form.replace("main", "Main"),
            format!("{stream}{form}"),
            format!("Stream:\t\r\n{FORM}"),
        ] {
            assert_eq!(full.filter(&stale).unwrap_err().to_string(), STREAM_CHANGED);
        }
        request.expected_stream = None;
        let files = request.validate("42").unwrap();
        assert_eq!(files.filter(FORM).unwrap(), FORM);
        assert_eq!(files.filter(&form).unwrap_err().to_string(), STREAM_CHANGED);
        request.expected_stream = Some("//streams/main".into());
        request.selected_paths.as_mut().unwrap().pop();
        let partial = request.validate("42").unwrap();
        assert_eq!(partial.filter(&form).unwrap_err().to_string(), UNSUPPORTED);
    }

    #[test]
    fn stream_only_submit_requires_a_reviewed_path_and_both_empty_lists() {
        let stream = "Stream:\t//streams/main\n";
        let mut request = selection(&[], &[]);
        let empty = request.validate("default").unwrap();
        assert!(empty.filter("").is_err());
        assert!(empty.filter(FORM).is_err());
        assert!(empty.filter(stream).is_err());
        request.expected_stream = Some("//streams/main".into());
        let reviewed = request.validate("default").unwrap();
        assert_eq!(reviewed.filter(stream).unwrap(), stream);
        assert!(reviewed.filter("").is_err());
        assert!(reviewed.filter("Stream:\t//streams/other\n").is_err());
        request.selected_paths = None;
        request.expected_paths = None;
        assert!(request.validate("default").is_err());
    }
}
