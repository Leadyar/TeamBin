//! Filesystem side of the document collector: reading source folders and
//! writing the managed library folder.
//!
//! Source folders are only ever read. Every write targets the library and goes
//! through a temporary file plus an atomic rename.

use std::io::Read;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use sha2::{Digest, Sha256};

use crate::domain::documents::{numbered_file_name, resolve_in_library};
use crate::error::AppError;

const MAX_DEPTH: usize = 32;

/// One file found in a source folder.
#[derive(Debug, Clone)]
pub struct SourceFile {
    /// Path inside the source, always with `/` separators.
    pub relative_path: String,
    pub absolute_path: PathBuf,
    pub size: u64,
    pub modified_at: String,
}

fn path_error(context: &str, error: std::io::Error) -> AppError {
    AppError::Path(format!("{context}: {error}"))
}

/// Files and folders a scan skips: hidden entries, Office lock files, and OS
/// metadata files.
pub fn is_ignored_name(name: &str) -> bool {
    name.starts_with('.')
        || name.starts_with("~$")
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "thumbs.db" | "desktop.ini" | "icon\r"
        )
}

/// Files and folders the operating system adds on its own.
fn is_os_metadata(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".ds_store" | "thumbs.db" | "desktop.ini" | "icon\r"
    )
}

/// `path` below `root` with `/` separators.
fn relative_to(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    Some(
        relative
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/"),
    )
}

/// What is on disk below a folder; paths are relative to it.
pub struct LibraryTree {
    pub files: Vec<SourceFile>,
    pub dirs: Vec<String>,
}

/// Lists every regular file and directory below `root`. Symbolic links are not
/// followed, so a scan never leaves the folder the user chose. Unreadable
/// folders are skipped and counted in the second value.
fn walk(root: &Path) -> (LibraryTree, usize) {
    let mut files = Vec::new();
    let mut dirs = Vec::new();
    let mut unreadable = 0;
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => {
                unreadable += 1;
                continue;
            }
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if is_ignored_name(&name) {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            let Some(relative_path) = relative_to(root, &path) else {
                continue;
            };
            if file_type.is_dir() {
                dirs.push(relative_path);
                if depth < MAX_DEPTH {
                    stack.push((path, depth + 1));
                }
            } else if file_type.is_file() {
                let Ok(metadata) = entry.metadata() else {
                    unreadable += 1;
                    continue;
                };
                files.push(SourceFile {
                    relative_path,
                    absolute_path: path,
                    size: metadata.len(),
                    modified_at: modified_rfc3339(&metadata),
                });
            }
        }
    }
    files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    dirs.sort();
    (LibraryTree { files, dirs }, unreadable)
}

/// Every file below a source folder, and how many folders were unreadable.
pub fn list_source_files(root: &Path) -> Result<(Vec<SourceFile>, usize), AppError> {
    if !root.is_dir() {
        return Err(AppError::invalid("errors.invalid.documentSourceMissing"));
    }
    let (tree, unreadable) = walk(root);
    Ok((tree.files, unreadable))
}

/// Everything in the library folder.
pub fn list_library(root: &Path) -> Result<LibraryTree, AppError> {
    if !root.is_dir() {
        return Err(AppError::invalid(
            "errors.invalid.documentLibraryUnavailable",
        ));
    }
    Ok(walk(root).0)
}

/// How the disk spells an entry it knows under another spelling: letter case
/// or composed characters. None when there is no such entry.
pub fn spelling_on_disk(root: &Path, relative: &str) -> Option<String> {
    let path = resolve_in_library(root, relative)
        .ok()?
        .canonicalize()
        .ok()?;
    relative_to(&root.canonicalize().ok()?, &path)
}

/// True only when the file is certainly not there, not when it is unreadable.
pub fn is_gone(root: &Path, relative: &str) -> bool {
    resolve_in_library(root, relative).is_ok_and(|path| {
        std::fs::symlink_metadata(path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    })
}

/// True when the entry was written, created, or renamed less than `window`
/// ago. Copying tools set the modification time to the original's, so on Unix
/// this reads the change time, which they cannot set.
pub fn changed_within(path: &Path, window: std::time::Duration) -> bool {
    let Ok(metadata) = std::fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    let changed = {
        use std::os::unix::fs::MetadataExt;
        DateTime::<Utc>::from_timestamp(metadata.ctime(), metadata.ctime_nsec() as u32)
            .map(std::time::SystemTime::from)
    };
    #[cfg(not(unix))]
    let changed = metadata.modified().ok().max(metadata.created().ok());
    changed.is_some_and(|at| {
        // A clock slightly ahead (network drives) still counts as recent.
        let age = at.elapsed().unwrap_or_else(|ahead| ahead.duration());
        age < window
    })
}

/// The library path to store for a file found at `relative` that belongs in
/// `dir`: in the app's spelling when that is the same directory.
pub fn in_place_path(root: &Path, relative: &str, dir: &str) -> String {
    let parent = parent_of(relative);
    if parent != dir && spelling_on_disk(root, dir).as_deref() == Some(parent) {
        return join_relative(dir, relative.rsplit('/').next().unwrap_or(relative));
    }
    relative.to_owned()
}

/// Moves a top-level library entry below `section`, merging it with a folder
/// that is already there. Files never replace each other.
pub fn file_loose_entry(root: &Path, name: &str, section: &str) -> Result<(), AppError> {
    fn merge(from: &Path, dir: &Path, name: &str) -> std::io::Result<()> {
        let mut to = dir.join(name);
        if from.is_dir() && to.is_dir() {
            for entry in std::fs::read_dir(from)?.collect::<Result<Vec<_>, _>>()? {
                let child = entry.file_name().to_string_lossy().into_owned();
                if !is_os_metadata(&child) {
                    merge(&entry.path(), &to, &child)?;
                }
            }
            remove_dir_if_empty(from);
            return Ok(());
        }
        let mut n = 2;
        while to.symlink_metadata().is_ok() {
            to = dir.join(numbered_file_name(name, n));
            n += 1;
        }
        std::fs::rename(from, to)
    }
    let from = resolve_in_library(root, name)?;
    let dir = resolve_in_library(root, section)?;
    std::fs::create_dir_all(&dir).map_err(|e| path_error("create library folder", e))?;
    merge(&from, &dir, name).map_err(|e| path_error("move into library section", e))
}

/// Removes a directory that holds nothing but operating system metadata, such
/// as the `.DS_Store` Finder leaves behind.
fn remove_dir_if_empty(path: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(path) else {
        return false;
    };
    let entries: Vec<_> = entries.flatten().collect();
    if !entries
        .iter()
        .all(|e| is_os_metadata(&e.file_name().to_string_lossy()))
    {
        return false;
    }
    for entry in entries {
        let _ = std::fs::remove_file(entry.path());
    }
    std::fs::remove_dir(path).is_ok()
}

fn modified_rfc3339(metadata: &std::fs::Metadata) -> String {
    metadata
        .modified()
        .map(|time| DateTime::<Utc>::from(time).to_rfc3339())
        .unwrap_or_default()
}

/// One regular file outside any source, such as a file dropped onto the app;
/// its relative path is its own name. None for anything else, including links.
pub fn single_source_file(path: &Path) -> Option<SourceFile> {
    let metadata = std::fs::symlink_metadata(path).ok()?;
    if !metadata.file_type().is_file() {
        return None;
    }
    let name = path.file_name()?.to_string_lossy().into_owned();
    Some(SourceFile {
        relative_path: name,
        absolute_path: path.to_path_buf(),
        size: metadata.len(),
        modified_at: modified_rfc3339(&metadata),
    })
}

/// SHA-256 of a file, read in chunks.
pub fn hash_file(path: &Path) -> Result<String, AppError> {
    let mut file = std::fs::File::open(path).map_err(|e| path_error("open", e))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|e| path_error("read", e))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// The library-relative directory part of a library-relative file path.
pub fn parent_of(relative: &str) -> &str {
    relative.rsplit_once('/').map_or("", |(dir, _)| dir)
}

fn join_relative(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_owned()
    } else {
        format!("{dir}/{name}")
    }
}

/// First `name`, `name (2)`, ... in `dir` that is not taken. `keep` is a path
/// the caller already owns, which counts as free.
fn unique_relative_path(
    root: &Path,
    dir: &str,
    file_name: &str,
    keep: Option<&str>,
) -> Result<String, AppError> {
    for n in 1..10_000 {
        let candidate = join_relative(dir, &numbered_file_name(file_name, n));
        if keep == Some(candidate.as_str()) {
            return Ok(candidate);
        }
        if !resolve_in_library(root, &candidate)?.exists() {
            return Ok(candidate);
        }
    }
    Err(AppError::Path(
        "no free file name in library folder".to_owned(),
    ))
}

fn temp_path_for(target: &Path) -> PathBuf {
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    target.with_file_name(format!(".{name}.{}.tp-tmp", uuid::Uuid::new_v4().simple()))
}

fn write_atomic(
    target: &Path,
    write: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), AppError> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| path_error("create library folder", e))?;
    }
    let temp = temp_path_for(target);
    if let Err(error) = write(&temp).and_then(|_| std::fs::rename(&temp, target)) {
        let _ = std::fs::remove_file(&temp);
        return Err(path_error("write library file", error));
    }
    Ok(())
}

/// Copies `source` into the library at `<dir>/<file_name>` (numbered if taken)
/// and returns the library-relative path.
pub fn copy_into_library(
    root: &Path,
    dir: &str,
    file_name: &str,
    source: &Path,
) -> Result<String, AppError> {
    let relative = unique_relative_path(root, dir, file_name, None)?;
    let target = resolve_in_library(root, &relative)?;
    write_atomic(&target, |temp| std::fs::copy(source, temp).map(|_| ()))?;
    Ok(relative)
}

/// Replaces the library copy at `relative` with the current `source` content.
pub fn replace_library_file(root: &Path, relative: &str, source: &Path) -> Result<(), AppError> {
    let target = resolve_in_library(root, relative)?;
    write_atomic(&target, |temp| std::fs::copy(source, temp).map(|_| ()))
}

/// Replaces the text of an existing library file.
pub fn overwrite_library_text(target: &Path, contents: &str) -> Result<(), AppError> {
    write_atomic(target, |temp| std::fs::write(temp, contents))
}

/// Writes a text file (Markdown copy of a link, note, or decision). When the
/// item already had a copy at `previous`, it is replaced or moved. Returns the
/// new library-relative path.
pub fn write_library_text(
    root: &Path,
    dir: &str,
    file_name: &str,
    contents: &str,
    previous: Option<&str>,
) -> Result<String, AppError> {
    let relative = unique_relative_path(root, dir, file_name, previous)?;
    let target = resolve_in_library(root, &relative)?;
    write_atomic(&target, |temp| std::fs::write(temp, contents))?;
    if let Some(previous) = previous.filter(|p| *p != relative) {
        remove_library_file(root, previous)?;
    }
    Ok(relative)
}

/// Moves a library file into `dir`, keeping its file name when free. Returns
/// the new library-relative path.
pub fn move_in_library(root: &Path, relative: &str, dir: &str) -> Result<String, AppError> {
    let parent = parent_of(relative);
    if parent == dir {
        return Ok(relative.to_owned());
    }
    let original = resolve_in_library(root, relative)?;
    let file_name = relative.rsplit('/').next().unwrap_or(relative);
    // A folder renamed only in letter case: on case-insensitive disks the
    // target already "exists" as this very file, which would number it. Step
    // the file aside first so its name stays free.
    let case_only = parent.to_lowercase() == dir.to_lowercase();
    let from = if case_only {
        let aside = temp_path_for(&original);
        std::fs::rename(&original, &aside).map_err(|e| path_error("move library file", e))?;
        aside
    } else {
        original.clone()
    };
    let moved = (|| {
        let target_relative = unique_relative_path(root, dir, file_name, None)?;
        let to = resolve_in_library(root, &target_relative)?;
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|e| path_error("create library folder", e))?;
        }
        if std::fs::rename(&from, &to).is_err() {
            // Different volume (rare inside one library): copy, then remove.
            write_atomic(&to, |temp| std::fs::copy(&from, temp).map(|_| ()))?;
            let _ = std::fs::remove_file(&from);
        }
        Ok(target_relative)
    })();
    if moved.is_err() && case_only {
        let _ = std::fs::rename(&from, &original);
    }
    if moved.is_ok() {
        remove_empty_parents(root, &original);
    }
    moved
}

/// After a folder was renamed only in letter case, makes the directory on
/// disk show the new name. Case-insensitive disks keep the old spelling
/// otherwise, because the new path already "exists". Does nothing when the
/// old spelling is not on disk (case-sensitive disks moved the files).
pub fn fix_dir_case(root: &Path, old_dir: &str, new_dir: &str) -> Result<(), AppError> {
    if old_dir == new_dir || old_dir.to_lowercase() != new_dir.to_lowercase() {
        return Ok(());
    }
    let old_path = resolve_in_library(root, old_dir)?;
    let new_path = resolve_in_library(root, new_dir)?;
    let (Some(parent), Some(old_name)) = (old_path.parent(), old_path.file_name()) else {
        return Ok(());
    };
    let on_disk = std::fs::read_dir(parent)
        .map(|entries| entries.flatten().any(|e| e.file_name() == old_name))
        .unwrap_or(false);
    if !on_disk {
        return Ok(());
    }
    let aside = temp_path_for(&old_path);
    std::fs::rename(&old_path, &aside).map_err(|e| path_error("rename library folder", e))?;
    std::fs::rename(&aside, &new_path).map_err(|e| path_error("rename library folder", e))
}

/// Creates a library folder (for example a new document folder).
pub fn ensure_library_dir(root: &Path, dir: &str) -> Result<(), AppError> {
    let path = resolve_in_library(root, dir)?;
    std::fs::create_dir_all(path).map_err(|e| path_error("create library folder", e))
}

/// Removes a library folder and its subfolders when they hold no files, then
/// any parents left empty (never a top-level folder or the library root).
/// Folders that still hold anything stay.
pub fn remove_empty_dirs(root: &Path, dir: &str) {
    fn prune(path: &Path) -> bool {
        let Ok(entries) = std::fs::read_dir(path) else {
            return false;
        };
        for entry in entries.flatten() {
            let child = entry.path();
            if child.is_dir() {
                prune(&child);
            }
        }
        remove_dir_if_empty(path)
    }
    let Ok(path) = resolve_in_library(root, dir) else {
        return;
    };
    let depth = Path::new(dir).components().count();
    if depth > 1 && prune(&path) {
        remove_empty_parents(root, &path);
    }
}

/// Deletes a library file; a file that is already gone is not an error.
pub fn remove_library_file(root: &Path, relative: &str) -> Result<(), AppError> {
    let path = resolve_in_library(root, relative)?;
    match std::fs::remove_file(&path) {
        Ok(()) => {
            remove_empty_parents(root, &path);
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(path_error("remove library file", error)),
    }
}

/// Removes now-empty subfolders below a category folder (never the category
/// folder itself or the library root).
fn remove_empty_parents(root: &Path, file: &Path) {
    let mut dir = file.parent();
    while let Some(current) = dir {
        let depth = current
            .strip_prefix(root)
            .map(|p| p.components().count())
            .unwrap_or(0);
        if depth <= 1 || !remove_dir_if_empty(current) {
            break;
        }
        dir = current.parent();
    }
}

/// Removes a top-level library folder; one that holds anything stays.
pub fn remove_top_folder(root: &Path, name: &str) {
    if let Ok(path) = resolve_in_library(root, name) {
        remove_dir_if_empty(&path);
    }
}

/// Creates the library folder and one folder per category.
pub fn ensure_library_folders(root: &Path, category_folders: &[String]) -> Result<(), AppError> {
    std::fs::create_dir_all(root).map_err(|e| path_error("create library", e))?;
    for folder in category_folders {
        let path = resolve_in_library(root, folder)?;
        std::fs::create_dir_all(path).map_err(|e| path_error("create category folder", e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("tp-doc-lib-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn listing_skips_hidden_and_lock_files() {
        let dir = Dir::new();
        std::fs::create_dir_all(dir.0.join("Specs/v2")).unwrap();
        std::fs::create_dir_all(dir.0.join(".git")).unwrap();
        std::fs::write(dir.0.join("Specs/v2/api.md"), "x").unwrap();
        std::fs::write(dir.0.join("Specs/~$api.docx"), "x").unwrap();
        std::fs::write(dir.0.join(".DS_Store"), "x").unwrap();
        std::fs::write(dir.0.join(".git/config"), "x").unwrap();
        let (files, unreadable) = list_source_files(&dir.0).unwrap();
        let names: Vec<_> = files.iter().map(|f| f.relative_path.as_str()).collect();
        assert_eq!(names, ["Specs/v2/api.md"]);
        assert_eq!(unreadable, 0);
        assert_eq!(files[0].size, 1);
    }

    #[test]
    fn copies_number_collisions_and_moves_clean_up() {
        let src = Dir::new();
        let lib = Dir::new();
        let file = src.0.join("spec.pdf");
        std::fs::write(&file, "one").unwrap();
        let first = copy_into_library(&lib.0, "02-Specs/Pay", "spec.pdf", &file).unwrap();
        let second = copy_into_library(&lib.0, "02-Specs/Pay", "spec.pdf", &file).unwrap();
        assert_eq!(first, "02-Specs/Pay/spec.pdf");
        assert_eq!(second, "02-Specs/Pay/spec (2).pdf");

        std::fs::write(&file, "two").unwrap();
        replace_library_file(&lib.0, &first, &file).unwrap();
        assert_eq!(std::fs::read_to_string(lib.0.join(&first)).unwrap(), "two");

        let moved = move_in_library(&lib.0, &second, "99-Unsorted").unwrap();
        assert_eq!(moved, "99-Unsorted/spec (2).pdf");
        remove_library_file(&lib.0, &first).unwrap();
        // Empty subfolder removed, category folder kept.
        assert!(!lib.0.join("02-Specs/Pay").exists());
        assert!(lib.0.join("02-Specs").exists());
        // Source untouched.
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "two");
    }

    #[test]
    fn text_copies_are_replaced_or_moved() {
        let lib = Dir::new();
        let first = write_library_text(&lib.0, "08-Links", "Grafana.md", "a", None).unwrap();
        let same = write_library_text(&lib.0, "08-Links", "Grafana.md", "b", Some(&first)).unwrap();
        assert_eq!(first, same);
        assert_eq!(std::fs::read_to_string(lib.0.join(&same)).unwrap(), "b");
        let renamed =
            write_library_text(&lib.0, "08-Links", "Dashboards.md", "c", Some(&same)).unwrap();
        assert_eq!(renamed, "08-Links/Dashboards.md");
        assert!(!lib.0.join(&first).exists());
    }

    #[test]
    fn hashes_match_in_memory_digest() {
        let dir = Dir::new();
        let path = dir.0.join("a.bin");
        std::fs::write(&path, b"hello").unwrap();
        assert_eq!(
            hash_file(&path).unwrap(),
            crate::domain::attachment_digest(b"hello")
        );
    }
}
