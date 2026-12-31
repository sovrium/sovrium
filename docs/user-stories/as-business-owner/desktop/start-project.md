# Start an App

> **Feature Area**: Desktop - Start step
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1933, DEC-1955, DEC-1957, DEC-2076, DEC-2164, DEC-2182; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Three equal ways to start, on one Welcome screen: from a tool the person uses today, from an app of
Sovrium's catalogue chosen by need, or from a description. The second is called "ready-made" only for
apps that passed the ready-to-use bar, and only once four of them have
(["When the apps are called ready-made"](#when-the-apps-are-called-ready-made)). Each ends the same way: the app's folder on this machine,
the app running on the right, and the conversation open on the left. The first app is made in the
window Sovrium opened on; from the second app on, "New app…" in the menu on the app's name opens the
Welcome screen in a new Sovrium window and asks nothing about the AI. Every app made becomes one more
entry in "Your apps". On screen the word is always "app", never "project". Community templates are not
in this first step (a current choice).

---

## US-DESKTOP-START-PROJECT-001: Start from a tool I use today

**As a** business owner,
**I want to** bring the tool my team uses today (a spreadsheet, a form tool, a database tool) into a new app, with its data,
**so that** I stop paying for it without rebuilding everything by hand.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                                       | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-START-PROJECT-003 | GIVEN the Welcome screen, WHEN the person chooses to start from a tool, THEN the tools Sovrium can read are listed by name, and each says plainly what comes across                                                                                                                                                                                             | ✅     |
| APP-DESKTOP-START-PROJECT-004 | GIVEN a tool whose export file Sovrium reads, WHEN the person picks it, THEN the export file is offered first, and the access token and the ID of what to bring over are asked only if they choose to connect instead                                                                                                                                           | ✅     |
| APP-DESKTOP-START-PROJECT-008 | GIVEN an import in progress, WHEN it runs, THEN the person sees its progress in plain words (tables, records, forms) and can cancel it without leaving a half-made app                                                                                                                                                                                          | ✅     |
| APP-DESKTOP-START-PROJECT-009 | GIVEN an import, WHEN it ends, THEN the window reports in plain words what came across and what did not, and why                                                                                                                                                                                                                                                | ✅     |
| APP-DESKTOP-START-PROJECT-010 | GIVEN a person who connects with an access token and the ID of what to bring over, WHEN they start the import, THEN the token goes to Sovrium once, with that ID, the field is emptied, and the token appears in no conversation, no request to the AI and nothing the window keeps                                                                             | ✅     |
| APP-DESKTOP-START-PROJECT-011 | GIVEN a finished import of an export file, WHEN the owner has made their account in the app, THEN one press in the conversation shows the imported records on the right, their real data, kept locally and not marked as sample data                                                                                                                            | ✅     |
| APP-DESKTOP-START-PROJECT-018 | GIVEN a tool Sovrium reads only by connecting to it, WHEN the person picks it, THEN no export file is offered, and the access token and the ID of what to bring over are asked at once, saying where that ID is found                                                                                                                                           | ✅     |
| APP-DESKTOP-START-PROJECT-033 | GIVEN the report of a finished import on screen, whether or not something stayed behind, WHEN the new app is ready, THEN the report stays in the window and neither the conversation nor the app covers it; both show, with the reason for the account, once the person opens their app                                                                         | ✅     |
| APP-DESKTOP-START-PROJECT-034 | GIVEN an import, WHEN the new app is ready before the import ends, THEN the window goes from the import to its report, never to the conversation; and a person who opens their app before it is ready is taken to it as soon as it is, with no second press                                                                                                     | ✅     |
| APP-DESKTOP-START-PROJECT-035 | GIVEN an app made from a tool, whose records are all, or in part, kept apart from the app's own pages, WHEN the owner's account is made, THEN the conversation says where the records brought in are, speaking of a part only when it is a part, and one press opens their page; the sentence goes on that press, on its close or on a first message, as `-025` | ✅     |
| APP-DESKTOP-START-PROJECT-036 | GIVEN an import that wrote pages of their own for tables, WHEN Sovrium chooses the one to open, THEN it is the first of the report whose table holds a record; when none does, or no page was written, none is offered                                                                                                                                          | [ ]    |
| —                             | GIVEN several tables brought in, WHEN the person opens the app's menu, THEN each table that has a page of its own is listed there, for whoever may read it (`DEC-1276` point 3, each template's)                                                                                                                                                                | [ ]    |

### Implementation References

- **In the code**: `sovrium init --from` and `sovrium import fetch` (stories in `docs/user-stories/as-developer/cli/init-from-source.md` and `docs/user-stories/as-developer/cli/import/fetch.md`); the catalogue `src/templates/catalog.json`.
- **Commands** (DEC-1955 point 2, DEC-1957 point 5): `start_tools_list {}` → `[{ id, name, bringsOver, exportFile, connect, sourceHint? }]`, `start_tool_file { tool }` (the computer's file picker; no path or file name crosses), `app_create { door: "tool", tool, source, token?, sourceId? }` with its `report`, the event `start:progress`, `start_cancel {}`.
- **Where the records are** (DEC-2164, amendment A3): `app_create` through the tool door also answers `next: { records: { path, all } }`, read from the import's own report. `path` is a page of `starterPages`; `all` is true when every table that holds a record has a page there, false when some records went into the app's own tables. No page to offer, no `next`. The button calls `app_pane_show { path }`.
- **What each tool offers** (DEC-1957 point 5): the export file only where `sovrium import` reads one; the token and the ID of what to bring over where `sovrium import fetch` reads the tool. Airtable, Zite and Jotform are read only by connecting.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/start-project/start-from-a-tool-i-use.spec.ts`): `-003`, `-004`, `-008`, `-009`, `-010`, `-018`, `-033`, `-034`, `-035`. In the `@desktop-bundle` tier (`specs/desktop/bundle/start-project.spec.ts`): `-011`, the real import of a Google Sheets download, its report read before the app is opened; it also proves the app on the right covers none of the report, and that the records are on the page the conversation's line opens, not on the app's home. By the native side (`cargo test`, `desktop/src-tauri/src/start_doors_tests.rs`), on import reports written for the test: `-036`, built and proven there; its row stays open because no end-to-end test carries the id.

---

## US-DESKTOP-START-PROJECT-002: Start from a ready-made app

**As a** business owner,
**I want to** pick an app by what I need it for, and know which ones are ready to use,
**so that** I have something working in a minute, put my own data in it and change it from there.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                                        | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-START-PROJECT-005 | GIVEN apps offered as ready-made, WHEN the person chooses that door on the Welcome screen, THEN the apps are grouped by need (sell, hire, plan, collect answers and the others), each with one sentence on what it does                                                                                                                                          | ✅     |
| APP-DESKTOP-START-PROJECT-006 | GIVEN an app chosen in either list, WHEN the AI choice is made, THEN that app is made in this same window, and no folder is asked                                                                                                                                                                                                                                | ✅     |
| APP-DESKTOP-START-PROJECT-012 | GIVEN the real Sovrium application on a first launch, WHEN the person makes the app for their contacts and deals, THEN it runs on the right in the same window and the window ends on making the owner's account, nobody signed in; once the owner has made it, the app holds no record, the conversation says so, and one press opens the app's own import page | ✅     |
| APP-DESKTOP-START-PROJECT-020 | GIVEN fewer than four apps that passed the ready-to-use bar, or a list that cannot be read, WHEN the person looks at the Welcome screen, THEN it still offers three ways to start and calls no app ready-made; the second one lists every app of the catalogue by need, and no refusal shows                                                                     | ✅     |
| APP-DESKTOP-START-PROJECT-021 | GIVEN four or more apps the native side answers as ready-made, WHEN the person opens the same door, THEN it offers the ready-made apps alone, and no other                                                                                                                                                                                                       | ✅     |
| APP-DESKTOP-START-PROJECT-022 | GIVEN the ready-made apps listed, WHEN the person asks to see the others, THEN every app of the catalogue is listed by need, and going back shows the ready-made ones again                                                                                                                                                                                      | ✅     |
| APP-DESKTOP-START-PROJECT-023 | GIVEN the list of every app, WHEN the person reads it, THEN the apps for contacts and deals, finding new clients, quotes and invoices, and social media posts are there under the name of their job, in the person's language and never under a vendor's name, and choosing one makes it                                                                         | ✅     |
| APP-DESKTOP-START-PROJECT-024 | GIVEN an app just made from the catalogue, WHEN the owner's account is made, THEN the conversation says in one sentence that the app holds no records yet and offers to bring the person's own in; one press opens the app's own import page on the right. While the account is asked for, only the reason for the account shows                                 | ✅     |
| APP-DESKTOP-START-PROJECT-025 | GIVEN that sentence, WHEN the person presses its button, closes it or sends a first message, THEN it goes and does not come back, whatever the sign-in does next                                                                                                                                                                                                 | ✅     |
| APP-DESKTOP-START-PROJECT-026 | GIVEN an app whose catalogue entry names no import page, WHEN the owner's account is made, THEN the sentence shows, in the person's language, with nothing to press but its close                                                                                                                                                                                | ✅     |
| APP-DESKTOP-START-PROJECT-027 | GIVEN an app made from a description, or from a tool when no record is kept apart (`-036`), WHEN the owner's account is made, THEN no such sentence shows                                                                                                                                                                                                        | ✅     |
| APP-DESKTOP-START-PROJECT-029 | GIVEN the catalogue, WHEN three of its apps carry the ready mark, THEN none is offered as ready-made; WHEN a fourth carries it, THEN those four are, and only those; an app that carries the mark but answers no need is not counted                                                                                                                             | [ ]    |
| —                             | GIVEN a new app from the catalogue, WHEN the conversation opens, THEN the assistant asks one question about the person's business                                                                                                                                                                                                                                | [ ]    |

### When the apps are called ready-made

An app is **ready-made** when it carries the ready mark, given after the checks and the trials of
[`template-apps/README.md`](../../template-apps/README.md) ("The ready-to-use bar"). The door is shut
until **four** carry it.

|                                | Shut (fewer than four)                            | Open (four or more)                   |
| ------------------------------ | ------------------------------------------------- | ------------------------------------- |
| The door on the Welcome screen | an app for a need, nothing said about being ready | a ready-made app                      |
| What it lists                  | every app of the catalogue, by need               | the ready-made apps alone, by need    |
| The others                     | in that same list                                 | one quiet link away, in the full list |

Opening the door is a change of data, never of code: a fourth app is marked in the catalogue. The
words of the shut door promise nothing the app does not hold: neither "ready", nor "example", nor
"sample". No screen of this step names Sovrium Cloud outside the AI choice.

### The first sentence after the start

An app made from the catalogue holds its lists, its pages and its rules, and **no record**: nothing is
put in it that the person did not bring. So the first thing said is that, with the import one press
away. It takes the place of the sentence that says why the account is asked, once the native side has
said that the sign-in is done, and never before it has said anything. It belongs to the window that
made the app and is said once.

### Implementation References

- **In the code**: the templates (`src/templates/catalog.json`, `sovrium init --template`), the native lists (`desktop/src-tauri/src/start_doors.rs`) and the Welcome screens (`desktop/src/editor/welcome/`).
- **Commands**: `start_ready_list {}` → `[{ need, apps: [{ id, name, does }] }]`, the apps that carry the mark, `[]` while fewer than four do; `start_catalogue_list {}`, the same shape, every app that names a need. The Welcome screen reads the first as it opens, and takes an empty answer or a refusal as shut. `app_create { door: "template", template }` → `{ id, next: { bringIn? } }`: `next` is there for an app of the catalogue, from the door or from a link, and `bringIn` is the path of the app's import page. An app made from someone else's link answers an empty `next` (`US-DESKTOP-START-PROJECT-005`), and one made from a tool, where its records are (`US-DESKTOP-START-PROJECT-001`). The button calls the existing `app_pane_show { path }`.
- **The mark and the import page are catalogue data** (DEC-2164): `ready` and `bringIn` in the catalogue's source, written by its generator into the entries of `src/templates/catalog.json`, read by the native side when it is built. Neither is a key of an app's configuration.
- **A link is not filtered**: a link to any app of the catalogue still makes it, marked or not (`US-DESKTOP-START-PROJECT-005`).
- **The grouping** (DEC-1955 point 2): one data module, derived from the catalogue; a closed list of needs; no app is named after the tool it replaces.
- **The words** (DEC-1970): each app's need, plain name and sentence come from the catalogue's `jobs` field, in the interface's language; the shell keeps only the order of the needs and their headings. A template whose `jobs` has no `need` is not offered.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/start-project/start-from-a-ready-made-app.spec.ts`): `-005`, `-006`, `-020` to `-027`, on lists built from the shipped catalogue, so a new template is covered with no edit. In the `@desktop-bundle` tier (`specs/desktop/bundle/start-project.spec.ts`): `-012`. By the native side (`cargo test`, packaging tier): `-029`, on a catalogue written for the test (none, three, four, and a marked app with no need) (`desktop/src-tauri/src/start_doors_tests.rs`): built and proven there, its row stays open because no end-to-end test carries the id. By the catalogue generator's unit test: a mark or an import page is refused when it names a template that does not exist or that answers no need, a mark when it is given twice, and an import page when the template has no page at that path.

---

## US-DESKTOP-START-PROJECT-003: Start from a description

**As a** business owner,
**I want to** describe my business in my own words and get a first version of the app,
**so that** I start from what my team actually does, not from someone else's template.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                | Status |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN a description of a business, WHEN the assistant answers, THEN it asks at most three questions, one at a time, before proposing anything                                                            | [ ]    |
| —       | GIVEN the answers, WHEN the assistant proposes the app, THEN it shows a plan in business words (the app's name and logo, what will be tracked, who uses it, which pages) and waits for the person's go   | [ ]    |
| —       | GIVEN the person's go, WHEN the first version is made, THEN the app runs on the right, the configuration validates, and the app holds no invented record                                                 | [ ]    |
| —       | GIVEN any supported provider, the weakest included, WHEN the first version is made from a description, THEN it is made through the engine's typed edit operations and needs no whole-file write          | [ ]    |
| —       | GIVEN a business term or rule the person stated while describing the business, WHEN the first version is made, THEN the term and the rule are captured with the app and the assistant can name them back | [ ]    |

### Implementation References

- **Related**: `US-DESKTOP-EDIT-LIVE`, `US-DESKTOP-EXPLAIN-REFUSAL`, `US-DESKTOP-APP-IDENTITY` (the name and logo the plan proposes).

---

## US-DESKTOP-START-PROJECT-004: Start a second app

**As a** business owner,
**I want to** make another app while the first one keeps running,
**so that** each part of my business can have its own app without me setting anything up again.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                              | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-START-PROJECT-001 | GIVEN an app open in Sovrium, WHEN the person chooses "New app…" in the menu on the app's name, THEN the Welcome screen opens in a new Sovrium window and the app already open stays open and running beside it        | ✅     |
| APP-DESKTOP-START-PROJECT-002 | GIVEN an AI already chosen, WHEN the person picks a door on that Welcome screen, THEN the next step is the app itself: no AI question is asked, and the screen names the AI in use with a way to change it in Settings | ✅     |
| APP-DESKTOP-START-PROJECT-017 | GIVEN the real Sovrium application with French chosen on the Welcome screen, WHEN a new app is made from a description, THEN the app on the right reads in French                                                      | ✅     |
| —                             | GIVEN a second app just made, WHEN the person opens the menu on the app's name in any window, THEN the new app is one more entry in "Your apps"                                                                        | [ ]    |
| —                             | GIVEN a second app, WHEN it is made, THEN it has its own folder and its own data on this machine, and nothing in the first app changes                                                                                 | [ ]    |

### Implementation References

- **In the code**: each project already has its own data folder and an operating-system-assigned port (`desktop/src-tauri/src/settings.rs`, `desktop/src-tauri/src/sidecar.rs`), so two apps side by side need no engine change.
- **Related**: `US-DESKTOP-SWITCH-APPS`, `US-DESKTOP-SEVERAL-WINDOWS`, `US-DESKTOP-CHOOSE-PROVIDER` (one AI for all apps).
- **The app's language** (DEC-1956 point 7): the native side passes the interface's language to `sovrium init --language`. Proof in the `@desktop-bundle` tier (`specs/desktop/bundle/start-project.spec.ts`): `-017`.

---

## US-DESKTOP-START-PROJECT-005: Start from a link

**As a** business owner,
**I want to** open a link someone sent me to a ready-made app or a published app, and get that app in Sovrium,
**so that** I start from what they shared without copying anything by hand.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                                                                 | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-START-PROJECT-013 | GIVEN a link to one of Sovrium's apps, confirmed by the person, WHEN the Welcome screen receives it, THEN it goes on as Welcome's own door with that app chosen, and the app is made in that window                                                                                                                                                                                       | ✅     |
| APP-DESKTOP-START-PROJECT-014 | GIVEN a link to a published app or a package, WHEN Sovrium has looked at it, THEN the Welcome screen shows one confirmation naming where it comes from, whether its publisher is verified and its name, and says nothing of samples even when the package holds some; yes makes the app, no makes nothing                                                                                 | ✅     |
| APP-DESKTOP-START-PROJECT-015 | GIVEN the real Sovrium application, WHEN it is opened by a link to a ready-made app and the person says yes, THEN the app is made in Documents, opens in the window, and joins "Your apps"                                                                                                                                                                                                | ✅     |
| APP-DESKTOP-START-PROJECT-016 | GIVEN the real Sovrium application, WHEN the person answers no to a link, THEN nothing is made: no new folder, and nothing new in "Your apps"                                                                                                                                                                                                                                             | ✅     |
| APP-DESKTOP-START-PROJECT-019 | GIVEN the real Sovrium application opened by a link to a package whose sender put samples in it, WHEN the person says yes, THEN the window ends on making the owner's account, nobody signed in; once the owner has made it, the app holds no record, the conversation says so and offers no import page, and no password reaches the chat, the app's folder or anything the window keeps | ✅     |
| APP-DESKTOP-START-PROJECT-028 | GIVEN a link to one of Sovrium's apps, confirmed by the person, WHEN the app is made and the owner's account with it, THEN the conversation ends on the same sentence as Welcome's own door, its import page one press away                                                                                                                                                               | ✅     |

### Rulings

- **An app opened from a link opens empty**, even when its sender put samples in the package (DEC-2182 A1). The samples stay a file of the app's folder, and nothing in the desktop app loads them. The confirmation says nothing of them: there is nothing to warn of, and naming them would promise what the app will not show.
- **Its owner gets in as everywhere else**: they make their account on the app's own page, in the window, and choose their password there. No account comes with the app, so Sovrium has no password to show or to keep. An app without sign-in opens as for any visitor.
- **The conversation then says that the app holds no record**, for a package and for a published app alike: the sender may have spoken of examples, and an empty app that says nothing looks broken. It offers no import page, because Sovrium does not know which page of someone else's app would be one: the words are those of `-026`.
- **One start path** (DEC-1955 point 3): a link's checks and its yes are ADR-036 A1's; after the yes it goes through `app_create` like a door (`door: "template"`, or `door: "link"` for an inspected address or package), in Documents, never to a folder the person picks. A link arriving while a window holds an app opens Welcome in a new window. The panel never sees the link's address and never calls `create_project` or `inspect_from_url`.

### Implementation References

- **In the code**: `desktop/src-tauri/src/deeplink.rs` (the checks and the native confirmation), `desktop/src-tauri/src/bundle_import.rs` (the engine's inspection and the one consent card, event `sovrium://bundle`).
- **Commands**: `app_create { door: "link", sha256 }` → `{ id, next: {} }`, for a package and for a published app: `next` is always there and always empty. The native side asks the engine for no samples (`sovrium init --from-bundle` without `--with-demo-data`, which stays for whoever types the command). The view of `sovrium://bundle` keeps `containsDemoData`, and Welcome does not read it.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/start-project/start-from-a-link.spec.ts`): `-013`, `-014`, `-028`. In the `@desktop-bundle` tier (`specs/desktop/bundle/start-project.spec.ts`): `-015`, `-016`, `-019`. That tier needs the built application: a checked row there says that its test is written and on. By the native side (`cargo test`, packaging tier): the engine is asked for no samples, and `next` is empty for a package and for a published app.
- **Related**: `US-DESKTOP-OPEN-PROJECT`, `US-DESKTOP-START-PROJECT-002`.
