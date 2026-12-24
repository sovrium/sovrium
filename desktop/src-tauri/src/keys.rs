// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The person's AI choice and their key: entered once, the same for every
//! app (ADR-092 A1, DEC-1923), and the `provider` frame each window's builder
//! is handed (DEC-1921 point 3).
//!
//! # Where each half lives
//!
//! * **The choice** (a local model, or a provider with the person's own key,
//!   and the model) is a setting of the shell, in its own store file beside
//!   the settings. It holds no secret.
//! * **The key** lives in the operating system's keychain (Keychain Services,
//!   the Windows Credential Manager, the Secret Service on Linux) through
//!   [`SecretStore`]. It is never written to a settings file, an app's folder,
//!   the configuration file, an environment variable or a log.
//!
//! # How the key reaches a builder
//!
//! As a field of the keyed `provider` frame on that builder's stdin, built by
//! [`provider_fields`] the moment it is written. It is never an argument or an
//! environment variable of any process, and never `set_var` in this one: the
//! engines this shell spawns inherit its environment. The serving engine
//! never receives it. A builder gets a key only while the choice is a key
//! provider; a local model's frame carries none.

use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

use crate::wire;

/// The store file of the AI choice, in the shell's application config folder.
const STORE_FILE: &str = "ai.json";
const STORE_KEY: &str = "choice";

/// The keychain service the shipped app files every key under. A released
/// app's saved keys are found under this exact name, so it never changes.
pub const KEYCHAIN_SERVICE: &str = "com.sovrium.desktop";

/// The keychain service of an app with bundle identifier `identifier`: the
/// identifier itself, so the shipped app keeps [`KEYCHAIN_SERVICE`] and any
/// other build (the test tier's, with its own identifier) has entries of its
/// own and never reads or writes the person's.
pub fn keychain_service(identifier: &str) -> String {
    identifier.to_string()
}

/// The providers a person may bring their own key for (DEC-1921 point 3).
/// Sovrium Cloud AI is not among them until Cloud opens (DEC-1923).
pub const KEY_PROVIDERS: [&str; 5] = [
    "anthropic",
    "openai",
    "mistral",
    "google",
    "openai-compatible",
];

/// The person's AI choice, without the key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChoice {
    /// `ollama`, `sovrium-local` (the own runtime, ADR-166), or one of
    /// [`KEY_PROVIDERS`].
    pub kind: String,
    /// The model name.
    pub model: String,
    /// The local model's loopback address, or an `openai-compatible` address.
    #[serde(default)]
    pub base_url: Option<String>,
}

impl AiChoice {
    /// Whether this choice needs the person's key.
    pub fn needs_key(&self) -> bool {
        KEY_PROVIDERS.contains(&self.kind.as_str())
    }

    /// The keychain account the key of this choice is filed under: one per
    /// provider, so switching between two providers does not lose either key.
    /// An `openai-compatible` key is filed under its address's origin as well,
    /// so a key typed for one server is never handed to another: a changed
    /// address asks for the key again.
    pub fn account(&self) -> String {
        match (
            self.kind.as_str(),
            self.base_url.as_deref().and_then(origin_of),
        ) {
            ("openai-compatible", Some(origin)) => format!("ai-key:openai-compatible:{origin}"),
            (kind, _) => format!("ai-key:{kind}"),
        }
    }

    /// The address on this computer the choice sends words to, when it is one:
    /// a local model, or an `openai-compatible` server on this computer, in
    /// `http` (the only `http` the wire admits: `127.0.0.1`, `::1`, a name
    /// under `localhost`, the wildcard) or `https` (`localhost`,
    /// `127.0.0.0/8`, `::1`, the wildcard).
    pub fn loopback_endpoint(&self) -> Option<&str> {
        let url = self.base_url.as_deref()?;
        match self.kind.as_str() {
            "ollama" => Some(url),
            "openai-compatible"
                if url.starts_with("http://")
                    || crate::machine::loopback_addresses(url).is_some() =>
            {
                Some(url)
            }
            _ => None,
        }
    }

    /// Whether this is an AI on this computer: Ollama, Sovrium's own runtime,
    /// or a server on a loopback literal (DEC-1971 refuses them all where a
    /// listener's owner cannot be named).
    pub fn on_this_computer(&self) -> bool {
        matches!(
            self.kind.as_str(),
            "ollama" | crate::own_runtime::OWN_RUNTIME_KIND
        ) || self.loopback_endpoint().is_some()
    }

    /// Whether this choice may be kept, or handed to a builder, on a system
    /// that can (`local_ai`) or cannot name a listener's owner.
    pub fn allowed_here(&self, local_ai: bool) -> bool {
        local_ai || !self.on_this_computer()
    }
}

/// `scheme://host[:port]` of an address, lower-cased by the URL parser.
fn origin_of(url: &str) -> Option<String> {
    let parsed = tauri::Url::parse(url).ok()?;
    let origin = parsed.origin();
    origin.is_tuple().then(|| origin.ascii_serialization())
}

/// A key held in memory for the moment it is written into a frame. Its
/// `Debug` never prints it, and its bytes are overwritten when it is dropped.
#[derive(Clone, PartialEq, Eq)]
pub struct ApiKey(String);

impl Drop for ApiKey {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.0.zeroize();
    }
}

impl ApiKey {
    pub fn new(text: String) -> Self {
        Self(text)
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for ApiKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ApiKey(<redacted>)")
    }
}

/// Where keys are kept. The OS keychain in the app; a map in memory in tests.
pub trait SecretStore {
    fn get(&self, account: &str) -> Result<Option<ApiKey>, String>;
    fn set(&self, account: &str, key: &ApiKey) -> Result<(), String>;
    fn delete(&self, account: &str) -> Result<(), String>;
}

/// The operating system's keychain, under this app's own service
/// ([`keychain_service`]).
pub struct Keychain {
    service: String,
}

impl Keychain {
    /// The keychain of the running app, filed under its identifier.
    pub fn of<R: Runtime>(app: &AppHandle<R>) -> Self {
        Self {
            service: keychain_service(&app.config().identifier),
        }
    }
}

impl SecretStore for Keychain {
    fn get(&self, account: &str) -> Result<Option<ApiKey>, String> {
        let entry = keyring::Entry::new(&self.service, account).map_err(keychain_error)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(ApiKey(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(keychain_error(error)),
        }
    }

    fn set(&self, account: &str, key: &ApiKey) -> Result<(), String> {
        keyring::Entry::new(&self.service, account)
            .and_then(|entry| entry.set_password(key.expose()))
            .map_err(keychain_error)
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(&self.service, account).map_err(keychain_error)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(keychain_error(error)),
        }
    }
}

/// The store keys and passwords are kept in: the computer's keychain. The
/// scripted build of the test tier keeps them in a file of its own under the
/// test home instead ([`crate::scripted_ui::test_secret_store`]), and never
/// touches the keychain. A build with the feature but another identifier than
/// the test tier's is not the test tier: it keeps them in the keychain.
pub fn secret_store<R: Runtime>(app: &AppHandle<R>) -> Box<dyn SecretStore + Send> {
    #[cfg(feature = "scripted-ui")]
    {
        if crate::scripted_ui::keeps_test_secrets(&app.config().identifier) {
            Box::new(crate::scripted_ui::test_secret_store(app))
        } else {
            Box::new(Keychain::of(app))
        }
    }
    #[cfg(not(feature = "scripted-ui"))]
    {
        Box::new(Keychain::of(app))
    }
}

/// A keychain failure, in words that never carry the key (keyring's errors
/// name the platform's failure, never the secret).
fn keychain_error(error: keyring::Error) -> String {
    format!("the computer's keychain refused: {error}")
}

/// Why an `openai-compatible` choice's address cannot be used, in the
/// person's words: `None` when it can, or when the choice has no address of
/// that kind to check (R8 T2a: one sentence for every invalid address).
pub fn address_refusal(choice: &AiChoice) -> Option<crate::words::Say> {
    match (choice.kind.as_str(), choice.base_url.as_deref()) {
        ("openai-compatible", Some(url))
            if !(wire::is_remote_url(url) && origin_of(url).is_some()) =>
        {
            Some(crate::words::Say::AddressNotUsable)
        }
        _ => None,
    }
}

/// Check a choice before it is kept: the shape the builder's contract will
/// accept, so a choice that could never become a `provider` frame is refused
/// at the door rather than at the first request.
pub fn check_choice(choice: &AiChoice) -> Result<(), String> {
    if choice.model.is_empty() || wire::js_len(&choice.model) > 128 {
        return Err("the model name is empty or too long".into());
    }
    match choice.kind.as_str() {
        "ollama" => match choice.base_url.as_deref() {
            Some(url) if wire::is_loopback_url(url) => Ok(()),
            _ => Err("a local model is reached on this computer only".into()),
        },
        // Only an `openai-compatible` provider takes an address; the others
        // are reached at the address the builder knows for them.
        "openai-compatible" => match choice.base_url.as_deref() {
            None => Err("this provider needs its address".into()),
            Some(_) => match address_refusal(choice) {
                None => Ok(()),
                Some(say) => Err(crate::words::text(say, "en").into()),
            },
        },
        // Sovrium's own runtime (ADR-166): a catalogue model, no address. It
        // never becomes a frame as it is: the frame is the running runtime's
        // (`own_runtime::provider_for`).
        crate::own_runtime::OWN_RUNTIME_KIND => {
            match (&choice.base_url, crate::own_runtime_catalogue::shipped()) {
                (None, Some(catalogue)) if catalogue.model(&choice.model).is_some() => Ok(()),
                (Some(_), _) => Err("this AI takes no address".into()),
                _ => Err("this model is not one Sovrium's own runtime offers".into()),
            }
        }
        kind if KEY_PROVIDERS.contains(&kind) => match choice.base_url {
            None => Ok(()),
            Some(_) => Err("this provider takes no address".into()),
        },
        _ => Err("this AI is not one Sovrium can use yet".into()),
    }
}

/// The fields of the `provider` frame for a choice: the key included only for
/// a key provider, and required there.
pub fn provider_fields(
    choice: &AiChoice,
    key: Option<&ApiKey>,
) -> Result<Map<String, Value>, String> {
    check_choice(choice)?;
    if choice.kind == crate::own_runtime::OWN_RUNTIME_KIND {
        return Err("the own runtime is handed over only while it runs".into());
    }
    let mut provider = Map::new();
    provider.insert("kind".into(), Value::from(choice.kind.as_str()));
    provider.insert("model".into(), Value::from(choice.model.as_str()));
    if let Some(url) = &choice.base_url {
        provider.insert("baseUrl".into(), Value::from(url.as_str()));
    }
    if choice.needs_key() {
        let key = key.ok_or_else(|| "the key for this AI is missing".to_string())?;
        provider.insert("apiKey".into(), Value::from(key.expose()));
    }
    let mut fields = Map::new();
    fields.insert("provider".into(), Value::Object(provider));
    Ok(fields)
}

/// What the screens may know about the choice: never the key, only whether one
/// is kept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChoiceView {
    pub choice: Option<AiChoice>,
    pub has_key: bool,
    /// Whether the kept choice is an AI on this computer
    /// ([`AiChoice::on_this_computer`]): a local model, or a server of the
    /// person's own key at an address on this computer (R16). The window
    /// reads this and never parses the address itself. `false` with no choice.
    pub on_this_computer: bool,
}

impl ChoiceView {
    /// The view of `choice`, with or without a key kept for it.
    pub fn of(choice: Option<AiChoice>, has_key: bool) -> Self {
        let on_this_computer = choice.as_ref().is_some_and(AiChoice::on_this_computer);
        ChoiceView {
            choice,
            has_key,
            on_this_computer,
        }
    }
}

/// Read the choice from the shell's store.
pub fn load_choice<R: Runtime>(app: &AppHandle<R>) -> Option<AiChoice> {
    let store = app.store(STORE_FILE).ok()?;
    store
        .get(STORE_KEY)
        .and_then(|value| serde_json::from_value(value).ok())
}

/// Keep the choice in the shell's store (no secret in it).
pub fn save_choice<R: Runtime>(app: &AppHandle<R>, choice: &AiChoice) -> Result<(), String> {
    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    store.set(
        STORE_KEY,
        serde_json::to_value(choice).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())
}

/// The keychain half of keeping a choice: the choice is checked first
/// ([`check_choice`]), so a choice the builder would refuse (a first-party
/// provider carrying an address, say) never reaches the keychain; then the key,
/// when one is given, is filed under the choice's account. Answers whether a
/// key is now kept for it, and refuses a key choice left without one.
pub fn keep_key(
    secrets: &dyn SecretStore,
    choice: &AiChoice,
    key: Option<&ApiKey>,
) -> Result<bool, String> {
    check_choice(choice)?;
    if let Some(key) = key {
        if !choice.needs_key() {
            return Err("this AI takes no key".into());
        }
        if key.expose().is_empty() || wire::js_len(key.expose()) > 1024 {
            return Err("the key is empty or too long".into());
        }
        secrets.set(&choice.account(), key)?;
    }
    let has_key = choice.needs_key() && secrets.get(&choice.account())?.is_some();
    if choice.needs_key() && !has_key {
        return Err("the key for this AI is missing".into());
    }
    Ok(has_key)
}

/// Keep a new choice, and its key in `secrets` when one is given. Answers the
/// view the screens get back.
pub fn write_choice<R: Runtime>(
    app: &AppHandle<R>,
    secrets: &dyn SecretStore,
    choice: AiChoice,
    key: Option<ApiKey>,
) -> Result<ChoiceView, String> {
    let has_key = keep_key(secrets, &choice, key.as_ref())?;
    save_choice(app, &choice)?;
    Ok(ChoiceView::of(Some(choice), has_key))
}

/// The `provider` frame fields for the current choice, the key read from the
/// keychain at this moment. `None` before any choice is made.
pub fn current_provider<R: Runtime>(
    app: &AppHandle<R>,
    secrets: &dyn SecretStore,
) -> Result<Option<Map<String, Value>>, String> {
    let Some(choice) = load_choice(app) else {
        return Ok(None);
    };
    let key = if choice.needs_key() {
        secrets.get(&choice.account())?
    } else {
        None
    };
    provider_fields(&choice, key.as_ref()).map(Some)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    /// A keychain in memory, for tests that must not touch the person's.
    #[derive(Default)]
    pub(crate) struct MemoryStore(pub Mutex<HashMap<String, String>>);

    impl SecretStore for MemoryStore {
        fn get(&self, account: &str) -> Result<Option<ApiKey>, String> {
            Ok(self.0.lock().unwrap().get(account).cloned().map(ApiKey))
        }
        fn set(&self, account: &str, key: &ApiKey) -> Result<(), String> {
            self.0
                .lock()
                .unwrap()
                .insert(account.into(), key.expose().into());
            Ok(())
        }
        fn delete(&self, account: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(account);
            Ok(())
        }
    }

    fn local() -> AiChoice {
        AiChoice {
            kind: "ollama".into(),
            model: "ministral-3:8b".into(),
            base_url: Some("http://127.0.0.1:11434".into()),
        }
    }

    #[test]
    fn where_no_owner_can_be_named_no_ai_on_this_computer_is_allowed_and_an_account_is() {
        let own = AiChoice {
            kind: crate::own_runtime::OWN_RUNTIME_KIND.into(),
            model: "ministral-3:8b".into(),
            base_url: None,
        };
        let loopback = AiChoice {
            kind: "openai-compatible".into(),
            model: "a-model".into(),
            base_url: Some("http://127.0.0.1:1234/v1".into()),
        };
        let remote = AiChoice {
            kind: "openai-compatible".into(),
            model: "a-model".into(),
            base_url: Some("https://api.example.test/v1".into()),
        };
        for choice in [local(), own.clone(), loopback.clone()] {
            assert!(choice.on_this_computer(), "{choice:?}");
            assert!(!choice.allowed_here(false), "{choice:?}");
            assert!(choice.allowed_here(true), "{choice:?}");
        }
        for choice in [mistral(), remote] {
            assert!(!choice.on_this_computer(), "{choice:?}");
            assert!(choice.allowed_here(false), "{choice:?}");
        }
    }

    fn mistral() -> AiChoice {
        AiChoice {
            kind: "mistral".into(),
            model: "mistral-large-latest".into(),
            base_url: None,
        }
    }

    #[test]
    fn the_shipped_app_keeps_the_keychain_service_its_saved_keys_are_under() {
        // A released app filed every key under this exact name: it must not
        // move by a byte, or the person's saved keys are no longer found.
        assert_eq!(KEYCHAIN_SERVICE.as_bytes(), b"com.sovrium.desktop");
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let shipped = config["identifier"].as_str().unwrap();
        assert_eq!(keychain_service(shipped), KEYCHAIN_SERVICE);
    }

    #[test]
    fn another_identifier_never_shares_the_shipped_keychain_service() {
        for other in [
            "com.example.test-build",
            "com.sovrium.desktop.other",
            "com.sovrium",
        ] {
            assert_ne!(keychain_service(other), KEYCHAIN_SERVICE, "{other}");
        }
    }

    #[test]
    fn a_compatible_server_named_localhost_in_http_may_be_kept_a_local_model_not() {
        let at = |kind: &str, url: &str| AiChoice {
            kind: kind.into(),
            model: "m".into(),
            base_url: Some(url.into()),
        };
        for url in [
            "http://localhost:1234/v1",
            "http://api.localhost:1234/v1",
            "http://0.0.0.0:1234/v1",
            "http://[::]:1234/v1",
        ] {
            let choice = at("openai-compatible", url);
            assert_eq!(check_choice(&choice), Ok(()), "{url}");
            assert_eq!(choice.loopback_endpoint(), Some(url), "{url}");
            assert!(choice.on_this_computer(), "{url}");
        }
        for url in [
            "http://localhost.example.com:1234/v1",
            "http://localhost/v1",
            "http://127.0.0.2:1234/v1",
            "http://localhost..:1234/v1",
            "https://localhost..:8443/v1",
            "https://a..localhost:8443/v1",
            "https://.localhost:8443/v1",
            "https://..:8443/v1",
            "http://api.example.com/v1",
        ] {
            let choice = at("openai-compatible", url);
            assert_eq!(
                address_refusal(&choice),
                Some(crate::words::Say::AddressNotUsable),
                "{url}"
            );
            assert_eq!(
                check_choice(&choice),
                Err(crate::words::text(crate::words::Say::AddressNotUsable, "en").into()),
                "{url}"
            );
        }
        assert_eq!(
            address_refusal(&at("openai-compatible", "https://localhost.:8443/v1")),
            None
        );
        assert_eq!(
            address_refusal(&at("ollama", "http://localhost:11434")),
            None
        );
        assert!(check_choice(&at("ollama", "http://localhost:11434")).is_err());
    }

    #[test]
    fn a_key_never_reaches_a_debug_line() {
        let key = ApiKey::new("sk-very-secret".into());
        assert!(!format!("{key:?}").contains("very-secret"));
    }

    #[test]
    fn a_local_model_frame_carries_no_key() {
        let fields = provider_fields(&local(), Some(&ApiKey::new("sk-x".into()))).unwrap();
        assert!(fields["provider"].get("apiKey").is_none());
        assert!(!serde_json::to_string(&fields).unwrap().contains("sk-x"));
    }

    #[test]
    fn a_key_provider_frame_carries_its_key_and_is_one_the_builder_accepts() {
        let key = crate::computer::ChannelKey::from_bytes(&[1u8; 32]);
        let fields = provider_fields(&mistral(), Some(&ApiKey::new("sk-x".into()))).unwrap();
        assert_eq!(fields["provider"]["apiKey"], "sk-x");
        let line = crate::builder_channel::inbound_line(&key, "provider", fields).unwrap();
        let frame: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(
            crate::builder_channel::classify(crate::builder_channel::check_inbound, &frame, &key),
            "provider"
        );
        assert!(provider_fields(&mistral(), None).is_err());
    }

    #[test]
    fn a_choice_the_builder_would_refuse_is_refused_at_the_door() {
        let mut off_machine = local();
        off_machine.base_url = Some("http://192.168.1.4:11434".into());
        assert!(check_choice(&off_machine).is_err());
        let mut by_name = local();
        by_name.base_url = Some("http://localhost:11434".into());
        assert!(check_choice(&by_name).is_err());
        let cloud = AiChoice {
            kind: "sovrium".into(),
            model: "x".into(),
            base_url: None,
        };
        assert!(check_choice(&cloud).is_err());
        let compatible = AiChoice {
            kind: "openai-compatible".into(),
            model: "m".into(),
            base_url: None,
        };
        assert!(check_choice(&compatible).is_err());
        let plain_http = AiChoice {
            base_url: Some("http://api.example.com".into()),
            ..compatible.clone()
        };
        assert!(check_choice(&plain_http).is_err());
        let https = AiChoice {
            base_url: Some("https://api.example.com/v1".into()),
            ..compatible
        };
        assert!(check_choice(&https).is_ok());
    }

    #[test]
    fn each_provider_keeps_its_own_key() {
        let store = MemoryStore::default();
        store
            .set(&mistral().account(), &ApiKey::new("sk-m".into()))
            .unwrap();
        let openai = AiChoice {
            kind: "openai".into(),
            model: "gpt".into(),
            base_url: None,
        };
        assert_ne!(mistral().account(), openai.account());
        assert!(store.get(&openai.account()).unwrap().is_none());
        assert_eq!(
            store.get(&mistral().account()).unwrap().unwrap().expose(),
            "sk-m"
        );
    }

    #[test]
    fn only_an_openai_compatible_provider_takes_an_address() {
        let redirected = AiChoice {
            base_url: Some("https://elsewhere.example.com/v1".into()),
            ..mistral()
        };
        assert!(check_choice(&redirected).is_err());
    }

    #[test]
    fn a_first_party_choice_carrying_an_address_never_reaches_the_keychain_or_the_builder() {
        // DEC-1926 point 5: only `openai-compatible` takes an address.
        for kind in ["anthropic", "openai", "mistral", "google"] {
            let pointed = AiChoice {
                kind: kind.into(),
                model: "m".into(),
                base_url: Some("https://elsewhere.example.com/v1".into()),
            };
            let store = MemoryStore::default();
            let key = ApiKey::new("sk-secret".into());
            assert!(keep_key(&store, &pointed, Some(&key)).is_err(), "{kind}");
            assert!(
                store.0.lock().unwrap().is_empty(),
                "{kind}: a key was written"
            );
            assert!(provider_fields(&pointed, Some(&key)).is_err(), "{kind}");
            // And the frame itself, were it ever built, is one the contract refuses.
            let frame = serde_json::json!({
                "v": 1, "k": "a".repeat(64), "type": "provider",
                "provider": {"kind": kind, "model": "m", "apiKey": "sk-secret",
                    "baseUrl": "https://elsewhere.example.com/v1"}
            });
            assert!(
                crate::builder_channel::check_inbound(&frame).is_err(),
                "{kind}"
            );
        }
        // The same provider without the address is kept.
        let store = MemoryStore::default();
        let key = ApiKey::new("sk-m".into());
        assert_eq!(keep_key(&store, &mistral(), Some(&key)), Ok(true));
        assert!(keep_key(&store, &local(), Some(&key)).is_err());
        assert_eq!(keep_key(&store, &local(), None), Ok(false));
    }

    #[test]
    fn an_openai_compatible_choice_needs_its_address() {
        let store = MemoryStore::default();
        let bare = AiChoice {
            kind: "openai-compatible".into(),
            model: "m".into(),
            base_url: None,
        };
        let key = ApiKey::new("sk".into());
        assert!(keep_key(&store, &bare, Some(&key)).is_err());
        assert!(store.0.lock().unwrap().is_empty());
    }

    #[test]
    fn a_compatible_key_is_filed_under_its_server() {
        let at = |url: &str| AiChoice {
            kind: "openai-compatible".into(),
            model: "m".into(),
            base_url: Some(url.into()),
        };
        let one = at("https://llm.example.com/v1");
        let same_server = at("https://LLM.example.com/other");
        let other = at("https://llm.example.org/v1");
        assert_eq!(
            one.account(),
            "ai-key:openai-compatible:https://llm.example.com"
        );
        assert_eq!(one.account(), same_server.account());
        assert_ne!(one.account(), other.account());
        // The key typed for one server is not found for another.
        let store = MemoryStore::default();
        store
            .set(&one.account(), &ApiKey::new("sk-1".into()))
            .unwrap();
        assert!(store.get(&other.account()).unwrap().is_none());
        assert_eq!(mistral().account(), "ai-key:mistral");
    }

    #[test]
    fn the_loopback_endpoint_of_a_choice_is_the_one_the_owner_check_runs_on() {
        assert_eq!(local().loopback_endpoint(), Some("http://127.0.0.1:11434"));
        let on_machine = AiChoice {
            kind: "openai-compatible".into(),
            model: "m".into(),
            base_url: Some("http://127.0.0.1:8080/v1".into()),
        };
        assert_eq!(
            on_machine.loopback_endpoint(),
            Some("http://127.0.0.1:8080/v1")
        );
        let remote = AiChoice {
            base_url: Some("https://llm.example.com/v1".into()),
            ..on_machine
        };
        assert_eq!(remote.loopback_endpoint(), None);
        assert_eq!(mistral().loopback_endpoint(), None);
    }

    #[test]
    fn a_server_on_this_computer_is_one_in_either_scheme_and_refused_where_local_ai_is() {
        let at = |url: &str| AiChoice {
            kind: "openai-compatible".into(),
            model: "m".into(),
            base_url: Some(url.into()),
        };
        for scheme in ["http", "https"] {
            for host in ["127.0.0.1:8080", "[::1]:8080"] {
                let url = format!("{scheme}://{host}/v1");
                assert_eq!(at(&url).loopback_endpoint(), Some(url.as_str()));
            }
        }
        for url in [
            "https://localhost:8443/v1",
            "https://127.9.9.9:8443/v1",
            "https://[::1]/v1",
            "http://0.0.0.0:8080/v1",
            "https://0.0.0.0:8443/v1",
        ] {
            let choice = at(url);
            assert_eq!(choice.loopback_endpoint(), Some(url), "{url}");
            assert!(choice.on_this_computer(), "{url}");
            // Refused where a listener's owner cannot be named (DEC-1971),
            // kept, owner-checked, where it can.
            assert!(!choice.allowed_here(false), "{url}");
            assert!(choice.allowed_here(true), "{url}");
            assert_eq!(
                crate::builders::refusal_here(&choice, false),
                Some(crate::words::Say::LocalAiNotOnThisSystem)
            );
            assert_eq!(crate::builders::refusal_here(&choice, true), None);
        }
        // A server that leaves the computer is allowed everywhere.
        let remote = at("https://llm.example.com/v1");
        assert_eq!(remote.loopback_endpoint(), None);
        assert!(remote.allowed_here(false));
        assert_eq!(crate::builders::refusal_here(&remote, false), None);
    }

    #[test]
    fn the_stored_choice_has_no_field_for_a_key() {
        let json = serde_json::to_string(&mistral()).unwrap();
        assert!(!json.to_lowercase().contains("key"));
    }
}
