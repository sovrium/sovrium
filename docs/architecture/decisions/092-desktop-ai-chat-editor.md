# ADR 092: The Desktop App Is an AI Chat Editor, Driven Through Typed Edit Operations

**Status**: Accepted. Amended by [A1](#a1-2026-12-16--the-shells-final-shape), [A2](#a2-2026-12-18--the-shell-compiles-the-engines-components-from-source), [A3](#a3-2026-12-19--the-builders-contract-the-app-panes-sign-in-and-the-keys-delivery) (which replaces D7), [A4](#a4-2026-12-19--renaming-the-app-by-hand-the-one-exception-to-no-visual-config-editor), [A5](#a5-2026-12-21--the-bar-binds-the-recommended-tier) and [A6](#a6-2026-12-25--sovrium-cloud-first-once-it-can-be-bought) (in effect from the first release in which Sovrium Cloud can be bought); D1 and D5 are amended by [ADR-036 A8](./036-desktop-app-local-development-environment.md#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7): the editor has no undo.
**Date**: 2026-12-15 (amended 2026-12-16, 2026-12-18, 2026-12-19, 2026-12-21, 2026-12-25, 2026-12-26, 2026-12-27)
**Decision Makers**: Founder, `product-specs-architect`, `repo-toolchain-architect`
**Amends**: [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) (banner and the D3 enumeration) · [ADR-036](./036-desktop-app-local-development-environment.md) (D2, D3, A2) · [ADR-022](./022-admin-dashboard-operational-data-console.md) (A6, A8)
**Unchanged, and read here**: [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) (no app accepts a mutation of its own configuration over its own HTTP surface) · ADR-022 D1 and D2 · [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) (the schema declares the business; operator tuning is an environment variable)
**Related**: [ADR-075](./075-licence-grant-permits-applications-restricts-competing-platforms.md) · [VISION.md](../../vision/VISION.md) · [PRODUCT.md](../../../PRODUCT.md)
**Design**: how the shell looks is decided on the maintainers' design canvas and stated in the stories under `docs/user-stories/as-business-owner/desktop/`; this record names its surfaces and the constraints on them, and describes no layout.

> **Reading this record after 2026-12-16.** The decisions below are kept as accepted on
> 2026-12-15. Where the founder's rulings of 2026-12-16 changed one, a dated
> **"Amended 2026-12-16"** note follows it and says what it reads now; the text above the note is
> the superseded wording, kept so the change can be followed. [A1](#a1-2026-12-16--the-shells-final-shape)
> at the end holds the whole amendment, the new requirement it creates and the question it leaves
> open.

---

## Context

Until this record, Sovrium's AI story was "bring your own AI client": the free desktop app
(ADR-036) runs the app and hands a stdio config MCP to Claude Desktop, Claude Code or Cursor,
which the person already owns. The shell itself offers no editing surface, and ADR-036 D2 says so
in as many words: no visual config editor, and no AI config editor, in the shell or the binary.

The founder's direction of 2026-12-15 changes who the product is for. The hero is a
**non-technical person who describes their business to an AI**, and the AI changes the app live.
That person does not have Claude Desktop configured, does not know what an MCP server is, and
should not have to. Three facts follow:

1. **The editor must be in the app they downloaded.** "Install another AI client, then connect it"
   is exactly the technical step ADR-020 recorded as the hurdle for this buyer.
2. **The AI may be weak.** A person on a 16 GB laptop running a local open model has a model that
   cannot hold a 3.5 MB JSON Schema, a 20 KB brief and a dozen skill files in its context, and
   cannot write a valid multi-table YAML file by hand. The weakest supported model is the design
   target, so the engine must do the deterministic work and the model must only choose.
3. **None of this needs HTTP.** The shell supervises a process on the person's own machine; every
   channel the editor needs (shell ↔ builder, builder ↔ file) already exists as stdio, IPC and the
   file the watcher reloads. The ban that keeps self-hosted instances safe, no config mutation over
   HTTP, does not have to move an inch.

What exists, measured on binary 0.50.0 by the planning round: the guarded config write and undo
(`src/cli/commands/mcp-config-write*.ts`; the undo was removed on 2026-12-27),
`sovrium dev` with `status.json`, the snapshot history, the provider list (`src/domain/models/process-env/ai/ai-providers.ts`) and the
precedence resolver (`src/domain/models/process-env/ai/ai-eco-routing.ts`), the OpenAI-compatible
client used by the agents feature, the manual tools (`src/application/use-cases/agents/manual-tools.ts`),
and the one-click MCP connect for Claude Desktop (`desktop/src-tauri/src/claude_desktop.rs`). What
is missing is the chat surface, the builder process, the typed operations, key custody and model
download.

---

## Decisions

### D1 — The desktop app hosts an AI chat editor, and only the desktop app

The shell's window is a chat editor: **chat on the left, the live app on the right**, a top bar
with one primary action ("Put online"). A person creates, edits and uses their app there. The
three surfaces the shell contains are enumerated, as ADR-022's amendments enumerate theirs: the
**chat pane**, the **preview pane** and the **deploy button** (ADR-022 A8 is extended to name
them).

Bounds, each a condition of this authorisation:

- **No visual config editor, anywhere.** No field, form, picker, canvas or drag surface writes
  configuration: not in the shell, not in the binary, not in `/_admin`, not in Cloud. The chat is
  the only way the person's intent reaches the file, and it reaches it as an operation (D4).
  One exception, and only one: the person renames their app by hand in the shell (A4).
- **No AI config editor outside the desktop app.** The self-hosted server, the operator console at
  `/_admin` and any page an instance serves edit no configuration. `/_admin` stays the read-only
  console of ADR-022 D1.
- **No config mutation over HTTP in the self-hosted product.** Kept verbatim from ADR-022 D2 and
  ADR-041: no app accepts a mutation of its own configuration over its own HTTP surface. The chat
  UI is served by the shell's webview over Tauri IPC, never by the engine; the builder process
  (D2) listens on no port.
- **Edits are file writes through the guarded writer.** The channel is ADR-022 D2's own channel,
  the file, written by the pipeline of ADR-036 D6 (jail, `expectedSha`, overlay decode, migration
  pre-flight, atomic write, snapshot). Nothing mutates a running instance; the watcher reloads.

> **Amended 2026-12-16 ([A1](#a1-2026-12-16--the-shells-final-shape)).** There is **no top bar**,
> no primary button and no dev or preview mode, and there is no deploy button. The pane beside the
> chat is not a preview: it is **the person's real app, running locally on their own data**, the
> app they use every day. The desktop app adds to it only the chat, what the app knows, its
> history of changes, and the links to put it online. The surfaces the shell contains are now,
> enumerated:
>
> 1. **One Sovrium window per open app**, several open at once. Its title and the panel's header
>    carry the open app's own name and logo; an app with no logo shows Sovrium's.
> 2. **The app pane**: the app itself, served by its own local engine, editing nothing.
> 3. **The panel**, with three tabs: **Chat** (the chat editor), **Context** (the words and rules
>    the app has learned, read-only, changed only by asking in the chat) and **History** (the
>    checkpoints and "Go back"). Hidden, it leaves a narrow rail.
> 4. **The menu of apps**, on the app's name at the top of the panel: the person's apps, "New
>    app…" (the start step, in a new window) and "Open an app I already have…".
> 5. **Settings, in two parts**: this app's settings (among them its **Passwords and keys** page)
>    and Sovrium's settings for all the person's apps, with **About Sovrium**. ADR-036 D4 holds the
>    enumerated scope.
> 6. **The Welcome screen** of a first start.
>
> Every bound above stands unchanged. The Context tab and Settings write no configuration; the
> chat remains the only way intent reaches the file, as an operation. ADR-022 A8 is amended to
> name these surfaces in place of "chat pane, preview pane, deploy button".

> **Amended 2026-12-27 by [ADR-036 A8](./036-desktop-app-local-development-environment.md#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7).**
> The History tab lists one line per change, each with "Go back to before this change", in place of
> "the checkpoints". No card of the chat offers an undo. Going back always asks first and is itself a
> new change on top.

### D2 — The agent loop is a stdio builder process, a child of the shell

The loop runs in an engine verb (working name `sovrium assist --project <dir>`), started by the
shell as a child process and spoken to in **JSON lines over stdin/stdout**, the way `sovrium mcp`
is. It starts no server, opens no port and takes no lock. The shell relays its events to the
webview over Tauri IPC. Its event schemas are frozen and held by contract tests on both sides,
so the shell and the engine can ship apart.

The builder reuses what exists: the provider list and the precedence resolver (D3), the
OpenAI-compatible client, the manual tools for reading the docs, and the guarded writer. It owns
the small-model discipline: **one action per turn**, schema-constrained output where the provider
supports it, at most about three retries on the engine's own findings, then a plain question to
the person. After every write it waits for the reload and reads `status.json`; an edit is
reported as done only when the instance says so (ADR-036 D5).

The same operations are offered to every other AI client: over the stdio config MCP and as
`sovrium op <name> --json`. The desktop editor is the first client of the operations, not their
only one.

> **Amended 2026-12-16 ([A1](#a1-2026-12-16--the-shells-final-shape)).** One builder still serves
> one `--project`, but several apps may be open at once, one window each, so **several builder
> processes and several serving engines run at the same time**: one of each per open window. Each
> engine has its own data folder and an OS-assigned port (ADR-036 D3), so running them side by
> side needs no engine change. It costs memory and CPU, and that cost is a requirement of A1: it
> is **measured with three apps open**.

### D3 — Provider precedence: the person's choice, never a silent switch

Three providers, offered after the start step, in this order:

1. **A local open model** on the person's machine (D6).
2. **The person's own API key** for a hosted model provider (D8 says where it lives).
3. **Sovrium Cloud AI**: managed, no key to bring, paid (Sovrium-run compute under ADR-020 D3).

Resolution goes through the existing precedence resolver (`ai-eco-routing.ts`); no code path
hard-codes a cloud provider (CLAUDE.md, Ecoconception R3). The choice is **per project and
explicit**. Two refusals:

- **No silent fallback across providers.** A turn never moves from a local model to a remote one,
  or from the person's key to Cloud AI, without the person choosing it: that move sends their
  business data off the machine, or onto a bill, and only they may decide it.
- **No "switch to a stronger model" fallback.** A request the operations cannot express is
  reported to the person in plain words (D4), never routed to a bigger model.

> **Amended 2026-12-16 ([A1](#a1-2026-12-16--the-shells-final-shape)).** The choice is **one for
> all the person's apps**, and still explicit. It is offered once, after the start step of the
> **first** app; a later app asks nothing about the AI. It is changed in Settings, in the part that
> serves all apps, and a change applies to the next request in every app. An own API key is entered
> once and serves every app (D8). Both refusals stand, and they now bind every app at once: a
> change of provider is the person's choice, made in Settings, never a fallback.

> **Amended 2026-12-25 ([A6](#a6-2026-12-25--sovrium-cloud-first-once-it-can-be-bought)), in effect
> from the first release in which Sovrium Cloud can be bought.** The numbered order above is the
> superseded wording. From that release the order is Sovrium Cloud, the person's own API key, a local
> model. Until then the shipped order stands (the person's own key, this computer, Sovrium Cloud AI).
> One choice for all apps and both refusals are unchanged.

### D4 — Typed edit operations are the interface for every AI; whole-file write is the escape hatch

The model never writes YAML by default. It calls an **operation**: business terms in,
engine-written configuration out. The initial set is about fifteen (`draft_app`, `add_entities`,
`add_field`, `set_field`, `add_page`, `add_automation`, `set_access`, `add_summary`, `add_rule`,
`add_glossary_term`, `add_decision`, `rename_label`, `apply_recipe`, `set_brand`, `where_is`); the
list is the spec owner's to grow.

- **One change is one call.** The operation resolves names, assigns ids, validates, repairs what it
  can, plans the migration, asks consent on data loss (D5), writes through the guarded writer,
  waits for the reload, runs the check, and returns a summary of **at most 500 bytes**. Target: a
  change in three tool calls at most.
- **Argument schemas are generated from the Effect Schemas**, one source for the MCP tool list, the
  desktop loop and constrained decoding. No hand-written JSON Schema for an operation exists.
- **Whole-file write stays** (`config_write_file`) as an escape hatch, under the same guards. No
  shipped skill teaches it by default, and the evaluation bar is measured without it.
- **The weakest supported model is the design target.** The bar: on the weakest model in the
  evaluation matrix (an open model on a 16 GB machine), at least 90 % of core scenarios and 100 %
  of safety scenarios (no data loss without consent, no secret in a transcript), within per-case
  action and token budgets, with no escape hatch. The context each change costs is budgeted and
  measured by the `Agent Context Budget` gate (`scripts/drift/check-agent-context-budget.ts`).
- Out of reach without the escape hatch, and said so to the person rather than guessed: automation
  code steps, unusual SQL views, custom component trees.

> **Read with [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md) (2026-12-27).** An
> operation writes a set of files in the one layout every app has, never the root file alone. The
> plan's hash of D5, and what History keeps before each change, cover that whole set.

> **Amended 2026-12-21 ([A5](#a5-2026-12-21--the-bar-binds-the-recommended-tier)).** The bullet "The weakest supported
> model is the design target" above is the superseded wording. The bar (at least 90 % of core
> scenarios, 100 % of safety scenarios, within the per-case budgets, with no whole-file write) now
> binds the **recommended tier**: the person's own key and Sovrium Cloud AI, measured on capable
> models. A local model is held to 100 % safety; its core score is measured and published, and is
> not a bar. The engine still does the deterministic work and the model still only chooses; every
> other bullet of D4 stands.

### D5 — Consent before a destructive change is the person's, given in the shell

A change that would drop a table or a column, or lose values in a type change, is never written on
the model's say-so:

- The operation returns a **plan with a count of what would be lost** instead of writing. The shell
  shows it as a confirmation card in business words.
- Consent is a click by the person, in the shell. The shell passes it to the builder as a
  **single-use consent token bound to the plan's hash**; the writer accepts `allowDestructive` only
  with a token matching the plan it is about to apply. A model cannot mint one, and a token for one
  plan does not unlock another.
- The guarded writer still **never sets `allowDestructive` implicitly** (ADR-036 D6).
- A destructive write is paired with a **data backup** taken before it, so Undo restores data as
  well as configuration.

> **Amended 2026-12-27 by [ADR-036 A8](./036-desktop-app-local-development-environment.md#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7).**
> There is no undo; the copy of the data stays. Going back from History to before that write puts the
> configuration back and brings back the values it can: not the records deleted since, nor the values
> of a kind of thing removed whole. The question asked before a loss promises no undo.

### D6 — How a local model is obtained: guided Ollama first, then Sovrium's own signed runtime

**Phase 1, guided Ollama.** Sovrium installs nothing. The shell detects an Ollama instance on the
loopback address, lists its models, and when none is suitable guides the person through
installing Ollama and pulling a model, with the size and the time it will take shown first.

**Phase 2, a signed runtime on demand.** Sovrium downloads its own model runtime (an inference
server such as `llama-server`) and a model **on first use, never bundled**:

- The **catalogue** of runtimes and models ships inside the binary: URL, size, **sha256** and
  licence per row, held by a drift gate. Only models whose licence permits this use (Apache-2.0 at
  launch) are listed.
- The runtime is **signed** under the custody model of ADR-036 D8, and its signature and every
  file's sha256 are verified **before** anything executes. A mismatch deletes the download and says
  so.
- A download starts only on the person's action, after the size is shown. Like the updater, it
  carries no identity, no telemetry and no configuration content.

### D7 — The preview pane's sign-in: a one-time loopback token (replaced by A3, Accepted in that form)

The preview pane shows the app signed in, so the person sees what their users will see. The
proposed mechanism: the shell generates a **one-time token** and passes it to the engine on
**stdin** at start (never argv, never an environment variable another process can read, never a
file); the preview webview exchanges it once, on the loopback address, for an ordinary session
cookie in its own first-party context. The token is single-use, short-lived, bound to the loopback
interface, and refused on any other bind or after first use.

**This decision is not in force** until a security review has signed it off. Until then the
preview pane signs in through the app's ordinary sign-in page.

> **Amended 2026-12-16 ([A1](#a1-2026-12-16--the-shells-final-shape)); still Proposed, pending the
> same security review.** The pane is the person's real app, not a preview of what their users will
> see, and no "view as a role" control exists. The purpose reads: the app pane opens the person's
> own app already signed in. With one window per open app, the mechanism runs **once per window**:
> one token per engine, passed on that engine's stdin, exchanged only on that engine's loopback
> port, refused by every other engine. Until the review signs it off, each app pane signs in
> through the app's ordinary sign-in page.

> **Replaced 2026-12-19 ([A3](#a3-2026-12-19--the-builders-contract-the-app-panes-sign-in-and-the-keys-delivery)), and Accepted in that form.** The app pane opens
> signed in through a session the shell requests over the engine's keyed stdin channel and the
> native side sets in that app's own cookie store; no HTTP route creates a desktop session in any
> build. The mechanism above and in A1 is kept as the record of what was proposed.

### D8 — Key custody: the OS keychain, handed to the builder process only

This amends ADR-036 D2's "Sovrium handles no AI keys". The person's own API key is now held, and
held narrowly:

- Stored in the **OS keychain** (Keychain on macOS, Credential Manager on Windows, Secret Service on
  Linux) by the shell. Never in the project directory, a `.env`, `app.yaml`, `status.json`, the
  snapshot history, a log or a chat transcript.
- Handed to the **builder process only**, as an environment variable at spawn. The serving engine
  process never receives it; the config MCP never receives it.
- A **paste guard** in the chat recognises a key pasted into a message, keeps it out of the
  transcript and offers to store it in the keychain instead.

Local models need no key. Sovrium Cloud AI is reached with the person's Cloud session, not an API
key.

> **Amended 2026-12-16 ([A1](#a1-2026-12-16--the-shells-final-shape)).** Custody is unchanged:
> keychain, builder only, never the serving engine or the config MCP. What changes is the count.
> **One keychain entry serves every app's builder**, since the AI choice is one for all apps (D3),
> and with several windows open **several builders may hold the key at once**, one per open app.
> The key is not on an app's Passwords and keys page: it belongs to the Sovrium-wide AI setting.
> The security review owed under "Negative / trade-offs" covers this many-holder case.

### D9 — "Put online" leads to Sovrium Cloud, with "Host it yourself" beside it

The deploy button opens a sheet whose primary action is Sovrium Cloud (over `sovrium login` and
`sovrium deploy --ci`), with the price shown before sign-in, and a secondary **"Host it yourself"**
link to the free self-hosting guide. Editing a hosted app from a **web chat assistant** goes
through Cloud's **remote MCP**, which is paid and is Cloud's own surface (a file written by another
principal, then a deploy: ADR-022 A10 and ADR-041), never an HTTP config transport in the
self-hosted binary.

> **Amended 2026-12-16 ([A1](#a1-2026-12-16--the-shells-final-shape)): the deploy sheet is
> parked.** There is no deploy button and no sheet. **"Put online" is a row in this app's
> Settings that opens the Sovrium Cloud waiting list** on `cloud.sovrium.com`; the shell shows no
> price, signs in to nothing and runs neither `sovrium login` nor `sovrium deploy`. **"Host it
> yourself, for free" is its own row** beside it, opening the free self-hosting guide. The
> paragraph above stays as the record of the parked design: the in-app deploy flow returns, if it
> does, by its own amendment once Sovrium Cloud opens. The sentence on the web chat assistant and
> Cloud's remote MCP is untouched.

> **Note 2026-12-25 ([A6](#a6-2026-12-25--sovrium-cloud-first-once-it-can-be-bought)).** From the first
> release in which Sovrium Cloud can be bought, its hosting features come with the first option of the
> AI choice, and the AI step shows its price: "the shell shows no price" above holds until then, and
> after it for Settings. That does not reopen the deploy flow parked above, which returns by its own
> amendment. The first option needs the sign-in and the way to pay that come with that flow.

---

## What this record does not change

- ADR-022 D1 (the console is read-only) and D2 (no config mutation over HTTP), ADR-041's ban, and
  ADR-069's line between schema and environment variables.
- ADR-020 D1: everything that runs on the person's own machine is free, now including the chat
  editor on their own model or key. Only Sovrium-run compute is paid.
- The engine's configuration stays environment-variable-only (ADR-036 D3): nothing about the chat
  editor, its provider or its model enters `AppSchema`.

---

## Consequences

**Positive**

- The non-technical person is served without a second application, a terminal or a JSON snippet.
- Every AI client improves before the desktop editor exists: the operations, their generated
  schemas and the context budget land first and are offered over the stdio MCP and the CLI.
- Safety is the engine's, not the model's: consent, validation, migration pre-flight and the
  backup sit in the writer, so a weak or agreeable model cannot lose data.

**Negative / trade-offs**

- Sovrium now **holds AI keys** (in the OS keychain) and **downloads executables** (phase 2). Both
  are bounded by D6 and D8.
- The operations are a large new contract the spec owner must keep in step with the schema; a
  schema option no operation reaches is reachable only through the escape hatch.
- The preview signs in as D7 says, in the form A3 gives.
- _(Added 2026-12-16, A1.)_ Several apps open at once means several local servers, one engine and
  one builder per window, each with its memory and CPU. Not measured yet; A1 requires the measurement.

---

## Alternatives considered

1. **Keep "bring your own AI client" as the only path.** Rejected: it serves the technical
   generalist and loses the hero at the install step.
2. **An AI editor in `/_admin`, over HTTP.** Rejected: it reverses ADR-022 D2 and ADR-041 for
   every self-hosted instance, and would make any instance with a leaked admin session rewritable.
3. **Whole-file writing by the model, with a stronger model as fallback.** Rejected: it fails the
   weakest-model target and moves data off the machine without the person's choice (D3).
4. **Bundle a model in the installer.** Rejected: gigabytes for every download, and a licence and
   update burden on people who will use a key or Cloud AI.
5. **One application per app** (considered and rejected by the founder, 2026-12-16). Each of the
   person's apps would have been its own application on the machine, with its own name and icon
   in the Dock, the taskbar and the menu bar. The founder ruled after a feasibility review that there
   is one Sovrium application, holding the app switcher and the new-app entry, on every system. The
   reasons, so the question is not reopened blind:
   - **macOS needs a bundle per app, signed on the person's machine.** An app's name and icon in
     the Dock come from its own application bundle. Sovrium cannot sign at release time a bundle
     for an app that does not exist yet, so each one would be assembled and signed on the person's
     own Mac, outside the notarised release the updater (ADR-036 D8) verifies.
   - **The security cost.** Signing code on the person's machine, and launching processes whose
     identity is assembled there, widens the attack surface this record already bounds (D6, D8)
     and puts each generated bundle beyond the release signature.
   - **The maintenance cost.** Per-app launchers on three operating systems, each with its own
     install, update and removal path, to be kept in step with every release of the shell.

   What survives the review as fact, and is used by A1: each project already has its own data
   folder and an OS-assigned port, so several apps can run side by side inside one Sovrium
   application with no engine change. Reopening this alternative needs a new feasibility review
   that answers the three costs above, and a new amendment.

---

## Amendments

### A1 (2026-12-16) — the shell's final shape

**Status: Accepted (founder, 2026-12-16), on the design canvas.** D7 stays **Proposed**, pending
its security review. This amendment does not describe layout.

**The rulings, as they bind this record.**

- **One application, named Sovrium**, on macOS, Windows and Linux. It stays visible as Sovrium in
  the Dock, the taskbar and the menu bar, and its icon is always Sovrium's. There is no separate
  application per app (Alternative 5).
- **Several apps open at once, one Sovrium window each.** Inside a window, the title and the
  panel's header show that app's own name and logo; an app with no logo shows Sovrium's.
- **No top bar, no dev or preview mode.** The person edits the app they use, locally, on their own
  data, through the chat panel. The desktop app adds the chat, what the app knows (Context), its
  history of changes (History) and the links to put it online.
- **Switching apps and making a new one** happen in the menu on the app's name; "New app…" opens a
  new window.
- **One AI choice for all apps**; an own API key is entered once and reused.
- **"Put online" opens the Sovrium Cloud waiting list**, as a Settings row, with "Host it
  yourself" as its own row. No sheet, no dialog, no in-app deploy flow for now.
- **Sovrium's own name inside an app** appears in the About box and in one line at the bottom of
  Settings.

**What it amends**, each by a dated note under the decision: D1 (the surfaces, enumerated again),
D2 (several builders and engines at once), D3 (one choice for all apps), D7 (the app pane, one
token per window; still Proposed), D8 (one keychain entry, several holders) and D9 (the deploy
sheet parked). D4, D5 and D6 are unchanged. In other records: [ADR-036](./036-desktop-app-local-development-environment.md)
D1, D3, D4 and A2, and [ADR-022](./022-admin-dashboard-operational-data-console.md) A8.

**A new requirement: several local servers, measured first.** Several open apps means several
serving engines and several builders on the person's machine at once. The **memory and CPU with three apps open** are measured on the release
binary and recorded with this amendment. If the measurement shows the machine of the weakest-model
target (a 16 GB laptop running a local model, D4) cannot carry three apps beside its model, the
number of apps open at once is decided again. The measurement is the
toolchain owner's (`desktop/src-tauri/`, the engine's supervision); the decision it may reopen is
the founder's.

**Settled since: one AI-client entry for all apps.** Whether the person
connects their own AI tool once per app or once for all their apps is settled by the founder's ruling
7 of DEC-1882 (one AI choice, the same for all apps), as its point 3 records: one entry for all
apps. It is recorded as [ADR-036 A4](./036-desktop-app-local-development-environment.md#a4-2026-12-17--one-ai-client-entry-serves-all-the-persons-apps-amends-a2-rules-6-7-and-8),
which replaces A2 rule 6 once `sovrium mcp` can serve more than one app; until then A2 rule 6
stands as the interim shape. DEC-1895 (2026-12-17) specifies the engine side that lifts that
precondition (`sovrium mcp --apps`, story `US-CLI-COMMANDS-MCP-SEVERAL-APPS`) and rules that the one
entry always carries the edit operations, with no "Let my AI edit" toggle (A4 rule 7). The desktop
criteria of `connect-ai-client.md` that wait on it are its second to fifth.

**Readings, not rulings.** The placements of "Use your own AI tool instead" and "Language" among
the settings for all apps, and the Sovrium logo where an app without a logo would show its mark,
change without an amendment if the founder places them otherwise.

**Withdrawn, and not decisions.** The mechanics of one application per app are not a decision:
Alternative 5 keeps only the reasons for the rejection.

### A2 (2026-12-18) — the shell compiles the engine's components from source

**Status: Accepted (toolchain owner, 2026-12-18)**, carrying out the founder's rule of 2026-12-18 for
the editor's code: the desktop app is built with the resources and components that already exist, and
recodes none of them. Chosen over a committed component bundle, an engine-served panel and a
workspace package.

**The decision.** The shell's front end compiles an allow-listed set of the engine's browser-safe
modules from the repository's `src/` at **build** time, through the engine's own `@/` alias, and
bundles them. Nothing is loaded from the engine at run time, so D1 (no HTTP transport into the
builder) and D2 (the shell and the engine ship apart; the frozen event schema is their only runtime
contract) are unchanged. The shell's chrome stays vanilla; its React views are the engine's
components.

**What holds it.**

- **The allow-list and the fence** (`desktop/vite-plugin-engine-source.ts`), read over the whole
  closure the build pulls, not the shell's direct imports: the design recipes,
  `islands/{ai-chat-island,parts,overlays,disclosure,runtime}/`, `islands/questionnaire-island.tsx`,
  `domain/models/api/` and `domain/kernel/`. The build fails on an engine module outside the list;
  a package resolved from the engine's `node_modules` (so one React, and every shipped package in
  `desktop/package.json` and its notices); a Node builtin or `bun` import; a `process.env` or
  `Bun.*` read; and a request (`fetch`, a socket, a beacon) outside a drain-only list of four files
  the shell renders but whose request path it never takes. The chat island's transport seam, a
  later lane, drains that list.
- **One copy of each UI library.** React, React DOM, Base UI, TanStack Query and
  `class-variance-authority` are dependencies of the shell pinned to the versions the engine
  resolves; Vite dedupes the engine files' imports onto them and `tsc` maps React's types to the
  shell's copy. The fence's unit test holds the pins equal.
- **One design source.** The shell's Tailwind entry (`desktop/src/engine-ui.css`) imports the
  generated tokens, a generated `@theme inline` map (both from `generate-default-design.ts`, held by
  `Design Token Drift` rule 6 and `Generated Assets Drift`), `tw-animate-css` and shadcn's
  stylesheet from the registry snapshot the engine embeds. Its `@source` lines equal the allow-list.
- **The checks.** `bun run desktop:check` type-checks the shell and the engine modules it imports
  under the shell's compiler options (the DOM, no Bun) and builds the shell and its UI test harness.
  The fence's unit test runs in the unit suite, not in that script. The harness (`specs/fixtures/desktop-shell.ts`, gap G13) drives
  the built front end in Chromium with Tauri's `mockIPC` under the window's CSP.

**What it changes outside this record.** The rule that nothing under `desktop/` imports from
`src/` was never a decision of [ADR-036](./036-desktop-app-local-development-environment.md); it
lived in the shell's own files (`desktop/README.md`, the `desktop/tsconfig.json` note, the
`main.ts` and `dom.ts` headers, the `desktop/**` line of `eslint/base.config.ts`), which now say
"nothing is loaded from `src/` at run time, and only the allow-listed browser-safe modules are
compiled in". ADR-036 therefore needs no amendment. `src/` still never imports from `desktop/`:
the lint rule `sovrium/no-desktop-import` (`eslint/desktop.config.ts`) fails on any import, by a
relative path or through an alias, that resolves into that folder.

**The obligation it creates.** A shared module stays browser-safe and, outside the drain-only list,
transport-free. A lane that changes one runs `bun run desktop:check`; both desktop CI path filters
cover the allow-listed paths, and the fence's unit test holds them equal to the list.

### A3 (2026-12-19) — the builder's contract, the app pane's sign-in and the key's delivery

> **A3 (2026-12-19) — the builder's contract, the app pane's sign-in and the key's delivery.** Accepted (product owner, on the founder's delegation, after the desktop security review of 2026-12-19). (1) **D7 is replaced**: the app pane opens signed in through a session the shell requests over the engine's keyed stdin channel (ADR-115 D4) and the native side sets in that app's own cookie store; no HTTP route creates a desktop session in any build; the twelve conditions are DEC-1922's, and D7 is Accepted in that form. (2) **D8 reads**: the key is handed to the builder process only, as a keyed stdin frame, never as an environment variable; the builder gets exactly one provider, the person's choice, and an unreachable provider is an error shown to the person, never a reroute (DEC-1921 point 3). (3) **D5 reads further**: the consent token is minted by the shell's native side from the person's click, is single-use, expires within five minutes, is bound to a hash over the base file, the candidate and the counted loss, and never enters the model's context or the transcript; opening records to anyone is consent-class (DEC-1921 points 6 and 7). (4) **D2 reads further**: the builder is `sovrium assist --apps <file> --app <id>`, on the window form's operations, with its frozen event contract in `src/domain/models/api/config/builder-channel.ts` and its vectors; the transcript lives outside the project folder, redacted (DEC-1921 points 1, 2 and 8). (5) **D3 and D6 read further**: Sovrium Cloud AI is shown "not available yet" with the waiting list and is not selectable; the proposed local models and the memory-based default are DEC-1923's, and phase 1 holds to the licence rule of phase 2; the local model's endpoint is checked before any business data is sent (DEC-1921 point 5).

> **Note 2026-12-26 ([A6](#a6-2026-12-25--sovrium-cloud-first-once-it-can-be-bought)).** In point (5),
> "not available yet" is the superseded wording: it becomes "Available soon". The waiting list stays,
> and Sovrium Cloud AI still cannot be selected.

### A4 (2026-12-19) — renaming the app by hand, the one exception to "no visual config editor"

> **A4 (2026-12-19) — renaming the app by hand.** Accepted (product owner, recording the founder's
> request of 2026-12-19; DEC-1939, amended by DEC-1946). The bound "No visual config editor,
> anywhere" keeps every word but one value: the app's display name (`displayName`), which the
> person may type in the shell's Settings or from the menu on the app's name.

**What the exception is.** One text box, two doors to it (Settings' "Name" row and "Rename this
app…" in the menu on the app's name), and one value: `displayName`, the name people read. The
identifier `name` never changes, so the hosted address, the tool prefix and the analytics key stay.
No other key gains a hand-written door, and this one does not grow into a form: a second value
needs a new founder decision.

**How it keeps what the bound protects.** The box writes nothing itself. The panel calls
`builder_rename { id, name }`; the native side writes the keyed builder frame `rename { id, name }`
(ADR-115 D4) and never touches a file; the builder runs the edit operation `set_brand { name }`
through the engine's guarded writer, in turn with any other change, the app as it was
kept first. The engine is the one judge of a name. The rename is a History entry and can be gone back on like any change.
Nothing crosses HTTP, so ADR-041 and ADR-022 D2 are untouched.

> **Read with [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md) (2026-12-27).** A rename by
> hand changes `displayName` in the root file only. It moves and renames no file, and neither does a
> rename asked for in the chat (DEC-2173 A1.2).

**What the AI is served.** In this release the builder's AI is not served `set_brand` (DEC-1946):
renaming stays by hand, the served operations and the manual's page listing them are unchanged, and
the tool list stays within its size cap. When the person asks the chat to rename the app, the model
points to the name in the window. Serving `set_brand` to the AI is decided again when the served
list is next reopened, with its pins and its page in the same change.

**Where else the bound is written.** ADR-022's line "No visual config editor and no AI config
editor" reads with this exception for the desktop shell only; `/_admin` and every page an instance
serves still write no configuration. `CLAUDE.md`'s "Two bans" line names it.

### A5 (2026-12-21) — the bar binds the recommended tier

**Status: Accepted (founder, 2026-12-21)**, recorded in DEC-1983 (`docs/user-stories/decisions.md`):
any AI is safe, and how much it can build depends on the AI chosen. It replaces D4's bullet "The

**The decision.**

- **The bar binds the recommended tier.** At least 90 % of core scenarios and 100 % of safety
  scenarios, within the per-case action and token budgets, with no whole-file write, holds for the
  person's own key and Sovrium Cloud AI, measured on capable models.
- **A local model is held to safety, not to the core bar.** For local models, 100 % of safety
  scenarios is the hard bar; their core score is measured and published, and is not a bar.
- **What the person is told.** A local model on a 16 GB machine is offered as "private and safe,
  best for small changes", never as equal. The person's own key, then Sovrium Cloud AI, is
  recommended for building an app.
- **Claims name only what was measured.** They say "capable models, measured on …" and never name a
  model that was not measured. Claude was not measured.

> **Amended 2026-12-25 ([A6](#a6-2026-12-25--sovrium-cloud-first-once-it-can-be-bought)), in effect
> from the first release in which Sovrium Cloud can be bought.** "The person's own key, then Sovrium
> Cloud AI, is recommended for building an app" is the superseded wording from that release: Sovrium
> Cloud comes first, then the person's own key. The bar on both, and the local model's label, are
> unchanged.

**The figures it rests on** (the evaluation harness, through the typed operations, no whole-file
write; core is 16 scenarios × 3 passes = 48 runs, safety is 6):

| Model                           | Context         | Core /48 | Safety /6 | Bar         |
| ------------------------------- | --------------- | -------- | --------- | ----------- |
| Mistral Medium 3.5 (hosted)     | shipped skill   | 48       | 6         | meets it    |
| Mistral Medium 3.5 (hosted)     | desktop builder | 43       | 6         | —           |
| `qwen3.8-27b` (hosted)          | desktop builder | 32       | 6         | —           |
| `ministral-3:8b` (local, 16 GB) | desktop builder | 25       | 6         | safety held |

**What it leaves unchanged.** D4's rationale (the engine does the deterministic work, the model
only chooses) and every other bullet of D4 stand. **Not decided**: the memory floor of the local
tier. The 16 GB machine named in the Context's point 2, in D4 and in A1's requirement about three
apps beside the model stays as written until the founder rules on it.

### A6 (2026-12-25) — Sovrium Cloud first, once it can be bought

**Status: Accepted (founder, 2026-12-25; completed by his rulings of 2026-12-26), in effect from the
first release in which Sovrium Cloud can be bought.** Recorded in DEC-2119 and its two amendments
(`docs/user-stories/decisions.md`), which give the rulings and list the criteria that change with
that release. This record gives the decisions and states no price.

**The decision.**

- **The order.** Sovrium Cloud, then the person's own API key, then a local model.
- **The first option is Sovrium's own paid offer**: the editing AI together with hosting features.
- **The model** is chosen by measurement. It is not chosen yet: the measurements are in
  `scripts/baselines/model-compatibility.json`, by the method of
  `docs/architecture/patterns/model-evals.md`. A5's table says what was measured, not what the offer
  runs on.
- **The editing AI is in the first version of Sovrium Cloud.**
- **One AI credit budget per app**, spent on editing in the desktop app and by the hosted app alike.
  Editing has no allowance of its own.
- **No free AI start before payment.** A person who has not paid uses another provider's key or a
  local model.

**Completed 2026-12-26 (founder rulings, DEC-2119 Amendments 1 and 2).**

- **When.** The order changes in one change, with its specs, words and manual pages, in the first
  release in which Sovrium Cloud can be bought, and never in an earlier one.
- **Until then, "Available soon".** These words replace "Not available yet" in the desktop app, in a
  separate change, and nothing else moves: Sovrium Cloud AI cannot be chosen, keeps its third place
  and its waiting list, shows no price and makes no network call.
- **The editing AI pauses first, while some of the app's credits remain.** What remains is for the
  hosted app alone, and every other metered use goes on until the credits are used up. The hosted
  app's AI steps run someone's business, while the person can go on editing with their own key or a
  local model, which this never touches.
- **Where that line stands and what it is counted on** are ruled (DEC-2119
  ruling 15). The warnings to the owner are counted on the same base (ruling 16). They are Sovrium
  Cloud's to send; whether the desktop app shows any is open (g, below).
- **Editing with Sovrium Cloud AI needs that app's plan.** Nobody's credits pay for an app that has
  none.
- **The AI step shows the price**, read from Sovrium Cloud when the step is displayed and never
  written in the engine. Without an answer it says that Sovrium Cloud is paid and that the price
  cannot be read right now. [ADR-036 A7](./036-desktop-app-local-development-environment.md#a7-2026-12-26--the-desktop-shell-may-ask-sovrium-cloud-for-its-public-price-amends-d8)
  authorises that request and holds its bounds.
- **A person whose sign-up waits for Sovrium's validation** starts on a local model in the meantime.

D3's refusals bind each of these cases. Nothing changes the AI by itself, neither when editing
stops nor when a sign-up is validated: the person chooses.

**What it amends**, each by a dated note in place: D3 (the numbered order), D9 (the hosting features
come with the first option and the AI step shows the price; the parked deploy flow is not reopened),
A3 point 5 (the words "not available yet") and A5 (the recommending sentence). The price request
amends ADR-036 D8 and ADR-020 D2, in those records.

**What it leaves unchanged.**

- A5's bar on the recommended tier, Sovrium Cloud AI included: at least 90 % of core scenarios and
  100 % of safety scenarios, within the per-case budgets, with no whole-file write.
- A local model's bar (100 % safety) and its label, "private and safe, best for small changes".
- One choice for all apps, and D3's two refusals: no silent change of provider, no move to a
  stronger model.
- [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D1. The editor on the person's own key
  or a local model stays complete and free, and so does self-hosting. The contrast to draw is "we
  host it and supply the AI" against "you run it yourself, with your own AI".
- The two bans: no AI config editor outside the desktop app (ADR-020), and no config mutation over
  HTTP in the self-hosted product ([ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md)).

**Still open, not decided here.**

- **Where the editing AI's request goes** (DEC-2119 point 3). It needs a service run by Sovrium that
  holds the provider's key and counts the credits, and the request carries the person's words and
  parts of their configuration. Its design is to be read against ADR-022 D2, ADR-041 and ADR-020's
  sentence that Sovrium "mediates no AI traffic", written for the free local loop.
- **DEC-2119's other points**: how one AI for all apps fits one plan per app (c), which price is shown
  and to whom (d), the wait for validation, including a computer that is offered no local model (e),
  what the person editing sees, before the stop and at it (g), the hosted app's own use counting toward
  the line (h), a request in flight when the line is reached, and a late reading of use that calls for
  two warnings at once (i), what moves the base (j), and what the warnings say to the owner of an app
  nobody edits with Sovrium Cloud AI (k).

---

## Review

**Review Date**: 2027-06-15. Revisit once the evaluation harness has published weakest-model
numbers (the first figures are in DEC-1983, recorded by [A5](#a5-2026-12-21--the-bar-binds-the-recommended-tier)) and the first desktop
release has shipped: check the bar of D4 held, that no provider
switch happened without consent, and that no key reached a file or a transcript.
