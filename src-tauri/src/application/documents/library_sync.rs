//! Picks up what changed in the library folder outside the app (ADR 0016):
//! folders and files copied in, files edited, moved, or renamed there.
//!
//! Files stay where the user put them when that place is one the app manages:
//! `Subjects`, `Third-Party Services`, or a category folder. Anything else in
//! the library is only reported, and moved after the user picked a section.
//! Nothing is ever deleted, on disk or in the app.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use super::categorize::DocumentCategorizer;
use super::folders::{self, FolderRow};
use super::scan::{blocking, Ingest, Placement, ProgressFn, ScanGuard, ScanProgress};
use super::{agent, ensure_categories, load_layout, now, reindex_item, require_library};
use crate::application::workspace::ensure_workspace;
use crate::domain::documents::{
    section_root, validate_folder_section, FOLDER_SECTIONS, SUBJECTS_ROOT, THIRD_PARTY_ROOT,
};
use crate::error::AppError;
use crate::infrastructure::document_library::{
    changed_within, ensure_library_dir, ensure_library_folders, file_loose_entry, hash_file,
    in_place_path, is_gone, list_library, parent_of, single_source_file, spelling_on_disk,
    LibraryTree, SourceFile,
};

/// Progress id of a library sync; scans use the source id.
const SYNC_PROGRESS_ID: &str = "library";
/// New files are left alone until they did not change for this long: they may
/// still be on their way in.
pub const SETTLE: Duration = Duration::from_secs(3);

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySyncInput {
    pub workspace_id: String,
    /// Reported `loose` entries to move below `section` first.
    #[serde(default)]
    pub loose: Vec<String>,
    pub section: Option<String>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySyncSummary {
    /// Folders created for copied directories.
    pub folders: u32,
    pub added: u32,
    /// Files whose content changed.
    pub updated: u32,
    /// Documents found again at another place or under another name.
    pub moved: u32,
    pub failed: u32,
    /// Documents whose file is gone. They stay in the app.
    pub missing: u32,
    /// Files are still being copied in; sync again shortly.
    pub settling: bool,
    /// Entries at the top of the library that belong to no section or category.
    pub loose: Vec<String>,
}

/// A document of any workspace that uses this library.
#[derive(Debug, Clone, sqlx::FromRow)]
struct KnownItem {
    id: String,
    workspace_id: String,
    kind: String,
    title: String,
    library_path: String,
    content_sha256: Option<String>,
    size_bytes: Option<i64>,
    library_modified_at: Option<String>,
}

impl KnownItem {
    fn name(&self) -> &str {
        name_of(&self.library_path)
    }
}

/// What the app expects in the library, read after the disk was listed: a file
/// the app adds in between is then known, never mistaken for a new one.
struct Known {
    items: Vec<KnownItem>,
    /// Directory and id of this workspace's folders and categories.
    folders: Vec<(String, String)>,
    categories: Vec<(String, String)>,
    /// Folder and category directories of other workspaces in this library.
    others: Vec<String>,
}

#[derive(Default)]
struct Plan {
    new_files: Vec<SourceFile>,
    empty_dirs: Vec<String>,
    changed: Vec<(KnownItem, SourceFile)>,
    /// Unchanged files whose modification time is not recorded yet.
    unrecorded: Vec<(String, String)>,
    missing: Vec<KnownItem>,
    /// Folders found again at another place or under another name, by id, with
    /// their new directory. Parents come first.
    followed: Vec<(String, String)>,
    places: Places,
    loose: Vec<String>,
    settling: bool,
}

/// Directories as the disk spells them, and what they are in the app.
#[derive(Default)]
struct Places {
    sections: HashMap<String, &'static str>,
    folders: HashMap<String, String>,
    categories: HashMap<String, String>,
    others: HashSet<String>,
}

fn name_of(relative: &str) -> &str {
    relative.rsplit('/').next().unwrap_or(relative)
}

fn stem_of(name: &str) -> &str {
    Path::new(name)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or(name)
}

/// `a/b/c`, `a/b`, `a`.
fn with_ancestors(dir: &str) -> impl Iterator<Item = &str> {
    std::iter::successors(Some(dir).filter(|d| !d.is_empty()), |d| {
        Some(parent_of(d)).filter(|d| !d.is_empty())
    })
}

impl Places {
    /// True when the closest known directory belongs to another workspace.
    fn is_foreign(&self, dir: &str) -> bool {
        with_ancestors(dir)
            .find_map(|d| {
                if self.folders.contains_key(d) || self.categories.contains_key(d) {
                    Some(false)
                } else {
                    self.others.contains(d).then_some(true)
                }
            })
            .unwrap_or(false)
    }
}

fn plan(
    root: &Path,
    tree: LibraryTree,
    known: Known,
    workspace_id: &str,
    settle: Duration,
) -> Plan {
    let mut out = Plan::default();
    let listed: HashSet<&str> = tree
        .files
        .iter()
        .map(|f| f.relative_path.as_str())
        .collect();
    let dirs: HashSet<&str> = tree.dirs.iter().map(String::as_str).collect();
    // Disks may spell a name differently (letter case, composed characters).
    let spell = |dir: &str| {
        if dirs.contains(dir) {
            Some(dir.to_owned())
        } else {
            spelling_on_disk(root, dir)
        }
    };
    for section in FOLDER_SECTIONS {
        if let Some(dir) = spell(section_root(section)) {
            out.places.sections.insert(dir, section);
        }
    }
    let spelled = |list: Vec<(String, String)>| {
        list.into_iter()
            .filter_map(|(dir, id)| Some((spell(&dir)?, id)))
            .collect::<HashMap<_, _>>()
    };
    let gone: Vec<(String, String)> = known
        .folders
        .iter()
        .filter(|(dir, _)| !dirs.contains(dir.as_str()) && is_gone(root, dir))
        .cloned()
        .collect();
    out.places.folders = spelled(known.folders);
    out.places.categories = spelled(known.categories);
    out.places.others = known.others.iter().filter_map(|dir| spell(dir)).collect();

    let mut tracked: HashMap<String, KnownItem> = HashMap::new();
    for item in known.items {
        let at = if listed.contains(item.library_path.as_str()) {
            Some(item.library_path.clone())
        } else {
            spelling_on_disk(root, &item.library_path)
        };
        match at {
            Some(path) => {
                tracked.insert(path, item);
            }
            None if item.workspace_id == workspace_id && is_gone(root, &item.library_path) => {
                out.missing.push(item);
            }
            None => {}
        }
    }

    let mut has_files: HashSet<&str> = HashSet::new();
    let mut has_dirs: HashSet<&str> = HashSet::new();
    for file in &tree.files {
        has_files.extend(with_ancestors(parent_of(&file.relative_path)));
    }
    for dir in &tree.dirs {
        has_dirs.insert(parent_of(dir));
    }

    let is_new = |path: &Path| changed_within(path, settle);
    // Loose entries by top-level name; true while one is still being copied in.
    let mut loose: HashMap<String, bool> = HashMap::new();
    let is_loose = |relative: &str| {
        let top = relative.split('/').next().unwrap_or(relative);
        !(out.places.sections.contains_key(top)
            || out.places.categories.contains_key(top)
            || out.places.others.contains(top))
    };

    for dir in &tree.dirs {
        let path = root.join(dir);
        if is_loose(dir) {
            let top = dir.split('/').next().unwrap_or(dir);
            *loose.entry(top.to_owned()).or_default() |= is_new(&path);
            continue;
        }
        let in_section = dir
            .split_once('/')
            .is_some_and(|(top, _)| out.places.sections.contains_key(top));
        if in_section
            && !has_files.contains(dir.as_str())
            && !has_dirs.contains(dir.as_str())
            && !out.places.folders.contains_key(dir)
            && !out.places.is_foreign(dir)
        {
            out.settling |= is_new(&path);
            out.empty_dirs.push(dir.clone());
        }
    }
    for file in &tree.files {
        if let Some(item) = tracked.remove(&file.relative_path) {
            if item.workspace_id != workspace_id || item.kind != "file" {
                continue;
            }
            let same_size = item.size_bytes == Some(file.size as i64);
            match &item.library_modified_at {
                Some(at) if same_size && *at == file.modified_at => {}
                None if same_size => out
                    .unrecorded
                    .push((item.id.clone(), file.modified_at.clone())),
                _ if is_new(&file.absolute_path) => out.settling = true,
                _ => out.changed.push((item, file.clone())),
            }
        } else if is_loose(&file.relative_path) {
            let top = file.relative_path.split('/').next().unwrap_or_default();
            *loose.entry(top.to_owned()).or_default() |= is_new(&file.absolute_path);
        } else if !out.places.is_foreign(parent_of(&file.relative_path)) {
            out.settling |= is_new(&file.absolute_path);
            out.new_files.push(file.clone());
        }
    }
    if out.settling {
        out.new_files.clear();
        out.empty_dirs.clear();
    }
    follow_folders(root, &mut out, gone);
    for (name, copying) in loose {
        if copying {
            out.settling = true;
        } else {
            out.loose.push(name);
        }
    }
    out.loose.sort();
    out
}

/// Recognizes folders that were renamed or moved on disk: the directory is gone
/// and more than half of its documents are at the same places below a directory
/// the app does not know. An empty folder leaves nothing to recognize it by.
fn follow_folders(root: &Path, out: &mut Plan, mut gone: Vec<(String, String)>) {
    // Parents first: whatever is below a followed folder went along with it.
    gone.sort_by_key(|(dir, _)| dir.matches('/').count());
    let mut new_files: HashMap<&str, Vec<&SourceFile>> = HashMap::new();
    for file in &out.new_files {
        let name = name_of(&file.relative_path);
        new_files.entry(name).or_default().push(file);
    }
    let mut followed: HashMap<String, String> = HashMap::new();
    // Where a directory is after the folders above it were followed.
    let now_at = |followed: &HashMap<String, String>, dir: &str| {
        with_ancestors(dir)
            .find_map(|old| Some(format!("{}{}", followed.get(old)?, &dir[old.len()..])))
            .unwrap_or_else(|| dir.to_owned())
    };
    for (dir, id) in &gone {
        let here = now_at(&followed, dir);
        if here != *dir {
            if let Some(at) = spelling_on_disk(root, &here) {
                out.places.folders.insert(at, id.clone());
                continue;
            }
        }
        let below: Vec<(&KnownItem, &str)> = out
            .missing
            .iter()
            .filter_map(|item| {
                let rest = item.library_path.strip_prefix(dir.as_str())?;
                Some((item, rest.strip_prefix('/')?))
            })
            .collect();
        // Its own documents tell more than those of its sub-folders.
        let own: Vec<_> = below
            .iter()
            .filter(|(_, rest)| !rest.contains('/'))
            .copied()
            .collect();
        let documents = if own.is_empty() { below } else { own };
        let mut found: HashMap<&str, usize> = HashMap::new();
        for (item, rest) in &documents {
            for file in new_files.get(name_of(rest)).into_iter().flatten() {
                let same = item.kind != "file" || item.size_bytes == Some(file.size as i64);
                let at = file
                    .relative_path
                    .strip_suffix(rest)
                    .and_then(|at| at.strip_suffix('/'));
                if let Some(at) = at.filter(|_| same) {
                    *found.entry(at).or_default() += 1;
                }
            }
        }
        let target = found
            .into_iter()
            .filter(|(at, count)| {
                let in_section = at
                    .split_once('/')
                    .is_some_and(|(top, _)| out.places.sections.contains_key(top));
                count * 2 > documents.len()
                    && in_section
                    && !out.places.folders.contains_key(*at)
                    // The app has a folder of that name; the files go there.
                    && !gone
                        .iter()
                        .any(|(other, _)| now_at(&followed, other).eq_ignore_ascii_case(at))
            })
            .max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(a.0)));
        if let Some((at, _)) = target {
            out.places.folders.insert(at.to_owned(), id.clone());
            out.followed.push((id.clone(), at.to_owned()));
            followed.insert(dir.clone(), at.to_owned());
        }
    }
    // A new parent has its own final place before anything is put below it.
    out.followed
        .sort_by_key(|(_, dir)| dir.matches('/').count());
}

async fn load_known(pool: &SqlitePool, root: &Path, workspace_id: &str) -> Result<Known, AppError> {
    let settings: Vec<(String, String)> = sqlx::query_as(
        "SELECT workspace_id, library_path FROM document_settings WHERE library_path IS NOT NULL",
    )
    .fetch_all(pool)
    .await?;
    let mut known = Known {
        items: Vec::new(),
        folders: Vec::new(),
        categories: Vec::new(),
        others: Vec::new(),
    };
    for (owner, path) in settings {
        if Path::new(&path) != root {
            continue;
        }
        known.items.extend(
            sqlx::query_as::<_, KnownItem>(
                "SELECT id, workspace_id, kind, title, library_path, content_sha256, size_bytes,
                        library_modified_at
                 FROM document_items WHERE workspace_id = ? AND library_path IS NOT NULL",
            )
            .bind(&owner)
            .fetch_all(pool)
            .await?,
        );
        let layout = load_layout(pool, &owner).await?;
        let folders = layout.folders.iter().filter_map(|f| {
            Some((
                folders::folder_dir(&layout.folders, &f.id, "")?,
                f.id.clone(),
            ))
        });
        let categories = layout
            .categories
            .iter()
            .map(|c| (c.folder_name.clone(), c.id.clone()));
        if owner == workspace_id {
            known.folders.extend(folders);
            known.categories.extend(categories);
        } else {
            known
                .others
                .extend(folders.chain(categories).map(|(dir, _)| dir));
        }
    }
    Ok(known)
}

async fn look(
    pool: &SqlitePool,
    root: &Path,
    workspace_id: &str,
    settle: Duration,
) -> Result<Plan, AppError> {
    let at = root.to_path_buf();
    let tree = blocking(move || list_library(&at)).await?;
    let known = load_known(pool, root, workspace_id).await?;
    let (at, workspace_id) = (root.to_path_buf(), workspace_id.to_owned());
    blocking(move || Ok(plan(&at, tree, known, &workspace_id, settle))).await
}

pub async fn sync_library(
    pool: &SqlitePool,
    input: LibrarySyncInput,
    categorizer: &dyn DocumentCategorizer,
    settle: Duration,
    progress: ProgressFn<'_>,
) -> Result<LibrarySyncSummary, AppError> {
    let workspace_id = input.workspace_id.as_str();
    ensure_workspace(pool, workspace_id).await?;
    agent::ensure_idle(workspace_id)?;
    let root = require_library(pool, workspace_id).await?;
    let _guard = ScanGuard::acquire(&root.to_string_lossy())?;
    // Both sections are always there to copy into.
    ensure_library_folders(&root, &[SUBJECTS_ROOT.into(), THIRD_PARTY_ROOT.into()])?;

    let mut plan = look(pool, &root, workspace_id, settle).await?;
    if !input.loose.is_empty() {
        let section = input
            .section
            .ok_or_else(|| AppError::invalid("errors.invalid.documentFolderPlacement"))?;
        validate_folder_section(&section)?;
        // Only names just seen at the top of the library, so never a path.
        let names: Vec<String> = input
            .loose
            .into_iter()
            .filter(|name| plan.loose.contains(name))
            .collect();
        if !names.is_empty() {
            let at = root.clone();
            blocking(move || {
                names
                    .iter()
                    .try_for_each(|name| file_loose_entry(&at, name, section_root(&section)))
            })
            .await?;
            // Moving counts as a change, and these were settled a moment ago.
            plan = look(pool, &root, workspace_id, Duration::ZERO).await?;
        }
    }
    apply(pool, workspace_id, root, plan, categorizer, progress).await
}

/// The folder for an on-disk directory below a section, created with its
/// parents when the app does not have it yet.
async fn folder_at(
    pool: &SqlitePool,
    workspace_id: &str,
    folders: &mut Vec<FolderRow>,
    places: &mut Places,
    dir: &str,
) -> Result<String, AppError> {
    let mut new_dirs = Vec::new();
    let mut parent = None;
    let mut section = None;
    for at in with_ancestors(dir) {
        if let Some(id) = places.folders.get(at) {
            parent = Some(id.clone());
            break;
        }
        if let Some(found) = places.sections.get(at) {
            section = Some(*found);
            break;
        }
        new_dirs.push(at);
    }
    for at in new_dirs.into_iter().rev() {
        let id = folders::ensure_child(
            pool,
            workspace_id,
            folders,
            parent.as_deref(),
            section,
            name_of(at),
        )
        .await?;
        places.folders.insert(at.to_owned(), id.clone());
        parent = Some(id);
    }
    parent.ok_or_else(|| AppError::Path(format!("not a library folder: {dir}")))
}

async fn apply(
    pool: &SqlitePool,
    workspace_id: &str,
    root: PathBuf,
    plan: Plan,
    categorizer: &dyn DocumentCategorizer,
    progress: ProgressFn<'_>,
) -> Result<LibrarySyncSummary, AppError> {
    let Plan {
        new_files,
        empty_dirs,
        changed,
        unrecorded,
        mut missing,
        followed,
        mut places,
        loose,
        settling,
    } = plan;
    let mut summary = LibrarySyncSummary {
        loose,
        settling,
        ..Default::default()
    };

    if !unrecorded.is_empty() {
        let mut tx = pool.begin().await?;
        for (id, modified_at) in &unrecorded {
            sqlx::query("UPDATE document_items SET library_modified_at = ? WHERE id = ?")
                .bind(modified_at)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
    }

    // Folders first, so an empty directory shows up too.
    let mut folders = folders::load_folders(pool, workspace_id).await?;
    let before = folders.len();
    for (id, dir) in &followed {
        let above = parent_of(dir);
        let (parent, section) = match places.sections.get(above) {
            Some(section) => (None, Some(*section)),
            None => {
                let parent = folder_at(pool, workspace_id, &mut folders, &mut places, above);
                (Some(parent.await?), None)
            }
        };
        folders::follow_directory(
            pool,
            workspace_id,
            &mut folders,
            id,
            parent.as_deref(),
            section,
            name_of(dir),
        )
        .await?;
    }
    let file_dirs = new_files.iter().map(|f| parent_of(&f.relative_path));
    for dir in file_dirs.chain(empty_dirs.iter().map(String::as_str)) {
        let in_section = dir
            .split_once('/')
            .is_some_and(|(top, _)| places.sections.contains_key(top));
        if in_section {
            folder_at(pool, workspace_id, &mut folders, &mut places, dir).await?;
        }
    }
    summary.folders = (folders.len() - before) as u32;
    for folder in &folders[before..] {
        if let Some(dir) = folders::folder_dir(&folders, &folder.id, "") {
            ensure_library_dir(&root, &dir)?;
        }
    }

    let categories = ensure_categories(pool, workspace_id).await?;
    let ingest = Ingest::new(pool, workspace_id, root, &categories, categorizer, folders);
    let total = new_files.len() + changed.len();
    let mut processed = 0;
    let mut step = || {
        if processed % 10 == 0 {
            progress(ScanProgress {
                source_id: SYNC_PROGRESS_ID.to_owned(),
                processed,
                total,
            });
        }
        processed += 1;
    };

    for (item, file) in changed {
        step();
        match refresh(&ingest, &item, &file).await {
            Ok(true) => summary.updated += 1,
            Ok(false) => {}
            Err(error) => {
                eprintln!("[documents] sync failed for a file: {}", error.code());
                summary.failed += 1;
            }
        }
    }
    let mut placed = Vec::new();
    for file in new_files {
        step();
        match adopt(&ingest, &places, &mut missing, &file).await {
            Ok(Adopted::Added(id)) => {
                summary.added += 1;
                placed.push(id);
            }
            Ok(Adopted::Moved(id)) => {
                summary.moved += 1;
                placed.push(id);
            }
            Ok(Adopted::Unsettled) => summary.settling = true,
            Err(error) => {
                eprintln!("[documents] sync failed for a file: {}", error.code());
                summary.failed += 1;
            }
        }
    }
    // Only files whose directory is not the app's own for them move: names the
    // app cannot use as they are, and files directly in a section.
    let layout = load_layout(pool, workspace_id).await?;
    summary.failed += folders::relocate_ids(pool, workspace_id, &layout, &placed).await;
    if !summary.settling {
        summary.missing = missing.len() as u32;
    }
    Ok(summary)
}

/// Reads a changed library file again; false when only its time changed.
async fn refresh(
    ingest: &Ingest<'_>,
    item: &KnownItem,
    file: &SourceFile,
) -> Result<bool, AppError> {
    let path = file.absolute_path.clone();
    let sha = blocking(move || hash_file(&path)).await?;
    let changed = item.content_sha256.as_deref() != Some(sha.as_str());
    if changed {
        ingest
            .store_content(&item.id, file, &sha, &item.library_path)
            .await?;
    }
    sqlx::query(
        "UPDATE document_items SET library_modified_at = ?, library_edited = MAX(library_edited, ?)
         WHERE id = ?",
    )
    .bind(&file.modified_at)
    .bind(changed)
    .bind(&item.id)
    .execute(ingest.pool)
    .await?;
    Ok(changed)
}

enum Adopted {
    Added(String),
    Moved(String),
    /// Changed or gone since the library was listed.
    Unsettled,
}

async fn adopt(
    ingest: &Ingest<'_>,
    places: &Places,
    missing: &mut Vec<KnownItem>,
    file: &SourceFile,
) -> Result<Adopted, AppError> {
    let path = file.absolute_path.clone();
    let (sha, after) = blocking(move || Ok((hash_file(&path), single_source_file(&path)))).await?;
    if !after.is_some_and(|f| f.size == file.size && f.modified_at == file.modified_at) {
        return Ok(Adopted::Unsettled);
    }
    let sha = sha?;

    let dir = parent_of(&file.relative_path);
    let (top, rest) = dir.split_once('/').unwrap_or((dir, ""));
    let folder_id = places.folders.get(dir).cloned();
    let category_id = places.categories.get(top).cloned();
    let subfolder = category_id.as_ref().map_or("", |_| rest).to_owned();

    // The same file at a new place keeps its tags, links, and reference.
    let name = name_of(&file.relative_path);
    let same = |item: &KnownItem| match item.kind.as_str() {
        "file" => item.content_sha256.as_deref() == Some(sha.as_str()),
        // Markdown copies are written by the app under a name of their own.
        _ => item.name() == name,
    };
    let found = missing
        .iter()
        .position(|item| same(item) && item.name() == name)
        .or_else(|| missing.iter().position(same));
    if let Some(index) = found {
        let item = missing.remove(index);
        relink(ingest, &item, file, folder_id, category_id, &subfolder).await?;
        return Ok(Adopted::Moved(item.id));
    }
    let placement = Placement::InPlace {
        folder_id,
        category_id,
        subfolder,
    };
    let id = ingest.add_file(file, &sha, placement, None).await?;
    Ok(Adopted::Added(id))
}

/// Points a document at the place its file was moved to.
async fn relink(
    ingest: &Ingest<'_>,
    item: &KnownItem,
    file: &SourceFile,
    folder_id: Option<String>,
    category_id: Option<String>,
    subfolder: &str,
) -> Result<(), AppError> {
    let name = name_of(&file.relative_path);
    let renamed = item.kind == "file" && item.name() != name;
    // A title taken from the file name follows it; one the user wrote stays.
    let title = if renamed && item.title == stem_of(item.name()) {
        stem_of(name)
    } else {
        &item.title
    };
    let library_path = {
        let folders = ingest.folders.lock().await;
        let dir = ingest.dir_for(
            &folders,
            folder_id.as_deref(),
            category_id.as_deref(),
            subfolder,
        );
        in_place_path(&ingest.library_root, &file.relative_path, &dir)
    };
    let mut tx = ingest.pool.begin().await?;
    sqlx::query(
        "UPDATE document_items SET library_path = ?, folder_id = ?, subfolder = ?, title = ?,
            file_name = CASE WHEN ? THEN ? ELSE file_name END,
            category_source = CASE WHEN ? IS NULL THEN category_source ELSE 'manual' END,
            needs_review = CASE WHEN ? IS NULL THEN needs_review ELSE 0 END,
            category_id = COALESCE(?, category_id), library_modified_at = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&library_path)
    .bind(&folder_id)
    .bind(subfolder)
    .bind(title)
    .bind(renamed)
    .bind(name)
    .bind(&category_id)
    .bind(&category_id)
    .bind(&category_id)
    .bind(&file.modified_at)
    .bind(now())
    .bind(&item.id)
    .execute(&mut *tx)
    .await?;
    reindex_item(&mut tx, &item.id, None).await?;
    tx.commit().await?;
    Ok(())
}
