// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Where the own runtime lives on disk, and how a verified download becomes
//! an installed runtime or model (ADR-166 D3 and D4).
//!
//! # The folder
//!
//! Everything is under the shell's data folder, in `own-runtime/`:
//!
//! | Path                                  | What                                   |
//! | ------------------------------------- | -------------------------------------- |
//! | `downloads/<sha256>.part`             | A download, until its sha256 matched   |
//! | `runtime/<version>-<target>/`         | An unpacked runtime, and its receipt   |
//! | `runtime/<version>-<target>.staging/` | An unpacking under way                 |
//! | `models/<sha256>.gguf`                | A model whose sha256 matched           |
//!
//! Every path is computed from a catalogue row: none comes from a window, the
//! chat or a model, and no name a server sends is used.
//!
//! # Atomic installs
//!
//! A model is the verified `.part`, renamed. A runtime is unpacked into its
//! `.staging` folder, its receipt written there, and the folder renamed: a
//! runtime folder that exists is whole. A quit, a crash or a full disk
//! mid-way leaves a `.staging` folder the next install removes first.
//!
//! # Unpacking an archive nobody should have to trust
//!
//! The archive's sha256 and signature matched before it is opened, but the
//! unpacking still refuses what an archive should never hold: an absolute
//! path or a `..`, a link out of its folder, a hard link or a device, more
//! than [`MAX_ENTRIES`] entries, a file over [`MAX_FILE_BYTES`] or more than
//! [`MAX_TOTAL_BYTES`] in all. No set-uid bit is kept. The receipt records the
//! sha256 of every file unpacked, and [`verify_runtime`] checks each of them
//! again before every start: nothing is executed or loaded that has changed
//! since it was checked.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::own_runtime_catalogue::{Archive, Build, Model, PROGRAM};
use crate::own_runtime_fetch::{hex, sha256_of};

/// The most entries an archive may hold.
pub const MAX_ENTRIES: usize = 4096;
/// The largest file an archive may hold.
pub const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
/// The most an archive may unpack to.
pub const MAX_TOTAL_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// The deepest path an archive may hold.
const MAX_DEPTH: usize = 6;

/// The receipt's name, in the runtime folder.
pub const RECEIPT: &str = ".sovrium-receipt.json";

/// The own runtime's folder, and every path in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    pub root: PathBuf,
}

impl Layout {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn part(&self, sha256: &str) -> PathBuf {
        self.root.join("downloads").join(format!("{sha256}.part"))
    }

    pub fn runtime_dir(&self, version: &str, build: &Build) -> PathBuf {
        self.root
            .join("runtime")
            .join(format!("{version}-{}", build.target))
    }

    pub fn model_path(&self, model: &Model) -> PathBuf {
        self.root
            .join("models")
            .join(format!("{}.gguf", model.sha256))
    }
}

/// What an unpacked runtime holds: the archive it came from, the program,
/// and every file with its sha256.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub archive_sha256: String,
    pub program: String,
    /// Every regular file, by its `/`-separated path, with its sha256.
    pub files: BTreeMap<String, String>,
    /// Every link, by its path, with the sibling name it points to.
    pub links: BTreeMap<String, String>,
}

/// What an archive unpacked to.
#[derive(Default)]
struct Unpacked {
    files: BTreeMap<String, String>,
    links: BTreeMap<String, String>,
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

/// An archive entry's path, as a relative path inside the folder, or a
/// refusal: absolute, `..`, a drive, or too deep.
pub fn safe_relative(raw: &Path) -> io::Result<PathBuf> {
    let mut out = PathBuf::new();
    for component in raw.components() {
        match component {
            Component::Normal(part) if windows_unsafe_name(&part.to_string_lossy()) => {
                return Err(invalid(format!(
                    "{} has a name Windows reserves",
                    raw.display()
                )))
            }
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return Err(invalid(format!("{} leaves its folder", raw.display()))),
        }
    }
    if out.as_os_str().is_empty() {
        return Ok(out);
    }
    if out.components().count() > MAX_DEPTH {
        return Err(invalid(format!("{} is too deep", raw.display())));
    }
    Ok(out)
}

/// Whether a name is one Windows treats specially: a `:` (an alternate data
/// stream or a drive), a reserved device name with or without an extension
/// (`CON`, `NUL.txt`, `COM1`, …), or a trailing dot or space. Refused on every
/// computer, so an archive behaves the same everywhere.
pub fn windows_unsafe_name(name: &str) -> bool {
    const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];
    if name.contains(':') || name.ends_with('.') || name.ends_with(' ') {
        return name != "." && name != "..";
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        return true;
    }
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|rest| {
            matches!(
                rest,
                "1" | "2"
                    | "3"
                    | "4"
                    | "5"
                    | "6"
                    | "7"
                    | "8"
                    | "9"
                    | "\u{b9}"
                    | "\u{b2}"
                    | "\u{b3}"
            )
        })
    };
    numbered("COM") || numbered("LPT")
}

/// Whether a link's target stays beside it: a bare file name, nothing else.
pub fn safe_link_target(target: &Path) -> bool {
    let mut components = target.components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(name)), None) => !windows_unsafe_name(&name.to_string_lossy()),
        _ => false,
    }
}

/// Counts what an unpacking has written, against the bounds.
#[derive(Default)]
struct Budget {
    entries: usize,
    bytes: u64,
}

impl Budget {
    fn entry(&mut self) -> io::Result<()> {
        self.entries += 1;
        if self.entries > MAX_ENTRIES {
            return Err(invalid("the archive holds too many entries"));
        }
        Ok(())
    }
}

/// Copy one file out of an archive, bounded, answering its sha256.
fn write_file(
    reader: &mut dyn Read,
    dest: &Path,
    executable: bool,
    budget: &mut Budget,
) -> io::Result<String> {
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut out = File::create(dest)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    let mut size = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        size += n as u64;
        budget.bytes += n as u64;
        if size > MAX_FILE_BYTES || budget.bytes > MAX_TOTAL_BYTES {
            return Err(invalid("the archive unpacks to more than it may"));
        }
        out.write_all(&buf[..n])?;
        hasher.update(&buf[..n]);
    }
    out.sync_all()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if executable { 0o755 } else { 0o644 };
        fs::set_permissions(dest, fs::Permissions::from_mode(mode))?;
    }
    #[cfg(not(unix))]
    let _ = executable;
    Ok(hex(&hasher.finalize()))
}

#[cfg(unix)]
fn make_link(target: &Path, dest: &Path) -> io::Result<()> {
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir)?;
    }
    std::os::unix::fs::symlink(target, dest)
}

#[cfg(not(unix))]
fn make_link(_target: &Path, _dest: &Path) -> io::Result<()> {
    Err(invalid(
        "a link in an archive is not unpacked on this computer",
    ))
}

/// A relative path as the receipt spells it: its parts joined with `/`.
fn key_of(relative: &Path) -> String {
    relative
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

fn record(files: &mut BTreeMap<String, String>, relative: &Path, sha: String) {
    files.insert(key_of(relative), sha);
}

fn unpack_tar_gz(archive: &Path, into: &Path) -> io::Result<Unpacked> {
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(File::open(archive)?));
    let mut out = Unpacked::default();
    let mut budget = Budget::default();
    for entry in tar.entries()? {
        let mut entry = entry?;
        budget.entry()?;
        let relative = safe_relative(&entry.path()?)?;
        if relative.as_os_str().is_empty() {
            continue;
        }
        let dest = into.join(&relative);
        let kind = entry.header().entry_type();
        if kind.is_dir() {
            fs::create_dir_all(&dest)?;
        } else if kind.is_file() {
            let mode = entry.header().mode().unwrap_or(0o644);
            let sha = write_file(&mut entry, &dest, mode & 0o111 != 0, &mut budget)?;
            record(&mut out.files, &relative, sha);
        } else if kind.is_symlink() {
            let target = entry
                .link_name()?
                .ok_or_else(|| invalid("a link with no target"))?
                .into_owned();
            if !safe_link_target(&target) {
                return Err(invalid(format!(
                    "{} links out of its folder",
                    relative.display()
                )));
            }
            make_link(&target, &dest)?;
            out.links
                .insert(key_of(&relative), target.to_string_lossy().into_owned());
        } else if matches!(
            kind,
            tar::EntryType::XGlobalHeader | tar::EntryType::XHeader
        ) {
            continue;
        } else {
            return Err(invalid(format!(
                "{} is neither a file, a folder nor a link",
                relative.display()
            )));
        }
    }
    Ok(out)
}

fn unpack_zip(archive: &Path, into: &Path) -> io::Result<Unpacked> {
    let mut zip = zip::ZipArchive::new(File::open(archive)?).map_err(|e| invalid(e.to_string()))?;
    if zip.len() > MAX_ENTRIES {
        return Err(invalid("the archive holds too many entries"));
    }
    let mut out = Unpacked::default();
    let mut budget = Budget::default();
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|e| invalid(e.to_string()))?;
        budget.entry()?;
        let name = entry
            .name()
            .map_err(|e| invalid(e.to_string()))?
            .into_owned();
        let relative = safe_relative(Path::new(&name))?;
        if relative.as_os_str().is_empty() {
            continue;
        }
        let dest = into.join(&relative);
        if entry.is_symlink() {
            let mut target = String::new();
            entry.read_to_string(&mut target)?;
            let target = PathBuf::from(target);
            if !safe_link_target(&target) {
                return Err(invalid(format!(
                    "{} links out of its folder",
                    relative.display()
                )));
            }
            make_link(&target, &dest)?;
            out.links
                .insert(key_of(&relative), target.to_string_lossy().into_owned());
        } else if entry.is_dir() {
            fs::create_dir_all(&dest)?;
        } else {
            let executable = entry.unix_mode().is_some_and(|m| m & 0o111 != 0);
            let sha = write_file(&mut entry, &dest, executable, &mut budget)?;
            record(&mut out.files, &relative, sha);
        }
    }
    Ok(out)
}

/// The program's place in the receipt: exactly one file of that name.
pub fn find_program(files: &BTreeMap<String, String>) -> io::Result<String> {
    let wanted = if cfg!(windows) {
        format!("{PROGRAM}.exe")
    } else {
        PROGRAM.to_string()
    };
    let found: Vec<&String> = files
        .keys()
        .filter(|path| path.rsplit('/').next() == Some(wanted.as_str()))
        .collect();
    match found.as_slice() {
        [one] => Ok((*one).clone()),
        [] => Err(invalid(format!("the archive holds no {wanted}"))),
        _ => Err(invalid(format!("the archive holds {wanted} twice"))),
    }
}

/// Unpack a verified runtime archive into `dir`, atomically. The archive is
/// removed once the runtime is in place.
pub fn install_runtime(
    archive: &Path,
    kind: Archive,
    archive_sha256: &str,
    dir: &Path,
) -> io::Result<()> {
    let staging = dir.with_extension("staging");
    if staging.exists() {
        fs::remove_dir_all(&staging)?;
    }
    fs::create_dir_all(&staging)?;
    let unpacked = match kind {
        Archive::TarGz => unpack_tar_gz(archive, &staging),
        Archive::Zip => unpack_zip(archive, &staging),
    };
    let Unpacked { files, links } = match unpacked {
        Ok(unpacked) => unpacked,
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
    };
    let program = match find_program(&files) {
        Ok(program) => program,
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
    };
    let receipt = Receipt {
        archive_sha256: archive_sha256.to_string(),
        program,
        files,
        links,
    };
    let text = serde_json::to_vec_pretty(&receipt).map_err(|e| invalid(e.to_string()))?;
    {
        // Closed before the folder is renamed: Windows refuses to rename a
        // folder while a file in it is open.
        let mut out = File::create(staging.join(RECEIPT))?;
        out.write_all(&text)?;
        out.sync_all()?;
    }
    if dir.exists() {
        fs::remove_dir_all(dir)?;
    }
    fs::rename(&staging, dir)?;
    let _ = fs::remove_file(archive);
    Ok(())
}

/// Check an installed runtime before it is started: the receipt names this
/// catalogue row's archive, and every file it lists is there with the same
/// sha256. Answers the program's path.
pub fn verify_runtime(dir: &Path, archive_sha256: &str) -> io::Result<PathBuf> {
    let text = fs::read(dir.join(RECEIPT))?;
    let receipt: Receipt = serde_json::from_slice(&text).map_err(|e| invalid(e.to_string()))?;
    if receipt.archive_sha256 != archive_sha256 {
        return Err(invalid("the runtime installed is not this catalogue's"));
    }
    if !receipt.files.contains_key(&receipt.program) {
        return Err(invalid("the receipt does not list its program"));
    }
    let listed = listed_entries(&receipt);
    let mut seen = Vec::new();
    walk(dir, Path::new(""), &mut seen)?;
    for (relative, is_dir) in &seen {
        let key = key_of(relative);
        let known = if *is_dir {
            listed.dirs.contains(&key)
        } else {
            key == RECEIPT || receipt.files.contains_key(&key) || receipt.links.contains_key(&key)
        };
        if !known {
            return Err(invalid(format!("{key} is not in the receipt")));
        }
    }
    for (relative, target) in &receipt.links {
        let path = safe_relative(Path::new(relative)).map(|r| dir.join(r))?;
        let meta = fs::symlink_metadata(&path)?;
        if !meta.file_type().is_symlink() || fs::read_link(&path)? != Path::new(target) {
            return Err(invalid(format!("{relative} no longer links where it did")));
        }
    }
    for (relative, sha) in &receipt.files {
        let path = safe_relative(Path::new(relative)).map(|r| dir.join(r))?;
        let meta = fs::symlink_metadata(&path)?;
        if !meta.is_file() {
            return Err(invalid(format!("{relative} is no longer a file")));
        }
        if &sha256_of(&path)? != sha {
            return Err(invalid(format!(
                "{relative} has changed since it was checked"
            )));
        }
    }
    Ok(dir.join(safe_relative(Path::new(&receipt.program))?))
}

/// The folders a receipt's entries imply: every parent of a listed path.
struct Listed {
    dirs: Vec<String>,
}

fn listed_entries(receipt: &Receipt) -> Listed {
    let mut dirs = Vec::new();
    for path in receipt.files.keys().chain(receipt.links.keys()) {
        let parts: Vec<&str> = path.split('/').collect();
        for end in 1..parts.len() {
            let dir = parts[..end].join("/");
            if !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
    }
    Listed { dirs }
}

/// Every entry under `dir`, relative, and whether it is a folder. A link is
/// never followed.
fn walk(root: &Path, relative: &Path, out: &mut Vec<(PathBuf, bool)>) -> io::Result<()> {
    if out.len() > MAX_ENTRIES {
        return Err(invalid("the runtime folder holds too many entries"));
    }
    for entry in fs::read_dir(root.join(relative))? {
        let entry = entry?;
        let path = relative.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            out.push((path.clone(), true));
            walk(root, &path, out)?;
        } else {
            out.push((path, false));
        }
    }
    Ok(())
}

/// Move a verified model download into place.
pub fn install_model(part: &Path, path: &Path) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::rename(part, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("sovrium-own-install-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn an_entry_that_leaves_its_folder_is_refused() {
        assert!(safe_relative(Path::new("../evil")).is_err());
        assert!(safe_relative(Path::new("a/../../evil")).is_err());
        assert!(safe_relative(Path::new("/etc/passwd")).is_err());
        assert!(safe_relative(Path::new("a/b/c/d/e/f/g")).is_err());
        assert_eq!(
            safe_relative(Path::new("./llama-b1/llama-server")).unwrap(),
            PathBuf::from("llama-b1/llama-server")
        );
    }

    #[test]
    fn a_name_windows_reserves_is_refused_everywhere() {
        for name in [
            "CON",
            "con.txt",
            "NUL",
            "aux.dll",
            "COM1",
            "lpt9.log",
            "a:b",
            "stream:$DATA",
            "dot.",
            "space ",
        ] {
            assert!(windows_unsafe_name(name), "{name}");
            assert!(
                safe_relative(Path::new(&format!("llama/{name}"))).is_err(),
                "{name}"
            );
        }
        for name in [
            "llama-server",
            "llama-server.exe",
            "CONSOLE.dll",
            "COM10",
            "ggml.dll",
            "LICENSE",
        ] {
            assert!(!windows_unsafe_name(name), "{name}");
        }
        assert!(!safe_link_target(Path::new("NUL")));
    }

    #[cfg(unix)]
    #[test]
    fn the_re_check_refuses_an_entry_the_receipt_does_not_list_or_a_link_moved() {
        let dir = scratch("unlisted");
        let archive = dir.join("ok.tar.gz");
        {
            let gz = flate2::write::GzEncoder::new(
                File::create(&archive).unwrap(),
                flate2::Compression::fast(),
            );
            let mut builder = tar::Builder::new(gz);
            let mut add = |path: &str, mode: u32, bytes: &[u8]| {
                let mut header = tar::Header::new_gnu();
                header.set_size(bytes.len() as u64);
                header.set_mode(mode);
                builder.append_data(&mut header, path, bytes).unwrap();
            };
            add("llama/llama-server", 0o755, b"#!/bin/sh\n");
            add("llama/libggml.0.dylib", 0o644, b"lib");
            add("llama/libother.0.dylib", 0o644, b"other");
            let mut link = tar::Header::new_gnu();
            link.set_entry_type(tar::EntryType::Symlink);
            link.set_size(0);
            builder
                .append_link(&mut link, "llama/libggml.dylib", "libggml.0.dylib")
                .unwrap();
            builder.into_inner().unwrap().finish().unwrap();
        }
        let target = dir.join("runtime").join("b1-test");
        install_runtime(&archive, Archive::TarGz, "abc", &target).unwrap();
        let receipt: Receipt =
            serde_json::from_slice(&fs::read(target.join(RECEIPT)).unwrap()).unwrap();
        assert_eq!(
            receipt.links.get("llama/libggml.dylib").map(String::as_str),
            Some("libggml.0.dylib")
        );
        verify_runtime(&target, "abc").unwrap();

        // An extra file beside the program.
        fs::write(target.join("llama/libextra.dylib"), b"x").unwrap();
        assert!(verify_runtime(&target, "abc").is_err());
        fs::remove_file(target.join("llama/libextra.dylib")).unwrap();
        verify_runtime(&target, "abc").unwrap();

        // A link pointed elsewhere.
        fs::remove_file(target.join("llama/libggml.dylib")).unwrap();
        std::os::unix::fs::symlink("libother.0.dylib", target.join("llama/libggml.dylib")).unwrap();
        assert!(verify_runtime(&target, "abc").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_link_may_only_name_a_file_beside_it() {
        assert!(safe_link_target(Path::new("libllama.0.dylib")));
        assert!(!safe_link_target(Path::new("../libllama.dylib")));
        assert!(!safe_link_target(Path::new("/usr/lib/libc.dylib")));
        assert!(!safe_link_target(Path::new("sub/lib.dylib")));
        assert!(!safe_link_target(Path::new("")));
    }

    #[test]
    fn the_program_is_found_once_or_refused() {
        let name = if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        };
        let mut files = BTreeMap::new();
        files.insert(format!("llama-b1/{name}"), "a".to_string());
        files.insert("llama-b1/LICENSE".into(), "b".to_string());
        assert_eq!(find_program(&files).unwrap(), format!("llama-b1/{name}"));
        files.insert(format!("other/{name}"), "c".to_string());
        assert!(find_program(&files).is_err());
        assert!(find_program(&BTreeMap::new()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_tar_with_a_link_out_of_its_folder_is_refused_and_leaves_nothing() {
        let dir = scratch("tar-link");
        let archive = dir.join("evil.tar.gz");
        {
            let gz = flate2::write::GzEncoder::new(
                File::create(&archive).unwrap(),
                flate2::Compression::fast(),
            );
            let mut builder = tar::Builder::new(gz);
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            header.set_mode(0o777);
            builder
                .append_link(&mut header, "llama/evil", "../../outside")
                .unwrap();
            builder.into_inner().unwrap().finish().unwrap();
        }
        let target = dir.join("runtime").join("b1-test");
        let error = install_runtime(&archive, Archive::TarGz, "x", &target).unwrap_err();
        assert!(error.to_string().contains("links out"), "{error}");
        assert!(!target.exists());
        assert!(!target.with_extension("staging").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_zip_entry_that_climbs_out_is_refused() {
        let dir = scratch("zip-climb");
        let archive = dir.join("evil.zip");
        {
            let mut zip = zip::ZipWriter::new(File::create(&archive).unwrap());
            zip.start_file("../escape.txt", zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(b"x").unwrap();
            zip.finish().unwrap();
        }
        let target = dir.join("runtime").join("b1-test");
        assert!(install_runtime(&archive, Archive::Zip, "x", &target).is_err());
        assert!(!dir.join("escape.txt").exists());
        assert!(!target.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unpacked_runtime_is_checked_file_by_file_before_each_start() {
        let dir = scratch("verify");
        let archive = dir.join("ok.zip");
        let name = if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        };
        {
            let mut zip = zip::ZipWriter::new(File::create(&archive).unwrap());
            let options = zip::write::SimpleFileOptions::default().unix_permissions(0o755);
            zip.start_file(name, options).unwrap();
            zip.write_all(b"#!/bin/sh\n").unwrap();
            zip.start_file("LICENSE", zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(b"MIT").unwrap();
            zip.finish().unwrap();
        }
        let target = dir.join("runtime").join("b1-test");
        install_runtime(&archive, Archive::Zip, "abc", &target).unwrap();
        assert!(!archive.exists(), "the archive is removed once unpacked");
        assert_eq!(verify_runtime(&target, "abc").unwrap(), target.join(name));
        // Another catalogue row's runtime is not this one.
        assert!(verify_runtime(&target, "def").is_err());
        // A file changed after the check is refused.
        fs::write(target.join("LICENSE"), b"GPL").unwrap();
        assert!(verify_runtime(&target, "abc").is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
