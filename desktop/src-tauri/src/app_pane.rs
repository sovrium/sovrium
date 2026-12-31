// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The app pane: the person's own app, on the right of its window, signed in
//! as its owner and contained (DEC-1922).
//!
//! # One webview per window, one cookie store per app
//!
//! The pane is a child webview of its window, labelled [`pane_label`] (never
//! a label any capability names, so a page of the app reaches no command,
//! plugin or event). Its cookie store is its app's own: an identifier per app
//! on macOS 14 and later, a data folder per app on Windows and Linux, a store
//! that lives only as long as the webview on older macOS ([`store_kind`]).
//! Cookies ignore the port, so two apps sharing one store on `127.0.0.1`
//! would share one jar; a store is therefore never shared between apps.
//!
//! # The sign-in
//!
//! When the window's engine is serving, the shell asks it for a session on
//! its keyed stdin (`session_request`, `desktop_session.rs`), reads the
//! answer on its stdout, sets the cookie in the pane's store, and only then
//! loads `http://127.0.0.1:<port>/`. Nothing crosses HTTP but the page
//! ([`decide_opening`] holds every branch below):
//!
//! * `no-sign-in`: the page loads as any visitor sees it.
//! * `no-owner`: the shell asks the same channel for the app's first-account
//!   address (`first_account_request`). An address that passes
//!   [`first_account_address`] (this engine's exact origin, the
//!   first-account page, a token after `#token=` and nothing else) is opened
//!   in the pane only, never in the browser or the panel, and is never
//!   logged or kept. Once the owner's account is made, the page goes to `/`:
//!   the pane cancels that navigation ([`pane_navigation`], from the
//!   [`FirstAccountStage`] the page has reached), asks for a
//!   session again and opens the app signed in. `has-owner` asks for a
//!   session once more; `no-sign-in` loads the page as any visitor sees it.
//! * `refused`, no answer in time, an address that fails its check, a
//!   first-account page the pane does not reach within
//!   [`FIRST_ACCOUNT_WAIT`], or any other refusal: the page loads at `/` as any visitor sees it, and the
//!   window's panel is told [`PANE_SIGN_IN_EVENT`] `{"state":"refused"}` (a
//!   code only); a granted session, or an app nobody signs in to, tells it
//!   `{"state":"clear"}`.
//!
//! # Containment
//!
//! The pane navigates only within its own engine's exact origin
//! ([`pane_may_navigate`]). It opens no window of its own and saves a download
//! only to the Downloads folder. An outside address (`window.open`, a `target`
//! link, a link to another origin) reaches the person's browser only on a
//! signal the person gave ([`PromptGate`]): WebView2's own word that they
//! started it, or their yes to a native question naming the address's host.
//! The page itself can never open one silently.
//!
//! The app is loaded only once the pane's native policy is known to hold
//! ([`may_show_app`]); otherwise the pane stays blank and says the app cannot
//! be shown there.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use tauri::webview::{DownloadEvent, NewWindowResponse, WebviewBuilder};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Runtime, Url, Webview, WebviewUrl,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use crate::apps;
use crate::computer::ChannelKey;
use crate::desktop_session::{
    self, Pending, SessionAnswer, SessionLine, FIRST_ACCOUNT_FRAGMENT_PREFIX, FIRST_ACCOUNT_PATH,
    PANE_HOST,
};

/// How long the shell waits for the engine's answer before loading the page
/// as any visitor sees it. The engine answers from memory in milliseconds;
/// the wait runs on its own thread, never on the engine's start.
pub const SESSION_WAIT: Duration = Duration::from_secs(3);

/// How long the shell waits to learn that a new pane's native policy holds
/// before it gives up and keeps the pane blank.
pub const POLICY_WAIT: Duration = Duration::from_secs(5);

/// How long a pane sent to the first-account page may go without its guard
/// letting that navigation through ([`FirstAccountStage::Sent`] to
/// [`FirstAccountStage::OnPage`]) before the opening counts as failed. The
/// guard decides before the page's first byte is asked for, so the wait
/// covers the webview's own dispatch on a busy machine, not the page's load.
pub const FIRST_ACCOUNT_WAIT: Duration = Duration::from_secs(10);

/// A window's engine answers on `port`: everything the pane needs to show its
/// app signed in. Kept per window until the engine stops, so a panel whose
/// layout arrives after the engine served still shows it.
#[derive(Debug, Clone)]
pub struct Serving {
    pub project_dir: PathBuf,
    pub port: u16,
    /// The channel key of that spawn, which the engine's answer carries.
    pub key: ChannelKey,
    /// The spawn's generation: a line is written on its stdin only while it
    /// is still the one running (`sidecar::write_to_engine`).
    pub generation: u64,
}

/// The prefix of every app pane's label.
pub const PANE_PREFIX: &str = "pane-";

/// The label of the pane in window `window`.
pub fn pane_label(window: &str) -> String {
    format!("{PANE_PREFIX}{window}")
}

/// Whether a webview label is an app pane's.
pub fn is_pane_label(label: &str) -> bool {
    label.starts_with(PANE_PREFIX)
}

/// The one origin a pane shows: its engine's, on the IPv4 loopback literal.
pub fn pane_origin(port: u16) -> String {
    format!("http://{PANE_HOST}:{port}")
}

/// Where a pane may go: its own engine's exact origin (`http`, the literal
/// `127.0.0.1`, its port), and the blank page it starts on. Not the shell's
/// origin, not another app's port, not `localhost` (which may resolve to an
/// address another process holds).
pub fn pane_may_navigate(url: &Url, port: Option<u16>) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    let Some(port) = port else { return false };
    url.scheme() == "http"
        && url.host_str() == Some(PANE_HOST)
        && url.port() == Some(port)
        && url.username().is_empty()
        && url.password().is_none()
}

// ---------------------------------------------------------------------------
// The owner's first account
// ---------------------------------------------------------------------------

/// A first-account address that passed [`first_account_address`]: the only
/// value the pane is ever sent to for the owner's first account. It has no
/// `Display` and its `Debug` shows nothing of the address, so it reaches no
/// log, error string or settings file by accident.
#[derive(Clone, PartialEq, Eq)]
pub struct FirstAccountAddress(Url);

impl FirstAccountAddress {
    /// The address, to navigate the pane to and nothing else.
    fn into_url(self) -> Url {
        self.0
    }
}

impl std::fmt::Debug for FirstAccountAddress {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FirstAccountAddress(<redacted>)")
    }
}

/// Check a first-account address the engine handed over, failing closed:
/// `Some` only for `http://127.0.0.1:<port>/auth/first-account#token=<token>`
/// where `<port>` is the port the pane shows ([`pane_origin`]) and `<token>`
/// is 40 to 128 of `A-Z a-z 0-9 _ -`. Refused: anything the URL parser
/// refuses, a user name, a password, a query (even an empty one), another
/// scheme, host or port (`localhost`, `[::1]` and every other loopback
/// spelling included), another path, any other fragment, and any address the
/// parser would rewrite (so what is opened is exactly what was checked).
pub fn first_account_address(text: &str, port: u16) -> Option<FirstAccountAddress> {
    let url = Url::parse(text).ok()?;
    let token = url
        .fragment()?
        .strip_prefix(FIRST_ACCOUNT_FRAGMENT_PREFIX)
        .filter(|token| desktop_session::is_first_account_token(token))?;
    let exact = format!(
        "{}{FIRST_ACCOUNT_PATH}#{FIRST_ACCOUNT_FRAGMENT_PREFIX}{token}",
        pane_origin(port)
    );
    let holds = url.scheme() == "http"
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.host_str() == Some(PANE_HOST)
        && url.port() == Some(port)
        && url.path() == FIRST_ACCOUNT_PATH
        && url.as_str() == text
        && text == exact;
    holds.then_some(FirstAccountAddress(url))
}

/// What the pane does with one of its navigations.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaneNavigation {
    /// Let it go: its own engine's origin ([`pane_may_navigate`]).
    Allow,
    /// Cancel it: anywhere else.
    Refuse,
    /// Cancel it, and ask for the owner's session: the first-account page,
    /// its claim made, went to another page of the app's own origin.
    AccountMade,
    /// Cancel it, and nothing more: the pane has been sent to the
    /// first-account page and has not reached it yet, so a page it still
    /// holds (a live reload, a link) does not take its place.
    Hold,
}

/// Where a pane is on the way to the app's first-account page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FirstAccountStage {
    /// No first account is awaited.
    #[default]
    None,
    /// The pane was sent to the first-account page; the guard has not let a
    /// navigation to [`FIRST_ACCOUNT_PATH`] through yet.
    Sent,
    /// The guard let the pane onto the first-account page.
    OnPage,
}

impl FirstAccountStage {
    /// Whether the pane is reserved for the first-account page.
    pub fn awaited(self) -> bool {
        self != Self::None
    }
}

/// The navigation decision of a pane, and the [`FirstAccountStage`] it leaves
/// the pane in. A pane goes only where [`pane_may_navigate`] lets it; within
/// its own origin:
///
/// * `Sent`: the navigation to [`FIRST_ACCOUNT_PATH`] goes through and the
///   pane is `OnPage`; any other page of the app is held
///   ([`PaneNavigation::Hold`]), so the page the pane still shows cannot
///   replace the first-account page on its way, and never counts as the
///   account made.
/// * `OnPage`: a navigation to any path but [`FIRST_ACCOUNT_PATH`] means the
///   page has made the account and moved on: it is cancelled, the shell asks
///   for a session ([`PaneNavigation::AccountMade`]) and the stage ends.
///
/// `about:blank` always goes through and changes nothing.
pub fn pane_navigation(
    url: &Url,
    port: Option<u16>,
    stage: FirstAccountStage,
) -> (PaneNavigation, FirstAccountStage) {
    if !pane_may_navigate(url, port) {
        return (PaneNavigation::Refuse, stage);
    }
    if url.as_str() == "about:blank" {
        return (PaneNavigation::Allow, stage);
    }
    let to_first_account = url.path() == FIRST_ACCOUNT_PATH;
    match stage {
        FirstAccountStage::None => (PaneNavigation::Allow, stage),
        FirstAccountStage::Sent if to_first_account => {
            (PaneNavigation::Allow, FirstAccountStage::OnPage)
        }
        FirstAccountStage::Sent => (PaneNavigation::Hold, stage),
        FirstAccountStage::OnPage if to_first_account => (PaneNavigation::Allow, stage),
        FirstAccountStage::OnPage => (PaneNavigation::AccountMade, FirstAccountStage::None),
    }
}

/// Whether the time limit of the first-account opening `timer` ends the
/// stage: only while the pane is still [`FirstAccountStage::Sent`] by that
/// same opening. A stage that moved on (the page reached, the stage ended,
/// a later opening sent) is never touched by an earlier opening's limit.
/// `0` is no opening.
pub fn first_account_wait_ends(stage: FirstAccountStage, current: u64, timer: u64) -> bool {
    stage == FirstAccountStage::Sent && timer != 0 && current == timer
}

/// How a pane opens its app, from the engine's answers.
#[derive(Clone, PartialEq, Eq)]
pub enum Opening {
    /// A session: set this cookie, then load `/`.
    SignedIn { name: String, value: String },
    /// The app has no sign-in: load `/` as any visitor sees it.
    Visitor,
    /// No session: load `/` as any visitor sees it, and tell the panel.
    Refused,
    /// No owner yet: open the app's first-account page at this address.
    FirstAccount(FirstAccountAddress),
}

impl std::fmt::Debug for Opening {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SignedIn { name, .. } => write!(f, "SignedIn({name}=<redacted>)"),
            Self::Visitor => f.write_str("Visitor"),
            Self::Refused => f.write_str("Refused"),
            Self::FirstAccount(address) => write!(f, "FirstAccount({address:?})"),
        }
    }
}

/// Decide how the pane of the engine on `port` opens, asking the engine as
/// it goes: `session` asks for a session, `first_account` for the
/// first-account address, each answering `None` when no answer came in
/// time. An answer of the other request's frame type counts as no answer.
pub fn decide_opening(
    port: u16,
    mut session: impl FnMut() -> Option<SessionAnswer>,
    first_account: impl FnOnce() -> Option<SessionAnswer>,
) -> Opening {
    let signed_in = |answer| match answer {
        Some(SessionAnswer::Granted { name, value, .. }) => Opening::SignedIn { name, value },
        _ => Opening::Refused,
    };
    match session() {
        Some(SessionAnswer::Granted { name, value, .. }) => Opening::SignedIn { name, value },
        Some(SessionAnswer::Refused(code)) if code == "no-sign-in" => Opening::Visitor,
        Some(SessionAnswer::Refused(code)) if code == "no-owner" => match first_account() {
            Some(SessionAnswer::FirstAccount { url }) => {
                first_account_address(&url, port).map_or(Opening::Refused, Opening::FirstAccount)
            }
            Some(SessionAnswer::FirstAccountRefused(code)) if code == "no-sign-in" => {
                Opening::Visitor
            }
            Some(SessionAnswer::FirstAccountRefused(code)) if code == "has-owner" => {
                signed_in(session())
            }
            _ => Opening::Refused,
        },
        _ => Opening::Refused,
    }
}

/// The event a window's panel is told the pane's sign-in state with. Sent to
/// the panel only (the window's own label), never to the pane.
pub const PANE_SIGN_IN_EVENT: &str = "pane:sign-in";

/// The pane's sign-in state, as the panel reads it: a code, never a sentence,
/// an address or a detail.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignInState {
    /// The app could not be opened signed in: the panel shows its line.
    Refused,
    /// Signed in, or nothing to sign in to: the panel's line goes away.
    Clear,
    /// The pane shows the app's first-account page: the panel says why the
    /// account is made there, until the next state (DEC-1955 point 2).
    FirstAccount,
}

impl SignInState {
    /// The event's payload.
    pub fn payload(self) -> serde_json::Value {
        let state = match self {
            Self::Refused => "refused",
            Self::Clear => "clear",
            Self::FirstAccount => "first-account",
        };
        serde_json::json!({ "state": state })
    }
}

/// The state the panel is told for an opening.
pub fn sign_in_state(opening: &Opening) -> SignInState {
    match opening {
        Opening::Refused => SignInState::Refused,
        Opening::FirstAccount(_) => SignInState::FirstAccount,
        _ => SignInState::Clear,
    }
}

/// Tell window `window_label`'s panel the pane's sign-in state. The target
/// is the panel's label; a pane's label is never one ([`is_pane_label`]), and
/// a pane holds no permission to listen to any event.
fn tell_panel<R: Runtime>(app: &AppHandle<R>, window_label: &str, state: SignInState) {
    if is_pane_label(window_label) {
        return;
    }
    if let Err(error) = app.emit_to(window_label, PANE_SIGN_IN_EVENT, state.payload()) {
        log::warn!("the panel was not told the app's sign-in state: {error}");
    }
}

/// The frame policy of every app pane, the same on every OS: a frame may load
/// only what the pane itself may show, its engine's exact origin
/// ([`pane_may_navigate`]). It is held natively, never by the page:
///
/// * **macOS** and **Linux**: the navigation guard (`nav_guard.rs`) runs for
///   every navigation of the pane, its frames' included (WKWebView's
///   navigation delegate and WebKitGTK's `decide-policy` both ask for frames).
/// * **Windows**: WebView2 asks the navigation guard for top-level navigations
///   only, so the pane also answers `FrameNavigationStarting` with the same
///   decision ([`guard_frames`]).
///
/// A refused frame navigation is dropped; nothing a frame does reaches the
/// person's browser.
pub fn frame_may_load(uri: &str, port: Option<u16>) -> bool {
    Url::parse(uri).is_ok_and(|url| pane_may_navigate(&url, port))
}

/// Install the parts of the pane's native policy the navigation guard does
/// not already hold, and answer, on the returned channel, whether they hold.
/// Nothing is ever answered as installed that was not.
///
/// * **Windows**: the frame half of the policy (`FrameNavigationStarting`,
///   [`frame_may_load`]) and the reading of WebView2's own word on whether the
///   person started a new-window request (`NewWindowRequested`'s
///   `IsUserInitiated`, recorded for [`open_outside`]).
/// * **macOS** and **Linux**: nothing more to install; the navigation guard
///   already sees every frame.
#[cfg(windows)]
fn install_native_policy<R: Runtime>(pane: &Webview<R>) -> mpsc::Receiver<bool> {
    use webview2_com::{NavigationStartingEventHandler, NewWindowRequestedEventHandler};
    let (tx, rx) = mpsc::channel();
    let (app, label) = (pane.app_handle().clone(), pane.label().to_string());
    let installed = pane.with_webview(move |platform| {
        // SAFETY: WebView2 calls on its UI thread, where `with_webview` runs.
        unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else {
                let _ = tx.send(false);
                return;
            };
            let frames = {
                let (app, label) = (app.clone(), label.clone());
                NavigationStartingEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut uri = windows_core::PWSTR::null();
                    args.Uri(&mut uri)?;
                    let uri = webview2_com::take_pwstr(uri);
                    let port = app
                        .try_state::<Panes>()
                        .and_then(|panes| panes.port_of(&label));
                    args.SetCancel(!frame_may_load(&uri, port))?;
                    Ok(())
                }))
            };
            let gestures = NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else {
                    return Ok(());
                };
                let mut uri = windows_core::PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = webview2_com::take_pwstr(uri);
                let mut by_person = windows_core::BOOL::default();
                args.IsUserInitiated(&mut by_person)?;
                if let Some(panes) = app.try_state::<Panes>() {
                    lock_map(&panes.gestures)
                        .entry(label.clone())
                        .or_default()
                        .record(&uri, by_person.as_bool(), Instant::now());
                }
                Ok(())
            }));
            let (mut frame_token, mut window_token) = (0i64, 0i64);
            let held = core
                .add_FrameNavigationStarting(&frames, &mut frame_token)
                .is_ok()
                && core
                    .add_NewWindowRequested(&gestures, &mut window_token)
                    .is_ok();
            let _ = tx.send(held);
        }
    });
    if installed.is_err() {
        log::warn!("the app pane's native policy could not be installed");
    }
    rx
}

#[cfg(not(windows))]
fn install_native_policy<R: Runtime>(_pane: &Webview<R>) -> mpsc::Receiver<bool> {
    let (tx, rx) = mpsc::channel();
    let _ = tx.send(true);
    rx
}

/// Whether a pane may load its app: only when its native policy is known to
/// hold. A policy that failed to install, or whose answer never came
/// (`None`), keeps the pane on its blank page.
pub fn may_show_app(policy_holds: Option<bool>) -> bool {
    policy_holds == Some(true)
}

/// Say, in a pane's blank page, that the app cannot be shown there. The pane
/// has never left that page (it is loaded only once its policy holds); the
/// sentence is a constant of the shell, set as text.
fn show_cannot_be_shown<R: Runtime>(app: &AppHandle<R>, pane: &Webview<R>) {
    let sentence = crate::words::say(app, crate::words::Say::AppCannotBeShown);
    let Ok(text) = serde_json::to_string(&sentence) else {
        return;
    };
    let _ = pane.eval(format!(
        "(() => {{ if (!document.body) return; const p = document.createElement('p'); \
         p.textContent = {text}; \
         p.style.cssText = 'font: 15px system-ui, sans-serif; margin: 48px; color: #555'; \
         document.body.replaceChildren(p); }})()"
    ));
}

/// A fallback only, beside the native policy above: a real click on a link to
/// another origin in the top page becomes a new-window request (and so goes
/// through [`open_outside`]) rather than being dropped by the navigation
/// guard. A synthetic click is ignored, and the script never assumes a
/// document. It grants nothing by itself: the page can call `window.open`
/// directly, which is why the native side asks.
pub const PANE_LINK_FALLBACK: &str = r#"(() => {
  if (window.top !== window || typeof document === 'undefined' || !document) return;
  document.addEventListener('click', (event) => {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0) return;
    const start = event.target;
    const link = start && typeof start.closest === 'function' ? start.closest('a[href]') : null;
    if (!link || !link.href) return;
    let target;
    try { target = new URL(link.href, location.href); } catch (_) { return; }
    if (target.origin === location.origin) return;
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return;
    event.preventDefault();
    window.open(target.href, '_blank', 'noopener');
  }, true);
})();"#;

/// Whether a new-window request from a pane may be handed to the person's
/// browser: an `http(s)` address only. Every other scheme is dropped.
pub fn may_open_from_pane(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && url.host_str().is_some()
}

/// Whether the person started a new-window request, as far as the platform
/// says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gesture {
    /// The platform says the person started it (WebView2's `IsUserInitiated`).
    Person,
    /// The platform says the page started it on its own.
    NotPerson,
    /// The platform says nothing (WKWebView and WebKitGTK through wry 0.58,
    /// whose new-window handler carries no such information).
    Unknown,
}

/// What the pane does with an outside address it was asked to open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OutsideOpen {
    /// Hand it to the person's browser.
    Open,
    /// Ask the person first, naming this host.
    Ask(String),
    /// Do nothing.
    Drop,
}

/// At most this many questions per pane within [`PROMPT_WINDOW`]; a page that
/// asks more is ignored until the window has passed.
pub const PROMPT_LIMIT: usize = 3;
/// The window [`PROMPT_LIMIT`] counts over.
pub const PROMPT_WINDOW: Duration = Duration::from_secs(60);
/// How long a recorded gesture is kept waiting for its request.
pub const GESTURE_TTL: Duration = Duration::from_secs(5);
/// The most gestures kept per pane.
const GESTURE_KEPT: usize = 16;

/// The questions one pane has asked: never two at once, never more than
/// [`PROMPT_LIMIT`] within [`PROMPT_WINDOW`], so a page cannot stack them.
#[derive(Debug, Default)]
pub struct PromptGate {
    asking: bool,
    asked: VecDeque<Instant>,
}

impl PromptGate {
    /// Decide what to do with `url`, given what the platform says of the
    /// person's part in it. An `Ask` counts as asked from here on, until
    /// [`PromptGate::answered`].
    pub fn decide(&mut self, url: &Url, gesture: Gesture, now: Instant) -> OutsideOpen {
        if !may_open_from_pane(url) {
            return OutsideOpen::Drop;
        }
        match gesture {
            Gesture::Person => OutsideOpen::Open,
            Gesture::NotPerson => OutsideOpen::Drop,
            Gesture::Unknown => {
                while self
                    .asked
                    .front()
                    .is_some_and(|at| now.saturating_duration_since(*at) >= PROMPT_WINDOW)
                {
                    self.asked.pop_front();
                }
                if self.asking || self.asked.len() >= PROMPT_LIMIT {
                    return OutsideOpen::Drop;
                }
                self.asking = true;
                self.asked.push_back(now);
                OutsideOpen::Ask(host_label(url))
            }
        }
    }

    /// The person answered the question in flight.
    pub fn answered(&mut self) {
        self.asking = false;
    }
}

/// What the platform said about recent new-window requests of one pane, by
/// address, waiting for the shell's handler to ask.
#[derive(Debug, Default)]
pub struct GestureLog {
    seen: VecDeque<(String, bool, Instant)>,
}

impl GestureLog {
    /// Record that a request for `uri` was (or was not) started by the person.
    pub fn record(&mut self, uri: &str, by_person: bool, now: Instant) {
        let Ok(url) = Url::parse(uri) else {
            return;
        };
        self.forget_old(now);
        if self.seen.len() >= GESTURE_KEPT {
            self.seen.pop_front();
        }
        self.seen.push_back((url.to_string(), by_person, now));
    }

    /// Take what was recorded for `url`, oldest first; `Unknown` when nothing
    /// recent matches it.
    pub fn take(&mut self, url: &Url, now: Instant) -> Gesture {
        self.forget_old(now);
        let address = url.to_string();
        match self.seen.iter().position(|(seen, _, _)| *seen == address) {
            Some(index) => match self.seen.remove(index) {
                Some((_, true, _)) => Gesture::Person,
                _ => Gesture::NotPerson,
            },
            None => Gesture::Unknown,
        }
    }

    fn forget_old(&mut self, now: Instant) {
        self.seen
            .retain(|(_, _, at)| now.saturating_duration_since(*at) < GESTURE_TTL);
    }
}

/// The host an outside address is named by in the question: its host as the
/// URL parser writes it (an international name in its ASCII form, so a
/// look-alike name shows as what it is), with a port only when it is not the
/// scheme's default.
pub fn host_label(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    }
}

/// An outside address the pane `label` asked to open: open it, ask the person
/// first, or drop it ([`PromptGate::decide`]). Never blocks the caller: the
/// question runs on a thread of its own.
fn open_outside<R: Runtime>(app: &AppHandle<R>, label: &str, url: Url) {
    let Some(panes) = app.try_state::<Panes>() else {
        return;
    };
    let now = Instant::now();
    let gesture = lock_map(&panes.gestures)
        .entry(label.to_string())
        .or_default()
        .take(&url, now);
    let decision = lock_map(&panes.prompts)
        .entry(label.to_string())
        .or_default()
        .decide(&url, gesture, now);
    match decision {
        OutsideOpen::Open => {
            let _ = app.opener().open_url(url.to_string(), None::<&str>);
        }
        OutsideOpen::Drop => {
            log::info!("the app asked to open an outside address; it was not opened");
        }
        OutsideOpen::Ask(host) => {
            let (app, label) = (app.clone(), label.to_string());
            std::thread::spawn(move || {
                let prompt = crate::words::open_outside(&host, &crate::builders::locale(&app));
                let yes = app
                    .dialog()
                    .message(prompt.message)
                    .title(prompt.title)
                    .kind(MessageDialogKind::Info)
                    .buttons(MessageDialogButtons::OkCancelCustom(
                        prompt.open.into(),
                        prompt.cancel.into(),
                    ))
                    .blocking_show();
                if let Some(panes) = app.try_state::<Panes>() {
                    lock_map(&panes.prompts)
                        .entry(label)
                        .or_default()
                        .answered();
                }
                if yes {
                    let _ = app.opener().open_url(url.to_string(), None::<&str>);
                }
            });
        }
    }
}

/// The path chosen for a download of `url`, taken out of the in-flight list.
fn take_in_flight(in_flight: &Mutex<Vec<(Url, PathBuf)>>, url: &Url) -> Option<PathBuf> {
    let mut list = in_flight.lock().unwrap_or_else(|e| e.into_inner());
    let index = list.iter().position(|(requested, _)| requested == url)?;
    Some(list.remove(index).1)
}

/// How an app's cookie store is kept apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreKind {
    /// A data store identifier per app (macOS 14 and later).
    Identifier,
    /// A data folder per app (Windows, Linux).
    Directory,
    /// A store that dies with the webview (macOS 10.15 to 13): a new session
    /// is asked for each time the window opens.
    Ephemeral,
}

/// The store kind for an OS and, on macOS, its major version. A version that
/// cannot be read gives the ephemeral store: in doubt, the pane never falls
/// back to a store another app could share.
pub fn store_kind(os: &str, macos_major: Option<u32>) -> StoreKind {
    match os {
        "macos" if macos_major.is_some_and(|major| major >= 14) => StoreKind::Identifier,
        "macos" => StoreKind::Ephemeral,
        _ => StoreKind::Directory,
    }
}

/// The 16-byte store identifier of an app: the first 16 bytes of SHA-256 over
/// a fixed tag and the app's WHOLE id, so two apps never share a store even
/// when their ids share a prefix, and an app keeps its own across launches.
pub fn store_identifier(app_id: &str) -> [u8; 16] {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(b"sovrium-desktop/app-pane-store/v1\0");
    hasher.update(app_id.as_bytes());
    let digest = hasher.finalize();
    let mut out = [0u8; 16];
    out.copy_from_slice(&digest[..16]);
    out
}

/// The folder a download is saved to: the Downloads folder, under the file's
/// own name stripped of any folder part, never over an existing file.
pub fn download_destination(downloads: &Path, suggested: &str) -> PathBuf {
    let name = suggested
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .trim()
        .trim_start_matches('.')
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect::<String>();
    let name = if name.is_empty() {
        "download".to_string()
    } else {
        name
    };
    let candidate = downloads.join(&name);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem.to_string(), format!(".{ext}")),
        _ => (name.clone(), String::new()),
    };
    (1..)
        .map(|n| downloads.join(format!("{stem} ({n}){extension}")))
        .find(|path| !path.exists())
        .unwrap_or(candidate)
}

/// The macOS major version, read from `NSProcessInfo`: the source wry reads
/// when it decides whether a website data store identifier can be honoured
/// (`wkwebview/util.rs`, `operating_system_version`). Reading the same source
/// keeps the two decisions equal, so the pane never asks for a store wry would
/// quietly replace with the shared default one.
#[cfg(target_os = "macos")]
pub fn macos_major() -> Option<u32> {
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    u32::try_from(version.majorVersion)
        .ok()
        .filter(|major| *major > 0)
}

#[cfg(not(target_os = "macos"))]
pub fn macos_major() -> Option<u32> {
    None
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/// What the shell knows about each open pane.
#[derive(Debug, Clone)]
struct PaneState {
    /// The port the pane may show; `None` until its native policy holds and
    /// while its engine is stopped.
    port: Option<u16>,
    app_id: String,
    panel_width: f64,
    /// Whether the pane's native policy is known to hold ([`may_show_app`]).
    contained: bool,
    /// Where the pane is on the way to the app's first-account page
    /// ([`pane_navigation`]).
    first_account: FirstAccountStage,
    /// The page "Show me" asked for while the first account was awaited
    /// ([`Panes::resume_at`]): a page path ([`crate::wire::is_page_path`])
    /// and nothing else, loaded once the owner is signed in. It ends with
    /// the stage.
    resume: Option<String>,
    /// The first-account opening that set the stage to `Sent`
    /// ([`Panes::send_to_first_account`]); `0` for none.
    opening: u64,
    /// The page to go back to once the engine serves again ([`back_to`]),
    /// kept when it stopped and taken by the next opening.
    back_to: Option<String>,
}

/// The open panes, by pane label, and the sign-in requests in flight.
#[derive(Default)]
pub struct Panes {
    panes: Mutex<HashMap<String, PaneState>>,
    /// The width each window's panel asked for. A window whose panel has not
    /// asked yet shows its pane at full width (a panel width of 0).
    with_panel: Mutex<HashMap<String, f64>>,
    /// The serving engine of each window, until it stops.
    serving: Mutex<HashMap<String, Serving>>,
    /// The outside-address questions of each pane, by pane label.
    prompts: Mutex<HashMap<String, PromptGate>>,
    /// What the platform said of recent new-window requests, by pane label.
    gestures: Mutex<HashMap<String, GestureLog>>,
    /// The last first-account opening handed out: one number per opening,
    /// never reused, so a pane made again cannot inherit an earlier limit.
    openings: AtomicU64,
    /// The windows whose "Try again" is being answered: one at a time each.
    retrying: Mutex<std::collections::HashSet<String>>,
    pub pending: Pending,
}

impl Panes {
    /// The port the pane `label` may show, for the navigation guard.
    pub fn port_of(&self, label: &str) -> Option<u16> {
        self.panes
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(label)
            .and_then(|pane| pane.port)
    }

    /// The navigation decision for the pane `label` ([`pane_navigation`]).
    /// The stage moves in the same step as the decision, so one first
    /// account resumes the sign-in once.
    pub fn navigation(&self, label: &str, url: &Url) -> PaneNavigation {
        let mut map = self.panes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(pane) = map.get_mut(label) else {
            return pane_navigation(url, None, FirstAccountStage::None).0;
        };
        let (decision, stage) = pane_navigation(url, pane.port, pane.first_account);
        pane.first_account = stage;
        decision
    }

    /// Set the stage; a stage that ends here (a failure, never the account
    /// made) takes its resume path with it.
    fn set_first_account(&self, label: &str, stage: FirstAccountStage) {
        if let Some(pane) = lock_map(&self.panes).get_mut(label) {
            pane.first_account = stage;
            if !stage.awaited() {
                pane.resume = None;
            }
        }
    }

    /// The pane is sent to the first-account page: the stage is `Sent` by a
    /// new opening, whose number the time limit carries
    /// ([`Panes::end_unreached_first_account`]). `None` for a pane the shell
    /// does not know.
    fn send_to_first_account(&self, label: &str) -> Option<u64> {
        let opening = self.openings.fetch_add(1, Ordering::Relaxed) + 1;
        let mut map = lock_map(&self.panes);
        let pane = map.get_mut(label)?;
        pane.first_account = FirstAccountStage::Sent;
        pane.opening = opening;
        Some(opening)
    }

    /// The time limit of `opening` is reached: when the pane is still `Sent`
    /// by it ([`first_account_wait_ends`]), the stage ends with its resume
    /// path and the port to load `/` on is answered. Read and ended in one
    /// step, so the guard cannot let the page through in between.
    fn end_unreached_first_account(&self, label: &str, opening: u64) -> Option<u16> {
        let mut map = lock_map(&self.panes);
        let pane = map.get_mut(label)?;
        if !first_account_wait_ends(pane.first_account, pane.opening, opening) {
            return None;
        }
        pane.first_account = FirstAccountStage::None;
        pane.resume = None;
        pane.opening = 0;
        pane.port
    }

    /// "Show me" while the first account is awaited: `path` (a page path,
    /// checked by the caller) becomes the page the pane loads once the owner
    /// is signed in, the latest one winning, and the pane does not move.
    /// `false`, recording nothing, when no first account is awaited. The
    /// stage is read and the path kept in one step, so the account made in
    /// between cannot lose it.
    fn resume_at(&self, label: &str, path: &str) -> bool {
        match lock_map(&self.panes).get_mut(label) {
            Some(pane) if pane.first_account.awaited() => {
                pane.resume = Some(path.to_string());
                true
            }
            _ => false,
        }
    }

    /// The resume path, taken: asked for once, when the account is made.
    fn take_resume(&self, label: &str) -> Option<String> {
        lock_map(&self.panes)
            .get_mut(label)
            .and_then(|pane| pane.resume.take())
    }

    #[cfg(test)]
    fn first_account_awaited(&self, label: &str) -> bool {
        lock_map(&self.panes)
            .get(label)
            .is_some_and(|pane| pane.first_account.awaited())
    }
}

/// The navigation guard's answer for an app pane: whether `url` may load in
/// it. The owner's first account made, the navigation is cancelled and the
/// sign-in resumes on a thread of its own ([`resume_after_first_account`]).
pub fn on_pane_navigation<R: Runtime>(webview: &Webview<R>, url: &Url) -> bool {
    let label = webview.label();
    let decision = match webview.try_state::<Panes>() {
        Some(panes) => panes.navigation(label, url),
        None => pane_navigation(url, None, FirstAccountStage::None).0,
    };
    match decision {
        PaneNavigation::Allow => true,
        PaneNavigation::Refuse => {
            log::info!("a navigation of the app pane was refused");
            false
        }
        PaneNavigation::Hold => {
            log::info!("a navigation of the app pane waits for the first-account page");
            false
        }
        PaneNavigation::AccountMade => {
            let Some(window) = label.strip_prefix(PANE_PREFIX) else {
                return false;
            };
            let (app, window) = (webview.app_handle().clone(), window.to_string());
            std::thread::spawn(move || resume_after_first_account(&app, &window));
            false
        }
    }
}

// ---------------------------------------------------------------------------
// The engine's answer, read off its stdout
// ---------------------------------------------------------------------------

/// Hand a `session` or `first_account` answer on the engine's stdout to the
/// request waiting for it. Answers `true` when the line was such a frame, so
/// the caller neither logs it nor reads it further: it may carry a cookie
/// value or a one-time address.
pub fn on_engine_line<R: Runtime>(app: &AppHandle<R>, key: &ChannelKey, line: &str) -> bool {
    match desktop_session::read_line(line, key) {
        SessionLine::NotSession => false,
        SessionLine::Ignored => {
            log::warn!("desktop session: a session frame was not acted on");
            true
        }
        SessionLine::Answer { id, answer } => {
            if let Some(panes) = app.try_state::<Panes>() {
                if !panes.pending.resolve(&id, answer) {
                    log::warn!("desktop session: an answer nobody asked for was dropped");
                }
            }
            true
        }
    }
}

// ---------------------------------------------------------------------------
// The pane in its window
// ---------------------------------------------------------------------------

fn build_pane<R: Runtime>(
    app: &AppHandle<R>,
    window: &tauri::Window<R>,
    label: &str,
    app_id: &str,
    panel_width: f64,
) -> Result<(Webview<R>, mpsc::Receiver<bool>), String> {
    let blank = Url::parse("about:blank").map_err(|e| e.to_string())?;
    // Where each download in flight was sent, by its URL: macOS reports no
    // path when a download finishes, so the path chosen when it was requested
    // is the one marked.
    let in_flight: std::sync::Arc<Mutex<Vec<(Url, PathBuf)>>> = Default::default();
    let mut builder = WebviewBuilder::new(label, WebviewUrl::External(blank))
        .initialization_script(PANE_LINK_FALLBACK)
        .on_new_window({
            let (app, label) = (app.clone(), label.to_string());
            move |url, _features| {
                open_outside(&app, &label, url);
                NewWindowResponse::Deny
            }
        })
        .on_download({
            let downloads = app.path().download_dir().ok();
            move |_webview, event| match event {
                DownloadEvent::Requested { url, destination } => {
                    let Some(dir) = downloads.as_ref() else {
                        return false;
                    };
                    let suggested = destination
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .or_else(|| url.path_segments()?.next_back().map(str::to_string))
                        .unwrap_or_default();
                    *destination = download_destination(dir, &suggested);
                    in_flight
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .push((url, destination.clone()));
                    true
                }
                DownloadEvent::Finished { url, path, success } => {
                    let chosen = take_in_flight(&in_flight, &url);
                    if success {
                        if let Some(file) = path.or(chosen) {
                            if !crate::quarantine::mark(&file) {
                                log::warn!(
                                    "a downloaded file could not be marked as coming from the web"
                                );
                            }
                        }
                    }
                    true
                }
                _ => true,
            }
        });
    builder = match store_kind(crate::computer::this_os(), macos_major()) {
        StoreKind::Identifier => builder.profile_identifier(store_identifier(app_id)),
        StoreKind::Directory => {
            builder.data_directory(apps::app_data_dir(app, app_id)?.join("pane"))
        }
        StoreKind::Ephemeral => builder.incognito(true),
    };
    let size = window
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(window.scale_factor().unwrap_or(1.0));
    let (position, extent) = pane_bounds(size.width, size.height, panel_width);
    let pane = window
        .add_child(
            builder,
            LogicalPosition::new(position.0, position.1),
            LogicalSize::new(extent.0, extent.1),
        )
        .map_err(|e| format!("the app could not be shown: {e}"))?;
    let policy = install_native_policy(&pane);
    Ok((pane, policy))
}

/// Where a window's pane goes: right of the panel, filling the rest. A window
/// whose panel has given no width (0) gets its pane at full width, so its app
/// is always shown in the pane and never in the panel's own webview.
pub fn pane_bounds(width: f64, height: f64, panel_width: f64) -> ((f64, f64), (f64, f64)) {
    let panel = panel_width.clamp(0.0, width.max(0.0));
    ((panel, 0.0), ((width - panel).max(0.0), height.max(0.0)))
}

/// Lay a window out: its panel on the left at the width it asked for (the
/// narrow rail when hidden), its pane filling the rest. A window whose panel
/// has asked for nothing keeps its panel as it is and its pane at full width.
pub fn layout<R: Runtime>(app: &AppHandle<R>, window_label: &str) {
    let Some(panes) = app.try_state::<Panes>() else {
        return;
    };
    let asked = lock_map(&panes.with_panel).get(window_label).copied();
    let pane = app.get_webview(&pane_label(window_label));
    if asked.is_none() && pane.is_none() {
        return;
    }
    let Some(window) = app.get_window(window_label) else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let size = size.to_logical::<f64>(window.scale_factor().unwrap_or(1.0));
    let width = asked.unwrap_or(0.0);
    if let (Some(width), Some(panel)) = (asked, app.get_webview(window_label)) {
        let _ = panel.set_auto_resize(false);
        let _ = panel.set_position(LogicalPosition::new(0.0, 0.0));
        let _ = panel.set_size(LogicalSize::new(width.min(size.width), size.height));
    }
    if let Some(pane) = pane {
        let (position, extent) = pane_bounds(size.width, size.height, width);
        let _ = pane.set_position(LogicalPosition::new(position.0, position.1));
        let _ = pane.set_size(LogicalSize::new(extent.0, extent.1));
    }
}

/// Show the app of `project` served on `port` in window `window_label`'s
/// pane, signed in: right of the panel, or at full width while the panel has
/// given no width. Answers whether the pane shows it.
///
/// The session request is written on the serving spawn's stdin only while
/// that spawn is the running one, and its answer must carry that spawn's key.
fn show<R: Runtime>(app: &AppHandle<R>, window_label: &str, serving: &Serving) -> bool {
    let Serving {
        project_dir,
        port,
        key,
        generation,
    } = serving;
    let (port, generation) = (*port, *generation);
    let ask = |line: &str| crate::sidecar::write_to_engine(app, generation, line);
    let Some(panes) = app.try_state::<Panes>() else {
        return false;
    };
    let panel_width = lock_map(&panes.with_panel)
        .get(window_label)
        .copied()
        .unwrap_or(0.0);
    let project_dir: &Path = project_dir;
    let app_id = match apps::read_from(&apps::path(app).unwrap_or_default()).by_folder(project_dir)
    {
        Some(entry) => entry.id.clone(),
        None => match apps::update(app, |list| list.upsert(project_dir, "")) {
            Ok(id) => id,
            Err(error) => {
                log::warn!("the app pane could not find its app: {error}");
                return false;
            }
        },
    };
    let label = pane_label(window_label);
    let (contained, back_to) = {
        let mut map = panes.panes.lock().unwrap_or_else(|e| e.into_inner());
        // Another app in this window: its pane (and its store) is not reused.
        if map.get(&label).is_some_and(|pane| pane.app_id != app_id) {
            map.remove(&label);
            if let Some(old) = app.get_webview(&label) {
                let _ = old.close();
            }
        }
        let contained = map.get(&label).is_some_and(|pane| pane.contained);
        // The same app served again: the page its pane showed when the
        // engine stopped (`engine_stopped`).
        let back_to = map.get_mut(&label).and_then(|pane| pane.back_to.take());
        map.insert(
            label.clone(),
            PaneState {
                port: contained.then_some(port),
                app_id: app_id.clone(),
                panel_width,
                contained,
                first_account: FirstAccountStage::None,
                resume: None,
                opening: 0,
                back_to: None,
            },
        );
        (contained, back_to)
    };
    let (pane, policy) = match app.get_webview(&label) {
        Some(pane) => (pane, None),
        None => {
            let Some(window) = app.get_window(window_label) else {
                return false;
            };
            match build_pane(app, &window, &label, &app_id, panel_width) {
                Ok((pane, policy)) => (pane, Some(policy)),
                Err(error) => {
                    log::warn!("{error}");
                    return false;
                }
            }
        }
    };
    if !contained {
        // The app is loaded only once the pane's native policy holds; until
        // then the pane may go nowhere but its blank page.
        let holds = policy.and_then(|policy| policy.recv_timeout(POLICY_WAIT).ok());
        if !may_show_app(holds) {
            log::warn!("the app pane's native policy does not hold; the app is not shown");
            show_cannot_be_shown(app, &pane);
            layout(app, window_label);
            return false;
        }
        if let Some(state) = lock_map(&panes.panes).get_mut(&label) {
            state.contained = true;
            state.port = Some(port);
        }
    }

    // Ask for the session (and, with no owner yet, the first-account
    // address), then open the page.
    let opening = decide_opening(
        port,
        || request_session(&panes.pending, key, ask),
        || request_first_account(&panes.pending, key, ask),
    );
    // The page it showed comes back: at once, or, with the owner's first
    // account to make first, once they are signed in (as "Show me" does).
    let resume = match &opening {
        Opening::FirstAccount(_) => {
            if let Some(state) = lock_map(&panes.panes).get_mut(&label) {
                state.resume = back_to;
            }
            None
        }
        _ => back_to,
    };
    open(app, window_label, &pane, port, opening, resume);
    // A panel width that arrived while the pane was being made.
    layout(app, window_label);
    true
}

/// The page an opening lands on: the resume path once the owner is signed
/// in, or in an app nobody signs in to; else `/` (the first-account page goes
/// to its own address, and a refused sign-in lands on the home page with the
/// panel's line).
fn landing<'a>(opening: &Opening, resume: Option<&'a str>) -> &'a str {
    match (opening, resume) {
        (Opening::SignedIn { .. } | Opening::Visitor, Some(path))
            if crate::wire::is_page_path(path) =>
        {
            path
        }
        _ => "/",
    }
}

/// Open the pane as `opening` says, and tell the panel. Every opening but the
/// first-account page lands on [`landing`]: `/`, or the `resume` path once
/// signed in (or with no sign-in at all).
fn open<R: Runtime>(
    app: &AppHandle<R>,
    window_label: &str,
    pane: &Webview<R>,
    port: u16,
    opening: Opening,
    resume: Option<String>,
) {
    let state = sign_in_state(&opening);
    let to = landing(&opening, resume.as_deref()).to_string();
    let label = pane.label().to_string();
    let panes = app.try_state::<Panes>();
    match opening {
        Opening::SignedIn { name, value } => {
            if let Err(error) = pane.set_cookie(desktop_session::pane_cookie(&name, &value)) {
                log::warn!("the app's session could not be set: {error}");
            }
        }
        Opening::Visitor => log::info!("the app has no sign-in; it opens as any visitor sees it"),
        Opening::Refused => log::info!("the app opens as any visitor sees it, not signed in"),
        Opening::FirstAccount(address) => {
            // Marked before the pane goes there, so the guard knows the page
            // is on its way and lets it through.
            let opening = panes
                .as_ref()
                .and_then(|panes| panes.send_to_first_account(&label));
            if pane.navigate(address.into_url()).is_ok() {
                tell_panel(app, window_label, state);
                if let Some(opening) = opening {
                    limit_first_account(app, window_label, opening);
                }
                return;
            }
            log::warn!("the app's first-account page could not be opened");
            if let Some(panes) = &panes {
                panes.set_first_account(&label, FirstAccountStage::None);
            }
            navigate_to(pane, port, "/");
            tell_panel(app, window_label, SignInState::Refused);
            return;
        }
    }
    navigate_to(pane, port, &to);
    tell_panel(app, window_label, state);
}

/// One check, [`FIRST_ACCOUNT_WAIT`] after the pane was sent to the
/// first-account page by `opening`: a navigation the webview dropped without
/// an error leaves the stage `Sent`, so the opening fails as any other
/// first-account page that cannot open: the stage ends, the pane loads `/`
/// and the panel gets the refused line.
fn limit_first_account<R: Runtime>(app: &AppHandle<R>, window_label: &str, opening: u64) {
    let (app, window_label) = (app.clone(), window_label.to_string());
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_ACCOUNT_WAIT);
        let Some(panes) = app.try_state::<Panes>() else {
            return;
        };
        let label = pane_label(&window_label);
        let Some(port) = panes.end_unreached_first_account(&label, opening) else {
            return;
        };
        log::warn!("the app's first-account page did not open in time");
        if let Some(pane) = app.get_webview(&label) {
            navigate_to(&pane, port, "/");
        }
        tell_panel(&app, &window_label, SignInState::Refused);
    });
}

/// Load the page `path` of the app's own origin in its pane, or `/` when
/// that address would leave the origin.
fn navigate_to<R: Runtime>(pane: &Webview<R>, port: u16, path: &str) {
    let origin = pane_origin(port);
    let url = Url::parse(&format!("{origin}{path}"))
        .ok()
        .filter(|url| pane_may_navigate(url, Some(port)))
        .or_else(|| Url::parse(&format!("{origin}/")).ok());
    if let Some(url) = url {
        let _ = pane.navigate(url);
    }
}

/// The owner's first account is made (the guard cancelled the first-account
/// page's move to another page): ask for the owner's session and open the
/// app signed in, or, with no session, as any visitor sees it with the
/// panel's line.
fn resume_after_first_account<R: Runtime>(app: &AppHandle<R>, window_label: &str) {
    let Some(panes) = app.try_state::<Panes>() else {
        return;
    };
    let Some(serving) = lock_map(&panes.serving).get(window_label).cloned() else {
        return;
    };
    let label = pane_label(window_label);
    // Taken first: whatever happens next, the stage is over and so is it.
    let resume = panes.take_resume(&label);
    if panes.port_of(&label) != Some(serving.port) {
        return;
    }
    let Some(pane) = app.get_webview(&label) else {
        return;
    };
    let ask = |line: &str| crate::sidecar::write_to_engine(app, serving.generation, line);
    let opening = match request_session(&panes.pending, &serving.key, ask) {
        Some(SessionAnswer::Granted { name, value, .. }) => Opening::SignedIn { name, value },
        _ => Opening::Refused,
    };
    open(app, window_label, &pane, serving.port, opening, resume);
}

/// "Try again" on the refused line: ask the window's engine for the sign-in
/// once more, as when the app first showed, and open the pane as it answers.
/// Nothing is asked while the engine is not serving the pane, while the first
/// account is on its way, or while an earlier "Try again" of this window is
/// still being answered.
fn retry_sign_in<R: Runtime>(app: &AppHandle<R>, window_label: &str) {
    let Some(panes) = app.try_state::<Panes>() else {
        return;
    };
    let Some(serving) = lock_map(&panes.serving).get(window_label).cloned() else {
        return;
    };
    let label = pane_label(window_label);
    let awaited = lock_map(&panes.panes)
        .get(&label)
        .is_some_and(|pane| pane.first_account.awaited());
    if awaited || panes.port_of(&label) != Some(serving.port) {
        return;
    }
    let Some(pane) = app.get_webview(&label) else {
        return;
    };
    if !panes
        .retrying
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(window_label.to_string())
    {
        return;
    }
    let ask = |line: &str| crate::sidecar::write_to_engine(app, serving.generation, line);
    let opening = decide_opening(
        serving.port,
        || request_session(&panes.pending, &serving.key, ask),
        || request_first_account(&panes.pending, &serving.key, ask),
    );
    open(app, window_label, &pane, serving.port, opening, None);
    panes
        .retrying
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(window_label);
}

/// "Try again" on the panel's refused line (`APP-DESKTOP-APP-PANE-SIGN-IN-019`):
/// the engine is asked once more, off the calling thread; the answer reaches
/// the panel as [`PANE_SIGN_IN_EVENT`], as the first opening's did.
#[tauri::command]
pub fn app_pane_sign_in_retry<R: Runtime>(webview: Webview<R>) -> Result<(), String> {
    let window = webview.label().to_string();
    if is_pane_label(&window) {
        return Err("not available here".into());
    }
    let app = webview.app_handle().clone();
    std::thread::spawn(move || retry_sign_in(&app, &window));
    Ok(())
}

/// Write one request line and wait for its answer, at most [`SESSION_WAIT`].
fn request(
    pending: &Pending,
    ask: impl Fn(&str) -> bool,
    line: impl FnOnce(&str) -> Result<String, String>,
) -> Option<SessionAnswer> {
    let id = desktop_session::new_request_id().ok()?;
    let line = line(&id).ok()?;
    let rx = pending.register(&id);
    if !ask(&line) {
        pending.forget(&id);
        return None;
    }
    let answer = rx.recv_timeout(SESSION_WAIT).ok();
    if answer.is_none() {
        pending.forget(&id);
    }
    answer
}

/// Ask for a session and wait for its answer, at most [`SESSION_WAIT`].
fn request_session(
    pending: &Pending,
    key: &ChannelKey,
    ask: impl Fn(&str) -> bool,
) -> Option<SessionAnswer> {
    request(pending, ask, |id| {
        desktop_session::request_line(key, id, None)
    })
}

/// Ask for the first-account address and wait for it, at most
/// [`SESSION_WAIT`]. Asked only after `no-owner`, on the same spawn.
fn request_first_account(
    pending: &Pending,
    key: &ChannelKey,
    ask: impl Fn(&str) -> bool,
) -> Option<SessionAnswer> {
    request(pending, ask, |id| {
        desktop_session::first_account_request_line(key, id)
    })
}

/// The page a pane goes back to once its engine serves again
/// ([`engine_stopped`]): a page path ([`crate::wire::is_page_path`]), its
/// query kept less its one-time keys ([`ONE_TIME_QUERY_KEYS`]), and its
/// fragment never (a fragment may hold a one-time token).
///
/// * While the first account is awaited, the page "Show me" asked for, if
///   any: the first-account page itself is never one, since the engine that
///   serves again hands out an address of its own.
/// * Otherwise the page the pane shows, when it is on its own engine's exact
///   origin ([`pane_may_navigate`]) and is not the first-account page.
///
/// `None` sends the pane to `/` as before.
pub fn back_to(
    shown: Option<&Url>,
    port: Option<u16>,
    stage: FirstAccountStage,
    resume: Option<&str>,
) -> Option<String> {
    if stage.awaited() {
        return resume
            .filter(|path| crate::wire::is_page_path(path))
            .map(str::to_string);
    }
    let url = shown.filter(|url| url.as_str() != "about:blank" && pane_may_navigate(url, port))?;
    if url.path() == FIRST_ACCOUNT_PATH {
        return None;
    }
    let path = match url.query().map(without_one_time_keys) {
        Some(query) if !query.is_empty() => format!("{}?{query}", url.path()),
        _ => url.path().to_string(),
    };
    crate::wire::is_page_path(&path).then_some(path)
}

/// Query keys that carry something used once (a sign-in or reset token, an
/// OAuth code and its state, a ticket): a page restored after a restart never
/// replays them.
const ONE_TIME_QUERY_KEYS: [&str; 4] = ["token", "code", "state", "ticket"];

/// `query` without its one-time pairs ([`ONE_TIME_QUERY_KEYS`]); every other
/// pair is kept byte for byte, in its order.
fn without_one_time_keys(query: &str) -> String {
    query
        .split('&')
        .filter(|pair| {
            let key = pair.split_once('=').map_or(*pair, |(key, _)| key);
            !pair.is_empty() && !ONE_TIME_QUERY_KEYS.contains(&key)
        })
        .collect::<Vec<_>>()
        .join("&")
}

/// The engine of a window stopped: its pane shows nothing until it serves
/// again. The page it showed is kept ([`back_to`]) and the pane is blanked at
/// once, so the person never looks at a page of a stopped engine, and the
/// page that comes back is a full load, never a same-document move: a
/// first-account page whose address differs from the next one only after `#`
/// would otherwise keep the stopped engine's page and token.
pub fn engine_stopped<R: Runtime>(app: &AppHandle<R>, window_label: &str) {
    let Some(panes) = app.try_state::<Panes>() else {
        return;
    };
    lock_map(&panes.serving).remove(window_label);
    let label = pane_label(window_label);
    // At quit no webview is asked anything: its address answers through the
    // main thread, which is waiting for this very stop (`sidecar::quitting`).
    // Nothing is to come back to either; the pane goes with the process.
    let webview = if crate::sidecar::quitting() {
        None
    } else {
        app.get_webview(&label)
    };
    // Read before any lock is taken: the address is asked of the webview.
    let shown = webview.as_ref().and_then(|pane| pane.url().ok());
    let known = {
        let mut map = lock_map(&panes.panes);
        match map.get_mut(&label) {
            Some(pane) => {
                // Kept from an earlier stop whose engine never served again.
                let kept = pane.back_to.take();
                pane.back_to = back_to(
                    shown.as_ref(),
                    pane.port,
                    pane.first_account,
                    pane.resume.as_deref(),
                )
                .or(kept);
                pane.port = None;
                pane.first_account = FirstAccountStage::None;
                pane.resume = None;
                true
            }
            None => false,
        }
    };
    if known {
        if let (Some(pane), Ok(blank)) = (webview, Url::parse("about:blank")) {
            let _ = pane.navigate(blank);
        }
    }
}

/// A window is gone: forget its panel, its serving engine and its pane.
pub fn window_closed<R: Runtime>(app: &AppHandle<R>, window_label: &str) {
    if let Some(panes) = app.try_state::<Panes>() {
        lock_map(&panes.with_panel).remove(window_label);
        lock_map(&panes.serving).remove(window_label);
        let pane = pane_label(window_label);
        lock_map(&panes.panes).remove(&pane);
        lock_map(&panes.prompts).remove(&pane);
        lock_map(&panes.gestures).remove(&pane);
    }
}

fn lock_map<K, V>(map: &Mutex<HashMap<K, V>>) -> std::sync::MutexGuard<'_, HashMap<K, V>> {
    map.lock().unwrap_or_else(|e| e.into_inner())
}

/// Window `window_label`'s engine answers: show its app in the window's pane,
/// signed in, on a thread of its own so the engine's start never waits for
/// the session. Answers `false` only when the person shows apps in their
/// browser, so the caller opens it there.
///
/// The app is always shown in the pane (`pane-<window>`), never in the
/// panel's own webview: a window whose panel has not said how wide it is yet
/// gets its pane at full width, and the panel's layout moves it aside when it
/// arrives (`app_pane_layout`).
pub fn show_serving<R: Runtime>(app: &AppHandle<R>, window_label: &str, serving: Serving) -> bool {
    if crate::settings::load(app).open_in_browser {
        return false;
    }
    let Some(panes) = app.try_state::<Panes>() else {
        return false;
    };
    lock_map(&panes.serving).insert(window_label.to_string(), serving.clone());
    let (app, window) = (app.clone(), window_label.to_string());
    std::thread::spawn(move || {
        show(&app, &window, &serving);
    });
    true
}

/// "Show me": move the pane of the calling panel's window to a path on its
/// own app's origin. Anything but a path is refused. While the owner makes
/// their first account the pane stays on that page: the path is kept and
/// loaded once they are signed in ([`Panes::resume_at`]).
#[tauri::command]
pub fn app_pane_show<R: Runtime>(webview: Webview<R>, path: String) -> Result<(), String> {
    let window = webview.label().to_string();
    if is_pane_label(&window) || !crate::wire::is_page_path(&path) {
        return Err("not available here".into());
    }
    let app = webview.app_handle();
    let label = pane_label(&window);
    // While the owner makes their first account, the pane stays on that
    // page and the path waits for the account.
    if app
        .try_state::<Panes>()
        .is_some_and(|panes| panes.resume_at(&label, &path))
    {
        return Ok(());
    }
    let port = app
        .try_state::<Panes>()
        .and_then(|panes| panes.port_of(&label))
        .ok_or("The app is not running.")?;
    let url = Url::parse(&format!("{}{path}", pane_origin(port))).map_err(|e| e.to_string())?;
    if !pane_may_navigate(&url, Some(port)) {
        return Err("not available here".into());
    }
    let pane = app.get_webview(&label).ok_or("The app is not running.")?;
    pane.navigate(url).map_err(|e| e.to_string())
}

/// The panel says how wide it is (the narrow rail when hidden). The first call
/// turns the window into a panel-and-pane window. The width reported must be
/// the panel's own, measured on the element that holds it, never the panel
/// webview's viewport: this call sizes that webview, so a width read from its
/// viewport could never grow back once the rail had shrunk it.
#[tauri::command]
pub fn app_pane_layout<R: Runtime>(webview: Webview<R>, panel_width: f64) -> Result<(), String> {
    let window = webview.label().to_string();
    if is_pane_label(&window) || !panel_width.is_finite() || panel_width < 0.0 {
        return Err("not available here".into());
    }
    let app = webview.app_handle();
    if let Some(panes) = app.try_state::<Panes>() {
        lock_map(&panes.with_panel).insert(window.clone(), panel_width);
        if let Some(pane) = panes
            .panes
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_mut(&pane_label(&window))
        {
            pane.panel_width = panel_width;
        }
    }
    layout(app, &window);
    Ok(())
}

/// The session of the app whose folder is `project_dir`, read from that
/// app's own pane, with the port its engine answers on: `(port, name,
/// value)`. For a native caller that must act once as the signed-in person
/// on that app's engine (a manual run started from the tray).
///
/// Native only: never a command, never written to a log, an environment
/// variable or a file. Use it once, for the one request it was read for, and
/// never cache it: the session may end at any moment, and a kept copy would
/// outlive it. `None` when the app has no open pane, no running engine or no
/// session there. It never reads another app's store.
pub fn session_cookie_for<R: Runtime>(
    app: &AppHandle<R>,
    project_dir: &Path,
) -> Option<(u16, String, String)> {
    let app_id = apps::read_from(&apps::path(app).ok()?)
        .by_folder(project_dir)?
        .id
        .clone();
    let panes = app.try_state::<Panes>()?;
    let (label, port) = lock_map(&panes.panes)
        .iter()
        .find(|(_, pane)| pane.app_id == app_id)
        .and_then(|(label, pane)| Some((label.clone(), pane.port?)))?;
    let pane = app.get_webview(&label)?;
    let url = Url::parse(&format!("{}/", pane_origin(port))).ok()?;
    desktop_session::cookies_for(pane.cookies().ok()?, &url)
        .into_iter()
        .find(|cookie| cookie.name().ends_with("session_token"))
        .map(|cookie| (port, cookie.name().to_string(), cookie.value().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn a_pane_goes_only_to_its_own_engines_exact_origin() {
        assert!(pane_may_navigate(
            &url("http://127.0.0.1:4321/"),
            Some(4321)
        ));
        assert!(pane_may_navigate(
            &url("http://127.0.0.1:4321/invoices?x=1"),
            Some(4321)
        ));
        assert!(pane_may_navigate(&url("about:blank"), Some(4321)));
        for refused in [
            // Another app's port.
            "http://127.0.0.1:4322/",
            // Another spelling of loopback: not the address the engine binds.
            "http://localhost:4321/",
            "http://[::1]:4321/",
            // The shell's own origin, in each of its spellings.
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "http://localhost:1420/",
            // Not plain HTTP, not loopback, smuggled credentials.
            "https://127.0.0.1:4321/",
            "https://example.com/",
            "http://user@127.0.0.1:4321/",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ] {
            assert!(!pane_may_navigate(&url(refused), Some(4321)), "{refused}");
        }
        assert!(!pane_may_navigate(&url("http://127.0.0.1:4321/"), None));
    }

    #[test]
    fn each_app_has_a_store_of_its_own() {
        let a = store_identifier("k3d9a1b2c3d4");
        let b = store_identifier("m8x2a1b2c3d4");
        assert_ne!(a, b);
        assert_eq!(a, store_identifier("k3d9a1b2c3d4"));
    }

    #[test]
    fn ids_sharing_a_long_prefix_still_get_different_stores() {
        // App ids may be up to 64 characters; every byte of the id counts.
        let base = "a".repeat(63);
        let one = format!("{base}1");
        let two = format!("{base}2");
        assert_ne!(store_identifier(&one), store_identifier(&two));
        assert_ne!(
            store_identifier("abcdefghijkl-first"),
            store_identifier("abcdefghijkl-second")
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_macos_version_is_read_from_the_source_wry_reads() {
        // The test host runs a macOS that reports a version; it must be a
        // plausible one, and the store kind must follow it.
        let major = macos_major().expect("NSProcessInfo reports a version");
        assert!(major >= 10, "{major}");
        let expected = if major >= 14 {
            StoreKind::Identifier
        } else {
            StoreKind::Ephemeral
        };
        assert_eq!(store_kind("macos", Some(major)), expected);
    }

    #[test]
    fn the_store_kind_follows_the_os() {
        assert_eq!(store_kind("macos", Some(14)), StoreKind::Identifier);
        assert_eq!(store_kind("macos", Some(15)), StoreKind::Identifier);
        assert_eq!(store_kind("macos", Some(13)), StoreKind::Ephemeral);
        assert_eq!(store_kind("macos", None), StoreKind::Ephemeral);
        assert_eq!(store_kind("windows", None), StoreKind::Directory);
        assert_eq!(store_kind("linux", None), StoreKind::Directory);
    }

    #[test]
    fn a_download_lands_in_downloads_under_its_own_name_only() {
        let dir = std::env::temp_dir().join(format!(
            "sovrium-pane-downloads-{}-{}",
            std::process::id(),
            crate::apps::new_app_id().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(
            download_destination(&dir, "invoice.pdf"),
            dir.join("invoice.pdf")
        );
        assert_eq!(
            download_destination(&dir, "../../.ssh/authorized_keys"),
            dir.join("authorized_keys")
        );
        assert_eq!(
            download_destination(&dir, "C:\\x\\..\\a.csv"),
            dir.join("a.csv")
        );
        assert_eq!(download_destination(&dir, ".bashrc"), dir.join("bashrc"));
        assert_eq!(download_destination(&dir, ""), dir.join("download"));
        std::fs::write(dir.join("invoice.pdf"), b"x").unwrap();
        assert_eq!(
            download_destination(&dir, "invoice.pdf"),
            dir.join("invoice (1).pdf")
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_finished_download_is_matched_to_the_path_it_was_sent_to() {
        let list = Mutex::new(vec![
            (
                url("http://127.0.0.1:4321/a.csv"),
                PathBuf::from("/d/a.csv"),
            ),
            (
                url("http://127.0.0.1:4321/b.csv"),
                PathBuf::from("/d/b.csv"),
            ),
        ]);
        assert_eq!(
            take_in_flight(&list, &url("http://127.0.0.1:4321/b.csv")),
            Some(PathBuf::from("/d/b.csv"))
        );
        assert_eq!(
            take_in_flight(&list, &url("http://127.0.0.1:4321/b.csv")),
            None
        );
        assert_eq!(list.lock().unwrap().len(), 1);
    }

    #[test]
    fn only_a_web_address_leaves_a_pane_for_the_browser() {
        assert!(may_open_from_pane(&url("https://example.com/help")));
        assert!(may_open_from_pane(&url("http://example.com/")));
        assert!(!may_open_from_pane(&url("file:///etc/passwd")));
        assert!(!may_open_from_pane(&url("sovrium://open")));
        assert!(!may_open_from_pane(&url("javascript:alert(1)")));
    }

    fn at(start: Instant, seconds: u64) -> Instant {
        start + Duration::from_secs(seconds)
    }

    #[test]
    fn an_outside_address_opens_at_once_only_when_the_platform_says_the_person_started_it() {
        let now = Instant::now();
        let mut gate = PromptGate::default();
        let page = url("https://example.com/help");
        assert_eq!(gate.decide(&page, Gesture::Person, now), OutsideOpen::Open);
        assert_eq!(
            gate.decide(&page, Gesture::NotPerson, now),
            OutsideOpen::Drop
        );
        // Not a web address: never, whatever the platform says.
        assert_eq!(
            gate.decide(&url("file:///etc/passwd"), Gesture::Person, now),
            OutsideOpen::Drop
        );
        assert_eq!(
            gate.decide(&url("sovrium://open"), Gesture::Unknown, now),
            OutsideOpen::Drop
        );
    }

    #[test]
    fn with_no_word_from_the_platform_the_person_is_asked_naming_the_host() {
        let now = Instant::now();
        let mut gate = PromptGate::default();
        assert_eq!(
            gate.decide(&url("https://example.com/help?x=1"), Gesture::Unknown, now),
            OutsideOpen::Ask("example.com".into())
        );
    }

    #[test]
    fn a_page_cannot_stack_questions() {
        let start = Instant::now();
        let mut gate = PromptGate::default();
        let page = url("https://example.com/");
        assert!(matches!(
            gate.decide(&page, Gesture::Unknown, start),
            OutsideOpen::Ask(_)
        ));
        // A second request while the first question is open: dropped.
        assert_eq!(
            gate.decide(&page, Gesture::Unknown, at(start, 1)),
            OutsideOpen::Drop
        );
        gate.answered();
        assert!(matches!(
            gate.decide(&page, Gesture::Unknown, at(start, 2)),
            OutsideOpen::Ask(_)
        ));
        gate.answered();
        assert!(matches!(
            gate.decide(&page, Gesture::Unknown, at(start, 3)),
            OutsideOpen::Ask(_)
        ));
        gate.answered();
        // The limit is reached within the window: dropped, answered or not.
        assert_eq!(
            gate.decide(&page, Gesture::Unknown, at(start, 4)),
            OutsideOpen::Drop
        );
        // Once the window has passed, the person may be asked again.
        assert!(matches!(
            gate.decide(&page, Gesture::Unknown, at(start, 61)),
            OutsideOpen::Ask(_)
        ));
    }

    #[test]
    fn the_rate_limit_never_holds_back_what_the_person_started() {
        let start = Instant::now();
        let mut gate = PromptGate::default();
        let page = url("https://example.com/");
        let _ = gate.decide(&page, Gesture::Unknown, start);
        assert_eq!(
            gate.decide(&page, Gesture::Person, at(start, 1)),
            OutsideOpen::Open
        );
    }

    #[test]
    fn the_host_is_named_in_its_ascii_form_with_a_port_only_when_unusual() {
        assert_eq!(host_label(&url("https://example.com/a")), "example.com");
        assert_eq!(host_label(&url("https://example.com:443/a")), "example.com");
        assert_eq!(
            host_label(&url("http://example.com:8080/a")),
            "example.com:8080"
        );
        assert_eq!(
            host_label(&url("https://bücher.example/")),
            "xn--bcher-kva.example"
        );
    }

    #[test]
    fn a_recorded_gesture_is_matched_to_its_request_once() {
        let start = Instant::now();
        let mut log = GestureLog::default();
        log.record("https://example.com/help", true, start);
        log.record("https://evil.example/", false, start);
        assert_eq!(
            log.take(&url("https://evil.example/"), start),
            Gesture::NotPerson
        );
        assert_eq!(
            log.take(&url("https://example.com/help"), start),
            Gesture::Person
        );
        // Taken once: a second request for the same address has no gesture.
        assert_eq!(
            log.take(&url("https://example.com/help"), start),
            Gesture::Unknown
        );
    }

    #[test]
    fn a_gesture_is_matched_on_the_parsed_address_and_expires() {
        let start = Instant::now();
        let mut log = GestureLog::default();
        // WebView2 may report the address unnormalised; the handler sees it parsed.
        log.record("HTTPS://Example.com", true, start);
        assert_eq!(
            log.take(&url("https://example.com/"), start),
            Gesture::Person
        );
        log.record("https://example.com/", true, start);
        assert_eq!(
            log.take(&url("https://example.com/"), at(start, 6)),
            Gesture::Unknown
        );
        log.record("not a url", true, start);
        assert!(log.seen.is_empty());
    }

    #[test]
    fn the_gesture_log_keeps_a_bounded_number_of_entries() {
        let start = Instant::now();
        let mut log = GestureLog::default();
        for n in 0..40 {
            log.record(&format!("https://example.com/{n}"), true, start);
        }
        assert_eq!(log.seen.len(), GESTURE_KEPT);
        assert_eq!(
            log.take(&url("https://example.com/0"), start),
            Gesture::Unknown
        );
        assert_eq!(
            log.take(&url("https://example.com/39"), start),
            Gesture::Person
        );
    }

    #[test]
    fn the_app_is_shown_only_once_the_panes_policy_is_known_to_hold() {
        assert!(may_show_app(Some(true)));
        assert!(!may_show_app(Some(false)));
        assert!(!may_show_app(None));
    }

    #[test]
    fn a_policy_that_fails_or_never_answers_keeps_the_pane_blank() {
        let (tx, rx) = mpsc::channel::<bool>();
        drop(tx);
        assert!(!may_show_app(
            rx.recv_timeout(Duration::from_millis(10)).ok()
        ));
        let (tx, rx) = mpsc::channel::<bool>();
        tx.send(false).unwrap();
        assert!(!may_show_app(
            rx.recv_timeout(Duration::from_millis(10)).ok()
        ));
        let (_tx, rx) = mpsc::channel::<bool>();
        assert!(!may_show_app(
            rx.recv_timeout(Duration::from_millis(10)).ok()
        ));
    }

    #[test]
    fn a_frame_loads_only_its_panes_engine_origin() {
        assert!(frame_may_load("http://127.0.0.1:4321/embed", Some(4321)));
        assert!(frame_may_load("about:blank", Some(4321)));
        for refused in [
            "https://example.com/",
            "http://127.0.0.1:9999/",
            "http://localhost:4321/",
            "data:text/html,<p>x</p>",
            "javascript:alert(1)",
            "not a url",
        ] {
            assert!(!frame_may_load(refused, Some(4321)), "{refused}");
        }
        assert!(!frame_may_load("http://127.0.0.1:4321/", None));
    }

    #[test]
    fn the_link_fallback_acts_on_real_clicks_and_assumes_no_document() {
        assert!(PANE_LINK_FALLBACK.contains("if (!event.isTrusted"));
        assert!(PANE_LINK_FALLBACK.contains("!document) return"));
        assert!(!PANE_LINK_FALLBACK.contains(".prepend("));
        assert!(!PANE_LINK_FALLBACK.contains("document.head"));
    }

    #[test]
    fn with_no_panel_width_the_pane_fills_the_window() {
        assert_eq!(
            pane_bounds(1100.0, 760.0, 0.0),
            ((0.0, 0.0), (1100.0, 760.0))
        );
    }

    #[test]
    fn the_pane_sits_right_of_the_panel_and_never_overflows() {
        assert_eq!(
            pane_bounds(1100.0, 760.0, 380.0),
            ((380.0, 0.0), (720.0, 760.0))
        );
        assert_eq!(
            pane_bounds(300.0, 760.0, 380.0),
            ((300.0, 0.0), (0.0, 760.0))
        );
        assert_eq!(
            pane_bounds(300.0, 760.0, -5.0),
            ((0.0, 0.0), (300.0, 760.0))
        );
    }

    #[test]
    fn a_pane_label_is_never_a_panel_label() {
        assert_eq!(pane_label("main"), "pane-main");
        assert!(is_pane_label("pane-main"));
        assert!(!is_pane_label("main"));
        assert!(!is_pane_label("app-2"));
    }

    const PORT: u16 = 51234;

    fn token() -> String {
        "Ab0_-".repeat(8)
    }

    fn address() -> String {
        format!(
            "http://127.0.0.1:{PORT}/auth/first-account#token={}",
            token()
        )
    }

    #[test]
    fn a_first_account_address_on_the_panes_own_origin_passes() {
        let checked = first_account_address(&address(), PORT).expect("the address passes");
        assert_eq!(checked.into_url().as_str(), address());
        for length in [40, 128] {
            let text = format!(
                "http://127.0.0.1:{PORT}/auth/first-account#token={}",
                "z".repeat(length)
            );
            assert!(first_account_address(&text, PORT).is_some(), "{length}");
        }
    }

    #[test]
    fn a_first_account_address_that_does_not_parse_or_carries_credentials_or_a_query_opens_nothing()
    {
        let t = token();
        for refused in [
            String::new(),
            "not an address".to_string(),
            format!("http://127.0.0.1:{PORT}auth/first-account#token={t}"),
            format!("http://user@127.0.0.1:{PORT}/auth/first-account#token={t}"),
            format!("http://user:pass@127.0.0.1:{PORT}/auth/first-account#token={t}"),
            format!("http://:pass@127.0.0.1:{PORT}/auth/first-account#token={t}"),
            format!("http://127.0.0.1:{PORT}/auth/first-account?token={t}"),
            format!("http://127.0.0.1:{PORT}/auth/first-account?#token={t}"),
            format!("http://127.0.0.1:{PORT}/auth/first-account?x=1#token={t}"),
        ] {
            assert!(first_account_address(&refused, PORT).is_none(), "{refused}");
        }
    }

    #[test]
    fn a_first_account_address_off_the_panes_exact_origin_opens_nothing() {
        let t = token();
        for refused in [
            // Another scheme.
            format!("https://127.0.0.1:{PORT}/auth/first-account#token={t}"),
            format!("file:///auth/first-account#token={t}"),
            // Another port: another app, or no port at all.
            format!("http://127.0.0.1:{}/auth/first-account#token={t}", PORT + 1),
            format!("http://127.0.0.1/auth/first-account#token={t}"),
            // Another spelling of loopback, the IPv6 one included.
            format!("http://[::1]:{PORT}/auth/first-account#token={t}"),
            format!("http://localhost:{PORT}/auth/first-account#token={t}"),
            format!("http://127.0.0.2:{PORT}/auth/first-account#token={t}"),
            format!("http://127.1:{PORT}/auth/first-account#token={t}"),
            format!("http://0x7f.0.0.1:{PORT}/auth/first-account#token={t}"),
            format!("http://127.0.0.1.:{PORT}/auth/first-account#token={t}"),
            format!("http://example.com:{PORT}/auth/first-account#token={t}"),
            // Another path, or the same path spelled another way.
            format!("http://127.0.0.1:{PORT}/#token={t}"),
            format!("http://127.0.0.1:{PORT}/auth/first-account/#token={t}"),
            format!("http://127.0.0.1:{PORT}/auth/./first-account#token={t}"),
            format!("http://127.0.0.1:{PORT}/AUTH/first-account#token={t}"),
            format!("http://127.0.0.1:{PORT}/auth/first%2Daccount#token={t}"),
            format!("HTTP://127.0.0.1:{PORT}/auth/first-account#token={t}"),
            // Any other fragment.
            format!("http://127.0.0.1:{PORT}/auth/first-account"),
            format!("http://127.0.0.1:{PORT}/auth/first-account#"),
            format!("http://127.0.0.1:{PORT}/auth/first-account#token="),
            format!("http://127.0.0.1:{PORT}/auth/first-account#token={t}&next=/"),
            format!("http://127.0.0.1:{PORT}/auth/first-account#x=1&token={t}"),
            format!("http://127.0.0.1:{PORT}/auth/first-account#Token={t}"),
            format!(
                "http://127.0.0.1:{PORT}/auth/first-account#token={}",
                "a".repeat(39)
            ),
            format!(
                "http://127.0.0.1:{PORT}/auth/first-account#token={}",
                "a".repeat(129)
            ),
            format!("http://127.0.0.1:{PORT}/auth/first-account#token={t}.x"),
            format!("http://127.0.0.1:{PORT}/auth/first-account#token={t}%20"),
        ] {
            assert!(first_account_address(&refused, PORT).is_none(), "{refused}");
        }
    }

    #[test]
    fn a_checked_first_account_address_never_reaches_a_debug_line() {
        let checked = first_account_address(&address(), PORT).unwrap();
        let opening = Opening::FirstAccount(checked.clone());
        // A failure names the line that was checked, never what it holds.
        for (line, shown) in [
            ("the address alone", format!("{checked:?}")),
            ("the opening that carries it", format!("{opening:?}")),
        ] {
            assert!(!shown.contains(&token()), "{line} shows the token");
            assert!(!shown.contains("first-account"), "{line} shows the path");
            assert!(shown.contains("<redacted>"), "{line} is not redacted");
        }
        let signed_in = Opening::SignedIn {
            name: "better-auth.session_token".into(),
            value: "s3cr3t-value".into(),
        };
        assert!(!format!("{signed_in:?}").contains("s3cr3t-value"));
    }

    fn refused(code: &str) -> Option<SessionAnswer> {
        Some(SessionAnswer::Refused(code.into()))
    }

    fn first_refused(code: &str) -> Option<SessionAnswer> {
        Some(SessionAnswer::FirstAccountRefused(code.into()))
    }

    fn granted() -> Option<SessionAnswer> {
        Some(SessionAnswer::Granted {
            name: "better-auth.session_token".into(),
            value: "v".into(),
            expires_at: "2026-12-19T21:00:00Z".into(),
        })
    }

    fn signed_in() -> Opening {
        Opening::SignedIn {
            name: "better-auth.session_token".into(),
            value: "v".into(),
        }
    }

    /// The engine answering in turn: each request takes the next answer.
    fn engine(answers: Vec<Option<SessionAnswer>>) -> impl FnMut() -> Option<SessionAnswer> {
        let mut answers = answers.into_iter();
        move || answers.next().flatten()
    }

    #[test]
    fn with_no_owner_yet_the_pane_opens_the_apps_own_first_account_page() {
        let opening = decide_opening(PORT, engine(vec![refused("no-owner")]), || {
            Some(SessionAnswer::FirstAccount { url: address() })
        });
        assert_eq!(
            opening,
            Opening::FirstAccount(first_account_address(&address(), PORT).unwrap())
        );
        // The panel says why the account is made there (DEC-1955 point 2).
        assert_eq!(sign_in_state(&opening), SignInState::FirstAccount);
    }

    #[test]
    fn the_first_account_address_is_asked_only_after_no_owner() {
        for (case, first) in [
            ("a session", granted()),
            ("no sign-in", refused("no-sign-in")),
            ("a refusal", refused("refused")),
            ("no answer", None),
        ] {
            let mut asked = false;
            let opening = decide_opening(PORT, engine(vec![first]), || {
                asked = true;
                Some(SessionAnswer::FirstAccount { url: address() })
            });
            assert!(!asked, "asked for a first account after {case}");
            assert!(!matches!(opening, Opening::FirstAccount(_)), "{case}");
        }
    }

    #[test]
    fn a_first_account_address_that_fails_its_check_shows_the_refused_line_and_nothing_more() {
        for url in [
            format!(
                "http://127.0.0.1:{}/auth/first-account#token={}",
                PORT + 1,
                token()
            ),
            format!("http://[::1]:{PORT}/auth/first-account#token={}", token()),
            format!(
                "http://127.0.0.1:{PORT}/auth/first-account?token={}",
                token()
            ),
        ] {
            let opening = decide_opening(PORT, engine(vec![refused("no-owner")]), || {
                Some(SessionAnswer::FirstAccount { url })
            });
            assert_eq!(opening, Opening::Refused);
            assert_eq!(sign_in_state(&opening), SignInState::Refused);
        }
    }

    #[test]
    fn every_refusal_and_every_silence_gives_the_refused_line() {
        let cases: Vec<(Vec<Option<SessionAnswer>>, Option<SessionAnswer>)> = vec![
            (vec![refused("refused")], None),
            (vec![None], None),
            (vec![refused("no-owner")], first_refused("refused")),
            (vec![refused("no-owner")], None),
            // has-owner asks once more; a second refusal is final.
            (
                vec![refused("no-owner"), refused("refused")],
                first_refused("has-owner"),
            ),
            (vec![refused("no-owner"), None], first_refused("has-owner")),
            (
                vec![refused("no-owner"), refused("no-owner")],
                first_refused("has-owner"),
            ),
            // An answer of the other request's frame type is no answer.
            (
                vec![Some(SessionAnswer::FirstAccount { url: address() })],
                None,
            ),
            (vec![refused("no-owner")], refused("no-sign-in")),
            (vec![refused("no-owner")], granted()),
        ];
        for (session, first) in cases {
            let label = format!("{session:?} then {first:?}");
            let opening = decide_opening(PORT, engine(session), || first);
            assert_eq!(opening, Opening::Refused, "{label}");
            assert_eq!(sign_in_state(&opening), SignInState::Refused, "{label}");
        }
    }

    #[test]
    fn has_owner_asks_for_a_session_once_more_and_signs_in() {
        let opening = decide_opening(PORT, engine(vec![refused("no-owner"), granted()]), || {
            first_refused("has-owner")
        });
        assert_eq!(opening, signed_in());
        assert_eq!(sign_in_state(&opening), SignInState::Clear);
    }

    #[test]
    fn an_app_nobody_signs_in_to_opens_as_any_visitor_with_no_line() {
        for (session, first) in [
            (refused("no-sign-in"), None),
            (refused("no-owner"), first_refused("no-sign-in")),
        ] {
            let opening = decide_opening(PORT, engine(vec![session]), || first);
            assert_eq!(opening, Opening::Visitor);
            assert_eq!(sign_in_state(&opening), SignInState::Clear);
        }
        let opening = decide_opening(PORT, engine(vec![granted()]), || None);
        assert_eq!(opening, signed_in());
    }

    #[test]
    fn the_panel_is_told_a_code_and_nothing_else() {
        assert_eq!(PANE_SIGN_IN_EVENT, "pane:sign-in");
        assert_eq!(
            SignInState::Refused.payload(),
            serde_json::json!({ "state": "refused" })
        );
        assert_eq!(
            SignInState::Clear.payload(),
            serde_json::json!({ "state": "clear" })
        );
        assert_eq!(
            SignInState::FirstAccount.payload(),
            serde_json::json!({ "state": "first-account" })
        );
    }

    #[test]
    fn the_first_account_page_tells_the_panel_why_until_the_account_is_made() {
        let opening = Opening::FirstAccount(first_account_address(&address(), PORT).unwrap());
        assert_eq!(sign_in_state(&opening), SignInState::FirstAccount);
        // Once made, the owner's session clears the line.
        assert_eq!(sign_in_state(&signed_in()), SignInState::Clear);
    }

    #[test]
    fn try_again_is_a_panel_command_and_never_a_pane_s() {
        let panel = include_str!("../capabilities/panel.json");
        assert!(panel.contains("\"allow-app-pane-sign-in-retry\""));
        let default = include_str!("../capabilities/default.json");
        assert!(!default.contains("allow-app-pane-sign-in-retry"));
    }

    #[test]
    fn the_sign_in_state_goes_to_a_panel_label_never_to_a_pane() {
        // The panel of window `w` is the webview labelled `w`; its pane is
        // `pane-w`, which no capability names and which can listen to nothing.
        for window in ["main", "app-2"] {
            assert!(!is_pane_label(window));
            assert_ne!(pane_label(window), window);
        }
        assert!(is_pane_label(&pane_label("main")));
    }

    fn origin_url(path: &str) -> Url {
        url(&format!("http://127.0.0.1:{PORT}{path}"))
    }

    #[test]
    fn with_no_first_account_awaited_the_pane_goes_where_its_origin_lets_it() {
        let none = FirstAccountStage::None;
        for path in ["/", "/invoices", "/auth/first-account"] {
            assert_eq!(
                pane_navigation(&origin_url(path), Some(PORT), none),
                (PaneNavigation::Allow, none),
                "{path}"
            );
        }
        assert_eq!(
            pane_navigation(&origin_url("/"), None, none),
            (PaneNavigation::Refuse, none)
        );
    }

    #[test]
    fn sent_the_pane_reaches_the_first_account_page_on_its_own_address() {
        let sent = FirstAccountStage::Sent;
        for target in [
            address(),
            format!("http://127.0.0.1:{PORT}/auth/first-account"),
        ] {
            assert_eq!(
                pane_navigation(&url(&target), Some(PORT), sent),
                (PaneNavigation::Allow, FirstAccountStage::OnPage),
                "{target}"
            );
        }
    }

    #[test]
    fn sent_another_page_of_the_app_is_held_and_never_counts_as_the_account_made() {
        let sent = FirstAccountStage::Sent;
        // The page the reused pane still shows reloads, or follows a link.
        for path in ["/", "/invoices", "/auth/sign-in", "/auth/first-account/"] {
            assert_eq!(
                pane_navigation(&origin_url(path), Some(PORT), sent),
                (PaneNavigation::Hold, sent),
                "{path}"
            );
        }
        assert_eq!(
            pane_navigation(&url("about:blank"), Some(PORT), sent),
            (PaneNavigation::Allow, sent)
        );
    }

    #[test]
    fn on_the_page_its_move_to_the_app_resumes_the_sign_in() {
        let on_page = FirstAccountStage::OnPage;
        // The first-account page itself, and its own address, stay.
        assert_eq!(
            pane_navigation(&url(&address()), Some(PORT), on_page),
            (PaneNavigation::Allow, on_page)
        );
        assert_eq!(
            pane_navigation(&origin_url("/auth/first-account"), Some(PORT), on_page),
            (PaneNavigation::Allow, on_page)
        );
        assert_eq!(
            pane_navigation(&url("about:blank"), Some(PORT), on_page),
            (PaneNavigation::Allow, on_page)
        );
        // Its claim made, the page goes elsewhere in the app: cancelled, the
        // sign-in resumes, and nothing is awaited any more.
        for path in ["/", "/invoices", "/auth/sign-in", "/auth/first-account/"] {
            assert_eq!(
                pane_navigation(&origin_url(path), Some(PORT), on_page),
                (PaneNavigation::AccountMade, FirstAccountStage::None),
                "{path}"
            );
        }
    }

    #[test]
    fn off_its_origin_the_pane_is_refused_at_every_stage_and_the_stage_stays() {
        for stage in [
            FirstAccountStage::None,
            FirstAccountStage::Sent,
            FirstAccountStage::OnPage,
        ] {
            for refused in [
                "http://127.0.0.1:9999/",
                "http://localhost:51234/",
                "https://example.com/",
            ] {
                assert_eq!(
                    pane_navigation(&url(refused), Some(PORT), stage),
                    (PaneNavigation::Refuse, stage),
                    "{refused} {stage:?}"
                );
            }
            assert_eq!(
                pane_navigation(&origin_url("/"), None, stage),
                (PaneNavigation::Refuse, stage),
                "{stage:?}"
            );
        }
    }

    #[test]
    fn the_account_made_resumes_the_sign_in_once() {
        let panes = Panes::default();
        let label = pane_label("main");
        lock_map(&panes.panes).insert(
            label.clone(),
            PaneState {
                port: Some(PORT),
                app_id: "k3d9a1b2c3d4".into(),
                panel_width: 0.0,
                contained: true,
                first_account: FirstAccountStage::None,
                resume: None,
                opening: 0,
                back_to: None,
            },
        );
        panes.set_first_account(&label, FirstAccountStage::Sent);
        assert!(panes.first_account_awaited(&label));
        // A reload of the page the pane still holds, before the first-account
        // page arrives: held, still awaited.
        assert_eq!(
            panes.navigation(&label, &origin_url("/")),
            PaneNavigation::Hold
        );
        assert!(panes.first_account_awaited(&label));
        assert_eq!(
            panes.navigation(&label, &url(&address())),
            PaneNavigation::Allow
        );
        assert!(panes.first_account_awaited(&label));
        assert_eq!(
            panes.navigation(&label, &origin_url("/")),
            PaneNavigation::AccountMade
        );
        assert!(!panes.first_account_awaited(&label));
        // A second move to the app is an ordinary navigation.
        assert_eq!(
            panes.navigation(&label, &origin_url("/")),
            PaneNavigation::Allow
        );
        // A pane the shell does not know goes nowhere.
        assert_eq!(
            panes.navigation("pane-other", &origin_url("/")),
            PaneNavigation::Refuse
        );
    }

    fn pane_awaiting(stage: FirstAccountStage) -> (Panes, String) {
        let panes = Panes::default();
        let label = pane_label("main");
        lock_map(&panes.panes).insert(
            label.clone(),
            PaneState {
                port: Some(PORT),
                app_id: "k3d9a1b2c3d4".into(),
                panel_width: 0.0,
                contained: true,
                first_account: FirstAccountStage::None,
                resume: None,
                opening: 0,
                back_to: None,
            },
        );
        panes.set_first_account(&label, stage);
        (panes, label)
    }

    #[test]
    fn show_me_while_the_first_account_is_awaited_keeps_the_latest_page_for_later() {
        for stage in [FirstAccountStage::Sent, FirstAccountStage::OnPage] {
            let (panes, label) = pane_awaiting(stage);
            assert!(panes.resume_at(&label, "/invoices"));
            assert!(panes.resume_at(&label, "/clients?view=open"));
            // The pane did not move: the stage is the one it was.
            assert_eq!(lock_map(&panes.panes)[&label].first_account, stage);
            assert_eq!(
                panes.take_resume(&label).as_deref(),
                Some("/clients?view=open"),
                "{stage:?}"
            );
            // Taken once.
            assert_eq!(panes.take_resume(&label), None);
        }
        // With no first account awaited, "Show me" navigates and keeps nothing.
        let (panes, label) = pane_awaiting(FirstAccountStage::None);
        assert!(!panes.resume_at(&label, "/invoices"));
        assert_eq!(panes.take_resume(&label), None);
        assert!(!panes.resume_at("pane-other", "/invoices"));
    }

    #[test]
    fn the_account_made_and_signed_in_lands_on_the_resume_path_else_on_home() {
        assert_eq!(landing(&signed_in(), Some("/invoices")), "/invoices");
        assert_eq!(landing(&signed_in(), None), "/");
        // An app nobody signs in to goes back to its page too; a refused
        // sign-in lands on home with the panel's line.
        assert_eq!(landing(&Opening::Visitor, Some("/invoices")), "/invoices");
        assert_eq!(landing(&Opening::Visitor, None), "/");
        assert_eq!(landing(&Opening::Refused, Some("/invoices")), "/");
        // Only a page path is ever loaded.
        for not_a_page in ["https://example.com/", "invoices", "/a b", ""] {
            assert_eq!(landing(&signed_in(), Some(not_a_page)), "/", "{not_a_page}");
        }
    }

    #[test]
    fn a_stopped_engine_sends_its_pane_back_to_the_page_it_showed() {
        let none = FirstAccountStage::None;
        let back = |shown: &str| back_to(Some(&url(shown)), Some(PORT), none, None);
        assert_eq!(
            back(&format!("http://127.0.0.1:{PORT}/invoices")).as_deref(),
            Some("/invoices")
        );
        assert_eq!(
            back(&format!("http://127.0.0.1:{PORT}/")).as_deref(),
            Some("/")
        );
        // The query stays; the fragment never does.
        assert_eq!(
            back(&format!("http://127.0.0.1:{PORT}/clients?view=open#row-4")).as_deref(),
            Some("/clients?view=open")
        );
        // A one-time key is never replayed; the other pairs stay as they were.
        assert_eq!(
            back(&format!(
                "http://127.0.0.1:{PORT}/reset?token=abc&view=open&code=x&state=y&ticket=z"
            ))
            .as_deref(),
            Some("/reset?view=open")
        );
        assert_eq!(
            back(&format!("http://127.0.0.1:{PORT}/verify?token=abc")).as_deref(),
            Some("/verify")
        );
        assert_eq!(
            back(&format!("http://127.0.0.1:{PORT}/clients?q=a%20b&tokens=2")).as_deref(),
            Some("/clients?q=a%20b&tokens=2")
        );
        // The first-account page is never gone back to: the engine that
        // serves again hands out an address of its own.
        assert_eq!(back(&address()), None);
        assert_eq!(
            back(&format!("http://127.0.0.1:{PORT}/auth/first-account")),
            None
        );
        // Nothing off the pane's own origin, nothing blank, nothing unknown.
        for shown in [
            "about:blank",
            "http://127.0.0.1:9999/invoices",
            "http://localhost:51234/invoices",
            "https://example.com/",
        ] {
            assert_eq!(back(shown), None, "{shown}");
        }
        assert_eq!(back_to(None, Some(PORT), none, None), None);
        assert_eq!(
            back_to(Some(&origin_url("/invoices")), None, none, None),
            None
        );
    }

    #[test]
    fn a_stopped_engine_awaiting_the_first_account_keeps_only_the_page_show_me_asked_for() {
        for stage in [FirstAccountStage::Sent, FirstAccountStage::OnPage] {
            assert_eq!(
                back_to(Some(&url(&address())), Some(PORT), stage, Some("/invoices")).as_deref(),
                Some("/invoices"),
                "{stage:?}"
            );
            // The page the pane still holds while the first account is on its
            // way is not one the person chose.
            assert_eq!(
                back_to(Some(&origin_url("/invoices")), Some(PORT), stage, None),
                None,
                "{stage:?}"
            );
            assert_eq!(
                back_to(Some(&url(&address())), Some(PORT), stage, Some("invoices")),
                None,
                "{stage:?}"
            );
        }
    }

    #[test]
    fn the_resume_path_ends_with_the_stage_that_failed() {
        // The first-account page could not be opened: the stage ends, and the
        // path with it.
        let (panes, label) = pane_awaiting(FirstAccountStage::Sent);
        assert!(panes.resume_at(&label, "/invoices"));
        panes.set_first_account(&label, FirstAccountStage::None);
        assert_eq!(panes.take_resume(&label), None);

        // The account made: the stage ends in the guard, the path waits for
        // the session.
        let (panes, label) = pane_awaiting(FirstAccountStage::OnPage);
        assert!(panes.resume_at(&label, "/invoices"));
        assert_eq!(
            panes.navigation(&label, &origin_url("/")),
            PaneNavigation::AccountMade
        );
        assert!(!panes.first_account_awaited(&label));
        assert_eq!(panes.take_resume(&label).as_deref(), Some("/invoices"));
    }

    #[test]
    fn a_held_reload_then_a_first_account_page_that_cannot_open_leaves_nothing_awaited() {
        let (panes, label) = pane_awaiting(FirstAccountStage::Sent);
        assert!(panes.resume_at(&label, "/invoices"));
        // A live reload of the page the pane still holds: held, still Sent.
        assert_eq!(
            panes.navigation(&label, &origin_url("/")),
            PaneNavigation::Hold
        );
        assert_eq!(
            lock_map(&panes.panes)[&label].first_account,
            FirstAccountStage::Sent
        );
        // `open` then fails to send the pane to the first-account page: it
        // ends the stage (and lands on `/` with the refused line).
        panes.set_first_account(&label, FirstAccountStage::None);
        assert!(!panes.first_account_awaited(&label));
        assert_eq!(panes.take_resume(&label), None);
        // The pane goes where its origin lets it again, "Show me" included.
        assert_eq!(
            panes.navigation(&label, &origin_url("/")),
            PaneNavigation::Allow
        );
        assert!(!panes.resume_at(&label, "/invoices"));
    }

    #[test]
    fn the_time_limit_ends_only_the_opening_that_is_still_sent() {
        use FirstAccountStage::{None as Idle, OnPage, Sent};
        // Still sent by this opening: the limit ends it.
        assert!(first_account_wait_ends(Sent, 4, 4));
        // The page reached, the stage ended, or a later opening sent: never.
        assert!(!first_account_wait_ends(OnPage, 4, 4));
        assert!(!first_account_wait_ends(Idle, 4, 4));
        assert!(!first_account_wait_ends(Sent, 5, 4));
        // No opening is ever matched.
        assert!(!first_account_wait_ends(Sent, 0, 0));
        // The wait itself, pinned so that a change of it is deliberate.
        assert_eq!(FIRST_ACCOUNT_WAIT, Duration::from_secs(10));
    }

    #[test]
    fn a_first_account_page_never_reached_fails_like_any_that_cannot_open() {
        let (panes, label) = pane_awaiting(FirstAccountStage::None);
        let opening = panes.send_to_first_account(&label).unwrap();
        assert!(panes.resume_at(&label, "/invoices"));
        // The navigation was dropped: the guard never saw it, the limit ends
        // the stage and its path, and answers the port `/` loads on.
        assert_eq!(
            panes.end_unreached_first_account(&label, opening),
            Some(PORT)
        );
        assert!(!panes.first_account_awaited(&label));
        assert_eq!(panes.take_resume(&label), None);
        // Once only.
        assert_eq!(panes.end_unreached_first_account(&label, opening), None);
        // The pane goes where its origin lets it again.
        assert_eq!(
            panes.navigation(&label, &origin_url("/")),
            PaneNavigation::Allow
        );
    }

    #[test]
    fn an_earlier_openings_limit_never_touches_a_stage_that_moved_on() {
        // The page reached: the limit leaves the pane on it.
        let (panes, label) = pane_awaiting(FirstAccountStage::None);
        let opening = panes.send_to_first_account(&label).unwrap();
        assert_eq!(
            panes.navigation(&label, &url(&address())),
            PaneNavigation::Allow
        );
        assert_eq!(panes.end_unreached_first_account(&label, opening), None);
        assert_eq!(
            lock_map(&panes.panes)[&label].first_account,
            FirstAccountStage::OnPage
        );

        // The stage ended another way (the engine stopped, the opening failed).
        let (panes, label) = pane_awaiting(FirstAccountStage::None);
        let opening = panes.send_to_first_account(&label).unwrap();
        panes.set_first_account(&label, FirstAccountStage::None);
        assert_eq!(panes.end_unreached_first_account(&label, opening), None);

        // A later opening is sent: the earlier limit leaves it, its own ends it.
        let (panes, label) = pane_awaiting(FirstAccountStage::None);
        let first = panes.send_to_first_account(&label).unwrap();
        panes.set_first_account(&label, FirstAccountStage::None);
        let later = panes.send_to_first_account(&label).unwrap();
        assert_ne!(first, later);
        assert!(panes.resume_at(&label, "/invoices"));
        assert_eq!(panes.end_unreached_first_account(&label, first), None);
        assert!(panes.first_account_awaited(&label));
        assert_eq!(
            lock_map(&panes.panes)[&label].resume.as_deref(),
            Some("/invoices")
        );
        assert_eq!(panes.end_unreached_first_account(&label, later), Some(PORT));

        // The pane made again (its state replaced): its fresh state is
        // never matched by an opening handed out before.
        let (panes, label) = pane_awaiting(FirstAccountStage::None);
        let before = panes.send_to_first_account(&label).unwrap();
        lock_map(&panes.panes).get_mut(&label).unwrap().opening = 0;
        panes.set_first_account(&label, FirstAccountStage::Sent);
        assert_eq!(panes.end_unreached_first_account(&label, before), None);
        // An unknown pane: nothing.
        assert_eq!(
            panes.end_unreached_first_account("pane-other", before),
            None
        );
        assert_eq!(panes.send_to_first_account("pane-other"), None);
    }

    #[test]
    fn a_first_account_request_is_written_on_the_same_channel_and_answered_by_id() {
        let key = ChannelKey::from_bytes(&[5u8; 32]);
        let pending = std::sync::Arc::new(Pending::default());
        let for_engine = pending.clone();
        let key_for_engine = key.clone();
        let answer = request_first_account(&pending, &key, move |line| {
            let frame: serde_json::Value = serde_json::from_str(line.trim_end()).unwrap();
            assert_eq!(
                desktop_session::classify(
                    desktop_session::check_first_account_request,
                    &frame,
                    &key_for_engine
                ),
                "first_account_request"
            );
            let id = frame["id"].as_str().unwrap().to_string();
            let engine = for_engine.clone();
            std::thread::spawn(move || {
                engine.resolve(&id, SessionAnswer::FirstAccountRefused("has-owner".into()));
            });
            true
        });
        assert_eq!(
            answer,
            Some(SessionAnswer::FirstAccountRefused("has-owner".into()))
        );
        assert_eq!(request_first_account(&pending, &key, |_| false), None);
    }

    #[test]
    fn nothing_the_shell_keeps_across_launches_holds_a_pane_address() {
        // The settings file keeps apps by id and never an address of a pane.
        let settings = include_str!("settings.rs");
        let fields = settings
            .split("pub struct Settings {")
            .nth(1)
            .and_then(|rest| rest.split("\n}\n").next())
            .expect("the settings struct");
        assert!(
            fields.contains("open_apps"),
            "the struct was not found whole"
        );
        for word in ["Url", "url:", "pane"] {
            assert!(!fields.contains(word), "settings keep {word}");
        }
    }

    #[test]
    fn a_session_request_waits_for_its_answer_and_gives_up_without_one() {
        let key = ChannelKey::from_bytes(&[3u8; 32]);
        let pending = Pending::default();
        // The engine refuses to take the line: no answer, nothing left waiting.
        assert_eq!(request_session(&pending, &key, |_| false), None);

        // The engine answers on its stdout: the pump hands it over by id.
        let pending = std::sync::Arc::new(Pending::default());
        let for_engine = pending.clone();
        let key_for_engine = key.clone();
        let answer = request_session(&pending, &key, move |line| {
            let frame: serde_json::Value = serde_json::from_str(line.trim_end()).unwrap();
            assert_eq!(
                desktop_session::classify(desktop_session::check_request, &frame, &key_for_engine),
                "session_request"
            );
            let id = frame["id"].as_str().unwrap().to_string();
            let engine = for_engine.clone();
            std::thread::spawn(move || {
                engine.resolve(&id, SessionAnswer::Refused("no-sign-in".into()));
            });
            true
        });
        assert_eq!(answer, Some(SessionAnswer::Refused("no-sign-in".into())));
    }
}
