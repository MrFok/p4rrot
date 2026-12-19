//! A resumable workspace walk. Each open Files view owns its cursor and closes
//! it when the query changes, including while a status command is running.
use super::*;
use crate::activity;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};

const PAGE_SIZE: usize = 200;
const ENTRIES_PER_SCAN: usize = 1024;

fn append_search_key(key: &mut String, text: &str) {
    if text.is_ascii() {
        let start = key.len();
        key.push_str(text);
        key[start..].make_ascii_lowercase();
    } else {
        // A substring may end at a sigma that is medial in the full filename.
        key.extend(text.chars().flat_map(char::to_lowercase).map(|c| match c {
            'ς' => 'σ',
            _ => c,
        }));
    }
}

pub(super) struct Walker {
    root: Option<PathBuf>,
    directories: VecDeque<PathBuf>,
    current: Option<fs::ReadDir>,
    query: String,
    relative_to: Option<PathBuf>,
    candidate: String,
    prefix_len: usize,
    skipped: usize,
    generated: usize,
    published: bool,
}

impl Walker {
    pub(super) fn new(root: PathBuf, query: &str) -> Self {
        let mut needle = String::new();
        append_search_key(&mut needle, &query.trim().replace('\\', "/"));
        Self {
            relative_to: needle.contains('/').then(|| root.clone()),
            root: Some(root),
            directories: VecDeque::new(),
            current: None,
            query: needle,
            candidate: String::new(),
            prefix_len: 0,
            skipped: 0,
            generated: 0,
            published: false,
        }
    }

    fn matches(&mut self, name: &str) -> bool {
        self.candidate.truncate(self.prefix_len);
        if cfg!(unix) && self.relative_to.is_some() && name.contains('\\') {
            append_search_key(&mut self.candidate, &name.replace('\\', "/"));
        } else {
            append_search_key(&mut self.candidate, name);
        }
        self.candidate.contains(&self.query)
    }

    pub(super) fn page(&mut self, cancelled: &AtomicBool) -> AppResult<(Vec<P4DirEntry>, bool)> {
        let mut hits = Vec::new();
        if self.query.is_empty() {
            return Ok((hits, false));
        }
        let mut scanned = 0;
        // Sparse queries can show their first matches before the entire tree is walked.
        while hits.len() < PAGE_SIZE
            && (self.published || hits.is_empty() || scanned < ENTRIES_PER_SCAN)
        {
            if cancelled.load(Ordering::Relaxed) {
                return Err(AppError::cancelled());
            }
            let Some(read) = self.current.as_mut() else {
                if let Some(root) = self.root.take() {
                    self.current = Some(fs::read_dir(root)?);
                    continue;
                }
                let Some(dir) = self.directories.pop_front() else {
                    return Ok((hits, false));
                };
                if fs::symlink_metadata(&dir).is_ok_and(|meta| meta.is_dir()) {
                    if let Some(root) = &self.relative_to {
                        let Ok(relative) = dir.strip_prefix(root) else {
                            continue;
                        };
                        self.candidate.clear();
                        append_search_key(
                            &mut self.candidate,
                            &relative.to_string_lossy().replace('\\', "/"),
                        );
                        self.candidate.push('/');
                        self.prefix_len = self.candidate.len();
                    }
                    match fs::read_dir(dir) {
                        Ok(read) => self.current = Some(read),
                        Err(_) => self.skipped += 1,
                    }
                } else {
                    self.skipped += 1;
                }
                continue;
            };
            let Some(entry) = read.next() else {
                self.current = None;
                continue;
            };
            scanned += 1;
            let Ok(entry) = entry else {
                self.skipped += 1;
                continue;
            };
            let Ok(kind) = entry.file_type() else {
                self.skipped += 1;
                continue;
            };
            if kind.is_symlink() {
                self.skipped += 1;
                continue;
            }
            let file_name = entry.file_name();
            let name = file_name.to_string_lossy();
            if kind.is_dir() {
                if generated_dir(&name) {
                    self.generated += 1;
                } else {
                    self.directories.push_back(entry.path());
                }
            }
            if self.matches(&name) {
                let mut hit = plain_dir(&name, &entry.path());
                hit.dir = kind.is_dir();
                hits.push(hit);
            }
        }
        self.published = true;
        Ok((hits, true))
    }
}

pub struct WorkspaceSearch {
    connection: P4Connection,
    walker: Mutex<Walker>,
    cancelled: AtomicBool,
    activity: String,
}

impl WorkspaceSearch {
    pub fn new(connection: P4Connection, query: &str) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        Self {
            walker: Mutex::new(Walker::new(PathBuf::from(&connection.root), query)),
            connection,
            activity: format!("workspace-search-{}", NEXT.fetch_add(1, Ordering::Relaxed)),
            cancelled: false.into(),
        }
    }

    pub fn page(&self, names: impl FnOnce(&P4FileSearch)) -> AppResult<P4FileSearch> {
        activity::with_cancel(Some(&self.activity), || {
            let root = Path::new(&self.connection.root);
            if !root.is_dir() {
                return Err(AppError::msg("Workspace folder was not found."));
            }
            let mut walker = self.walker.lock().unwrap_or_else(|e| e.into_inner());
            let (mut hits, truncated) = walker.page(&self.cancelled)?;
            let skipped = walker.skipped;
            let generated = walker.generated;
            drop(walker);
            include_search_parents(root, &mut hits);
            let mut page = P4FileSearch {
                skipped,
                generated,
                hits,
                truncated,
                scope: String::new(),
            };
            names(&page);
            activity::check_cancelled()?;
            annotate_ignored(&env_for(&self.connection), &mut page.hits);
            activity::check_cancelled()?;
            let (mut files, dirs): (Vec<_>, Vec<_>) =
                page.hits.into_iter().partition(|hit| !hit.dir);
            annotate_paths(&self.connection, &mut files);
            activity::check_cancelled()?;
            files.extend(dirs);
            clear_versioned_ignores(&mut files);
            page.hits = files;
            Ok(page)
        })
    }
}

impl tauri::Resource for WorkspaceSearch {
    fn close(self: Arc<Self>) {
        self.cancelled.store(true, Ordering::Relaxed);
        activity::cancel_activity(&self.activity);
    }
}

#[cfg(test)]
mod traversal_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    #[test]
    fn reports_skipped_generated_and_disappearing_directories() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("Binaries")).unwrap();
        fs::write(root.path().join("Binaries/asset.bin"), []).unwrap();
        let mut walk = Walker::new(root.path().into(), "asset");
        walk.directories.push_back(root.path().join("vanished"));
        let (hits, more) = walk.page(&false.into()).unwrap();
        assert!(!more && hits.is_empty());
        assert_eq!((walk.generated, walk.skipped), (1, 1));
    }

    #[test]
    fn pages_resume_at_the_next_entry_and_observe_cancellation() {
        let root = tempfile::tempdir().unwrap();
        for index in 0..(PAGE_SIZE + 13) {
            fs::write(root.path().join(format!("asset-{index}")), []).unwrap();
        }
        let mut walk = Walker::new(root.path().into(), "ASSET");
        let (first, more) = walk.page(&false.into()).unwrap();
        assert!(more);
        assert_eq!(first.len(), PAGE_SIZE);
        assert!(walk.page(&true.into()).unwrap_err().is_cancelled());
        let (last, more) = walk.page(&false.into()).unwrap();
        assert!(!more);
        assert_eq!(last.len(), 13);
        assert_eq!(
            first
                .into_iter()
                .chain(last)
                .map(|hit| hit.path)
                .collect::<BTreeSet<_>>()
                .len(),
            PAGE_SIZE + 13
        );
    }
}
