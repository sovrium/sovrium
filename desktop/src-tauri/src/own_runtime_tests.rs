// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The own runtime end to end, with nothing real: a stand-in download server
//! on loopback, a throwaway signing key, and a FAKE `llama-server` (ADR-166
//! D8). No model and no runtime is downloaded from anywhere, and no real
//! `llama-server` runs.
//!
//! # The fake runtime
//!
//! The runtime archive holds a `llama-server` that is a shell script: it
//! records its command line and its environment, then hands over to THIS
//! test binary, asking it to run [`fake_runtime_serves`] only. That test does
//! nothing in an ordinary run; started that way it answers `/health` and, with
//! the key the shell handed over, `/v1/models`, as the real one does. So the
//! whole chain runs: download, sha256, signature, unpacking, receipt, start on
//! a free loopback port, the owner check, the key, the stop.
//!
//! Unix only (the script); Windows runs the pure parts of each module.

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use base64::Engine;
use ring::signature::{Ed25519KeyPair, KeyPair};
use sha2::{Digest, Sha256};

use crate::local_models::Phase;
use crate::own_runtime::{
    hash_in_background, install_model, news_of, provider_fields, Context, Failure, HashStop,
    RuntimeNews, RuntimeState, Supervisor,
};
use crate::own_runtime_catalogue::{Addresses, Archive, Build, Catalogue, Model, Runtime};
use crate::own_runtime_install::Layout;
use crate::own_runtime_process::{ask_health, Health};

const MODEL_ID: &str = "ministral-3:8b";
const TARGET: &str = "linux-x86_64";

/// Every progress step an install reported: phase, bytes held, bytes to hold.
type Steps = Vec<(Phase, u64, u64)>;

// ---------------------------------------------------------------------------
// The stand-ins
// ---------------------------------------------------------------------------

/// A one-thread HTTP server on loopback serving fixed bytes, with `Range`,
/// and two faults on demand: cut the first answer of a path after some
/// bytes, or send more than it says.
#[derive(Clone, Default)]
struct Served {
    files: HashMap<String, Vec<u8>>,
    cut_first: HashMap<String, usize>,
    /// (path, `Range` header) of every request.
    log: Vec<(String, Option<String>)>,
}

struct FakeServer {
    addr: SocketAddr,
    state: Arc<Mutex<Served>>,
}

impl FakeServer {
    fn start(served: Served) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let state = Arc::new(Mutex::new(served));
        let shared = state.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let shared = shared.clone();
                std::thread::spawn(move || answer(stream, &shared));
            }
        });
        Self { addr, state }
    }

    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.addr)
    }

    fn requests(&self) -> Vec<(String, Option<String>)> {
        self.state.lock().unwrap().log.clone()
    }
}

fn answer(mut stream: TcpStream, state: &Mutex<Served>) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut first = String::new();
    if reader.read_line(&mut first).is_err() {
        return;
    }
    let path = first.split_whitespace().nth(1).unwrap_or("/").to_string();
    let mut range = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_string());
            }
        }
    }
    let (body, cut) = {
        let mut served = state.lock().unwrap();
        served.log.push((path.clone(), range.clone()));
        let cut = served.cut_first.remove(&path);
        (served.files.get(&path).cloned(), cut)
    };
    let Some(body) = body else {
        let _ = stream
            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    };
    let start = range
        .as_deref()
        .and_then(|r| r.strip_prefix("bytes="))
        .and_then(|r| r.strip_suffix('-'))
        .and_then(|n| n.parse::<usize>().ok())
        .filter(|n| *n < body.len());
    let (head, slice) = match start {
        Some(n) => (
            format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {n}-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len() - 1,
                body.len(),
                body.len() - n
            ),
            &body[n..],
        ),
        None => (
            format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            ),
            &body[..],
        ),
    };
    let _ = stream.write_all(head.as_bytes());
    let sent = cut.map_or(slice.len(), |c| c.min(slice.len()));
    let _ = stream.write_all(&slice[..sent]);
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Both);
}

/// A throwaway Ed25519 key, writing minisign's formats.
struct Signer {
    pair: Ed25519KeyPair,
    id: [u8; 8],
}

impl Signer {
    fn new(seed: u8) -> Self {
        Self {
            pair: Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).unwrap(),
            id: [seed; 8],
        }
    }

    fn b64(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    fn public_key(&self) -> String {
        let mut bin = b"Ed".to_vec();
        bin.extend(self.id);
        bin.extend(self.pair.public_key().as_ref());
        Self::b64(&bin)
    }

    fn sign(&self, data: &[u8]) -> String {
        let signature = self.pair.sign(data);
        let mut bin = b"Ed".to_vec();
        bin.extend(self.id);
        bin.extend(signature.as_ref());
        let trusted = "a test archive";
        let mut global = signature.as_ref().to_vec();
        global.extend(trusted.as_bytes());
        let global = self.pair.sign(&global);
        format!(
            "untrusted comment: test\n{}\ntrusted comment: {trusted}\n{}\n",
            Self::b64(&bin),
            Self::b64(global.as_ref())
        )
    }
}

fn sha(bytes: &[u8]) -> String {
    crate::own_runtime_fetch::hex(&Sha256::digest(bytes))
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sovrium-own-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// The fake `llama-server`: records its line and environment in `record`,
/// then becomes this test binary running [`fake_runtime_serves`].
fn fake_program(record: &Path) -> Vec<u8> {
    let exe = std::env::current_exe().unwrap();
    format!(
        r#"#!/bin/sh
printf '%s\n' "$@" > "{record}.args"
env > "{record}.env"
port=""
alias=""
while [ $# -gt 0 ]; do
  case "$1" in
    --port) port="$2"; shift 2 ;;
    --alias) alias="$2"; shift 2 ;;
    *) shift ;;
  esac
done
SOVRIUM_FAKE_RUNTIME_PORT="$port" SOVRIUM_FAKE_RUNTIME_ALIAS="$alias" exec "{exe}" --exact own_runtime_tests::fake_runtime_serves --nocapture --test-threads 1
"#,
        record = record.display(),
        exe = exe.display()
    )
    .into_bytes()
}

/// A runtime archive packed as llama.cpp packs its own: one top folder, the
/// program, its licence, a library and a link to it.
fn runtime_archive(program: &[u8]) -> Vec<u8> {
    let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    let mut tar = tar::Builder::new(gz);
    let mut add = |path: &str, mode: u32, bytes: &[u8]| {
        let mut header = tar::Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(mode);
        header.set_entry_type(tar::EntryType::Regular);
        tar.append_data(&mut header, path, bytes).unwrap();
    };
    add("llama-b1/llama-server", 0o755, program);
    add("llama-b1/LICENSE", 0o644, b"MIT License");
    add("llama-b1/libfake.0.dylib", 0o644, b"not a library");
    let mut link = tar::Header::new_gnu();
    link.set_entry_type(tar::EntryType::Symlink);
    link.set_size(0);
    link.set_mode(0o777);
    tar.append_link(&mut link, "llama-b1/libfake.dylib", "libfake.0.dylib")
        .unwrap();
    tar.into_inner().unwrap().finish().unwrap()
}

/// A catalogue naming the stand-in server's files.
fn catalogue(
    server: &FakeServer,
    archive: &[u8],
    signer: Option<&Signer>,
    signed_by: &Signer,
    model: &[u8],
) -> Catalogue {
    Catalogue {
        comment: None,
        schema: 1,
        signing_key: signer.map(Signer::public_key),
        runtime: Runtime {
            project: "llama.cpp".into(),
            program: "llama-server".into(),
            version: "b1".into(),
            commit: "0".repeat(40),
            licence: "MIT".into(),
            source: "https://example.invalid/llama.cpp".into(),
            builds: vec![Build {
                target: TARGET.into(),
                url: server.url("/runtime.tar.gz"),
                archive: Archive::TarGz,
                size: archive.len() as u64,
                sha256: sha(archive),
                signature: signer.map(|_| signed_by.sign(archive)),
            }],
        },
        models: vec![Model {
            id: MODEL_ID.into(),
            name: "A test model".into(),
            publisher: "Mistral AI".into(),
            licence: "Apache-2.0".into(),
            source: "https://example.invalid/model".into(),
            url: server.url("/model.gguf"),
            size: model.len() as u64,
            sha256: sha(model),
            context_tokens: 4096,
        }],
        measurements: Vec::new(),
    }
}

/// Everything one test needs: a folder, a server, a catalogue.
struct Bench {
    dir: PathBuf,
    layout: Layout,
    server: FakeServer,
    catalogue: Catalogue,
    model: Vec<u8>,
}

impl Bench {
    fn new(name: &str, tweak: impl FnOnce(&mut Served)) -> Self {
        Self::with_program(name, None, tweak)
    }

    /// A bench whose runtime is `program` instead of the fake server.
    fn with_program(name: &str, program: Option<&[u8]>, tweak: impl FnOnce(&mut Served)) -> Self {
        let dir = scratch(name);
        let fake = fake_program(&dir.join("runtime-call"));
        let archive = runtime_archive(program.unwrap_or(&fake));
        let model = b"GGUF a model that is not one ".repeat(4096);
        let mut served = Served::default();
        served
            .files
            .insert("/runtime.tar.gz".into(), archive.clone());
        served.files.insert("/model.gguf".into(), model.clone());
        tweak(&mut served);
        let server = FakeServer::start(served);
        let signer = Signer::new(7);
        let catalogue = catalogue(&server, &archive, Some(&signer), &signer, &model);
        assert_eq!(
            catalogue.problems(Addresses::LoopbackForTests),
            Vec::<String>::new()
        );
        Self {
            layout: Layout::new(dir.join("own-runtime")),
            dir,
            server,
            catalogue,
            model,
        }
    }

    fn ctx(&self) -> Context<'_> {
        Context {
            catalogue: &self.catalogue,
            target: Some(TARGET),
            layout: &self.layout,
            https_only: false,
        }
    }

    fn install(&self) -> (Result<(), Failure>, Steps) {
        let mut steps = Vec::new();
        let outcome = tauri::async_runtime::block_on(install_model(
            self.ctx(),
            MODEL_ID,
            &mut |phase, done, total| steps.push((phase, done, total)),
        ));
        (outcome, steps)
    }

    fn runtime_dir(&self) -> PathBuf {
        self.layout
            .root
            .join("runtime")
            .join(format!("b1-{TARGET}"))
    }
}

impl Drop for Bench {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn get(addr: SocketAddr, path: &str, key: Option<&str>) -> String {
    let mut stream = TcpStream::connect(addr).unwrap();
    let auth = key.map_or(String::new(), |k| format!("Authorization: Bearer {k}\r\n"));
    let request = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\n{auth}Connection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).unwrap();
    let mut raw = String::new();
    let _ = stream.read_to_string(&mut raw);
    raw
}

// ---------------------------------------------------------------------------
// The fake runtime itself
// ---------------------------------------------------------------------------

/// Not a test of anything in an ordinary run: it returns at once. Started by
/// the fake `llama-server` script, it IS the runtime: `/health` for anyone,
/// `/v1/models` for the key's holder only, until it is stopped.
#[test]
fn fake_runtime_serves() {
    let Ok(port) = std::env::var("SOVRIUM_FAKE_RUNTIME_PORT") else {
        return;
    };
    let key = std::env::var("LLAMA_API_KEY").unwrap_or_default();
    let alias = std::env::var("SOVRIUM_FAKE_RUNTIME_ALIAS").unwrap_or_default();
    let listener = TcpListener::bind(("127.0.0.1", port.parse::<u16>().unwrap())).unwrap();
    for mut stream in listener.incoming().flatten() {
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut first = String::new();
        let _ = reader.read_line(&mut first);
        let mut authorised = false;
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                break;
            }
            if line.to_ascii_lowercase().starts_with("authorization:")
                && !key.is_empty()
                && line.trim_end().ends_with(&format!("Bearer {key}"))
            {
                authorised = true;
            }
        }
        let path = first.split_whitespace().nth(1).unwrap_or("/");
        let (status, body) = match path {
            // Upstream at b13548 answers these two without the key
            // (`get_public_endpoints` in tools/server/server-http.cpp), plus
            // the built-in page's files, which `--no-ui` does not serve.
            "/health" | "/v1/health" => ("200 OK", "{\"status\":\"ok\"}".to_string()),
            "/v1/models" if authorised => (
                "200 OK",
                format!("{{\"object\":\"list\",\"data\":[{{\"id\":\"{alias}\"}}]}}"),
            ),
            "/v1/models" => ("401 Unauthorized", "{}".to_string()),
            _ => ("404 Not Found", "{}".to_string()),
        };
        let _ = stream.write_all(
            format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .as_bytes(),
        );
    }
}

// ---------------------------------------------------------------------------
// The chain
// ---------------------------------------------------------------------------

#[test]
fn a_model_is_installed_checked_started_on_loopback_with_its_key_and_stopped() {
    let bench = Bench::new("chain", |_| {});
    let (outcome, steps) = bench.install();
    assert_eq!(outcome, Ok(()));
    let total = bench.catalogue.runtime.builds[0].size + bench.catalogue.models[0].size;
    assert_eq!(steps.first(), Some(&(Phase::Downloading, 0, total)));
    assert!(
        steps.contains(&(Phase::Verifying, total, total)),
        "{steps:?}"
    );
    assert!(steps.iter().all(|(_, done, t)| done <= t));

    // In place, under names computed from the catalogue; nothing half-done left.
    assert!(bench.runtime_dir().join("llama-b1/llama-server").is_file());
    assert!(bench
        .layout
        .model_path(&bench.catalogue.models[0])
        .is_file());
    assert!(!bench
        .layout
        .root
        .join("downloads")
        .read_dir()
        .unwrap()
        .any(|_| true));

    // Started on demand.
    let supervisor = Supervisor::default();
    let endpoint = supervisor.ensure(bench.ctx(), MODEL_ID).unwrap();
    let port: u16 = endpoint
        .base_url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|rest| rest.strip_suffix("/v1"))
        .and_then(|p| p.parse().ok())
        .expect("a loopback address");
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    assert_eq!(ask_health(addr), Health::Ready);
    // The model answers its key's holder only.
    assert!(get(addr, "/v1/models", None).starts_with("HTTP/1.1 401"));
    let models = get(addr, "/v1/models", Some(&endpoint.key));
    assert!(models.starts_with("HTTP/1.1 200"), "{models}");
    assert!(models.contains(MODEL_ID));

    // The command line names loopback and the catalogue's model, never the key;
    // the environment holds the key and nothing of the shell's.
    let args = fs::read_to_string(bench.dir.join("runtime-call.args")).unwrap();
    assert!(args.starts_with("--host\n127.0.0.1\n--port\n"), "{args}");
    assert!(args.contains(
        &bench
            .layout
            .model_path(&bench.catalogue.models[0])
            .display()
            .to_string()
    ));
    assert!(!args.contains(&endpoint.key));
    let env = fs::read_to_string(bench.dir.join("runtime-call.env")).unwrap();
    assert!(env.contains(&format!("LLAMA_API_KEY={}", endpoint.key)));
    assert!(
        !env.contains("CARGO_MANIFEST_DIR="),
        "the shell's environment leaked"
    );

    // The builder is handed the existing `openai-compatible` frame, which the
    // builder contract's Rust mirror accepts as it is.
    let mut frame = provider_fields(&endpoint);
    frame.insert("v".into(), 1.into());
    frame.insert("k".into(), "0".repeat(64).into());
    frame.insert("type".into(), "provider".into());
    assert_eq!(
        crate::builder_channel::check_inbound(&serde_json::Value::Object(frame)).as_deref(),
        Ok("provider")
    );

    // Without the key, only the health routes answer.
    assert!(get(addr, "/v1/health", None).starts_with("HTTP/1.1 200"));
    assert!(!get(addr, "/v1/models", None).starts_with("HTTP/1.1 200"));

    // On macOS the runtime is responsible for itself: the system's privacy
    // permissions are its own, never Sovrium's.
    #[cfg(target_os = "macos")]
    {
        extern "C" {
            fn responsibility_get_pid_responsible_for_pid(pid: libc::pid_t) -> libc::pid_t;
        }
        let pid = supervisor.running_pid().expect("a running child") as libc::pid_t;
        // SAFETY: a read-only query about a process id.
        let responsible = unsafe { responsibility_get_pid_responsible_for_pid(pid) };
        assert_eq!(responsible, pid, "the runtime answers for itself");
        assert_ne!(responsible, std::process::id() as libc::pid_t);
    }

    // What the frame path reads: the running endpoint, without waiting.
    assert_eq!(supervisor.endpoint_now(MODEL_ID), Some(endpoint.clone()));
    assert_eq!(supervisor.endpoint_now("ministral-3:14b"), None);

    // Asked again: the same runtime, not a second one.
    assert_eq!(supervisor.ensure(bench.ctx(), MODEL_ID).unwrap(), endpoint);
    assert_eq!(supervisor.running_model().as_deref(), Some(MODEL_ID));

    // Stopped with the app, and never started again after.
    supervisor.close();
    assert_eq!(ask_health(addr), Health::Silent);
    assert_eq!(
        supervisor.ensure(bench.ctx(), MODEL_ID),
        Err(Failure::Closing)
    );
    assert_eq!(supervisor.endpoint_now(MODEL_ID), None);
}

#[test]
fn a_cut_download_resumes_where_it_stopped() {
    let half = 4096 * 29 / 2;
    let bench = Bench::new("resume", |served| {
        served.cut_first.insert("/model.gguf".into(), half);
    });
    assert_eq!(bench.install().0, Err(Failure::Interrupted));
    assert!(
        bench.runtime_dir().is_dir(),
        "the runtime was whole before the cut"
    );
    assert_eq!(bench.install().0, Ok(()));
    let ranges: Vec<_> = bench
        .server
        .requests()
        .into_iter()
        .filter(|(path, _)| path == "/model.gguf")
        .map(|(_, range)| range)
        .collect();
    assert_eq!(ranges, vec![None, Some(format!("bytes={half}-"))]);
    assert_eq!(
        fs::read(bench.layout.model_path(&bench.catalogue.models[0])).unwrap(),
        bench.model
    );
}

#[test]
fn a_model_that_does_not_match_its_sha256_is_deleted_and_never_installed() {
    let bench = Bench::new("damaged", |served| {
        served
            .files
            .insert("/model.gguf".into(), b"GGUF another file ".repeat(6826));
    });
    // Same size, other bytes.
    let mut bench = bench;
    let served_len = bench.server.state.lock().unwrap().files["/model.gguf"].len() as u64;
    bench.catalogue.models[0].size = served_len;
    assert_eq!(bench.install().0, Err(Failure::Damaged));
    assert!(!bench.layout.model_path(&bench.catalogue.models[0]).exists());
    assert!(!bench
        .layout
        .part(&bench.catalogue.models[0].sha256)
        .exists());
}

#[test]
fn a_server_sending_more_than_the_catalogue_says_is_cut_and_its_bytes_deleted() {
    let bench = Bench::new("oversize", |served| {
        let mut bigger = served.files["/model.gguf"].clone();
        bigger.extend(b"and more");
        served.files.insert("/model.gguf".into(), bigger);
    });
    assert_eq!(bench.install().0, Err(Failure::Damaged));
    assert!(!bench
        .layout
        .part(&bench.catalogue.models[0].sha256)
        .exists());
}

#[test]
fn a_runtime_signed_by_another_key_is_never_unpacked() {
    let mut bench = Bench::new("forged", |_| {});
    let archive = bench.server.state.lock().unwrap().files["/runtime.tar.gz"].clone();
    // The right sha256, the shipped key, a signature by someone else.
    bench.catalogue.runtime.builds[0].signature = Some(Signer::new(9).sign(&archive));
    assert_eq!(bench.install().0, Err(Failure::Damaged));
    assert!(!bench.runtime_dir().exists());
    assert!(!bench
        .layout
        .part(&bench.catalogue.runtime.builds[0].sha256)
        .exists());
    // No model is downloaded for a runtime that cannot run.
    assert!(bench
        .server
        .requests()
        .iter()
        .all(|(p, _)| p != "/model.gguf"));
}

#[test]
fn an_unsigned_catalogue_downloads_nothing() {
    let mut bench = Bench::new("unsigned", |_| {});
    bench.catalogue.signing_key = None;
    bench.catalogue.runtime.builds[0].signature = None;
    assert_eq!(bench.install().0, Err(Failure::NotOffered));
    assert!(bench.server.requests().is_empty());
    assert_eq!(
        Supervisor::default().ensure(bench.ctx(), MODEL_ID),
        Err(Failure::NotOffered)
    );
}

#[test]
fn a_runtime_changed_after_its_install_is_not_started() {
    let bench = Bench::new("tampered", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    fs::write(
        bench.runtime_dir().join("llama-b1/llama-server"),
        b"#!/bin/sh\nexit 0\n",
    )
    .unwrap();
    assert_eq!(
        Supervisor::default().ensure(bench.ctx(), MODEL_ID),
        Err(Failure::NotOffered)
    );
    assert!(
        !bench.dir.join("runtime-call.args").exists(),
        "it was executed"
    );
}

#[test]
fn a_model_changed_after_its_install_is_not_loaded() {
    let bench = Bench::new("model-tampered", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let path = bench.layout.model_path(&bench.catalogue.models[0]);
    let mut bytes = fs::read(&path).unwrap();
    bytes[0] ^= 0xff;
    fs::write(&path, bytes).unwrap();
    assert_eq!(
        Supervisor::default().ensure(bench.ctx(), MODEL_ID),
        Err(Failure::NotOffered)
    );
    assert!(
        !bench.dir.join("runtime-call.args").exists(),
        "it was executed"
    );
}

#[test]
fn a_model_not_in_the_catalogue_is_refused_before_any_request() {
    let bench = Bench::new("unknown", |_| {});
    let mut steps = Vec::new();
    let outcome = tauri::async_runtime::block_on(install_model(
        bench.ctx(),
        "../../etc/passwd",
        &mut |phase, done, total| steps.push((phase, done, total)),
    ));
    assert_eq!(outcome, Err(Failure::NotOffered));
    assert!(bench.server.requests().is_empty());
}

#[test]
fn a_right_sized_model_already_in_place_is_hashed_and_replaced_never_trusted() {
    let bench = Bench::new("planted", |_| {});
    let path = bench.layout.model_path(&bench.catalogue.models[0]);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    // The right size, other bytes, placed before the install.
    fs::write(&path, vec![b'x'; bench.model.len()]).unwrap();
    assert_eq!(bench.install().0, Ok(()));
    assert_eq!(
        fs::read(&path).unwrap(),
        bench.model,
        "it was downloaded again"
    );
    assert!(bench
        .server
        .requests()
        .iter()
        .any(|(p, _)| p == "/model.gguf"));
    // And what runs is the catalogue's file.
    let supervisor = Supervisor::default();
    supervisor.ensure(bench.ctx(), MODEL_ID).unwrap();
    supervisor.close();
}

#[test]
fn a_model_found_wrong_is_remembered_and_not_hashed_again() {
    let bench = Bench::new("refused", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let path = bench.layout.model_path(&bench.catalogue.models[0]);
    let mut bytes = fs::read(&path).unwrap();
    bytes[1] ^= 0xff;
    fs::write(&path, bytes).unwrap();
    let supervisor = Supervisor::default();
    for _ in 0..3 {
        assert_eq!(
            supervisor.ensure(bench.ctx(), MODEL_ID),
            Err(Failure::NotOffered)
        );
    }
    assert_eq!(supervisor.refused_count(), 1);
}

#[test]
fn a_quit_during_a_start_ends_the_start_and_never_waits_on_it() {
    // A runtime that never listens: the start would wait its whole window.
    let silent = b"#!/bin/sh\nexec /bin/sleep 30\n";
    let bench = Bench::with_program("quit", Some(silent), |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let supervisor = std::sync::Arc::new(Supervisor::default());
    let starting = {
        let (supervisor, catalogue, layout) = (
            supervisor.clone(),
            bench.catalogue.clone(),
            bench.layout.clone(),
        );
        std::thread::spawn(move || {
            let ctx = Context {
                catalogue: &catalogue,
                target: Some(TARGET),
                layout: &layout,
                https_only: false,
            };
            supervisor.ensure(ctx, MODEL_ID)
        })
    };
    std::thread::sleep(std::time::Duration::from_millis(500));
    let quit = std::time::Instant::now();
    supervisor.close();
    assert!(
        quit.elapsed() < std::time::Duration::from_secs(1),
        "the quit waited on the start"
    );
    let started = std::time::Instant::now();
    assert_eq!(starting.join().unwrap(), Err(Failure::Closing));
    assert!(started.elapsed() < std::time::Duration::from_secs(7));
    assert_eq!(supervisor.running_model(), None);
}

#[test]
fn a_stop_during_a_start_ends_the_start_and_keeps_no_runtime() {
    // A runtime that never listens: the start would wait its whole window.
    let silent = b"#!/bin/sh\nexec /bin/sleep 30\n";
    let bench = Bench::with_program("stop-start", Some(silent), |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let supervisor = std::sync::Arc::new(Supervisor::default());
    let starting = {
        let (supervisor, catalogue, layout) = (
            supervisor.clone(),
            bench.catalogue.clone(),
            bench.layout.clone(),
        );
        std::thread::spawn(move || {
            let ctx = Context {
                catalogue: &catalogue,
                target: Some(TARGET),
                layout: &layout,
                https_only: false,
            };
            supervisor.ensure(ctx, MODEL_ID)
        })
    };
    std::thread::sleep(std::time::Duration::from_millis(500));
    let stop = std::time::Instant::now();
    supervisor.stop();
    assert!(
        stop.elapsed() < std::time::Duration::from_secs(1),
        "the stop waited on the start"
    );
    let started = std::time::Instant::now();
    assert_eq!(starting.join().unwrap(), Err(Failure::Cancelled));
    assert!(started.elapsed() < std::time::Duration::from_secs(7));
    assert_eq!(supervisor.running_model(), None);
    assert_eq!(supervisor.running_pid(), None);
}

#[test]
fn a_start_decided_before_a_stop_never_runs_and_a_later_one_does() {
    let bench = Bench::new("stale-start", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let supervisor = Supervisor::default();
    // Decided (the frame path read the generation), then another AI chosen.
    let decided = supervisor.wanted();
    supervisor.stop();
    assert_eq!(
        supervisor.ensure_wanted(bench.ctx(), MODEL_ID, decided),
        Err(Failure::Cancelled)
    );
    assert!(
        !bench.dir.join("runtime-call.args").exists(),
        "it was executed"
    );
    assert_eq!(supervisor.running_model(), None);
    // Chosen again: a start decided now runs.
    let endpoint = supervisor
        .ensure_wanted(bench.ctx(), MODEL_ID, supervisor.wanted())
        .unwrap();
    assert_eq!(endpoint.model_id, MODEL_ID);
    assert_eq!(supervisor.running_model().as_deref(), Some(MODEL_ID));
    supervisor.close();
}

#[test]
fn a_hash_of_a_model_in_place_gives_up_once_its_install_is_gone() {
    let dir = scratch("hash-give-up");
    let path = dir.join("big.gguf");
    // Sparse: no room taken, but many gigabytes to read for a full hash.
    fs::File::create(&path)
        .unwrap()
        .set_len(32 * 1024 * 1024 * 1024)
        .unwrap();
    let (task, give_up) = hash_in_background(path);
    std::thread::sleep(std::time::Duration::from_millis(200));
    let cut = std::time::Instant::now();
    // What an abort of the install's task does: the guard is dropped.
    drop(give_up);
    assert_eq!(
        tauri::async_runtime::block_on(task).unwrap(),
        Err(HashStop::GaveUp)
    );
    assert!(
        cut.elapsed() < std::time::Duration::from_secs(2),
        "the hash went on after its install was gone"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_hash_of_a_model_in_place_runs_to_its_end_while_its_install_runs() {
    let dir = scratch("hash-whole");
    let path = dir.join("small.gguf");
    fs::write(&path, b"GGUF small").unwrap();
    let (task, _give_up) = hash_in_background(path);
    assert_eq!(
        tauri::async_runtime::block_on(task).unwrap(),
        Ok(sha(b"GGUF small"))
    );
    let _ = fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn a_model_in_place_that_cannot_be_read_is_kept_and_only_a_whole_hash_that_differs_removes_one() {
    use std::os::unix::fs::PermissionsExt;
    let bench = Bench::new("unreadable", |_| {});
    let path = bench.layout.model_path(&bench.catalogue.models[0]);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    // The right size, so it is hashed; then made unreadable.
    fs::write(&path, vec![b'x'; bench.model.len()]).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::File::open(&path).is_ok() {
        // A user who reads every file (root) cannot see this case.
        return;
    }
    assert_eq!(bench.install().0, Err(Failure::Interrupted));
    assert!(
        path.exists(),
        "a hash that did not run to its end removed the model"
    );
    assert!(
        !bench
            .server
            .requests()
            .iter()
            .any(|(p, _)| p == "/model.gguf"),
        "the model was downloaded over the one in place"
    );
    // Readable again: a whole hash that differs removes it and installs the catalogue's.
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(bench.install().0, Ok(()));
    assert_eq!(fs::read(&path).unwrap(), bench.model);
}

#[test]
fn a_late_stop_never_withdraws_the_runtime_while_it_is_the_kept_choice() {
    use crate::keys::AiChoice;
    use crate::own_runtime::{withdraw_unless_kept, OWN_RUNTIME_KIND};
    let supervisor = Supervisor::default();
    let own = AiChoice {
        kind: OWN_RUNTIME_KIND.into(),
        model: MODEL_ID.into(),
        base_url: None,
    };
    let account = AiChoice {
        kind: "openai-compatible".into(),
        model: "mistral-small".into(),
        base_url: Some("https://api.example.test/v1".into()),
    };
    // A start decided now, for the own runtime kept again.
    let wanted = supervisor.wanted();
    // The stop of the earlier choice runs late: the own runtime is kept, so
    // the start stays wanted.
    assert!(withdraw_unless_kept(Some(&own), &supervisor).is_none());
    assert_eq!(supervisor.wanted(), wanted);
    // Another AI kept, or none: the start is no longer wanted.
    assert!(withdraw_unless_kept(Some(&account), &supervisor).is_none());
    assert_ne!(supervisor.wanted(), wanted);
    let moved = supervisor.wanted();
    assert!(withdraw_unless_kept(None, &supervisor).is_none());
    assert_ne!(supervisor.wanted(), moved);
}

#[test]
fn a_damaged_download_and_a_runtime_that_did_not_start_have_their_own_sentences() {
    use crate::words::Say;
    assert_eq!(Failure::Damaged.words(), Say::DownloadDamaged);
    assert_eq!(Failure::NotStarted.words(), Say::AiNotStarted);
    assert_eq!(Failure::NotOffered.words(), Say::ModelNotOffered);
    assert_eq!(Failure::NoSpace.words(), Say::NoSpace);
    assert_eq!(Failure::Exited.words(), Say::AiStopped);
    assert_eq!(Failure::Exited.code(), "exited");
    for stopped in [Failure::Interrupted, Failure::Cancelled, Failure::Closing] {
        assert_eq!(stopped.words(), Say::DownloadStopped, "{stopped:?}");
    }
}

#[test]
fn the_runtime_state_names_the_model_and_the_code_and_nothing_else() {
    assert_eq!(
        news_of(MODEL_ID, Ok(())),
        Some(RuntimeNews {
            model: MODEL_ID.into(),
            state: RuntimeState::Running,
            code: None,
        })
    );
    let failed = news_of(MODEL_ID, Err(Failure::NotStarted)).unwrap();
    assert_eq!(
        serde_json::to_value(&failed).unwrap(),
        serde_json::json!({ "model": MODEL_ID, "state": "failed", "code": "not-started" })
    );
    let starting = RuntimeNews {
        model: MODEL_ID.into(),
        state: RuntimeState::Starting,
        code: None,
    };
    assert_eq!(
        serde_json::to_value(&starting).unwrap(),
        serde_json::json!({ "model": MODEL_ID, "state": "starting" })
    );
    // A quit is no news.
    assert_eq!(news_of(MODEL_ID, Err(Failure::Closing)), None);
    assert_eq!(
        news_of(MODEL_ID, Err(Failure::Cancelled)).unwrap().code,
        Some("cancelled")
    );
}

#[test]
fn where_no_owner_can_be_named_the_own_runtime_is_not_offered() {
    use crate::own_runtime::status;
    let bench = Bench::new("unchecked-system", |_| {});
    let here = status(bench.ctx(), None, true);
    assert!(here.offered);
    assert_eq!(here.reason, None);
    let there = status(bench.ctx(), None, false);
    assert!(!there.offered);
    assert_eq!(there.reason, Some("unchecked-system"));
    assert_eq!(
        serde_json::to_value(&there).unwrap()["reason"],
        "unchecked-system"
    );
}

#[test]
fn the_shipped_catalogue_proposes_no_3b() {
    let shipped = crate::own_runtime_catalogue::shipped().unwrap();
    assert!(shipped.model("ministral-3:3b").is_none());
    assert!(shipped.model("ministral-3:8b").is_some());
}

/// Builders and windows in memory, for a runtime's end: every frame the
/// builders were handed and every window told, in one log. The frame of the
/// own runtime is read from the supervisor as the shell reads it: its
/// endpoint while it runs, and nothing otherwise.
struct EndHolders<'a> {
    supervisor: &'a Supervisor,
    log: Arc<std::sync::Mutex<Vec<String>>>,
}

impl crate::builders::ChoiceHolders for EndHolders<'_> {
    fn kept(&self) -> Option<crate::keys::AiChoice> {
        Some(crate::keys::AiChoice {
            kind: crate::own_runtime::OWN_RUNTIME_KIND.into(),
            model: MODEL_ID.into(),
            base_url: None,
        })
    }
    fn provider(&self) -> Option<serde_json::Map<String, serde_json::Value>> {
        let endpoint = self.supervisor.endpoint_now(MODEL_ID);
        assert!(
            endpoint.is_some() || !self.supervisor.may_start(MODEL_ID),
            "a frame would start the runtime again by itself"
        );
        endpoint.map(|e| provider_fields(&e))
    }
    fn send_provider(
        &self,
        _stamp: crate::builder::Stamp,
        fields: Option<&serde_json::Map<String, serde_json::Value>>,
    ) {
        let line = match fields {
            Some(fields) => format!("frame {}", fields["provider"]["baseUrl"]),
            None => "frame null".into(),
        };
        self.log.lock().unwrap().push(line);
    }
    fn tell_windows(&self, payload: &serde_json::Value) {
        self.log
            .lock()
            .unwrap()
            .push(format!("told {}", payload["choice"]["kind"]));
    }
}

/// Each kept child's end as its watcher tells it: its keep's serial number
/// and the generation it was kept in.
type Ends = std::sync::mpsc::Receiver<(u64, u64)>;

/// A running runtime (its pid and its keep's serial number), its supervisor
/// told each kept child's end on a channel.
fn watched(bench: &Bench) -> (std::sync::Arc<Supervisor>, (u32, u64), Ends) {
    let supervisor = std::sync::Arc::new(Supervisor::default());
    let (ended, ends) = std::sync::mpsc::channel();
    let ended = std::sync::Mutex::new(ended);
    supervisor.on_exit(move |serial, wanted| {
        let _ = ended.lock().unwrap().send((serial, wanted));
    });
    supervisor.ensure(bench.ctx(), MODEL_ID).unwrap();
    let pid = supervisor.running_pid().unwrap();
    let serial = supervisor.running_serial().unwrap();
    (supervisor, (pid, serial), ends)
}

const END_WAIT: std::time::Duration = std::time::Duration::from_secs(20);

#[cfg(unix)]
#[test]
fn a_runtime_that_stops_on_its_own_leaves_no_builder_holding_its_frame_and_says_exited() {
    let bench = Bench::new("exited", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let (supervisor, (pid, serial), ends) = watched(&bench);
    let holders = EndHolders {
        supervisor: &supervisor,
        log: Default::default(),
    };
    // The builders hold its frame.
    let frame = crate::builders::ChoiceHolders::provider(&holders).unwrap();
    crate::builders::ChoiceHolders::send_provider(
        &holders,
        crate::builder::Stamp::settled(1),
        Some(&frame),
    );

    // Killed from outside, by its pid.
    // SAFETY: the pid of this test's own child, not reaped yet.
    unsafe {
        libc::kill(pid as libc::pid_t, libc::SIGKILL);
    }
    let (ended, wanted) = ends.recv_timeout(END_WAIT).expect("its end was seen");
    assert_eq!(ended, serial);
    let mut news = Vec::new();
    assert!(crate::own_runtime::after_exit_to(
        &holders,
        &supervisor,
        ended,
        wanted,
        |n| news.push(n)
    ));

    // Withdrawn: nothing runs, and a frame does not start it again.
    assert_eq!(supervisor.running_pid(), None);
    assert_eq!(supervisor.endpoint_now(MODEL_ID), None);
    assert!(!supervisor.may_start(MODEL_ID));
    // The builders dropped its frame before the windows were told, and were
    // handed nothing after.
    let log = holders.log.lock().unwrap().clone();
    assert_eq!(log.len(), 4, "{log:?}");
    assert!(log[0].starts_with("frame \"http://127.0.0.1:"), "{log:?}");
    assert_eq!(
        log[1..],
        ["frame null", "told \"sovrium-local\"", "frame null"]
    );
    assert_eq!(
        news,
        [RuntimeNews {
            model: MODEL_ID.into(),
            state: RuntimeState::Failed,
            code: Some("exited"),
        }]
    );
    assert_eq!(
        serde_json::to_value(&news[0]).unwrap(),
        serde_json::json!({ "model": MODEL_ID, "state": "failed", "code": "exited" })
    );
    // A second word of the same end says nothing more.
    assert!(!crate::own_runtime::after_exit_to(
        &holders,
        &supervisor,
        ended,
        wanted,
        |_| panic!("said twice")
    ));

    // The person keeps the choice again ("Try again"): it may start, and does.
    supervisor.forget_exit();
    assert!(supervisor.may_start(MODEL_ID));
    assert!(supervisor.ensure(bench.ctx(), MODEL_ID).is_ok());
    supervisor.close();
}

#[cfg(unix)]
#[test]
fn a_stop_the_shell_asked_for_announces_nothing_and_sends_no_exited() {
    let bench = Bench::new("asked-stop", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    for close in [false, true] {
        let (supervisor, (_, serial), ends) = watched(&bench);
        let holders = EndHolders {
            supervisor: &supervisor,
            log: Default::default(),
        };
        // Another AI kept (a withdraw and a stop), or Sovrium quits.
        if close {
            supervisor.close();
        } else {
            supervisor.stop();
        }
        let (ended, wanted) = ends.recv_timeout(END_WAIT).expect("its end was seen");
        assert_eq!(ended, serial);
        assert!(!crate::own_runtime::after_exit_to(
            &holders,
            &supervisor,
            ended,
            wanted,
            |_| panic!("an asked stop sent news")
        ));
        assert!(holders.log.lock().unwrap().is_empty(), "announced again");
        assert!(supervisor.may_start(MODEL_ID), "close={close}");
    }
}

#[cfg(unix)]
#[test]
fn a_start_that_finds_the_runtime_ended_before_its_watcher_takes_the_end_in_once() {
    let bench = Bench::new("ended-first", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let supervisor = Arc::new(Supervisor::default());
    let log: Arc<Mutex<Vec<String>>> = Default::default();
    let news: Arc<Mutex<Vec<RuntimeNews>>> = Default::default();
    // The watcher's word is held until the frame has run: it says it saw the
    // end, waits for `go`, then takes the end in and says what it found.
    let frame_thread = std::thread::current().id();
    let (seen_tx, seen) = std::sync::mpsc::channel::<()>();
    let (go, gate) = std::sync::mpsc::channel::<()>();
    let (said_tx, said) = std::sync::mpsc::channel::<bool>();
    let (seen_tx, gate, said_tx) = (Mutex::new(seen_tx), Mutex::new(gate), Mutex::new(said_tx));
    {
        let (weak, log, news) = (Arc::downgrade(&supervisor), log.clone(), news.clone());
        supervisor.on_exit(move |serial, wanted| {
            let watcher = std::thread::current().id() != frame_thread;
            if watcher {
                let _ = seen_tx.lock().unwrap().send(());
                let _ = gate.lock().unwrap().recv();
            }
            let Some(supervisor) = weak.upgrade() else {
                return;
            };
            let holders = EndHolders {
                supervisor: &supervisor,
                log: log.clone(),
            };
            let ended =
                crate::own_runtime::after_exit_to(&holders, &supervisor, serial, wanted, |n| {
                    news.lock().unwrap().push(n)
                });
            if watcher {
                let _ = said_tx.lock().unwrap().send(ended);
            }
        });
    }
    supervisor.ensure(bench.ctx(), MODEL_ID).unwrap();
    let pid = supervisor.running_pid().unwrap();
    let kept_in = supervisor.wanted();

    // Killed from outside; its watcher sees the end and is held.
    // SAFETY: the pid of this test's own child, not reaped yet.
    unsafe {
        libc::kill(pid as libc::pid_t, libc::SIGKILL);
    }
    seen.recv_timeout(END_WAIT).expect("its end was seen");

    // A frame built now asks for the runtime: it takes the end in and starts
    // nothing.
    let started = supervisor.ensure_wanted(bench.ctx(), MODEL_ID, kept_in);
    assert_eq!(started.err(), Some(Failure::Exited));
    assert_eq!(supervisor.running_pid(), None, "started again by a frame");
    assert!(!supervisor.may_start(MODEL_ID));
    let told = |log: &[String]| log.iter().filter(|l| l.starts_with("told")).count();
    {
        let log = log.lock().unwrap();
        assert_eq!(told(&log), 1, "{log:?}");
        assert!(
            log.iter()
                .all(|l| l == "frame null" || l.starts_with("told")),
            "{log:?}"
        );
    }
    let exited = RuntimeNews {
        model: MODEL_ID.into(),
        state: RuntimeState::Failed,
        code: Some("exited"),
    };
    assert_eq!(*news.lock().unwrap(), std::slice::from_ref(&exited));

    // The person keeps the choice again: a newer runtime starts.
    supervisor.forget_exit();
    supervisor.ensure(bench.ctx(), MODEL_ID).unwrap();
    let newer = supervisor.running_pid().unwrap();
    let newer_serial = supervisor.running_serial().unwrap();

    // The watcher's word of the first end now finds nothing to do.
    go.send(()).unwrap();
    assert!(!said.recv_timeout(END_WAIT).expect("the watcher spoke"));
    // Nor would a word of the newer keep in the first keep's generation.
    assert!(!crate::own_runtime::after_exit_to(
        &EndHolders {
            supervisor: &supervisor,
            log: log.clone(),
        },
        &supervisor,
        newer_serial,
        kept_in,
        |_| panic!("said for a newer runtime")
    ));
    assert_eq!(
        supervisor.running_pid(),
        Some(newer),
        "a newer runtime withdrawn"
    );
    assert!(supervisor.may_start(MODEL_ID));
    assert_eq!(told(&log.lock().unwrap()), 1);
    assert_eq!(*news.lock().unwrap(), [exited]);
    drop(go);
    supervisor.close();
}

#[cfg(unix)]
#[test]
fn a_stopped_child_s_word_never_touches_a_newer_child_given_its_pid() {
    // Child A is kept; then A is stopped and child B is kept in the same
    // generation (a model switch does that) and given A's pid. The real pid
    // cannot be chosen, so B is A's process kept again as a newer keep: to a
    // word about A, that is exactly a newer child holding A's pid.
    let bench = Bench::new("pid-reused", |_| {});
    assert_eq!(bench.install().0, Ok(()));
    let (supervisor, (pid, a), _ends) = watched(&bench);
    let wanted = supervisor.wanted();
    let b = supervisor.keep_again_as_newer().expect("a kept child");
    assert_ne!(a, b, "each keep has its own number");
    assert_eq!(supervisor.running_pid(), Some(pid), "B holds A's pid");

    // A's watcher fires: B is untouched, nothing latched, nothing reported.
    let holders = EndHolders {
        supervisor: &supervisor,
        log: Default::default(),
    };
    assert!(!crate::own_runtime::after_exit_to(
        &holders,
        &supervisor,
        a,
        wanted,
        |_| panic!("A's end reported for B")
    ));
    assert!(supervisor.withdraw_exited(a, wanted).is_none());
    assert_eq!(supervisor.running_pid(), Some(pid), "B withdrawn");
    assert_eq!(supervisor.running_serial(), Some(b));
    assert_eq!(supervisor.wanted(), wanted, "the generation moved");
    assert!(
        supervisor.may_start(MODEL_ID),
        "A's end latched on B's model"
    );
    assert!(
        supervisor.endpoint_now(MODEL_ID).is_some(),
        "B no longer served"
    );
    assert!(holders.log.lock().unwrap().is_empty(), "announced again");

    // B's own word still takes B's end in.
    let (child, model) = supervisor.withdraw_exited(b, wanted).expect("B's word");
    assert_eq!(model, MODEL_ID);
    crate::own_runtime_process::stop(child);
    assert_eq!(supervisor.running_pid(), None);
    supervisor.close();
}
