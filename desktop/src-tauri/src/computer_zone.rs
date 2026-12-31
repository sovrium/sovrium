// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The computer's own time zone, given to the engine it runs
//! (`APP-DESKTOP-USE-MODE-017`).
//!
//! The engine runs in UTC unless `SOVRIUM_TIMEZONE` names a zone: right for a
//! server nobody has set, wrong on a person's own computer, where a list of
//! what is due today would turn over in the middle of the night. So
//! `sidecar::spawn_engine` adds [`engine_zone`] to the environment of the
//! engine it starts, read again at each start.
//!
//! # What wins over the computer's zone
//!
//! Nothing is passed when a zone is already set, blank counting as not set:
//!
//! * in a file of the app's folder the engine reads its environment from
//!   ([`env_files`]). A process variable beats those files, so the shell has
//!   to look before it passes one;
//! * in the environment the shell itself was launched with. The engine
//!   inherits it (`sidecar::inherited_env`), and whoever set it named a zone
//!   on purpose.
//!
//! "Passwords and keys" cannot carry one: every `SOVRIUM_` name is refused
//! there (`app_secrets::is_keepable_name`).
//!
//! # An app never fails to start because of this
//!
//! The engine refuses to start on a zone it does not know, and a computer can
//! name one it does not (a zone newer than the engine, `posixrules`,
//! `right/Europe/Paris`). Only a name listed in [`KNOWN_ZONES`] is passed; any
//! other, or none, passes nothing and the engine keeps its UTC default.

use std::path::Path;

/// The engine's variable for the zone an app runs in.
pub const TIMEZONE_ENV: &str = "SOVRIUM_TIMEZONE";

/// The zones the engine accepts, one a line: every name of the IANA database
/// that the engine's runtime (Bun 1.5.0, on macOS and on Linux) takes in
/// `Intl.DateTimeFormat`. IANA keeps a retired name as an alias, so a name
/// listed here stays accepted; one missing here only leaves an app in UTC.
const KNOWN_ZONES: &str = include_str!("../computer-zones.txt");

/// The variable to add to the engine started in `project_dir`: the computer's
/// zone, or nothing (see the module's own notes).
pub fn engine_zone(project_dir: &Path) -> Option<(&'static str, &'static str)> {
    let launched_with =
        |name: &str| std::env::var_os(name).map(|value| value.to_string_lossy().into_owned());
    if has_own_zone(project_dir, launched_with) {
        return None;
    }
    let zone = computer_zone();
    if zone.is_none() {
        log::warn!("this computer names no time zone the engine knows: the app runs in UTC");
    }
    zone.map(|zone| (TIMEZONE_ENV, zone))
}

/// Whether the app in `project_dir` has a zone of its own, from its
/// environment files or from the environment the shell was launched with.
fn has_own_zone(project_dir: &Path, launched_with: impl Fn(&str) -> Option<String>) -> bool {
    if launched_with(TIMEZONE_ENV).is_some_and(|zone| !zone.trim().is_empty()) {
        return true;
    }
    let mode = launched_with("BUN_ENV").or_else(|| launched_with("NODE_ENV"));
    env_files(mode.as_deref()).iter().any(|name| {
        std::fs::read(project_dir.join(name))
            .is_ok_and(|bytes| sets_a_zone(&String::from_utf8_lossy(&bytes)))
    })
}

/// The files the engine's runtime loads from the folder it starts in, by the
/// `BUN_ENV`, else `NODE_ENV`, it inherits: neither set is development.
fn env_files(mode: Option<&str>) -> &'static [&'static str] {
    match mode {
        Some("production") => &[
            ".env.production.local",
            ".env.local",
            ".env.production",
            ".env",
        ],
        Some("test") => &[".env.test.local", ".env.test", ".env"],
        _ => &[
            ".env.development.local",
            ".env.local",
            ".env.development",
            ".env",
        ],
    }
}

/// Whether the environment file `text` gives [`TIMEZONE_ENV`] a value, in the
/// spellings the runtime reads: `NAME=value`, `export NAME=value` and
/// `NAME: value`, spaces allowed around the name.
fn sets_a_zone(text: &str) -> bool {
    text.trim_start_matches('\u{feff}')
        .split(['\n', '\r'])
        .filter_map(zone_assigned_on)
        .any(|value| {
            let value = value.trim_start_matches(|c: char| c.is_whitespace() || "\"'`".contains(c));
            !value.is_empty() && !value.starts_with('#')
        })
}

/// What `line` assigns to [`TIMEZONE_ENV`], when it does.
fn zone_assigned_on(line: &str) -> Option<&str> {
    let line = line.trim_start();
    let name_on = line
        .strip_prefix("export")
        .filter(|rest| rest.starts_with(char::is_whitespace))
        .map_or(line, str::trim_start);
    let rest = name_on.strip_prefix(TIMEZONE_ENV)?.trim_start();
    rest.strip_prefix('=').or_else(|| {
        rest.strip_prefix(':')
            .filter(|value| value.starts_with(char::is_whitespace))
    })
}

/// `name` when the engine accepts it.
fn known(name: &str) -> Option<&'static str> {
    let name = name.trim();
    KNOWN_ZONES.lines().find(|zone| *zone == name)
}

/// The zone this computer is set to, read from the system at each call.
#[cfg(unix)]
fn computer_zone() -> Option<&'static str> {
    zone_of_files(Path::new("/etc/localtime"), Path::new("/etc/timezone"))
}

/// The zone of a macOS or Linux computer: `localtime` is a link into the
/// system's `zoneinfo` folder, whose remaining path is the zone's name.
/// `timezone` holds the name in plain text on the Linux systems where
/// `localtime` is a copy. Read from the link rather than from Foundation,
/// which keeps answering the zone the shell was launched in.
#[cfg(unix)]
fn zone_of_files(localtime: &Path, timezone: &Path) -> Option<&'static str> {
    std::fs::read_link(localtime)
        .ok()
        .and_then(|target| known(target.to_str()?.split_once("zoneinfo/")?.1))
        .or_else(|| known(&std::fs::read_to_string(timezone).ok()?))
}

/// The zone this computer is set to, read from the system at each call.
/// Windows keeps its own zone names; its calendar answers the IANA one.
#[cfg(windows)]
fn computer_zone() -> Option<&'static str> {
    let zone = windows::Globalization::Calendar::new()
        .and_then(|calendar| calendar.GetTimeZone())
        .ok()?;
    known(&zone.to_string_lossy())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// An empty folder of its own for the test `name`.
    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "sovrium-computer-zone-{}-{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn nothing(_: &str) -> Option<String> {
        None
    }

    #[test]
    fn an_app_that_names_no_zone_has_none_of_its_own() {
        let dir = folder("none");
        assert!(!has_own_zone(&dir, nothing));
        std::fs::write(dir.join(".env"), "SMTP_HOST=mail.example.com\n").unwrap();
        assert!(!has_own_zone(&dir, nothing));
        // Not a file the engine reads.
        std::fs::write(dir.join(".env.example"), "SOVRIUM_TIMEZONE=Asia/Tokyo\n").unwrap();
        assert!(!has_own_zone(&dir, nothing));
    }

    #[test]
    fn a_zone_in_any_environment_file_the_engine_reads_wins() {
        for name in env_files(None) {
            let dir = folder(&format!("file{name}"));
            std::fs::write(dir.join(name), "SOVRIUM_TIMEZONE=Asia/Tokyo\n").unwrap();
            assert!(has_own_zone(&dir, nothing), "{name}");
        }
    }

    #[test]
    fn the_files_read_follow_the_mode_the_engine_inherits() {
        let dir = folder("mode");
        std::fs::write(dir.join(".env.production"), "SOVRIUM_TIMEZONE=Asia/Tokyo\n").unwrap();
        let with = |name: &'static str, value: &'static str| {
            move |asked: &str| (asked == name).then(|| value.to_string())
        };
        assert!(!has_own_zone(&dir, nothing));
        assert!(has_own_zone(&dir, with("NODE_ENV", "production")));
        assert!(has_own_zone(&dir, with("BUN_ENV", "production")));
        assert!(!has_own_zone(&dir, with("NODE_ENV", "test")));
    }

    #[test]
    fn a_zone_the_shell_was_launched_with_is_not_replaced() {
        let dir = folder("inherited");
        let zone = |value: &'static str| {
            move |asked: &str| (asked == TIMEZONE_ENV).then(|| value.to_string())
        };
        assert!(has_own_zone(&dir, zone("America/New_York")));
        assert!(!has_own_zone(&dir, zone("  ")));
    }

    #[test]
    fn a_zone_is_read_in_every_spelling_the_engine_reads() {
        for text in [
            "SOVRIUM_TIMEZONE=Europe/Paris",
            "A=1\r\nSOVRIUM_TIMEZONE=Europe/Paris\r\nB=2",
            "\u{feff}SOVRIUM_TIMEZONE=Europe/Paris",
            "  export SOVRIUM_TIMEZONE = \"Europe/Paris\" # the office",
            "SOVRIUM_TIMEZONE: 'Europe/Paris'",
        ] {
            assert!(sets_a_zone(text), "{text}");
        }
        for text in [
            "",
            "# SOVRIUM_TIMEZONE=UTC",
            "SOVRIUM_TIMEZONE=",
            "SOVRIUM_TIMEZONE=\nA=1",
            "SOVRIUM_TIMEZONE=\"\" # not set",
            "SOVRIUM_TIMEZONE",
            "MY_SOVRIUM_TIMEZONE=UTC",
            "SOVRIUM_TIMEZONE_NOTE=UTC",
        ] {
            assert!(!sets_a_zone(text), "{text}");
        }
    }

    #[test]
    fn only_a_zone_the_engine_knows_is_passed() {
        for zone in ["Europe/Paris", "UTC", "Asia/Calcutta", "Asia/Kolkata"] {
            assert_eq!(known(zone), Some(zone));
        }
        assert_eq!(known("Europe/Paris\n"), Some("Europe/Paris"));
        for name in [
            "",
            "Factory",
            "posixrules",
            "Etc/Unknown",
            "right/Europe/Paris",
            "Europe/Nowhere",
            "Romance Standard Time",
        ] {
            assert_eq!(known(name), None, "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_zone_is_the_one_the_system_link_names_now() {
        let dir = folder("link");
        let (localtime, timezone) = (dir.join("localtime"), dir.join("timezone"));
        assert_eq!(zone_of_files(&localtime, &timezone), None);
        for (target, zone) in [
            ("/var/db/timezone/zoneinfo/Europe/Paris", "Europe/Paris"),
            (
                "../usr/share/zoneinfo/America/Indiana/Knox",
                "America/Indiana/Knox",
            ),
            ("/etc/zoneinfo/Asia/Tokyo", "Asia/Tokyo"),
        ] {
            let _ = std::fs::remove_file(&localtime);
            std::os::unix::fs::symlink(target, &localtime).unwrap();
            assert_eq!(zone_of_files(&localtime, &timezone), Some(zone));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_copied_system_file_leaves_the_name_to_the_text_file() {
        let dir = folder("copy");
        let (localtime, timezone) = (dir.join("localtime"), dir.join("timezone"));
        std::fs::write(&localtime, "TZif2").unwrap();
        assert_eq!(zone_of_files(&localtime, &timezone), None);
        std::fs::write(&timezone, "Europe/Lisbon\n").unwrap();
        assert_eq!(zone_of_files(&localtime, &timezone), Some("Europe/Lisbon"));
        std::fs::write(&timezone, "Europe/Nowhere\n").unwrap();
        assert_eq!(zone_of_files(&localtime, &timezone), None);
    }

    /// The real reading, on every OS the tests run on. A computer with no
    /// zone set (a bare container) answers nothing, which is allowed.
    #[test]
    fn this_computer_s_zone_is_one_the_engine_knows_or_none() {
        if let Some(zone) = computer_zone() {
            assert_eq!(known(zone), Some(zone));
        }
    }
}
