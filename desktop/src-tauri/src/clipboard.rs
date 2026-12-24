// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Writing the clipboard for the engine's `clipboard` (ADR-115 D3, W5).
//!
//! # Write only
//!
//! This module puts plain text on the clipboard and nothing else. It has no
//! function that reads it, and the shell carries no crate that does: reading
//! the clipboard is deferred by the founder (ADR-115 D10) and needs a decision
//! of its own. The route is AppKit's `NSPasteboard` (`clearContents`, then
//! `setString:forType:` with the plain-text type), through the `objc2-app-kit`
//! binding already in the tree; `tauri-plugin-clipboard-manager` was not taken
//! because it reads as well as writes.
//!
//! # The main thread, with a deadline
//!
//! The write runs on the main thread, where AppKit expects it, and the request's
//! thread waits for it until the request's deadline. A write that has not
//! started by then is cancelled rather than left to land after the engine was
//! told it failed: the person's clipboard changes only when the engine hears
//! `ok`.
//!
//! # Other systems
//!
//! macOS only. Linux and Windows have no adapter, so `hello` does not offer
//! `clipboard` there and the engine answers `computer_unsupported` itself
//! (ADR-115 D3: an operation lands on an OS with its measurement).

use std::time::Instant;

use tauri::{AppHandle, Runtime};

/// Put `text` on the clipboard as plain text, replacing what was there.
///
/// `Err` carries the reason for the shell's log, never for the engine: the
/// caller answers with its own words.
pub fn write_text<R: Runtime>(
    app: &AppHandle<R>,
    text: String,
    deadline: Instant,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        macos::write_text(app, text, deadline)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, text, deadline);
        Err("this build has no clipboard adapter for this system".into())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::sync::atomic::{AtomicU8, Ordering};
    use std::sync::{mpsc, Arc};
    use std::time::Instant;

    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;
    use tauri::{AppHandle, Runtime};

    const WAITING: u8 = 0;
    const STARTED: u8 = 1;
    const ABANDONED: u8 = 2;

    pub fn write_text<R: Runtime>(
        app: &AppHandle<R>,
        text: String,
        deadline: Instant,
    ) -> Result<(), String> {
        let (sender, receiver) = mpsc::channel();
        // Who goes first: the main thread starting the write, or this thread
        // giving up on it. Exactly one of the two wins the exchange.
        let state = Arc::new(AtomicU8::new(WAITING));
        let on_main = Arc::clone(&state);
        app.run_on_main_thread(move || {
            if on_main
                .compare_exchange(WAITING, STARTED, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                let _ = sender.send(write_now(&text));
            }
        })
        .map_err(|e| format!("the main thread did not take the clipboard write: {e}"))?;
        let wait = deadline.saturating_duration_since(Instant::now());
        match receiver.recv_timeout(wait) {
            Ok(result) => result,
            Err(_) => {
                if state
                    .compare_exchange(WAITING, ABANDONED, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
                {
                    return Err("the clipboard write did not start before the deadline".into());
                }
                // Started just now: it is quick, and its answer is the truth.
                receiver
                    .recv()
                    .unwrap_or_else(|_| Err("the clipboard write ended without an answer".into()))
            }
        }
    }

    fn write_now(text: &str) -> Result<(), String> {
        let board = NSPasteboard::generalPasteboard();
        board.clearContents();
        let string = NSString::from_str(text);
        // SAFETY: an immutable `NSString` constant AppKit exports for the
        // process's lifetime.
        let plain = unsafe { NSPasteboardTypeString };
        if board.setString_forType(&string, plain) {
            Ok(())
        } else {
            Err("the pasteboard did not take the text".into())
        }
    }
}
