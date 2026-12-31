// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The order in which an update is installed, over a seam ([`Steps`]) so that
//! the order and every way it can fail are tested without a network, a
//! signature or a process.
//!
//! 1. Ask again what is on offer. Nothing, or no answer: nothing is touched.
//! 2. Download and verify, with every app still running.
//! 3. Wait for a change to an app to end, then let no other begin.
//! 4. Stop everything that holds the engine's file open, install, restart.
//! 5. If the installation fails, start again what was running.
//!
//! The person may cancel until step 4 begins, and not after.

use std::sync::Mutex;

use crate::update_status::Step;

/// How many looks find a change under way before the person is told of the
/// wait: a change that ends at once is not worth a sentence.
const QUIET_LOOKS: u32 = 3;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
enum Will {
    #[default]
    Wanted,
    Cancelled,
    /// Past the point where the person may cancel.
    Committed,
}

/// Whether the person still wants the installation under way.
#[derive(Debug, Default)]
pub struct Cancel(Mutex<Will>);

impl Cancel {
    fn move_to(&self, next: Will) -> bool {
        let mut will = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if *will == Will::Wanted {
            *will = next;
        }
        *will == next
    }

    /// The person gives up. `false` when it is too late.
    pub fn cancel(&self) -> bool {
        self.move_to(Will::Cancelled)
    }

    /// Past this, a cancel does nothing. `false` when one came first.
    fn commit(&self) -> bool {
        self.move_to(Will::Committed)
    }

    pub fn cancelled(&self) -> bool {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) == Will::Cancelled
    }
}

/// How an installation ended, when Sovrium is still here to say it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    Restarting,
    Cancelled,
    Failed,
}

/// What the sequence does to the world.
pub trait Steps {
    /// The update on offer.
    type Update;
    /// Its verified file.
    type Package;
    /// What was running before the stop.
    type Stopped;

    /// Ask again what is on offer: `None` for nothing, or no answer.
    fn ask_again(&self) -> Option<Self::Update>;
    /// Download and verify. `None` when it failed, or was cancelled.
    fn download(&self, update: &Self::Update, cancel: &Cancel) -> Option<Self::Package>;
    /// Let nothing new begin, if nothing is under way.
    fn close_the_gate(&self) -> bool;
    /// Let new work begin again.
    fn open_the_gate(&self);
    /// Between two looks at what is under way.
    fn pause(&self);
    /// Stop everything that runs the engine, and say what ran.
    fn stop_everything(&self) -> Self::Stopped;
    /// Put the new version in place. `false` when it failed.
    fn install(&self, update: &Self::Update, package: Self::Package) -> bool;
    /// Start again what [`Steps::stop_everything`] stopped, and open the gate.
    fn start_again(&self, stopped: Self::Stopped);
    /// Leave, and come back as the new version, unless someone asked to quit.
    fn restart(&self);
    fn say(&self, step: Step);
}

/// Install the update on offer. The last step (idle or failed) is the
/// caller's to say, once another installation may begin.
pub fn install<S: Steps>(steps: &S, cancel: &Cancel) -> Ended {
    let given_up = || {
        if cancel.cancelled() {
            Ended::Cancelled
        } else {
            Ended::Failed
        }
    };
    steps.say(Step::Downloading { percent: None });
    let Some(update) = steps.ask_again() else {
        return given_up();
    };
    if cancel.cancelled() {
        return Ended::Cancelled;
    }
    let Some(package) = steps.download(&update, cancel) else {
        return given_up();
    };

    let mut looks = 0;
    while !steps.close_the_gate() {
        if cancel.cancelled() {
            return Ended::Cancelled;
        }
        looks += 1;
        if looks == QUIET_LOOKS {
            steps.say(Step::Waiting);
        }
        steps.pause();
    }
    if !cancel.commit() {
        steps.open_the_gate();
        return Ended::Cancelled;
    }

    steps.say(Step::Installing);
    let stopped = steps.stop_everything();
    if steps.install(&update, package) {
        steps.restart();
        return Ended::Restarting;
    }
    steps.start_again(stopped);
    Ended::Failed
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    /// A world that writes down what was done to it.
    struct World<'a> {
        done: RefCell<Vec<String>>,
        offered: bool,
        downloads: bool,
        installs: bool,
        /// Looks that find a change under way before one does not.
        busy: Cell<u32>,
        /// The step during which the person cancels.
        cancel_during: &'static str,
        cancel: &'a Cancel,
    }

    impl<'a> World<'a> {
        fn new(cancel: &'a Cancel) -> Self {
            Self {
                done: RefCell::default(),
                offered: true,
                downloads: true,
                installs: true,
                busy: Cell::new(0),
                cancel_during: "",
                cancel,
            }
        }

        fn note(&self, what: &str) {
            self.done.borrow_mut().push(what.to_string());
            if self.cancel_during == what {
                self.cancel.cancel();
            }
        }

        fn run(self) -> (Ended, Vec<String>) {
            let ended = install(&self, self.cancel);
            (ended, self.done.into_inner())
        }
    }

    impl Steps for World<'_> {
        type Update = &'static str;
        type Package = &'static str;
        type Stopped = &'static str;

        fn ask_again(&self) -> Option<&'static str> {
            self.note("ask");
            self.offered.then_some("0.51.0")
        }
        fn download(&self, _: &&'static str, cancel: &Cancel) -> Option<&'static str> {
            self.note("download");
            (self.downloads && !cancel.cancelled()).then_some("bytes")
        }
        fn close_the_gate(&self) -> bool {
            let busy = self.busy.get();
            self.busy.set(busy.saturating_sub(1));
            if busy > 0 {
                return false;
            }
            self.note("close");
            true
        }
        fn open_the_gate(&self) {
            self.note("open");
        }
        fn pause(&self) {
            self.note("pause");
        }
        fn stop_everything(&self) -> &'static str {
            self.note("stop");
            "two apps"
        }
        fn install(&self, update: &&'static str, package: &'static str) -> bool {
            assert_eq!((*update, package), ("0.51.0", "bytes"));
            self.note("install");
            self.installs
        }
        fn start_again(&self, stopped: &'static str) {
            self.note(&format!("start again: {stopped}"));
        }
        fn restart(&self) {
            self.note("restart");
        }
        fn say(&self, step: Step) {
            self.note(&format!("say {step:?}"));
        }
    }

    const DOWNLOADING: &str = "say Downloading { percent: None }";

    #[test]
    fn everything_runs_until_the_file_is_verified_and_no_change_is_under_way() {
        let cancel = Cancel::default();
        let (ended, done) = World::new(&cancel).run();
        assert_eq!(ended, Ended::Restarting);
        assert_eq!(
            done,
            [
                DOWNLOADING,
                "ask",
                "download",
                "close",
                "say Installing",
                "stop",
                "install",
                "restart"
            ]
        );
    }

    #[test]
    fn nothing_is_touched_when_nothing_is_on_offer_any_more() {
        let cancel = Cancel::default();
        let mut world = World::new(&cancel);
        world.offered = false;
        assert_eq!(
            world.run(),
            (Ended::Failed, vec![DOWNLOADING.into(), "ask".into()])
        );
    }

    #[test]
    fn a_failed_download_stops_nothing() {
        let cancel = Cancel::default();
        let mut world = World::new(&cancel);
        world.downloads = false;
        let (ended, done) = world.run();
        assert_eq!(ended, Ended::Failed);
        assert_eq!(done, [DOWNLOADING, "ask", "download"]);
    }

    #[test]
    fn a_failed_installation_starts_again_what_was_running() {
        let cancel = Cancel::default();
        let mut world = World::new(&cancel);
        world.installs = false;
        let (ended, done) = world.run();
        assert_eq!(ended, Ended::Failed);
        assert_eq!(
            done[4..],
            ["say Installing", "stop", "install", "start again: two apps"]
        );
    }

    #[test]
    fn a_change_under_way_is_waited_for_and_a_short_one_not_announced() {
        let cancel = Cancel::default();
        let world = World::new(&cancel);
        world.busy.set(2);
        let (ended, done) = world.run();
        assert_eq!(ended, Ended::Restarting);
        assert!(!done.contains(&"say Waiting".to_string()));

        let cancel = Cancel::default();
        let world = World::new(&cancel);
        world.busy.set(9);
        let (ended, done) = world.run();
        assert_eq!(ended, Ended::Restarting);
        assert_eq!(done.iter().filter(|d| *d == "say Waiting").count(), 1);
        let at = |what: &str| done.iter().position(|d| d == what).unwrap();
        assert!(at("say Waiting") < at("close") && at("close") < at("stop"));
    }

    #[test]
    fn a_cancel_before_the_stop_touches_nothing() {
        for (during, busy) in [
            ("ask", 0),
            ("download", 0),
            ("pause", 5),
            ("say Waiting", 5),
        ] {
            let cancel = Cancel::default();
            let mut world = World::new(&cancel);
            world.cancel_during = during;
            world.busy.set(busy);
            let (ended, done) = world.run();
            assert_eq!(ended, Ended::Cancelled, "{during}");
            assert!(!done.iter().any(|d| d == "stop"), "{during}: {done:?}");
        }
    }

    #[test]
    fn a_cancel_as_the_gate_closes_opens_it_again() {
        let cancel = Cancel::default();
        let mut world = World::new(&cancel);
        world.cancel_during = "close";
        let (ended, done) = world.run();
        assert_eq!(ended, Ended::Cancelled);
        assert_eq!(done.last().unwrap(), "open");
    }

    #[test]
    fn a_cancel_once_the_stop_has_begun_is_too_late() {
        let cancel = Cancel::default();
        let mut world = World::new(&cancel);
        world.cancel_during = "say Installing";
        assert_eq!(world.run().0, Ended::Restarting);
        assert!(!cancel.cancel());
        assert!(!cancel.cancelled());
    }
}
