use super::{workspace::P4StatusFlags, P4DirEntry};
use crate::error::{AppError, AppResult};
use std::fs::{self, OpenOptions};
use std::path::{Component, Path, PathBuf};

fn local_path(root: &str, relative: &str) -> AppResult<PathBuf> {
    let root = Path::new(root);
    if !root.is_absolute() || root.parent().is_none() {
        return Err(AppError::msg("Select a workspace folder."));
    }
    let mut path = fs::canonicalize(root)?;
    for component in Path::new(relative).components() {
        let Component::Normal(part) = component else {
            return Err(AppError::msg("Invalid workspace path."));
        };
        path.push(part);
        if is_link(&fs::symlink_metadata(&path)?) {
            return Err(AppError::msg("Offline mode cannot follow links."));
        }
    }
    Ok(path)
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
    }
    #[cfg(not(windows))]
    {
        metadata.is_symlink()
    }
}

pub fn offline_list(root: &str, relative: &str) -> AppResult<Vec<P4DirEntry>> {
    let dir = local_path(root, relative)?;
    let mut entries = Vec::new();
    for item in fs::read_dir(dir)? {
        let item = item?;
        let metadata = item.metadata()?;
        if is_link(&metadata) || !(metadata.is_dir() || metadata.is_file()) {
            continue;
        }
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        let path = Path::new(relative).join(&name);
        entries.push(P4DirEntry {
            name,
            path: path.to_string_lossy().into_owned(),
            dir: metadata.is_dir(),
            ignored: false,
            detail: String::new(),
            flags: P4StatusFlags::default(),
            status: if metadata.permissions().readonly() {
                "readonly"
            } else {
                "writable"
            }
            .into(),
        });
    }
    entries.sort_by_cached_key(|entry| (!entry.dir, entry.name.to_lowercase()));
    Ok(entries)
}

pub fn offline_edit(root: &str, relative: &str) -> AppResult<()> {
    let path = local_path(root, relative)?;
    if !path.is_file() {
        return Err(AppError::msg("Choose a regular file."));
    }
    let mut options = OpenOptions::new();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_WRITE_ATTRIBUTES,
        };
        options
            .access_mode(FILE_READ_ATTRIBUTES | FILE_WRITE_ATTRIBUTES)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .read(true)
            .custom_flags(nix::libc::O_NOFOLLOW | nix::libc::O_NONBLOCK);
    }
    let file = options.open(&path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || !crate::local_file::single_link(&file)? {
        return Err(AppError::msg(
            "Linked files cannot be made writable offline.",
        ));
    }
    set_writable(&file, true)
}

fn set_writable(file: &fs::File, writable: bool) -> AppResult<()> {
    let mut permissions = file.metadata()?.permissions();
    #[cfg(windows)]
    permissions.set_readonly(!writable);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = permissions.mode();
        permissions.set_mode(if writable {
            mode | 0o200
        } else {
            mode & !0o222
        });
    }
    file.set_permissions(permissions)?;
    Ok(())
}

#[test]
fn offline_edit_is_local_and_rejects_escapes_and_links() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_str().unwrap();
    let file = dir.path().join("sample.txt");
    fs::write(&file, "sample").unwrap();
    set_writable(
        &fs::OpenOptions::new().write(true).open(&file).unwrap(),
        false,
    )
    .unwrap();
    assert_eq!(offline_list(root, "").unwrap()[0].status, "readonly");
    assert!(offline_edit(root, "../sample.txt").is_err());
    assert!(offline_edit(root, file.to_str().unwrap()).is_err());
    offline_edit(root, "sample.txt").unwrap();
    assert_eq!(offline_list(root, "").unwrap()[0].status, "writable");
    assert_eq!(fs::read_to_string(&file).unwrap(), "sample");
    fs::hard_link(&file, dir.path().join("linked.txt")).unwrap();
    assert!(offline_edit(root, "linked.txt").is_err());
}
