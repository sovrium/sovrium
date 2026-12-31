// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Sovrium's own update: once a day the shell asks whether a new version is
//! out, tells the person in every window and in the tray, and installs it when
//! they say so (ADR-036 D8, A5 and A6).
//!
//! | Module                     | Holds                                        |
//! | -------------------------- | -------------------------------------------- |
//! | [`crate::update_status`]   | What a check comes to, and what is kept      |
//! | [`crate::update_check`]    | The two requests, and who shares them        |
//! | [`crate::update_install`]  | The order of an installation                 |
//! | [`crate::update_live`]     | Its steps, on the real application           |
//! | [`crate::update_hold`]     | What waits meanwhile: a change, a quit       |
//! | this one                   | The state, the clock, the windows, the tray  |
//!
//! # The bounds of the request
//!
//! 1. **It belongs to the shell only.** A server run outside the shell has a
//!    release check of its own, with its own switch (`SOVRIUM_UPDATE_CHECK`,
//!    A5), which this one neither starts nor changes. The engines the shell
//!    starts have none: `SOVRIUM_INSTALL_METHOD=desktop`, set in `sidecar.rs`,
//!    keeps them from checking by themselves and makes `sovrium update`
//!    decline to install.
//! 2. **It can be turned off.** [`crate::settings::Settings::check_updates`] is
//!    the one switch, read before every request, the person's own click
//!    included. Off, nothing is asked, an update already known is hidden, and
//!    one being downloaded is given up. One whose installation has begun is
//!    finished: every app is stopped by then.
//! 3. **It carries no identity, no telemetry and no configuration content.**
//!    The address in `tauri.conf.json` is a fixed one: it names neither the
//!    version in use nor the platform, and both are compared on the person's
//!    computer. The published advisories are read whole, by a run of the
//!    engine that is given no token. No text of theirs reaches a window, a
//!    dialog, the tray or the log.
//! 4. **At most once a day by itself**, at opening or while Sovrium stays
//!    open, whether the last one was answered or not. The advisories are read
//!    only when a newer version is on offer, or when the person asks.
//!
//! # Only an update signed with the project's key installs
//!
//! `plugins.updater.pubkey` in `tauri.conf.json` holds the public half of the
//! project's Ed25519 key. The key exists and a second one is never generated:
//! custody is D8's decision, and a lost key ends updates for every installed
//! copy. It is read at **verification** time, so an update that the matching
//! private key did not sign fails to install, and the person is told.
//!
//! A copy whose field is empty (0.31.0 and earlier) checks normally and fails
//! the verification of every install: its user downloads a newer version once
//! by hand, and later versions update in place.
//!
//! # Nothing here is on the boot path
//!
//! [`check_daily`] runs on a thread of its own once `setup` is done. A failed,
//! refused, unreachable or absent update must never stop the app from opening:
//! a person whose network is down owns their software just the same.

use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, Runtime, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::update_check::{ask_latest, read_advisories, SharedCheck};
use crate::update_hold::{Quit, Writing};
use crate::update_install::{self, Cancel, Ended};
use crate::update_live::Live;
use crate::update_status::{
    decide, offered, version_to_compare, view, Answer, Kept, Latest, Step, View, DAY,
};
use crate::words::{self, UpdateWords};
use crate::{builders, local_models, settings, tray, windows};

/// The event every window hears when anything about the update changes, with
/// the whole [`View`].
pub const CHANGED_EVENT: &str = "update:changed";

/// The file beside `settings.json` that holds [`Kept`]: never an app's own.
const STORE_FILE: &str = "updates.json";
const STORE_KEY: &str = "updates";

/// How long a quit may be refused while a new version is written: past it, the
/// installation hangs. While macOS asks for a password, the main thread waits
/// for the answer, and so does any quit.
const HOLD_LIMIT: Duration = Duration::from_secs(120);
/// How long a process that is already ending may wait for the same.
const LEAVE_LIMIT: Duration = Duration::from_secs(30);

#[derive(Default)]
struct State {
    /// Read from the file on first use.
    kept: Option<Kept>,
    step: Step,
}

#[derive(Default)]
struct Told {
    view: Option<View>,
    /// The version the tray names.
    version: Option<String>,
}

/// Everything the shell knows about its own update.
#[derive(Default)]
pub struct Updates {
    state: Mutex<State>,
    /// What the windows were last told: held while telling them, so that they
    /// hear the changes in order.
    told: Mutex<Told>,
    shared: SharedCheck,
    /// The installation under way.
    installing: Mutex<Option<Arc<Cancel>>>,
    /// The part of it that a quit must not cut.
    pub writing: Writing,
    /// Wakes the daily look when what it waits for has moved.
    moved: Mutex<bool>,
    wake: Condvar,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Is the shell allowed to make a request at all?
pub fn enabled<R: Runtime>(app: &AppHandle<R>) -> bool {
    settings::load(app).check_updates
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

/// The length of a day, which a scripted test build may shorten.
fn day() -> Duration {
    #[cfg(feature = "scripted-ui")]
    if let Some(day) = crate::scripted_ui::update_day_override() {
        return day;
    }
    DAY
}

pub fn running_version<R: Runtime>(app: &AppHandle<R>) -> String {
    app.package_info().version.to_string()
}

fn words_of<R: Runtime>(app: &AppHandle<R>) -> &'static UpdateWords {
    words::update(&builders::locale(app))
}

// ---------------------------------------------------------------------------
// What is known, and who hears it
// ---------------------------------------------------------------------------

fn load_kept<R: Runtime>(app: &AppHandle<R>) -> Kept {
    use tauri_plugin_store::StoreExt;
    app.store(STORE_FILE)
        .ok()
        .and_then(|store| store.get(STORE_KEY))
        .and_then(|value| serde_json::from_value::<Kept>(value).ok())
        .unwrap_or_default()
        .under(&running_version(app))
}

fn save_kept<R: Runtime>(app: &AppHandle<R>, kept: &Kept) {
    use tauri_plugin_store::StoreExt;
    let saved = app
        .store(STORE_FILE)
        .map_err(|e| e.to_string())
        .and_then(|store| {
            store.set(
                STORE_KEY,
                serde_json::to_value(kept).map_err(|e| e.to_string())?,
            );
            store.save().map_err(|e| e.to_string())
        });
    if let Err(error) = saved {
        log::warn!("what is known of the update could not be kept: {error}");
    }
}

/// Read what is known, change it, keep it, and tell the windows.
pub fn change<R: Runtime, T>(
    app: &AppHandle<R>,
    mutate: impl FnOnce(&mut Kept, &mut Step) -> T,
) -> T {
    let updates = app.state::<Updates>();
    let answer = {
        let mut state = lock(&updates.state);
        let State { kept, step } = &mut *state;
        let kept = kept.get_or_insert_with(|| load_kept(app));
        let before = kept.clone();
        let answer = mutate(kept, step);
        if *kept != before {
            save_kept(app, kept);
        }
        answer
    };
    tell(app);
    answer
}

fn kept_now<R: Runtime>(app: &AppHandle<R>) -> (Kept, Step) {
    let updates = app.state::<Updates>();
    let mut state = lock(&updates.state);
    let step = state.step;
    let kept = state.kept.get_or_insert_with(|| load_kept(app));
    (kept.clone(), step)
}

fn view_now<R: Runtime>(app: &AppHandle<R>) -> View {
    let (kept, step) = kept_now(app);
    view(&kept, step, enabled(app), now(), day())
}

/// Tell every window and the tray what has changed since they were last told.
fn tell<R: Runtime>(app: &AppHandle<R>) {
    let updates = app.state::<Updates>();
    let mut told = lock(&updates.told);
    let view = view_now(app);
    if told.view.as_ref() != Some(&view) {
        local_models::send_to_every_panel(app, CHANGED_EVENT, &view);
        told.view = Some(view);
    }
    let version = available(app);
    let item_moved = told.version != version;
    told.version = version;
    drop(told);
    if item_moved {
        tray::refresh(app);
    }
}

/// The version on offer, for the tray. `None` when none is known, which is
/// also what a failed check leaves behind.
pub fn available<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    offered(&kept_now(app).0, enabled(app)).map(|found| found.version.clone())
}

/// The tray's label for the update item, and whether it may be clicked.
///
/// Returned as data rather than built in `tray.rs` so the three states are
/// stated once and can be tested without a running tray. The disabled label
/// names the reason: an item that is simply greyed out teaches the reader that
/// the feature is broken, when in fact they turned it off.
pub fn menu_entry(enabled: bool, available: Option<&str>, words: &UpdateWords) -> (String, bool) {
    match (enabled, available) {
        (false, _) => (words.menu_off.into(), false),
        (true, Some(version)) => (words.menu_offer.replace("{v}", version), true),
        (true, None) => (words.menu_check.into(), true),
    }
}

/// The switch was moved in Settings.
pub fn setting_changed<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        if !enabled(&app) {
            cancel_installation(&app);
            change(&app, |_, step| forget_failure(step));
        }
        tell(&app);
        wake(&app);
    });
}

fn forget_failure(step: &mut Step) {
    if *step == Step::Failed {
        *step = Step::Idle;
    }
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

/// Check now, or share the check under way. `None` when checks are off:
/// nothing was asked. Blocks.
fn check<R: Runtime>(app: &AppHandle<R>, asked: bool) -> Option<Answer> {
    if !enabled(app) {
        return None;
    }
    let updates = app.state::<Updates>();
    let answer = updates.shared.check(asked, |person| look(app, person));
    if asked {
        change(app, |kept, step| {
            if answer.is_offer() {
                kept.put_off = None;
            }
            forget_failure(step);
        });
    }
    Some(answer)
}

fn look<R: Runtime>(app: &AppHandle<R>, person_asks: &dyn Fn() -> bool) -> Answer {
    // Counted before it is made, so one that never ends counts too.
    change(app, |kept, _| kept.checked_at = Some(now()));
    let latest = match ask_latest(app) {
        Ok(Some(update)) => Latest::Newer(update.version),
        Ok(None) => Latest::NothingNewer,
        Err(error) => {
            log::warn!("the update check failed: {error}");
            Latest::Unread
        }
    };
    let running = running_version(app);
    let asked = latest == Latest::NothingNewer && person_asks();
    let advisories = version_to_compare(&latest, asked, &running)
        // The switch again: this is another request.
        .filter(|_| enabled(app))
        .and_then(|version| read_advisories(app, &running, version));
    change(app, |kept, _| {
        let (found, answer) = decide(&latest, advisories, kept.finding.as_ref());
        kept.take(found, &running);
        answer
    })
}

/// Look every hour, for as long as Sovrium is open, whether a check is due,
/// and make it if so. Also tells the windows when a Later has run its time.
pub fn check_daily<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        let (kept, step) = kept_now(&app);
        let quiet = matches!(step, Step::Idle | Step::Failed);
        if quiet && kept.due(now(), day()) {
            check(&app, false);
        }
        tell(&app);
        let pause = kept_now(&app).0.next_look(now(), day());
        let updates = app.state::<Updates>();
        let moved = lock(&updates.moved);
        let (mut moved, _) = updates
            .wake
            .wait_timeout_while(moved, pause, |moved| !*moved)
            .unwrap_or_else(|e| e.into_inner());
        *moved = false;
    });
}

fn wake<R: Runtime>(app: &AppHandle<R>) {
    let updates = app.state::<Updates>();
    *lock(&updates.moved) = true;
    updates.wake.notify_all();
}

/// The person chose Later. `security` says whether the message they had before
/// them spoke of a security problem: a check may have found one since.
fn later<R: Runtime>(app: &AppHandle<R>, security: bool) {
    change(app, |kept, step| {
        kept.put_off(now(), security);
        forget_failure(step);
    });
    wake(app);
}

// ---------------------------------------------------------------------------
// The installation
// ---------------------------------------------------------------------------

/// Install the update on offer. `None` when one is already being installed.
/// Blocks, and comes back from a success only to quit.
fn install<R: Runtime>(app: &AppHandle<R>) -> Option<Ended> {
    let updates = app.state::<Updates>();
    let cancel = {
        let mut installing = lock(&updates.installing);
        if installing.is_some() {
            return None;
        }
        installing.insert(Arc::default()).clone()
    };
    let ended = match update_install::install(&Live { app }, &cancel) {
        // Nobody waits for the news: they turned checks off, or are leaving.
        Ended::Failed if !enabled(app) || updates.writing.quit() != Quit::No => Ended::Cancelled,
        ended => ended,
    };
    // Said while the place is still taken: another one starts after it.
    let mut installing = lock(&updates.installing);
    change(app, |_, step| {
        *step = match ended {
            Ended::Restarting => Step::Installing,
            Ended::Cancelled => Step::Idle,
            Ended::Failed => Step::Failed,
        }
    });
    *installing = None;
    drop(installing);
    if updates.writing.quit() == Quit::Held {
        // The quit that was refused meanwhile. The later request wins over the
        // restart (DEC-2021).
        app.exit(0);
    }
    Some(ended)
}

/// Does nothing when none is under way, or once it can no longer be cancelled.
fn cancel_installation<R: Runtime>(app: &AppHandle<R>) {
    if let Some(cancel) = &*lock(&app.state::<Updates>().installing) {
        cancel.cancel();
    }
}

/// Someone asks to quit: whether the new version being written forbids it for
/// now. The restart that ends an installation is not a quit.
pub fn holds_a_quit<R: Runtime>(app: &AppHandle<R>, code: Option<i32>) -> bool {
    code != Some(tauri::RESTART_EXIT_CODE)
        && app.state::<Updates>().writing.holds_a_quit(HOLD_LIMIT)
}

/// The process is ending, and nothing can refuse it: let the new version be
/// written to its end first.
pub fn before_leaving<R: Runtime>(app: &AppHandle<R>) {
    app.state::<Updates>().writing.leave(LEAVE_LIMIT);
}

// ---------------------------------------------------------------------------
// The tray and its dialogs
// ---------------------------------------------------------------------------

/// The person clicked the tray's item. Every check ends in a dialog, "you have
/// the latest version" included: a menu item that silently does nothing is
/// indistinguishable from one that is broken. While an update is being
/// installed no check is made, and the main window comes forward instead: its
/// panel shows how far the installation is.
pub fn check_manually<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    // A thread, because `blocking_show` must not run on the main thread and
    // everything after the dialog waits on the person.
    std::thread::spawn(move || {
        if lock(&app.state::<Updates>().installing).is_some() {
            windows::show_main(&app);
            return;
        }
        let words = words_of(&app);
        let Some(answer) = check(&app, true) else {
            // Reachable only if the tray and the settings disagree.
            notify(&app, words.off_title, words.off);
            return;
        };
        let security = security_on_offer(&app);
        let Some((title, body)) = offer_dialog(answer, security, words) else {
            notify(&app, "Sovrium", answer_sentence(answer, words));
            return;
        };
        let wanted = app
            .dialog()
            .message(body)
            .title(title)
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom(
                words.install.into(),
                words.later.into(),
            ))
            .blocking_show();
        if !wanted {
            later(&app, security);
            return;
        }
        match install(&app) {
            Some(Ended::Failed) => {
                let words = words_of(&app);
                notify(&app, words.failed_title, words.failed);
            }
            // A window began one while the dialog was open.
            None => windows::show_main(&app),
            _ => {}
        }
    });
}

fn security_on_offer<R: Runtime>(app: &AppHandle<R>) -> bool {
    view_now(app).offer.is_some_and(|offer| offer.security)
}

/// The title and the text of the dialog that offers an update, when `answer`
/// is one.
fn offer_dialog(
    answer: Answer,
    security: bool,
    words: &UpdateWords,
) -> Option<(&'static str, String)> {
    let (title, body) = if security {
        (words.security_title, words.security_body)
    } else {
        (words.title, words.body)
    };
    match answer {
        Answer::Offer => Some((title, body.into())),
        Answer::OfferWithoutFix => Some((title, format!("{body}\n\n{}", words.offer_without_fix))),
        _ => None,
    }
}

/// The one sentence that answers a check with nothing to install.
fn answer_sentence(answer: Answer, words: &UpdateWords) -> &'static str {
    match answer {
        Answer::Offer => words.title,
        Answer::OfferWithoutFix => words.offer_without_fix,
        Answer::UpToDate => words.up_to_date,
        Answer::NoFixYet => words.no_fix_yet,
        Answer::NoticesUnread => words.notices_unread,
        Answer::NotChecked => words.not_checked,
    }
}

fn notify<R: Runtime>(app: &AppHandle<R>, title: &str, body: &str) {
    app.dialog()
        .message(body)
        .title(title)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::Ok)
        .blocking_show();
}

// ---------------------------------------------------------------------------
// The windows' commands
// ---------------------------------------------------------------------------

/// An app pane shows the person's app, which has no business here. It holds no
/// capability either; this is a second lock.
fn from_a_panel<R: Runtime>(webview: &Webview<R>) -> Result<AppHandle<R>, String> {
    if crate::app_pane::is_pane_label(webview.label()) {
        return Err("not available here".into());
    }
    Ok(webview.app_handle().clone())
}

/// What is known now. Asks nothing of the network.
#[tauri::command]
pub async fn update_read<R: Runtime>(webview: Webview<R>) -> Result<View, String> {
    Ok(view_now(&from_a_panel(&webview)?))
}

/// Check now, because the person asked. Refused when checks are off.
#[tauri::command]
pub async fn update_check<R: Runtime>(webview: Webview<R>) -> Result<Answer, String> {
    let app = from_a_panel(&webview)?;
    tauri::async_runtime::spawn_blocking(move || {
        check(&app, true).ok_or_else(|| words_of(&app).off.to_string())
    })
    .await
    .map_err(|_| "the check did not end".to_string())?
}

/// Install the update on offer and restart; the steps are told as they come.
#[tauri::command]
pub async fn update_install<R: Runtime>(webview: Webview<R>) -> Result<(), String> {
    let app = from_a_panel(&webview)?;
    if !enabled(&app) {
        return Err(words_of(&app).off.into());
    }
    std::thread::spawn(move || install(&app));
    Ok(())
}

/// Put the message off for a day, in every window. `security` is what the
/// message the person read said.
#[tauri::command]
pub async fn update_later<R: Runtime>(webview: Webview<R>, security: bool) -> Result<(), String> {
    later(&from_a_panel(&webview)?, security);
    Ok(())
}

/// Give up on an installation that is still downloading or waiting.
#[tauri::command]
pub async fn update_cancel<R: Runtime>(webview: Webview<R>) -> Result<(), String> {
    cancel_installation(&from_a_panel(&webview)?);
    Ok(())
}

#[cfg(test)]
#[path = "updater_tests.rs"]
mod tests;
