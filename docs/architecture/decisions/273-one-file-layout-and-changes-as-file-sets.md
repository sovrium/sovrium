# ADR 273: Every app is written in one file layout, and a change is a set of file writes

**Status**: Accepted for what the founder ruled on 2026-12-27 ([DEC-2173](../../user-stories/decisions.md), amendment A1). D1 and D3 to D8 are the toolchain owner's technical record of how that ruling is built. The point it first left open, the import and the bundle, is [ruled the same day](#the-import-and-the-bundle): the layout applies to them too. **Built 2026-12-27**: every road of D2 writes the layout, D3 to D7 are in the engine, every criterion of `CLI-LAYOUT` and its regression are green, and the templates are held by `Template File Layout`. Where D2 to D7 say "today", they describe the code this record was written against. **D7 amended the same day** by [ADR-036 A8](./036-desktop-app-local-development-environment.md#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7) (founder ruling, DEC-2174): the undo is gone, and going back stays
**Date**: 2026-12-27
**Decision Makers**: Founder (the rule), product owner (its details, DEC-2173 A1), toolchain owner (this record)
**Stories**: `US-AI-APP-LAYOUT` ([app-layout.md](../../user-stories/as-business-owner/ai/app-layout.md)), `US-AI-EDIT-OPERATIONS-FILES` ([edit-operations-files.md](../../user-stories/as-business-owner/ai/edit-operations-files.md))
**Specs**: `specs/ai/app-layout.spec.ts`, `specs/ai/edit-operations-files.spec.ts` (`CLI-OP-FILES-014` to `-022` for the layout)
**Related**: [ADR-092](./092-desktop-ai-chat-editor.md) D4, D5 and A4 (read with this record), [ADR-035](./035-documentation-co-located-with-code.md) A4 (the templates tree, read with this record), [ADR-022](./022-admin-dashboard-operational-data-console.md) A8, A12, A13 and A14 (bound 4 of the last three amended by this record), [ADR-036](./036-desktop-app-local-development-environment.md) D6 and A1 (A1 amended by this record), [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md), [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md)

---

## Context

The founder ruled on 2026-12-27 that every app built with AI is written in the same format, with the
same files and structure, as if a template were an extension of the structure the AI tools write: not
one single file, but several config files split by config key.

Today a template is written in many files and every other road writes one. The engine already reads
a config assembled with `$ref` and `sovrium design-system import` already writes one back. The edit
operations do not: they plan one text for the root file, the consent hash covers that text, and a
checkpoint keeps it alone.

The rule reaches further than the desktop editor: `init`, the bundle, `import`, the drawings, the
stdio MCP writes and the templates. That is why it is a record of its own rather than an amendment
of ADR-092.

---

## Decisions

### D1: The layout is one constant in the domain

DEC-2173 A1 holds the table. The code writes it once, in `app-file-layout.ts` at the root of
`src/domain/models/app/`, and every road below reads it.

- **Why there.** The table names `AppSchema` properties, so it is a rule across properties, which
  the layout law files at that root. `src/domain/kernel/config-parsing/`, beside the `$ref`
  code, was considered: the kernel holds helpers that know no feature, and a kernel file cannot
  import `AppSchema` to have its keys type-checked. `check-layout.ts --explain` accepts both names,
  so the reason is the import direction, not the gate.
- **`ref-write-back.ts` stays free of it.** The kernel receives the placement as an argument.
- **What it exports**: the keys with one file per member, the keys with one file, the path of a
  member from its key and stored name, and the prefix of a page's own piece (`_`). Every key it gives
  no file to stays in the root file.
- **A name that cannot be a file name is made safe, never refused** (DEC-2173 A1.9). Such a name
  holds a character a file name cannot hold on one of the three systems, starts with `_` or `.`, ends
  with a dot or a space, or is one Windows reserves (`aux`, `con`, with or without an extension). The
  test is the same on every system, because a project moves between them. Every other name is kept
  exactly: "About Us" is `About Us.yaml`.
  - The safe form is the one the edit operations give a page's address: `storedNameOf`
    (`src/domain/kernel/matching/business-name-match.ts`), its `_` written `-`. "a/b" is `a-b.yaml`
    and "../x" is `x.yaml`.
  - That function answers nothing for a name with no letter it can start with ("\*\*\*",
    "2026/plan"). The file then takes the singular of its key: `page.yaml`.
  - It gives `aux` back for `aux`. A reserved name therefore counts as a taken place, and the next
    free one is used: `aux-2.yaml`.
  - The thing keeps its name: only its file is called something else.
- **`name` and `displayName` are never a `$ref`.** The list of apps reads them from the root file
  alone (`src/cli/commands/mcp-apps-list.ts`).
- **It is never a schema key, an environment variable, a flag or a question to the person**
  (DEC-2173 A1.7, ADR-069).

### D2: Every road writes it, and two keep their bytes

The bundle and the import rows are part of the rule by the founder's
[ruling of 2026-12-27](#the-import-and-the-bundle).

| Road                       | Code                                                                    | What changes                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| An app begun empty         | `src/cli/commands/init/default-scaffold.ts`                             | Several files. `--typescript` keeps its module                                                                         |
| An app begun from a bundle | `src/cli/commands/init/from-bundle-write.ts`                            | The config is split. Each path it writes joins the reserved ones, so a bundled asset at the same path is a refusal     |
| A template, and its reset  | `src/cli/commands/init/from-template.ts`, `replaced-files.ts`           | `--force` puts back every file the template's root reaches, and keeps the replaced ones in the history first           |
| What an import adds        | `src/cli/commands/import/config-patch.ts`                               | One file per new part, one line in the list. A TypeScript config keeps its sidecars, a JSON root holds the part itself |
| A page a drawing adds      | `src/cli/commands/design-system/import-pages-apply.ts`                  | The same                                                                                                               |
| A first design from tokens | `src/cli/commands/design-system/import.ts`, `import-ref-write.ts`       | `config/design.yaml` and one line in the root. A design the app already has is changed where it is written             |
| An edit operation          | `src/domain/models/app/edit-operation-*`, `mcp-config-write-operations` | D3 to D6                                                                                                               |
| A file an outside AI sends | `src/cli/commands/mcp-config-write.ts`                                  | Written as sent. The answer names the file where each part that is new in it belongs                                   |
| A config at an address     | `src/cli/commands/init/from-url.ts`                                     | Nothing: copied as its author wrote it                                                                                 |

What `sovrium library add` installs stays under `library/`. Nothing converts an existing app: a new
part goes to its place, and an existing one is changed where it is written.

**The layout is for a YAML root.** An app whose root is JSON keeps everything inside it, as today
(DEC-2173 A1.11): the placement of D3 does not run, whichever road adds the part. An app in
TypeScript is outside the layout (A1.8).

### D3: An operation plans a set of file writes, creations and removals

A plan is a list of entries `{ path, before, after }`. No `before` is a creation, no `after` is a
removal. No planner answers one text, and the port (`ConfigEditWorkspace`) reads and writes the set.

- **The way back to the files is `ref-write-back.ts`**, reused: `rewriteGraph` finds the file of
  each value, `settleVisits` settles a file used in several places, `reachableFiles` says what the
  root reaches.
- **What it lacks is the placement.** `rewriteGraph` writes a list item with no counterpart inline,
  in the file that holds the list. For a key of the layout, that item becomes a `{ $ref }` and a
  creation. The `$ref` is relative to the file holding the list, which may not be the root
  (`CLI-OP-FILES-016`). A new `auth`, `design` or `languages` is placed the same way.
- **What a removal takes** is what the root reached before and no longer reaches after:
  `reachableFiles(before)` minus `reachableFiles(after)`. A shared piece and a file the app never
  used are outside that difference by construction. A file outside the boundary of D6 is never
  removed.
- **A taken place.** The free name is looked for on disk, not in the config, and compared as the
  volume compares names (`src/infrastructure/filesystem/name-comparison.ts`): `Person.yaml` and
  `person.yaml` are one file on macOS and Windows.

### D4: Consent binds the whole set

The hash of a plan covers, for every entry in path order, the path, the digest of `before` and the
digest of `after` (or that there is none), then the counted losses. A yes given before any of those
files changed matches no plan.

Three places compute such a hash over the root's text today, and all three move together:
`heldForStakes` in `mcp-config-write-operations.ts`, the hold of `mcp-config-write-hold.ts`, and
`restorePlan` in `assist-history.ts`.

The lost-update guard (ADR-022 A8, bound 4) widens the same way: each file the plan changes or
removes must still hold its `before`, and the place of a creation must still be empty.

### D5: The write is all or nothing, through the existing commit

`commitWrites` (`src/cli/commands/design-system/import-ref-write.ts`) stages every temporary file,
renames them, and puts back what it renamed when one fails. It is extended, not written again. It
lacks:

1. **Creations.** `before` is a string today, so putting a creation back would leave an empty file:
   it must delete it. The folder may not exist yet.
2. **Removals.** The file is renamed aside and deleted once everything else has landed, so putting
   it back is a rename.
3. **The guarded writer's checks.** `writeAtomically` (`mcp-config-write-atomic.ts`) checks again,
   just before the rename, that no link stands on the way and that the file belongs to the same
   account. A set written by an operation keeps those checks for each file.

**Order: creations, changed files, the root, removals.** A running app reloads on save, so no moment
may name a file that is not there. The answer waits for a reload that follows the last write. When
the app refuses the change, the whole set is put back, or none of it when one of its files was saved
since.

The whole app is judged once, with every entry standing in for its file, before a byte moves. The
write lock, the snapshot and the other bounds of ADR-022 A8 hold for the set. A crash between two
renames can still leave some files written: the snapshot taken before is the way back, and nothing
claims more.

The planning in `import-ref-write.ts` refuses by stopping the command (`refuse`). An operation runs
in the builder and in the MCP process, which answer a refusal and go on, so the shared part returns
its refusals.

### D6: The write boundary

A file is written or removed only when all of these hold:

- its real path is inside the project folder, and no link stands on the way to it;
- the root reaches it, or it is a creation at the place D1 gives, or it is a file a request created
  that going back removes (D7);
- the guarded writer's other refusals pass (hidden names, the data folder, a listed shared folder,
  a second root config, another account's file).

A member's name comes from a person, a bundle or an import. It is data, never a path: D1 makes the
file name safe before the path is joined, so no name leads to a refusal. The joined path is still
checked to be a direct child of `config/<key>/`. A failure there is a defect of the engine, and
nothing is written.

### D7: A checkpoint is the set of files, and the names of the files requests created

> **Amended 2026-12-27 by [ADR-036 A8](./036-desktop-app-local-development-environment.md#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7)**
> (founder ruling, DEC-2174). The AI editor has no undo. The two bullets on undoing (one change, and
> `{app}_config_undo`) no longer apply, and `config-history-undo.ts` and `mcp-undo.docs.md` are gone.
> Everything said below of "go back" stands, with three changes:
>
> - **The set is kept before each change**, not before each request, and History has one line for each.
> - **A created file changed outside the chat since is not removed.** The going back is refused and
>   nothing is written. "Edits made to them since included" is the superseded wording.
> - **The promise reads**: going back never deletes a file a request did not create.

- **The set** is every file the root reaches, with its bytes. `SavedCheckpoint` holds one
  `configText` today. A checkpoint saved in that shape still loads, as a set holding the root alone.
- **The created names** are recorded when a request's write lands, in the same store and with the
  digest of what was written, because the checkpoint is made before the request. They are the only
  files Undo and "go back" may remove (DEC-2173 A1.10). A file with no recorded creator is the
  person's and stays, even when nothing names it any more.
- **Going back puts the project as it was then**: it writes the set back and removes the files that
  requests created after that checkpoint, edits made to them since included.
- **What it replaces or removes is kept in the history first.** The snapshot taken before a write
  copies the files the root reaches. A created file the person has since taken out of the lists is no
  longer among them, so the snapshot takes every file the plan replaces or removes as well. When it
  cannot be taken, nothing is removed.
- **What going back would lose is read from the resolved set.** `restorePlan` parses the
  checkpoint's root text alone, where a table kept in its own file is a `$ref` and reads as absent:
  its records would be announced as lost (`CLI-OP-FILES-010`).
- **Undo of one change** puts back that change's set. It is refused when any of its files no longer
  holds its `after`: a created file edited since is kept, and the answer says why.
- **`{app}_config_undo`** follows the same two rules. It copies the whole graph back today and
  removes nothing, so its record must also hold the created names and digests. A record from before
  this change holds none, and undoing it removes nothing.
- **The promise is now: undo never deletes a file a request did not create.** The manual page
  (`src/cli/commands/mcp-undo.docs.md`) and the header of `config-history-undo.ts` change in the
  commit that changes the behaviour. A snapshot copy that cannot be read still refuses the undo
  (`CLI-MCP-WRITE-023`).
- **`sovrium history restore` is unchanged**: a file the version does not hold is never deleted
  (DEC-1549, point 8). It is neither Undo nor "go back".

### D8: Nothing of this is reachable over HTTP

ADR-041 and ADR-022 D2 bind unchanged. `Config Write HTTP Isolation`
(`scripts/drift/check-config-write-http-isolation.ts`) recognises the write pipeline by path. A
module that joins the pipeline outside `mcp-config-write*` joins the gate's lists in the same commit.

- **The shared commit** is `mcp-config-write-commit.ts`, which the path already covers.
- **`config-parts-write.ts` is named** (`WRITER_FILES`). It writes what an import, a drawing or a
  bundle adds, and lands it through the shared commit, so a route importing it was already caught
  through that import. It is named so that it stays guarded whatever it lands through.

---

## Enforcement

| What                                          | Held by                                                   |
| --------------------------------------------- | --------------------------------------------------------- |
| Each road writes the layout                   | `CLI-LAYOUT-001` to `-009`                                |
| Additions, removals and going back over files | `CLI-OP-FILES-010`, `-011`, `-014` to `-022`              |
| The constant names real keys                  | the typecheck, against `AppSchema`                        |
| No HTTP route reaches the writer              | `Config Write HTTP Isolation`                             |
| Each template is in the layout                | `Template File Layout`, and `CLI-LAYOUT-003`              |
| The story's table says what D1 says           | review; the specs hold the engine to their own copy of it |

**`Template File Layout`** is a check of the Global Drift Check
(`scripts/drift/check-template-file-layout.ts`, contract in
[`quality-gates.md`](../quality-gates.md)). It is one of its own because neither neighbour fits:
`Layout Drift` reads the names of code and markdown files, and `Template Asset References` reads the
assets a config names.

- **It imports the constant of D1 and holds no list of its own.** A key that gains a file there turns
  the check red on every template not yet moved, so the two change together.
- **It reads what ships**, `src/templates/`, every root file of a template included, and its red line
  names the file to edit in the overlay.
- **Its baseline is drain-only** and holds the two parts of `backend/app.postgres.yaml`, a second root
  file the first measure did not read.

Every deviation the first measure found was moved before the check landed. The usual ones: a file named
with `-` for a thing stored with `_`, an automation in a subfolder, a part written in `app.yaml`.

The specs keep their own copy of the table on purpose: a spec that read the constant would agree
with whatever the code says.

---

## The import and the bundle

This record first left one point open: whether the layout reaches two texts the founder had signed.
He ruled on 2026-12-27 (DEC-2173 A1.12) that it does: the layout rule applies to import and bundle too.

Importing data, importing a drawn page, importing design colours and opening a bundle write several
files, each at its place in the layout of D1, and nothing outside the configuration. Two records are
amended, each where the text stands:

- **ADR-022, bound 4 of A12 (tokens), A13 (drawn pages) and A14 (`sovrium import`)**: "the config
  file" is the configuration in the layout. The seed files and the sidecars those bounds already
  allow are unchanged.
- **ADR-036 A1**: a bundle's `project/app.json` is written as `app.yaml` and the files it lists.

`CLI-LAYOUT-004` (the bundle), `CLI-LAYOUT-005` (the data), `CLI-LAYOUT-006` (the drawn page) and
`CLI-LAYOUT-009` (the token import of DEC-2173 A1.11) hold it, and are green since 2026-12-27.

The other points this record first left open are ruled by DEC-2173 A1.9 to A1.11 and are part of D1,
D2, D6 and D7.

---

## Consequences

**Positive**

- An AI that has worked on one app knows where everything is in the next one, templates included.
- One planner, one consent, one commit and one way back, whatever the number of files.
- An app in one file keeps every line and grows into the layout.

**Negative**

- Each operation's plan, the port, three hashes, the checkpoint store and the record of created files
  change together. A partial landing would write files that going back does not know.
- An app that grew over time is in two forms at once: what it had, and what was added.
- Renaming a template's files goes through its overlay under
  `scripts/build/template-sources/overlays/`, for ten templates.

---

## Alternatives considered

The product alternatives (move an existing app, split from the second part of a kind, a command that
converts, an option) are rejected in DEC-2173 A1. The technical ones:

1. **An amendment to ADR-092.** Most of the roads of D2 do not go through the desktop editor.
2. **Write each file through the guarded writer, one call each.** Every intermediate state would be
   judged, reloaded and held on its own, and a failure half-way would leave a partial change.
3. **Plan in one file and split it afterwards.** It rewrites files the change does not touch, and
   loses their comments.
4. **A checkpoint as a copy of the whole project folder.** It would take files that are not
   configuration, and going back would delete or overwrite the person's own.

---

## Review

**Review Date**: 2027-06-30: check that the baseline of `Template File Layout` is empty, and that no
road writes a layout of its own.
