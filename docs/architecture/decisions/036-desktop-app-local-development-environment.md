# ADR 036: Sovrium Ships as a Free Desktop App — a Local Development Environment for Configuration-as-Code

**Status**: Accepted. D2 and D8 are amended by [A5](#a5-2026-12-08--the-engine-may-check-for-a-new-release-and-published-advisories-amends-d8), A2 rules 6 to 8 by [A4](#a4-2026-12-17--one-ai-client-entry-serves-all-the-persons-apps-amends-a2-rules-6-7-and-8), D1 to D4 and A2 by [ADR-092](./092-desktop-ai-chat-editor.md), A5 and D8 by [A6](#a6-2026-12-22--the-desktop-shell-may-ask-its-bundled-engine-for-the-release-status-amends-a5-and-d8), D8 by [A7](#a7-2026-12-26--the-desktop-shell-may-ask-sovrium-cloud-for-its-public-price-amends-d8) (in force from the first release in which Sovrium Cloud can be bought), A1 by [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md) (a bundle's configuration is written in the one file layout), and D4, D6 and D7 by [A8](#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7).
**Date**: 2026-09-22
**Decision Makers**: Founder
**Related**: [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md), [Native Admin Dashboard as a Read-Only Operational Data Console (ADR-022)](./022-admin-dashboard-operational-data-console.md) — and its [A8](./022-admin-dashboard-operational-data-console.md#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2) amendment, which is the authorisation half of this decision, [The Admin Console Is a First-Class Sovrium App (ADR-033)](./033-apps-admin-first-class-embedded-app.md), [Packaging-Tier Binary Testing (ADR-015)](./015-packaging-tier-binary-testing.md), [VISION.md](../../vision/VISION.md), [CLAUDE.md](../../../CLAUDE.md)

---

> **What is decided here, and what has shipped since.** The founder decisions of 2026-09-18 are
> final and this ADR records them. **The desktop app, the `sovrium mcp` verb and local-AI config
> editing over stdio shipped in 0.26.0 (2026-09-23)** — see `CHANGELOG.md`; the write
> tools stay off unless `MCP_CONFIG_WRITE=1`. The contracts below were written BEFORE that release:
> env var names, `status.json`, the `sovrium mcp` verb, the config tools, the undo history (the
> config history since [A8](#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7),
> which removed the undo) and the updater are the contract the implementation phases built against,
> and each is written here so that a phase can be checked against a decision instead of against a memory of one. Where a fact is measured, it says so and gives its date. Where a thing does not exist yet,
> it says that too — an ADR that describes an unbuilt surface in the present tense is how a
> roadmap becomes a false claim about a binary.

---

## Context

Sovrium is a configuration-as-code interpreter. Its whole thesis is that an application should be
one file you own, and that changing the application means changing the file
([VISION.md §1](../../vision/VISION.md)). [ADR-022](./022-admin-dashboard-operational-data-console.md)
made that posture absolute inside the product: configuration is authored in `app.ts` / `app.yaml`,
committed to git, validated at boot, and never mutated at runtime. That decision was right and is
not reversed here.

It carried one cost, and ADR-022 wrote the cost down rather than hiding it:

> **Non-technical operators lose in-product config editing.** Changing a table, page, automation,
> or theme now requires editing a file and re-deploying — a developer-shaped workflow. […] The
> non-technical "edit in the browser" persona is no longer served by self-host.

[ADR-020](./020-monetization-free-selfhost-paid-hosting.md) then located where that persona _was_
served: Sovrium Cloud, paid, selling "the **UI + MCP config-EDITING** experience". And ADR-020
recorded, in its own consequences, the hurdle that made the free path unusable for that person:

> **Onboarding hurdle remains**: connecting an external MCP client is a technical step that can
> undercut "simple onboarding" for the non-technical buyer.

**Three facts collided.** First, the thing standing between a non-technical person and a running
Sovrium app was never the config _file_ — it was the terminal, the install, the port, the data
directory, and the plumbing of connecting an AI. Second, that person already has an AI: Claude
Desktop, Claude Code and Cursor all edit local files on request, and a Sovrium config is a local
file. Third, and decisively, **ADR-020 D1 already forbids charging for any of it**:

> No capability that runs on the operator's own instance may be locked behind a license key, paid
> tier, or remote validation. This includes **BYO-LLM AI assistance**.

A person editing their own YAML on their own laptop with their own AI subscription is operator-side
compute in every component: their file, their machine, their model, their key. D1 does not merely
permit this being free — **D1 requires it**.

**What exploration established** (2026-09-18, against the shipped binary): roughly 85 % of the loop
already exists. `--watch` works in the compiled binary over the YAML and `$ref` graph with a
measured 42 ms hot swap; 19 YAML templates ship embedded (21 since; each scaffold's `CLAUDE.md` is generated by
`sovrium init` from the template's `template.yaml` since ADR-035 A4), and the
binary writes its Agent Skills into a project with `sovrium skills` (into `.claude/skills/` by
default; this line named a per-template `.claude/agents/app-editor.md` until those copies were
replaced, ADR-035 A2); `src/templates/catalog.json` describes them (`templates/catalog.json` before
ADR-035 A4); validation errors are
written to be self-correcting. What is missing is not the interpreter. It is a window, an install,
a machine-readable channel for an AI to read the outcome of its own edit, and the honesty of a
reload that never claims to be serving when it is down.

---

## Decisions

### D1: Sovrium ships as a free downloadable desktop app, and the desktop app IS the product

Sovrium is distributed as a real desktop application — a native window plus a tray item, built on
Tauri 2, shipped for **macOS, Windows and Linux at launch** — downloaded from `sovrium.com` the way
Claude, Zed or Proton Mail are downloaded. It is **free**, it is **the product**, and it is not an
offer, a tier, a trial, or a lead magnet for anything.

The shell does not reimplement Sovrium. It **supervises the existing binary** as a sidecar process
and shows what that binary serves. Every capability the app has is a capability the binary already
had; the shell removes the terminal, not the architecture. A user who later wants the binary on a
server runs the same binary with the same config.

This adds a distribution channel; it removes none. The standalone binary, Docker and Homebrew
remain exactly as they are, and the binary run without the shell must behave exactly as it does
today — see D3.

> **Amended 2026-12-16 by [ADR-092 A1](./092-desktop-ai-chat-editor.md#a1-2026-12-16--the-shells-final-shape).**
> "A native window plus a tray item" now reads: **one Sovrium window per open app**, several open
> at once, in **one application named "Sovrium"** on all three operating systems. The Dock, the
> taskbar and the menu bar say Sovrium and show Sovrium's icon; inside a window, the title carries
> the open app's own name and logo. No tray item is drawn in the final design; none is authorised
> or refused by this note. One application per app was considered and rejected (ADR-092,
> Alternative 5). The rest of D1 stands: the shell supervises the existing binary, now one
> sidecar per open app.

### D2: The local AI-assisted editing loop is bring-your-own-AI, and that is what makes it free

The loop this ADR exists to enable is: **pick a template → it runs locally → ask your own AI to
change the config → watch the change appear.** Sovrium's part is the first, second and fourth
steps. The third is the user's own AI client, holding the user's own subscription.

Three prohibitions make that sentence true rather than aspirational, and each is a condition of the
authorisation rather than an implementation preference:

- **Sovrium handles no AI keys.** The shell never stores, proxies, prompts for, or transmits an AI
  credential. It does not ship a model and does not mediate AI traffic. "Connect your AI" reveals
  a folder and copies a configuration snippet; the connection is between the user's AI client and
  the user's own machine. _(Amended by [A2](#a2-2026-10-25--the-shell-may-write-the-ai-clients-mcp-configuration-once-per-consent-amends-d2-reads-d6), **Accepted** 2026-10-25: on consent, the shell may write the entry into Claude Desktop's config file.)_
- **No visual config editor, and no AI config editor, in the shell or the binary.** Neither surface
  offers a field, a form, a picker or a canvas that writes configuration. This is
  [ADR-022](./022-admin-dashboard-operational-data-console.md) D2's posture, preserved intact in a
  product whose entire premise makes it tempting to break — the shell is _right there_, it already
  knows the file path, and adding a textarea would take an afternoon. It stays refused.

> **Amended 2026-12-15 by [ADR-092](./092-desktop-ai-chat-editor.md) D1 and D8.** The shell may
> host **the AI chat editor**: a chat pane beside the live app, driving a local open model, the
> person's own key, or paid Sovrium Cloud AI. There is **still no visual config editor**: no field,
> form, picker or canvas writes configuration. Every edit is a **file write through the guarded
> writer** of D6, reached through a typed edit operation; nothing mutates a running instance. The
> first prohibition above now reads: Sovrium holds the person's AI key only in the OS keychain and
> hands it only to the builder process (D3's clause below); it ships no model in the installer and
> downloads one only on the person's action (ADR-092 D6). The third prohibition stands. D4 (the
> chat is a surface of its own, never the settings page) and D6 (stdio and IPC only) are unchanged
> in substance.

- **The engine does not phone home, and the updater is the shell's, not the engine's.** See D8.
  _(Amended by [A5](#a5-2026-12-08--the-engine-may-check-for-a-new-release-and-published-advisories-amends-d8), **Accepted** 2026-12-08: the engine may make one anonymous daily release check against GitHub, on by default and switched off by `SOVRIUM_UPDATE_CHECK=off`. The updater stays the shell's: the engine checks and tells, it never installs.)_

**Why this is free, stated once so it is not re-litigated.** The edit runs on the user's machine,
on the user's file, through the user's AI, on the user's key. ADR-020 D1 forbids gating it. What
Sovrium Cloud sells is listed in ADR-020 D3, and local editing is not on that list.

### D3: The engine stays env-var-only; the shell is what turns a setting into an environment

No configuration of the desktop experience enters `AppSchema`. The engine gains **environment
variables only**, and the shell's settings page is a device for setting them. This keeps the
config file portable — a config authored in the desktop app runs unchanged in Docker, on a server,
and in CI, because nothing about the desktop is in it.

The contract the implementation phases build against:

| Variable                          | Meaning                                                                                            | Default     |
| --------------------------------- | -------------------------------------------------------------------------------------------------- | ----------- |
| `SOVRIUM_PROJECT_DIR`             | The project root: config discovery root **and** the write jail for the config MCP tools (D6)       | unset (cwd) |
| `SOVRIUM_CONFIG_FILE`             | The config file within it                                                                          | `app.yaml`  |
| `SOVRIUM_INSTALL_METHOD=desktop`  | Marks the shell-managed install: `sovrium update` refuses, and the update nag is suppressed        | unset       |
| `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE` | Exit cleanly when stdin closes — Windows has no SIGTERM, and a supervised sidecar must still stop  | off         |
| `MCP_CONFIG_WRITE`                | Enables the config **write** tools. Honoured on **stdio only**; refused at parse time on HTTP (D6) | **off**     |

Two notes on that table. `SOVRIUM_INSTALL_METHOD=desktop` exists because a self-updating shell and
a self-updating binary inside it would fight: the shell owns the update, so the binary must decline
one and say why rather than silently succeeding into an inconsistent pair. And the **data
directory needs no new variable** — `SOVRIUM_DATA_DIR` already exists, and the shell sets it per
project, which is what keeps two projects' databases apart without the engine learning what a
"project" is.

**YAML is the default** for a desktop-created project. It is the format a non-technical person can
read, and the format an AI edits most safely, because a `.ts` config is a program and editing a
program has a failure mode that editing a document does not. TypeScript configs remain fully
supported and are what `--typescript` scaffolds; nothing is removed.

**Clause added 2026-12-15 ([ADR-092](./092-desktop-ai-chat-editor.md) D8).** The engine stays
env-var-only. The shell keeps the person's AI keys in the **OS keychain** and hands them to the
**builder process** as environment variables at spawn, never to the serving engine process and
never written to the project: not to `app.yaml`, a `.env`, `status.json`, the snapshot history, a
log or a transcript. Nothing about the chat editor, its provider or its model enters `AppSchema`.

> **Amended 2026-12-16 by [ADR-092 A1](./092-desktop-ai-chat-editor.md#a1-2026-12-16--the-shells-final-shape).**
> `SOVRIUM_DATA_DIR` per project holds, and now carries more: **several apps run at the same
> time**, each with its own data folder and its own port, by default the operating system's choice
> (`PORT=0`, read back from the instance's lock; `engine_env` and `read_lock_port` in
> `desktop/src-tauri/src/sidecar.rs`). No new
> variable and no engine change is needed for it. The cost is several local servers at once; their
> memory and CPU with three apps open is a measurement ADR-092 A1 requires.

### D4: The desktop settings page is app settings only — it never edits the app's configuration

The shell has a settings surface, and its scope is enumerated rather than described, for the same
reason [ADR-022](./022-admin-dashboard-operational-data-console.md)'s amendments enumerate theirs:
a described scope drifts toward the next plausible field, an enumerated one does not. It holds:
the template or project to open, the project folder, the port, the "connect your AI" instructions,
undo, reset-to-template, and the log view.

What it does not hold is anything from the app's own config: no table, no page, no field, no
automation, no theme control, no env value belonging to the app. **The settings page configures
Sovrium-on-this-machine; the config file configures the app**, and the line between them is that
the settings page's state never becomes part of the config file.

It lives in the **shell**, not at `/_admin`. That placement is load-bearing rather than
architectural taste: `/_admin` is governed by ADR-022, whose D1 refusals and A1–A7 bounds are
asserted by shipped specs, and putting a settings page there would either violate them or force
them to be relaxed. The console keeps its property — _no edit affordance, no write endpoint, no
draft, no ledger, no preview_ — completely untouched by this ADR. Those specs
(`ADMIN-CONFIG-SCHEMA-013`, `ADMIN-CONFIG-ENV-011`, `ADMIN-DESIGN-SYSTEM-003`,
`API-ADMIN-DESIGN-SYSTEM-009`) and the `Admin Config Only` drift gate stay green, and they are the
**regression fence** for this entire programme: if the desktop work ever starts to break them, it
has wandered into the surface ADR-022 refuses.

> **Amended 2026-12-16 by [ADR-092 A1](./092-desktop-ai-chat-editor.md#a1-2026-12-16--the-shells-final-shape).**
> The scope is still enumerated, now in **two parts**, and the enumeration above is superseded by
> this one:
>
> - **This app**: "Put online" (opens the Sovrium Cloud waiting list), "Host it yourself, for
>   free" (opens the self-hosting guide), **Passwords and keys** (the app's secret values) and
>   **This app's folder** (shown in the file manager).
> - **Sovrium, for all the person's apps**: the AI (one choice for all apps, ADR-092 D3), "Use your
>   own AI tool instead" (A2), Language and Check for updates; then **About Sovrium** and one line
>   naming Sovrium at the bottom.
>
> Moved out of Settings: choosing the app to open (to the menu of apps on the app's name) and undo
> (to the History tab; a going back since
> [A8](#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7)). Not in the design, and so
> no longer authorised here: the port, reset-to-template and the log view. **Passwords and keys** narrows "no env value belonging to
> the app": the app's secret **values** are entered there and never written to the config file,
> a conversation or a log; where they are kept is decided with the desktop secrets story
> (`add-secret.md`) and its implementation, not here. The AI key is not on that page: it is the Sovrium-wide AI setting's (ADR-092 D8).
> "The settings page configures Sovrium-on-this-machine" no longer holds whole, since half of it
> is per app; **the test stands unchanged**: no setting's state becomes part of the config file,
> and nothing in Settings writes the app's configuration. The placement at the shell, never at
> `/_admin`, and the regression fence are unchanged. ADR-022 A8 Part 3 is amended to match.

### D5: The instance publishes a machine-readable outcome, because an AI must be able to read its own result

An AI that edits a config and cannot tell whether the edit worked will confidently report success.
This is the defect that makes an unattended editing loop dangerous, and it is fixed by giving the
instance a channel that says what happened, in a shape a program can read:

- **`<lockDir>/status.json`**, written atomically beside the existing lock file, carrying the
  instance `state` (`starting` | `serving` | `reloading` | `rejected` | `rolled-back` | `down`),
  the port, the config hash, and the outcome of the last reload with its findings.
- **`sovrium validate --json`** — the same validation the CLI already performs, emitted as
  structured findings rather than prose, over a shared `ConfigFinding` shape.

And the reload must **never lie**. A restart-class change (`tables`, `auth`, `automations`, and
their siblings) currently stops the server before it knows whether the new config can boot, and the
CLI can print a reassuring line while nothing is listening. The contract is: decode, then
**pre-flight** the migration plan against the live database and compile the CSS, and only then
stop and start; on a post-stop failure, automatically reboot the retained last-good app; and if
_that_ fails, say the server is **down**, in those words. A machine-readable channel that reports a
state the instance is not in is worse than no channel, because it is trusted.

### D6: The config MCP is stdio-first, and the OS process boundary is the authentication

`sovrium mcp --project <dir>` speaks JSON-RPC over stdin/stdout, logs to stderr, and starts no
server, no database and no lock. It needs **no `auth:` block, no token and no key**: a process the
user's AI client spawned, running as the user, reading a directory the user named, is already
scoped by the operating system. Adding a credential to a pipe between two processes of the same
user would be ceremony, not security.

Two tiers of tool, and the difference between them is the whole of
[A8](./022-admin-dashboard-operational-data-console.md#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2):

- **Read** — `{app}_config_read` (redacted), `_config_validate`, `_config_schema`, `_config_status`.
  These reflect what the instance runs. They are authorised on **any** transport; over HTTP they sit
  behind the existing auth, admin-only.
- **Write** — `config_list_files`, `config_read_file`, `config_write_file`, `config_undo`
  _(`config_undo` was removed on 2026-12-27,
  [A8](#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7))_.
  **stdio only**, gated on `MCP_CONFIG_WRITE=1`, **off by default**, and refused at parse time on
  HTTP rather than at call time, so an HTTP deployment cannot be talked into one.

The write tools write **files**. They do not mutate a running instance: the file changes, the
watcher notices, and the ordinary reload path applies it — the same path a text editor's save
takes. This matters for exactly one reason, and it is the reason A8 can exist without reversing
ADR-022 D2 on HTTP: the channel these tools use is D2's own channel, the file.

The pipeline is fixed and every step is a refusal point: a **lexical** jail under
`SOVRIUM_PROJECT_DIR` admitting `yaml`/`yml`/`json` only and excluding symlinks, `.git/`,
`.claude/`, `.env` and the data directory → an `expectedSha` check so a blind overwrite of a
concurrent edit is impossible → an in-memory overlay decode, so an invalid config is **rejected
before the file is touched** → a migration pre-flight where a server is running → an atomic write
→ a snapshot. A **destructive** change — one that would drop a column or a table — is refused in
plain language, and the tools **never set `allowDestructive` implicitly**. An AI must not be able
to delete a user's data by being agreeable about it.

> **Note (2026-09-23) — three stances, each for a different caller:**
>
> - **The project and `$ref` jail is lexical.** `isPathWithin`
>   (`src/domain/models/process-env/desktop.ts`) is `path.relative` containment, so a symlinked temp
>   root (`/var` → `/private/var` on macOS) is not read as an escape.
> - **The `public/` static server resolves the real path**, per request, and returns 404 when the
>   target's real path leaves the root (`src/infrastructure/server/route-setup/static-assets.ts`).
> - **The write path refuses a symlink**, as its own ordered question: the check `lstat`s the entry.
>   That guard is [ADR-022](./022-admin-dashboard-operational-data-console.md) A8's bound 1
>   (`src/cli/commands/mcp-config-write-guards.ts`), and it reuses `isPathWithin` for containment.

### D7: Undo is engine-owned config snapshots, and it works without git

Every accepted reload writes a snapshot of the config into `<dataDir>/history/`, and `config_undo`
restores the previous one. This is engine-owned on purpose: the desktop's user may have no git, no
GitHub account and no idea what a commit is, and "your change is recoverable" cannot be conditional
on knowing that vocabulary. `init --git` additionally initialises a repository where git exists,
because a user who _does_ have that vocabulary should not be denied it.

The snapshot history is not a version ledger in
[ADR-022](./022-admin-dashboard-operational-data-console.md) D1's sense and must not grow into one.
It holds no candidate configuration — every entry is a config that already booted — and it is
reachable from the shell and from `config_undo`, never from `/_admin`.

> **Amended 2026-12-27 by [A8](#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7).**
> The snapshots stay; the undo does not. `config_undo` is gone. A version is put back from a terminal with `sovrium history restore`, or from the desktop
> app's History, as a new change. The snapshots still need no git, hold no candidate and are never
> reachable from `/_admin`.

`init --from-url <https>` scaffolds from a remote **YAML or JSON** config, fetched **once** through
the existing SSRF-guarded loader with a timeout and a size cap, decoded before it is written, and
recorded with its source URL and SHA-256. It is a **fork**, not a link: nothing re-fetches it
later. A remote **`.ts` config is refused outright** — executing a program fetched from a URL is a
different product with a different threat model.

_[A1](#a1-2026-10-25--a-bundle-can-be-imported-as-a-new-editable-project-extends-d7-reads-d2-and-d6) (**Accepted** 2026-10-25) extends this to a whole bundle: `init --from-bundle`, with the same fork semantics and the same `.ts` refusal. For a `sovrium://new?bundle=` link it narrows the deep-link rule from "a link never runs anything" to "a link never writes a project or runs code without consent": opening such a link makes the engine fetch and inspect the bundle into its own temporary space before the one consent dialog (A1, "The deep-link flow")._

### D8: Distribution is GitHub Releases behind `sovrium.com` URLs, and the updater key is custodial

Binaries and installers are built in CI and published as **GitHub Releases**. Every user-facing
download address is a `sovrium.com` URL that **redirects** there — `/download/mac-arm64`,
`/download/windows`, `/desktop/latest.json` and their siblings. The indirection is the point: the
origin can move to any other object store by editing a redirect, without breaking a single
shipped installer or a single published link.

Updates use the Tauri updater, signed with an **Ed25519** key whose public half is committed and
whose private half lives in CI secrets **and an offline copy the founder holds**. That second copy
is the decision, not a precaution: **a lost signing key ends updates for every installed copy**.
There is no recovery path, no revocation, and no way to re-sign an installed base — a user who
downloaded the app would have to be told to download it again, manually, and most would never hear.
Key custody is therefore an operational commitment this ADR makes explicit so that it is never
treated as a CI detail. [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) D6 reuses this custody
model for the Ed25519 key that will sign the engine's release archives.

**The updater is the shell's, and it is a phone-home.** Honesty requires naming it: Sovrium's brand
is no central dependency and no phone-home, and an update check is an outbound request to
Sovrium-controlled infrastructure on a cadence the user did not ask for. Three bounds keep it
compatible with the promise. It belongs to the **shell only** — the engine binary run outside the
shell checks nothing, and a server deployment is untouched. It must be **disableable** in settings.
And it carries no identity, no telemetry and no configuration content: it asks what the latest
version is, and that is all it may ever ask.

_(Amended by [A5](#a5-2026-12-08--the-engine-may-check-for-a-new-release-and-published-advisories-amends-d8), **Accepted** 2026-12-08: "the engine binary run outside the shell checks nothing, and a server deployment is untouched" no longer holds. The engine run by any install method that serves an app, Docker and production included, may ask GitHub for the latest release and for the published advisories once a day, under A5's bounds. The three bounds above still govern the shell's updater, unchanged, and the engine the shell bundles stays out of A5.)_

_(Amended by [A6](#a6-2026-12-22--the-desktop-shell-may-ask-its-bundled-engine-for-the-release-status-amends-a5-and-d8), **Accepted** 2026-12-22: the shell may also ask its bundled engine for the release status, which reads GitHub's published advisories. The same setting switches both requests off, and neither carries an identity.)_

_(Amended by [A7](#a7-2026-12-26--the-desktop-shell-may-ask-sovrium-cloud-for-its-public-price-amends-d8), **Accepted** 2026-12-26, in force from the first release in which Sovrium Cloud can be bought: "that is all it may ever ask" is said of the update check, and stays true of it. From that release the shell may make one further request, for Sovrium Cloud's public price, and "disableable in settings" covers it too: with update checks off, the price is read only when the person presses to see it. Before that release nothing changes.)_

---

## Rationale

- **It resolves a contradiction rather than adding a feature.** ADR-020 D1 and ADR-020's Cloud
  clause disagreed about the local BYO-AI case. D1 is the binding constraint by ADR-020's own
  words, so the resolution was determined; what was open was only whether anyone would build the
  product D1 implied.
- **It answers ADR-022's own recorded cost with the thing ADR-022 was protecting.** The
  non-technical persona is served _without_ a runtime config-mutation transport, without an
  in-product editor, and without weakening a single `/_admin` bound — because the editing happens
  in a file, by the user's own tool, through the only channel D2 ever permitted.
- **It makes the brand's strongest claim demonstrable.** VISION.md §8, as it read then,
  already describes the outcome: _"With Sovrium plus a little AI to write the config, they feel
  a strong sense of empowerment: 'I can put all this in place myself, even though I don't
  understand the tech.'"_
  That sentence described an experience the product did not package. It now names the product.
- **Most of it already exists.** The interpreter, the watcher, the templates and the validation
  are shipped and measured. The work is a window, an install, a status channel and a reload that
  tells the truth — which is a smaller and much less risky programme than an editor would be.
- **The config stays portable, so the desktop is not a lock-in.** D3's env-var-only rule means a
  project made in the app is an ordinary Sovrium project. A user who outgrows the desktop moves the
  folder to a server; nothing has to be converted, and the company is not in the path. Sovereignty
  is preserved by the _shape_ of the decision, not by a promise attached to it.

---

## Consequences

**Positive**

- The free product serves the non-technical persona for the first time since ADR-022, with no
  license key, no account and no phone-home in the engine. _(Amended by [A5](#a5-2026-12-08--the-engine-may-check-for-a-new-release-and-published-advisories-amends-d8): the engine now makes one anonymous daily release check against GitHub, which an operator turns off with one variable.)_
- Onboarding collapses from "install a runtime, run a terminal command, pick a port, find the data
  directory, wire an MCP client" to "download, pick a template, open".
- Cloud's proposition sharpens rather than shrinks: it stops being "the only way to edit without a
  terminal" — which was never a durable sale — and becomes hosting, collaboration, managed AI and
  backups, which are genuinely Sovrium-side compute under ADR-020 D3.
- The `/_admin` console's bounds are untouched and become the regression fence for the programme.

**Negative / trade-offs**

- **A new supported surface with a new failure class.** Three operating systems, code signing,
  notarization, installers and an auto-updater are permanent operational burden for a solo founder,
  and none of it existed before. The notarization of a Bun sidecar in particular is unproven here
  and is gated behind its own go/no-go spike.
- **The updater is a phone-home**, bounded by D8 but real. It is the first outbound call a default
  Sovrium install makes, and a brand built on "no central dependency" now has one in its desktop
  channel that has to be explained honestly rather than elided. _(Since [A5](#a5-2026-12-08--the-engine-may-check-for-a-new-release-and-published-advisories-amends-d8), 2026-12-08, it is no longer the only one: an engine serving an app makes its own anonymous release check, on by default, and the same honesty applies to it.)_
- **Signing keys and certificates are single points of failure**, one of them irrecoverable (D8).
- **Write tools are a real risk surface even bounded.** An AI with file-write access to a config
  can break an app. The jail, the `expectedSha` check, the decode-before-write and the destructive
  refusal are what keep that at "breaks, then undo" rather than "deletes data" — and they are
  conditions of the authorisation, not hardening to be added later. _(Since
  [A8](#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7),
  "breaks, then is corrected by another change".)_
- **The write tools could not ship until A8 was dated** (it was, on 2026-09-22). That was a deliberate sequencing cost: the
  implementation phase for them is blocked on a founder signature, exactly as A6 blocked the
  decisions register.
- **Two runtimes to keep in step.** A shell and a sidecar can disagree about their own version, so
  the shell checks parity at launch; that check is machinery that exists only because the app is
  two programs.

---

## Alternatives Considered

1. **Do nothing — keep in-product editing exclusively in Cloud.** Rejected: it contradicts
   ADR-020 D1 for the local BYO-AI case, and it left the persona ADR-022 displaced served by
   nothing free. It also defended a proposition ("editing without a terminal") that a user with
   Claude Desktop and a text editor already has for free, without Sovrium's involvement.
2. **Put a visual or AI config editor in the binary.** Rejected — this is ADR-022 D2, and it
   remains refused. It would rebuild the runtime config-mutation transport that decision deleted,
   re-open the attack surface the reversal closed, and duplicate git with a runtime ledger.
3. **Put the settings page at `/_admin`.** Rejected: it would breach ADR-022's enumerated bounds
   or force them open, and it would put machine-local settings inside a console that is served to
   every deployment including headless servers where those settings mean nothing.
4. **A web-based local UI at `localhost` instead of a native window.** Rejected: it reintroduces
   the terminal to start it, has no tray, no OS install, no auto-update and no file-picker, and
   solves none of the onboarding problem, which was never about which renderer draws the page.
5. **Electron instead of Tauri.** Rejected: it bundles a second browser engine and a second
   JavaScript runtime beside a binary that already embeds one, which is a poor fit for a project
   with an ecoconception posture ([ADR-023](./023-performance-first-default-ecoconception-opt-in.md))
   and a sizeable download for a window that mostly supervises a process.
6. **Ship AI assistance inside the app with a Sovrium-managed key.** Rejected on two independent
   grounds: it makes Sovrium a party to every edit and puts the company in the data path, and it
   creates a per-user cost that would have to be recovered — which is the gating of operator-side
   compute that D1 forbids. It is also precisely what Cloud sells, and it should stay there.
7. **A config-mutation MCP over HTTP, symmetrical with the read tools.** Rejected: it is the
   runtime config-mutation transport ADR-022 D2 refuses, reachable over the network, on a
   deployment the user may not be sitting at. The stdio restriction is not a phased rollout of an
   HTTP version; it is the boundary.

---

## Amendments

> **A1 and A2 below are ACCEPTED, ratified by the founder on 2026-10-25; A3 records a measurement, and its one open item was decided by the founder on 2026-10-30; A4 (2026-12-17) records the founder's ruling of DEC-1882 on A2's client entry; A5 (accepted 2026-12-08, numbered after A4 because it reached `main` later) authorises the engine's release check; A6 (accepted 2026-12-22) lets the desktop shell ask its bundled engine for it; A7 (accepted 2026-12-26) authorises one more request of the shell's own; A8 (accepted 2026-12-27) removes the undo of the AI editor.** As with every amendment to this ADR and to
> [ADR-022](./022-admin-dashboard-operational-data-console.md#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2),
> the enumeration is the authorisation: **a surface not covered is a surface refused.**
> `init --from-bundle`, the `sovrium://new?bundle=` intent and the one-click write of
> `claude_desktop_config.json` are authorised within the rules below, and a further surface takes
> its own amendment. **A5 is ACCEPTED by founder ruling on 2026-12-08**: the engine's anonymous
> daily release-and-advisory check is authorised within its bounds, on by default. **A6 is ACCEPTED
> by founder ruling on 2026-12-22**, within its own bounds.

### A1 (2026-10-25) — a bundle can be imported as a new, editable project (extends D7; reads D2 and D6)

**Status: Accepted (founder, 2026-10-25).**

> **Ratified 2026-10-25 by the founder.** A1 is in force: `sovrium init --from-bundle` and the
> `sovrium://new?bundle=` intent are authorised, bounded by the rules enumerated below.

**What exists, measured 2026-10-25.** `sovrium bundle` writes a `.tar.gz` holding
`manifest.json`, the resolved and validated config as `project/app.json` (every `$ref` inlined,
never TypeScript), the config's declared assets under `project/<path>`, `public/**` and `seed/**`.
The manifest lists every other entry with its size and sha256
(`src/application/use-cases/server/bundle-manifest.ts`). A reader stack already exists and is
used by Cloud hosts: `bundle-archive.ts` inflates against a bound
(`src/domain/kernel/format/bounded-gunzip.ts`: 100 MiB stored, 256 MiB unpacked),
`bundle-verification.ts` checks every entry against the manifest, and `signed-bundle.ts` verifies
a detached Ed25519 signature over the exact bytes of `manifest.json` against
`SOVRIUM_BUNDLE_PUBLIC_KEYS`, a **Cloud host's** environment variable. `init --from-url` (D7)
fetches ONE document, capped at 1 MiB counted while streaming
(`src/cli/commands/init-from-url.ts`). Its fetch follows at most five redirects and re-checks
every hop for https and SSRF (`src/infrastructure/egress/follow-redirects.ts`). The shell fetches
nothing: `Intent::NewFromUrl` in `desktop/src-tauri/src/deeplink.rs` shows a consent dialog, then
hands the URL to the engine.

What is missing is the way back. A bundle can be deployed, but it cannot be opened as a project
someone edits. A1 adds that, and only that.

**The surface.**

1. **`sovrium init --from-bundle <source> <dir>`**, where `<source>` is an `https:` URL, a
   `file:` URL or a local path. It creates a NEW project in `<dir>` and refuses a `<dir>` that
   exists and is not empty, as `init` already does.
2. **`sovrium://new?bundle=<https URL>`**, a deep-link intent (`Intent::NewFromBundle`). It takes
   the same validation as `NewFromUrl` (https only, host shown, length bound) and delegates to the
   engine. **The shell still fetches nothing.** Remote sources in the deep link are `https:` only;
   `file:` is a CLI convenience.

**The rules, in pipeline order. Each step is a refusal point, and nothing is written to `<dir>`
before the last one.**

1. **Fetch.** Through `fetchFollowingRedirects`, unchanged: at most five hops, each re-checked for
   https and SSRF, with a timeout. A redirect chain is the normal case, not an edge case: a short
   link often leads to a signed bucket URL.
2. **Recognise a bundle.** In this order, the first signal that answers decides: the **pathname of
   the final URL** after redirects (`.tar.gz` / `.tgz` means a bundle; `.yaml` / `.yml` / `.json`
   means a document), then the **gzip magic bytes** (`1f 8b`), then the **Content-Type**
   (`application/gzip`, `application/x-gzip`). The pathname comes first because it is the
   publisher's stated intent and costs nothing. The magic bytes come before the Content-Type
   because a signed bucket URL routinely answers `application/octet-stream`. Only the pathname is
   tested, never the whole URL, so a signed query string cannot confuse it. `--from-bundle` on
   something recognised as a document is refused with a pointer to `--from-url`, and the reverse
   holds too. A source recognised as a bundle that does not gunzip is still refused.
3. **Size cap: 25 MiB compressed, counted while streaming** (the same technique as the 1 MiB
   document cap, never trusting `Content-Length`). Inflation is bounded by the existing
   `gunzipBounded` at 100 MiB, the host's stored-bytes bound, reused as the decompression-bomb
   bound. **Why 25 MiB.** A starter app is a config of a few kilobytes, an anonymised seed of
   hundreds of kilobytes to a few megabytes of JSON, and a `public/` of images that the
   ecoconception rule R1 keeps small (AVIF). 25 MiB is roughly ten times the largest starter
   foreseen, so a real starter never meets it. And it bounds what a link can make a laptop
   download on one click to about ten seconds on a modest connection. A bigger app is a
   `git clone`.
4. **Verify integrity.** Every entry is checked against the manifest's size and sha256 by the
   existing `verifyBundle`, and so is `configHash`. An entry the manifest does not list is refused.
   A **checksum mismatch is refused outright**. It is never a warning.
5. **Refuse what must never land on disk.** Refused, each by name, with the entry's path:
   - **path traversal**: an absolute path, a `..`, `.` or empty segment, a backslash or a NUL (the
     manifest's `ENTRY_PATH` pattern and `hasDotSegment` already hold this), and two entries that
     differ only by case, since the target may be a case-insensitive filesystem;
   - **any tar entry that is not a regular file**: a symlink, a hard link, a device or a FIFO;
   - **TypeScript**: `.ts`, `.tsx`, `.mts`, `.cts`, anywhere. D7's reason applies verbatim:
     executing a program fetched from a URL is a different product;
   - **executables**: an entry with an executable mode bit, or whose first bytes are a native
     executable (ELF, Mach-O, PE) or a `#!` interpreter line. Files are written with
     non-executable permissions whatever the archive says.

   `public/*.js` is **allowed** (founder ruling, 2026-10-25). It is static content the app serves
   to a browser, and the engine never executes it, so refusing it would break legitimate bundles
   for no gain. Every other refusal in this step stands.

6. **Verify the publisher** (the trust model below).
7. **Decode and validate the config** through the same decoder `validate` and `init --from-url`
   use. An invalid config is refused **before a single byte is written**. A manifest whose
   `engine.minVersion` is newer than the running engine is refused with "update Sovrium".
8. **Write, atomically.** The tree is unpacked into a sibling temporary directory, then renamed
   into `<dir>`. A failure leaves no half-written project behind.

**What the project looks like after an import.**

- **`project/app.json` is written as `app.yaml`** (founder decision D5).
  D3 makes YAML the desktop default because it is the format a non-technical person can read and
  an AI edits most safely, and an imported starter is exactly the project that person will hand
  to their AI. The YAML is generated from the decoded config, so it carries no comments. That is
  the honest cost of converting.

  > **Amended 2026-12-27 by [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md)**
  > (founder ruling, DEC-2173 A1.12: the layout rule applies to import and bundle too). "As
  > `app.yaml`" now means the configuration in the layout of ADR-273 D1: `app.yaml` and the files it
  > lists under `config/`, holding the same app. It is still YAML without comments, and nothing
  > outside the configuration is written because of it. A bundled file at a path the layout needs is
  > refused, by name. The other rules above are unchanged: the whole config is validated first, and
  > the whole tree lands in one rename.

- `public/**` → `public/`, `seed/**` → `seed/`, and declared assets → their declared paths.
- **`CLAUDE.md` and `PROMPT.md` travel in the bundle as `project/CLAUDE.md` and
  `project/PROMPT.md`** and land at the project root. `sovrium bundle` is extended to carry them
  when present. They fit the 0.38 entry pattern (`project/<path>`), so `formatVersion` stays 1.
  A Cloud host that receives such a bundle writes two inert markdown files into its release
  directory, which is harmless.
- **The manifest gains an optional `containsDemoData: boolean`.** It is optional by the manifest's
  own rule ("add optional fields; never rename or remove one without a `formatVersion` bump"), so
  older readers ignore it. `sovrium bundle` sets it when the bundle carries `seed/`, and the
  consent dialog shows "includes demo data" from it.
- The source is recorded as `--from-url` records it: the URL, the sha256 of the archive, and the
  publisher verdict. **It is a fork, not a link**: nothing re-fetches it later.

**Trust (founder decision D1).**

- **A distinct bundle-publisher Ed25519 key** (founder ruling, 2026-10-25). It is a key of its
  own, **separate from the release-archive key**
  ([ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) D6) that `sovrium update` trusts: a
  leaked publisher key must not be able to sign a binary, and a leaked release key must not be
  able to badge a starter. The binary embeds its **public half, current and next**, as a key list
  keyed by `keyId`, compiled in. It is also **distinct from `SOVRIUM_BUNDLE_PUBLIC_KEYS`**, which
  stays the Cloud host's trust root and is not consulted by `init`. A host operator choosing which
  fleet bundles to run and a desktop user deciding whether to trust a starter are different
  principals, and one variable must not silently answer for both.
- **The signature format is the fleet's: a detached Ed25519 signature over the exact bytes of
  `manifest.json`** (confirmed by the founder, 2026-10-25). Because a downloaded bundle is one file, the signature travels **inside** the
  archive as a root entry, `manifest.sig` (JSON: `keyId`, `algorithm: "ed25519"`, `value`),
  outside the manifest's own entry list since it signs the manifest. The manifest's reserved
  embedded `signature` field stays refused, as `signed-bundle.ts` rule 2 refuses it. One
  signature shape, one verifier (`src/domain/kernel/identity/ed25519.ts`).
- **The verdicts:**

  | What the archive carries                                   | Verdict                | Effect                                                                                              |
  | ---------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------- |
  | `manifest.sig` by an embedded key, signature valid         | **Verified publisher** | Imports. The dialog shows the badge.                                                                |
  | No `manifest.sig`                                          | **Unverified**         | Imports after a **stronger warning** in the consent dialog.                                         |
  | `manifest.sig` by a `keyId` that is not embedded           | **Unverified**         | Same as unsigned. An unknown key proves nothing, so its `keyId` is never shown as a publisher name. |
  | `manifest.sig` by an embedded key, signature invalid       | **Refused**            | Nothing is written. This is tampering, not absence.                                                 |
  | Any entry failing its sha256 or size, or an unlisted entry | **Refused**            | Nothing is written.                                                                                 |

  An unverified bundle still passes every other rule in the pipeline. The signature answers "who
  published this", never "is this safe to unpack". Safety comes from the pipeline, for every
  bundle.

- **Rotation.** The embedded set ships the **current key and the next key** from the first
  release. Rotating means: start signing with the next key, then, in a later release, remove the
  old one and embed a new next key. Bundles signed with the old key read as **Unverified**, never
  as Refused, once a binary no longer embeds it. They still import, so a rotation degrades a
  badge and breaks no link. A retired key is removed in the next release, and the shell's updater
  (D8) carries that removal to installed copies.
- **Custody** follows D8's model: the private half lives in the CI secrets of the
  **pipeline that publishes starters**, outside this repository (founder ruling,
  2026-10-25), plus an offline copy the founder holds. No pipeline in this repository holds it.

**First run: `--with-demo-data`.**

- `init --from-bundle … --with-demo-data` runs `admin create` and `seed` against the project's
  data directory, as child processes, which is the shape `prepareData` in `src/cli/commands/dev.ts`
  already uses. That logic is factored out and shared, not copied. The data directory is the one
  the shell sets per project (`SOVRIUM_DATA_DIR`, D3).
- Unlike `sovrium dev`, which creates a predictable development admin, the imported project's
  admin has the **fixed email `admin@localhost.sovrium`** and a **random password** (founder
  ruling, 2026-10-25). The password is printed **once**, as JSON on stdout. The shell shows it
  once and stores it nowhere, and the engine stores only the hash in the database.
- **Recovery is `sovrium admin reset-password <email>`, which ships with `--with-demo-data`**
  (founder ruling, 2026-10-25: in this programme's Phase 1). It runs against the project's data
  directory like `admin create`, sets a new random password printed once in the same way, and is
  reachable from the shell; it is specified by `product-specs-architect`. It is needed because
  the CLI's only admin verb today, `sovrium admin create`, is idempotent: for an email that
  already has an account it changes nothing, so it cannot reset a lost password, and the desktop
  shell has no reset control. **Until the verb ships**, the stated fallback for a lost demo
  password is to re-import into a new directory.
- **It is never re-run.** It is a flag of `init`, and the shell's "open project" path never passes
  it. The engine also refuses `--with-demo-data` when the data directory already holds a database,
  so the guarantee does not rest on the caller alone.
- A bundle with no `seed/` and the flag set creates the admin only, and says so.

> **Note (2026-12-27): the desktop app no longer passes the flag.** An app opened from a link opens
> empty, even when its sender put samples in the package: the founder's ruling, recorded in
> DEC-2182 amendment A1. The shell runs the same `init --from-bundle`, pinned by `--expect-sha256`,
> without `--with-demo-data`, so no demo admin is made and it has no password to show: the owner
> makes their account on the app's own page, as after every other start. The samples stay in the
> project's `seed/`, and nothing in the desktop app loads them. The engine's half above is
> unchanged: the flag, its printed password and `sovrium admin reset-password` remain for whoever
> types the command.

**The deep-link flow: one dialog, after fetching** (founder ruling, 2026-10-25, replacing the
two-dialog flow first drafted). The badge must be shown before the user agrees, and the shell
never fetches, so the engine fetches first:

1. **On click**, after the shell's shape checks (https only, length bound), the shell runs
   `sovrium init --from-bundle <url> --inspect --json`. The engine runs pipeline steps 1–7 into a
   temporary location it owns: the fetch goes through the five-hop guard with its per-hop https
   and SSRF re-check, the 25 MiB streaming cap applies, and the manifest is verified. **Nothing is
   written to any project.** It reports the host, the verdict, the app name, the size and
   `containsDemoData`.
2. **One dialog** shows the host, the **verified / unverified** verdict (with the stronger warning
   when unverified), the app name, the size and "includes demo data". A Refused verdict shows the
   refusal instead and offers no import.
3. **On confirmation**, the import runs from that temporary file with `--expect-sha256` pinned to
   what was inspected, so the bytes approved are the bytes written. The archive is not fetched a
   second time.
4. **On decline**, the temporary file is deleted.

**The trade-off, stated honestly.** Before this ruling a link alone caused nothing until the user
consented. Now **a link alone causes one outbound request and a bounded temporary download** (at
most 25 MiB, never unpacked into a project), and **the host learns that the link was opened**,
whether or not the user goes on to import. That is accepted because a dialog that can show the
verdict is worth more than one that can only show a hostname. It narrows the rule
`desktop/src-tauri/src/deeplink.rs` states, "a link never runs anything", to **"a link never writes
a project or runs code without consent"** for this intent; `deeplink.rs`'s module comment is
updated with the intent, and D7's pointer above says the same. `NewFromUrl` is unchanged.

> **Note (2026-10-30): the address road now takes the same route.** `NewFromUrl` was unchanged
> when A1 was ratified; it no longer is. A `sovrium://` link carrying an ADDRESS (a single config
> document, D7's `--from-url`) now also reaches the one consent dialog only after the engine has
> inspected it: the shell runs `sovrium init --from-url <url> --inspect --json`, which fetches the
> document through the same guards and writes nothing, and on confirmation the fork re-fetches it
> with `--expect-sha256` pinned to the hash the dialog showed, so different bytes are refused rather
> than written. An address shows no publisher verdict, since a single document carries no
> signature. On both roads the dialog also says when the project contains code (an automation step
> that runs TypeScript) and names each such step, and an inspection that does not say whether it
> does is refused. This narrows nothing A1 authorises; it extends A1's "inspect, then one consent,
> then write the bytes approved" to the address road.

> **Note (2026-12-27): the dialog no longer names the samples.** Since the app opens empty
> (DEC-2182 A1, the note under "First run"), "includes demo data" is gone from the dialog of step 2.
> The manifest keeps `containsDemoData` and `--inspect` still reports it; the shell carries it in
> its native view and shows nothing of it.

The dialog's copy is `product-surface-pilot`'s.

**Why A1 does not breach "no config mutation over HTTP"**
([ADR-022](./022-admin-dashboard-operational-data-console.md) D2, its A8 and A10,
[ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) D2). That ban, as A10 restates it, is
that _no app accepts a mutation of its OWN configuration over its OWN HTTP surface_. An import is
none of that:

- It is an **outbound** fetch made by the user's own CLI process, on the user's consent. No
  engine HTTP route is added, and no running instance receives anything.
- It **creates a new project, once**, in an empty directory. It cannot target an existing
  project, because a non-empty `<dir>` is refused.
- Nothing re-fetches it. It is a fork, as D7 already rules for `--from-url`, so it is not a
  channel through which an app's configuration can later be changed.

It is equally not a config editor: it offers no field, form or picker, and once imported the
project is edited the way D2 says every project is, through the file.

### A2 (2026-10-25) — the shell may write the AI client's MCP configuration, once per consent (amends D2; reads D6)

**Status: Accepted (founder, 2026-10-25).**

> **Ratified 2026-10-25 by the founder.** A2 is in force: the shell may write
> `claude_desktop_config.json` under the conditions enumerated below.

> **Generalised 2026-12-15 by [ADR-092](./092-desktop-ai-chat-editor.md).** "Use your own AI tool
> instead" stays beside the built-in chat editor, and the one-click connect below may write the
> Sovrium entry into the MCP configuration of **other AI clients** too (each client's own config
> file), under rules 1 to 9 below: explicit consent per write, the exact entry shown, no credential
> in the entry, a backup of the file before the write, and a merge that touches one key, parsed in
> that client's own format (JSON or TOML). A client is added by naming its file and format in the
> shell, never by widening these rules.

> **Answered 2026-12-16 by DEC-1882 (the founder's ruling 7, settled as point 3); recorded 2026-12-17 as
> [A4](#a4-2026-12-17--one-ai-client-entry-serves-all-the-persons-apps-amends-a2-rules-6-7-and-8).**
> One entry serves all the person's apps, so rule 6 below is replaced, and rules 7 and 8 follow it.
> A4 is in force only once `sovrium mcp` can serve more than one app; until then rule 6 stands as
> written, as the interim shape A4 names.

**What it amends.** D2 says "Connect your AI" "reveals a folder and copies a configuration
snippet". With A2 it reads: "Connect your AI" copies a configuration snippet, **or, on the
user's explicit consent, writes the Sovrium entry into Claude Desktop's MCP configuration file.**
Everything else in D2 stands. In particular, Sovrium still handles no AI keys: the entry it writes
names a command, its arguments and at most one Sovrium variable, and never a credential.

**Why** (founder decision D3). Copying a JSON snippet into a hidden file under
`~/Library/Application Support` is precisely the "connecting an external MCP client is a
technical step" hurdle ADR-020 recorded. A write the user approves removes it without moving any
boundary: the file is the user's, on the user's machine, written by a program the user runs.

**The rules.**

1. **Explicit consent, every time.** Every write, whether a first connection, an update or a
   change of the "Let my AI edit" toggle, opens a dialog. It shows the file path, the exact entry
   that will be added or replaced, whether `MCP_CONFIG_WRITE` is in it, and the backup path. There
   is no "don't ask again".
2. **A timestamped backup first**, written beside the original as
   `claude_desktop_config.json.sovrium-backup-<UTC timestamp>`, with the original's permissions.
   If the backup cannot be written, nothing is written. **The last five backups per file are
   kept** (founder ruling, 2026-10-25); after a successful write, older
   `.sovrium-backup-*` files of that config file are deleted, and nothing else is.
3. **A merge that touches one key.** The file is parsed and the top level must be an object.
   `mcpServers` is created if absent and refused if present but not an object. Only
   `mcpServers["sovrium-<project>"]` is added or replaced. Every other server and every other
   top-level key is carried over unchanged in value and order. Formatting (indentation, key
   spacing) may change on re-serialisation, and the dialog says so. The write is atomic
   (temporary file, then rename). The file is re-read immediately before writing, and the dialog
   is restarted if it changed after consent was given.
4. **Unparseable means refused, with the fallback.** A file that is not strict JSON (a syntax
   error, comments, trailing commas) is never "repaired". The shell refuses, says why, and offers
   the copy-snippet path D2 always had. A missing file is created, with the user's consent, as
   `{ "mcpServers": { … } }`.
5. **Other servers' entries are read only to be preserved.** That file commonly holds other MCP
   servers' tokens in their `env`. The shell parses it in memory, never logs it, never shows any
   entry but its own, never transmits it, and keeps the backup at the original's permissions.
6. **The entry name is `sovrium-<project>`**, where `<project>` is the project's slug. It is
   recorded on the project's settings record, so a later write updates the same entry, and a
   slug collision between two projects is resolved by a numeric suffix at first write. This
   replaces today's single `"sovrium"` key in `mcp_snippet`
   (`desktop/src-tauri/src/commands.rs`). The copy-snippet fallback and the `claude mcp add` line
   use the same name, so a user with two projects can connect both.
7. **`MCP_CONFIG_WRITE` follows the toggle.** The entry carries `env: { "MCP_CONFIG_WRITE": "1" }`
   **only** when the project's "Let my AI edit" toggle is on, which is **off by default** (D6).
   Turning the toggle on or off rewrites the entry, and so asks again (rule 1). With the toggle
   off, the AI gets the read tools only.
8. **Removal is the same operation in reverse.** It is offered when a project is removed, never
   performed automatically, and takes the same consent and backup.
9. **The user is told to restart Claude Desktop**, which reads the file at launch.

**Per-OS paths.**

| OS      | Path                                                                                                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS   | `~/Library/Application Support/Claude/claude_desktop_config.json`                                                                                                                                           |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json`                                                                                                                                                               |
| Linux   | Claude Desktop has no official Linux build. The write is offered only when `~/.config/Claude/` exists (community builds use it; founder ruling, 2026-10-25). Otherwise only the copy-snippet path is shown. |

The paths are Anthropic's, not Sovrium's, and can move. A path that no longer matches simply
falls back to the snippet. It is never a reason to search the disk.

**HTTP-only clients are unsupported locally** (founder decision D2). ChatGPT's connectors, and
any client that can only reach a **remote HTTPS** MCP server, cannot connect to the desktop
project. That is a consequence of D6, not a gap waiting to be filled. The config write tools are
stdio-only and refused at parse time on HTTP. A local instance is not reachable from a vendor's
cloud without a tunnel, and Sovrium ships none. Making it work would mean either the HTTP config
write transport that Alternative 7 refuses, or Sovrium operating a relay into users' laptops.
**Hosted, HTTP-reachable config editing is Sovrium Cloud's offering**
([ADR-020](./020-monetization-free-selfhost-paid-hosting.md)), and the docs say so rather than
leaving the question open.

**Why A2 stays inside D2.** The shell writes a file belonging to the user's AI client, on that
user's machine, with that user's approval, and the file carries no credential. It does not
proxy, store or see AI traffic. It adds no editor and no HTTP surface, and the editing it enables
still reaches the config only through D6's stdio tools and the file.

### A3 (2026-10-29) — the engine's JIT entitlement is measured, not recommended (records a fact under D8)

**Status: Recorded; its open item DECIDED by the founder on 2026-10-30 (below).** A3 replaced a
borrowed justification with a measured one, and left one question open, which the founder has
since settled: the four unmeasured keys are dropped.

**What it corrects.** The macOS engine sidecar is signed with
`desktop/src-tauri/entitlements.plist` (five hardened-runtime exceptions), and a signed build is
refused by `desktop/tauri-cli.ts` when the staged engine lacks `com.apple.security.cs.allow-jit`.
Until this amendment the only justification anywhere was Bun's recommendation for standalone
executables, restated as a fact in the plist, the wrapper, both macOS build workflows,
`stage-desktop-sidecar.ts`, `smoke-desktop-app.ts`, `smoke.rs` and the release-script doc: "without
`allow-jit` the kernel kills the sidecar at launch". Measured, that is false.

**Measured 2026-10-29**, on macOS 27.0.1 (build 26A434), Apple Silicon, with the 0.45.0 engine
(Bun 1.4.4). Each variant is the same binary re-signed ad hoc with the hardened runtime
(`codesign --options runtime`, flags `adhoc,runtime`), run three ways: launched (`--version`),
booted as a server answering `/api/health`, and through a full app bundle built with
`tauri build --bundles app`, whose sidecar was re-signed per variant and checked with
`scripts/build/smoke-desktop-app.ts --exe`. The JIT was observed by running one CPU-bound script
through the signed engine itself (`BUN_BE_BUN=1 <engine> bench.js`, a 3×10⁸-iteration integer
loop):

| Engine entitlements                  | Launch | Serves | App smoke | CPU-bound script |
| ------------------------------------ | ------ | ------ | --------- | ---------------- |
| the five shipped keys                | yes    | yes    | pass      | 1.05–1.5 s       |
| none at all                          | yes    | yes    | pass      | 7.1–8.4 s        |
| `allow-jit` alone                    | yes    | yes    | pass      | 1.06–1.3 s       |
| the four others, without `allow-jit` | yes    | yes    | —         | 1.06–1.5 s       |

So, on that machine: **nothing kills the engine without its entitlements.** JavaScriptCore falls
back to running without its JIT, and everything is about seven times slower. `allow-jit` alone
restores the full speed; `allow-unsigned-executable-memory` alone does too, by the older route.

**What stands.** `allow-jit` stays, with its reason corrected: an engine that is seven times slower
is a defect a user cannot diagnose, and the desktop smoke test cannot see it either (it passes
either way), which is why the wrapper's refusal and the workflows' entitlement assertion stay
too. Their messages now say "JIT off", not "killed at launch".

**Decided 2026-10-30 (founder): `desktop/src-tauri/entitlements.plist` holds
`com.apple.security.cs.allow-jit` alone.** An entitlement with no measured use is a cost with no
benefit.

What enforces the set:

- `desktop/tauri-cli.ts` refuses a signed build (`APPLE_SIGNING_IDENTITY` set, `-` included)
  unless the staged engine carries EXACTLY `allow-jit`: a missing key and an extra key are both
  refused, so a signature made from an older copy of the plist cannot bring a dropped key back.
- `release.yml` (`build-desktop`) and `desktop-build.yml` assert the same exact set on the built
  bundle's engine, beside the existing check that the shell carries none of the engine's keys.

Measured on the change, 2026-10-30, macOS 27.0.1 (26A434), Apple Silicon, with the 0.45.0 engine
staged by `stage-desktop-sidecar.ts --from`, signed ad hoc with the hardened runtime
(`flags=0x10002(adhoc,runtime)`) and `allow-jit` alone, bundled with
`tauri build --bundles app`: `smoke-desktop-app.ts --exe` passed (served `/api/health`, stopped
cleanly), and the bundled engine ran a CPU-bound loop at full speed, consistent with the JIT on.

**With a Developer ID certificate**, the protocol is: sign the staged engine
with this one-key file (`--options runtime --timestamp`, release identity), build, notarize and
staple as `release.yml` does, then run `smoke-desktop-app.ts --exe` and the CPU-bound script above
through the stapled bundle on Apple Silicon and on Intel, and record the result here. A failure
there is answered by restoring the ONE key it proves necessary, in an amendment, never the set.

**Re-measure** on a Bun upgrade (a JavaScriptCore change can move this) and on a major macOS
release, by the same protocol, and update the table.

### A4 (2026-12-17) — one AI-client entry serves all the person's apps (amends A2 rules 6, 7 and 8)

**Status: Accepted ([DEC-1882](../../user-stories/decisions.md): the founder's ruling 7 of
2026-12-16, and its point 3, settled on that ruling by the product owner on the founder's
delegation; recorded by the toolchain owner); in force once its precondition below holds.**

**What it amends.** A2 rule 6 names one entry per project, `sovrium-<project>`. The founder ruled on
2026-12-16 that the AI choice is the same for all the person's apps, and the product owner settled the
client entry on that ruling:
choice. Connecting once must serve every app in "Your apps", and making a new app must not write
into the person's tool again. A2's other rules (1 to 5, 9, the paths, HTTP-only clients) stand
unchanged, and so does the reason A2 sits inside D2.

**The rules, replacing A2's 6 to 8.**

6. **One entry per AI client, named `sovrium`.** A connect writes `mcpServers["sovrium"]` (or the
   client's equivalent key in its own format, ADR-092) and nothing else. That one entry reaches
   every app in "Your apps" over the local stdio channel; when a request names no app, the AI asks
   which, listing them by name, and changes nothing before the answer. The copy-snippet fallback
   and the `claude mcp add` line use the same name. A `sovrium-<project>` entry the shell wrote
   under A2 is replaced by the one entry at the next connect, with the same consent (rule 1): the
   dialog shows the old entries it removes and the one it adds, and touches no key the shell did not
   write.
7. **Once per consent, never per app.** Connecting writes the entry once, after the rule 1 dialog.
   Making, opening, importing or removing an app writes nothing into the person's tool: the entry
   finds the apps, it does not list them. **The entry always carries
   `env: { "MCP_CONFIG_WRITE": "1" }`**, and Sovrium has no "Let my AI edit" toggle: a connected
   tool always gets the edit operations, as the built-in chat does (DEC-1895 point 7, the product
   owner's answer to the question this rule first left open). The rule 1 dialog says so: it names
   every app the entry reaches and says the tool will be able to change them. A2 rule 1's "a change
   of the 'Let my AI edit' toggle" therefore no longer arises under A4. The engine's opt-in is
   unchanged and still off by default: `MCP_CONFIG_WRITE` is an environment variable a config
   cannot set, and an entry written by hand without it lists the apps and changes nothing. What a
   connected tool can write is the typed edit operations only, never the whole-file tools (D6),
   which the several-apps form does not serve (DEC-1895 point 4).
8. **Removal is "Disconnect" in Settings**, the same operation in reverse with the same consent
   and backup, offered for the tool and never performed automatically. Removing an app removes
   nothing from the tool's settings.

**Precondition, and why A4 is not in force today.** Measured 2026-12-17: `sovrium mcp`
serves exactly **one** project per process. It accepts one `--project <dir>` (else
`SOVRIUM_PROJECT_DIR`, else the working directory), confines every read and write to that one
directory (the path jail, `src/cli/commands/mcp.ts` and `mcp-config-write.ts`), and names its tools
after that one app (`<app>_config_read`, `<app>_config_write_file`). It has no flag for several
projects, no way to find the apps in "Your apps", and no tool that lists apps or takes one as an
argument. One entry for several apps is therefore **not possible with what the verb accepts
today**. It needs the verb to serve the person's apps from one process, with a jail per app and an
app named on every write; that is engine work under ADR-092's typed operations, built by the
implementer, never a change of this amendment. The product owner has specified it (DEC-1895,
2026-12-17): the entry is `sovrium mcp --apps <apps.json>`, a list of "Your apps" the desktop app
keeps and the engine only reads, served as `sovrium_apps` plus one `sovrium_<operation>` tool per
operation taking an optional `app`, each call confined to its one app's folder; the story is
`US-CLI-COMMANDS-MCP-SEVERAL-APPS`, and the desktop criteria that wait on it are
`connect-ai-client.md`'s second to fifth (its "Waits on" list names the spec of each). The shell's `claude_desktop.rs` follows when the verb ships it.

**Until then**, A2 rule 6 stands as the interim shape: one `sovrium-<project>` entry per app, each
written once per consent. No other shape is written in the meantime (no entry pointing at a parent
folder of several apps, which the jail would serve as one project).

**What does not move.** The channel stays local and stdio-only (D6, ADR-041); no entry carries a
credential; the AI still reaches each app's config only through D6's tools and the file.

### A5 (2026-12-08) — the engine may check for a new release and published advisories (amends D8)

**Status: Accepted (founder ruling, 2026-12-08).** It amends D8's sentence "the engine binary run
outside the shell checks nothing, and a server deployment is untouched", and the D2 prohibition
that points to it. D8's three bounds on the shell's updater stand as written.

**Why.** An operator needs a reliable way to learn that a newer Sovrium exists, and that a published
security advisory covers the version they run: a fix that nobody installs protects nobody. The
founder ruled that a check bounded as below is compatible with the brand's "no phone-home" line,
because it sends nothing about the install and anyone can switch it off.

The check is the background release lookup of `sovrium start` (`checkForUpdatesInBackground`,
`src/cli/commands/update.ts`) for binary, Homebrew and Scoop installs; a run from source classifies as
`binary`.

**What is authorised.** The engine, run by any install method that serves an app (the binary,
Homebrew, Scoop, Docker, and production deployments), may check **at most once a day** for:

1. the latest release of `sovrium/sovrium`, and
2. the security advisories **published** on `sovrium/sovrium`,

and compute from both one **release status** for the operator: up to date, update available, or
security update. A **security update** status is raised only by a **published** advisory whose
vulnerable range covers the running version. A draft, a private or a withdrawn advisory never
raises it, because publishing is the act that makes an advisory something to tell people about. A
check that fails reports the status as unknown, never as "up to date".

**The bounds, each a condition of the authorisation:**

- **No identity.** The request is a plain HTTPS `GET` to GitHub's releases and published-advisories
  endpoints for `sovrium/sovrium`. It carries no instance id, no app name, no running version, no
  configuration content and no telemetry; the running version is compared locally. A GitHub token
  is sent only when the operator has already set `GH_TOKEN` or `GITHUB_TOKEN` for their own
  reasons, to lift the anonymous rate limit. The request cannot hide the caller's IP address from
  GitHub, and the documentation of the check must say so.
- **Mirrorable.** `SOVRIUM_UPDATE_API_HOST` and `SOVRIUM_UPDATE_DOWNLOAD_HOST`, which already exist
  for `sovrium update`, point both lookups at a mirror.
- **An off switch.** `SOVRIUM_UPDATE_CHECK=off` turns it off, and `SOVRIUM_DISABLE_NETWORK=1`
  implies off. An env var, never a schema key: this is operator tuning (CLAUDE.md, Config Surface).
- **Never on the request path, never in the way.** The check runs in the background. No request a
  user makes triggers it, boot does not wait for it, and its failure changes nothing but the status.
  An air-gapped install works exactly as before: the lookup fails, the status reads unknown.
- **Shown to the operator only.** The status reaches the person running the instance (the
  start-up log, `sovrium update`, the admin-tier console). The end users of a generated app,
  members and viewers never see it. It carries no upsell.
- **It tells; it never installs.** There is no automatic upgrade and no upgrade button. Upgrading
  stays the operator's act, through their install method.

**On by default.** The check is **on** on every install method above, servers included. The
founder chose the default deliberately: an off-by-default security notice reaches nobody, and the
people who most need it are those who never read release notes. An operator who does not want it
sets one variable.

**The switch has three values** (product owner ruling, 2026-12-08). `SOVRIUM_UPDATE_CHECK=off`
turns the background check off; `on` forces it, even on a development build; `auto`, the default
when unset, means on for a release build and off for a development build (a `-dev` build stamp),
since comparing an unreleased build against the latest tag answers nothing. `SOVRIUM_DISABLE_NETWORK=1`
beats every value. The switch governs the **background** check only: an explicit
`sovrium update --check` is an operator asking, and it runs whatever the switch says.

> **Amended 2026-12-22 by [A6](#a6-2026-12-22--the-desktop-shell-may-ask-its-bundled-engine-for-the-release-status-amends-a5-and-d8).** The shell may ask its bundled engine for the release status
> with a one-shot command. The engines that serve the person's apps stay excluded, as written below.

**What stays out.** The engine the desktop app bundles as its sidecar is excluded: the shell has its
own updater (D8) and its own toggle, and the desktop app does not get a second checker. Since
[ADR-092 A1](./092-desktop-ai-chat-editor.md#a1-2026-12-16--the-shells-final-shape) the shell runs
one sidecar per open app: every one of them is excluded the same way (`SOVRIUM_INSTALL_METHOD=desktop`),
and "Check for updates" in the shell's settings stays the shell's updater. The check runs only when
the engine starts serving an app (`sovrium start`), so the builder process ADR-092 D8 spawns, and
every other verb, ask nothing. Sovrium Cloud, which upgrades its own instances, is expected to set
`SOVRIUM_UPDATE_CHECK=off` there.

**What this does not record.** A5 authorises the check; it does not say that it ships. On the day
A5 was accepted the engine read neither `SOVRIUM_UPDATE_CHECK` nor the advisories endpoint, and the
existing start-up lookup knew a version number and nothing else. The release status, its levels,
the daily schedule and its surfaces land in later changes, and a surface not listed above (any new
channel the status is shown on, any new field the request carries) takes its own amendment.

**The E2E harness keeps it off.** Every test server would otherwise call GitHub at boot, so the
harness sets `SOVRIUM_UPDATE_CHECK=off` by default (`playwright.config.ts`,
`specs/fixtures/test-constants.ts`); the specs of this feature turn it back on through their own
`env`, against a fake release host.

### A6 (2026-12-22) — the desktop shell may ask its bundled engine for the release status (amends A5 and D8)

**Status: Accepted (founder ruling, 2026-12-22, accepting the product owner's recommendations in
full).** It amends A5's "What stays out", which kept the desktop app away from the engine's release
check, and D8's third bound, under which the shell asks for the latest version and nothing else.
Everything else in D8 and A5 stands.

**Why.** The shell's updater knows that a newer version exists. It cannot say that the version in use
has a published vulnerability, which is the one reason to update today rather than some day. The
engine the app already carries can say it, and the people A5 left out are those least likely to read
an advisory page.

**What is authorised.** The shell may run its bundled engine as a one-shot command,
`sovrium update --check --json --latest <version>`, and read the release status from it. This adds
**one** anonymous read, of the advisories GitHub publishes for `sovrium/sovrium`, to the read of
`sovrium.com/desktop/latest.json` the updater already makes. The advisories read is one request for up
to 100 published advisories, then one more for each further hundred, ten pages at most, and a list
that cannot be read to its end counts as not read. The advisories are read only when the updater
offers a newer version or the person asks. When nothing newer is on offer, an automatic
check does not read them; when `latest.json` could not be read, it does not either, and it says
nothing. It is one check for the application, whatever the number of apps open: the engines that
serve the person's apps still check nothing on their own (`SOVRIUM_INSTALL_METHOD=desktop`), and the
updater stays the only thing that installs.

**The bounds, each a condition of the authorisation:**

- **One switch.** `checkUpdates`, the existing "Check for updates" setting, governs both requests.
  Off means that neither is made, not that one is made and its answer dropped.
- **No identity.** The shell removes `GH_TOKEN` and `GITHUB_TOKEN` from the environment of that
  check. The engine sends either one to GitHub when it is set, and a command the shell starts
  inherits the person's whole environment unless told otherwise. A server operator who sets a token
  chose to (A5); a person whose shell profile holds one for other work did not.
- **A security message needs a fix the person can install.** It is shown only when the shell's own
  updater offers a version that contains the fix. Otherwise the app would announce a fix it cannot
  install. A check the person asks for is different: it says plainly that the fix is not on offer yet.
- **It interrupts for high and critical only.** A high or critical advisory with an installable fix
  may interrupt. Medium and low read as an ordinary update, and so does a missing or unfamiliar
  severity. An advisory with no fix yet interrupts nobody; a check the person asks for says plainly
  that there is no fix yet.
- **Once a day.** The automatic check runs when the app opens, if the last one is more than 24 hours
  old, then daily while the app stays open.
- **One click installs.** No update installs itself, a security update included. To be revisited at
  1.0.

**The updater key is not part of this.** It exists, and its custody is D8's. Nothing is generated for
A6, and a second key is never generated.

**What GitHub sees, and how it squares with "no phone-home".** GitHub sees the IP address a request
comes from. On a server that is the server's address; here it is the person's own connection, so the
app must say it. This is not new with A6: `sovrium.com/desktop/latest.json` redirects to the release
asset on `github.com` (measured 2026-12-22), so GitHub already sees that address at each check. The
two requests differ in where they start: the updater's at sovrium.com, a server of ours, and the
advisories read at GitHub, which no server of ours sees.
[ADR-020](./020-monetization-free-selfhost-paid-hosting.md) forbids a license check and a central
dependency, and the advisories read is neither: no feature waits on the answer, and a failed check
changes nothing in the app. ADR-020 D2's promise as amended after A5, that nothing about the app or
its users leaves unless it is configured to, holds: the read names no app, no account and no running
version, and the comparison is made on the person's computer. As with A5, what makes it compatible
with the brand is that it is disclosed, anonymous and switched off by one setting.

**The disclosure of the advisories read ships with the behaviour.** The texts that tell the person
what is contacted (the note in Settings, the manual's page on the app's settings) say that GitHub's
advisories are read in the same commit as the read itself, never before and never after.
`SECURITY.md` is re-read in that commit too. Two things in those texts are inaccurate already and
wait for nothing; their owners may correct them now: they name `latest.json` without its redirect to
GitHub, and "contacts nothing" with the setting off is too broad for a person who uses a cloud AI.

**The command the shell runs** (product owner ruling, 2026-12-22, which settles the number of reads).
`--latest <version>` means "compare with this version, do not look one up": the newest-release read
and its fallback on the download host are both skipped, which leaves the advisories as the only read.
`--json` prints one document on stdout. For each advisory the engine says whether the offered version
fixes it (`fixedByLatest`), so the shell never compares versions or reads a range. Both flags are
public and documented when they ship. Without `--latest`, `sovrium update --check` and the console
keep both reads. When this amendment was written neither flag existed: the command printed text and
an exit code, and the JSON form was engine work still to be done.

**What this does not record.** A6 authorises the check; it does not say that it ships. On the day it
was accepted the shell asked `latest.json` at each launch and on demand, and nothing else. A new
field in either request, another host, or an installation without a click takes its own amendment.

### A7 (2026-12-26) — the desktop shell may ask Sovrium Cloud for its public price (amends D8)

**Status: Accepted (founder ruling, 2026-12-26), in force from the first
release in which Sovrium Cloud can be bought.** Recorded in DEC-2119 ruling 13
(`docs/user-stories/decisions.md`). The request does not exist before that release, and nothing of it
is built in an earlier one.

**Why.** From that release the AI step offers Sovrium Cloud first and shows its price
([ADR-092 A6](./092-desktop-ai-chat-editor.md#a6-2026-12-25--sovrium-cloud-first-once-it-can-be-bought)).
The price is never written in the engine or the app, so the step has to read it. D8 excluded that:
the update check was the only request the shell made of its own, and it "asks what the latest version
is, and that is all it may ever ask".

**What is authorised.** One further request of the shell's own: when the AI step is displayed, it asks
Sovrium Cloud for its public price.

**The bounds, each a condition of the authorisation:**

- **It sends nothing about the person, the computer, the apps or the words typed.** The server still
  sees the network address the request comes from, as with any request, and the text that discloses
  the request says so.
- **Never in the way.** The step is drawn without waiting for the answer, and every other choice works
  without it.
- **No answer, no figure.** The step then says that Sovrium Cloud is paid and that the price cannot be
  read right now. It never shows a remembered or approximate figure.
- **The update-check switch governs it.** D8's "it must be **disableable** in settings" now reads for
  this request too, on the one switch the person already has. With update checks on, the shell reads the
  price when the step is displayed. With them off, the shell asks for nothing by itself: the price is
  read only when the person presses to see it, which is the person asking and not the app.
- **The shell only.** The engine asks for no price, whether the shell runs it or not, and a server
  deployment is untouched.

**What stays.** D8's three bounds on the update check, word for word: it still asks for the latest
version and nothing else, and the price never travels with it.

**The disclosure ships with the request.** What the app and its manual say about its requests changes
in the same change as the request, not before it. Since [A6](#a6-2026-12-22--the-desktop-shell-may-ask-its-bundled-engine-for-the-release-status-amends-a5-and-d8)
shipped, two texts name the two requests of the update check and say that, switched off, neither is
made: `updatesNote` (`desktop/src/copy.ts`) and the updates section of
`src/docs/get-started/desktop-app-settings.md`. Both must then name the price request as well. (The
two sentences DEC-2119 quotes, that the app switched off "contacts nothing", are gone from both.)

**What this does not record.** The address the price is read from, and which price is shown to whom
(DEC-2119 point (d)), are not decided. Point (d) has to be settled within the first bound: the request
cannot carry who or where the person is. A new field in the request, another request, or a price asked
for anywhere but the AI step takes its own amendment.

### A8 (2026-12-27) — the AI editor has no undo (amends D4, D6 and D7)

**Status: Accepted (founder ruling, 2026-12-27)**: the product ships no undo and no redo; an AI edit is
corrected by another AI edit. Recorded in DEC-2174
(`docs/user-stories/decisions.md`), which gives the ruling whole. Built the same day.

**What goes.** Nothing replaces it under another name.

- **`config_undo`**, from D6's write tier. The tier is `config_list_files`, `config_read_file` and
  `config_write_file`, beside the typed operations of [ADR-092](./092-desktop-ai-chat-editor.md) D4. An
  outside AI corrects a wrong change with another one.
- **The shell's undo**: "Undo" on a change, "Go back to before this request" on a stopped one, the
  settings item of D4, and the native commands and frames behind them.

**What stays.**

- **The snapshots of D7**, in `<dataDir>/history/`. In a terminal, `sovrium history` lists them and
  `sovrium history restore` puts one back: the configuration, never the values of the records.
- **Going back, in the desktop app's History and nowhere else.** Each change has one line, with "Go
  back to before this change". It asks every time and says how many later changes go too. It is itself
  a new change on top, which can be gone back on, and it erases nothing from History. What it puts back
  is kept before each change beside the conversation (`src/cli/commands/assist-checkpoints.ts`), apart
  from the snapshots.

**What going back does to the data.**

- Records stay, those added since included.
- **A kind of thing that holds records is never deleted by going back.** It is refused at once, with
  their number.
- **The values of a detail the app would no longer have** are counted, asked about, and deleted after
  the yes.
- **The values an agreed change had taken come back** where they can, from the copy made before it
  (ADR-092 D5). Records deleted since, and the values of a kind of thing removed whole, do not.

**What it changes elsewhere**, each by a dated note in place:
[ADR-022](./022-admin-dashboard-operational-data-console.md) A8 (bound 8 and surface 10), ADR-092
(D1's History tab and D5) and [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md) D7. D6's
other bounds are unchanged, and so is ADR-022 D2: nothing here is reachable over HTTP.

---

## Review

**Review Date**: 2027-03-22 — revisit once the desktop channel has shipped a signed release and
has real install and retention data, to confirm three things: that the BYO-AI loop works with the
AI clients people actually use, that the updater's bounds held, and that no config-editing
affordance has drifted into the shell or the binary.
