// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! A file the app pane downloaded carries the mark every browser download
//! carries, so the operating system treats it as coming from the web: on
//! macOS, Gatekeeper checks it before it first opens.
//!
//! * **macOS**: the `com.apple.quarantine` extended attribute, set by the shell
//!   once the download has finished ([`mark`]). The `LSFileQuarantineEnabled`
//!   Info.plist key is not used: it would quarantine every file the shell
//!   writes, the person's own configuration included.
//! * **Windows**: WebView2 saves a download through the Attachment Execution
//!   Service and writes the Mark-of-the-Web (`Zone.Identifier`) itself; the
//!   shell adds nothing. The packaging-tier check confirms it on a Windows
//!   build (`specs/infrastructure/binary-packaging-tier/desktop-pane-containment.md`).
//! * **Linux**: no such mark exists; nothing is done.

use std::path::Path;

/// The extended attribute macOS reads.
pub const QUARANTINE_ATTRIBUTE: &str = "com.apple.quarantine";

/// The attribute's value: flags, the time in hex seconds, and the agent name.
/// `0081` is "downloaded, not yet opened", the value a browser writes.
pub fn quarantine_value(now_secs: u64) -> String {
    format!("0081;{now_secs:08x};Sovrium;")
}

/// Mark `path` as downloaded from the web. Answers whether it was marked; a
/// platform without such a mark answers `true`, since there is nothing to do.
#[cfg(target_os = "macos")]
pub fn mark(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let value = quarantine_value(now);
    let (Ok(file), Ok(name)) = (
        std::ffi::CString::new(path.as_os_str().as_bytes()),
        std::ffi::CString::new(QUARANTINE_ATTRIBUTE),
    ) else {
        return false;
    };
    // SAFETY: NUL-terminated path and name, a value buffer and its length.
    unsafe {
        libc::setxattr(
            file.as_ptr(),
            name.as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
            0,
        ) == 0
    }
}

#[cfg(not(target_os = "macos"))]
pub fn mark(_path: &Path) -> bool {
    true
}

/// The quarantine attribute of `path`, if any (tests and diagnostics).
#[cfg(target_os = "macos")]
pub fn read(path: &Path) -> Option<String> {
    use std::os::unix::ffi::OsStrExt;
    let file = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let name = std::ffi::CString::new(QUARANTINE_ATTRIBUTE).ok()?;
    let mut buffer = [0u8; 256];
    // SAFETY: NUL-terminated path and name, an out-buffer and its length.
    let len = unsafe {
        libc::getxattr(
            file.as_ptr(),
            name.as_ptr(),
            buffer.as_mut_ptr().cast(),
            buffer.len(),
            0,
            0,
        )
    };
    usize::try_from(len)
        .ok()
        .map(|len| String::from_utf8_lossy(&buffer[..len]).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_value_is_the_one_a_browser_writes() {
        assert_eq!(quarantine_value(0x6760_0000), "0081;67600000;Sovrium;");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_downloaded_file_carries_the_quarantine_attribute() {
        let path = std::env::temp_dir().join(format!(
            "sovrium-quarantine-{}-{}",
            std::process::id(),
            crate::apps::new_app_id().unwrap()
        ));
        std::fs::write(&path, b"x").unwrap();
        assert!(read(&path).is_none());
        assert!(mark(&path));
        let value = read(&path).expect("the attribute is set");
        assert!(
            value.starts_with("0081;") && value.ends_with(";Sovrium;"),
            "{value}"
        );
        let _ = std::fs::remove_file(path);
    }
}
