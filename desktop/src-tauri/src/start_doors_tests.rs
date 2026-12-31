// Copyright (c) 2025-2026 ESSENTIAL SERVICES
//
// This source code is licensed under the Business Source License 1.1
// found in the LICENSE.md file in the root directory of this source tree.

//! The doors' data against the template catalogue and the engine's import.

use super::*;

const IMPORT_SOURCES: &str = include_str!("../../../src/domain/models/import/import-source.ts");
const TEMPLATE_NEEDS: &str = include_str!("../../../src/cli/commands/templates-needs.ts");
/// The list of record of the vendors no template is named after. The template
/// generator and the `Competitor Name Drift` check read the same file.
const TEMPLATE_VENDORS: &str = include_str!("../../../scripts/build/template-sources/vendors.yaml");

fn catalog() -> &'static serde_json::Map<String, Value> {
    let catalog = catalogue();
    assert!(catalog.len() > 10, "the catalogue did not parse");
    catalog
}

/// The tools `sovrium import --from` reads, off the engine's own list.
fn import_tools() -> Vec<String> {
    let start = IMPORT_SOURCES
        .find("IMPORT_SOURCE_TOOLS = [")
        .expect("the engine lists its import tools");
    let list = &IMPORT_SOURCES[start..start + IMPORT_SOURCES[start..].find(']').unwrap()];
    let tools: Vec<String> = list
        .split('\'')
        .skip(1)
        .step_by(2)
        .map(str::to_string)
        .collect();
    assert!(tools.len() > 10, "{tools:?}");
    tools
}

#[test]
fn every_catalogue_entry_with_a_need_is_one_app_and_the_others_none() {
    let catalog = catalog();
    for (slug, entry) in catalog {
        let rows = catalogue_apps()
            .iter()
            .filter(|app| app.slug == slug)
            .count();
        match entry["jobs"]["need"].as_str() {
            Some(need) => {
                assert!(NEEDS.contains(&need), "{slug}: {need}");
                assert_eq!(rows, 1, "{slug} is offered {rows} times");
            }
            None => assert_eq!(rows, 0, "{slug} has no need yet is offered"),
        }
    }
    // The starter and the API-only backend are described, not offered by need.
    for slug in ["hello-world", "backend"] {
        assert!(catalog.contains_key(slug), "{slug} is not in the catalogue");
        assert!(!is_template(slug), "{slug}");
    }
}

#[test]
fn every_app_carries_its_catalogue_words_and_its_import_page() {
    let catalog = catalog();
    for app in catalogue_apps() {
        let jobs = &catalog[app.slug]["jobs"];
        assert_eq!(jobs["need"], app.need, "{}", app.slug);
        assert_eq!(jobs["en"]["name"], app.name.0, "{}", app.slug);
        assert_eq!(jobs["fr"]["name"], app.name.1, "{}", app.slug);
        assert_eq!(jobs["en"]["does"], app.does.0, "{}", app.slug);
        assert_eq!(jobs["fr"]["does"], app.does.1, "{}", app.slug);
        assert_eq!(ready_name(app.slug), Some(app.name.0));
        assert!(is_template(app.slug), "{}", app.slug);
        assert_eq!(catalog[app.slug]["bringIn"].as_str(), app.bring_in);
        assert_eq!(next_of(app.slug).bring_in, app.bring_in);
    }
    assert!(
        catalogue_apps().iter().any(|app| app.bring_in.is_some()),
        "no app of the catalogue says where a person brings their data in"
    );
    assert_eq!(ready_name("hello-world"), None);
}

#[test]
fn the_needs_are_the_engine_s_closed_list_in_its_order() {
    let start = TEMPLATE_NEEDS
        .find("TEMPLATE_NEEDS = [")
        .expect("the engine lists its needs");
    let list = &TEMPLATE_NEEDS[start..start + TEMPLATE_NEEDS[start..].find(']').unwrap()];
    let engine: Vec<&str> = list.split('\'').skip(1).step_by(2).collect();
    assert_eq!(engine, NEEDS.to_vec());
}

/// A name no app of the catalogue carries.
struct Vendor {
    name: String,
    /// For a name that is also an everyday word (Make): the only forms that
    /// mean the vendor in a sentence. Empty for any other name.
    only_as: Vec<String>,
}

/// The vendors of the list of record, then the tools the doors offer that it
/// does not name. The crate has no YAML parser, so this reads the two keys the
/// list writes on one line each, and refuses any other shape of them.
fn vendors() -> Vec<Vendor> {
    let mut vendors: Vec<Vendor> = Vec::new();
    for line in TEMPLATE_VENDORS.lines().map(str::trim) {
        if let Some(name) = line.strip_prefix("- name:") {
            vendors.push(Vendor {
                name: name.trim().to_string(),
                only_as: Vec::new(),
            });
        } else if let Some(forms) = line.strip_prefix("onlyAs:") {
            let forms = forms
                .trim()
                .strip_prefix('[')
                .and_then(|forms| forms.strip_suffix(']'))
                .unwrap_or_else(|| panic!("onlyAs is not written on one line: {line}"));
            vendors.last_mut().expect("onlyAs follows a name").only_as =
                forms.split(',').map(|form| form.trim().into()).collect();
        }
    }
    assert!(vendors.len() > 10, "the list of vendors did not parse");
    for tool in TOOLS {
        if !vendors.iter().any(|vendor| vendor.name == tool.name) {
            vendors.push(Vendor {
                name: tool.name.to_string(),
                only_as: Vec::new(),
            });
        }
    }
    vendors
}

/// Whether `text` holds `word` whole, in this case: "Notion" is in "Notion
/// pages", neither in "Notions" nor in the everyday "une notion".
fn holds_word(text: &str, word: &str) -> bool {
    text.match_indices(word).any(|(at, _)| {
        !text[..at].ends_with(char::is_alphanumeric)
            && !text[at + word.len()..].starts_with(char::is_alphanumeric)
    })
}

/// The vendor an app's name says: a name is short, so an everyday word counts.
fn vendor_in_name<'a>(text: &str, vendors: &'a [Vendor]) -> Option<&'a str> {
    vendors
        .iter()
        .find(|vendor| holds_word(text, &vendor.name))
        .map(|vendor| vendor.name.as_str())
}

/// The vendor a sentence says: an everyday word counts in its `only_as` forms
/// alone, in any case, so "Make a quote" passes.
fn vendor_in_sentence<'a>(text: &str, vendors: &'a [Vendor]) -> Option<&'a str> {
    let lower = text.to_lowercase();
    vendors
        .iter()
        .find(|vendor| match vendor.only_as.as_slice() {
            [] => holds_word(text, &vendor.name),
            forms => forms
                .iter()
                .any(|form| holds_word(&lower, &form.to_lowercase())),
        })
        .map(|vendor| vendor.name.as_str())
}

#[test]
fn no_app_of_the_catalogue_is_named_after_a_vendor() {
    let vendors = vendors();
    for app in catalogue_apps() {
        for name in [app.name.0, app.name.1] {
            assert_eq!(vendor_in_name(name, &vendors), None, "{name}");
        }
        for does in [app.does.0, app.does.1] {
            assert_eq!(vendor_in_sentence(does, &vendors), None, "{does}");
        }
        for text in [app.name.0, app.name.1, app.does.0, app.does.1] {
            assert!(!text.to_lowercase().contains("alternative"), "{text}");
        }
    }
}

#[test]
fn a_vendor_is_found_by_its_own_name_and_an_everyday_word_is_not_one() {
    let vendors = vendors();
    for (text, named) in [
        ("Notion pages", Some("Notion")),
        ("Your Google Sheets, shared", Some("Google Sheets")),
        ("Garde tes scénarios n8n.", Some("n8n")),
        ("Une notion simple", None),
        ("Expenses and budgets", None),
    ] {
        assert_eq!(vendor_in_name(text, &vendors), named, "{text}");
        assert_eq!(vendor_in_sentence(text, &vendors), named, "{text}");
    }
    assert_eq!(vendor_in_name("Make flows", &vendors), Some("Make"));
    assert_eq!(vendor_in_sentence("Make a quote.", &vendors), None);
    assert_eq!(
        vendor_in_sentence("Runs what Make.com ran.", &vendors),
        Some("Make")
    );
}

#[test]
fn the_catalogue_list_groups_by_need_in_the_interface_s_language() {
    let en = catalogue_list("en");
    let fr = catalogue_list("fr");
    assert_eq!(
        en.iter().map(|g| g.need).collect::<Vec<_>>(),
        NEEDS.to_vec(),
        "every need holds an app, in order"
    );
    let total: usize = en.iter().map(|g| g.apps.len()).sum();
    assert_eq!(total, catalogue_apps().len());
    assert_ne!(en[0].apps[0].does, fr[0].apps[0].does);
    assert_eq!(en[0].apps[0].id, fr[0].apps[0].id);
    let json = serde_json::to_value(&en[0]).unwrap();
    let first = en[0].apps[0].clone();
    assert_eq!(
        json["apps"][0],
        serde_json::json!({ "id": first.id, "name": first.name, "does": first.does }),
        "neither the mark nor the import page crosses in a list"
    );
    assert!(is_template("projects"));
    assert!(!is_template("hello-world"));
    assert!(!is_template("../x"));
}

/// A catalogue of `(slug, need, ready)` entries.
fn catalogue_of(entries: &[(&str, Option<&str>, bool)]) -> Catalogue {
    entries
        .iter()
        .map(|(slug, need, ready)| {
            let mut entry = serde_json::json!({ "jobs": {
                "en": { "name": slug, "does": "Does it." },
                "fr": { "name": slug, "does": "Le fait." }
            } });
            if let Some(need) = need {
                entry["jobs"]["need"] = (*need).into();
            }
            if *ready {
                entry["ready"] = true.into();
            }
            (slug.to_string(), entry)
        })
        .collect()
}

fn slugs<'a>(apps: &[CatalogueApp<'a>]) -> Vec<&'a str> {
    apps.iter().map(|app| app.slug).collect()
}

// APP-DESKTOP-START-PROJECT-029
#[test]
fn no_app_is_ready_made_until_four_carry_the_mark_and_then_those_alone() {
    let marked = |count: usize| {
        let needs = ["sell", "sell", "plan", "publish", "hire", "automate"];
        let entries: Vec<_> = ["a", "b", "c", "d", "e", "f"]
            .into_iter()
            .zip(needs)
            .enumerate()
            .map(|(at, (slug, need))| (slug, Some(need), at < count))
            .collect();
        catalogue_of(&entries)
    };
    for few in 0..4 {
        let catalogue = marked(few);
        assert!(ready_made(&catalogue).is_empty(), "{few} marked");
        assert!(by_need(&ready_made(&catalogue), "en").is_empty());
        assert_eq!(apps_of(&catalogue).len(), 6, "every app stays listed");
    }
    assert_eq!(slugs(&ready_made(&marked(4))), ["a", "b", "c", "d"]);
    assert_eq!(slugs(&ready_made(&marked(5))), ["a", "b", "c", "d", "e"]);
}

// APP-DESKTOP-START-PROJECT-029
#[test]
fn a_marked_app_that_answers_no_need_is_not_counted() {
    let three = [
        ("a", Some("sell"), true),
        ("b", Some("plan"), true),
        ("c", Some("hire"), true),
    ];
    for (slug, need) in [("blank", None), ("odd", Some("no-such-need"))] {
        let mut entries = three.to_vec();
        entries.push((slug, need, true));
        assert!(ready_made(&catalogue_of(&entries)).is_empty(), "{slug}");
        // With a fourth that counts, the door opens without it.
        entries.push(("d", Some("sell"), true));
        assert_eq!(
            slugs(&ready_made(&catalogue_of(&entries))),
            ["a", "b", "c", "d"]
        );
    }
}

#[test]
fn a_mark_is_the_word_true_and_nothing_else() {
    let mut catalogue = catalogue_of(&[
        ("a", Some("sell"), true),
        ("b", Some("sell"), true),
        ("c", Some("sell"), true),
        ("d", Some("sell"), false),
    ]);
    for not_a_mark in [Value::Null, false.into(), "true".into(), 1.into()] {
        catalogue["d"]["ready"] = not_a_mark;
        assert!(ready_made(&catalogue).is_empty());
    }
}

// Whatever the shipped catalogue marks, today or later, the rule holds on it:
// giving a mark is a change of data and changes no test.
#[test]
fn the_shipped_ready_list_is_the_marked_apps_once_four_are_and_else_none() {
    let marked: Vec<&str> = catalog()
        .iter()
        .filter(|(_, entry)| entry["ready"] == true && entry["jobs"]["need"].is_string())
        .map(|(slug, _)| slug.as_str())
        .collect();
    for locale in ["en", "fr"] {
        let list = ready_list(locale);
        let mut offered: Vec<&str> = list
            .iter()
            .flat_map(|group| group.apps.iter().map(|app| app.id))
            .collect();
        offered.sort_by_key(|id| marked.iter().position(|slug| slug == id));
        if marked.len() < READY_MADE_FROM {
            assert!(list.is_empty(), "{offered:?}");
        } else {
            assert_eq!(offered, marked);
        }
    }
    // A link opens any app of the catalogue, marked or not.
    assert!(is_template("hiring"));
}

#[test]
fn what_comes_next_is_the_import_page_alone_and_never_a_place_on_the_computer() {
    assert_eq!(next_of("no-such-template"), Next::default());
    for app in catalogue_apps() {
        let json = serde_json::to_value(next_of(app.slug)).unwrap();
        match app.bring_in {
            Some(page) => {
                assert_eq!(json, serde_json::json!({ "bringIn": page }), "{}", app.slug);
                assert!(crate::wire::is_page_path(page), "{}: {page}", app.slug);
            }
            None => assert_eq!(json, serde_json::json!({}), "{}", app.slug),
        }
    }
}

#[test]
fn every_tool_is_one_the_engine_imports_into_its_own_catalogue_entry() {
    let catalog = catalog();
    let engine = import_tools();
    for tool in TOOLS {
        assert!(
            engine.contains(&tool.id.to_string()),
            "{} is not read by the import",
            tool.id
        );
        let entry = &catalog[tool.template];
        let from: Vec<&str> = entry["importFrom"]
            .as_array()
            .unwrap_or_else(|| panic!("{} has no importFrom", tool.template))
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(
            from.contains(&tool.id),
            "{} does not import {}",
            tool.template,
            tool.id
        );
        assert!(is_template(tool.template), "{}", tool.id);
    }
}

#[test]
fn every_tool_a_listed_catalogue_entry_imports_from_with_a_file_is_offered() {
    // Left out: a database read by connection, never by an export file.
    let by_connection = ["retool-database", "supabase"];
    for (slug, entry) in catalog() {
        if !is_template(slug) {
            continue;
        }
        for tool in entry["importFrom"].as_array().into_iter().flatten() {
            let tool = tool.as_str().unwrap();
            if by_connection.contains(&tool) {
                continue;
            }
            assert!(
                tool_by_id(tool).is_some(),
                "{slug} imports {tool}, which is not offered"
            );
        }
    }
}

#[test]
fn the_tools_list_reads_as_the_panel_reads_it() {
    let list = tools_list("fr");
    let airtable = list.iter().find(|t| t.id == "airtable").unwrap();
    assert_eq!(airtable.name, "Airtable");
    let json = serde_json::to_value(airtable).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "id": "airtable", "name": "Airtable",
            "bringsOver": "Tables, fiches et formulaires", "exportFile": false,
            "connect": true,
            "sourceHint": "Tu le trouves dans l’adresse de ta base, après airtable.com/."
        })
    );
    let en = tools_list("en");
    let airtable = en.iter().find(|t| t.id == "airtable").unwrap();
    assert_eq!(
        airtable.source_hint,
        Some("You find it in your base’s address, after airtable.com/.")
    );
    // A tool read only from a file carries no hint and no connect.
    let zapier = serde_json::to_value(en.iter().find(|t| t.id == "zapier").unwrap()).unwrap();
    assert_eq!(zapier["connect"], false);
    assert!(zapier.get("sourceHint").is_none());
    assert!(tool_by_id("nope").is_none());
    assert!(tool_by_id("typeform").unwrap().export_file);
}

#[test]
fn the_connect_only_and_file_only_lists_say_what_each_tool_offers() {
    for tool in TOOLS {
        let connect_only = CONNECT_ONLY.contains(&tool.id);
        let file_only = FILE_ONLY.contains(&tool.id);
        assert!(!(connect_only && file_only), "{}", tool.id);
        assert_eq!(tool.export_file, !connect_only, "{}", tool.id);
        assert_eq!(tool.connect.is_none(), file_only, "{}", tool.id);
    }
    for id in CONNECT_ONLY.iter().chain(FILE_ONLY.iter()) {
        assert!(tool_by_id(id).is_some(), "{id} is not a tool");
    }
}

/// The `(scheme, tool)` pairs `sovrium import fetch` reads, off the engine's own list.
fn fetch_sources() -> Vec<(String, String)> {
    let start = IMPORT_SOURCES
        .find("IMPORT_FETCH_SOURCES")
        .expect("the engine lists its fetch sources");
    let rest = &IMPORT_SOURCES[start..];
    let mut pairs = Vec::new();
    for block in rest.split("scheme: '").skip(1) {
        let scheme = block.split('\'').next().unwrap().to_string();
        let tool = block
            .split("tool: '")
            .nth(1)
            .and_then(|t| t.split('\'').next())
            .unwrap()
            .to_string();
        pairs.push((scheme, tool));
    }
    assert!(pairs.len() > 10, "{pairs:?}");
    pairs
}

#[test]
fn a_tool_is_offered_by_connecting_exactly_when_the_engine_s_fetch_reads_it() {
    let sources = fetch_sources();
    for tool in TOOLS {
        let fetched = sources.iter().find(|(_, id)| id == tool.id);
        match (tool.connect, fetched) {
            (Some(connect), Some((scheme, _))) => assert_eq!(connect.scheme, scheme, "{}", tool.id),
            (None, None) => {}
            (connect, fetched) => panic!(
                "{}: offered by connecting {:?}, fetched {:?}",
                tool.id,
                connect.map(|c| c.scheme),
                fetched
            ),
        }
    }
}

#[test]
fn every_hint_says_where_the_id_is_in_both_languages() {
    for tool in TOOLS {
        let Some(connect) = tool.connect else {
            continue;
        };
        let (en, fr) = connect.hint;
        assert!(en.ends_with('.') && fr.ends_with('.'), "{}", tool.id);
        assert_ne!(en, fr, "{}", tool.id);
        let lower = fr.to_lowercase();
        for word in ["vous", "votre", "vos "] {
            assert!(!lower.contains(word), "{}: {fr}", tool.id);
        }
        if let Some(marker) = connect.marker {
            assert!(en.contains(marker) && fr.contains(marker), "{}", tool.id);
        }
    }
}

#[test]
fn the_id_of_what_to_bring_over_becomes_the_engine_s_source() {
    let source = |id: &str, given: &str| fetch_source(tool_by_id(id).unwrap(), given);
    assert_eq!(
        source("airtable", "appX9kQ2vLmN7").as_deref(),
        Some("airtable:appX9kQ2vLmN7")
    );
    // A whole address pasted in place of the id is read for the id it holds.
    assert_eq!(
        source(
            "airtable",
            " https://airtable.com/appX9kQ2vLmN7/tblQ1/viwZ2?blocks=hide "
        )
        .as_deref(),
        Some("airtable:appX9kQ2vLmN7")
    );
    assert_eq!(
        source(
            "google-sheets",
            "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit#gid=0"
        )
        .as_deref(),
        Some("sheets:1AbCdEfGhIjKlMnOp")
    );
    assert_eq!(
        source(
            "google-forms",
            "https://docs.google.com/forms/d/1FaIpQ/edit"
        )
        .as_deref(),
        Some("gforms:1FaIpQ")
    );
    assert_eq!(
        source("typeform", "https://atelier.typeform.com/to/abc123XY").as_deref(),
        Some("typeform:abc123XY")
    );
    assert_eq!(
        source("jotform", "eu/241000000000001").as_deref(),
        Some("jotform:eu/241000000000001")
    );
    assert_eq!(
        source("make", "eu1/123456").as_deref(),
        Some("make:eu1/123456")
    );
    assert_eq!(
        source("n8n", "https://acme.app.n8n.cloud/").as_deref(),
        Some("n8n:https://acme.app.n8n.cloud")
    );
    assert_eq!(
        source("baserow", "https://baserow.io/database/123/table/456").as_deref(),
        Some("baserow:https://api.baserow.io#123")
    );
    assert_eq!(
        source("baserow", "https://baserow.atelier.fr#7").as_deref(),
        Some("baserow:https://baserow.atelier.fr#7")
    );
    assert_eq!(
        source(
            "notion",
            "https://www.notion.so/atelier/Clients-7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6?v=1"
        )
        .as_deref(),
        Some("notion:7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6")
    );
    assert_eq!(
        source("notion", "7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6").as_deref(),
        Some("notion:7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6")
    );
    // Nothing the source never takes, and nothing for a tool read only from a file.
    for (id, given) in [
        ("airtable", ""),
        ("airtable", "   "),
        ("airtable", "app x"),
        ("airtable", "--token-env=X"),
        ("airtable", "app\u{0}x"),
        ("airtable", "https://evil.test/x"),
        ("n8n", "acme.app.n8n.cloud"),
        ("n8n", "http://acme.app.n8n.cloud"),
        ("baserow", "http://baserow.atelier.fr#7"),
        ("baserow", "twelve"),
        ("notion", "Clients"),
        ("zapier", "anything"),
    ] {
        assert_eq!(source(id, given), None, "{id}: {given:?}");
    }
    assert_eq!(
        source("airtable", &"a".repeat(MAX_SOURCE_ID_BYTES + 1)),
        None
    );
}

#[test]
fn a_sheet_downloaded_from_google_sheets_is_read_as_the_file_it_is() {
    use std::path::Path;
    assert_eq!(
        import_tool_for_file("google-sheets", Path::new("/x/Budget.csv")),
        "csv"
    );
    assert_eq!(
        import_tool_for_file("google-sheets", Path::new("/x/Budget.XLSX")),
        "xlsx"
    );
    assert_eq!(
        import_tool_for_file("typeform", Path::new("/x/form.json")),
        "typeform"
    );
}

#[test]
fn the_import_report_is_said_in_plain_words_and_counted() {
    let report = serde_json::json!({
        "format": "sovrium.import-report", "version": 1,
        "source": { "input": "/Users/camille/Downloads/base.zip", "tool": "airtable" },
        "unmapped": [
            { "domain": "tables", "source": "Missions / Gantt (gantt)", "kind": "view",
              "reason": "Sovrium has no Gantt view yet" },
            { "domain": "tables", "source": "", "kind": "other", "reason": "x" }
        ],
        "todo": [],
        "tables": { "created": [], "fields": [], "views": [],
            "neverImportable": [{ "what": "Automations", "reason": "No export carries them" }] },
        "data": { "tables": [
            { "table": "Clients", "records": 148, "file": "seed/import/clients.yaml" },
            { "table": "Missions", "records": 312, "file": "seed/import/missions.yaml" }
        ], "users": 0 },
        "forms": { "created": [{ "name": "Contact", "source": "Contact", "table": "Clients" }] }
    });
    let (said, counts) = report_of(&report);
    assert_eq!(
        counts,
        Counts {
            tables: 2,
            records: 460,
            forms: 1
        }
    );
    assert_eq!(
        said.came_across[0],
        CameAcross {
            what: "Clients".into(),
            count: 148
        }
    );
    assert_eq!(said.came_across.len(), 3);
    assert_eq!(said.left.len(), 2);
    assert_eq!(said.left[0].why, "Sovrium has no Gantt view yet");
    let json = serde_json::to_string(&said).unwrap();
    assert!(json.contains("cameAcross"));
    // No path or file name crosses.
    for leak in ["/Users", "seed/", ".yaml", ".zip"] {
        assert!(!json.contains(leak), "{leak} in {json}");
    }
    // A report with nothing readable says nothing.
    let (empty, none) = report_of(&serde_json::json!({}));
    assert_eq!(empty, StartReport::default());
    assert_eq!(none, Counts::default());
}

/// An import report as the engine writes it: each table with its records, and
/// each page the import wrote for one.
fn imported(tables: &[(&str, u64)], pages: &[(&str, &str)]) -> Value {
    let tables: Vec<Value> = tables
        .iter()
        .map(|(table, records)| {
            serde_json::json!({ "table": table, "records": records,
                "file": format!("seed/import/{table}.yaml"), "format": "yaml" })
        })
        .collect();
    let pages: Vec<Value> = pages
        .iter()
        .map(|(table, path)| serde_json::json!({ "table": table, "path": path }))
        .collect();
    serde_json::json!({
        "format": "sovrium.import-report", "version": 1,
        "data": { "tables": tables, "users": 0 }, "starterPages": pages
    })
}

/// The page to open after `report`, and whether every record is on such pages.
fn records_after(report: &Value) -> Option<(String, bool)> {
    let next = next_after_import(report)?;
    assert_eq!(next.bring_in, None);
    let records = next
        .records
        .expect("a next step says where the records are");
    Some((records.path, records.all))
}

#[test]
fn an_import_leads_to_the_first_page_of_the_report_whose_table_holds_a_record() {
    // The pages' own order decides, not the tables'.
    let report = imported(
        &[("clients", 8), ("suppliers", 2)],
        &[("suppliers", "/suppliers"), ("clients", "/clients")],
    );
    assert_eq!(records_after(&report), Some(("/suppliers".into(), true)));
    // An empty table is passed over, and does not make the rest a part.
    let report = imported(
        &[("ideas", 0), ("clients", 8)],
        &[("ideas", "/ideas"), ("clients", "/clients")],
    );
    assert_eq!(records_after(&report), Some(("/clients".into(), true)));
}

#[test]
fn an_import_with_no_page_holding_a_record_leads_nowhere() {
    let nowhere = [
        // Every table is empty.
        imported(&[("ideas", 0)], &[("ideas", "/ideas")]),
        // Everything went into the app's own tables.
        imported(&[("companies", 2)], &[]),
        // The only page is an empty table's.
        imported(&[("companies", 2), ("ideas", 0)], &[("ideas", "/ideas")]),
        // The app's kind gets no page, or nothing is readable.
        serde_json::json!({ "data": { "tables": [{ "table": "clients", "records": 8 }] } }),
        serde_json::json!({}),
    ];
    for report in nowhere {
        assert_eq!(next_after_import(&report), None, "{report}");
    }
}

#[test]
fn an_import_says_a_part_when_the_app_took_some_records_into_its_own_tables() {
    let report = imported(
        &[("companies", 2), ("contacts", 4), ("suppliers", 2)],
        &[("suppliers", "/suppliers")],
    );
    assert_eq!(records_after(&report), Some(("/suppliers".into(), false)));
    // The app's own table is there but empty: every record has a page.
    let report = imported(
        &[("companies", 0), ("suppliers", 2)],
        &[("suppliers", "/suppliers")],
    );
    assert_eq!(records_after(&report), Some(("/suppliers".into(), true)));
}

#[test]
fn an_import_leads_only_to_a_page_of_the_app() {
    for path in ["https://example.com/", "clients", "", "/old notes"] {
        let report = imported(&[("clients", 8)], &[("clients", path)]);
        assert_eq!(next_after_import(&report), None, "{path}");
    }
}

#[test]
fn one_start_at_a_time_per_window_and_a_picked_file_is_used_once_for_its_tool() {
    let runs = StartRuns::default();
    let run = runs.begin("app-1").unwrap();
    assert!(runs.begin("app-1").is_none());
    assert!(runs.begin("app-2").is_some());
    run.cancel();
    assert!(run.is_cancelled());
    runs.end("app-1");
    assert!(runs.begin("app-1").is_some());

    let picked = PickedFiles::default();
    picked.0.lock().unwrap().insert(
        "app-1".into(),
        ("airtable".into(), PathBuf::from("/x/base.zip")),
    );
    assert_eq!(picked.take("app-1", "typeform"), None);
    // The wrong tool took it out: a file is never used for another tool.
    assert_eq!(picked.take("app-1", "airtable"), None);
    picked.0.lock().unwrap().insert(
        "app-1".into(),
        ("airtable".into(), PathBuf::from("/x/base.zip")),
    );
    assert_eq!(
        picked.take("app-1", "airtable"),
        Some(PathBuf::from("/x/base.zip"))
    );
    assert_eq!(picked.take("app-1", "airtable"), None);
}

#[cfg(unix)]
#[test]
fn a_cancelled_run_ends_the_engine_it_waits_on() {
    let run = Arc::new(StartRun::default());
    let canceller = {
        let run = run.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            run.cancel();
        })
    };
    let started = std::time::Instant::now();
    let mut command = std::process::Command::new("/bin/sh");
    command.args(["-c", "sleep 30"]);
    assert!(run.run(command).is_err());
    canceller.join().unwrap();
    assert!(started.elapsed() < std::time::Duration::from_secs(10));
    // A finished run answers its output.
    let done = StartRun::default();
    let mut command = std::process::Command::new("/bin/sh");
    command.args(["-c", "printf '{\"ok\":1}'; printf 'secret' >&2"]);
    assert_eq!(done.run(command).unwrap(), (true, "{\"ok\":1}".to_string()));
}

/// A stop reaches a program the engine started too. The helper here holds the
/// run's output for thirty seconds, so an early answer proves it ended. (Some
/// shells replace themselves with their last command, so the test above has a
/// helper on some systems only; this one has one on all of them.)
#[cfg(unix)]
#[test]
fn a_cancelled_run_ends_what_the_engine_started() {
    let run = Arc::new(StartRun::default());
    let canceller = {
        let run = run.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            run.cancel();
        })
    };
    let started = std::time::Instant::now();
    let mut command = std::process::Command::new("/bin/sh");
    command.args(["-c", "sleep 30 & wait"]);
    assert!(run.run(command).is_err());
    canceller.join().unwrap();
    assert!(started.elapsed() < std::time::Duration::from_secs(10));
}

#[test]
fn a_confirmed_link_waits_for_its_own_window_and_is_taken_once() {
    let pending = PendingLink::default();
    let link = StartLink {
        door: "template",
        template: "hiring".into(),
    };
    pending.hold("app-2", link.clone());
    assert_eq!(pending.take("main"), None);
    assert_eq!(pending.take("app-2"), Some(link.clone()));
    assert_eq!(pending.take("app-2"), None);
    assert_eq!(
        serde_json::to_value(&link).unwrap(),
        serde_json::json!({ "door": "template", "template": "hiring" })
    );
}
