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
        Self::populate(tempfile::tempdir().unwrap(), files)
    }

    fn populate(root: TempDir, files: usize) -> Self {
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

#[test]
#[ignore = "npm run test:p4 -- --search creates an isolated client and depot"]
fn bench_isolated_search() {
    let root = std::env::var("P4RROT_TEST_ROOT").unwrap();
    let port = std::env::var("P4PORT").unwrap();
    assert!(port.starts_with("127.0.0.1:"));
    let client = P4Connection {
        root: root.clone(),
        port,
        user: "sample".into(),
        client: "test-client".into(),
        charset: String::new(),
        server: String::new(),
        stream: None,
    };
    let have = || run_ok(&env_for(&client), &["have", "//depot/mixed/..."], None).unwrap();
    let before = have();
    let rows = listing_status(&client, "mixed", false).unwrap();
    let mapped = |name: &str| {
        rows.iter()
            .find(|row| row.mapped_head && row.path.ends_with(name))
    };
    assert!(mapped("excluded.txt").is_none());
    assert_eq!(mapped("never.txt").unwrap().flags.have_rev, Some(0));
    assert_eq!(mapped("missing.txt").unwrap().flags.have_rev, Some(1));
    assert!(mapped("outdated.txt").unwrap().flags.stale);
    assert_eq!(have(), before);
    let local = list_dir(&client, "mixed", |_| {}).unwrap();
    assert_eq!(local.len(), 1);
    assert_eq!(local[0].name, "outdated.txt");
    for size in [10_000, 100_000] {
        let dir = tempfile::Builder::new()
            .prefix("bench-")
            .tempdir_in(&root)
            .unwrap();
        let fixture = Manifest::populate(dir, size);
        let folder = fixture.root.path().file_name().unwrap().to_str().unwrap();
        let spec = format!("{folder}/.../asset-shared.bin");
        let env = env_for(&client);
        run_ok(&env, &["add", "-t", "binary", &spec], None).unwrap();
        run_ok(&env, &["submit", "-d", "Search fixture", &spec], None).unwrap();
        let target = P4Connection {
            root: fixture.root.path().to_str().unwrap().into(),
            ..client.clone()
        };
        for pass in ["cold", "warm"] {
            for (query, expected) in [
                ("shared.bin", fixture.duplicates.as_slice()),
                (
                    "\u{6a21}\u{578b}-\u{41b}\u{423}\u{41d}\u{410}",
                    fixture.unicode.as_slice(),
                ),
                (r"models\asset-00002", &fixture.all[2..3]),
                ("zone-0000/models/asset-shared", &fixture.duplicates[..1]),
                ("no-such-file", &[]),
            ] {
                let mut remaining = expected.iter().cloned().collect::<BTreeSet<_>>();
                let search = WorkspaceSearch::new(target.clone(), query);
                let mut first = None;
                let mut bytes = 0;
                let start = Instant::now();
                loop {
                    let page = search
                        .page(|p| {
                            if !p.hits.is_empty() {
                                first.get_or_insert(start.elapsed());
                            }
                        })
                        .unwrap();
                    bytes += serde_json::to_vec(&page).unwrap().len();
                    let count = page.hits.iter().filter(|hit| !hit.dir).count();
                    fixture.check_page(query, &page.hits, count, &mut remaining);
                    for hit in page.hits.iter().filter(|h| h.name == "asset-shared.bin") {
                        assert_eq!(hit.flags.have_rev, Some(1));
                    }
                    if !page.truncated {
                        break;
                    }
                }
                assert!(remaining.is_empty());
                eprintln!("search {size} {pass} {query:?} hits={} names={first:?} complete={:?} payload={bytes}",expected.len(),start.elapsed());
            }
            let start = Instant::now();
            let depot = search_depot(&client, &format!("//depot/{folder}/shared.bin")).unwrap();
            let actual = depot
                .hits
                .iter()
                .map(|hit| hit.path.as_str())
                .collect::<BTreeSet<_>>();
            assert_eq!(actual.len(), fixture.duplicates.len().min(200));
            assert_eq!(depot.truncated, size == 100_000);
            assert!(actual.iter().all(|path| path
                .strip_prefix(&format!("//depot/{folder}/"))
                .is_some_and(|rel| fixture.duplicates.contains(&PathBuf::from(rel)))));
            eprintln!(
                "depot {size} {pass} hits={} complete={:?}",
                actual.len(),
                start.elapsed()
            );
            let search = Arc::new(WorkspaceSearch::new(target.clone(), "asset-"));
            let mut cancel = None;
            let result = search.page(|_| {
                cancel = Some(Instant::now());
                tauri::Resource::close(search.clone());
            });
            assert!(result.unwrap_err().is_cancelled());
            eprintln!("cancel {size} {pass} {:?}", cancel.unwrap().elapsed());
        }
    }
}
