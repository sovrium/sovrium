// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The notifications the shell shows for the engine's `notify` (ADR-115 D3):
//! the permission, the delivery and the click, through one API.
//!
//! # One API, not two
//!
//! macOS credits every notification to the bundle that sent it, so every
//! notification of every app the shell runs reads "Sovrium". The name of the
//! app that sent it goes on the subtitle line, which only UserNotifications
//! offers here: `tauri-plugin-notification` 2.8.1 has no subtitle on desktop,
//! answers "granted" without asking (ADR-115 M8), and delivers through the
//! deprecated `NSUserNotificationCenter` with a waiting thread per notification
//! (M10). The permission already went through UserNotifications, so delivery
//! and the click now do too, and the plugin is gone.
//!
//! # Only from a bundle
//!
//! Calling `UNUserNotificationCenter` from a process outside an `.app` bundle
//! raises an Objective-C exception and aborts the shell (M7). Every call below
//! is behind [`available`]; an unbundled build (`tauri dev`) offers no
//! `notify`, so the engine answers `computer_unsupported` itself.
//!
//! # Elsewhere
//!
//! Linux and Windows offer no `notify` yet (`computer::offered_ops`): an
//! operation lands on an OS with its measurement. Every function here answers
//! "not available" there.

use std::sync::mpsc;
use std::time::Instant;

use crate::computer_host::Permission;

/// One notification, as the shell shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub title: String,
    /// The display name of the app that sent it ([`crate::computer_host::subtitle_for`]).
    pub subtitle: Option<String>,
    pub body: Option<String>,
    /// The sending app's key, read back when the notification is clicked.
    pub app_key: String,
}

/// The answer a framework completion handler sends, if it comes before
/// `deadline`. A completion that never comes (the person walked away from the
/// prompt) costs the request its deadline and nothing more: the shell answers
/// anyway, within the engine's own wait (ADR-115 D4).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn wait_for<T>(rx: &mpsc::Receiver<T>, deadline: Instant) -> Option<T> {
    rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .ok()
}

/// The error a framework call answered with, as `NSError` describes it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SystemError {
    pub domain: String,
    pub code: isize,
    /// `localizedDescription`: the system's own sentence, in the person's
    /// language. It reaches the run step, cleaned and bounded by
    /// [`crate::computer_host::system_reason`].
    pub description: String,
}

/// What the answer to the authorization request means. A refusal is the
/// person's only when the system raised no error: an error means the system
/// refused the request itself, often without showing any prompt, so telling
/// the person to "turn notifications back on" would send them looking for a
/// switch that does not exist. The cause is logged here, once, with the
/// error's domain and code (rule E6); the run step gets the description.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn from_request(granted: bool, error: Option<SystemError>) -> Permission {
    match (granted, error) {
        (true, _) => Permission::Allowed,
        (false, None) => Permission::Denied,
        (false, Some(error)) => {
            log::warn!(
                "the notification authorization request failed ({} {}): {}",
                error.domain,
                error.code,
                error.description
            );
            Permission::Failed(error.description)
        }
    }
}

/// Whether this build can show a notification at all: macOS, from a bundle.
pub fn available() -> bool {
    #[cfg(target_os = "macos")]
    {
        macos::bundled()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// Where the permission stands, asking the person at first use. Reached only
/// when [`available`]; answers `Allowed` elsewhere for the day it is not.
pub fn ensure_permission(deadline: Instant) -> Permission {
    #[cfg(target_os = "macos")]
    {
        macos::ensure_permission(deadline)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = deadline;
        Permission::Allowed
    }
}

/// Hand one notification to the OS, waiting for its acceptance until
/// `deadline`. `Err` carries a reason for the log, never for the engine.
pub fn show(notice: &Notice, deadline: Instant) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        macos::show(notice, deadline)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (notice, deadline);
        Err("this OS has no notification adapter".into())
    }
}

/// Call `on_click` with the sending app's key whenever the person clicks a
/// notification. Registered once, at setup; nothing is registered where
/// notifications are not [`available`].
pub fn listen_for_clicks(on_click: impl Fn(Option<String>) + Send + Sync + 'static) {
    #[cfg(target_os = "macos")]
    {
        macos::listen_for_clicks(Box::new(on_click));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = on_click;
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{mpsc, OnceLock};
    use std::time::Instant;

    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread};
    use objc2_foundation::{NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent,
        UNNotification, UNNotificationPresentationOptions, UNNotificationRequest,
        UNNotificationResponse, UNNotificationSettings, UNUserNotificationCenter,
        UNUserNotificationCenterDelegate,
    };

    use super::{from_request, wait_for, Notice, Permission, SystemError};

    /// The action identifier of a plain click on the notification, as opposed
    /// to a dismissal or a custom action (the shell registers none).
    const DEFAULT_ACTION: &str = "com.apple.UNNotificationDefaultActionIdentifier";

    pub fn bundled() -> bool {
        NSBundle::mainBundle()
            .bundlePath()
            .to_string()
            .ends_with(".app")
    }

    fn center() -> Retained<UNUserNotificationCenter> {
        UNUserNotificationCenter::currentNotificationCenter()
    }

    fn status(deadline: Instant) -> Option<UNAuthorizationStatus> {
        let (tx, rx) = mpsc::sync_channel(1);
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: the framework hands a valid settings object for the
            // duration of the call.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let _ = tx.try_send(status);
        });
        center().getNotificationSettingsWithCompletionHandler(&block);
        wait_for(&rx, deadline)
    }

    /// The person's answer to the prompt, or the error macOS gave instead of
    /// one. An error usually means no prompt was shown at all (seen with a
    /// bundle whose signature does not bind its `Info.plist`).
    fn request(deadline: Instant) -> Option<(bool, Option<SystemError>)> {
        let (tx, rx) = mpsc::sync_channel(1);
        let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            // SAFETY: the framework passes nil or a valid error for the
            // duration of the call.
            let error = unsafe { error.as_ref() }.map(|error| SystemError {
                domain: error.domain().to_string(),
                code: error.code(),
                description: error.localizedDescription().to_string(),
            });
            let _ = tx.try_send((granted.as_bool(), error));
        });
        center().requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &block,
        );
        wait_for(&rx, deadline)
    }

    pub fn ensure_permission(deadline: Instant) -> Permission {
        if !bundled() {
            // Never reached: `notify` is not offered without a bundle.
            return Permission::Denied;
        }
        match status(deadline) {
            Some(UNAuthorizationStatus::Denied) => Permission::Denied,
            Some(UNAuthorizationStatus::NotDetermined) => match request(deadline) {
                Some((granted, error)) => from_request(granted, error),
                None => Permission::Undecided,
            },
            Some(_) => Permission::Allowed,
            None => Permission::Undecided,
        }
    }

    /// A fresh identifier per notification: one that repeated would replace
    /// the notification already in Notification Center.
    fn next_identifier() -> String {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        format!(
            "sovrium-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        )
    }

    pub fn show(notice: &Notice, deadline: Instant) -> Result<(), String> {
        if !bundled() {
            return Err("not running from an application bundle".into());
        }
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&notice.title));
        if let Some(subtitle) = notice.subtitle.as_deref().filter(|s| !s.is_empty()) {
            content.setSubtitle(&NSString::from_str(subtitle));
        }
        if let Some(body) = notice.body.as_deref().filter(|b| !b.is_empty()) {
            content.setBody(&NSString::from_str(body));
        }
        // The thread groups one app's notifications together in Notification
        // Center, and carries the sender back to the click. It is never shown.
        content.setThreadIdentifier(&NSString::from_str(&notice.app_key));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&next_identifier()),
            &content,
            None,
        );
        let (tx, rx) = mpsc::sync_channel(1);
        let block = RcBlock::new(move |error: *mut NSError| {
            // SAFETY: the framework passes nil or a valid error for the
            // duration of the call.
            let outcome = match unsafe { error.as_ref() } {
                None => Ok(()),
                Some(error) => Err(error.localizedDescription().to_string()),
            };
            let _ = tx.try_send(outcome);
        });
        center().addNotificationRequest_withCompletionHandler(&request, Some(&block));
        wait_for(&rx, deadline)
            .unwrap_or_else(|| Err("the system did not confirm it in time".into()))
    }

    type OnClick = Box<dyn Fn(Option<String>) + Send + Sync>;
    static ON_CLICK: OnceLock<OnClick> = OnceLock::new();

    define_class!(
        /// The notification centre's delegate: shows a notification even
        /// while Sovrium is the frontmost app, and hands a click to
        /// [`ON_CLICK`].
        #[unsafe(super(NSObject))]
        #[name = "SovriumNotificationDelegate"]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                completion_handler: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                // Without this, macOS keeps a notification out of sight while
                // the sending app is frontmost, and the shell often is.
                completion_handler.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                completion_handler: &DynBlock<dyn Fn()>,
            ) {
                if response.actionIdentifier().to_string() == DEFAULT_ACTION {
                    let sender = response
                        .notification()
                        .request()
                        .content()
                        .threadIdentifier()
                        .to_string();
                    if let Some(on_click) = ON_CLICK.get() {
                        on_click((!sender.is_empty()).then_some(sender));
                    }
                }
                completion_handler.call(());
            }
        }
    );

    pub fn listen_for_clicks(on_click: OnClick) {
        if !bundled() || ON_CLICK.set(on_click).is_err() {
            return;
        }
        // SAFETY: `init` on a fresh allocation of a plain NSObject subclass.
        let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
        center().setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The centre holds its delegate weakly: this one lives as long as
        // the process, on purpose.
        std::mem::forget(delegate);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn a_completion_that_never_comes_costs_the_deadline_and_no_more() {
        let (_tx, rx) = mpsc::sync_channel::<bool>(1);
        let started = Instant::now();
        let deadline = started + Duration::from_millis(60);
        assert_eq!(wait_for(&rx, deadline), None);
        let waited = started.elapsed();
        assert!(waited >= Duration::from_millis(60), "{waited:?}");
        assert!(waited < Duration::from_secs(2), "{waited:?}");
    }

    #[test]
    fn a_completion_in_time_is_read_and_a_passed_deadline_does_not_wait() {
        let (tx, rx) = mpsc::sync_channel(1);
        tx.send(true).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        assert_eq!(wait_for(&rx, deadline), Some(true));
        let (_tx, rx) = mpsc::sync_channel::<bool>(1);
        let started = Instant::now();
        assert_eq!(wait_for(&rx, started), None);
        assert!(started.elapsed() < Duration::from_millis(50));
    }

    #[test]
    fn a_completion_from_another_thread_arrives() {
        let (tx, rx) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            let _ = tx.try_send(false);
        });
        let deadline = Instant::now() + Duration::from_secs(5);
        assert_eq!(wait_for(&rx, deadline), Some(false));
    }

    fn system_error(description: &str) -> SystemError {
        SystemError {
            domain: "UNErrorDomain".into(),
            code: 1,
            description: description.into(),
        }
    }

    #[test]
    fn only_a_refusal_without_an_error_is_the_persons() {
        assert_eq!(from_request(true, None), Permission::Allowed);
        assert_eq!(from_request(false, None), Permission::Denied);
        assert_eq!(
            from_request(false, Some(system_error("Notifications are not allowed"))),
            Permission::Failed("Notifications are not allowed".into())
        );
        // A grant is a grant: an error beside it does not take it back.
        assert_eq!(
            from_request(true, Some(system_error("ignored"))),
            Permission::Allowed
        );
    }

    #[test]
    fn a_test_process_is_not_a_bundle_so_nothing_is_offered_or_shown() {
        // `cargo test` runs a bare executable: the M7 guard must hold here,
        // or this test aborts the whole run instead of failing.
        assert!(!available());
        let notice = Notice {
            title: "Paid".into(),
            subtitle: Some("Invoices".into()),
            body: None,
            app_key: "/apps/invoices".into(),
        };
        assert!(show(&notice, Instant::now() + Duration::from_secs(1)).is_err());
        listen_for_clicks(|_| panic!("no click outside a bundle"));
    }
}
