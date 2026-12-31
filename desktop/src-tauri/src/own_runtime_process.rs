// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! Running the own runtime: `llama-server` as a child of the shell, on this
//! computer's loopback address only (ADR-166 D5).
//!
//! # How it is started
//!
//! * **Loopback only, on a free port.** `--host 127.0.0.1` and a port the OS
//!   just handed out. The listener is then checked as this user's own
//!   (`machine::listener_ownership`), as every local model is (DEC-1921
//!   point 5).
//! * **A key per start.** 32 random bytes, handed through the environment
//!   (`LLAMA_API_KEY`), never on the command line, which every user of the
//!   computer can read. A page in a browser, or another program, that finds
//!   the port still cannot use the model.
//! * **An emptied environment.** The runtime reads its options from
//!   `LLAMA_ARG_*` variables as well as from flags, so a variable in the
//!   person's environment could open it to the network or switch on its file
//!   tools. It is started with none of the shell's variables (on Windows, only
//!   the few the system itself needs to load a program).
//! * **Its extras off.** No built-in chat page (`--no-ui`), no slot listing
//!   (`--no-slots`), no network of its own (`--offline`), cross-origin
//!   requests refused (`--cors-origins localhost`), one conversation at a
//!   time (`--parallel 1`). Its server-side tools are off by default and no
//!   flag here turns them on.
//! * **The model path is the catalogue's.** `-m` is the installed file of a
//!   catalogue row (`Layout::model_path`); nothing a window or a model says
//!   reaches the command line.
//!
//! # How it is stopped
//!
//! `SIGTERM`, a grace, then `SIGKILL` on macOS and Linux; a kill on Windows.
//! By the child's own handle, never by name.

use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Child;
#[cfg(not(target_os = "macos"))]
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// How long a stop waits for the runtime to end by itself.
pub const STOP_GRACE: Duration = Duration::from_secs(5);

/// How long a start waits for the runtime to listen.
pub const LISTEN_WITHIN: Duration = Duration::from_secs(20);

/// What one start needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub program: PathBuf,
    pub model_path: PathBuf,
    /// The name the model answers to: the catalogue id.
    pub alias: String,
    pub context_tokens: u32,
}

/// A port the OS reports free on the loopback address, now.
pub fn free_port() -> std::io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}

/// A fresh key for one start: 32 random bytes, in hexadecimal.
pub fn fresh_key() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("no randomness for the runtime's key: {e}"))?;
    Ok(crate::own_runtime_fetch::hex(&bytes))
}

/// The runtime's command line. The key is not in it.
pub fn arguments(launch: &Launch, port: u16) -> Vec<OsString> {
    let mut args: Vec<OsString> = [
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
        "--alias",
        &launch.alias,
        "--ctx-size",
        &launch.context_tokens.to_string(),
        "--parallel",
        "1",
        "--jinja",
        "--no-ui",
        "--no-slots",
        "--offline",
        "--cors-origins",
        "localhost",
        "--model",
    ]
    .iter()
    .map(OsString::from)
    .collect();
    args.push(launch.model_path.clone().into_os_string());
    args
}

/// The variables the runtime is started with: the key, and on Windows the
/// few a program needs to load at all. Nothing of the person's environment.
pub fn environment(key: &str) -> Vec<(OsString, OsString)> {
    let mut vars = vec![(OsString::from("LLAMA_API_KEY"), OsString::from(key))];
    if cfg!(windows) {
        for name in ["SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP"] {
            if let Some(value) = std::env::var_os(name) {
                vars.push((OsString::from(name), value));
            }
        }
    }
    vars
}

/// A running runtime: the child this shell started, by its own handle.
pub struct RuntimeChild {
    inner: Inner,
}

enum Inner {
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Std(Child),
    /// Started with `posix_spawn` and never reaped until [`stop`] waits for
    /// it, so its pid cannot be reused while this value exists.
    #[cfg(target_os = "macos")]
    Spawned { pid: libc::pid_t, ended: bool },
}

impl RuntimeChild {
    /// The child's process id.
    pub fn id(&self) -> u32 {
        match &self.inner {
            Inner::Std(child) => child.id(),
            #[cfg(target_os = "macos")]
            Inner::Spawned { pid, .. } => *pid as u32,
        }
    }

    /// Whether the child is still running.
    pub fn alive(&mut self) -> bool {
        match &mut self.inner {
            Inner::Std(child) => matches!(child.try_wait(), Ok(None)),
            #[cfg(target_os = "macos")]
            Inner::Spawned { pid, ended } => {
                if !*ended {
                    let mut status = 0;
                    // SAFETY: waitpid on our own unreaped child, without blocking.
                    let done = unsafe { libc::waitpid(*pid, &mut status, libc::WNOHANG) };
                    let errno = std::io::Error::last_os_error().raw_os_error().unwrap_or(0);
                    *ended = reaped(done, *pid, errno);
                }
                !*ended
            }
        }
    }

    #[cfg(unix)]
    fn signal(&self, signal: libc::c_int) {
        // SAFETY: the pid of a child this shell has not reaped, so it cannot
        // have been reused.
        unsafe {
            libc::kill(self.id() as libc::pid_t, signal);
        }
    }

    fn kill_and_reap(self) {
        match self.inner {
            Inner::Std(mut child) => {
                let _ = child.kill();
                let _ = child.wait();
            }
            #[cfg(target_os = "macos")]
            Inner::Spawned { pid, ended } => {
                if !ended {
                    let mut status = 0;
                    // SAFETY: as above; the blocking wait reaps it.
                    unsafe {
                        libc::kill(pid, libc::SIGKILL);
                        libc::waitpid(pid, &mut status, 0);
                    }
                }
            }
        }
    }
}

/// Whether a `waitpid(pid, WNOHANG)` answer `done` (with `errno` when it is
/// -1) says the child ended: it was reaped now, or there is no such child of
/// ours any more. Any other -1 (an interrupted call) says nothing, and the
/// child counts as running until it is asked again.
#[cfg(unix)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn reaped(done: libc::pid_t, pid: libc::pid_t, errno: libc::c_int) -> bool {
    done == pid || (done == -1 && errno == libc::ECHILD)
}

/// Wait, blocked and without polling, until the child `pid` of this shell
/// ends, without reaping it (`WNOWAIT`): whoever holds its [`RuntimeChild`]
/// still reaps it, so its pid cannot be reused while that value exists.
/// Answers at once when there is no such child any more (already reaped).
#[cfg(unix)]
pub fn wait_ended(pid: u32) {
    loop {
        // SAFETY: a zeroed `siginfo_t` is a valid out-parameter, and
        // `waitid` only writes into it.
        let done = unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            libc::waitid(
                libc::P_PID,
                pid as libc::id_t,
                &mut info,
                libc::WEXITED | libc::WNOWAIT,
            )
        };
        // Only an interrupted wait is asked again; anything else is an end.
        if done == 0 || std::io::Error::last_os_error().raw_os_error() != Some(libc::EINTR) {
            return;
        }
    }
}

/// Start the runtime. Its output is discarded: it can hold the person's words.
///
/// On macOS it is started as responsible for itself
/// (`responsibility_spawnattrs_setdisclaim`, as Chromium and Qt Creator start
/// their children): the system's privacy permissions then belong to the
/// runtime, never to Sovrium, so the runtime holds none of the permissions
/// the person gave Sovrium. It also inherits no open file of the shell's
/// (`POSIX_SPAWN_CLOEXEC_DEFAULT`) and starts with default signal handling.
pub fn spawn(launch: &Launch, port: u16, key: &str) -> std::io::Result<RuntimeChild> {
    #[cfg(target_os = "macos")]
    {
        let pid = macos::spawn_disclaimed(
            &launch.program,
            &arguments(launch, port),
            &environment(key),
            launch.program.parent(),
        )?;
        Ok(RuntimeChild {
            inner: Inner::Spawned { pid, ended: false },
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut command = Command::new(&launch.program);
        command
            .args(arguments(launch, port))
            .env_clear()
            .envs(environment(key))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if let Some(dir) = launch.program.parent() {
            command.current_dir(dir);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW: no console window flashes up.
            command.creation_flags(0x0800_0000);
        }
        Ok(RuntimeChild {
            inner: Inner::Std(command.spawn()?),
        })
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{CString, OsStr, OsString};
    use std::io;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;
    use std::ptr;

    extern "C" {
        // libSystem, macOS 10.14 and later (the shell needs 10.15). The
        // argument is the address of the spawn attributes, as Chromium
        // (base/process/launch_mac.cc) and Qt's `disclaim` pass it.
        fn responsibility_spawnattrs_setdisclaim(
            attrs: *mut libc::posix_spawnattr_t,
            disclaim: libc::c_int,
        ) -> libc::c_int;
    }

    fn check(code: libc::c_int) -> io::Result<()> {
        if code == 0 {
            Ok(())
        } else {
            Err(io::Error::from_raw_os_error(code))
        }
    }

    fn c_string(text: &OsStr) -> io::Result<CString> {
        CString::new(text.as_bytes())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "a NUL in an argument"))
    }

    pub fn spawn_disclaimed(
        program: &Path,
        args: &[OsString],
        env: &[(OsString, OsString)],
        dir: Option<&Path>,
    ) -> io::Result<libc::pid_t> {
        let path = c_string(program.as_os_str())?;
        let mut argv_owned = vec![path.clone()];
        for arg in args {
            argv_owned.push(c_string(arg)?);
        }
        let mut envp_owned = Vec::new();
        for (name, value) in env {
            let mut pair = name.clone();
            pair.push("=");
            pair.push(value);
            envp_owned.push(c_string(&pair)?);
        }
        let to_ptrs = |owned: &[CString]| -> Vec<*mut libc::c_char> {
            owned
                .iter()
                .map(|c| c.as_ptr().cast_mut())
                .chain(std::iter::once(ptr::null_mut()))
                .collect()
        };
        let argv = to_ptrs(&argv_owned);
        let envp = to_ptrs(&envp_owned);
        let dev_null = c_string(OsStr::new("/dev/null"))?;
        let dir = dir.map(|d| c_string(d.as_os_str())).transpose()?;

        // SAFETY: every pointer handed to libc points into a value that
        // outlives the call (the CStrings and pointer vectors above), and the
        // attributes and file actions are destroyed on every path.
        unsafe {
            let mut attr: libc::posix_spawnattr_t = ptr::null_mut();
            check(libc::posix_spawnattr_init(&mut attr))?;
            let mut actions: libc::posix_spawn_file_actions_t = ptr::null_mut();
            if let Err(error) = check(libc::posix_spawn_file_actions_init(&mut actions)) {
                libc::posix_spawnattr_destroy(&mut attr);
                return Err(error);
            }
            let spawned = (|| {
                let mut all: libc::sigset_t = std::mem::zeroed();
                libc::sigfillset(&mut all);
                check(libc::posix_spawnattr_setsigdefault(&mut attr, &all))?;
                let mut none: libc::sigset_t = std::mem::zeroed();
                libc::sigemptyset(&mut none);
                check(libc::posix_spawnattr_setsigmask(&mut attr, &none))?;
                let flags = libc::POSIX_SPAWN_CLOEXEC_DEFAULT
                    | libc::POSIX_SPAWN_SETSIGDEF
                    | libc::POSIX_SPAWN_SETSIGMASK;
                check(libc::posix_spawnattr_setflags(
                    &mut attr,
                    flags as libc::c_short,
                ))?;
                check(responsibility_spawnattrs_setdisclaim(&mut attr, 1))?;
                for fd in 0..3 {
                    let mode = if fd == 0 {
                        libc::O_RDONLY
                    } else {
                        libc::O_WRONLY
                    };
                    check(libc::posix_spawn_file_actions_addopen(
                        &mut actions,
                        fd,
                        dev_null.as_ptr(),
                        mode,
                        0,
                    ))?;
                }
                if let Some(dir) = &dir {
                    check(libc::posix_spawn_file_actions_addchdir_np(
                        &mut actions,
                        dir.as_ptr(),
                    ))?;
                }
                let mut pid: libc::pid_t = 0;
                check(libc::posix_spawn(
                    &mut pid,
                    path.as_ptr(),
                    &actions,
                    &attr,
                    argv.as_ptr(),
                    envp.as_ptr(),
                ))?;
                Ok(pid)
            })();
            libc::posix_spawn_file_actions_destroy(&mut actions);
            libc::posix_spawnattr_destroy(&mut attr);
            spawned
        }
    }
}

/// What a `GET /health` answered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Health {
    /// Nothing answered.
    Silent,
    /// Listening, the model still loading (`503`).
    Loading,
    /// Ready (`200`).
    Ready,
    /// Something answered that is not the runtime.
    Other,
}

/// Read a health answer's status line.
pub fn health_of(answer: &str) -> Health {
    let status = answer
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1));
    match status {
        Some("200") => Health::Ready,
        Some("503") => Health::Loading,
        Some(_) => Health::Other,
        None => Health::Silent,
    }
}

/// Ask the runtime's health route (public, no key needed).
pub fn ask_health(addr: SocketAddr) -> Health {
    let timeout = Duration::from_secs(2);
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return Health::Silent;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let request = format!(
        "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nUser-Agent: sovrium-desktop\r\n\r\n",
        addr.port()
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return Health::Silent;
    }
    let mut raw = Vec::new();
    let _ = stream.take(4096).read_to_end(&mut raw);
    health_of(&String::from_utf8_lossy(&raw))
}

/// Why a start failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StartFailure {
    /// The program could not be started.
    Spawn(String),
    /// It ended before it listened (a taken port, a model it cannot read).
    Ended,
    /// It did not listen in time.
    Silent,
    /// Something else answers on its port.
    NotTheRuntime,
}

/// Wait until the runtime listens on `addr` (loading or ready), it ends,
/// `within` passes, or `give_up` says so (Sovrium is quitting).
pub fn wait_listening(
    child: &mut RuntimeChild,
    addr: SocketAddr,
    within: Duration,
    give_up: impl Fn() -> bool,
) -> Result<Health, StartFailure> {
    let started = Instant::now();
    loop {
        if give_up() {
            return Err(StartFailure::Silent);
        }
        if !child.alive() {
            return Err(StartFailure::Ended);
        }
        match ask_health(addr) {
            Health::Loading => return Ok(Health::Loading),
            Health::Ready => return Ok(Health::Ready),
            Health::Other => return Err(StartFailure::NotTheRuntime),
            Health::Silent => {}
        }
        if started.elapsed() > within {
            return Err(StartFailure::Silent);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Stop the runtime: a graceful signal, a grace, then a kill.
#[cfg_attr(not(unix), allow(unused_mut))]
pub fn stop(mut child: RuntimeChild) {
    #[cfg(unix)]
    {
        if child.alive() {
            child.signal(libc::SIGTERM);
        }
        let until = Instant::now() + STOP_GRACE;
        while Instant::now() < until {
            if !child.alive() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if child.alive() {
            log::warn!("the own runtime did not stop within its grace; killing it");
        }
    }
    child.kill_and_reap();
}

/// The address a runtime on `port` answers at, for the builder: the
/// OpenAI-compatible root.
pub fn base_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/v1")
}

/// Whether a path names an existing file (the program or the model).
pub fn present(path: &Path) -> bool {
    path.is_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn launch() -> Launch {
        Launch {
            program: PathBuf::from("/data/own-runtime/runtime/b1-macos-aarch64/llama-server"),
            model_path: PathBuf::from("/data/own-runtime/models/abc.gguf"),
            alias: "ministral-3:8b".into(),
            context_tokens: 16384,
        }
    }

    #[test]
    fn the_runtime_listens_on_loopback_with_its_extras_off_and_no_key_on_the_line() {
        let args: Vec<String> = arguments(&launch(), 40123)
            .into_iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        let joined = args.join(" ");
        assert!(
            joined.starts_with("--host 127.0.0.1 --port 40123 "),
            "{joined}"
        );
        for flag in ["--no-ui", "--no-slots", "--offline", "--jinja"] {
            assert!(args.iter().any(|a| a == flag), "{flag} is missing");
        }
        assert!(joined.contains("--cors-origins localhost"));
        assert!(joined.ends_with("--model /data/own-runtime/models/abc.gguf"));
        for refused in [
            "--api-key",
            "--tools",
            "--agent",
            "--connect",
            "0.0.0.0",
            "-hf",
        ] {
            assert!(
                !args.iter().any(|a| a == refused),
                "{refused} is on the line"
            );
        }
    }

    #[test]
    fn the_runtime_gets_its_key_and_none_of_the_shell_s_environment() {
        let vars = environment("k3y");
        assert_eq!(
            vars[0],
            (OsString::from("LLAMA_API_KEY"), OsString::from("k3y"))
        );
        assert!(vars
            .iter()
            .all(|(name, _)| !name.to_string_lossy().starts_with("LLAMA_ARG_")));
        if !cfg!(windows) {
            assert_eq!(vars.len(), 1);
        }
    }

    #[test]
    fn each_start_has_its_own_key() {
        let (a, b) = (fresh_key().unwrap(), fresh_key().unwrap());
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
    }

    #[test]
    fn a_health_answer_is_read_from_its_status() {
        assert_eq!(health_of("HTTP/1.1 200 OK\r\n\r\n{}"), Health::Ready);
        assert_eq!(
            health_of("HTTP/1.1 503 Service Unavailable\r\n"),
            Health::Loading
        );
        assert_eq!(health_of("HTTP/1.1 404 Not Found\r\n"), Health::Other);
        assert_eq!(health_of(""), Health::Silent);
        assert_eq!(base_url(8080), "http://127.0.0.1:8080/v1");
    }

    #[cfg(unix)]
    #[test]
    fn a_child_counts_as_ended_only_when_reaped_or_gone() {
        assert!(reaped(4242, 4242, 0));
        assert!(reaped(-1, 4242, libc::ECHILD));
        assert!(!reaped(0, 4242, 0), "still running");
        assert!(!reaped(-1, 4242, libc::EINTR), "an interrupted call");
        assert!(!reaped(-1, 4242, libc::EINVAL));
        assert!(!reaped(17, 4242, 0), "another pid");
    }

    #[cfg(unix)]
    #[test]
    fn a_started_child_that_exits_is_seen_ended_and_stays_ended() {
        let mut child = spawn(
            &Launch {
                program: PathBuf::from("/usr/bin/true"),
                ..launch()
            },
            free_port().unwrap(),
            "k3y",
        )
        .unwrap();
        let until = Instant::now() + Duration::from_secs(10);
        while child.alive() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(
            !child.alive(),
            "the child that exited is still counted alive"
        );
        assert!(!child.alive());
        stop(child);
    }

    #[cfg(unix)]
    #[test]
    fn a_wait_for_the_end_returns_once_the_child_ends_and_leaves_it_to_be_reaped() {
        let mut child = spawn(
            &Launch {
                program: PathBuf::from("/usr/bin/true"),
                ..launch()
            },
            free_port().unwrap(),
            "k3y",
        )
        .unwrap();
        wait_ended(child.id());
        // Not reaped by the wait: its holder still sees it end, and reaps it.
        assert!(!child.alive());
        stop(child);
    }

    #[test]
    fn a_free_port_is_on_loopback() {
        assert!(free_port().unwrap() > 0);
    }
}
