// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The two requests of a release check (ADR-036 A6), and who shares them.
//!
//! * The updater's own address says whether a newer version is on offer
//!   ([`ask_latest`]).
//! * GitHub's published advisories say whether it fixes a security problem.
//!   The shell does not read them itself: the engine it ships with does
//!   ([`read_advisories`]), in one short run, and compares the versions.
//!
//! Neither says who is asking. The engine would add the GitHub token of a
//! computer that has one to its request; that run is given a short list of
//! variables, no token among them ([`advisories_env`]), and starts in the
//! shell's own data folder, so that no `.env` of the person's is read either.

use std::ffi::OsString;
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::update_status::{fits_a_menu, parse_advisories, Advisories, Answer};
use crate::{builder, sidecar};

/// The longest the updater's address may take to answer.
const LATEST_LIMIT: Duration = Duration::from_secs(15);
/// The longest the engine's run may take.
const ADVISORIES_LIMIT: Duration = Duration::from_secs(15);
/// The longest a connection may take to open, or stay silent, a download's
/// included.
const SILENCE_LIMIT: Duration = Duration::from_secs(60);

/// What a request to the web may need on top of what the OS does: the way out
/// of this network, and whom to trust on it.
const FOR_THE_WEB: [&str; 7] = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
];

/// The person asked that nothing of the engine reaches the network: the run
/// then reads no advisory.
const NO_NETWORK: &str = "SOVRIUM_DISABLE_NETWORK";

fn is_given(name: &str) -> bool {
    builder::is_passed_through(name)
        || FOR_THE_WEB
            .iter()
            .chain([&NO_NETWORK])
            .any(|given| given.eq_ignore_ascii_case(name))
        || is_the_stand_in_host(name)
}

/// The address that stands in for GitHub's, for a scripted test build alone.
#[cfg(feature = "scripted-ui")]
fn is_the_stand_in_host(name: &str) -> bool {
    name == "SOVRIUM_UPDATE_API_HOST"
}

#[cfg(not(feature = "scripted-ui"))]
fn is_the_stand_in_host(_: &str) -> bool {
    false
}

/// The whole environment of the engine's advisories run: a list of what it is
/// given, so that nothing else of the person's says who they are, where to
/// ask, or how the engine runs.
pub fn advisories_env(
    vars: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    let mut env: Vec<_> = vars
        .into_iter()
        .filter(|(name, _)| name.to_str().is_some_and(is_given))
        .collect();
    env.push(("SOVRIUM_INSTALL_METHOD".into(), "desktop".into()));
    env
}

/// The arguments of that run.
pub fn advisories_args(version: &str) -> Vec<String> {
    ["update", "--check", "--json", "--latest", version]
        .map(String::from)
        .to_vec()
}

/// Read the published advisories that cover `running`, compared with
/// `version`. `None` when they were not read, whatever the reason. Blocks.
pub fn read_advisories<R: Runtime>(
    app: &AppHandle<R>,
    running: &str,
    version: &str,
) -> Option<Advisories> {
    let dir = app.path().app_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    let read = sidecar::run_engine_briefly(
        app,
        &advisories_args(version),
        &dir,
        advisories_env(std::env::vars_os()),
        ADVISORIES_LIMIT,
    )
    .and_then(|stdout| parse_advisories(&stdout, running, version));
    if read.is_none() {
        log::info!("the security notices could not be read");
    }
    read
}

/// Ask the updater's address what is on offer for this computer. Blocks.
/// The error is for the log alone.
pub fn ask_latest<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Update>, String> {
    match ask(app).map_err(|error| error.to_string())? {
        Some(update) if !fits_a_menu(&update.version) => {
            Err("the version it offers is too long".into())
        }
        offered => Ok(offered),
    }
}

fn ask<R: Runtime>(app: &AppHandle<R>) -> tauri_plugin_updater::Result<Option<Update>> {
    let builder = app
        .updater_builder()
        // Of this request alone: a download takes the time it takes, but may
        // not fall silent.
        .timeout(LATEST_LIMIT)
        .configure_client(|client| {
            client
                .connect_timeout(LATEST_LIMIT)
                .read_timeout(SILENCE_LIMIT)
        });
    #[cfg(feature = "scripted-ui")]
    let builder = match crate::scripted_ui::update_url_override() {
        Some(url) => builder.endpoints(vec![url])?,
        None => builder,
    };
    // On Windows the installer is started from inside `install`, which then
    // ends this process. The plugin would first hide every window and drop the
    // tray, for good, even when the installer does not start. Only the tray's
    // icon is hidden here, which `Live::start_again` undoes.
    let handle = app.clone();
    let updater = builder
        .on_before_exit(move || crate::tray::set_shown(&handle, false))
        .build()?;
    tauri::async_runtime::block_on(updater.check())
}

#[derive(Default)]
struct Round {
    running: bool,
    /// Someone waiting on this check is the person.
    asked: bool,
    /// The check has acted on `asked`: it can no longer change.
    settled: bool,
    /// How many checks have ended.
    ended: u64,
    last: Option<Answer>,
}

/// One check at a time for the whole application: whoever asks during one
/// waits for its answer.
#[derive(Default)]
pub struct SharedCheck {
    round: Mutex<Round>,
    over: Condvar,
}

/// Ends the round whatever happens to the check.
struct Ending<'a> {
    shared: &'a SharedCheck,
    answer: Answer,
}

impl Drop for Ending<'_> {
    fn drop(&mut self) {
        let mut round = self.shared.round();
        *round = Round {
            ended: round.ended + 1,
            last: Some(self.answer),
            ..Round::default()
        };
        self.shared.over.notify_all();
    }
}

impl SharedCheck {
    fn round(&self) -> MutexGuard<'_, Round> {
        self.round.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Whether the person is among those waiting. Settles it: the person who
    /// asks after this gets a check of their own.
    fn settle(&self) -> bool {
        let mut round = self.round();
        round.settled = true;
        round.asked
    }

    /// Run `look`, or wait for the one running. `asked` says the person wants
    /// the answer; `look` may ask whether anyone waiting does.
    pub fn check(&self, asked: bool, look: impl FnOnce(&dyn Fn() -> bool) -> Answer) -> Answer {
        let mut round = self.round();
        while round.running {
            // An automatic check already past that point did not look at what
            // the person wants to know: wait it out, then look.
            let shares = !asked || round.asked || !round.settled;
            round.asked |= asked && !round.settled;
            let current = round.ended;
            while round.running && round.ended == current {
                round = self.over.wait(round).unwrap_or_else(|e| e.into_inner());
            }
            if shares {
                return round.last.unwrap_or(Answer::NotChecked);
            }
        }
        round.running = true;
        round.asked = asked;
        drop(round);
        let mut ending = Ending {
            shared: self,
            answer: Answer::NotChecked,
        };
        ending.answer = look(&|| self.settle());
        ending.answer
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Arc};

    fn vars(names: &[&str]) -> Vec<(OsString, OsString)> {
        names.iter().map(|n| (n.into(), "value".into())).collect()
    }

    fn given(names: &[&str]) -> Vec<String> {
        advisories_env(vars(names))
            .into_iter()
            .map(|(name, _)| name.into_string().unwrap())
            .collect()
    }

    #[test]
    fn the_engine_s_run_is_given_a_list_and_nothing_else() {
        let names = given(&[
            "PATH",
            "HOME",
            "SystemRoot",
            "LC_CTYPE",
            "HTTPS_PROXY",
            "https_proxy",
            "NO_PROXY",
            "NODE_EXTRA_CA_CERTS",
            "SSL_CERT_FILE",
            "SOVRIUM_DISABLE_NETWORK",
            // None of what follows.
            "BUN_BE_BUN",
            "BUN_OPTIONS",
            "NODE_OPTIONS",
            "NODE_TLS_REJECT_UNAUTHORIZED",
            "SOVRIUM_TEST_COMPUTER_HOST",
            "SOVRIUM_UPDATE_CHECK",
            "SOVRIUM_INSTALL_METHOD",
            "DATABASE_URL",
            "ANYTHING_ELSE",
        ]);
        assert_eq!(
            names,
            [
                "PATH",
                "HOME",
                "SystemRoot",
                "LC_CTYPE",
                "HTTPS_PROXY",
                "https_proxy",
                "NO_PROXY",
                "NODE_EXTRA_CA_CERTS",
                "SSL_CERT_FILE",
                "SOVRIUM_DISABLE_NETWORK",
                "SOVRIUM_INSTALL_METHOD",
            ]
        );
        let env = advisories_env(vars(&["SOVRIUM_INSTALL_METHOD"]));
        assert_eq!(env.last().unwrap().1, "desktop", "the shell's own value");
    }

    #[test]
    fn the_engine_s_run_is_given_no_github_token() {
        let names = given(&["GH_TOKEN", "GITHUB_TOKEN", "Gh_Token", "github_token"]);
        for token in ["GH_TOKEN", "GITHUB_TOKEN"] {
            assert!(
                !names.iter().any(|name| name.eq_ignore_ascii_case(token)),
                "{token} must not reach the engine"
            );
        }
    }

    #[test]
    fn only_a_scripted_build_may_name_another_host_than_github_s() {
        let names = given(&["SOVRIUM_UPDATE_API_HOST"]);
        assert_eq!(
            names.contains(&"SOVRIUM_UPDATE_API_HOST".to_string()),
            cfg!(feature = "scripted-ui")
        );
    }

    #[test]
    fn the_engine_is_asked_for_one_json_answer() {
        assert_eq!(
            advisories_args("0.51.0").join(" "),
            "update --check --json --latest 0.51.0"
        );
    }

    /// Start a check that waits for a word before it looks at who asked.
    struct Slow {
        shared: Arc<SharedCheck>,
        runs: Arc<AtomicUsize>,
    }

    impl Slow {
        fn new() -> Self {
            Self {
                shared: Arc::default(),
                runs: Arc::default(),
            }
        }

        /// Answers when the check has begun; it goes on at the word sent.
        fn begin(&self, settle_first: bool) -> (mpsc::Sender<()>, std::thread::JoinHandle<Answer>) {
            let (go, wait) = mpsc::channel::<()>();
            let (begun, began) = mpsc::channel();
            let (shared, runs) = (self.shared.clone(), self.runs.clone());
            let check = std::thread::spawn(move || {
                shared.check(false, |asked| {
                    runs.fetch_add(1, Ordering::SeqCst);
                    let early = settle_first && asked();
                    begun.send(()).unwrap();
                    wait.recv().unwrap();
                    if early || (!settle_first && asked()) {
                        Answer::UpToDate
                    } else {
                        Answer::NoticesUnread
                    }
                })
            });
            began.recv().unwrap();
            (go, check)
        }

        fn join(&self, asked: bool) -> std::thread::JoinHandle<Answer> {
            let (shared, runs) = (self.shared.clone(), self.runs.clone());
            std::thread::spawn(move || {
                shared.check(asked, |_| {
                    runs.fetch_add(1, Ordering::SeqCst);
                    Answer::UpToDate
                })
            })
        }

        /// Wait until the person is counted in the round under way.
        fn wait_for_the_person(&self) {
            while !self.shared.round().asked {
                std::thread::yield_now();
            }
        }
    }

    #[test]
    fn two_callers_share_one_check() {
        let slow = Slow::new();
        let (go, first) = slow.begin(false);
        let second = slow.join(true);
        slow.wait_for_the_person();
        go.send(()).unwrap();
        // The automatic check learnt the person was waiting, and answered both.
        assert_eq!(first.join().unwrap(), Answer::UpToDate);
        assert_eq!(second.join().unwrap(), Answer::UpToDate);
        assert_eq!(slow.runs.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn the_person_is_never_given_the_answer_of_a_check_that_did_not_look() {
        let slow = Slow::new();
        let (go, first) = slow.begin(true);
        let second = slow.join(true);
        go.send(()).unwrap();
        assert_eq!(first.join().unwrap(), Answer::NoticesUnread);
        assert_eq!(second.join().unwrap(), Answer::UpToDate);
        assert_eq!(slow.runs.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_check_after_another_runs_again() {
        let slow = Slow::new();
        assert_eq!(slow.join(true).join().unwrap(), Answer::UpToDate);
        assert_eq!(slow.join(false).join().unwrap(), Answer::UpToDate);
        assert_eq!(slow.runs.load(Ordering::SeqCst), 2);
    }
}
