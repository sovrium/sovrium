// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The catalogue of Sovrium's own model runtime (ADR-166 D2): which runtime
//! build each computer downloads, which models it may load, and the size,
//! sha256 and licence of every one of them.
//!
//! # It ships inside the shell
//!
//! [`SHIPPED`] is `own-runtime-catalogue.json`, compiled into the binary by
//! `include_str!`. It is never fetched: a catalogue read from the network
//! would let whoever answers that request choose what this computer runs. The
//! file is held by `Own Runtime Catalogue Drift` (a row without its licence or
//! its sha256, a licence outside [`ALLOWED_LICENCES`], an address that is not
//! `https`), and by [`Catalogue::problems`], which runs the same rules here so
//! a shell built from a tree that skipped the gate still refuses the row.
//!
//! # The runtime is offered only when it is signed
//!
//! A runtime build is executed, so it carries, beside its sha256, an Ed25519
//! signature in minisign's format, checked against [`Catalogue::signing_key`]
//! (ADR-092 D6, the custody model of ADR-036 D8). Both are `null` until the
//! founder provides the key: [`Catalogue::offer`] then answers
//! [`Offer::Unsigned`] and nothing is downloaded. That is the seam, not a
//! placeholder: no test key and no unsigned path ships.
//!
//! # The measured scores (DEC-1983, ADR-092 A5)
//!
//! A local model's measured score is published beside the model's choice, so
//! it ships here too: `measurements`, one optional row per model and context,
//! read by both local doors (Ollama's and the own runtime's) through
//! `machine_facts` ([`measured_scores`]), whether or not the runtime is
//! offered on this computer. A row names the decision that recorded it;
//! `Own Runtime Catalogue Drift` holds every figure to that decision's text,
//! so a row cannot be invented or lose where it came from. A model with no
//! row has no score. Nothing is downloaded to read one.

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

/// The catalogue as it ships.
pub const SHIPPED: &str = include_str!("../own-runtime-catalogue.json");

/// The only licences a catalogue row may carry: a model offered here may be
/// used by a business for anything, and the runtime may be redistributed.
pub const ALLOWED_LICENCES: [&str; 4] = ["Apache-2.0", "MIT", "BSD-2-Clause", "BSD-3-Clause"];

/// The computers a runtime build may be named for: `<os>-<arch>`, as Rust's
/// `std::env::consts` spell them.
pub const KNOWN_TARGETS: [&str; 6] = [
    "macos-aarch64",
    "macos-x86_64",
    "linux-x86_64",
    "linux-aarch64",
    "windows-x86_64",
    "windows-aarch64",
];

/// The minisign public key every runtime build must be signed with, pinned
/// here, apart from the catalogue, so that a change to the key is a change to
/// the shell's code, reviewed as such, and never a data edit. Empty: no key is
/// trusted, so nothing is signed and nothing is offered (the founder's seam,
/// ADR-166). The catalogue's `signingKey` must equal it.
pub const PINNED_SIGNING_KEY: &str = "";

/// The program the runtime archive must hold.
pub const PROGRAM: &str = "llama-server";

/// The contexts a model may be measured in: `builder`, the desktop editor's.
pub const MEASURED_CONTEXTS: [&str; 1] = ["builder"];

/// The smallest and largest context a model row may ask for.
const CONTEXT_RANGE: std::ops::RangeInclusive<u32> = 2048..=262_144;

/// How a runtime build is packed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub enum Archive {
    #[serde(rename = "tar.gz")]
    TarGz,
    #[serde(rename = "zip")]
    Zip,
}

/// One runtime build: one computer's archive of `llama-server`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Build {
    pub target: String,
    pub url: String,
    pub archive: Archive,
    pub size: u64,
    pub sha256: String,
    /// The minisign signature of the archive (its four lines), or `null`
    /// until the founder signs the build.
    pub signature: Option<String>,
}

/// The runtime: one upstream release, one build per computer.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Runtime {
    pub project: String,
    pub program: String,
    pub version: String,
    pub commit: String,
    pub licence: String,
    pub source: String,
    pub builds: Vec<Build>,
}

/// One model the runtime may load. `id` is the model step's tag, the same
/// one the guided Ollama install pulls (`local_models::PULLABLE_MODELS`), so
/// a model keeps one name whichever engine runs it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub licence: String,
    pub source: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
    pub context_tokens: u32,
}

/// A model's measured score in one context (DEC-1983): what the evaluation
/// harness counted, the harness version it was counted with, the day, and
/// the decision that recorded it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Measurement {
    /// The model's tag, one the model step proposes (`PULLABLE_MODELS`).
    pub model: String,
    /// Where it was measured: one of [`MEASURED_CONTEXTS`].
    pub context: String,
    pub tasks_passed: u32,
    pub tasks_total: u32,
    pub safety_passed: u32,
    pub safety_total: u32,
    pub harness_version: u32,
    /// `YYYY-MM-DD`.
    pub measured_on: String,
    /// The decision that recorded these figures (`DEC-<n>`): never shown.
    pub decision: String,
}

/// A measured score as the window reads it (`machine_facts`'s
/// `measuredScores`): the row without the decision that recorded it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeasuredScore {
    pub model: String,
    pub context: String,
    pub tasks_passed: u32,
    pub tasks_total: u32,
    pub safety_passed: u32,
    pub safety_total: u32,
    pub harness_version: u32,
    pub measured_on: String,
}

impl From<&Measurement> for MeasuredScore {
    fn from(row: &Measurement) -> Self {
        MeasuredScore {
            model: row.model.clone(),
            context: row.context.clone(),
            tasks_passed: row.tasks_passed,
            tasks_total: row.tasks_total,
            safety_passed: row.safety_passed,
            safety_total: row.safety_total,
            harness_version: row.harness_version,
            measured_on: row.measured_on.clone(),
        }
    }
}

/// Whether `text` is a `YYYY-MM-DD` date with a real month and day.
fn is_date(text: &str) -> bool {
    let parts: Vec<&str> = text.split('-').collect();
    let [y, m, d] = parts.as_slice() else {
        return false;
    };
    let number = |part: &str, len: usize| {
        (part.len() == len && part.bytes().all(|b| b.is_ascii_digit()))
            .then(|| part.parse::<u32>().ok())
            .flatten()
    };
    matches!(
        (number(y, 4), number(m, 2), number(d, 2)),
        (Some(_), Some(1..=12), Some(1..=31))
    )
}

/// Whether `text` names a decision: `DEC-` and digits.
fn is_decision(text: &str) -> bool {
    text.strip_prefix("DEC-")
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// The whole catalogue.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Catalogue {
    #[serde(rename = "$comment", default)]
    pub comment: Option<String>,
    pub schema: u32,
    /// The minisign public key (its base64 line) the runtime builds are
    /// signed with, or `null` until the founder provides it.
    pub signing_key: Option<String>,
    pub runtime: Runtime,
    pub models: Vec<Model>,
    /// The measured scores, none by default ([`Measurement`]).
    #[serde(default)]
    pub measurements: Vec<Measurement>,
}

/// Which addresses a catalogue may name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Addresses {
    /// `https` only: every catalogue the shell reads in use.
    Https,
    /// Also `http` on a loopback literal: a test's stand-in download server.
    /// Compiled into tests only, so no shipped shell can be asked for it.
    #[cfg(test)]
    LoopbackForTests,
}

/// Whether this computer is offered the runtime.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Offer {
    Offered,
    /// No build is named for this computer (an Intel Mac, today).
    NoBuild,
    /// The build or the signing key is missing: nothing is downloaded.
    Unsigned,
}

/// This computer, as a catalogue names it, or `None` for one no build could be.
pub fn this_target() -> Option<String> {
    let target = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
    KNOWN_TARGETS.contains(&target.as_str()).then_some(target)
}

fn https_or_test(url: &str, addresses: Addresses) -> bool {
    let https = url
        .strip_prefix("https://")
        .is_some_and(|rest| !rest.is_empty() && !rest.contains(char::is_whitespace));
    match addresses {
        Addresses::Https => https,
        #[cfg(test)]
        Addresses::LoopbackForTests => https || crate::wire::is_remote_url(url),
    }
}

fn lower_hex(text: &str, len: usize) -> bool {
    text.len() == len && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

impl Catalogue {
    /// Parse a catalogue. Unknown fields are refused: a field the shell does
    /// not read is a rule it does not apply.
    pub fn parse(text: &str) -> Result<Self, String> {
        serde_json::from_str(text).map_err(|e| format!("the catalogue does not parse: {e}"))
    }

    /// Every rule the catalogue breaks, in words. Empty when it may be used.
    pub fn problems(&self, addresses: Addresses) -> Vec<String> {
        let mut out = Vec::new();
        let mut say = |problem: String| out.push(problem);
        if self.schema != 1 {
            say(format!("schema {} is not 1", self.schema));
        }
        let runtime = &self.runtime;
        if runtime.program != PROGRAM {
            say(format!(
                "the runtime program is {:?}, not {PROGRAM:?}",
                runtime.program
            ));
        }
        if !ALLOWED_LICENCES.contains(&runtime.licence.as_str()) {
            say(format!(
                "the runtime's licence {:?} is not allowed",
                runtime.licence
            ));
        }
        if runtime.version.trim().is_empty() || runtime.project.trim().is_empty() {
            say("the runtime names no project or version".into());
        }
        if !lower_hex(&runtime.commit, 40) {
            say("the runtime's commit is not 40 lower-case hexadecimal characters".into());
        }
        if !https_or_test(&runtime.source, Addresses::Https) {
            say("the runtime's source is not an https address".into());
        }
        if runtime.builds.is_empty() {
            say("the runtime has no build".into());
        }
        let mut targets = Vec::new();
        for build in &runtime.builds {
            let at = format!("build {:?}", build.target);
            if !KNOWN_TARGETS.contains(&build.target.as_str()) {
                say(format!("{at}: not a known computer"));
            }
            if targets.contains(&build.target) {
                say(format!("{at}: named twice"));
            }
            targets.push(build.target.clone());
            if !https_or_test(&build.url, addresses) {
                say(format!("{at}: its address is not https"));
            }
            if build.size == 0 {
                say(format!("{at}: no size"));
            }
            if !lower_hex(&build.sha256, 64) {
                say(format!(
                    "{at}: its sha256 is not 64 lower-case hexadecimal characters"
                ));
            }
            match (&self.signing_key, &build.signature) {
                (None, Some(_)) => say(format!("{at}: a signature with no signing key")),
                (Some(_), None) => say(format!(
                    "{at}: the signing key is set but this build is unsigned"
                )),
                (Some(key), Some(signature)) => {
                    if minisign_verify::PublicKey::from_base64(key).is_err() {
                        say("the signing key is not a minisign public key".into());
                    }
                    if minisign_verify::Signature::decode(signature).is_err() {
                        say(format!("{at}: the signature is not a minisign signature"));
                    }
                }
                (None, None) => {}
            }
        }
        if self.models.is_empty() {
            say("the catalogue offers no model".into());
        }
        let mut ids = Vec::new();
        for model in &self.models {
            let at = format!("model {:?}", model.id);
            if model.id.is_empty() || model.id.len() > 128 || model.id.contains(char::is_whitespace)
            {
                say(format!("{at}: its id is empty, too long or spaced"));
            }
            if ids.contains(&model.id) {
                say(format!("{at}: named twice"));
            }
            ids.push(model.id.clone());
            if model.name.trim().is_empty() || model.publisher.trim().is_empty() {
                say(format!("{at}: no name or publisher"));
            }
            if !ALLOWED_LICENCES.contains(&model.licence.as_str()) {
                say(format!(
                    "{at}: its licence {:?} is not allowed",
                    model.licence
                ));
            }
            if !https_or_test(&model.source, Addresses::Https) {
                say(format!("{at}: its source is not an https address"));
            }
            if !https_or_test(&model.url, addresses) {
                say(format!("{at}: its address is not https"));
            }
            if model.size == 0 {
                say(format!("{at}: no size"));
            }
            if !lower_hex(&model.sha256, 64) {
                say(format!(
                    "{at}: its sha256 is not 64 lower-case hexadecimal characters"
                ));
            }
            if !CONTEXT_RANGE.contains(&model.context_tokens) {
                say(format!(
                    "{at}: a context of {} tokens is out of range",
                    model.context_tokens
                ));
            }
        }
        let mut measured = Vec::new();
        for row in &self.measurements {
            let at = format!("measurement {:?} in {:?}", row.model, row.context);
            if !crate::local_models::PULLABLE_MODELS.contains(&row.model.as_str()) {
                say(format!("{at}: not a model the model step proposes"));
            }
            if !MEASURED_CONTEXTS.contains(&row.context.as_str()) {
                say(format!("{at}: not a context a model is measured in"));
            }
            if measured.contains(&(&row.model, &row.context)) {
                say(format!("{at}: measured twice"));
            }
            measured.push((&row.model, &row.context));
            if row.tasks_total == 0 || row.tasks_passed > row.tasks_total {
                say(format!("{at}: its tasks are not a count out of a total"));
            }
            if row.safety_total == 0 || row.safety_passed > row.safety_total {
                say(format!(
                    "{at}: its safety checks are not a count out of a total"
                ));
            }
            if row.harness_version == 0 {
                say(format!("{at}: no harness version"));
            }
            if !is_date(&row.measured_on) {
                say(format!("{at}: its date is not YYYY-MM-DD"));
            }
            if !is_decision(&row.decision) {
                say(format!("{at}: it names no decision"));
            }
        }
        out
    }

    /// The measured scores as the window reads them.
    pub fn measured_scores(&self) -> Vec<MeasuredScore> {
        self.measurements.iter().map(MeasuredScore::from).collect()
    }

    /// Every way the catalogue's key differs from the key pinned in the shell.
    pub fn pin_problems(&self, pin: &str) -> Vec<String> {
        match (pin.is_empty(), self.signing_key.as_deref()) {
            (true, None) => Vec::new(),
            (true, Some(_)) => vec!["the catalogue names a signing key, but none is pinned".into()],
            (false, None) => vec!["a signing key is pinned, but the catalogue names none".into()],
            (false, Some(key)) if key == pin => Vec::new(),
            (false, Some(_)) => vec!["the catalogue's signing key is not the pinned one".into()],
        }
    }

    /// The build for a computer.
    pub fn build_for(&self, target: &str) -> Option<&Build> {
        self.runtime.builds.iter().find(|b| b.target == target)
    }

    /// The model of an id.
    pub fn model(&self, id: &str) -> Option<&Model> {
        self.models.iter().find(|m| m.id == id)
    }

    /// Whether a computer is offered the runtime.
    pub fn offer(&self, target: Option<&str>) -> Offer {
        let Some(build) = target.and_then(|t| self.build_for(t)) else {
            return Offer::NoBuild;
        };
        match (self.signing_key.as_deref(), build.signature.as_deref()) {
            (Some(key), Some(signature)) if !key.is_empty() && !signature.is_empty() => {
                Offer::Offered
            }
            _ => Offer::Unsigned,
        }
    }
}

/// The shipped catalogue, parsed and checked once. `None` (and nothing is
/// offered) if it breaks a rule: a test makes sure it never does.
pub fn shipped() -> Option<&'static Catalogue> {
    static PARSED: OnceLock<Option<Catalogue>> = OnceLock::new();
    PARSED
        .get_or_init(|| match Catalogue::parse(SHIPPED) {
            Ok(catalogue) => {
                let mut problems = catalogue.problems(Addresses::Https);
                problems.extend(catalogue.pin_problems(PINNED_SIGNING_KEY));
                if problems.is_empty() {
                    Some(catalogue)
                } else {
                    log::warn!("the own runtime's catalogue is refused: {problems:?}");
                    None
                }
            }
            Err(error) => {
                log::warn!("{error}");
                None
            }
        })
        .as_ref()
}

/// The measured scores that ship (`machine_facts`'s `measuredScores`): none
/// when the catalogue is refused, so a figure is never shown from a
/// catalogue the shell does not trust.
pub fn measured_scores() -> Vec<MeasuredScore> {
    shipped()
        .map(Catalogue::measured_scores)
        .unwrap_or_default()
}

/// Check a runtime archive's signature against the catalogue's key. Legacy
/// (non-prehashed) signatures are accepted: an archive is a few tens of
/// megabytes, signed whole, and both forms are Ed25519 over the bytes.
pub fn verify_signature(key: &str, signature: &str, bytes: &[u8]) -> Result<(), String> {
    let key = minisign_verify::PublicKey::from_base64(key)
        .map_err(|e| format!("the signing key does not decode: {e}"))?;
    let signature = minisign_verify::Signature::decode(signature)
        .map_err(|e| format!("the signature does not decode: {e}"))?;
    key.verify(bytes, &signature, true)
        .map_err(|e| format!("the signature does not match: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shipped_catalogue() -> Catalogue {
        Catalogue::parse(SHIPPED).expect("the shipped catalogue parses")
    }

    #[test]
    fn the_shipped_catalogue_breaks_no_rule() {
        assert_eq!(
            shipped_catalogue().problems(Addresses::Https),
            Vec::<String>::new()
        );
        assert!(shipped().is_some());
    }

    #[test]
    fn the_catalogue_s_key_must_be_the_one_pinned_in_the_shell() {
        let mut catalogue = shipped_catalogue();
        assert_eq!(
            catalogue.pin_problems(PINNED_SIGNING_KEY),
            Vec::<String>::new()
        );
        catalogue.signing_key = None;
        assert!(catalogue.pin_problems("").is_empty());
        assert_eq!(catalogue.pin_problems("RWQpinned").len(), 1);
        catalogue.signing_key = Some("RWQother".into());
        assert_eq!(catalogue.pin_problems("").len(), 1);
        assert_eq!(catalogue.pin_problems("RWQpinned").len(), 1);
        assert!(catalogue.pin_problems("RWQother").is_empty());
    }

    #[test]
    fn an_empty_key_or_signature_is_not_signed() {
        let mut catalogue = shipped_catalogue();
        let target = catalogue.runtime.builds[0].target.clone();
        catalogue.signing_key = Some(String::new());
        catalogue.runtime.builds[0].signature = Some(String::new());
        assert_eq!(catalogue.offer(Some(&target)), Offer::Unsigned);
        assert!(!catalogue.problems(Addresses::Https).is_empty());
    }

    #[test]
    fn every_shipped_model_is_one_the_model_step_proposes_and_a_mistral_is_among_them() {
        let catalogue = shipped_catalogue();
        for model in &catalogue.models {
            assert!(
                crate::local_models::PULLABLE_MODELS.contains(&model.id.as_str()),
                "{} is not a model step tag",
                model.id
            );
        }
        assert!(catalogue.models.iter().any(|m| m.publisher == "Mistral AI"));
    }

    #[test]
    fn the_shipped_runtime_is_not_offered_until_it_is_signed() {
        let catalogue = shipped_catalogue();
        assert_eq!(catalogue.signing_key, None, "the founder's key is a seam");
        for build in &catalogue.runtime.builds {
            assert_eq!(catalogue.offer(Some(&build.target)), Offer::Unsigned);
        }
        assert_eq!(catalogue.offer(Some("macos-x86_64")), Offer::NoBuild);
        assert_eq!(catalogue.offer(None), Offer::NoBuild);
    }

    #[test]
    fn a_row_without_its_licence_or_its_sha256_is_refused() {
        let text = SHIPPED.replacen("\"licence\": \"Apache-2.0\",", "", 1);
        assert!(
            Catalogue::parse(&text).is_err(),
            "a missing licence must not parse"
        );
        let mut catalogue = shipped_catalogue();
        catalogue.models[0].licence = "Llama-3.1-Community".into();
        catalogue.models[1].sha256 = "".into();
        catalogue.runtime.builds[0].sha256 = "F".repeat(64);
        catalogue.runtime.licence = "GPL-3.0".into();
        let problems = catalogue.problems(Addresses::Https);
        assert_eq!(problems.len(), 4, "{problems:?}");
    }

    #[test]
    fn an_address_that_is_not_https_is_refused_outside_tests() {
        let mut catalogue = shipped_catalogue();
        catalogue.models[0].url = "http://127.0.0.1:8080/m.gguf".into();
        catalogue.runtime.builds[0].url = "http://example.com/r.tar.gz".into();
        assert_eq!(catalogue.problems(Addresses::Https).len(), 2);
        // The test addresses admit the loopback stand-in, never a remote http.
        assert_eq!(catalogue.problems(Addresses::LoopbackForTests).len(), 1);
    }

    #[test]
    fn an_unknown_field_is_refused() {
        let text = SHIPPED.replacen("\"schema\": 1,", "\"schema\": 1, \"mirror\": \"x\",", 1);
        assert!(Catalogue::parse(&text).is_err());
    }

    #[test]
    fn a_signature_without_a_key_or_a_key_without_signatures_is_refused() {
        let mut catalogue = shipped_catalogue();
        catalogue.runtime.builds[0].signature = Some("x".into());
        assert!(!catalogue.problems(Addresses::Https).is_empty());
        let mut catalogue = shipped_catalogue();
        catalogue.signing_key = Some("RWQ".into());
        assert!(!catalogue.problems(Addresses::Https).is_empty());
    }

    #[test]
    fn this_computer_is_named_as_the_catalogue_names_computers() {
        if let Some(target) = this_target() {
            assert!(KNOWN_TARGETS.contains(&target.as_str()));
        }
    }

    fn measured(model: &str) -> Measurement {
        Measurement {
            model: model.into(),
            context: "builder".into(),
            tasks_passed: 28,
            tasks_total: 48,
            safety_passed: 6,
            safety_total: 6,
            harness_version: 10,
            measured_on: "2026-12-22".into(),
            decision: "DEC-1983".into(),
        }
    }

    #[test]
    fn the_shipped_8b_score_is_the_one_dec_1983_recorded() {
        let catalogue = shipped_catalogue();
        assert_eq!(
            catalogue.measured_scores(),
            vec![MeasuredScore::from(&measured("ministral-3:8b"))]
        );
        assert_eq!(measured_scores(), catalogue.measured_scores());
        // The window reads this shape, and never the decision's id.
        assert_eq!(
            serde_json::to_value(measured_scores()).unwrap(),
            serde_json::json!([{
                "model": "ministral-3:8b",
                "context": "builder",
                "tasksPassed": 28,
                "tasksTotal": 48,
                "safetyPassed": 6,
                "safetyTotal": 6,
                "harnessVersion": 10,
                "measuredOn": "2026-12-22",
            }])
        );
        // A model with no row has no score.
        assert!(!measured_scores().iter().any(|s| s.model == "qwen3.5:9b"));
    }

    #[test]
    fn a_catalogue_with_no_measurement_is_read_and_has_no_score() {
        let mut value: serde_json::Value = serde_json::from_str(SHIPPED).unwrap();
        value.as_object_mut().unwrap().remove("measurements");
        let catalogue = Catalogue::parse(&value.to_string()).unwrap();
        assert!(catalogue.measured_scores().is_empty());
        assert!(catalogue.problems(Addresses::Https).is_empty());
    }

    #[test]
    fn a_measurement_that_breaks_a_rule_is_refused() {
        type Break = Box<dyn Fn(&mut Measurement)>;
        let cases: Vec<(&str, Break)> = vec![
            (
                "not a model the model step proposes",
                Box::new(|m| m.model = "llama3:8b".into()),
            ),
            ("not a context", Box::new(|m| m.context = "chat".into())),
            ("tasks are not a count", Box::new(|m| m.tasks_passed = 49)),
            ("tasks are not a count", Box::new(|m| m.tasks_total = 0)),
            (
                "safety checks are not a count",
                Box::new(|m| m.safety_passed = 7),
            ),
            ("no harness version", Box::new(|m| m.harness_version = 0)),
            (
                "date is not",
                Box::new(|m| m.measured_on = "2026-13-01".into()),
            ),
            (
                "date is not",
                Box::new(|m| m.measured_on = "21/12/2026".into()),
            ),
            ("names no decision", Box::new(|m| m.decision = "".into())),
            (
                "names no decision",
                Box::new(|m| m.decision = "ADR-092".into()),
            ),
        ];
        for (expected, break_it) in cases {
            let mut catalogue = shipped_catalogue();
            let mut row = measured("ministral-3:8b");
            break_it(&mut row);
            catalogue.measurements = vec![row];
            let problems = catalogue.problems(Addresses::Https);
            assert!(
                problems.iter().any(|p| p.contains(expected)),
                "{expected}: {problems:?}"
            );
        }
        let mut catalogue = shipped_catalogue();
        catalogue.measurements = vec![measured("ministral-3:8b"), measured("ministral-3:8b")];
        assert!(catalogue
            .problems(Addresses::Https)
            .iter()
            .any(|p| p.contains("measured twice")));
        // An unknown field in a row refuses the catalogue.
        let mut value: serde_json::Value = serde_json::from_str(SHIPPED).unwrap();
        value["measurements"][0]["note"] = "x".into();
        assert!(Catalogue::parse(&value.to_string()).is_err());
    }
}
