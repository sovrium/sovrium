// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The two doors Welcome opens beside "Start from a description" (DEC-1955
//! point 2): "From a tool I use today" and an app of the catalogue, called
//! ready-made only once enough of them passed the bar (DEC-2164).
//!
//! # What lives here
//!
//! The data both doors list, as one module the answers and their tests read:
//! the apps of the catalogue grouped by the person's need
//! ([`catalogue_apps`]), those of them offered as ready-made ([`ready_made`]),
//! and the tools whose data Sovrium brings over ([`TOOLS`]). All come from or
//! are checked against the template catalogue (`src/templates/catalog.json`),
//! read at build time: an app is a catalogue entry whose `jobs` names a need,
//! with the name and sentence its `jobs` holds, and a tool no catalogue entry
//! imports from fails a test here. No vendor-coined label appears: an app is
//! named for what it does.
//!
//! # What crosses to the panel
//!
//! Names and sentences in the interface's language, a catalogue slug or a
//! tool id, the page of a new app where a person brings their data in,
//! `{ chosen }` for the file picker. Never a path, a file name or a
//! token. The making itself is `app_windows::app_create`, which reuses the
//! engine's own `sovrium init --template` and `sovrium import`; its steps
//! reach the calling panel as [`START_PROGRESS_EVENT`], and [`start_cancel`]
//! stops it and removes the half-made folder.

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime, Webview};

use crate::app_pane;

/// The event the calling panel receives for each step of a start.
pub const START_PROGRESS_EVENT: &str = "start:progress";

/// The event Welcome receives when a confirmed `sovrium://` link names an app
/// of the catalogue, marked ready or not: `{ door: "template", template }`.
pub const START_LINK_EVENT: &str = "start:link";

// ---------------------------------------------------------------------------
// The apps of the catalogue, by need, and the ready-made ones
// ---------------------------------------------------------------------------

/// The closed list of needs, in the order Welcome shows them. The same list,
/// in the same order, as the engine's (`src/cli/commands/templates-needs.ts`),
/// which the catalogue's `jobs.need` is decoded against.
pub const NEEDS: [&str; 7] = [
    "sell",
    "hire",
    "plan",
    "collect-answers",
    "keep-track",
    "automate",
    "publish",
];

/// The template catalogue the engine ships, read at build time.
const CATALOG: &str = include_str!("../../../src/templates/catalog.json");

/// The template catalogue: slug → entry, in gallery order.
type Catalogue = serde_json::Map<String, Value>;

fn catalogue() -> &'static Catalogue {
    static PARSED: OnceLock<Catalogue> = OnceLock::new();
    PARSED.get_or_init(|| {
        serde_json::from_str::<Value>(CATALOG)
            .ok()
            .and_then(|value| value.as_object().cloned())
            .unwrap_or_default()
    })
}

/// How many apps must carry the ready mark before any is offered as
/// ready-made (DEC-2164 point 1).
pub const READY_MADE_FROM: usize = 4;

/// One app of the catalogue: its slug, its need, its name and sentence in
/// English and French as its entry's `jobs` holds them, whether it carries the
/// ready mark, and the page where a person brings their own data in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CatalogueApp<'a> {
    pub slug: &'a str,
    pub need: &'a str,
    pub name: (&'a str, &'a str),
    pub does: (&'a str, &'a str),
    pub ready: bool,
    pub bring_in: Option<&'a str>,
}

/// The app a catalogue entry makes, when its `jobs` names a need. An entry
/// with no need is described but not offered by need.
fn catalogue_app<'a>(slug: &'a str, entry: &'a Value) -> Option<CatalogueApp<'a>> {
    let jobs = &entry["jobs"];
    let need = jobs["need"].as_str().filter(|need| NEEDS.contains(need))?;
    let words = |key: &str| Some((jobs["en"][key].as_str()?, jobs["fr"][key].as_str()?));
    Some(CatalogueApp {
        slug,
        need,
        name: words("name")?,
        does: words("does")?,
        ready: entry["ready"] == true,
        bring_in: entry["bringIn"].as_str(),
    })
}

/// Every entry of `catalogue` offered by need, in its order.
fn apps_of(catalogue: &Catalogue) -> Vec<CatalogueApp<'_>> {
    catalogue
        .iter()
        .filter_map(|(slug, entry)| catalogue_app(slug, entry))
        .collect()
}

/// The apps of `catalogue` offered as ready-made: those that carry the mark,
/// or none while fewer than [`READY_MADE_FROM`] do. A marked entry with no
/// need is not offered by need, so it is not counted.
fn ready_made(catalogue: &Catalogue) -> Vec<CatalogueApp<'_>> {
    let mut apps = apps_of(catalogue);
    apps.retain(|app| app.ready);
    if apps.len() < READY_MADE_FROM {
        apps.clear();
    }
    apps
}

/// The apps of the shipped catalogue: every entry offered by need, in
/// catalogue order, marked ready or not.
pub fn catalogue_apps() -> &'static [CatalogueApp<'static>] {
    static APPS: OnceLock<Vec<CatalogueApp<'static>>> = OnceLock::new();
    APPS.get_or_init(|| apps_of(catalogue()))
}

/// One app, as the panel reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppView<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub does: &'a str,
}

/// One need and its apps, as the panel reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NeedView<'a> {
    pub need: &'static str,
    pub apps: Vec<AppView<'a>>,
}

fn pick<'a>(pair: (&'a str, &'a str), locale: &str) -> &'a str {
    if locale == "fr" {
        pair.1
    } else {
        pair.0
    }
}

/// `apps` grouped by need, in [`NEEDS`]' order, in `locale`. A need no app
/// answers is left out.
fn by_need<'a>(apps: &[CatalogueApp<'a>], locale: &str) -> Vec<NeedView<'a>> {
    NEEDS
        .iter()
        .map(|need| NeedView {
            need,
            apps: apps
                .iter()
                .filter(|app| app.need == *need)
                .map(|app| AppView {
                    id: app.slug,
                    name: pick(app.name, locale),
                    does: pick(app.does, locale),
                })
                .collect(),
        })
        .filter(|group| !group.apps.is_empty())
        .collect()
}

/// The ready-made apps grouped by need, in `locale`; empty while the door is
/// shut.
pub fn ready_list(locale: &str) -> Vec<NeedView<'static>> {
    by_need(&ready_made(catalogue()), locale)
}

/// Every app of the catalogue grouped by need, in `locale`.
pub fn catalogue_list(locale: &str) -> Vec<NeedView<'static>> {
    by_need(catalogue_apps(), locale)
}

fn app_by_slug(slug: &str) -> Option<&'static CatalogueApp<'static>> {
    catalogue_apps().iter().find(|app| app.slug == slug)
}

/// Whether `slug` names a template the engine can make an app from through a
/// door or a link: a catalogue entry offered by need, marked ready or not.
pub fn is_template(slug: &str) -> bool {
    app_by_slug(slug).is_some()
}

/// What the panel says first about a new app. From the catalogue: the page
/// where the person brings their own data in, when the app has one. From a
/// tool: where the records brought in are ([`next_after_import`]).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Next {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bring_in: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub records: Option<Records>,
}

/// The records an import put on pages apart from the app's own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Records {
    /// The page to open: a path of the app.
    pub path: String,
    /// Every record brought in is on such a page, not only a part of them.
    pub all: bool,
}

/// What comes next for the app the template `slug` makes.
pub fn next_of(slug: &str) -> Next {
    Next {
        bring_in: app_by_slug(slug).and_then(|app| app.bring_in),
        records: None,
    }
}

/// Whether the template `slug` gets a page per imported table (the engine's
/// own rule for `init --from`: the tables-base archetype).
pub fn imports_with_pages(slug: &str) -> bool {
    catalogue()
        .get(slug)
        .is_some_and(|entry| entry["archetype"] == "tables-base")
}

/// The English name of the app the template `slug` makes, for a native dialog.
pub fn ready_name(slug: &str) -> Option<&'static str> {
    app_by_slug(slug).map(|app| app.name.0)
}

// ---------------------------------------------------------------------------
// The tools whose data Sovrium brings over
// ---------------------------------------------------------------------------

/// How the engine's fetch (`sovrium import fetch`) reaches a tool: the scheme
/// of its source address, what to look for in an address the person pasted,
/// and the sentence saying where the person finds the id, in English and
/// French.
#[derive(Debug, Clone, Copy)]
pub struct Connect {
    pub scheme: &'static str,
    /// The text an address of the tool holds just before the id, when the
    /// person pastes the whole address rather than the id alone.
    pub marker: Option<&'static str>,
    pub hint: (&'static str, &'static str),
}

/// One tool: its id as `sovrium import --from` names it, the catalogue entry
/// its data lands in, its name, what comes across, whether it offers an
/// export file to start from, and how it is reached by connecting.
#[derive(Debug, Clone, Copy)]
pub struct Tool {
    pub id: &'static str,
    pub template: &'static str,
    pub name: &'static str,
    pub brings_over: (&'static str, &'static str),
    pub export_file: bool,
    pub connect: Option<Connect>,
}

/// The tools the engine reads only by connecting to them, never from a file
/// the person downloaded (DEC-1957 point 5): the token and the id at once,
/// and no file.
pub const CONNECT_ONLY: [&str; 3] = ["airtable", "zite", "jotform"];

/// The tools the engine reads only from an export file: no fetch reaches
/// them, so no access token is asked.
pub const FILE_ONLY: [&str; 4] = [
    "microsoft-forms",
    "zapier",
    "retool-workflows",
    "retool-classic",
];

/// The tools. A tool's name is the tool's own; the sentences are Sovrium's.
pub const TOOLS: [Tool; 17] = [
    connect_only(
        "airtable",
        "crm",
        "Airtable",
        ("Tables, records and forms", "Tables, fiches et formulaires"),
        connect(
            "airtable",
            Some("airtable.com/"),
            (
                "You find it in your base’s address, after airtable.com/.",
                "Tu le trouves dans l’adresse de ta base, après airtable.com/.",
            ),
        ),
    ),
    both(
        "baserow",
        "inventory",
        "Baserow",
        ("Tables and records", "Tables et fiches"),
        connect(
            "baserow",
            Some("/database/"),
            (
                "You find it in your database’s address, after /database/.",
                "Tu le trouves dans l’adresse de ta base de données, après /database/.",
            ),
        ),
    ),
    both(
        "google-sheets",
        "expenses",
        "Google Sheets",
        ("Sheets and their rows", "Feuilles et leurs lignes"),
        connect(
            "sheets",
            Some("/spreadsheets/d/"),
            (
                "You find it in your spreadsheet’s address, after /spreadsheets/d/.",
                "Tu le trouves dans l’adresse de ta feuille de calcul, après /spreadsheets/d/.",
            ),
        ),
    ),
    connect_only(
        "zite",
        "equipment-loans",
        "Zite",
        ("Tables and records", "Tables et fiches"),
        connect(
            "zite",
            None,
            (
                "You find it in your database’s address: it starts with db_.",
                "Tu le trouves dans l’adresse de ta base de données : il commence par db_.",
            ),
        ),
    ),
    both(
        "typeform",
        "survey",
        "Typeform",
        ("Forms and their answers", "Formulaires et leurs réponses"),
        connect(
            "typeform",
            Some("/to/"),
            (
                "You find it in your form’s address, after /to/.",
                "Tu le trouves dans l’adresse de ton formulaire, après /to/.",
            ),
        ),
    ),
    both(
        "tally",
        "registrations",
        "Tally",
        ("Forms and their answers", "Formulaires et leurs réponses"),
        connect(
            "tally",
            Some("tally.so/r/"),
            (
                "You find it in your form’s address, after tally.so/r/.",
                "Tu le trouves dans l’adresse de ton formulaire, après tally.so/r/.",
            ),
        ),
    ),
    both(
        "google-forms",
        "registrations",
        "Google Forms",
        ("Forms and their answers", "Formulaires et leurs réponses"),
        connect(
            "gforms",
            Some("/forms/d/"),
            (
                "You find it in your form’s address, after /forms/d/.",
                "Tu le trouves dans l’adresse de ton formulaire, après /forms/d/.",
            ),
        ),
    ),
    connect_only(
        "jotform",
        "client-intake",
        "Jotform",
        ("Forms and their answers", "Formulaires et leurs réponses"),
        connect(
            "jotform",
            Some("jotform.com/"),
            (
                "You find it in your form’s address, after jotform.com/.",
                "Tu le trouves dans l’adresse de ton formulaire, après jotform.com/.",
            ),
        ),
    ),
    both(
        "fillout",
        "hiring",
        "Fillout",
        ("Forms and their answers", "Formulaires et leurs réponses"),
        connect(
            "fillout",
            Some("/t/"),
            (
                "You find it in your form’s address, after /t/.",
                "Tu le trouves dans l’adresse de ton formulaire, après /t/.",
            ),
        ),
    ),
    file_only(
        "microsoft-forms",
        "staff-requests",
        "Microsoft Forms",
        ("Forms and their answers", "Formulaires et leurs réponses"),
    ),
    file_only(
        "zapier",
        "automations",
        "Zapier",
        ("Your automations", "Tes automatisations"),
    ),
    both(
        "make",
        "automations",
        "Make",
        ("Your scenarios", "Tes scénarios"),
        connect(
            "make",
            None,
            (
                "You find it in your team’s address: for eu1.make.com/123456, it is eu1/123456.",
                "Tu le trouves dans l’adresse de ton équipe : pour eu1.make.com/123456, c’est eu1/123456.",
            ),
        ),
    ),
    both(
        "n8n",
        "automations",
        "n8n",
        ("Your workflows", "Tes workflows"),
        connect(
            "n8n",
            None,
            (
                "It is the address of your n8n.",
                "C’est l’adresse de ton n8n.",
            ),
        ),
    ),
    both(
        "notion",
        "projects",
        "Notion",
        ("Pages and databases", "Pages et bases de données"),
        connect(
            "notion",
            None,
            (
                "You find it in your database’s address: the 32 characters before ?v=.",
                "Tu le trouves dans l’adresse de ta base de données : les 32 caractères avant ?v=.",
            ),
        ),
    ),
    both(
        "webflow",
        "website",
        "Webflow",
        (
            "Pages and collection items",
            "Pages et éléments de collection",
        ),
        connect(
            "webflow",
            None,
            (
                "You find it in your site’s settings, under General.",
                "Tu le trouves dans les réglages de ton site, sous Général.",
            ),
        ),
    ),
    file_only(
        "retool-workflows",
        "order-management",
        "Retool Workflows",
        ("Your workflows", "Tes workflows"),
    ),
    file_only(
        "retool-classic",
        "order-management",
        "Retool",
        ("Your apps' pages", "Les pages de tes apps"),
    ),
];

const fn connect(
    scheme: &'static str,
    marker: Option<&'static str>,
    hint: (&'static str, &'static str),
) -> Connect {
    Connect {
        scheme,
        marker,
        hint,
    }
}

/// A tool read from an export file or by connecting.
const fn both(
    id: &'static str,
    template: &'static str,
    name: &'static str,
    brings_over: (&'static str, &'static str),
    connect: Connect,
) -> Tool {
    Tool {
        id,
        template,
        name,
        brings_over,
        export_file: true,
        connect: Some(connect),
    }
}

/// A tool read only by connecting (one of [`CONNECT_ONLY`]).
const fn connect_only(
    id: &'static str,
    template: &'static str,
    name: &'static str,
    brings_over: (&'static str, &'static str),
    connect: Connect,
) -> Tool {
    Tool {
        export_file: false,
        ..both(id, template, name, brings_over, connect)
    }
}

/// A tool read only from an export file (one of [`FILE_ONLY`]).
const fn file_only(
    id: &'static str,
    template: &'static str,
    name: &'static str,
    brings_over: (&'static str, &'static str),
) -> Tool {
    Tool {
        id,
        template,
        name,
        brings_over,
        export_file: true,
        connect: None,
    }
}

/// The longest id of what to bring over the native side takes.
pub const MAX_SOURCE_ID_BYTES: usize = 512;

/// The Baserow instance a bare database number is read from.
const BASEROW_CLOUD: &str = "https://api.baserow.io";

/// The engine's fetch source for `tool` and the id the person gave, or `None`
/// when that id cannot name one: blank, too long, with a space or a control
/// character, or of a shape the tool's source never takes. A whole address
/// pasted in place of the id is read for the id it holds.
pub fn fetch_source(tool: &Tool, source_id: &str) -> Option<String> {
    let connect = tool.connect?;
    let given = source_id.trim();
    let clean = !given.is_empty()
        && given.len() <= MAX_SOURCE_ID_BYTES
        && !given.starts_with('-')
        && !given.chars().any(|c| c.is_whitespace() || c.is_control());
    if !clean {
        return None;
    }
    let address = match connect.scheme {
        "n8n" => given
            .starts_with("https://")
            .then(|| given.trim_end_matches('/').to_string())?,
        "baserow" => baserow_address(given, connect.marker)?,
        "notion" => notion_id(given)?,
        _ => {
            let id = id_after(given, connect.marker);
            let plain = !id.is_empty()
                && !id.contains("://")
                && id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c));
            plain.then(|| id.to_string())?
        }
    };
    Some(format!("{}:{address}", connect.scheme))
}

/// The id a pasted address holds after `marker`, up to the next `/`, `?` or
/// `#`; the text itself when it holds no marker.
fn id_after<'a>(given: &'a str, marker: Option<&str>) -> &'a str {
    match marker.and_then(|marker| given.find(marker).map(|at| at + marker.len())) {
        Some(start) => {
            let rest = &given[start..];
            &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())]
        }
        None => given,
    }
}

/// A Baserow source: a database number (read from Baserow's own cloud, or
/// from an address holding `/database/<n>`), or a self-hosted instance's
/// `https://…#<n>`.
fn baserow_address(given: &str, marker: Option<&str>) -> Option<String> {
    if let Some((instance, number)) = given.rsplit_once('#') {
        let ok = instance.starts_with("https://")
            && !number.is_empty()
            && number.chars().all(|c| c.is_ascii_digit());
        return ok.then(|| given.to_string());
    }
    let number = id_after(given, marker);
    (!number.is_empty() && number.chars().all(|c| c.is_ascii_digit()))
        .then(|| format!("{BASEROW_CLOUD}#{number}"))
}

/// A Notion database id: the 32 hexadecimal characters of its address,
/// before `?v=`, with or without the dashes of the API's spelling.
fn notion_id(given: &str) -> Option<String> {
    let path = given.split(['?', '#']).next().unwrap_or(given);
    let last = path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or(path);
    let hex: String = last.chars().filter(|c| *c != '-').collect();
    let tail = hex.get(hex.len().saturating_sub(32)..)?;
    (tail.len() == 32 && tail.chars().all(|c| c.is_ascii_hexdigit())).then(|| tail.to_string())
}

/// The variable the engine's fetch reads the access token from, on the
/// import run alone (`--token-env`): never an argument, so no process
/// listing shows it.
pub const TOKEN_ENV: &str = "IMPORT_ACCESS_TOKEN";

/// The tool `sovrium import --from` reads `file` as, for a file exported from
/// `tool`: the tool itself, except a sheet downloaded from Google Sheets,
/// which is the spreadsheet file it is.
pub fn import_tool_for_file<'a>(tool: &'a str, file: &std::path::Path) -> &'a str {
    if tool != "google-sheets" {
        return tool;
    }
    let extension = file
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "csv" => "csv",
        _ => "xlsx",
    }
}

/// One tool, as the panel reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolView {
    pub id: &'static str,
    pub name: &'static str,
    pub brings_over: &'static str,
    pub export_file: bool,
    pub connect: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_hint: Option<&'static str>,
}

/// The tools, in `locale`.
pub fn tools_list(locale: &str) -> Vec<ToolView> {
    TOOLS
        .iter()
        .map(|tool| ToolView {
            id: tool.id,
            name: tool.name,
            brings_over: pick(tool.brings_over, locale),
            export_file: tool.export_file,
            connect: tool.connect.is_some(),
            source_hint: tool.connect.map(|connect| pick(connect.hint, locale)),
        })
        .collect()
}

/// The tool `id`, when Welcome offers it.
pub fn tool_by_id(id: &str) -> Option<&'static Tool> {
    TOOLS.iter().find(|tool| tool.id == id)
}

// ---------------------------------------------------------------------------
// The import report, in plain words
// ---------------------------------------------------------------------------

/// One thing that came across, with how many.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CameAcross {
    pub what: String,
    pub count: u64,
}

/// One thing that did not, with why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Left {
    pub what: String,
    pub why: String,
}

/// What `app_create`'s tool door hands the panel.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartReport {
    pub came_across: Vec<CameAcross>,
    pub left: Vec<Left>,
}

/// The counts a `start:progress` step carries, as they are known.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Counts {
    pub tables: u64,
    pub records: u64,
    pub forms: u64,
}

fn text_of(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

/// The engine's import report (`sovrium import --json`), in the few plain
/// words the panel shows: each table with its records and each form that
/// came across, and each thing kept another way or left behind, with why.
/// Paths, file names and the engine's own codes are not carried over.
pub fn report_of(report: &Value) -> (StartReport, Counts) {
    let mut out = StartReport::default();
    let mut counts = Counts::default();
    for table in report["data"]["tables"].as_array().into_iter().flatten() {
        if let Some(what) = text_of(table, "table") {
            let count = table["records"].as_u64().unwrap_or(0);
            counts.tables += 1;
            counts.records += count;
            out.came_across.push(CameAcross { what, count });
        }
    }
    let forms = report["forms"]["created"].as_array().map_or(0, Vec::len) as u64;
    counts.forms = forms;
    for form in report["forms"]["created"].as_array().into_iter().flatten() {
        if let Some(what) = text_of(form, "name") {
            out.came_across.push(CameAcross { what, count: 1 });
        }
    }
    let flows = report["automations"]["created"]
        .as_array()
        .into_iter()
        .flatten();
    for flow in flows {
        if let Some(what) = text_of(flow, "name") {
            out.came_across.push(CameAcross { what, count: 1 });
        }
    }
    for item in report["unmapped"].as_array().into_iter().flatten() {
        if let (Some(what), Some(why)) = (text_of(item, "source"), text_of(item, "reason")) {
            out.left.push(Left { what, why });
        }
    }
    for section in ["tables", "automations"] {
        let never = report[section]["neverImportable"].as_array();
        for item in never.into_iter().flatten() {
            if let (Some(what), Some(why)) = (text_of(item, "what"), text_of(item, "reason")) {
                out.left.push(Left { what, why });
            }
        }
    }
    (out, counts)
}

/// What comes next for an app made from a tool, read from the engine's import
/// report: the first page the import wrote (`starterPages`) whose table holds
/// a record. A table with records and no such page went into the app's own,
/// so the pages hold only a part. No page to open, nothing comes next.
pub fn next_after_import(report: &Value) -> Option<Next> {
    let filled: Vec<&str> = report["data"]["tables"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|table| table["records"].as_u64().unwrap_or(0) > 0)
        .filter_map(|table| table["table"].as_str())
        .collect();
    let pages: Vec<(&str, &str)> = report["starterPages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|page| Some((page["table"].as_str()?, page["path"].as_str()?)))
        .filter(|(table, path)| filled.contains(table) && crate::wire::is_page_path(path))
        .collect();
    let (_, path) = pages.first()?;
    Some(Next {
        bring_in: None,
        records: Some(Records {
            path: path.to_string(),
            all: filled
                .iter()
                .all(|table| pages.iter().any(|(paged, _)| paged == table)),
        }),
    })
}

// ---------------------------------------------------------------------------
// One start under way, per window
// ---------------------------------------------------------------------------

/// A start under way in one window: the folder it is making and the engine
/// run it waits on, so it can be stopped.
#[derive(Default)]
pub struct StartRun {
    cancelled: AtomicBool,
    child: Mutex<Option<Child>>,
    pub dir: Mutex<Option<PathBuf>>,
}

/// Make `command` the head of a process group of its own, so a stop reaches
/// every program it starts and nothing else.
#[cfg(unix)]
fn in_own_group(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
}

/// End an engine run and any program it started that is still in its group.
/// Ending the engine alone would leave such a helper at work, and
/// [`StartRun::run`] waiting for as long as it holds the output. No run made
/// here starts one today (LibreOffice, which reads an old Excel file, is given
/// a group of its own and no output). On Windows only the engine is ended.
fn end_run(child: &mut Child) {
    #[cfg(unix)]
    // SAFETY: `kill` on the group `in_own_group` made for this child, whose id
    // is the child's pid. The child is not reaped while this value is held, so
    // neither its pid nor its group can have been reused.
    unsafe {
        libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
    }
    let _ = child.kill();
}

impl StartRun {
    /// Whether the person stopped it.
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    /// Stop it: the engine run under way ends.
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(child) = self
            .child
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_mut()
        {
            end_run(child);
        }
    }

    /// Run `command` to its end, stoppable by [`StartRun::cancel`]. Answers
    /// whether it succeeded and its standard output; its standard error is
    /// read and dropped, never logged (an import's could name a record).
    pub fn run(&self, mut command: Command) -> Result<(bool, String), String> {
        use std::io::Read;
        use std::process::Stdio;
        if self.is_cancelled() {
            return Err("stopped".into());
        }
        #[cfg(unix)]
        in_own_group(&mut command);
        let mut child = command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("the engine could not be run: {e}"))?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        *self.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
        if self.is_cancelled() {
            self.cancel();
        }
        let errors = std::thread::spawn(move || {
            let mut sink = Vec::new();
            if let Some(mut stderr) = stderr {
                let _ = stderr.read_to_end(&mut sink);
            }
        });
        let mut out = Vec::new();
        if let Some(mut stdout) = stdout {
            let _ = stdout.read_to_end(&mut out);
        }
        let _ = errors.join();
        let status = self
            .child
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
            .map(|mut child| child.wait());
        if self.is_cancelled() {
            return Err("stopped".into());
        }
        let ok = matches!(status, Some(Ok(status)) if status.success());
        Ok((ok, String::from_utf8_lossy(&out).into_owned()))
    }
}

/// The starts under way, by window label.
#[derive(Default)]
pub struct StartRuns(Mutex<HashMap<String, Arc<StartRun>>>);

impl StartRuns {
    /// Begin a start in window `label`, replacing nothing: one at a time.
    pub fn begin(&self, label: &str) -> Option<Arc<StartRun>> {
        let mut runs = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if runs.contains_key(label) {
            return None;
        }
        let run = Arc::new(StartRun::default());
        runs.insert(label.to_string(), run.clone());
        Some(run)
    }

    /// The start of window `label` ended.
    pub fn end(&self, label: &str) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
    }

    fn get(&self, label: &str) -> Option<Arc<StartRun>> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(label)
            .cloned()
    }
}

/// The export file the person picked in each window, by window label, with
/// the tool it was picked for. Kept here: the panel only learns `chosen`.
#[derive(Default)]
pub struct PickedFiles(Mutex<HashMap<String, (String, PathBuf)>>);

impl PickedFiles {
    /// The file picked in window `label` for `tool`, taken: used once.
    pub fn take(&self, label: &str, tool: &str) -> Option<PathBuf> {
        let mut picked = self.0.lock().unwrap_or_else(|e| e.into_inner());
        match picked.remove(label) {
            Some((for_tool, path)) if for_tool == tool => Some(path),
            _ => None,
        }
    }
}

/// One step of a start, sent to the calling panel only.
pub fn send_progress<R: Runtime>(app: &AppHandle<R>, label: &str, phase: &str, counts: Counts) {
    let mut payload = serde_json::json!({ "phase": phase });
    if counts != Counts::default() {
        payload["tables"] = counts.tables.into();
        payload["records"] = counts.records.into();
        payload["forms"] = counts.forms.into();
    }
    if let Err(error) = app.emit_to(label, START_PROGRESS_EVENT, payload) {
        log::warn!("a start step did not reach its panel: {error}");
    }
}

// ---------------------------------------------------------------------------
// A confirmed link, on its way to Welcome
// ---------------------------------------------------------------------------

/// What a confirmed link to an app of the catalogue hands Welcome.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StartLink {
    pub door: &'static str,
    pub template: String,
}

/// A confirmed link waiting for the window it was sent to, by label: a
/// window just opened may not listen yet, so it asks once it does
/// ([`start_link_pending`]). One at a time: a newer link replaces it.
#[derive(Default)]
pub struct PendingLink(Mutex<Option<(String, StartLink)>>);

impl PendingLink {
    /// Keep `link` for window `label`.
    pub fn hold(&self, label: &str, link: StartLink) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((label.to_string(), link));
    }

    /// The link held for window `label`, taken.
    pub fn take(&self, label: &str) -> Option<StartLink> {
        let mut held = self.0.lock().unwrap_or_else(|e| e.into_inner());
        match held.as_ref() {
            Some((for_label, _)) if for_label == label => held.take().map(|(_, link)| link),
            _ => None,
        }
    }
}

/// The link to the app `template` of the catalogue, said yes to: Welcome opens
/// (or the first window, while it holds no app) and goes on as the `template`
/// door with that app chosen. Nothing is made here: Welcome calls
/// `app_create` after the AI choice, as for the door itself, and so learns the
/// new app's [`Next`] from the same answer.
pub fn deliver_ready_link<R: Runtime>(app: &AppHandle<R>, template: String) {
    let Some(label) = crate::app_windows::link_window(app) else {
        log::warn!("no window could take a confirmed link");
        return;
    };
    let link = StartLink {
        door: "template",
        template,
    };
    if let Some(pending) = app.try_state::<PendingLink>() {
        pending.hold(&label, link.clone());
    }
    if let Err(error) = app.emit_to(label.as_str(), START_LINK_EVENT, link) {
        log::warn!("a confirmed link did not reach Welcome: {error}");
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// The confirmed link waiting for the calling window, if any, taken: Welcome
/// asks once it listens, so a link that arrived while it was opening is not
/// lost. Answered once.
#[tauri::command]
pub fn start_link_pending<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
) -> Result<Option<StartLink>, String> {
    let label = panel_label(&webview)?;
    Ok(app
        .try_state::<PendingLink>()
        .and_then(|pending| pending.take(&label)))
}

fn panel_label<R: Runtime>(webview: &Webview<R>) -> Result<String, String> {
    let label = webview.label();
    if app_pane::is_pane_label(label) {
        return Err("not available here".into());
    }
    Ok(label.to_string())
}

/// The tools whose data Sovrium brings over, in the interface's language.
#[tauri::command]
pub fn start_tools_list<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
) -> Result<Vec<ToolView>, String> {
    panel_label(&webview)?;
    Ok(tools_list(&crate::builders::locale(&app)))
}

/// The ready-made apps grouped by need, in the interface's language: `[]`
/// while fewer than [`READY_MADE_FROM`] carry the mark.
#[tauri::command]
pub fn start_ready_list<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
) -> Result<Vec<NeedView<'static>>, String> {
    panel_label(&webview)?;
    Ok(ready_list(&crate::builders::locale(&app)))
}

/// Every app of the catalogue grouped by need, in the interface's language.
#[tauri::command]
pub fn start_catalogue_list<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
) -> Result<Vec<NeedView<'static>>, String> {
    panel_label(&webview)?;
    Ok(catalogue_list(&crate::builders::locale(&app)))
}

/// What `start_tool_file` answers: whether a file was chosen, never which.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Chosen {
    pub chosen: bool,
}

/// The operating system's file picker, for the export file of `tool`. The
/// file is kept here for that window's next `app_create`; the panel learns
/// only whether one was chosen.
#[tauri::command]
pub async fn start_tool_file<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    tool: String,
) -> Result<Chosen, String> {
    use tauri_plugin_dialog::DialogExt;
    let label = panel_label(&webview)?;
    if tool_by_id(&tool).is_none_or(|tool| !tool.export_file) {
        return Err(crate::words::say(&app, crate::words::Say::DoorNotAvailable));
    }
    let mut picker = app.dialog().file();
    if let Some(window) = crate::windows::find(&app, &label) {
        picker = picker.set_parent(&window);
    }
    #[cfg(feature = "scripted-ui")]
    let scripted = crate::scripted_ui::scripted_file_pick();
    #[cfg(not(feature = "scripted-ui"))]
    let scripted: Option<Option<PathBuf>> = None;
    let picked = match scripted {
        Some(picked) => picked,
        None => tauri::async_runtime::spawn_blocking(move || picker.blocking_pick_file())
            .await
            .map_err(|e| e.to_string())?
            .and_then(|path| path.into_path().ok()),
    };
    let Some(path) = picked.filter(|path| path.is_file()) else {
        return Ok(Chosen { chosen: false });
    };
    if let Some(state) = app.try_state::<PickedFiles>() {
        state
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(label, (tool, path));
    }
    Ok(Chosen { chosen: true })
}

/// Stop the start under way in the calling window: the engine run ends, and
/// `app_create` removes the half-made folder before it answers.
#[tauri::command]
pub fn start_cancel<R: Runtime>(app: AppHandle<R>, webview: Webview<R>) -> Result<(), String> {
    let label = panel_label(&webview)?;
    if let Some(run) = app
        .try_state::<StartRuns>()
        .and_then(|runs| runs.get(&label))
    {
        run.cancel();
    }
    Ok(())
}

#[cfg(test)]
#[path = "start_doors_tests.rs"]
mod tests;
