// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! What a release check comes to, decided without a network, a window or a
//! clock (ADR-036 A6): what the engine's answer says, what the person is told,
//! what is kept until the next launch, and when the next check is due.
//!
//! No version is compared here. The updater says whether a newer one is on
//! offer, and the engine says, for each published advisory that covers the
//! version in use, whether the offered one fixes it. Of the engine's answer,
//! only the fields the decision needs are read, and none of its text goes any
//! further than [`parse_advisories`].

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// How long a check stands, and how long Later hides the message.
pub const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// What the updater's own address said.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Latest {
    /// A newer version is on offer for this computer.
    Newer(String),
    NothingNewer,
    /// It could not be read.
    Unread,
}

/// The advisories that cover the version in use, as far as the decision needs
/// them. They exist only when they were read.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Advisories {
    /// One of them is high or critical, and the version compared with fixes it.
    pub grave_and_fixed: bool,
    /// One of them is not fixed by the version compared with.
    pub unfixed: bool,
}

/// The longest text taken for a version.
const VERSION_MAX_CHARS: usize = 64;

/// Whether a version is short enough for a menu. The updater has already read
/// it as one, of any length.
pub fn fits_a_menu(version: &str) -> bool {
    version.chars().count() <= VERSION_MAX_CHARS
}

/// Read `sovrium update --check --json --latest <asked>`. `None` when the
/// document is not that one, speaks of another version than the one running,
/// or says the advisories could not be read.
pub fn parse_advisories(stdout: &[u8], running: &str, asked: &str) -> Option<Advisories> {
    let document: Value = serde_json::from_slice(stdout).ok()?;
    let is = |key: &str, value: Value| document.get(key) == Some(&value);
    if !is("format", "sovrium-release-status".into())
        || !is("schemaVersion", 1.into())
        || !is("current", running.into())
        || !is("latest", asked.into())
    {
        return None;
    }
    let mut found = Advisories::default();
    for advisory in document.get("advisories")?.as_array()? {
        if advisory.get("fixedByLatest")?.as_bool()? {
            // Only these two words interrupt. Any other, or none, does not.
            found.grave_and_fixed |= matches!(
                advisory.get("severity").and_then(Value::as_str),
                Some("high" | "critical")
            );
        } else {
            found.unfixed = true;
        }
    }
    Some(found)
}

/// What a check the person asked for came to, in the window's own words
/// (`UpdateAnswer` in `desktop/src/editor/model.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Answer {
    Offer,
    OfferWithoutFix,
    UpToDate,
    NoFixYet,
    NoticesUnread,
    NotChecked,
}

impl Answer {
    pub fn is_offer(self) -> bool {
        matches!(self, Answer::Offer | Answer::OfferWithoutFix)
    }
}

/// An update on offer, for the version it was found under.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// The version that was running.
    pub running: String,
    /// The version on offer.
    pub version: String,
    /// It fixes a high or critical problem of the running one.
    pub security: bool,
}

/// What a check does to the finding already held.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    /// Nothing was learnt: it stands.
    Keep,
    /// Nothing newer is on offer.
    Clear,
    Set {
        version: String,
        security: bool,
    },
}

/// The version to hand the engine with `--latest`, or `None` when the
/// advisories are not to be read: they are when a newer version is on offer,
/// or when the person asks.
pub fn version_to_compare<'a>(
    latest: &'a Latest,
    asked: bool,
    running: &'a str,
) -> Option<&'a str> {
    match latest {
        Latest::Newer(version) => Some(version),
        Latest::NothingNewer if asked => Some(running),
        Latest::NothingNewer | Latest::Unread => None,
    }
}

/// The whole decision, for an automatic check and an asked one alike.
/// `advisories` is `None` when they were not read, whatever the reason.
pub fn decide(
    latest: &Latest,
    advisories: Option<Advisories>,
    known: Option<&Finding>,
) -> (Change, Answer) {
    match latest {
        Latest::Unread => (Change::Keep, Answer::NotChecked),
        Latest::NothingNewer => (
            Change::Clear,
            match advisories {
                None => Answer::NoticesUnread,
                // The version compared with is the running one, which fixes
                // none of what covers it.
                Some(found) if found.unfixed || found.grave_and_fixed => Answer::NoFixYet,
                Some(_) => Answer::UpToDate,
            },
        ),
        Latest::Newer(version) => {
            let security = match advisories {
                Some(found) => found.grave_and_fixed,
                // Not read this time: what an earlier check read about this
                // same version still holds.
                None => known.is_some_and(|known| known.security && known.version == *version),
            };
            let change = Change::Set {
                version: version.clone(),
                security,
            };
            if advisories.is_some_and(|found| found.unfixed) {
                (change, Answer::OfferWithoutFix)
            } else {
                (change, Answer::Offer)
            }
        }
    }
}

/// A message the person chose Later on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutOff {
    pub at: u64,
    /// That message spoke of a security problem. Kept apart from the finding,
    /// which later checks replace.
    pub security: bool,
}

/// What the shell keeps between two launches, in a file of its own. Times are
/// milliseconds since 1970.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Kept {
    /// The last check, automatic or asked, answered or not.
    pub checked_at: Option<u64>,
    pub finding: Option<Finding>,
    pub put_off: Option<PutOff>,
}

/// Whether `now` is within `day` of `since`. A `since` still to come means the
/// clock was set back: it counts for nothing, or it could hold for ever.
fn within(since: Option<u64>, now: u64, day: Duration) -> bool {
    since
        .and_then(|since| now.checked_sub(since))
        .is_some_and(|elapsed| u128::from(elapsed) < day.as_millis())
}

impl Kept {
    /// What still holds for the version now running: a finding made under
    /// another one is dropped, and so is the Later that hid it.
    pub fn under(mut self, running: &str) -> Self {
        if self.finding.as_ref().is_some_and(|f| f.running != running) {
            self.finding = None;
        }
        if self.finding.is_none() {
            self.put_off = None;
        }
        self
    }

    /// Whether an automatic check is due.
    pub fn due(&self, now: u64, day: Duration) -> bool {
        !within(self.checked_at, now, day)
    }

    /// Whether Later still hides the message.
    pub fn later(&self, now: u64, day: Duration) -> bool {
        self.finding.is_some() && within(self.put_off.map(|put_off| put_off.at), now, day)
    }

    /// The person chose Later on a message, which spoke of a security problem
    /// or did not. Nothing is put off when a check has found one since: that
    /// is not the message they read.
    pub fn put_off(&mut self, now: u64, security: bool) {
        if self
            .finding
            .as_ref()
            .is_some_and(|f| security || !f.security)
        {
            self.put_off = Some(PutOff { at: now, security });
        }
    }

    /// Take what a check found. Later covers what the person read: a security
    /// update ends it, unless the message they put off spoke of one already.
    pub fn take(&mut self, change: Change, running: &str) {
        match change {
            Change::Keep => {}
            Change::Clear => {
                self.finding = None;
                self.put_off = None;
            }
            Change::Set { version, security } => {
                if security {
                    self.put_off = self.put_off.filter(|put_off| put_off.security);
                }
                self.finding = Some(Finding {
                    running: running.to_string(),
                    version,
                    security,
                });
            }
        }
    }

    /// How long until this is worth reading again: an hour (a due check, or
    /// the next one), or the end of Later when it comes first. Both are short,
    /// because a computer asleep does not count the time.
    pub fn next_look(&self, now: u64, day: Duration) -> Duration {
        let hour = day / 24;
        if !self.later(now, day) {
            return hour;
        }
        let since = self.put_off.map_or(now, |put_off| put_off.at);
        let elapsed = Duration::from_millis(now.saturating_sub(since));
        let shortest = Duration::from_millis(50);
        day.saturating_sub(elapsed).min(hour / 6).max(shortest)
    }
}

/// Where the installation the person asked for stands.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case", tag = "kind")]
pub enum Step {
    #[default]
    Idle,
    /// `percent` is `None` while the size is not known.
    Downloading {
        percent: Option<u8>,
    },
    /// Downloaded; a change to an app is under way.
    Waiting,
    Installing,
    Failed,
}

/// The update on offer, as a window hears it. Not its version, which came from
/// the network: only the tray names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Offer {
    pub security: bool,
}

/// Everything a window hears about Sovrium's own update (`UpdateView` in
/// `desktop/src/editor/model.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct View {
    pub offer: Option<Offer>,
    pub later: bool,
    pub step: Step,
}

/// The update on offer. With the setting off, a known one is not.
pub fn offered(kept: &Kept, enabled: bool) -> Option<&Finding> {
    kept.finding.as_ref().filter(|_| enabled)
}

/// The view now. With the setting off there is nothing to try again either.
pub fn view(kept: &Kept, step: Step, enabled: bool, now: u64, day: Duration) -> View {
    let offer = offered(kept, enabled).map(|found| Offer {
        security: found.security,
    });
    let step = match step {
        Step::Failed if !enabled => Step::Idle,
        step => step,
    };
    View {
        later: offer.is_some() && kept.later(now, day),
        offer,
        step,
    }
}

#[cfg(test)]
#[path = "update_status_tests.rs"]
mod tests;
