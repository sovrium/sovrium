// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Downloading a local model through the person's Ollama (DEC-1927, the
//! download row; DEC-1923 point 2; `US-DESKTOP-DOWNLOAD-MODEL`).
//!
//! # What may be downloaded
//!
//! Only a row of DEC-1923 ([`PULLABLE_MODELS`]), held equal to the panel's own
//! list (`desktop/src/editor/welcome/local-models.ts`) by a test. The panel
//! names a tag; anything else is refused before Ollama is asked.
//!
//! # The steps, as every panel sees them
//!
//! One event, [`PROGRESS_EVENT`], sent to every panel and to the settings
//! window, whoever started the download (never to an app pane):
//! `{ model, phase, completedBytes, totalBytes, code? }`, `phase` one of
//! `waiting-for-ollama`, `downloading`, `verifying`, `ready`, `failed`.
//!
//! * `waiting-for-ollama` (code `ollama-missing`): nothing answers as Ollama
//!   on this computer yet. The step opens Ollama's download page and the
//!   command keeps waiting, asking again every second, until Ollama answers
//!   (installed and started), the person cancels, or half an hour passes.
//! * `downloading`: Ollama's own pull, its layers summed.
//! * `verifying`: Ollama checks and writes what it fetched.
//! * `ready`: the choice is written (`ollama`, the loopback address) and
//!   handed to every open builder, exactly as `ai_choice_write` would.
//! * `failed`, with a code: `interrupted`, `cancelled`, `no-space`,
//!   `ollama-missing`, `endpoint-untrusted`. The command's error is the
//!   sentence of DEC-1927 in the interface's language.
//!
//! # Stopping and resuming
//!
//! Ollama's `/api/pull` keeps the layers it fetched and continues them on the
//! next pull of the same tag, so a cancel (`local_model_cancel`) or a cut
//! keeps what was fetched, and choosing the model again continues from there.
//! The one thing kept here is the tag of the download running
//! (`Settings::downloading_model`), cleared when it ends however it ends: a
//! download still running when Sovrium quit resumes by itself at the next
//! launch ([`resume_at_launch`], DEC-1955 point 5). Choosing a model whose
//! download already runs (resumed, or started in another window) follows that
//! download rather than starting a second one.
//!
//! # The server is the person's own
//!
//! The pull is sent only once the listener on Ollama's port is a process of
//! this user's and answers Ollama's version route (`machine::check_local_model`,
//! DEC-1921 point 5); a listener of another user's ends the download at once.
//! No business word goes in a pull, but the choice it ends with does.

use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime, Webview};

use crate::app_pane;
use crate::builders;
use crate::keys::{self, AiChoice};
use crate::machine::{self, Ownership};
use crate::words::{self, Say};

/// The models the guided install may download: DEC-1923's rows, by Ollama tag.
pub const PULLABLE_MODELS: [&str; 4] = [
    "ministral-3:3b",
    "ministral-3:8b",
    "ministral-3:14b",
    "qwen3.5:9b",
];

/// The event the calling panel receives for each step.
pub const PROGRESS_EVENT: &str = "local-model:progress";

/// How long the step waits for Ollama to be installed and started.
const WAIT_FOR_OLLAMA: Duration = Duration::from_secs(30 * 60);

/// How long a pull may go without a byte from Ollama before it counts as cut.
const IDLE_LIMIT: Duration = Duration::from_secs(120);

/// How often a `downloading` step is sent at most.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

/// The longest line of Ollama's answer read; a longer one is dropped.
const LINE_LIMIT_BYTES: usize = 64 * 1024;

/// A step of the download.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Phase {
    WaitingForOllama,
    Downloading,
    Verifying,
    Ready,
    Failed,
}

/// The payload of [`PROGRESS_EVENT`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub model: String,
    pub phase: Phase,
    pub completed_bytes: u64,
    pub total_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
}

/// Why a download ended without a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    OllamaMissing,
    Interrupted,
    Cancelled,
    NoSpace,
    EndpointUntrusted,
}

impl Failure {
    /// The event's `code`.
    pub fn code(self) -> &'static str {
        match self {
            Failure::OllamaMissing => "ollama-missing",
            Failure::Interrupted => "interrupted",
            Failure::Cancelled => "cancelled",
            Failure::NoSpace => "no-space",
            Failure::EndpointUntrusted => "endpoint-untrusted",
        }
    }

    /// The command's sentence (DEC-1927).
    pub fn words(self) -> Say {
        match self {
            Failure::OllamaMissing => Say::OllamaMissing,
            Failure::Interrupted | Failure::Cancelled => Say::DownloadStopped,
            Failure::NoSpace => Say::NoSpace,
            Failure::EndpointUntrusted => Say::LocalAiNotYours,
        }
    }
}

// ---------------------------------------------------------------------------
// Ollama's pull stream, pure and tested
// ---------------------------------------------------------------------------

/// What one line of Ollama's pull stream says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PullStep {
    Downloading {
        completed: u64,
        total: u64,
    },
    Verifying,
    Success,
    Failed(Failure),
    /// A line that changes nothing the panel shows.
    Nothing,
}

/// Ollama's error text, as a failure: a full disk, else a cut download.
pub fn failure_of_error(text: &str) -> Failure {
    let lower = text.to_ascii_lowercase();
    if [
        "no space left",
        "not enough space",
        "disk full",
        "insufficient storage",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
    {
        Failure::NoSpace
    } else {
        Failure::Interrupted
    }
}

/// The layers of one pull, summed into one figure (Ollama reports each layer
/// apart: `{"status":"pulling <digest>","digest","total","completed"}`).
#[derive(Debug, Default)]
pub struct PullTally {
    layers: Vec<(String, u64, u64)>,
}

impl PullTally {
    fn sums(&self) -> (u64, u64) {
        self.layers.iter().fold((0, 0), |(c, t), (_, lc, lt)| {
            (c.saturating_add(*lc), t.saturating_add(*lt))
        })
    }

    /// Read one line of the stream.
    pub fn apply(&mut self, line: &str) -> PullStep {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return PullStep::Nothing;
        };
        if let Some(error) = value.get("error") {
            return PullStep::Failed(failure_of_error(error.as_str().unwrap_or_default()));
        }
        let status = value["status"].as_str().unwrap_or_default();
        if status == "success" {
            return PullStep::Success;
        }
        if status.starts_with("verifying")
            || status.starts_with("writing")
            || status.starts_with("removing")
        {
            return PullStep::Verifying;
        }
        if !status.starts_with("pulling") {
            return PullStep::Nothing;
        }
        if let Some(digest) = value["digest"].as_str() {
            let total = value["total"].as_u64();
            let completed = value["completed"].as_u64();
            match self.layers.iter_mut().find(|(d, _, _)| d == digest) {
                Some((_, c, t)) => {
                    // Never backwards: a resumed layer starts from what it holds.
                    *c = (*c).max(completed.unwrap_or(*c));
                    *t = total.unwrap_or(*t);
                }
                None => self.layers.push((
                    digest.to_string(),
                    completed.unwrap_or(0),
                    total.unwrap_or(0),
                )),
            }
        }
        let (completed, total) = self.sums();
        PullStep::Downloading { completed, total }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Chunk {
    Size(Vec<u8>),
    Data(usize),
    DataEnd,
    Done,
}

/// The body of Ollama's HTTP answer, read as it arrives, cut into lines: the
/// head is skipped, a chunked body is decoded, and each newline-ended line is
/// handed back. A line longer than [`LINE_LIMIT_BYTES`] is dropped whole.
#[derive(Debug)]
pub struct AnswerLines {
    head: Vec<u8>,
    head_done: bool,
    chunked: bool,
    chunk: Chunk,
    line: Vec<u8>,
    overlong: bool,
}

impl Default for AnswerLines {
    fn default() -> Self {
        Self {
            head: Vec::new(),
            head_done: false,
            chunked: false,
            chunk: Chunk::Size(Vec::new()),
            line: Vec::new(),
            overlong: false,
        }
    }
}

impl AnswerLines {
    /// Feed bytes; answers the lines they completed.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<String> {
        let mut lines = Vec::new();
        for &byte in bytes {
            if !self.head_done {
                self.head.push(byte);
                if self.head.ends_with(b"\r\n\r\n") {
                    self.head_done = true;
                    let head = String::from_utf8_lossy(&self.head).to_ascii_lowercase();
                    self.chunked = head
                        .lines()
                        .any(|l| l.starts_with("transfer-encoding:") && l.contains("chunked"));
                    self.head.clear();
                } else if self.head.len() > LINE_LIMIT_BYTES {
                    // A head this long is no answer of Ollama's.
                    self.head.clear();
                }
                continue;
            }
            if !self.chunked {
                self.body_byte(byte, &mut lines);
                continue;
            }
            self.chunk = match std::mem::replace(&mut self.chunk, Chunk::Done) {
                Chunk::Size(mut size) => {
                    if byte == b'\n' {
                        let text = String::from_utf8_lossy(&size);
                        let hex = text.split(';').next().unwrap_or_default().trim();
                        match usize::from_str_radix(hex, 16) {
                            Ok(0) | Err(_) => Chunk::Done,
                            Ok(n) => Chunk::Data(n),
                        }
                    } else {
                        if size.len() < 32 {
                            size.push(byte);
                        }
                        Chunk::Size(size)
                    }
                }
                Chunk::Data(left) => {
                    self.body_byte(byte, &mut lines);
                    if left > 1 {
                        Chunk::Data(left - 1)
                    } else {
                        Chunk::DataEnd
                    }
                }
                Chunk::DataEnd => {
                    if byte == b'\n' {
                        Chunk::Size(Vec::new())
                    } else {
                        Chunk::DataEnd
                    }
                }
                Chunk::Done => Chunk::Done,
            };
        }
        lines
    }

    fn body_byte(&mut self, byte: u8, lines: &mut Vec<String>) {
        if byte == b'\n' {
            if !self.overlong {
                lines.push(String::from_utf8_lossy(&self.line).trim().to_string());
            }
            self.line.clear();
            self.overlong = false;
        } else if self.line.len() >= LINE_LIMIT_BYTES {
            self.overlong = true;
            self.line.clear();
        } else if !self.overlong {
            self.line.push(byte);
        }
    }
}

/// The request that starts (or resumes) a pull.
pub fn pull_request(addr: SocketAddr, model: &str) -> String {
    let body = serde_json::json!({ "model": model, "stream": true }).to_string();
    let host = match addr {
        SocketAddr::V4(v4) => format!("{}:{}", v4.ip(), v4.port()),
        SocketAddr::V6(v6) => format!("[{}]:{}", v6.ip(), v6.port()),
    };
    format!(
        "POST /api/pull HTTP/1.1\r\nHost: {host}\r\nUser-Agent: sovrium-desktop\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

// ---------------------------------------------------------------------------
// The running downloads
// ---------------------------------------------------------------------------

/// One running download: how to stop it, and how it ended.
#[derive(Default)]
pub struct PullSlot {
    cancelled: AtomicBool,
    stream: Mutex<Option<TcpStream>>,
    outcome: Mutex<Option<Result<(), Failure>>>,
    ended: Condvar,
}

impl PullSlot {
    /// The download ended: wake whoever follows it.
    fn finish(&self, outcome: Result<(), Failure>) {
        *self.outcome.lock().unwrap_or_else(|e| e.into_inner()) = Some(outcome);
        self.ended.notify_all();
    }

    /// Wait until the download ends, and answer how.
    fn wait(&self) -> Result<(), Failure> {
        let mut outcome = self.outcome.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(done) = *outcome {
                return done;
            }
            outcome = self.ended.wait(outcome).unwrap_or_else(|e| e.into_inner());
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(stream) = self.stream.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = stream.shutdown(Shutdown::Both);
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

/// The running downloads, by model tag.
#[derive(Default)]
pub struct Pulls(Mutex<HashMap<String, Arc<PullSlot>>>);

fn sleep_unless_cancelled(slot: &PullSlot, total: Duration) {
    let until = Instant::now() + total;
    while Instant::now() < until && !slot.is_cancelled() {
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Wait until a server of this user's answers as Ollama on its address.
fn wait_for_ollama(
    slot: &PullSlot,
    addr: SocketAddr,
    mut waiting: impl FnMut(),
) -> Result<(), Failure> {
    let started = Instant::now();
    let mut told = false;
    loop {
        if slot.is_cancelled() {
            return Err(Failure::Cancelled);
        }
        match machine::listener_ownership(addr) {
            Ownership::Other => return Err(Failure::EndpointUntrusted),
            Ownership::Mine if machine::ask_version(addr, Duration::from_secs(2)).is_some() => {
                return Ok(())
            }
            _ => {}
        }
        if !told {
            waiting();
            told = true;
        }
        if started.elapsed() > WAIT_FOR_OLLAMA {
            return Err(Failure::OllamaMissing);
        }
        sleep_unless_cancelled(slot, Duration::from_secs(1));
    }
}

/// Run one pull to its end, sending each step through `emit`.
fn pull(
    slot: &PullSlot,
    addr: SocketAddr,
    model: &str,
    mut emit: impl FnMut(Phase, u64, u64),
) -> Result<(u64, u64), (Failure, u64, u64)> {
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))
        .map_err(|_| (Failure::Interrupted, 0, 0))?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    if let Ok(clone) = stream.try_clone() {
        *slot.stream.lock().unwrap_or_else(|e| e.into_inner()) = Some(clone);
    }
    if slot.is_cancelled() {
        return Err((Failure::Cancelled, 0, 0));
    }
    stream
        .write_all(pull_request(addr, model).as_bytes())
        .map_err(|_| (Failure::Interrupted, 0, 0))?;

    let mut answer = AnswerLines::default();
    let mut tally = PullTally::default();
    let (mut completed, mut total) = (0u64, 0u64);
    let mut phase = Phase::Downloading;
    let mut last_sent: Option<Instant> = None;
    let mut idle_since = Instant::now();
    let mut buf = [0u8; 16 * 1024];
    emit(Phase::Downloading, 0, 0);
    loop {
        if slot.is_cancelled() {
            return Err((Failure::Cancelled, completed, total));
        }
        let read = match stream.read(&mut buf) {
            Ok(0) if slot.is_cancelled() => return Err((Failure::Cancelled, completed, total)),
            Ok(0) => return Err((Failure::Interrupted, completed, total)),
            Ok(n) => n,
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                if idle_since.elapsed() > IDLE_LIMIT {
                    return Err((Failure::Interrupted, completed, total));
                }
                continue;
            }
            Err(_) if slot.is_cancelled() => return Err((Failure::Cancelled, completed, total)),
            Err(_) => return Err((Failure::Interrupted, completed, total)),
        };
        idle_since = Instant::now();
        for line in answer.feed(&buf[..read]) {
            match tally.apply(&line) {
                PullStep::Downloading {
                    completed: c,
                    total: t,
                } => {
                    (completed, total) = (c, t);
                    let due = last_sent.is_none_or(|at| at.elapsed() >= PROGRESS_EVERY);
                    if phase != Phase::Downloading || due {
                        phase = Phase::Downloading;
                        last_sent = Some(Instant::now());
                        emit(phase, completed, total);
                    }
                }
                PullStep::Verifying if phase != Phase::Verifying => {
                    phase = Phase::Verifying;
                    emit(phase, total, total);
                }
                PullStep::Success => return Ok((total, total)),
                PullStep::Failed(failure) => return Err((failure, completed, total)),
                PullStep::Verifying | PullStep::Nothing => {}
            }
        }
    }
}

/// Keep the downloaded model as the AI choice and hand it to every builder.
fn keep_choice<R: Runtime>(app: &AppHandle<R>, model: &str) -> Result<(), Failure> {
    let choice = AiChoice {
        kind: "ollama".into(),
        model: model.to_string(),
        base_url: Some(machine::ollama_default()),
    };
    if !builders::endpoint_trusted(&choice) {
        return Err(Failure::EndpointUntrusted);
    }
    keys::write_choice(app, &*keys::secret_store(app), choice, None).map_err(|error| {
        log::warn!("the downloaded model could not be kept as the choice: {error}");
        Failure::Interrupted
    })?;
    builders::announce_choice(app);
    Ok(())
}

/// The labels a download step goes to: every webview but an app pane.
pub fn progress_targets(labels: impl IntoIterator<Item = String>) -> Vec<String> {
    labels
        .into_iter()
        .filter(|label| !app_pane::is_pane_label(label))
        .collect()
}

/// Send one download step to every panel and the settings window. Also the
/// own runtime's steps (`own_runtime.rs`): one event, whichever engine.
pub fn send_to_every_panel<R: Runtime>(app: &AppHandle<R>, progress: &Progress) {
    for label in progress_targets(app.webviews().into_keys()) {
        if let Err(error) = app.emit_to(label.as_str(), PROGRESS_EVENT, progress.clone()) {
            log::warn!("a download step did not reach a window: {error}");
        }
    }
}

/// The whole download, from waiting for Ollama to the kept choice.
fn run<R: Runtime>(app: &AppHandle<R>, model: &str, slot: &PullSlot) -> Result<(), Failure> {
    let send = |phase: Phase, completed: u64, total: u64, code: Option<&'static str>| {
        send_to_every_panel(
            app,
            &Progress {
                model: model.to_string(),
                phase,
                completed_bytes: completed,
                total_bytes: total,
                code,
            },
        );
    };
    let addr = machine::loopback_addr(&machine::ollama_default()).ok_or(Failure::OllamaMissing)?;
    let outcome = wait_for_ollama(slot, addr, || {
        send(
            Phase::WaitingForOllama,
            0,
            0,
            Some(Failure::OllamaMissing.code()),
        )
    })
    .map_err(|failure| (failure, 0, 0))
    .and_then(|()| pull(slot, addr, model, |phase, c, t| send(phase, c, t, None)))
    .and_then(|(c, t)| {
        keep_choice(app, model)
            .map(|()| (c, t))
            .map_err(|f| (f, c, t))
    });
    match outcome {
        Ok((completed, total)) => {
            send(Phase::Ready, completed, total, None);
            Ok(())
        }
        Err((failure, completed, total)) => {
            send(Phase::Failed, completed, total, Some(failure.code()));
            Err(failure)
        }
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Record (or clear) the download running, so a quit does not lose it.
fn remember_download<R: Runtime>(app: &AppHandle<R>, model: Option<&str>) {
    if let Err(error) = crate::settings::update(app, |s| {
        s.downloading_model = model.map(str::to_string);
    }) {
        log::warn!("the running download could not be remembered: {error}");
    }
}

/// The record once the download of `finished` ends: cleared only when it
/// still names that model, so the end of one download never drops the record
/// of another started since.
pub fn record_after(recorded: Option<String>, finished: &str) -> Option<String> {
    recorded.filter(|model| model != finished)
}

/// Clear the record of the download of `finished`, if it still names it.
fn forget_download<R: Runtime>(app: &AppHandle<R>, finished: &str) {
    if let Err(error) = crate::settings::update(app, |s| {
        s.downloading_model = record_after(s.downloading_model.take(), finished);
    }) {
        log::warn!("the running download could not be remembered: {error}");
    }
}

/// The download of `model`: the one already running, or a new one started on
/// a thread of its own. Answers its slot.
fn start<R: Runtime>(app: &AppHandle<R>, model: &str) -> Arc<PullSlot> {
    let slot = {
        let pulls = app.state::<Pulls>();
        let mut running = pulls.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(slot) = running.get(model) {
            return slot.clone();
        }
        let slot = Arc::new(PullSlot::default());
        running.insert(model.to_string(), slot.clone());
        slot
    };
    remember_download(app, Some(model));
    let (handle, tag, running) = (app.clone(), model.to_string(), slot.clone());
    std::thread::spawn(move || {
        let outcome = run(&handle, &tag, &running);
        handle
            .state::<Pulls>()
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&tag);
        forget_download(&handle, &tag);
        running.finish(outcome);
    });
    slot
}

/// The download to resume at launch: the one running when Sovrium quit, when
/// it names a model the guided install still proposes.
pub fn download_to_resume(recorded: Option<&str>) -> Option<&str> {
    recorded.filter(|model| PULLABLE_MODELS.contains(model))
}

/// At launch: a download running when Sovrium quit starts again by itself,
/// and every window draws its steps (DEC-1955 point 5,
/// `APP-DESKTOP-DOWNLOAD-MODEL-012`). A record naming a model no longer
/// proposed is dropped.
pub fn resume_at_launch<R: Runtime>(app: &AppHandle<R>) {
    // No AI on this computer where a listener's owner cannot be named (DEC-1971).
    if !machine::LOCAL_AI {
        return;
    }
    let recorded = crate::settings::load(app).downloading_model;
    match download_to_resume(recorded.as_deref()) {
        Some(model) => {
            log::info!("a model download running at quit resumes");
            start(app, model);
        }
        None if recorded.is_some() => remember_download(app, None),
        None => {}
    }
}

/// Download a model of DEC-1923 through the person's Ollama, then keep it as
/// the AI choice. Answers when the model is ready; each step reaches every
/// panel as [`PROGRESS_EVENT`]. A model whose download already runs is
/// followed, not started twice.
#[tauri::command]
pub async fn local_model_pull<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    model: String,
) -> Result<(), String> {
    if app_pane::is_pane_label(webview.label()) {
        return Err("not available here".into());
    }
    if !machine::LOCAL_AI {
        return Err(words::say(&app, Say::LocalAiNotOnThisSystem));
    }
    if !PULLABLE_MODELS.contains(&model.as_str()) {
        return Err(words::say(&app, Say::ModelNotOffered));
    }
    let slot = start(&app, &model);
    let outcome = tauri::async_runtime::spawn_blocking(move || slot.wait())
        .await
        .unwrap_or(Err(Failure::Interrupted));
    outcome.map_err(|failure| words::say(&app, failure.words()))
}

/// Stop a download. What was fetched stays; choosing the model again
/// continues from there.
#[tauri::command]
pub fn local_model_cancel<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    model: String,
) -> Result<(), String> {
    if app_pane::is_pane_label(webview.label()) {
        return Err("not available here".into());
    }
    let slot = app
        .state::<Pulls>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&model)
        .cloned();
    if let Some(slot) = slot {
        slot.cancel();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pullable_models_are_the_panel_s_rows() {
        let panel = include_str!("../../src/editor/welcome/local-models.ts");
        let tags: Vec<&str> = panel
            .split("tag: '")
            .skip(1)
            .filter_map(|rest| rest.split('\'').next())
            .collect();
        assert_eq!(tags.len(), PULLABLE_MODELS.len(), "{tags:?}");
        for tag in tags {
            assert!(PULLABLE_MODELS.contains(&tag), "{tag} is not pullable");
        }
    }

    #[test]
    fn a_pull_s_layers_are_summed_and_never_go_backwards() {
        let mut tally = PullTally::default();
        assert_eq!(
            tally.apply(r#"{"status":"pulling manifest"}"#),
            PullStep::Downloading {
                completed: 0,
                total: 0
            }
        );
        assert_eq!(
            tally.apply(
                r#"{"status":"pulling aaa","digest":"sha256:aaa","total":1000,"completed":100}"#
            ),
            PullStep::Downloading {
                completed: 100,
                total: 1000
            }
        );
        assert_eq!(
            tally.apply(r#"{"status":"pulling bbb","digest":"sha256:bbb","total":50}"#),
            PullStep::Downloading {
                completed: 100,
                total: 1050
            }
        );
        // A stale report for a layer never moves it backwards.
        assert_eq!(
            tally.apply(
                r#"{"status":"pulling aaa","digest":"sha256:aaa","total":1000,"completed":40}"#
            ),
            PullStep::Downloading {
                completed: 100,
                total: 1050
            }
        );
        assert_eq!(
            tally.apply(
                r#"{"status":"pulling bbb","digest":"sha256:bbb","total":50,"completed":50}"#
            ),
            PullStep::Downloading {
                completed: 150,
                total: 1050
            }
        );
    }

    #[test]
    fn the_end_of_a_pull_is_read_as_its_phase() {
        let mut tally = PullTally::default();
        assert_eq!(
            tally.apply(r#"{"status":"verifying sha256 digest"}"#),
            PullStep::Verifying
        );
        assert_eq!(
            tally.apply(r#"{"status":"writing manifest"}"#),
            PullStep::Verifying
        );
        assert_eq!(
            tally.apply(r#"{"status":"removing any unused layers"}"#),
            PullStep::Verifying
        );
        assert_eq!(tally.apply(r#"{"status":"success"}"#), PullStep::Success);
        assert_eq!(tally.apply("not json"), PullStep::Nothing);
        assert_eq!(tally.apply(r#"{"status":"thinking"}"#), PullStep::Nothing);
    }

    #[test]
    fn ollama_s_errors_become_a_full_disk_or_a_cut_download() {
        let mut tally = PullTally::default();
        assert_eq!(
            tally.apply(r#"{"error":"write /x: no space left on device"}"#),
            PullStep::Failed(Failure::NoSpace)
        );
        assert_eq!(
            tally.apply(r#"{"error":"pull model manifest: file does not exist"}"#),
            PullStep::Failed(Failure::Interrupted)
        );
        assert_eq!(
            tally.apply(r#"{"error":5}"#),
            PullStep::Failed(Failure::Interrupted)
        );
    }

    #[test]
    fn each_failure_has_its_code_and_dec_1927_s_sentence() {
        let expect = [
            (
                Failure::OllamaMissing,
                "ollama-missing",
                "Ollama is not on this computer yet.",
            ),
            (
                Failure::Interrupted,
                "interrupted",
                "The download stopped. It will pick up where it left off.",
            ),
            (
                Failure::Cancelled,
                "cancelled",
                "The download stopped. It will pick up where it left off.",
            ),
            (
                Failure::NoSpace,
                "no-space",
                "There is not enough space on this computer.",
            ),
        ];
        for (failure, code, sentence) in expect {
            assert_eq!(failure.code(), code);
            assert_eq!(words::text(failure.words(), "en"), sentence);
        }
        assert_eq!(Failure::EndpointUntrusted.code(), "endpoint-untrusted");
    }

    #[test]
    fn a_chunked_answer_is_cut_into_its_lines_whatever_the_reads() {
        let answer = b"HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\n\r\n\
1e\r\n{\"status\":\"pulling manifest\"}\n\r\n\
15\r\n{\"status\":\"success\"}\n\r\n\
0\r\n\r\n";
        // Whole, then one byte at a time: the same lines.
        let mut whole = AnswerLines::default();
        let lines = whole.feed(answer);
        assert_eq!(
            lines,
            vec![
                r#"{"status":"pulling manifest"}"#.to_string(),
                r#"{"status":"success"}"#.to_string()
            ]
        );
        let mut bytewise = AnswerLines::default();
        let mut got = Vec::new();
        for byte in answer {
            got.extend(bytewise.feed(std::slice::from_ref(byte)));
        }
        assert_eq!(got, lines);
    }

    #[test]
    fn a_chunk_may_split_a_line_and_a_line_may_span_chunks() {
        let answer = b"HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n\
5\r\n{\"sta\r\n\
11\r\ntus\":\"success\"}\n{\r\n\
3\r\n}\n\n\r\n\
0\r\n\r\n";
        let mut lines = AnswerLines::default();
        assert_eq!(
            lines.feed(answer),
            vec![
                r#"{"status":"success"}"#.to_string(),
                "{}".to_string(),
                String::new()
            ]
        );
    }

    #[test]
    fn a_plain_answer_is_read_to_its_end() {
        let answer = b"HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\n\r\n{\"error\":\"model not found\"}\n";
        let mut lines = AnswerLines::default();
        let got = lines.feed(answer);
        assert_eq!(got, vec![r#"{"error":"model not found"}"#.to_string()]);
        assert_eq!(
            PullTally::default().apply(&got[0]),
            PullStep::Failed(Failure::Interrupted)
        );
    }

    #[test]
    fn an_overlong_line_is_dropped_whole() {
        let mut lines = AnswerLines::default();
        let mut answer = b"HTTP/1.1 200 OK\r\n\r\n".to_vec();
        answer.extend(std::iter::repeat_n(b'x', LINE_LIMIT_BYTES + 10));
        answer.extend(b"\n{\"status\":\"success\"}\n");
        assert_eq!(
            lines.feed(&answer),
            vec![r#"{"status":"success"}"#.to_string()]
        );
    }

    #[test]
    fn the_pull_request_names_only_the_model() {
        let addr: SocketAddr = "127.0.0.1:11434".parse().unwrap();
        let request = pull_request(addr, "ministral-3:8b");
        assert!(request.starts_with("POST /api/pull HTTP/1.1\r\nHost: 127.0.0.1:11434\r\n"));
        let body = request.split("\r\n\r\n").nth(1).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(body).unwrap(),
            serde_json::json!({"model": "ministral-3:8b", "stream": true})
        );
        assert!(request.contains(&format!("Content-Length: {}\r\n", body.len())));
    }

    #[test]
    fn the_progress_event_serialises_as_dec_1927_names_it() {
        let progress = Progress {
            model: "ministral-3:8b".into(),
            phase: Phase::WaitingForOllama,
            completed_bytes: 0,
            total_bytes: 0,
            code: Some("ollama-missing"),
        };
        assert_eq!(
            serde_json::to_value(&progress).unwrap(),
            serde_json::json!({
                "model": "ministral-3:8b", "phase": "waiting-for-ollama",
                "completedBytes": 0, "totalBytes": 0, "code": "ollama-missing"
            })
        );
        let ready = Progress {
            phase: Phase::Ready,
            code: None,
            ..progress
        };
        let json = serde_json::to_value(&ready).unwrap();
        assert_eq!(json["phase"], "ready");
        assert!(json.get("code").is_none());
        for (phase, name) in [
            (Phase::Downloading, "downloading"),
            (Phase::Verifying, "verifying"),
            (Phase::Failed, "failed"),
        ] {
            assert_eq!(serde_json::to_value(phase).unwrap(), name);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_pull_against_a_stand_in_server_reads_to_success_without_ollama() {
        // A one-shot server of this test's own on a free port stands in for
        // Ollama: nothing is downloaded from anywhere.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = socket.read(&mut buf).unwrap();
            let request = String::from_utf8_lossy(&buf[..n]).to_string();
            let body = "{\"status\":\"pulling manifest\"}\n{\"status\":\"pulling a\",\"digest\":\"a\",\"total\":10,\"completed\":10}\n{\"status\":\"verifying sha256 digest\"}\n{\"status\":\"success\"}\n";
            let _ = socket.write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            );
            request
        });
        let slot = PullSlot::default();
        let mut phases = Vec::new();
        let outcome = pull(&slot, addr, "ministral-3:3b", |phase, c, t| {
            phases.push((phase, c, t))
        });
        let request = server.join().unwrap();
        assert_eq!(outcome, Ok((10, 10)));
        assert!(request.contains("\"model\":\"ministral-3:3b\""));
        assert_eq!(phases.first(), Some(&(Phase::Downloading, 0, 0)));
        assert!(phases.contains(&(Phase::Verifying, 10, 10)));
    }

    #[cfg(unix)]
    #[test]
    fn a_cancelled_pull_stops_and_says_so() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let _ = socket.read(&mut buf);
            let _ = socket.write_all(b"HTTP/1.1 200 OK\r\n\r\n{\"status\":\"pulling manifest\"}\n");
            // Hold the connection open, as a slow download would.
            let _ = socket.read(&mut buf);
        });
        let slot = Arc::new(PullSlot::default());
        let canceller = {
            let slot = slot.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                slot.cancel();
            })
        };
        let outcome = pull(&slot, addr, "ministral-3:3b", |_, _, _| {});
        canceller.join().unwrap();
        server.join().unwrap();
        assert!(
            matches!(outcome, Err((Failure::Cancelled, _, _))),
            "{outcome:?}"
        );
    }

    #[test]
    fn a_download_step_reaches_every_window_but_an_app_pane() {
        let labels = ["main", "pane-main", "app-2", "pane-app-2", "settings"]
            .map(String::from)
            .to_vec();
        assert_eq!(progress_targets(labels), ["main", "app-2", "settings"]);
    }

    #[test]
    fn only_a_proposed_model_s_download_resumes_at_launch() {
        assert_eq!(
            download_to_resume(Some("ministral-3:8b")),
            Some("ministral-3:8b")
        );
        assert_eq!(download_to_resume(Some("llama-evil:70b")), None);
        assert_eq!(download_to_resume(Some("")), None);
        assert_eq!(download_to_resume(None), None);
    }

    #[test]
    fn the_end_of_a_download_clears_only_its_own_record() {
        assert_eq!(
            record_after(Some("ministral-3:8b".into()), "ministral-3:8b"),
            None
        );
        // Another download was started since: its record stays.
        assert_eq!(
            record_after(Some("ministral-3:14b".into()), "ministral-3:8b"),
            Some("ministral-3:14b".into())
        );
        assert_eq!(record_after(None, "ministral-3:8b"), None);
    }

    #[test]
    fn whoever_follows_a_download_learns_how_it_ended() {
        let slot = Arc::new(PullSlot::default());
        let follower = {
            let slot = slot.clone();
            std::thread::spawn(move || slot.wait())
        };
        let second = {
            let slot = slot.clone();
            std::thread::spawn(move || slot.wait())
        };
        slot.finish(Err(Failure::Cancelled));
        assert_eq!(follower.join().unwrap(), Err(Failure::Cancelled));
        assert_eq!(second.join().unwrap(), Err(Failure::Cancelled));
        // A follower arriving after the end learns it at once.
        assert_eq!(slot.wait(), Err(Failure::Cancelled));
    }

    #[test]
    fn a_cancelled_wait_for_ollama_ends_at_once() {
        let slot = PullSlot::default();
        slot.cancel();
        // A port nothing listens on: without the cancel this would wait.
        let addr: SocketAddr = "127.0.0.1:9".parse().unwrap();
        assert_eq!(wait_for_ollama(&slot, addr, || {}), Err(Failure::Cancelled));
    }
}
