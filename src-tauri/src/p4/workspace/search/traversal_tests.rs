use super::*;
use std::collections::BTreeSet;
use std::time::{Duration, Instant};
use tempfile::TempDir;

struct Manifest {
    root: TempDir,
    all: Vec<PathBuf>,
    duplicates: Vec<PathBuf>,
    unicode: Vec<PathBuf>,
}

impl Manifest {
    fn create(files: usize) -> Self {
        let root = tempfile::tempdir().unwrap();
        let mut all = Vec::with_capacity(files);
        let mut duplicates = Vec::new();
        let mut unicode = Vec::new();
        for index in 0..files {
            let folder = PathBuf::from(format!("zone-{:04}", index / 100)).join("models");
            let path = match index % 100 {
                0 => {
                    fs::create_dir_all(root.path().join(&folder)).unwrap();
                    let path = folder.join("asset-shared.bin");
                    duplicates.push(path.clone());
                    path
                }
                1 => {
                    let path =
                        folder.join("asset-\u{6a21}\u{578b}-\u{41b}\u{443}\u{43d}\u{430}.bin");
                    unicode.push(path.clone());
                    path
                }
                _ => folder.join(format!("asset-{index:05}.bin")),
            };
            fs::File::create_new(root.path().join(&path)).unwrap();
            all.push(path);
        }
        Self {
            root,
            all,
            duplicates,
            unicode,
        }
    }

    fn search(&self, query: &str) -> WorkspaceSearch {
        WorkspaceSearch::new(
            P4Connection {
                root: self.root.path().to_str().unwrap().into(),
                port: String::new(),
                user: String::new(),
                client: String::new(),
                charset: String::new(),
                stream: None,
                server: String::new(),
            },
            query,
        )
    }

    fn check(&self, pass: &str) {
        let cases: [(&str, &[PathBuf]); 7] = [
            (" ASSET- ", &self.all),
            ("shared.bin", &self.duplicates),
            ("zone-0000/models/asset-shared", &self.duplicates[..1]),
            (r"Models\asset-00002", &self.all[2..3]),
            (
                "\u{6a21}\u{578b}-\u{41b}\u{423}\u{41d}\u{410}",
                &self.unicode,
            ),
            ("asset-00002.bin", &self.all[2..3]),
            ("\u{6a21}\u{578b}-\u{706b}\u{661f}", &[]),
        ];
        for (query, expected) in cases {
            let mut remaining = expected.iter().cloned().collect::<BTreeSet<_>>();
            let search = self.search(query);
            let mut pages = 0;
            let mut first = Duration::ZERO;
            let mut total = Duration::ZERO;
            loop {
                // Stop at the names boundary, before Perforce ignore/status calls.
                let start = Instant::now();
                let (mut hits, more) = search
                    .walker
                    .lock()
                    .unwrap()
                    .page(&search.cancelled)
                    .unwrap();
                let matches = hits.len();
                include_search_parents(self.root.path(), &mut hits);
                let elapsed = start.elapsed();
                total += elapsed;
                pages += 1;
                if pages == 1 {
                    first = elapsed;
                }
                assert!(matches <= PAGE_SIZE);
                assert!(!more || matches > 0, "empty continuation for {query}");
                self.check_page(query, &hits, matches, &mut remaining);
                if !more {
                    break;
                }
            }
            assert!(
                remaining.is_empty(),
                "{query} missed {:?}",
                remaining.first()
            );
            eprintln!(
                "workspace files={} pass={pass} query={query:?} hits={} pages={pages} first={first:?} total={total:?}",
                self.all.len(),
                expected.len()
            );
        }
    }

    fn check_page(
        &self,
        query: &str,
        hits: &[P4DirEntry],
        matches: usize,
        remaining: &mut BTreeSet<PathBuf>,
    ) {
        let mut parents = BTreeSet::new();
        let mut folders = BTreeSet::new();
        for hit in hits {
            let path = Path::new(&hit.path).strip_prefix(self.root.path()).unwrap();
            if hit.dir {
                assert!(folders.insert(path), "duplicate parent {path:?}");
            } else {
                assert!(
                    remaining.remove(path),
                    "unexpected or repeated {query}: {path:?}"
                );
                parents.extend(
                    path.ancestors()
                        .skip(1)
                        .filter(|p| !p.as_os_str().is_empty()),
                );
            }
        }
        assert_eq!(folders, parents);
        assert_eq!(hits.len(), matches + folders.len());
    }
}

#[test]
fn manifest_matches_exact_paths_and_parents() {
    Manifest::create(PAGE_SIZE).check("test");
}

#[test]
fn unicode_substrings_match_across_word_and_directory_boundaries() {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("ΦΩΣ").join("\u{6a21}\u{578b}");
    fs::create_dir_all(&directory).unwrap();
    let path = directory.join("ΚΟΣΜΟΣ-İ.bin");
    fs::write(&path, []).unwrap();

    for query in [
        "ΚΟΣ",
        "κοσμοσ",
        "κοσμος",
        "i\u{307}.bin",
        "ωσ\\\u{6a21}\u{578b}/κοσ",
    ] {
        let (hits, more) = Walker::new(root.path().into(), query)
            .page(&false.into())
            .unwrap();
        assert!(!more);
        assert_eq!(hits.len(), 1, "{query}");
        assert_eq!(Path::new(&hits[0].path), path);
    }
}

#[test]
fn path_matches_keep_the_directory_across_pages_and_reset_for_siblings() {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("Region").join("Models");
    let sibling = root.path().join("Other").join("Models");
    fs::create_dir_all(&directory).unwrap();
    fs::create_dir_all(&sibling).unwrap();
    fs::write(sibling.join("asset.bin"), []).unwrap();
    let mut remaining = BTreeSet::new();
    for index in 0..=PAGE_SIZE {
        let path = directory.join(format!("asset-{index}.bin"));
        fs::write(&path, []).unwrap();
        remaining.insert(path);
    }

    let mut walk = Walker::new(root.path().into(), r" GION\Models/ ");
    for (count, expected_more) in [(PAGE_SIZE, true), (1, false)] {
        let (hits, more) = walk.page(&false.into()).unwrap();
        assert_eq!((hits.len(), more), (count, expected_more));
        for hit in hits {
            assert!(remaining.remove(Path::new(&hit.path)));
        }
    }
    assert!(remaining.is_empty());
}

#[test]
fn closing_a_full_page_cursor_cancels_the_next_request() {
    let manifest = Manifest::create(PAGE_SIZE + 1);
    let search = Arc::new(manifest.search("asset"));
    let (hits, more) = search
        .walker
        .lock()
        .unwrap()
        .page(&search.cancelled)
        .unwrap();
    assert_eq!(hits.len(), PAGE_SIZE);
    assert!(more);
    tauri::Resource::close(search.clone());
    let error = search
        .page(|_| panic!("published after close"))
        .unwrap_err();
    assert!(error.is_cancelled());
}

#[test]
#[ignore = "creates 10,000 temporary files; set REBASERAVEN_SEARCH_FILES=100000 for 100k"]
fn bench_workspace_search_traversal() {
    let files = match std::env::var("REBASERAVEN_SEARCH_FILES").as_deref() {
        Err(std::env::VarError::NotPresent) | Ok("10000") => 10_000,
        Ok("100000") => 100_000,
        _ => panic!("REBASERAVEN_SEARCH_FILES must be 10000 or 100000"),
    };
    let manifest = Manifest::create(files);
    // Cold means first traversal after fixture creation; OS caches are not flushed.
    manifest.check("cold");
    manifest.check("warm");
}
