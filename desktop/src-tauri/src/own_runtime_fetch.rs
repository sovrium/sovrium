// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Downloading one catalogue row (ADR-166 D3): bounded, resumable, and
//! checked against its sha256 before anything else may read it.
//!
//! # The bounds
//!
//! The shell's counterpart of the engine's `withFetchTimeout`: a connection
//! must open within [`CONNECT_TIMEOUT`], and a download that receives no byte
//! for [`IDLE_TIMEOUT`] is cut (kept for a resume). No limit on the whole
//! transfer, since a model is gigabytes on a slow line; instead the transfer is
//! bounded by the row's own size: a server that sends one byte more than the
//! catalogue says is cut and its bytes deleted. At most [`MAX_REDIRECTS`]
//! redirects, each to an `https` address. No cookie, no identity, no
//! telemetry: the request names the file and nothing else.
//!
//! # Resume
//!
//! The bytes arrive in `<sha256>.part`. A later download of the same row asks
//! for the rest (`Range: bytes=<held>-`); a server that answers `200` instead
//! of `206` is read from the start again. The bytes already held are hashed
//! again before the rest is asked for, so the sha256 covers the whole file
//! whatever the number of attempts.
//!
//! # The check
//!
//! A file whose sha256 differs from the catalogue's is deleted, never kept and
//! never retried in place: [`FetchFailure::Damaged`]. Only a file that
//! matched leaves this module, and only as a path the caller then moves.

use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::time::Duration;

use sha2::{Digest, Sha256};

/// How long a connection may take to open.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);

/// How long a download may go without a byte before it is cut.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

/// How many redirects a download may follow.
pub const MAX_REDIRECTS: usize = 5;

/// Why a download ended without a verified file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchFailure {
    /// Cut, refused or unreachable: the bytes held are kept for a resume.
    Interrupted,
    /// The disk is full.
    NoSpace,
    /// The bytes do not match the catalogue (sha256, or more than its size):
    /// deleted.
    Damaged,
}

/// One row to download: where from, and what it must be.
#[derive(Debug, Clone, Copy)]
pub struct Wanted<'a> {
    pub url: &'a str,
    pub size: u64,
    pub sha256: &'a str,
}

/// The HTTP client every download goes through.
///
/// `https_only` is `false` in tests alone, whose stand-in server listens on a
/// loopback literal; the catalogue already refuses any other `http` address.
pub fn client(https_only: bool) -> Result<reqwest::Client, String> {
    // Tauri builds `reqwest` with `rustls-no-provider`: the process-wide
    // provider is installed here, as `tauri-plugin-updater` installs it.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        #[expect(
            deprecated,
            reason = "ring is the provider the updater installs too; the replacement, \
                      aws-lc-rs, is a new native library to build on every OS"
        )]
        let provider = rustls::crypto::ring::default_provider();
        let _ = provider.install_default();
    }
    let redirects = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            attempt.error("too many redirects")
        } else if https_only && attempt.url().scheme() != "https" {
            attempt.error("a redirect left https")
        } else {
            attempt.follow()
        }
    });
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(IDLE_TIMEOUT)
        .redirect(redirects)
        .https_only(https_only)
        .user_agent("sovrium-desktop")
        .build()
        .map_err(|e| format!("the download client could not be built: {e}"))
}

fn io_failure(error: &std::io::Error) -> FetchFailure {
    if error.kind() == ErrorKind::StorageFull {
        FetchFailure::NoSpace
    } else {
        FetchFailure::Interrupted
    }
}

/// Hash what a partial file already holds; answers its length.
fn hash_held(file: &mut File, hasher: &mut Sha256) -> std::io::Result<u64> {
    file.seek(SeekFrom::Start(0))?;
    let mut buf = vec![0u8; 1024 * 1024];
    let mut total = 0u64;
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            return Ok(total);
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
}

/// The sha256 of a whole file, in lower-case hexadecimal.
pub fn sha256_of(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    hash_held(&mut file, &mut hasher)?;
    Ok(hex(&hasher.finalize()))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Where a `206` answer starts, from its `Content-Range: bytes <a>-<b>/<n>`.
pub fn range_start(content_range: &str) -> Option<u64> {
    content_range
        .trim()
        .strip_prefix("bytes ")?
        .split('-')
        .next()?
        .trim()
        .parse()
        .ok()
}

/// Download `wanted` into `part`, resuming what it holds, and check it.
/// `progress` is told the bytes held after each piece. On success `part` is
/// the whole file and its sha256 matched; the caller moves it.
pub async fn fetch(
    client: &reqwest::Client,
    wanted: Wanted<'_>,
    part: &Path,
    mut progress: impl FnMut(u64),
) -> Result<(), FetchFailure> {
    if let Some(dir) = part.parent() {
        std::fs::create_dir_all(dir).map_err(|e| io_failure(&e))?;
    }
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(part)
        .map_err(|e| io_failure(&e))?;
    let mut hasher = Sha256::new();
    let mut held = hash_held(&mut file, &mut hasher).map_err(|e| io_failure(&e))?;
    if held > wanted.size {
        // More than the row holds: nothing in it can be trusted.
        drop(file);
        let _ = std::fs::remove_file(part);
        return Err(FetchFailure::Damaged);
    }
    progress(held);

    if held < wanted.size {
        let mut request = client.get(wanted.url);
        if held > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={held}-"));
        }
        let mut response = request
            .send()
            .await
            .map_err(|_| FetchFailure::Interrupted)?;
        let status = response.status();
        let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT
            && response
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .and_then(range_start)
                == Some(held);
        if !resumed {
            if !status.is_success() || status == reqwest::StatusCode::PARTIAL_CONTENT {
                // Refused, or a range that is not the one asked: keep what is
                // held and try again later.
                return Err(FetchFailure::Interrupted);
            }
            // A whole answer: start the file again.
            file.set_len(0).map_err(|e| io_failure(&e))?;
            hasher = Sha256::new();
            held = 0;
            progress(0);
        }
        file.seek(SeekFrom::Start(held))
            .map_err(|e| io_failure(&e))?;
        loop {
            let piece = match response.chunk().await {
                Ok(Some(piece)) => piece,
                Ok(None) => break,
                Err(_) => {
                    let _ = file.sync_all();
                    return Err(FetchFailure::Interrupted);
                }
            };
            if held + piece.len() as u64 > wanted.size {
                drop(file);
                let _ = std::fs::remove_file(part);
                return Err(FetchFailure::Damaged);
            }
            file.write_all(&piece).map_err(|e| io_failure(&e))?;
            hasher.update(&piece);
            held += piece.len() as u64;
            progress(held);
        }
        file.sync_all().map_err(|e| io_failure(&e))?;
        if held < wanted.size {
            return Err(FetchFailure::Interrupted);
        }
    }

    if hex(&hasher.finalize()) != wanted.sha256 {
        drop(file);
        let _ = std::fs::remove_file(part);
        return Err(FetchFailure::Damaged);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_content_range_names_where_the_answer_starts() {
        assert_eq!(range_start("bytes 100-199/200"), Some(100));
        assert_eq!(range_start("bytes 0-0/1"), Some(0));
        assert_eq!(range_start("bytes */200"), None);
        assert_eq!(range_start("items 1-2/3"), None);
    }

    #[test]
    fn the_sha256_of_a_file_is_its_lower_case_hex() {
        let dir = std::env::temp_dir().join(format!("sovrium-sha-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("abc");
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(
            sha256_of(&path).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
