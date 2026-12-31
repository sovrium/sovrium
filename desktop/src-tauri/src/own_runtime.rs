// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Sovrium's own model runtime, the second way a local model is obtained
//! beside the person's Ollama (ADR-092 D6, ADR-166). The person needs no
//! Ollama: the shell downloads a
//! signed `llama-server` and a model on first use, checks both, and runs the
//! runtime as its own child while it is the chosen AI.
//!
//! # The parts
//!
//! | Module                     | Owns                                                  |
//! | -------------------------- | ----------------------------------------------------- |
//! | [`own_runtime_catalogue`]  | The shipped catalogue, its rules, the signature check |
//! | [`own_runtime_fetch`]      | One bounded, resumable, sha256-checked download       |
//! | [`own_runtime_install`]    | The folder, the atomic installs, the receipt          |
//! | [`own_runtime_process`]    | Starting and stopping `llama-server` on loopback      |
//! | this module                | The install and the runtime's life, and the commands  |
//!
//! # What the screens see: the guided download's own steps
//!
//! An install sends [`local_models::PROGRESS_EVENT`], the event the guided
//! Ollama download sends, with the same model tag and the same phases
//! (`downloading`, `verifying`, `ready`, `failed`), so the model step draws
//! it with the frames it already has. It never sends `waiting-for-ollama`.
//! Its failure codes are that download's (`interrupted`, `cancelled`,
//! `no-space`)
//! plus `damaged` (a download that did not match the catalogue, deleted) and
//! `not-offered` (no signed build for this computer).
//!
//! A start sends [`STATE_EVENT`] to the same windows: `starting`, then
//! `running` (once the builders hold the frame) or `failed` with the
//! failure's code (`not-started`, `not-offered`, `cancelled`), for the
//! catalogue model id. A runtime that ends on its own once running sends
//! `failed` with `exited` (see "Its life"). It carries no path, address or key. Keeping the
//! installed model as the choice sends [`builders::CHOICE_EVENT`], as every
//! write of the kept choice does.
//!
//! # One order for the kept choice
//!
//! A finished start hands its frame to the builders under the lock every
//! write of the kept choice announces under ([`builders::hand_over_start`]):
//! it re-reads, in that order, that the start is still wanted and that the
//! kept choice is still this model, and only then sends the frame and
//! `running`. So the last frame the builders hold is always the kept choice's.
//!
//! # What the builder sees: an OpenAI-compatible server on loopback
//!
//! The choice is kept as kind [`OWN_RUNTIME_KIND`] with the catalogue's model
//! id and no address. When a `provider` frame is written and the runtime
//! runs, the frame is the existing `openai-compatible` one: the loopback
//! address of this start and its key ([`provider_for`]). When it does not
//! run, the builders hold no AI (`provider: null`) and it is started on a
//! thread of its own, which hands it to every builder once it listens: the frame path is taken by
//! window commands, and a start (a model loaded, a file hashed) is too slow
//! for one. No new frame, no new kind on the wire: the builder reaches the
//! model through the path it already checks (the listener's owner first,
//! then the model list, DEC-1921 point 5).
//!
//! # Its life
//!
//! Started at launch when it is the kept choice ([`warm_start`]), or on
//! demand (the first frame that needs it), stopped when the person
//! chooses another AI, and stopped with the app ([`stop_all`], from
//! `RunEvent::Exit`). Once Sovrium quits, nothing starts it again.
//!
//! A thread waits on each child it keeps ([`process::wait_ended`], blocked,
//! never polling). When the child ends on its own (a crash, a kill from
//! outside), the shell withdraws it, announces the kept choice again in its
//! order so every builder holds no AI, and sends `failed` with `exited`
//! ([`after_exit_to`]). It does not start it again by itself: the next frame
//! answers no AI until the person keeps the choice again. A stop the
//! shell asked for (another AI kept, a withdraw, the quit) moved the
//! generation first, so the thread finds it no longer wanted and says nothing.
//! A start that finds the kept child ended before the thread said so takes
//! its end in the same way, once, and starts nothing; the thread's word then
//! finds the generation moved.
//!
//! Each keep has a serial number of its own, and the thread's word names it,
//! never the pid alone: once a stopped child is reaped its pid is free, and a
//! newer child may be given the same one (a model switch keeps the newer
//! child in the same generation). The word of the stopped child then names a
//! serial the newer child does not hold, so it withdraws, latches and reports
//! nothing.
//!
//! # Where it is offered
//!
//! Only where a listener's owner can be named ([`machine::LOCAL_AI`], macOS
//! and Linux; DEC-1971). Elsewhere (Windows today) the status answers not
//! offered (`unchecked-system`), nothing is installed or started, and no
//! frame of it is handed to a builder.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, Runtime, Webview};

use crate::app_pane;
use crate::builders;
use crate::keys::{self, AiChoice};
use crate::local_models::{self, Phase, Progress};
use crate::machine;
use crate::own_runtime_catalogue::{self as catalogue, Build, Catalogue, Model, Offer};
use crate::own_runtime_fetch::{self as fetch, FetchFailure, Wanted};
use crate::own_runtime_install::{self as install, Layout};
use crate::own_runtime_process::{self as process, Launch, RuntimeChild, StartFailure};
use crate::words::{self, Say};

/// The kind a choice of the own runtime is kept as. Never on the wire: the
/// builder is handed an `openai-compatible` provider instead.
pub const OWN_RUNTIME_KIND: &str = "sovrium-local";

/// How much room an unpacked runtime takes, as a multiple of its archive.
const UNPACKED_FACTOR: u64 = 4;

/// Why an install or a start ended without a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// No signed build of the runtime for this computer, or not a catalogue model.
    NotOffered,
    Interrupted,
    Cancelled,
    NoSpace,
    /// A download did not match the catalogue (sha256, size or signature): deleted.
    Damaged,
    /// The runtime would not start, or what answered is not this user's.
    NotStarted,
    /// Sovrium is quitting.
    Closing,
    /// The runtime, once running, ended on its own (a crash, a kill from
    /// outside): withdrawn, and not started again by itself.
    Exited,
}

impl Failure {
    /// The progress event's `code`.
    pub fn code(self) -> &'static str {
        match self {
            Failure::NotOffered => "not-offered",
            Failure::Interrupted => "interrupted",
            Failure::Cancelled => "cancelled",
            Failure::NoSpace => "no-space",
            Failure::Damaged => "damaged",
            Failure::NotStarted => "not-started",
            Failure::Closing => "cancelled",
            Failure::Exited => "exited",
        }
    }

    /// The command's sentence: the guided download's, plus one of its own for
    /// a download that arrived damaged and for a runtime that did not start.
    pub fn words(self) -> Say {
        match self {
            Failure::NotOffered => Say::ModelNotOffered,
            Failure::NoSpace => Say::NoSpace,
            Failure::Damaged => Say::DownloadDamaged,
            Failure::NotStarted => Say::AiNotStarted,
            Failure::Exited => Say::AiStopped,
            Failure::Interrupted | Failure::Cancelled | Failure::Closing => Say::DownloadStopped,
        }
    }
}

impl From<FetchFailure> for Failure {
    fn from(failure: FetchFailure) -> Self {
        match failure {
            FetchFailure::Interrupted => Failure::Interrupted,
            FetchFailure::NoSpace => Failure::NoSpace,
            FetchFailure::Damaged => Failure::Damaged,
        }
    }
}

fn unpack_failure(error: &std::io::Error) -> Failure {
    if error.kind() == std::io::ErrorKind::StorageFull {
        Failure::NoSpace
    } else {
        Failure::Damaged
    }
}

/// What an install or a start works from: the catalogue, this computer, the
/// folder, and whether `http` on loopback is allowed (in tests only).
#[derive(Debug, Clone, Copy)]
pub struct Context<'a> {
    pub catalogue: &'a Catalogue,
    pub target: Option<&'a str>,
    pub layout: &'a Layout,
    pub https_only: bool,
}

impl<'a> Context<'a> {
    /// The signed build for this computer, or `NotOffered`.
    pub fn offered_build(&self) -> Result<&'a Build, Failure> {
        if self.catalogue.offer(self.target) != Offer::Offered {
            return Err(Failure::NotOffered);
        }
        self.target
            .and_then(|t| self.catalogue.build_for(t))
            .ok_or(Failure::NotOffered)
    }

    pub fn model(&self, id: &str) -> Result<&'a Model, Failure> {
        self.catalogue.model(id).ok_or(Failure::NotOffered)
    }

    fn runtime_dir(&self, build: &Build) -> PathBuf {
        self.layout
            .runtime_dir(&self.catalogue.runtime.version, build)
    }

    /// Whether the runtime is installed and still what was checked.
    pub fn runtime_installed(&self, build: &Build) -> bool {
        install::verify_runtime(&self.runtime_dir(build), &build.sha256).is_ok()
    }

    /// Whether a model file is in place at its size. Only a status: the
    /// install hashes a file in place before keeping it, and the runtime is
    /// never handed one it has not hashed in this session.
    pub fn model_installed(&self, model: &Model) -> bool {
        std::fs::metadata(self.layout.model_path(model))
            .is_ok_and(|meta| meta.is_file() && meta.len() == model.size)
    }
}

// ---------------------------------------------------------------------------
// The install
// ---------------------------------------------------------------------------

/// Set on drop: tells a hash on a blocking thread to give up once the task
/// that waits for it is gone (a cancel or the quit aborts that task).
pub(crate) struct GiveUpOnDrop(Arc<AtomicBool>);

impl Drop for GiveUpOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

/// Hash `path` on a blocking thread, polled between pieces like the
/// supervisor's hash: it gives up as soon as the returned guard is dropped,
/// or Sovrium quits.
pub(crate) fn hash_in_background(
    path: PathBuf,
) -> (
    tauri::async_runtime::JoinHandle<Result<String, HashStop>>,
    GiveUpOnDrop,
) {
    let give_up = Arc::new(AtomicBool::new(false));
    let polled = give_up.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        hash_unless(&path, &|| {
            polled.load(Ordering::SeqCst) || crate::sidecar::quitting()
        })
    });
    (task, GiveUpOnDrop(give_up))
}

/// Whether the model file in place is the catalogue's, by its sha256. Only a
/// hash that read the whole file and found other bytes removes it: a hash
/// that stopped (a read error, a cancel, the quit) leaves the file as it is
/// and ends the install, so it is hashed again on the next one. The hash runs
/// off the install's task and ends with it, so a cancel cuts it.
async fn model_in_place(ctx: Context<'_>, model: &Model) -> Result<bool, Failure> {
    if !ctx.model_installed(model) {
        return Ok(false);
    }
    let path = ctx.layout.model_path(model);
    let (task, _give_up) = hash_in_background(path.clone());
    match task.await {
        Ok(Ok(sha)) if sha == model.sha256 => Ok(true),
        Ok(Ok(_)) => {
            log::warn!("the model in place is not the catalogue's; it is downloaded again");
            let _ = std::fs::remove_file(&path);
            Ok(false)
        }
        _ if crate::sidecar::quitting() => Err(Failure::Closing),
        Ok(Err(HashStop::GaveUp)) => Err(Failure::Cancelled),
        Ok(Err(HashStop::Unreadable)) | Err(_) => {
            log::warn!("the model in place could not be read to the end; it is kept as it is");
            Err(Failure::Interrupted)
        }
    }
}

/// The bytes a download already holds in its `.part`.
fn held(layout: &Layout, sha256: &str) -> u64 {
    std::fs::metadata(layout.part(sha256))
        .map(|m| m.len())
        .unwrap_or(0)
}

/// The nearest folder that exists at or above `path`, for the free-space check.
fn existing_ancestor(path: &Path) -> PathBuf {
    path.ancestors()
        .find(|p| p.exists())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// Download, check and install whatever of the runtime and `model_id` is
/// missing. `emit` is told each step with the bytes held and to hold, summed
/// over both downloads.
pub async fn install_model(
    ctx: Context<'_>,
    model_id: &str,
    emit: &mut (dyn FnMut(Phase, u64, u64) + Send),
) -> Result<(), Failure> {
    let model = ctx.model(model_id)?;
    let build = ctx.offered_build()?;
    let key = ctx
        .catalogue
        .signing_key
        .as_deref()
        .ok_or(Failure::NotOffered)?;
    let signature = build.signature.as_deref().ok_or(Failure::NotOffered)?;

    let need_runtime = !ctx.runtime_installed(build);
    // A model already in place is hashed now: one at the right size is not
    // trusted for being there. One that does not match is removed and
    // downloaded again.
    let need_model = !model_in_place(ctx, model).await?;
    let runtime_bytes = if need_runtime { build.size } else { 0 };
    let model_bytes = if need_model { model.size } else { 0 };
    let total = runtime_bytes + model_bytes;

    // Room for what is still to come, and for the runtime unpacked.
    let to_fetch = runtime_bytes.saturating_sub(held(ctx.layout, &build.sha256))
        + model_bytes.saturating_sub(held(ctx.layout, &model.sha256));
    let room = to_fetch
        + if need_runtime {
            build.size * UNPACKED_FACTOR
        } else {
            0
        };
    if room > 0 && machine::free_disk(&existing_ancestor(&ctx.layout.root)) < room {
        return Err(Failure::NoSpace);
    }

    let client = fetch::client(ctx.https_only).map_err(|error| {
        log::warn!("{error}");
        Failure::Interrupted
    })?;
    emit(Phase::Downloading, 0, total);

    if need_runtime {
        let part = ctx.layout.part(&build.sha256);
        let wanted = Wanted {
            url: &build.url,
            size: build.size,
            sha256: &build.sha256,
        };
        fetch::fetch(&client, wanted, &part, |held| {
            emit(Phase::Downloading, held, total)
        })
        .await?;
        emit(Phase::Verifying, runtime_bytes, total);
        // The signature, over the bytes whose sha256 just matched, before
        // the archive is opened.
        let bytes = std::fs::read(&part).map_err(|_| Failure::Interrupted)?;
        if let Err(error) = catalogue::verify_signature(key, signature, &bytes) {
            log::warn!("the own runtime's archive is refused: {error}");
            let _ = std::fs::remove_file(&part);
            return Err(Failure::Damaged);
        }
        drop(bytes);
        install::install_runtime(&part, build.archive, &build.sha256, &ctx.runtime_dir(build))
            .map_err(|error| {
                log::warn!("the own runtime could not be unpacked: {error}");
                let _ = std::fs::remove_file(&part);
                unpack_failure(&error)
            })?;
    }

    if need_model {
        let part = ctx.layout.part(&model.sha256);
        let wanted = Wanted {
            url: &model.url,
            size: model.size,
            sha256: &model.sha256,
        };
        fetch::fetch(&client, wanted, &part, |held| {
            emit(Phase::Downloading, runtime_bytes + held, total)
        })
        .await?;
        emit(Phase::Verifying, total, total);
        install::install_model(&part, &ctx.layout.model_path(model))
            .map_err(|error| unpack_failure(&error))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// The running runtime
// ---------------------------------------------------------------------------

/// Where the builder reaches the running runtime, and with which key.
#[derive(Clone, PartialEq, Eq)]
pub struct Endpoint {
    pub base_url: String,
    pub key: String,
    pub model_id: String,
}

impl std::fmt::Debug for Endpoint {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Endpoint")
            .field("base_url", &self.base_url)
            .field("model_id", &self.model_id)
            .finish_non_exhaustive()
    }
}

/// The `provider` frame's fields for a running runtime: the existing
/// `openai-compatible` shape, on loopback, with this start's key.
pub fn provider_fields(endpoint: &Endpoint) -> Map<String, Value> {
    let mut provider = Map::new();
    provider.insert("kind".into(), Value::from("openai-compatible"));
    provider.insert("model".into(), Value::from(endpoint.model_id.as_str()));
    provider.insert("baseUrl".into(), Value::from(endpoint.base_url.as_str()));
    provider.insert("apiKey".into(), Value::from(endpoint.key.as_str()));
    let mut fields = Map::new();
    fields.insert("provider".into(), Value::Object(provider));
    fields
}

struct Running {
    child: RuntimeChild,
    endpoint: Endpoint,
    /// The generation it was kept in, as its watcher was told.
    wanted: u64,
    /// This keep's own number, as its watcher was told: never given twice,
    /// so a word about a child that is gone never names a newer one, even
    /// one that was given the same pid.
    serial: u64,
}

/// A model file as last seen: its path, size and change time.
type FileStamp = (PathBuf, u64, std::time::SystemTime);

/// The runtime's state: at most one running, and closed once Sovrium quits.
///
/// Two locks, never held together for long: `starting` serialises the slow
/// part of a start (the checks, the spawn, the wait), and `running` is held
/// only to read or swap the running child. A quit (`close`) takes only
/// `running`, so it never waits on a start: the start sees `closed` and ends
/// itself. A stop (`stop`, another AI chosen) works the same way through
/// `wanted`: it moves the generation, and a start begun under an earlier one
/// stops its own child instead of keeping it.
#[derive(Default)]
pub struct Supervisor {
    closed: AtomicBool,
    /// The generation a start must still be in to keep its child: moved by
    /// every [`Supervisor::stop`], read under `running` before a child is kept.
    wanted: AtomicU64,
    /// A start is under way on a thread of its own ([`provider_for`]).
    starting: AtomicBool,
    start_lock: Mutex<()>,
    running: Mutex<Option<Running>>,
    /// Model files hashed in this session and found to be the catalogue's.
    checked: Mutex<Vec<FileStamp>>,
    /// Model files hashed in this session and found NOT to be: not hashed
    /// again until one of path, size or change time moves.
    refused: Mutex<Vec<FileStamp>>,
    /// The serial number the last kept child was given ([`Running::serial`]).
    serials: AtomicU64,
    /// Told the child's serial number and generation once a kept child ended
    /// (on its own or stopped): see [`Supervisor::on_exit`].
    exit_hook: Mutex<Option<ExitHook>>,
    /// The model whose runtime ended on its own: not started again by a
    /// frame until the person keeps a choice again ([`Supervisor::forget_exit`]).
    exited: Mutex<Option<String>>,
}

/// What a kept child's end is told: its keep's serial number and the
/// generation it was kept in.
type ExitHook = Arc<dyn Fn(u64, u64) + Send + Sync>;

/// Why a hash ended without a sha256. Neither says anything of the file's
/// bytes, so neither is a verdict on them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HashStop {
    /// `give_up` said so between two pieces.
    GaveUp,
    /// The file could not be opened or read to its end.
    Unreadable,
}

/// The sha256 of a file read to its end, or why it was not.
fn hash_unless(path: &Path, give_up: &dyn Fn() -> bool) -> Result<String, HashStop> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|_| HashStop::Unreadable)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        if give_up() {
            return Err(HashStop::GaveUp);
        }
        let n = file.read(&mut buf).map_err(|_| HashStop::Unreadable)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(fetch::hex(&hasher.finalize()))
}

impl Supervisor {
    fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst) || crate::sidecar::quitting()
    }

    /// The generation a start begun now belongs to.
    pub fn wanted(&self) -> u64 {
        self.wanted.load(Ordering::SeqCst)
    }

    /// Whether a start begun in generation `wanted` is still wanted.
    fn superseded(&self, wanted: u64) -> bool {
        self.wanted.load(Ordering::SeqCst) != wanted
    }

    /// Whether the model file at `path` is the catalogue's: hashed in full
    /// the first time it is seen in this session, and again whenever its
    /// size or change time moves. A file found wrong is remembered as wrong.
    /// The hash ends early when Sovrium quits or the start is no longer
    /// wanted, and nothing is remembered then.
    fn model_checked(&self, path: &Path, model: &Model, wanted: u64) -> Result<bool, Failure> {
        let Ok(meta) = std::fs::metadata(path) else {
            return Ok(false);
        };
        let Ok(modified) = meta.modified() else {
            return Ok(false);
        };
        if !meta.is_file() || meta.len() != model.size {
            return Ok(false);
        }
        let stamp = (path.to_path_buf(), meta.len(), modified);
        let lock = |m: &Mutex<Vec<FileStamp>>| {
            m.lock().unwrap_or_else(|e| e.into_inner()).contains(&stamp)
        };
        if lock(&self.checked) {
            return Ok(true);
        }
        if lock(&self.refused) {
            return Ok(false);
        }
        let Ok(sha) = hash_unless(path, &|| self.is_closed() || self.superseded(wanted)) else {
            return if self.is_closed() {
                Err(Failure::Closing)
            } else if self.superseded(wanted) {
                Err(Failure::Cancelled)
            } else {
                Ok(false)
            };
        };
        let (list, verdict) = if sha == model.sha256 {
            (&self.checked, true)
        } else {
            (&self.refused, false)
        };
        list.lock().unwrap_or_else(|e| e.into_inner()).push(stamp);
        Ok(verdict)
    }

    /// The running runtime for `model_id`, if it is alive.
    fn current(&self, model_id: &str) -> Option<Endpoint> {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        let current = running.as_mut()?;
        (current.child.alive() && current.endpoint.model_id == model_id)
            .then(|| current.endpoint.clone())
    }

    /// The runtime for `model_id`, started if it is not running: checked,
    /// spawned on a free loopback port, listening, and listening as that very
    /// child.
    pub fn ensure(&self, ctx: Context<'_>, model_id: &str) -> Result<Endpoint, Failure> {
        self.ensure_wanted(ctx, model_id, self.wanted())
    }

    /// [`Supervisor::ensure`] for a start asked for in generation `wanted`
    /// (read by the caller when it decided to start). A [`Supervisor::stop`]
    /// since then ends it with `Cancelled`, and it keeps no child.
    pub fn ensure_wanted(
        &self,
        ctx: Context<'_>,
        model_id: &str,
        wanted: u64,
    ) -> Result<Endpoint, Failure> {
        if self.is_closed() {
            return Err(Failure::Closing);
        }
        if self.superseded(wanted) {
            return Err(Failure::Cancelled);
        }
        let model = ctx.model(model_id)?;
        let build = ctx.offered_build()?;
        if let Some(endpoint) = self.current(model_id) {
            return Ok(endpoint);
        }
        let _one_start = self.start_lock.lock().unwrap_or_else(|e| e.into_inner());
        // Another start may have finished while this one waited its turn.
        if let Some(endpoint) = self.current(model_id) {
            return Ok(endpoint);
        }
        // Or the person may have chosen another AI meanwhile.
        if self.superseded(wanted) {
            return Err(Failure::Cancelled);
        }
        // A kept child that ended is taken in as its watcher would, never
        // replaced: read and taken under one lock, so it cannot end between.
        let previous = {
            let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
            match Self::ended_kept(&mut running) {
                Some(ended) => Err(ended),
                None => Ok(running.take()),
            }
        };
        let previous = match previous {
            Ok(previous) => previous,
            Err((serial, kept_in)) => {
                self.take_in_end(serial, kept_in);
                return Err(if self.is_closed() {
                    Failure::Closing
                } else {
                    Failure::Exited
                });
            }
        };
        if let Some(previous) = previous {
            process::stop(previous.child);
        }

        // Nothing is executed or loaded that is not what was checked.
        let program =
            install::verify_runtime(&ctx.runtime_dir(build), &build.sha256).map_err(|error| {
                log::warn!("the own runtime is not started: {error}");
                Failure::NotOffered
            })?;
        let model_path = ctx.layout.model_path(model);
        if !self.model_checked(&model_path, model, wanted)? {
            log::warn!("the model is not loaded: its file is not the catalogue's");
            return Err(Failure::NotOffered);
        }
        if self.is_closed() {
            return Err(Failure::Closing);
        }

        let launch = Launch {
            program,
            model_path,
            alias: model.id.clone(),
            context_tokens: model.context_tokens,
        };
        let key = process::fresh_key().map_err(|_| Failure::NotStarted)?;
        let port = process::free_port().map_err(|_| Failure::NotStarted)?;
        let mut child = process::spawn(&launch, port, &key).map_err(|error| {
            log::warn!("the own runtime could not be started: {error}");
            Failure::NotStarted
        })?;
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        let listening = process::wait_listening(&mut child, addr, process::LISTEN_WITHIN, || {
            self.is_closed() || self.superseded(wanted)
        });
        // What answers on the port must be this very child, still running:
        // another program, of this user or another, that took the port is
        // never handed the key or a word.
        let its_own =
            listening.is_ok() && machine::listener_is_only(addr, child.id()) && child.alive();
        let unwanted = self.is_closed() || self.superseded(wanted);
        if !its_own || unwanted {
            if let Err(StartFailure::Ended) = listening {
                log::warn!("the own runtime ended as it started");
            } else if listening.is_ok() && !unwanted {
                log::warn!("the own runtime's port is not held by the runtime alone");
            }
            process::stop(child);
            return Err(if self.is_closed() {
                Failure::Closing
            } else if self.superseded(wanted) {
                Failure::Cancelled
            } else {
                Failure::NotStarted
            });
        }
        let endpoint = Endpoint {
            base_url: process::base_url(port),
            key,
            model_id: model_id.to_string(),
        };
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        // Read under the same lock `close` and `stop` take after setting the
        // flag or moving the generation: a quit or a stop either sees this
        // child stored, or this start sees it and stops its own child.
        let closed = self.closed.load(Ordering::SeqCst);
        if closed || self.superseded(wanted) {
            drop(running);
            process::stop(child);
            return Err(if closed {
                Failure::Closing
            } else {
                Failure::Cancelled
            });
        }
        let pid = child.id();
        let serial = self.keep(&mut running, child, endpoint.clone(), wanted);
        drop(running);
        self.watch(pid, serial, wanted);
        Ok(endpoint)
    }

    /// Keep `child` as the running one, under `running`, with a serial
    /// number never given before. Answers that number.
    fn keep(
        &self,
        running: &mut Option<Running>,
        child: RuntimeChild,
        endpoint: Endpoint,
        wanted: u64,
    ) -> u64 {
        let serial = self.serials.fetch_add(1, Ordering::SeqCst) + 1;
        *running = Some(Running {
            child,
            endpoint,
            wanted,
            serial,
        });
        serial
    }

    /// The kept child, when it has ended: its serial number and the
    /// generation it was kept in. Read under `running`.
    fn ended_kept(running: &mut Option<Running>) -> Option<(u64, u64)> {
        let kept = running.as_mut()?;
        (!kept.child.alive()).then_some((kept.serial, kept.wanted))
    }

    /// A kept child found ended before its watcher said so: its end is taken
    /// in now, as the watcher's word would take it in (the hook: withdrawn,
    /// the generation moved, its model not started again by a frame,
    /// announced and `exited` sent, once). The watcher's later word of the
    /// same end then finds the generation moved and does nothing.
    fn take_in_end(&self, serial: u64, kept_in: u64) {
        let hook = self
            .exit_hook
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        match hook {
            Some(hook) => hook(serial, kept_in),
            None => {
                if let Some((child, _)) = self.withdraw_exited(serial, kept_in) {
                    process::stop(child);
                }
            }
        }
    }

    /// Set what a kept child's end is told ([`after_exit_to`], at launch).
    pub fn on_exit(&self, hook: impl Fn(u64, u64) + Send + Sync + 'static) {
        *self.exit_hook.lock().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(hook));
    }

    /// A thread blocked until the child `pid`, kept as `serial` in
    /// generation `wanted`, ends; then the hook is told its serial number,
    /// never its pid (a pid may be given again once the child is reaped). On
    /// Unix only: no AI on this computer runs elsewhere (DEC-1971), so
    /// nothing is kept there to watch.
    fn watch(&self, pid: u32, serial: u64, wanted: u64) {
        let hook = self
            .exit_hook
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        #[cfg(unix)]
        if let Some(hook) = hook {
            std::thread::spawn(move || {
                process::wait_ended(pid);
                hook(serial, wanted);
            });
        }
        #[cfg(not(unix))]
        let _ = (hook, pid, serial, wanted);
    }

    /// The child kept as `serial`, in generation `wanted`, ended. When it
    /// ended on its own (still the one kept, the generation unmoved, Sovrium
    /// not quitting), it is withdrawn now as a stop would (the generation
    /// moved, the child taken out, for the caller to reap), and its model is
    /// not started again by a frame. `None` when the shell stopped it, or
    /// when the child kept now is another keep (a newer child, whatever its
    /// pid).
    pub fn withdraw_exited(&self, serial: u64, wanted: u64) -> Option<(RuntimeChild, String)> {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        // Read under the lock `stop` and `close` take after moving the
        // generation or setting the flag: a stop asked for first is seen.
        if self.is_closed() || self.superseded(wanted) {
            return None;
        }
        if running.as_ref().map(|r| r.serial) != Some(serial) {
            return None;
        }
        self.wanted.fetch_add(1, Ordering::SeqCst);
        let taken = running.take()?;
        let model = taken.endpoint.model_id;
        *self.exited.lock().unwrap_or_else(|e| e.into_inner()) = Some(model.clone());
        Some((taken.child, model))
    }

    /// Whether a frame may start the runtime for `model_id`: not when it
    /// ended on its own and the person has not kept a choice since.
    pub fn may_start(&self, model_id: &str) -> bool {
        self.exited
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_deref()
            != Some(model_id)
    }

    /// The person kept a choice: a runtime that ended on its own may start again.
    pub fn forget_exit(&self) {
        *self.exited.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// The running runtime's endpoint for `model_id`, without starting
    /// anything or waiting on a start under way.
    pub fn endpoint_now(&self, model_id: &str) -> Option<Endpoint> {
        let mut running = self.running.try_lock().ok()?;
        let current = running.as_mut()?;
        (current.child.alive() && current.endpoint.model_id == model_id)
            .then(|| current.endpoint.clone())
    }

    /// Whether a runtime is running, and for which model.
    pub fn running_model(&self) -> Option<String> {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        let current = running.as_mut()?;
        current
            .child
            .alive()
            .then(|| current.endpoint.model_id.clone())
    }

    /// The running child's process id (tests read who answers for it).
    #[cfg(test)]
    pub fn running_pid(&self) -> Option<u32> {
        let running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        running.as_ref().map(|r| r.child.id())
    }

    /// The running child's serial number (tests name its keep).
    #[cfg(test)]
    pub fn running_serial(&self) -> Option<u64> {
        let running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        running.as_ref().map(|r| r.serial)
    }

    /// Keep the running child again as a newer keep, in the same
    /// generation, without a watcher: to a word about the earlier keep, it
    /// is a newer child that was given the earlier one's pid (tests only;
    /// a real pid cannot be chosen).
    #[cfg(test)]
    pub fn keep_again_as_newer(&self) -> Option<u64> {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        let earlier = running.take()?;
        Some(self.keep(
            &mut running,
            earlier.child,
            earlier.endpoint,
            earlier.wanted,
        ))
    }

    /// How many model files this session found not to be the catalogue's.
    #[cfg(test)]
    pub fn refused_count(&self) -> usize {
        self.refused.lock().unwrap_or_else(|e| e.into_inner()).len()
    }

    /// Stop the runtime if it runs, and any start under way: that start sees
    /// the generation moved and stops its own child. It may start again.
    pub fn stop(&self) {
        if let Some(child) = self.withdraw() {
            process::stop(child);
        }
    }

    /// The first half of [`Supervisor::stop`], which never waits: the
    /// generation moved and the running child taken out, for the caller to
    /// stop once it holds no lock.
    pub fn withdraw(&self) -> Option<RuntimeChild> {
        self.wanted.fetch_add(1, Ordering::SeqCst);
        self.running
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
            .map(|running| running.child)
    }

    /// Stop the runtime for good: Sovrium is quitting. Never waits on a start
    /// under way: that start sees the flag and stops its own child.
    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.stop();
    }
}

// ---------------------------------------------------------------------------
// The running installs
// ---------------------------------------------------------------------------

/// One running install: how to stop it, and how it ended.
#[derive(Default)]
pub struct InstallSlot {
    task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    cancelled: AtomicBool,
    outcome: Mutex<Option<Result<(), Failure>>>,
    ended: Condvar,
}

impl InstallSlot {
    fn finish(&self, outcome: Result<(), Failure>) {
        *self.outcome.lock().unwrap_or_else(|e| e.into_inner()) = Some(outcome);
        self.ended.notify_all();
    }

    fn wait(&self) -> Result<(), Failure> {
        let mut outcome = self.outcome.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(done) = *outcome {
                return done;
            }
            outcome = self.ended.wait(outcome).unwrap_or_else(|e| e.into_inner());
        }
    }

    /// Stop the download: what was fetched stays in its `.part` for a resume.
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(task) = self.task.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            task.abort();
        }
    }
}

/// The shell's own-runtime state: the runtime, and the installs running.
#[derive(Default)]
pub struct OwnRuntime {
    pub supervisor: Supervisor,
    installs: Mutex<HashMap<String, Arc<InstallSlot>>>,
}

// ---------------------------------------------------------------------------
// The app's side
// ---------------------------------------------------------------------------

/// The own runtime's folder in the shell's data folder.
fn layout<R: Runtime>(app: &AppHandle<R>) -> Option<Layout> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| Layout::new(dir.join("own-runtime")))
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::State<'_, OwnRuntime>> {
    app.try_state::<OwnRuntime>()
}

fn context_for<R: Runtime>(
    app: &AppHandle<R>,
) -> Option<(&'static Catalogue, Option<String>, Layout)> {
    Some((
        catalogue::shipped()?,
        catalogue::this_target(),
        layout(app)?,
    ))
}

/// The event every panel receives as the own runtime starts, runs or fails
/// to start ([`RuntimeNews`]). Never sent to an app pane.
pub const STATE_EVENT: &str = "own-runtime:state";

/// Where a start of the own runtime is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RuntimeState {
    Starting,
    Running,
    Failed,
}

/// The payload of [`STATE_EVENT`]: the catalogue model id, the state, and on
/// `failed` the failure's code. No path, no address, no key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeNews {
    pub model: String,
    pub state: RuntimeState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
}

/// The news a start's outcome sends; none when Sovrium is quitting.
pub fn news_of(model_id: &str, outcome: Result<(), Failure>) -> Option<RuntimeNews> {
    let (state, code) = match outcome {
        Ok(()) => (RuntimeState::Running, None),
        Err(Failure::Closing) => return None,
        Err(failure) => (RuntimeState::Failed, Some(failure.code())),
    };
    Some(RuntimeNews {
        model: model_id.to_string(),
        state,
        code,
    })
}

/// Send one state of the own runtime to every panel and the settings window.
fn send_state<R: Runtime>(app: &AppHandle<R>, news: &RuntimeNews) {
    local_models::send_to_every_panel(app, STATE_EVENT, news);
}

/// Start the runtime for `model_id` now, on this thread, and hand it to
/// every builder once it listens. For the threads that may wait: never a
/// command's. `wanted` is the supervisor's generation when the start was
/// decided: a stop since then ends it.
pub fn start_now<R: Runtime>(
    app: &AppHandle<R>,
    model_id: &str,
    wanted: u64,
) -> Result<Endpoint, Failure> {
    let (shipped, target, layout) = context_for(app).ok_or(Failure::NotOffered)?;
    let state = state(app).ok_or(Failure::NotOffered)?;
    let ctx = Context {
        catalogue: shipped,
        target: target.as_deref(),
        layout: &layout,
        https_only: true,
    };
    state.supervisor.ensure_wanted(ctx, model_id, wanted)
}

/// The `provider` frame fields for the own runtime's model, if it runs now.
/// This sits on the path of every frame, which a window's command can take,
/// so it never waits: a runtime that is not running is started on a thread of
/// its own, which hands it to every builder once it listens. Meanwhile the
/// builders hold no AI, and a request answers `no-provider`.
pub fn provider_for<R: Runtime>(app: &AppHandle<R>, model_id: &str) -> Option<Map<String, Value>> {
    if !machine::LOCAL_AI {
        return None;
    }
    let own = state(app)?;
    if let Some(endpoint) = own.supervisor.endpoint_now(model_id) {
        return Some(provider_fields(&endpoint));
    }
    if !own.supervisor.may_start(model_id) {
        return None;
    }
    if own.supervisor.closed.load(Ordering::SeqCst)
        || own.supervisor.starting.swap(true, Ordering::SeqCst)
    {
        return None;
    }
    // Read now, not on the thread: a stop between here and the start ends it.
    let wanted = own.supervisor.wanted();
    let (handle, id) = (app.clone(), model_id.to_string());
    std::thread::spawn(move || {
        send_state(
            &handle,
            &RuntimeNews {
                model: id.clone(),
                state: RuntimeState::Starting,
                code: None,
            },
        );
        let started = start_now(&handle, &id, wanted);
        if let Some(state) = state(&handle) {
            state.supervisor.starting.store(false, Ordering::SeqCst);
        }
        match started {
            // The frame of this very start, handed over in the order of the
            // kept choice, and only while the start is still wanted and the
            // kept choice is still this model: a choice kept meanwhile is
            // handed over after it, never before. `running` in the same order
            // and only once the builders hold the frame, so a message sent on
            // it finds a provider; otherwise the start reads as cancelled.
            Ok(endpoint) => {
                let still_wanted =
                    || state(&handle).is_some_and(|s| s.supervisor.wanted() == wanted);
                builders::hand_over_start(
                    &handle,
                    still_wanted,
                    &id,
                    &provider_fields(&endpoint),
                    |sent| {
                        let outcome = if sent {
                            Ok(())
                        } else {
                            Err(Failure::Cancelled)
                        };
                        if let Some(news) = news_of(&id, outcome) {
                            send_state(&handle, &news);
                        }
                    },
                );
            }
            // Its end was taken in on the way, and said once there.
            Err(Failure::Exited) => {}
            Err(failure) => {
                log::warn!("the own runtime is not available: {}", failure.code());
                if let Some(news) = news_of(&id, Err(failure)) {
                    send_state(&handle, &news);
                }
            }
        }
    });
    None
}

/// A kept child ended: when it ended on its own, it is withdrawn and
/// reaped, the kept choice is announced again in its order (so every builder
/// holds no AI: its frame is not started again, [`Supervisor::may_start`]),
/// and `send` is given `failed` with `exited` while that model is still the
/// kept choice. Answers whether it ended on its own. A stop the shell asked
/// for, or the quit, announces nothing and sends nothing.
pub fn after_exit_to(
    holders: &impl builders::ChoiceHolders,
    supervisor: &Supervisor,
    serial: u64,
    wanted: u64,
    send: impl FnOnce(RuntimeNews),
) -> bool {
    let Some((child, model)) = supervisor.withdraw_exited(serial, wanted) else {
        return false;
    };
    // Already ended: this only reaps it.
    process::stop(child);
    log::warn!("the own runtime stopped on its own");
    builders::announce_choice_to(holders);
    let kept_here = holders
        .kept()
        .is_some_and(|choice| choice.kind == OWN_RUNTIME_KIND && choice.model == model);
    if kept_here {
        if let Some(news) = news_of(&model, Err(Failure::Exited)) {
            send(news);
        }
    }
    true
}

/// At launch, once: every kept child's end goes through [`after_exit_to`].
pub fn watch_exits<R: Runtime>(app: &AppHandle<R>) {
    let Some(own) = state(app) else {
        return;
    };
    let handle = app.clone();
    own.supervisor.on_exit(move |serial, wanted| {
        if let Some(own) = state(&handle) {
            after_exit_to(
                &builders::AppHolders(&handle),
                &own.supervisor,
                serial,
                wanted,
                |news| send_state(&handle, &news),
            );
        }
    });
}

/// The person kept a choice (written through [`keys::write_choice`]): a
/// runtime that ended on its own may be started again by its frame.
pub fn forget_exit<R: Runtime>(app: &AppHandle<R>) {
    if let Some(own) = state(app) {
        own.supervisor.forget_exit();
    }
}

/// At launch: when the kept choice is the own runtime, start it in the
/// background so it is listening by the first message.
pub fn warm_start<R: Runtime>(app: &AppHandle<R>) {
    if let Some(choice) = keys::load_choice(app) {
        if choice.kind == OWN_RUNTIME_KIND {
            let _ = provider_for(app, &choice.model);
        }
    }
}

/// Whether a choice of the own runtime may be kept: its model is a catalogue
/// model, installed with the runtime.
pub fn choosable<R: Runtime>(app: &AppHandle<R>, model_id: &str) -> bool {
    if !machine::LOCAL_AI {
        return false;
    }
    let (Some(shipped), Some(layout)) = (catalogue::shipped(), layout(app)) else {
        return false;
    };
    let target = catalogue::this_target();
    let ctx = Context {
        catalogue: shipped,
        target: target.as_deref(),
        layout: &layout,
        https_only: true,
    };
    match (ctx.offered_build(), ctx.model(model_id)) {
        (Ok(build), Ok(model)) => ctx.runtime_installed(build) && ctx.model_installed(model),
        _ => false,
    }
}

/// The runtime is withdrawn unless the kept choice is the own runtime: the
/// generation moved and the running child taken out, never waiting. `None`
/// when it stays, or when nothing ran.
pub fn withdraw_unless_kept(
    kept: Option<&AiChoice>,
    supervisor: &Supervisor,
) -> Option<RuntimeChild> {
    if kept.is_some_and(|choice| choice.kind == OWN_RUNTIME_KIND) {
        return None;
    }
    supervisor.withdraw()
}

/// The person kept another AI: the runtime's memory is given back. The kept
/// choice is read when this runs, in the order of the kept choice, so a stop
/// that runs late never cancels a start of the own runtime kept since: that
/// start reads the generation after this stop moved it.
pub fn stop_unless_chosen<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = state(app) else {
        return;
    };
    let taken = builders::in_choice_order(|| {
        withdraw_unless_kept(keys::load_choice(app).as_ref(), &state.supervisor)
    });
    if let Some(child) = taken {
        process::stop(child);
    }
}

/// Whether the runtime runs.
pub fn running<R: Runtime>(app: &AppHandle<R>) -> bool {
    state(app).is_some_and(|state| state.supervisor.running_model().is_some())
}

/// Stop the runtime while an update is installed; it may start again.
pub fn stop_for_update<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = state(app) {
        state.supervisor.stop();
    }
}

/// Stop the runtime for good: Sovrium is quitting (`RunEvent::Exit`).
pub fn stop_all<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = state(app) {
        state.supervisor.close();
        for slot in state
            .installs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
        {
            slot.cancel();
        }
    }
}

/// Keep the installed model as the AI choice and hand it to every builder.
fn keep_choice<R: Runtime>(app: &AppHandle<R>, model_id: &str) -> Result<(), Failure> {
    let choice = AiChoice {
        kind: OWN_RUNTIME_KIND.into(),
        model: model_id.to_string(),
        base_url: None,
    };
    keys::write_choice(app, &*keys::secret_store(app), choice, None).map_err(|error| {
        log::warn!("the installed model could not be kept as the choice: {error}");
        Failure::Interrupted
    })?;
    forget_exit(app);
    builders::announce_choice(app);
    Ok(())
}

/// The whole install, as the panels see it.
fn run<R: Runtime>(app: &AppHandle<R>, model_id: &str, slot: &InstallSlot) -> Result<(), Failure> {
    let send = |phase: Phase, completed: u64, total: u64, code: Option<&'static str>| {
        local_models::send_to_every_panel(
            app,
            local_models::PROGRESS_EVENT,
            &Progress {
                model: model_id.to_string(),
                phase,
                completed_bytes: completed,
                total_bytes: total,
                code,
            },
        );
    };
    let (Some(shipped), Some(layout)) = (catalogue::shipped(), layout(app)) else {
        send(Phase::Failed, 0, 0, Some(Failure::NotOffered.code()));
        return Err(Failure::NotOffered);
    };
    let last = Arc::new(Mutex::new((0u64, 0u64)));
    // The task sends its outcome on this channel as it ends; an aborted task
    // (a cancel, or the quit) drops the sender instead, and that is the cancel.
    let (done, outcome_of) = std::sync::mpsc::channel();
    let task = {
        let (app, model_id, last) = (app.clone(), model_id.to_string(), last.clone());
        tauri::async_runtime::spawn(async move {
            let target = catalogue::this_target();
            let ctx = Context {
                catalogue: shipped,
                target: target.as_deref(),
                layout: &layout,
                https_only: true,
            };
            let mut sent: Option<std::time::Instant> = None;
            let mut phase_sent = None;
            let mut emit = |phase: Phase, completed: u64, total: u64| {
                *last.lock().unwrap_or_else(|e| e.into_inner()) = (completed, total);
                let due =
                    sent.is_none_or(|at| at.elapsed() >= std::time::Duration::from_millis(250));
                if phase_sent != Some(phase) || due {
                    sent = Some(std::time::Instant::now());
                    phase_sent = Some(phase);
                    local_models::send_to_every_panel(
                        &app,
                        local_models::PROGRESS_EVENT,
                        &Progress {
                            model: model_id.clone(),
                            phase,
                            completed_bytes: completed,
                            total_bytes: total,
                            code: None,
                        },
                    );
                }
            };
            let outcome = install_model(ctx, &model_id, &mut emit).await;
            let _ = done.send(outcome);
        })
    };
    *slot.task.lock().unwrap_or_else(|e| e.into_inner()) = Some(task);
    if slot.cancelled.load(Ordering::SeqCst) {
        slot.cancel();
    }
    let outcome = outcome_of.recv().unwrap_or(Err(Failure::Cancelled));
    let outcome = match outcome {
        Err(_) if slot.cancelled.load(Ordering::SeqCst) => Err(Failure::Cancelled),
        other => other,
    };
    let outcome = outcome.and_then(|()| keep_choice(app, model_id));
    let (completed, total) = *last.lock().unwrap_or_else(|e| e.into_inner());
    match outcome {
        Ok(()) => send(Phase::Ready, total, total, None),
        Err(failure) => send(Phase::Failed, completed, total, Some(failure.code())),
    }
    outcome
}

/// The install of `model_id`: the one already running, or a new one on a
/// thread of its own.
fn start<R: Runtime>(app: &AppHandle<R>, model_id: &str) -> Option<Arc<InstallSlot>> {
    let state = state(app)?;
    let slot = {
        let mut installs = state.installs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(slot) = installs.get(model_id) {
            return Some(slot.clone());
        }
        let slot = Arc::new(InstallSlot::default());
        installs.insert(model_id.to_string(), slot.clone());
        slot
    };
    let (handle, id, running) = (app.clone(), model_id.to_string(), slot.clone());
    std::thread::spawn(move || {
        let outcome = run(&handle, &id, &running);
        if let Some(state) = handle.try_state::<OwnRuntime>() {
            state
                .installs
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&id);
        }
        running.finish(outcome);
    });
    Some(slot)
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// One row of what the screens may offer, with its size shown before any
/// download (ADR-092 D6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRow {
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub licence: String,
    pub size_bytes: u64,
    pub installed: bool,
}

/// What the own runtime offers on this computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Whether a signed runtime build exists for this computer.
    pub offered: bool,
    /// Why not: `unchecked-system` (no AI on this computer is offered on a
    /// system where a listener's owner cannot be named, DEC-1971), `no-build`
    /// (this computer) or `unsigned` (not yet signed).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
    pub runtime_version: String,
    pub runtime_licence: String,
    /// The runtime's download, zero once it is installed.
    pub runtime_size_bytes: u64,
    pub runtime_installed: bool,
    /// The model running now, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub running_model: Option<String>,
    pub models: Vec<ModelRow>,
}

/// The status for a context, on a system that can (`local_ai`) or cannot
/// name a listener's owner.
pub fn status(ctx: Context<'_>, running_model: Option<String>, local_ai: bool) -> Status {
    let offer = ctx.catalogue.offer(ctx.target);
    let build = ctx.target.and_then(|t| ctx.catalogue.build_for(t));
    let runtime_installed = build.is_some_and(|b| ctx.runtime_installed(b));
    Status {
        offered: local_ai && offer == Offer::Offered,
        reason: match offer {
            _ if !local_ai => Some("unchecked-system"),
            Offer::Offered => None,
            Offer::NoBuild => Some("no-build"),
            Offer::Unsigned => Some("unsigned"),
        },
        runtime_version: ctx.catalogue.runtime.version.clone(),
        runtime_licence: ctx.catalogue.runtime.licence.clone(),
        runtime_size_bytes: match build {
            Some(b) if !runtime_installed => b.size,
            _ => 0,
        },
        runtime_installed,
        running_model,
        models: ctx
            .catalogue
            .models
            .iter()
            .map(|m| ModelRow {
                id: m.id.clone(),
                name: m.name.clone(),
                publisher: m.publisher.clone(),
                licence: m.licence.clone(),
                size_bytes: m.size,
                installed: ctx.model_installed(m),
            })
            .collect(),
    }
}

/// What the own runtime offers here: each model with its licence and its
/// size, and what is already installed.
#[tauri::command]
pub async fn own_runtime_status<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
) -> Result<Status, String> {
    if app_pane::is_pane_label(webview.label()) {
        return Err("not available here".into());
    }
    let shipped = catalogue::shipped().ok_or_else(|| words::say(&app, Say::ModelNotOffered))?;
    let layout = layout(&app).ok_or_else(|| words::say(&app, Say::ModelNotOffered))?;
    let running = state(&app).and_then(|s| s.supervisor.running_model());
    tauri::async_runtime::spawn_blocking(move || {
        let target = catalogue::this_target();
        status(
            Context {
                catalogue: shipped,
                target: target.as_deref(),
                layout: &layout,
                https_only: true,
            },
            running,
            machine::LOCAL_AI,
        )
    })
    .await
    .map_err(|e| e.to_string())
}

/// Download (or resume) the runtime and a catalogue model, check them, and
/// keep the model as the AI choice. Answers when it is ready; each step
/// reaches every panel as the guided download's progress event.
#[tauri::command]
pub async fn own_model_install<R: Runtime>(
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
    let offered = catalogue::shipped().is_some_and(|c| {
        c.model(&model).is_some() && c.offer(catalogue::this_target().as_deref()) == Offer::Offered
    });
    if !offered {
        return Err(words::say(&app, Say::ModelNotOffered));
    }
    let slot = start(&app, &model).ok_or_else(|| words::say(&app, Say::ModelNotOffered))?;
    let outcome = tauri::async_runtime::spawn_blocking(move || slot.wait())
        .await
        .unwrap_or(Err(Failure::Interrupted));
    outcome.map_err(|failure| words::say(&app, failure.words()))
}

/// Stop an install. What was fetched stays; installing again resumes it.
#[tauri::command]
pub fn own_model_cancel<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    model: String,
) -> Result<(), String> {
    if app_pane::is_pane_label(webview.label()) {
        return Err("not available here".into());
    }
    let slot = state(&app).and_then(|s| {
        s.installs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&model)
            .cloned()
    });
    if let Some(slot) = slot {
        slot.cancel();
    }
    Ok(())
}
