// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The sentences a native command answers with when it refuses, in the
//! interface's language (DEC-1927: "their errors come back as one sentence in
//! the interface's language, which the panel shows as is"; DEC-1923 point 3:
//! French and English at key parity).
//!
//! Each sentence says what happened in the person's words: no path, no port,
//! no code, nothing technical (DEC-1923 point 4). The English ones are
//! DEC-1927's own words; a test holds every sentence present in both
//! languages.

use tauri::{AppHandle, Runtime};

/// A refusal the panel shows as is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Say {
    /// "Open an app I already have": the folder holds no app.
    NoAppInFolder,
    /// "Open an app I already have": an app file Sovrium cannot open.
    NotAnApp,
    /// The menu of apps: an id the list no longer holds.
    NotInList,
    /// The menu of apps: the app's folder is gone.
    FolderGone,
    /// Download a model: Ollama is not installed or not running yet.
    OllamaMissing,
    /// Download a model: stopped (cancelled or interrupted); it resumes.
    DownloadStopped,
    /// Download a model: the disk is full.
    NoSpace,
    /// Download a model: a model the guided install does not propose.
    ModelNotOffered,
    /// Download a model: the server on this computer is not the person's own.
    LocalAiNotYours,
    /// An own-key server at an `https` name on this computer (`localhost`)
    /// that the person's own listener holds on one loopback address only: the
    /// name may still reach the other one (R17). The sentence names the one
    /// thing to write instead, the only address it ever names.
    AddressNotOnlyYours,
    /// An own-key server's address Sovrium cannot use: not `https`, not
    /// `http` on this computer, or a host with an empty label (R8 T2a).
    AddressNotUsable,
    /// A window could not be opened.
    WindowFailed,
    /// `app_create`: a door this wave does not offer yet.
    DoorNotAvailable,
    /// `app_create`: no folder could be made under Documents.
    NoFolderInDocuments,
    /// `app_create`: the scaffold failed.
    AppNotMade,
    /// `open_external`: an address the link door does not open.
    LinkRefused,
    /// The app pane: the window cannot hold the app safely, so it stays blank.
    AppCannotBeShown,
    /// The assistant's process ended during a request (DEC-1956 point 3).
    AssistantEnded,
    /// `app_create`, the tool door: the file is no export the import reads.
    NotAnExport,
    /// `app_create`, the link door: nothing confirmed is waiting any more.
    LinkExpired,
    /// "Passwords and keys" with no app open in the window.
    NoAppOpen,
    /// The engine did not say which passwords and keys the app asks for.
    SecretsUnread,
    /// A name or a value "Passwords and keys" does not keep.
    SecretRefused,
    /// The keychain did not take or drop a value.
    SecretNotKept,
    /// The own runtime: a download did not match what was expected and was deleted.
    DownloadDamaged,
    /// The own runtime: the AI did not start on this computer.
    AiNotStarted,
    /// The own runtime: the AI stopped on its own on this computer (R9).
    AiStopped,
    /// An AI on this computer, on a system where Sovrium cannot name who
    /// answers at its address (DEC-1971, Windows today).
    LocalAiNotOnThisSystem,
}

/// The sentence for `say` in `locale` (`fr`, else English).
pub fn text(say: Say, locale: &str) -> &'static str {
    let fr = locale == "fr";
    match say {
        Say::NoAppInFolder if fr => "Ce dossier ne contient aucune app Sovrium.",
        Say::NoAppInFolder => "This folder holds no Sovrium app.",
        Say::NotAnApp if fr => "Ce fichier n’est pas une app que Sovrium peut ouvrir.",
        Say::NotAnApp => "This file is not an app Sovrium can open.",
        Say::NotInList if fr => "Cette app n’est plus dans ta liste.",
        Say::NotInList => "This app is no longer in your list.",
        Say::FolderGone if fr => "Le dossier de ton app est introuvable.",
        Say::FolderGone => "This app's folder can no longer be found.",
        Say::OllamaMissing if fr => "Ollama n’est pas encore sur cet ordinateur.",
        Say::OllamaMissing => "Ollama is not on this computer yet.",
        Say::DownloadStopped if fr => {
            "Le téléchargement s’est interrompu. Il reprendra là où il en était."
        }
        Say::DownloadStopped => "The download stopped. It will pick up where it left off.",
        Say::NoSpace if fr => "Il n’y a pas assez d’espace sur cet ordinateur.",
        Say::NoSpace => "There is not enough space on this computer.",
        Say::ModelNotOffered if fr => "Ce modèle ne peut pas être téléchargé ici.",
        Say::ModelNotOffered => "This model cannot be downloaded here.",
        Say::LocalAiNotYours if fr => {
            "Impossible de vérifier que l’IA locale de cet ordinateur est bien la tienne : rien ne lui a été envoyé."
        }
        Say::LocalAiNotYours => {
            "The local AI on this computer could not be confirmed as yours, so nothing was sent to it."
        }
        Say::AddressNotOnlyYours if fr => {
            "Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost."
        }
        Say::AddressNotOnlyYours => {
            "Sovrium could not make sure this address reaches only your AI, so nothing was sent. In Settings, write 127.0.0.1 in its address instead of localhost."
        }
        Say::AddressNotUsable if fr => {
            "Sovrium ne peut pas utiliser cette adresse. Vérifie-la : elle commence par https://, ou par http:// pour un serveur sur cet ordinateur."
        }
        Say::AddressNotUsable => {
            "Sovrium cannot use this address. Check it: it starts with https://, or http:// for a server on this computer."
        }
        Say::WindowFailed if fr => "La fenêtre n’a pas pu s’ouvrir. Réessaie.",
        Say::WindowFailed => "The window could not be opened. Try again.",
        Say::DoorNotAvailable if fr => "Cette façon de commencer n’est pas encore disponible.",
        Say::DoorNotAvailable => "This way to start is not available yet.",
        Say::NoFolderInDocuments if fr => {
            "Sovrium n’a pas pu créer de dossier pour ton app dans Documents."
        }
        Say::NoFolderInDocuments => "Sovrium could not make a folder for your app in Documents.",
        Say::AppNotMade if fr => "Ton app n’a pas pu être créée. Réessaie.",
        Say::AppNotMade => "Your app could not be made. Try again.",
        Say::LinkRefused if fr => "Ce lien ne peut pas être ouvert.",
        Say::LinkRefused => "This link cannot be opened.",
        Say::AppCannotBeShown if fr => "Ton app ne peut pas être affichée ici.",
        Say::AppCannotBeShown => "Your app cannot be shown here.",
        Say::AssistantEnded if fr => "Sovrium s’est arrêté pendant ta demande. Envoie-la de nouveau.",
        Say::AssistantEnded => "Sovrium stopped working on your request. Send it again.",
        Say::NotAnExport if fr => "Ce fichier n’est pas un export que Sovrium peut lire.",
        Say::NotAnExport => "This file is not an export Sovrium can read.",
        Say::LinkExpired if fr => "Ce lien a expiré. Ouvre-le de nouveau.",
        Say::LinkExpired => "This link has expired. Open it again.",
        Say::NoAppOpen if fr => "Ouvre d’abord une app.",
        Say::NoAppOpen => "Open an app first.",
        Say::SecretsUnread if fr => "Sovrium n’a pas pu lire ce que demande cette app. Réessaie.",
        Say::SecretsUnread => "Sovrium could not read what this app asks for. Try again.",
        Say::SecretRefused if fr => "Sovrium ne peut pas garder ce mot de passe ou cette clé.",
        Say::SecretRefused => "Sovrium cannot keep this password or key.",
        Say::SecretNotKept if fr => "Le trousseau de cet ordinateur n’a pas pu l’enregistrer. Réessaie.",
        Say::SecretNotKept => "This computer’s keychain could not save it. Try again.",
        Say::DownloadDamaged if fr => {
            "Le téléchargement est arrivé abîmé, alors Sovrium l’a supprimé. Réessaie pour le reprendre depuis le début."
        }
        Say::DownloadDamaged => {
            "The download arrived damaged, so Sovrium deleted it. Try again to download it from the start."
        }
        Say::AiNotStarted if fr => {
            "Ton IA n’a pas démarré sur cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages."
        }
        Say::AiNotStarted => {
            "Your AI did not start on this computer. Try again, or choose another AI in Settings."
        }
        Say::AiStopped if fr => {
            "Ton IA s’est arrêtée sur cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages."
        }
        Say::AiStopped => {
            "Your AI stopped on this computer. Try again, or choose another AI in Settings."
        }
        Say::LocalAiNotOnThisSystem if fr => {
            "Une IA sur cet ordinateur n’est pas encore disponible sur Windows. Choisis une autre IA dans les Réglages."
        }
        Say::LocalAiNotOnThisSystem => {
            "An AI on this computer is not available on Windows yet. Choose another AI in Settings."
        }
    }
}

/// The native question asked before the app pane hands an outside address to
/// the person's browser, naming the address's host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutsidePrompt {
    pub title: &'static str,
    pub message: String,
    pub open: &'static str,
    pub cancel: &'static str,
}

/// The question for `host` in `locale` (`fr`, else English).
pub fn open_outside(host: &str, locale: &str) -> OutsidePrompt {
    if locale == "fr" {
        OutsidePrompt {
            title: "Ouvrir ce lien dans ton navigateur ?",
            message: format!("Ton app veut ouvrir {host} dans ton navigateur."),
            open: "Ouvrir",
            cancel: "Annuler",
        }
    } else {
        OutsidePrompt {
            title: "Open this link in your browser?",
            message: format!("Your app wants to open {host} in your browser."),
            open: "Open",
            cancel: "Cancel",
        }
    }
}

/// `app_create`, the tool door by connecting: the tool could not be reached
/// with the access and the id the person gave (DEC-1955 point 2, DEC-1957
/// point 5), naming the tool.
pub fn could_not_reach(tool: &str, locale: &str) -> String {
    if locale == "fr" {
        format!("Sovrium n’a pas pu joindre {tool} avec cet accès. Vérifie-le et réessaie.")
    } else {
        format!("Sovrium could not reach {tool} with this access. Check it and try again.")
    }
}

/// The sentence for `say` in the interface's current language.
pub fn say<R: Runtime>(app: &AppHandle<R>, say: Say) -> String {
    text(say, &crate::builders::locale(app)).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Say; 28] = [
        Say::NoAppInFolder,
        Say::NotAnApp,
        Say::NotInList,
        Say::FolderGone,
        Say::OllamaMissing,
        Say::DownloadStopped,
        Say::NoSpace,
        Say::ModelNotOffered,
        Say::LocalAiNotYours,
        Say::AddressNotOnlyYours,
        Say::AddressNotUsable,
        Say::WindowFailed,
        Say::DoorNotAvailable,
        Say::NoFolderInDocuments,
        Say::AppNotMade,
        Say::LinkRefused,
        Say::AppCannotBeShown,
        Say::AssistantEnded,
        Say::NotAnExport,
        Say::LinkExpired,
        Say::NoAppOpen,
        Say::SecretsUnread,
        Say::SecretRefused,
        Say::SecretNotKept,
        Say::DownloadDamaged,
        Say::AiNotStarted,
        Say::AiStopped,
        Say::LocalAiNotOnThisSystem,
    ];

    #[test]
    fn every_sentence_exists_in_both_languages_and_differs() {
        for say in ALL {
            let (en, fr) = (text(say, "en"), text(say, "fr"));
            assert!(!en.is_empty() && !fr.is_empty(), "{say:?}");
            assert_ne!(en, fr, "{say:?} is not translated");
            assert!(en.ends_with('.') && fr.ends_with('.'), "{say:?}");
        }
    }

    #[test]
    fn the_english_sentences_are_dec_1927_s_own_words() {
        assert_eq!(
            text(Say::NoAppInFolder, "en"),
            "This folder holds no Sovrium app."
        );
        assert_eq!(
            text(Say::NotAnApp, "en"),
            "This file is not an app Sovrium can open."
        );
        assert_eq!(
            text(Say::NotInList, "en"),
            "This app is no longer in your list."
        );
        assert_eq!(
            text(Say::FolderGone, "en"),
            "This app's folder can no longer be found."
        );
        assert_eq!(
            text(Say::OllamaMissing, "en"),
            "Ollama is not on this computer yet."
        );
        assert_eq!(
            text(Say::DownloadStopped, "en"),
            "The download stopped. It will pick up where it left off."
        );
        assert_eq!(
            text(Say::NoSpace, "en"),
            "There is not enough space on this computer."
        );
    }

    #[test]
    fn no_sentence_names_a_technical_detail() {
        for say in ALL {
            for locale in ["en", "fr"] {
                let sentence = text(say, locale);
                for word in ["http", "127.0.0.1", "11434", "/", "error", "erreur"] {
                    // The one sentence that tells the person what to write
                    // in Settings names that address, and only it (R17).
                    if say == Say::AddressNotOnlyYours && word == "127.0.0.1" {
                        continue;
                    }
                    // The one sentence that says how an address starts names
                    // the two schemes, and only them (R8 T2a).
                    if say == Say::AddressNotUsable && matches!(word, "http" | "/") {
                        continue;
                    }
                    assert!(!sentence.contains(word), "{say:?} {locale}: {sentence}");
                }
            }
        }
    }

    #[test]
    fn the_french_says_tu_never_vous() {
        // The house voice (`voice-and-microcopy.md`): the panel says `tu`.
        for say in ALL {
            let fr = text(say, "fr").to_lowercase();
            for word in ["vous", "votre", "vos ", "vôtre", "réessayez"] {
                assert!(!fr.contains(word), "{say:?}: {fr}");
            }
        }
    }

    #[test]
    fn the_app_create_sentences_are_dec_1933_s_own_words() {
        assert_eq!(
            text(Say::DoorNotAvailable, "en"),
            "This way to start is not available yet."
        );
        assert_eq!(
            text(Say::NoFolderInDocuments, "en"),
            "Sovrium could not make a folder for your app in Documents."
        );
        assert_eq!(
            text(Say::AppNotMade, "en"),
            "Your app could not be made. Try again."
        );
        assert_eq!(
            text(Say::AppNotMade, "fr"),
            "Ton app n’a pas pu être créée. Réessaie."
        );
        assert_eq!(
            text(Say::NoSpace, "fr"),
            "Il n’y a pas assez d’espace sur cet ordinateur."
        );
        assert_eq!(text(Say::LinkRefused, "en"), "This link cannot be opened.");
    }

    #[test]
    fn the_own_runtime_sentences_are_the_pilot_s_own_words() {
        assert_eq!(
            text(Say::DownloadDamaged, "en"),
            "The download arrived damaged, so Sovrium deleted it. Try again to download it from the start."
        );
        assert_eq!(
            text(Say::DownloadDamaged, "fr"),
            "Le téléchargement est arrivé abîmé, alors Sovrium l’a supprimé. Réessaie pour le reprendre depuis le début."
        );
        assert_eq!(
            text(Say::AiNotStarted, "en"),
            "Your AI did not start on this computer. Try again, or choose another AI in Settings."
        );
        assert_eq!(
            text(Say::AiNotStarted, "fr"),
            "Ton IA n’a pas démarré sur cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages."
        );
        assert_eq!(
            text(Say::AiStopped, "en"),
            "Your AI stopped on this computer. Try again, or choose another AI in Settings."
        );
        assert_eq!(
            text(Say::AiStopped, "fr"),
            "Ton IA s’est arrêtée sur cet ordinateur. Réessaie, ou choisis une autre IA dans les Réglages."
        );
        assert_eq!(
            text(Say::LocalAiNotOnThisSystem, "en"),
            "An AI on this computer is not available on Windows yet. Choose another AI in Settings."
        );
        assert_eq!(
            text(Say::LocalAiNotOnThisSystem, "fr"),
            "Une IA sur cet ordinateur n’est pas encore disponible sur Windows. Choisis une autre IA dans les Réglages."
        );
    }

    #[test]
    fn an_https_name_held_on_one_address_only_has_the_pilot_s_own_words() {
        assert_eq!(
            text(Say::AddressNotOnlyYours, "en"),
            "Sovrium could not make sure this address reaches only your AI, so nothing was sent. In Settings, write 127.0.0.1 in its address instead of localhost."
        );
        assert_eq!(
            text(Say::AddressNotOnlyYours, "fr"),
            "Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost."
        );
        // Not the words for a listener of another user's.
        assert_ne!(
            text(Say::AddressNotOnlyYours, "en"),
            text(Say::LocalAiNotYours, "en")
        );
    }

    #[test]
    fn an_address_sovrium_cannot_use_has_the_pilot_s_own_words() {
        assert_eq!(
            text(Say::AddressNotUsable, "en"),
            "Sovrium cannot use this address. Check it: it starts with https://, or http:// for a server on this computer."
        );
        assert_eq!(
            text(Say::AddressNotUsable, "fr"),
            "Sovrium ne peut pas utiliser cette adresse. Vérifie-la : elle commence par https://, ou par http:// pour un serveur sur cet ordinateur."
        );
    }

    #[test]
    fn the_outside_link_question_names_the_host_in_both_languages() {
        let en = open_outside("example.com", "en");
        let fr = open_outside("example.com", "fr");
        assert!(en.message.contains("example.com") && fr.message.contains("example.com"));
        assert_ne!(en.title, fr.title);
        assert_ne!(en.open, fr.open);
        assert!(!fr.message.to_lowercase().contains("votre"));
        assert_eq!(open_outside("example.com", "de"), en);
    }

    #[test]
    fn a_tool_that_cannot_be_reached_is_named_in_both_languages() {
        assert_eq!(
            could_not_reach("Airtable", "en"),
            "Sovrium could not reach Airtable with this access. Check it and try again."
        );
        let fr = could_not_reach("Airtable", "fr");
        assert!(fr.contains("Airtable") && fr.ends_with("réessaie."), "{fr}");
        assert!(!fr.to_lowercase().contains("vous"));
        assert_eq!(could_not_reach("Zite", "de"), could_not_reach("Zite", "en"));
    }

    #[test]
    fn an_unknown_language_reads_english() {
        assert_eq!(text(Say::NotInList, "de"), text(Say::NotInList, "en"));
    }
}
