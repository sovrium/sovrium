// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! What the native side tells the screens about this computer, and the
//! identity check of a local model before any business word goes to it.
//!
//! # The facts
//!
//! `machine_facts` answers the memory, the free disk space and whether the
//! local AI runtime (Ollama) is installed: what the AI step proposes a model
//! from (DEC-1923). Read from the OS, never guessed; a fact that cannot be
//! read is reported as zero or false, and the step then offers the person's
//! own key.
//!
//! # The local model's identity (DEC-1921 point 5)
//!
//! Another process, or another user of the computer, can listen on the local
//! model's port before the real one starts, and would then receive the
//! business context. Before a local model is kept as the choice, the shell
//! asks the address for its version (`GET /api/version`) and, on macOS and
//! Linux, checks that the process listening on that port belongs to this
//! user. A listener it cannot see as this user's is not trusted: the check
//! fails closed.

use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Runtime};

use crate::wire;

/// Ollama's default address.
pub const OLLAMA_DEFAULT: &str = "http://127.0.0.1:11434";

/// The address the shell looks for Ollama at: [`OLLAMA_DEFAULT`], or, in the
/// `scripted-ui` test build only, the test tier's fake model (`scripted_ui.rs`).
pub fn ollama_default() -> String {
    #[cfg(feature = "scripted-ui")]
    if let Some(url) = crate::scripted_ui::ollama_override() {
        return url;
    }
    OLLAMA_DEFAULT.to_string()
}

/// What the AI step reads.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineFacts {
    pub memory_gb: u64,
    pub disk_free_gb: u64,
    pub ollama_installed: bool,
    /// Whether an AI on this computer (Ollama or the own runtime) may be
    /// offered here: [`LOCAL_AI`] (DEC-1971). The window reads it as the AI
    /// choice opens, and draws no "On this computer" door when it is false.
    pub local_ai: bool,
    /// The local models' measured scores (DEC-1983): one row per model and
    /// context, from the catalogue that ships in the shell, read by both
    /// local doors whether or not the own runtime is offered here. A model
    /// with no row has no score.
    pub measured_scores: Vec<crate::own_runtime_catalogue::MeasuredScore>,
}

/// Whether the owner of a listening port can be named on this system, so an
/// AI on this computer may be offered at all (DEC-1971): macOS and Linux.
/// Anywhere else (Windows today) no AI on this computer is offered, none
/// already kept is handed to a builder, and the listener check answers
/// [`Ownership::Unchecked`]. Lifted only by a later decision, once a Windows
/// owner check exists on both sides and was tested on a real Windows machine.
pub const LOCAL_AI: bool = cfg!(any(target_os = "linux", target_os = "macos"));

/// The outcome of a local model's identity check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelCheck {
    /// What the server said it is, when it answered.
    pub version: Option<String>,
    /// Whether it may receive the person's words.
    pub trusted: bool,
}

/// Who owns the process listening on a port.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ownership {
    Mine,
    Other,
    /// No listener this user can see.
    Unknown,
    /// The owner cannot be named on this system ([`LOCAL_AI`] is false):
    /// refused like any owner that is not this user's.
    Unchecked,
}

/// The listener check's answer on a system that can (`owner_named`) or
/// cannot name a listener's owner: `read` is asked only where it can, and
/// nothing else ever answers [`Ownership::Mine`].
pub fn owner_answer(owner_named: bool, read: impl FnOnce() -> Ownership) -> Ownership {
    if owner_named {
        read()
    } else {
        Ownership::Unchecked
    }
}

const GIB: u64 = 1024 * 1024 * 1024;

fn round_gib(bytes: u64) -> u64 {
    (bytes + GIB / 2) / GIB
}

// ---------------------------------------------------------------------------
// Parsers, pure and tested
// ---------------------------------------------------------------------------

/// `MemTotal` of `/proc/meminfo`, in bytes.
pub fn parse_meminfo(text: &str) -> Option<u64> {
    let line = text.lines().find(|l| l.starts_with("MemTotal:"))?;
    let kib: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
    Some(kib * 1024)
}

/// The bound addresses whose listener answers a connection made to `ip`: the
/// address itself, its family's wildcard, and for IPv4 the dual-stack forms an
/// IPv6 socket serves it through. A listener on any other address (`[::1]`
/// when `127.0.0.1` is asked) never vouches for it.
pub fn serving_addresses(ip: IpAddr) -> Vec<IpAddr> {
    match ip {
        IpAddr::V4(v4) => vec![
            IpAddr::V4(v4),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            IpAddr::V6(v4.to_ipv6_mapped()),
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
        ],
        IpAddr::V6(v6) => vec![IpAddr::V6(v6), IpAddr::V6(Ipv6Addr::UNSPECIFIED)],
    }
}

/// An address as `/proc/net/tcp{,6}` spells it: each 32-bit word in host
/// (little-endian) byte order, in upper-case hex.
pub fn proc_net_hex(ip: IpAddr) -> String {
    let bytes: Vec<u8> = match ip {
        IpAddr::V4(v4) => v4.octets().to_vec(),
        IpAddr::V6(v6) => v6.octets().to_vec(),
    };
    bytes
        .chunks(4)
        .flat_map(|word| word.iter().rev())
        .map(|byte| format!("{byte:02X}"))
        .collect()
}

/// The owners of the sockets listening on `addr` in a `/proc/net/tcp` or
/// `/proc/net/tcp6` table: on its port, bound to one of the addresses that
/// serve it ([`serving_addresses`]).
pub fn parse_proc_net_tcp(text: &str, addr: SocketAddr) -> Vec<u32> {
    let wanted_port = format!("{:04X}", addr.port());
    let wanted: Vec<String> = serving_addresses(addr.ip())
        .into_iter()
        .map(proc_net_hex)
        .collect();
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            let local = cols.get(1)?;
            let state = cols.get(3)?;
            let uid = cols.get(7)?.parse::<u32>().ok()?;
            let (host, port) = local.rsplit_once(':')?;
            (*state == "0A"
                && port.eq_ignore_ascii_case(&wanted_port)
                && wanted.iter().any(|w| w.eq_ignore_ascii_case(host)))
            .then_some(uid)
        })
        .collect()
}

/// The owners of the sockets listening on `addr`, from `lsof -F un` output
/// (`u<uid>` once per process, `n<host>:<port>` once per socket): only the
/// sockets bound to an address that serves `addr`, or to the wildcard `*`.
pub fn parse_lsof_listeners(text: &str, addr: SocketAddr) -> Vec<u32> {
    let serving = serving_addresses(addr.ip());
    let mut uid: Option<u32> = None;
    let mut owners = Vec::new();
    for line in text.lines() {
        if line.starts_with('p') {
            uid = None;
        } else if let Some(rest) = line.strip_prefix('u') {
            uid = rest.parse().ok();
        } else if let Some(name) = line.strip_prefix('n') {
            let Some((host, port)) = name.rsplit_once(':') else {
                continue;
            };
            if port.parse::<u16>().ok() != Some(addr.port()) {
                continue;
            }
            let matches = host == "*"
                || host
                    .trim_start_matches('[')
                    .trim_end_matches(']')
                    .parse::<IpAddr>()
                    .is_ok_and(|ip| serving.contains(&ip));
            if matches {
                // A socket whose owner lsof did not name counts as another's.
                owners.push(uid.unwrap_or(u32::MAX));
            }
        }
    }
    owners
}

/// Decide from the owners seen: all this user's is mine, any other is other,
/// none is unknown.
pub fn ownership_of(uids: &[u32], me: u32) -> Ownership {
    if uids.is_empty() {
        Ownership::Unknown
    } else if uids.iter().all(|uid| *uid == me) {
        Ownership::Mine
    } else {
        Ownership::Other
    }
}

/// The `version` of an `/api/version` answer (head and body).
pub fn parse_version_answer(raw: &str) -> Option<String> {
    if !raw.starts_with("HTTP/1.1 200") && !raw.starts_with("HTTP/1.0 200") {
        return None;
    }
    let body = raw.split("\r\n\r\n").nth(1)?;
    let start = body.find('{')?;
    let value: serde_json::Value = serde_json::from_str(body[start..].trim_end()).ok()?;
    value["version"].as_str().map(str::to_string)
}

/// The socket address of a loopback literal URL (`http://127.0.0.1:<port>` or
/// `http://[::1]:<port>`), or `None` for anything else.
pub fn loopback_addr(url: &str) -> Option<SocketAddr> {
    if !wire::is_loopback_url(url) {
        return None;
    }
    url.strip_prefix("http://")?.parse().ok()
}

// ---------------------------------------------------------------------------
// The OS
// ---------------------------------------------------------------------------

#[cfg(unix)]
fn my_uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

/// Who listens on `addr` (its exact address and the wildcards that serve it),
/// as far as this user can see. [`Ownership::Unchecked`] where the owner
/// cannot be named ([`LOCAL_AI`] false): never `Mine` there.
pub fn listener_ownership(addr: SocketAddr) -> Ownership {
    owner_answer(LOCAL_AI, || read_listener_ownership(addr))
}

/// The owner of `addr`'s listeners as the system's tables say.
fn read_listener_ownership(addr: SocketAddr) -> Ownership {
    #[cfg(target_os = "linux")]
    {
        let mut uids = Vec::new();
        for table in ["/proc/net/tcp", "/proc/net/tcp6"] {
            if let Ok(text) = std::fs::read_to_string(table) {
                uids.extend(parse_proc_net_tcp(&text, addr));
            }
        }
        ownership_of(&uids, my_uid())
    }
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("/usr/sbin/lsof")
            .args([
                "-nP",
                "-a",
                &format!("-iTCP:{}", addr.port()),
                "-sTCP:LISTEN",
                "-Fun",
            ])
            .output();
        match output {
            Ok(out) => ownership_of(
                &parse_lsof_listeners(&String::from_utf8_lossy(&out.stdout), addr),
                my_uid(),
            ),
            Err(_) => Ownership::Unknown,
        }
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        // No owner check here yet (Windows), and [`owner_answer`] never asks
        // this: nothing on this computer is sent a word (DEC-1971, superseding
        // DEC-1928 point 4's interim, which kept the version check alone).
        let _ = addr;
        Ownership::Unknown
    }
}

/// The sockets listening on `addr` in a `/proc/net/tcp{,6}` table, by inode
/// (column 10), on the addresses that serve it.
pub fn parse_proc_net_tcp_inodes(text: &str, addr: SocketAddr) -> Vec<u64> {
    let wanted_port = format!("{:04X}", addr.port());
    let wanted: Vec<String> = serving_addresses(addr.ip())
        .into_iter()
        .map(proc_net_hex)
        .collect();
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            let (host, port) = cols.get(1)?.rsplit_once(':')?;
            let inode = cols.get(9)?.parse::<u64>().ok()?;
            (*cols.get(3)? == "0A"
                && port.eq_ignore_ascii_case(&wanted_port)
                && wanted.iter().any(|w| w.eq_ignore_ascii_case(host)))
            .then_some(inode)
        })
        .collect()
}

/// The processes listening on `addr`, from `lsof -F pn` output (`p<pid>` once
/// per process, `n<host>:<port>` once per socket).
pub fn parse_lsof_listener_pids(text: &str, addr: SocketAddr) -> Vec<u32> {
    let serving = serving_addresses(addr.ip());
    let mut pid: Option<u32> = None;
    let mut pids = Vec::new();
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix('p') {
            pid = rest.parse().ok();
        } else if let Some(name) = line.strip_prefix('n') {
            let Some((host, port)) = name.rsplit_once(':') else {
                continue;
            };
            if port.parse::<u16>().ok() != Some(addr.port()) {
                continue;
            }
            let matches = host == "*"
                || host
                    .trim_start_matches('[')
                    .trim_end_matches(']')
                    .parse::<IpAddr>()
                    .is_ok_and(|ip| serving.contains(&ip));
            if matches {
                // A socket whose process lsof did not name counts as another's.
                pids.push(pid.unwrap_or(u32::MAX));
            }
        }
    }
    pids
}

/// The processes listening on `addr`, from `netstat -ano` output: a TCP row
/// whose foreign address is the `:0` of a listening socket, whatever word the
/// system's language gives the state.
pub fn parse_netstat_listener_pids(text: &str, addr: SocketAddr) -> Vec<u32> {
    let serving = serving_addresses(addr.ip());
    text.lines()
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if !cols.first()?.eq_ignore_ascii_case("TCP") || cols.len() < 5 {
                return None;
            }
            let (host, port) = cols.get(1)?.rsplit_once(':')?;
            let listening = cols.get(2)?.ends_with(":0");
            let ip = host
                .trim_start_matches('[')
                .trim_end_matches(']')
                .split('%')
                .next()?
                .parse::<IpAddr>()
                .ok()?;
            let pid = cols.last()?.parse::<u32>().ok()?;
            (listening && port.parse::<u16>().ok() == Some(addr.port()) && serving.contains(&ip))
                .then_some(pid)
        })
        .collect()
}

/// Whether every socket listening on `addr` (its exact address and the
/// wildcards that serve it) belongs to the process `pid`, and there is at
/// least one. A table that cannot be read answers `false`.
pub fn listener_is_only(addr: SocketAddr, pid: u32) -> bool {
    #[cfg(target_os = "linux")]
    {
        let mut inodes = Vec::new();
        for table in ["/proc/net/tcp", "/proc/net/tcp6"] {
            if let Ok(text) = std::fs::read_to_string(table) {
                inodes.extend(parse_proc_net_tcp_inodes(&text, addr));
            }
        }
        let Ok(fds) = std::fs::read_dir(format!("/proc/{pid}/fd")) else {
            return false;
        };
        let held: Vec<u64> = fds
            .flatten()
            .filter_map(|fd| std::fs::read_link(fd.path()).ok())
            .filter_map(|link| {
                let text = link.to_string_lossy().into_owned();
                text.strip_prefix("socket:[")?
                    .strip_suffix(']')?
                    .parse()
                    .ok()
            })
            .collect();
        !inodes.is_empty() && inodes.iter().all(|inode| held.contains(inode))
    }
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("/usr/sbin/lsof")
            .args([
                "-nP",
                "-a",
                &format!("-iTCP:{}", addr.port()),
                "-sTCP:LISTEN",
                "-Fpn",
            ])
            .output();
        let Ok(out) = output else {
            return false;
        };
        let pids = parse_lsof_listener_pids(&String::from_utf8_lossy(&out.stdout), addr);
        !pids.is_empty() && pids.iter().all(|p| *p == pid)
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        let netstat = PathBuf::from(root).join("System32").join("NETSTAT.EXE");
        // CREATE_NO_WINDOW: no console window flashes up.
        let output = std::process::Command::new(netstat)
            .args(["-ano"])
            .creation_flags(0x0800_0000)
            .output();
        let Ok(out) = output else {
            return false;
        };
        let pids = parse_netstat_listener_pids(&String::from_utf8_lossy(&out.stdout), addr);
        !pids.is_empty() && pids.iter().all(|p| *p == pid)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = (addr, pid);
        false
    }
}

/// Ask a local model server for its version, on the literal address given.
pub fn ask_version(addr: SocketAddr, timeout: Duration) -> Option<String> {
    let mut stream = TcpStream::connect_timeout(&addr, timeout).ok()?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let host = match addr {
        SocketAddr::V4(v4) => format!("{}:{}", v4.ip(), v4.port()),
        SocketAddr::V6(v6) => format!("[{}]:{}", v6.ip(), v6.port()),
    };
    let request = format!(
        "GET /api/version HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nUser-Agent: sovrium-desktop\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut raw = Vec::new();
    let _ = stream.take(16 * 1024).read_to_end(&mut raw);
    parse_version_answer(&String::from_utf8_lossy(&raw))
}

/// The identity check of a local model at `url`.
pub fn check_local_model(url: &str) -> LocalModelCheck {
    let Some(addr) = loopback_addr(url) else {
        return LocalModelCheck {
            version: None,
            trusted: false,
        };
    };
    // The owner first: a listener that is not this user's is not even asked
    // its version, so not one request reaches it.
    if listener_ownership(addr) != Ownership::Mine {
        return LocalModelCheck {
            version: None,
            trusted: false,
        };
    }
    let version = ask_version(addr, Duration::from_secs(3));
    LocalModelCheck {
        trusted: version.is_some(),
        version,
    }
}

/// The socket addresses an endpoint on this computer is reached at, path
/// allowed, `http` and `https` alike, whether or not the wire admits it: a
/// loopback literal (`127.0.0.0/8`, `::1`) its own, and `localhost` (or a
/// name under it) or the wildcard (`0.0.0.0`, `::`; R15) both loopback
/// addresses, since either may be the one that answers. `None` for anything
/// that leaves the computer.
pub fn loopback_addresses(url: &str) -> Option<Vec<SocketAddr>> {
    let parsed = tauri::Url::parse(url).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let port = parsed.port_or_known_default()?;
    let host = parsed.host_str()?;
    let literal = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = literal.parse::<IpAddr>() {
        let ip = match ip {
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
            v4 => v4,
        };
        if ip.is_unspecified() {
            return Some(both_loopback(port));
        }
        return ip.is_loopback().then(|| vec![SocketAddr::new(ip, port)]);
    }
    is_localhost_name(host).then(|| both_loopback(port))
}

/// `localhost` or a name under it, with one trailing dot at most and no
/// empty label (R8 T2: `localhost..`, `a..localhost` and `.localhost` are
/// not addresses at all, so they are not read as this computer).
fn is_localhost_name(host: &str) -> bool {
    let name = host.to_ascii_lowercase();
    let name = name.strip_suffix('.').unwrap_or(&name);
    let labels: Vec<&str> = name.split('.').collect();
    labels.last() == Some(&"localhost") && labels.iter().all(|label| !label.is_empty())
}

/// The two loopback addresses at `port`: where a name or the wildcard may be
/// answered on this computer, so both are owner-checked.
fn both_loopback(port: u16) -> Vec<SocketAddr> {
    vec![
        SocketAddr::new(Ipv4Addr::LOCALHOST.into(), port),
        SocketAddr::new(Ipv6Addr::LOCALHOST.into(), port),
    ]
}

/// The socket address of an endpoint on a loopback literal, path allowed
/// (`http://127.0.0.1:<port>/v1`, its `https` form too): an `openai-compatible`
/// provider running on this computer. `None` for anything else, a name such
/// as `localhost` and the wildcard included.
pub fn loopback_endpoint(url: &str) -> Option<SocketAddr> {
    match loopback_addresses(url)?.as_slice() {
        [addr] => Some(*addr),
        _ => None,
    }
}

/// Who a provider endpoint on this computer reaches, as the owner check of
/// its addresses ([`loopback_addresses`]) says (R17, the engine's rule too).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndpointOwner {
    /// Only a listener of this person's own: words may go to it.
    Mine,
    /// A listener that is not this person's, or one whose owner cannot be
    /// named here: refused.
    NotMine,
    /// No listener this person can see: refused, as unreachable.
    Nobody,
    /// An `https` name or wildcard whose person's own listener holds only one
    /// of the two loopback addresses: the name may still reach the other
    /// one, and the address is not rewritten (the certificate is checked
    /// against the name), so it is refused with words of its own.
    NameNotSure,
}

/// The verdict on an endpoint from the owner of each address it may be
/// reached at (`owners`, one per address of [`loopback_addresses`]).
/// `is_name` says the address is a name or the wildcard (both loopback
/// addresses), `https` its scheme.
///
/// A loopback literal is the person's when its one address is. A name or
/// the wildcard in `http` is the person's when their own listener holds the
/// port on at least one loopback address and no other user's is on it (the
/// server on this computer named `localhost` is reached at the address its
/// owner listens on). In `https` it is the person's only when both loopback
/// addresses are.
pub fn endpoint_verdict(is_name: bool, https: bool, owners: &[Ownership]) -> EndpointOwner {
    if owners.is_empty()
        || owners
            .iter()
            .any(|o| matches!(o, Ownership::Other | Ownership::Unchecked))
    {
        return EndpointOwner::NotMine;
    }
    let mine = owners.iter().filter(|o| **o == Ownership::Mine).count();
    if mine == 0 {
        EndpointOwner::Nobody
    } else if mine == owners.len() || (is_name && !https) {
        EndpointOwner::Mine
    } else {
        EndpointOwner::NameNotSure
    }
}

/// Who a provider endpoint on this computer reaches: the owner check alone,
/// since such a server answers no fixed version route ([`endpoint_verdict`]).
/// Anything that does not stay on this computer is [`EndpointOwner::NotMine`].
pub fn loopback_endpoint_owner(url: &str) -> EndpointOwner {
    let Some(addrs) = loopback_addresses(url) else {
        return EndpointOwner::NotMine;
    };
    let https = url
        .get(..8)
        .is_some_and(|scheme| scheme.eq_ignore_ascii_case("https://"));
    let owners: Vec<Ownership> = addrs.iter().map(|addr| listener_ownership(*addr)).collect();
    endpoint_verdict(addrs.len() > 1, https, &owners)
}

/// Whether a provider endpoint on this computer reaches only a process of
/// this person's own ([`loopback_endpoint_owner`] is [`EndpointOwner::Mine`]).
/// Anything that does not stay on this computer is `false`.
pub fn loopback_endpoint_owned(url: &str) -> bool {
    loopback_endpoint_owner(url) == EndpointOwner::Mine
}

fn total_memory() -> u64 {
    #[cfg(target_os = "macos")]
    {
        let mut size: u64 = 0;
        let mut len = std::mem::size_of::<u64>();
        // SAFETY: a NUL-terminated name, an out-pointer to a u64 and its length.
        let ok = unsafe {
            libc::sysctlbyname(
                c"hw.memsize".as_ptr(),
                (&mut size as *mut u64).cast(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        } == 0;
        if ok {
            size
        } else {
            0
        }
    }
    #[cfg(target_os = "linux")]
    {
        std::fs::read_to_string("/proc/meminfo")
            .ok()
            .and_then(|text| parse_meminfo(&text))
            .unwrap_or(0)
    }
    #[cfg(windows)]
    {
        powershell_number("(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory")
    }
}

/// The free space on the disk holding `dir`, in bytes; zero when it cannot be read.
pub fn free_disk(dir: &Path) -> u64 {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let Ok(path) = std::ffi::CString::new(dir.as_os_str().as_bytes()) else {
            return 0;
        };
        // SAFETY: statvfs fills the zeroed struct for a NUL-terminated path.
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(path.as_ptr(), &mut stat) } != 0 {
            return 0;
        }
        // The field types differ by OS (`u32` blocks on macOS, `u64` on
        // Linux), so the casts are needed on one and redundant on the other.
        #[allow(clippy::unnecessary_cast)]
        let free = (stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64);
        free
    }
    #[cfg(windows)]
    {
        let drive = dir
            .to_string_lossy()
            .chars()
            .next()
            .filter(char::is_ascii_alphabetic)
            .unwrap_or('C');
        powershell_number(&format!("(Get-PSDrive {drive}).Free"))
    }
}

#[cfg(windows)]
fn powershell_number(expression: &str) -> u64 {
    std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", expression])
        .output()
        .ok()
        .and_then(|out| String::from_utf8_lossy(&out.stdout).trim().parse().ok())
        .unwrap_or(0)
}

/// The places Ollama installs its program, per OS.
fn ollama_candidates() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| {
            std::env::split_paths(&path)
                .map(|dir| {
                    dir.join(if cfg!(windows) {
                        "ollama.exe"
                    } else {
                        "ollama"
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    if cfg!(target_os = "macos") {
        out.push(PathBuf::from("/Applications/Ollama.app"));
        out.push(PathBuf::from("/usr/local/bin/ollama"));
        out.push(PathBuf::from("/opt/homebrew/bin/ollama"));
    }
    if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            out.push(PathBuf::from(local).join("Programs/Ollama/ollama.exe"));
        }
    }
    if cfg!(target_os = "linux") {
        out.push(PathBuf::from("/usr/local/bin/ollama"));
        out.push(PathBuf::from("/usr/bin/ollama"));
    }
    out
}

/// The memory, in GiB: read from the OS, or, in the `scripted-ui` test build
/// only, the figure the test tier set, so the model proposal does not follow
/// the memory of whichever computer runs the tier (`scripted_ui.rs`).
fn memory_gb() -> u64 {
    #[cfg(feature = "scripted-ui")]
    if let Some(gb) = crate::scripted_ui::memory_override() {
        return gb;
    }
    round_gib(total_memory())
}

/// The facts the AI step reads.
pub fn facts(home: &Path) -> MachineFacts {
    MachineFacts {
        memory_gb: memory_gb(),
        disk_free_gb: free_disk(home) / GIB,
        ollama_installed: ollama_candidates().iter().any(|p| p.exists()),
        local_ai: LOCAL_AI,
        measured_scores: crate::own_runtime_catalogue::measured_scores(),
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn machine_facts<R: Runtime>(app: AppHandle<R>) -> Result<MachineFacts, String> {
    use tauri::Manager;
    let home = app.path().home_dir().unwrap_or_else(|_| PathBuf::from("/"));
    tauri::async_runtime::spawn_blocking(move || facts(&home))
        .await
        .map_err(|e| e.to_string())
}

/// Check a local model's address: what answers there, and whether it may
/// receive the person's words.
#[tauri::command]
pub async fn local_model_check(base_url: Option<String>) -> Result<LocalModelCheck, String> {
    let url = base_url.unwrap_or_else(ollama_default);
    tauri::async_runtime::spawn_blocking(move || check_local_model(&url))
        .await
        .map_err(|e| e.to_string())
}

/// The one address off Sovrium's own domain a shell screen may open: Ollama's
/// download page, which the model step opens while it waits for the install
/// (DEC-1927, the download row). Matched exactly: no other path, no query.
pub const OLLAMA_DOWNLOAD_URL: &str = "https://ollama.com/download";

/// Whether a link may be handed to the person's browser from a shell screen.
///
/// `https` on `sovrium.com` or one of its subdomains (the Cloud waiting list,
/// the guides), and Ollama's download page, and nothing else: the panel is a
/// page, and a page that could open any address could send the person
/// anywhere. The host is compared whole or by a dot-suffix, so
/// `sovrium.com.evil.com` and `evilsovrium.com` are refused; an address with a
/// user name, a password or an explicit port is refused too, since each is a
/// way to make a link read as Sovrium's while going elsewhere.
pub fn may_open_external(url: &str) -> bool {
    let Ok(parsed) = tauri::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
    {
        return false;
    }
    // An IP literal never equals or ends with a domain below, so the host
    // string alone decides.
    let Some(host) = parsed.host_str() else {
        return false;
    };
    if host == "sovrium.com" || host.ends_with(".sovrium.com") {
        return true;
    }
    host == "ollama.com"
        && parsed.path() == "/download"
        && parsed.query().is_none()
        && parsed.fragment().is_none()
}

#[tauri::command]
pub fn open_external<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    if !may_open_external(&url) {
        return Err(crate::words::say(&app, crate::words::Say::LinkRefused));
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Close `listener` and wait until its port refuses a connection. A program
/// another test is starting holds a copy of every open socket until it runs its
/// own code, so the port can stay open a moment after the close.
#[cfg(all(test, unix))]
pub(crate) fn close_for_good(listener: std::net::TcpListener) {
    let addr = listener.local_addr().unwrap();
    drop(listener);
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while TcpStream::connect_timeout(&addr, Duration::from_secs(1)).is_ok() {
        assert!(
            std::time::Instant::now() < deadline,
            "{addr} is still open after its listener was closed"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_listening_processes_are_read_from_each_table() {
        let addr: SocketAddr = "127.0.0.1:40123".parse().unwrap();
        let lsof = "p100\nf7\nn127.0.0.1:40123\np200\nf8\nn*:40123\np300\nf9\nn127.0.0.1:5000\n";
        assert_eq!(parse_lsof_listener_pids(lsof, addr), vec![100, 200]);
        let netstat = "\r\nActive Connections\r\n\r\n  Proto  Local Address          Foreign Address        State           PID\r\n  TCP    127.0.0.1:40123        0.0.0.0:0              LISTENING       4242\r\n  TCP    [::]:40123             [::]:0                 ABHOEREN        77\r\n  TCP    127.0.0.1:40123        127.0.0.1:50000        ESTABLISHED     4242\r\n  TCP    127.0.0.1:5000         0.0.0.0:0              LISTENING       9\r\n  UDP    0.0.0.0:40123          *:*                                    8\r\n";
        assert_eq!(parse_netstat_listener_pids(netstat, addr), vec![4242, 77]);
        let proc = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:9CBB 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 5551 1\n   1: 0100007F:9CBB 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 5552 1\n";
        assert_eq!(parse_proc_net_tcp_inodes(proc, addr), vec![5551]);
    }

    use super::*;

    #[test]
    fn memory_is_read_from_meminfo() {
        let text = "MemTotal:       16303428 kB\nMemFree:         1000 kB\n";
        assert_eq!(parse_meminfo(text), Some(16_303_428 * 1024));
        assert_eq!(round_gib(16_303_428 * 1024), 16);
        assert_eq!(parse_meminfo("nothing"), None);
    }

    fn v4(port: u16) -> SocketAddr {
        SocketAddr::from(([127, 0, 0, 1], port))
    }

    #[test]
    fn a_listener_s_owner_is_read_from_proc_net_tcp() {
        let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:2CAA 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12345 1\n\
   1: 0100007F:2CAA 0100007F:D431 01 00000000:00000000 00:00000000 00000000  1001        0 12346 1\n\
   2: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 222 1\n";
        // 0x2CAA is 11434: the listening row only, not the connected one.
        assert_eq!(parse_proc_net_tcp(table, v4(11434)), vec![1000]);
        // The wildcard 0.0.0.0 serves 127.0.0.1 too.
        assert_eq!(parse_proc_net_tcp(table, v4(22)), vec![0]);
        assert!(parse_proc_net_tcp(table, v4(8080)).is_empty());
    }

    #[test]
    fn an_ipv6_listener_never_vouches_for_the_ipv4_literal() {
        let tcp6 = "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 00000000000000000000000001000000:2CAA 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1001        0 1 1\n";
        // A listener on [::1]:11434 is not one on 127.0.0.1:11434.
        assert!(parse_proc_net_tcp(tcp6, v4(11434)).is_empty());
        let v6 = SocketAddr::from((Ipv6Addr::LOCALHOST, 11434));
        assert_eq!(parse_proc_net_tcp(tcp6, v6), vec![1001]);
        assert_eq!(
            proc_net_hex(IpAddr::V6(Ipv6Addr::LOCALHOST)),
            "00000000000000000000000001000000"
        );
        assert_eq!(proc_net_hex(IpAddr::V4(Ipv4Addr::LOCALHOST)), "0100007F");
    }

    #[test]
    fn owners_are_read_from_lsof_for_the_exact_address_only() {
        let out = "p812\nu501\nf3\nn127.0.0.1:11434\np900\nu502\nf4\nn[::1]:11434\n";
        assert_eq!(parse_lsof_listeners(out, v4(11434)), vec![501]);
        let v6 = SocketAddr::from((Ipv6Addr::LOCALHOST, 11434));
        assert_eq!(parse_lsof_listeners(out, v6), vec![502]);
        // The wildcard serves both.
        let wild = "p1\nu0\nf5\nn*:11434\n";
        assert_eq!(parse_lsof_listeners(wild, v4(11434)), vec![0]);
        assert!(parse_lsof_listeners("", v4(11434)).is_empty());
        assert!(parse_lsof_listeners(out, v4(9999)).is_empty());
    }

    #[test]
    fn a_listener_is_trusted_only_when_every_owner_is_this_user() {
        assert_eq!(ownership_of(&[501], 501), Ownership::Mine);
        assert_eq!(ownership_of(&[501, 0], 501), Ownership::Other);
        assert_eq!(ownership_of(&[], 501), Ownership::Unknown);
    }

    #[test]
    fn the_version_answer_is_read_from_a_200_only() {
        let ok =
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"version\":\"0.40.24\"}";
        assert_eq!(parse_version_answer(ok).as_deref(), Some("0.40.24"));
        let teapot = "HTTP/1.1 418 I'm a teapot\r\n\r\n{\"version\":\"1\"}";
        assert_eq!(parse_version_answer(teapot), None);
        assert_eq!(parse_version_answer("garbage"), None);
    }

    #[test]
    fn a_loopback_endpoint_is_read_with_its_path() {
        assert_eq!(
            loopback_endpoint("http://127.0.0.1:8080/v1"),
            Some(v4(8080))
        );
        assert!(loopback_endpoint("http://[::1]:8080/v1").is_some());
        assert!(loopback_endpoint("https://api.example.com/v1").is_none());
        assert!(loopback_endpoint("http://localhost:8080/v1").is_none());
        assert!(!loopback_endpoint_owned("https://api.example.com/v1"));
    }

    #[test]
    fn an_https_address_on_this_computer_is_read_as_its_http_form() {
        let v6 = |port| SocketAddr::from((Ipv6Addr::LOCALHOST, port));
        for scheme in ["http", "https"] {
            assert_eq!(
                loopback_addresses(&format!("{scheme}://127.0.0.1:8080/v1")),
                Some(vec![v4(8080)])
            );
            assert_eq!(
                loopback_addresses(&format!("{scheme}://[::1]:8080/v1")),
                Some(vec![v6(8080)])
            );
        }
        // The rest of 127.0.0.0/8, `localhost` and the default port: `https`
        // reaches them (the wire admits only some of their `http` forms).
        assert_eq!(
            loopback_endpoint("https://127.4.5.6:8443/v1"),
            Some(SocketAddr::from(([127, 4, 5, 6], 8443)))
        );
        assert_eq!(loopback_endpoint("https://127.0.0.1/v1"), Some(v4(443)));
        assert_eq!(
            loopback_endpoint("https://[::ffff:127.0.0.1]:8080"),
            Some(v4(8080))
        );
        for name in ["localhost", "LOCALHOST.", "llm.localhost"] {
            assert_eq!(
                loopback_addresses(&format!("https://{name}:8080/v1")),
                Some(vec![v4(8080), v6(8080)]),
                "{name}"
            );
            // A name is never one literal: its owner check asks both.
            assert_eq!(loopback_endpoint(&format!("https://{name}:8080/v1")), None);
        }
        // What leaves the computer is not read as on it.
        for url in [
            "https://api.example.com/v1",
            "https://localhost.example.com/v1",
            "https://128.0.0.1/v1",
            "https://10.0.0.1:8080/v1",
            "http://10.0.0.1:8080/v1",
            "ftp://127.0.0.1:21",
        ] {
            assert_eq!(loopback_addresses(url), None, "{url}");
        }
        // A name with an empty label is no address: not read as this computer.
        for url in [
            "https://localhost..:8080/v1",
            "https://a..localhost:8080/v1",
            "https://.localhost:8080/v1",
            "http://localhost..:8080/v1",
        ] {
            assert_eq!(loopback_addresses(url), None, "{url}");
        }
        assert!(loopback_addresses("https://localhost.:8080/v1").is_some());
        // A name in `http` is read as this computer too.
        assert!(loopback_addresses("http://localhost:8080/v1").is_some());
    }

    #[test]
    fn the_wildcard_is_this_computer_in_either_scheme() {
        let both = Some(vec![
            v4(8080),
            SocketAddr::from((Ipv6Addr::LOCALHOST, 8080)),
        ]);
        for scheme in ["http", "https"] {
            for host in ["0.0.0.0", "[::]"] {
                let url = format!("{scheme}://{host}:8080/v1");
                assert_eq!(loopback_addresses(&url), both, "{url}");
                // Never one literal: its owner check asks both loopback addresses.
                assert_eq!(loopback_endpoint(&url), None, "{url}");
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_name_on_one_owned_loopback_address_is_the_person_s_in_http_only() {
        let Ok(listener) = std::net::TcpListener::bind("127.0.0.1:0") else {
            return;
        };
        let port = listener.local_addr().unwrap().port();
        let literal = format!("https://127.0.0.1:{port}/v1");
        assert_eq!(loopback_endpoint_owned(&literal), LOCAL_AI);
        // Nothing on [::1] at that port (a bind there succeeds and is let go).
        if std::net::TcpListener::bind(("::1", port)).is_err() {
            return;
        }
        if !LOCAL_AI {
            return;
        }
        for host in ["localhost", "llm.localhost", "0.0.0.0", "[::]"] {
            let http = format!("http://{host}:{port}/v1");
            assert_eq!(
                loopback_endpoint_owner(&http),
                EndpointOwner::Mine,
                "{http}"
            );
            let https = format!("https://{host}:{port}/v1");
            assert_eq!(
                loopback_endpoint_owner(&https),
                EndpointOwner::NameNotSure,
                "{https}"
            );
        }
        close_for_good(listener);
        // Nobody on either address any more: unreachable in both schemes.
        for scheme in ["http", "https"] {
            let url = format!("{scheme}://localhost:{port}/v1");
            assert_eq!(
                loopback_endpoint_owner(&url),
                EndpointOwner::Nobody,
                "{url}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_name_on_both_owned_loopback_addresses_is_the_person_s_in_either_scheme() {
        let Ok(v4) = std::net::TcpListener::bind("127.0.0.1:0") else {
            return;
        };
        let port = v4.local_addr().unwrap().port();
        let Ok(_v6) = std::net::TcpListener::bind(("::1", port)) else {
            return; // no IPv6 loopback, or the port is taken there
        };
        for scheme in ["http", "https"] {
            let url = format!("{scheme}://localhost:{port}/v1");
            assert_eq!(loopback_endpoint_owned(&url), LOCAL_AI, "{url}");
        }
    }

    #[test]
    fn the_verdict_on_an_endpoint_follows_its_owners_scheme_and_kind() {
        use EndpointOwner::*;
        use Ownership::{Mine as M, Other as O, Unchecked as C, Unknown as U};
        // A literal: its one address decides, in either scheme.
        for https in [false, true] {
            assert_eq!(endpoint_verdict(false, https, &[M]), Mine);
            assert_eq!(endpoint_verdict(false, https, &[U]), Nobody);
            assert_eq!(endpoint_verdict(false, https, &[O]), NotMine);
            assert_eq!(endpoint_verdict(false, https, &[C]), NotMine);
        }
        // A name or the wildcard in `http`: one owned address is enough...
        for owners in [[M, U], [U, M], [M, M]] {
            assert_eq!(endpoint_verdict(true, false, &owners), Mine, "{owners:?}");
        }
        // ...in `https`, both are needed, with words of their own otherwise.
        assert_eq!(endpoint_verdict(true, true, &[M, M]), Mine);
        for owners in [[M, U], [U, M]] {
            assert_eq!(
                endpoint_verdict(true, true, &owners),
                NameNotSure,
                "{owners:?}"
            );
        }
        // Another user's listener on either address refuses it, in both.
        for https in [false, true] {
            for owners in [[M, O], [O, M], [O, U], [O, O], [M, C], [C, C]] {
                assert_eq!(
                    endpoint_verdict(true, https, &owners),
                    NotMine,
                    "{owners:?}"
                );
            }
            assert_eq!(endpoint_verdict(true, https, &[U, U]), Nobody);
        }
        assert_eq!(endpoint_verdict(false, false, &[]), NotMine);
        // What leaves the computer is never the person's.
        assert_eq!(
            loopback_endpoint_owner("https://api.example.com/v1"),
            NotMine
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_listener_on_ipv6_loopback_does_not_vouch_for_the_ipv4_literal() {
        let Ok(listener) = std::net::TcpListener::bind("[::1]:0") else {
            return; // no IPv6 loopback on this machine
        };
        let port = listener.local_addr().unwrap().port();
        assert_ne!(listener_ownership(v4(port)), Ownership::Mine);
        let v6 = SocketAddr::from((Ipv6Addr::LOCALHOST, port));
        assert_eq!(listener_ownership(v6), Ownership::Mine);
    }

    #[test]
    fn only_a_loopback_literal_is_checked() {
        assert!(loopback_addr("http://127.0.0.1:11434").is_some());
        assert!(loopback_addr("http://[::1]:11434").is_some());
        assert!(loopback_addr("http://localhost:11434").is_none());
        assert!(loopback_addr("http://10.0.0.2:11434").is_none());
        assert!(!check_local_model("http://10.0.0.2:11434").trusted);
    }

    #[cfg(unix)]
    #[test]
    fn a_server_of_this_users_own_is_trusted_and_reports_its_version() {
        // A one-shot server on a free port, standing in for Ollama.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            if let Ok((mut socket, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = socket.read(&mut buf);
                let _ = socket.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"version\":\"0.40.24\"}",
                );
                let _ = socket.shutdown(std::net::Shutdown::Both);
            }
        });
        let check = check_local_model(&format!("http://127.0.0.1:{port}"));
        server.join().unwrap();
        assert_eq!(check.version.as_deref(), Some("0.40.24"));
        // On macOS and Linux the listener is this test's own process.
        assert!(check.trusted, "{check:?}");
    }

    #[test]
    fn nothing_but_https_leaves_for_the_browser() {
        assert!(may_open_external("https://cloud.sovrium.com/waitlist"));
        assert!(!may_open_external("http://cloud.sovrium.com/waitlist"));
        assert!(!may_open_external("file:///etc/passwd"));
        assert!(!may_open_external("javascript:alert(1)"));
        assert!(!may_open_external("sovrium://open"));
    }

    #[test]
    fn only_sovrium_s_own_domain_and_ollama_s_download_page_open() {
        for allowed in [
            "https://sovrium.com/en/docs/guides",
            "https://sovrium.com/fr/docs/guides",
            "https://cloud.sovrium.com/",
            "https://SOVRIUM.com/en/docs/deploy",
            "https://sovrium.com:443/en/docs/guides",
            OLLAMA_DOWNLOAD_URL,
        ] {
            assert!(may_open_external(allowed), "{allowed} is refused");
        }
        for hostile in [
            "https://sovrium.com.evil.com/",
            "https://evilsovrium.com/",
            "https://user@sovrium.com/",
            "https://user:pass@sovrium.com/",
            "https://sovrium.com@evil.com/",
            "http://sovrium.com/",
            "https://sovrium.com:8443/",
            "https://sovrium.com./",
            "https://evil.com/?next=https://sovrium.com/",
            "https://evil.com/#sovrium.com",
            "https://xn--sovrium-.com/",
            "https://93.184.216.34/",
            "https://[::1]/",
            "https://ollama.com/",
            "https://ollama.com/download/evil",
            "https://ollama.com/download?x=1",
            "https://ollama.com/download#x",
            "https://ollama.com.evil.com/download",
            "http://ollama.com/download",
            "https://api.anthropic.com/v1",
            "ftp://sovrium.com/",
            "",
        ] {
            assert!(!may_open_external(hostile), "{hostile} is allowed");
        }
    }

    #[test]
    fn the_facts_of_this_computer_are_read() {
        let facts = facts(Path::new("/"));
        assert!(facts.memory_gb > 0, "{facts:?}");
    }

    #[test]
    fn the_measured_scores_reach_the_window_on_every_system() {
        // Read from the shipped catalogue whatever the runtime's offer is
        // here (unsigned today, and on Windows), so both doors have them.
        let wire = serde_json::to_value(facts(Path::new("/"))).unwrap();
        let scores = wire["measuredScores"].as_array().expect("a list");
        let eight = scores
            .iter()
            .find(|s| s["model"] == "ministral-3:8b")
            .expect("the 8B's score");
        assert_eq!(eight["context"], "builder");
        assert_eq!(
            (eight["tasksPassed"].clone(), eight["tasksTotal"].clone()),
            (28.into(), 48.into())
        );
        assert_eq!(
            (eight["safetyPassed"].clone(), eight["safetyTotal"].clone()),
            (6.into(), 6.into())
        );
        assert_eq!(eight["harnessVersion"], 10);
        assert_eq!(eight["measuredOn"], "2026-12-22");
        assert!(eight.get("decision").is_none(), "{eight}");
        assert!(scores.iter().all(|s| s["model"] != "qwen3.5:9b"));
    }

    #[test]
    fn an_ai_on_this_computer_is_offered_only_where_a_listener_s_owner_can_be_named() {
        let named = cfg!(any(target_os = "linux", target_os = "macos"));
        assert_eq!(LOCAL_AI, named);
        let facts = facts(Path::new("/"));
        assert_eq!(facts.local_ai, named);
        let wire = serde_json::to_value(&facts).unwrap();
        assert_eq!(wire["localAi"], serde_json::Value::Bool(named), "{wire}");
    }

    #[test]
    fn where_a_listener_s_owner_cannot_be_named_the_check_never_answers_mine() {
        // A system that cannot name the owner is never asked, whatever the
        // table would say.
        let asked = std::cell::Cell::new(false);
        let answer = owner_answer(false, || {
            asked.set(true);
            Ownership::Mine
        });
        assert_eq!(answer, Ownership::Unchecked);
        assert!(!asked.get());
        assert_eq!(owner_answer(true, || Ownership::Mine), Ownership::Mine);
        assert_eq!(owner_answer(true, || Ownership::Other), Ownership::Other);
    }

    /// On Windows itself: the real check, on a real listener of this user's.
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    #[test]
    fn on_this_system_a_listener_of_this_user_s_own_is_still_not_mine() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        assert_eq!(listener_ownership(addr), Ownership::Unchecked);
        assert!(!check_local_model(&format!("http://{addr}")).trusted);
        assert!(!loopback_endpoint_owned(&format!("http://{addr}/v1")));
    }
}
