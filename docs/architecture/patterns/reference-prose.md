# Reference Prose

> How the in-binary manual is written: the annotations, the `*.docs.md` fragments, the
> `src/docs/<area>/` articles and the use cases (`src/docs/use-cases/<slug>.md`) that `sovrium docs` prints,
> the manual tools serve to an agent, and the website regenerates from.

**Who reads it.** The manual is written for an AI only (founder ruling, 2026-12-15). The person
who owns the app is not technical: they describe their business to an AI, and the AI reads this
manual to change the app for them. The reader to design for is the **weakest supported model**: a
small open model with 8K to 32K tokens of context, which reads one article at a time, follows the
first instruction that fits, and cannot recover from an article that assumes something it did
not say. Every rule below follows from that reader.

**Scope.** This file governs REFERENCE prose. Interface copy (labels, empty and error states,
confirmations, toasts) is governed by [`voice-and-microcopy.md`](voice-and-microcopy.md), the copy
doctrine ADR-045 D8 kept. The mechanics (where a delta lands, in which commit, through which
gates) are in [`.claude/DOCS-SYNC.md`](../../../.claude/DOCS-SYNC.md). Content is
`product-specs-architect`'s; this file's place in the architecture tree is
`repo-toolchain-architect`'s. The procedure that applies it is the `writing-sovrium-docs` skill.

## 1. Where a paragraph goes

ADR-035 D1, verbatim: **"A paragraph goes to the narrowest thing it is true of."**

| True of…                                                                                         | Home                                                                                                |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| one option                                                                                       | an Effect annotation on that node: `description`, `defaultNote`, `howTo`, `examples`                |
| one feature (a schema property directory, a component/field category, a CLI verb, an admin page) | `<feature>.docs.md` beside the code, with `<!-- sovrium:options XSchema depth=N -->` for its tables |
| one request a person makes, answered by one or more features                                     | `src/docs/use-cases/<slug>.md` (§2a), registered in its section manifest                            |
| a workflow spanning features (get-started, guides, operations policy)                            | `src/docs/{get-started,guides,operations}/*.md`                                                     |
| the project rather than the software                                                             | the website                                                                                         |

- **An annotation is one sentence about one option**: what it does and its default, in business
  terms. It is the Description cell of every option table and the text an operation's argument
  schema carries, so it stands alone: no "see above", no pronoun whose antecedent is elsewhere.
  Put `description` BEFORE any `Schema.check`.
- **A fragment is about one feature** and follows the article shape (§2). It never re-lists the
  options: the directive does that.
- **A use case is about one request** (§2a). It links the request to the features, never restates
  them.
- **A cross-cutting article** (`get-started`, `guides`, `operations`) follows the article shape
  too, and never carries a `sovrium:options` directive: a second option table is duplication in its
  observable form (`docs-structure.test.ts` fails it, use cases included).
- **When prose moves to a narrower home**, the old home keeps a one-sentence pointer that names
  the new address, never a second copy.

## 2. The article shape

**One answer per address.** An AI reads one article, acts, and moves on. So an article is
**self-contained**: it repeats the context it needs (which table a field belongs to, which role a
rule applies to) rather than pointing at an article the reader may never open. Repetition across
articles is accepted; a dangling assumption is not.

A fragment and a cross-cutting article have the same parts, in this order. Each is a `##` section
except the first, so a reader (or a search that returns one section) knows where it is.

````markdown
# Due dates on records

> Add a date field that the app reminds people about when it passes.

Use when the person asks: "add a deadline to tasks", "remind me when an invoice is overdue",
"show what is late".

## Operation

`add_field` with `type: date`, then `add_automation` for the reminder.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - name: due_on
        type: date
```

## Constraints

- A date field stores a day, not a time. Use `datetime` when the hour matters.
- Refused: a `default` that is not an ISO date (`2026-12-31`).

## Prove it live

`sovrium check` passes, then the record form shows "Due on" with a date picker.

## Related use cases

- **Overdue invoice reminder**: the automation that emails the person a day after `due_on`.
````

1. **`# Title`**, then **`> one-line description`**: the same string as the manifest row's
   `description`, in business words. It is what `sovrium docs search` and the index show.
2. **The intent line**, the first prose line of the article: `Use when the person asks:` followed
   by two to five quoted business phrasings, the words a non-technical owner actually uses
   ("remind me when an invoice is overdue", never "configure a scheduled trigger"). It is what a
   small model matches a request against, so it comes before anything else. `Docs Readability`
   measures it.
3. **`## Operation`**: the typed edit operation that makes the change, by name, with the
   arguments that matter. The operations are specified in ADR-092 D4 (`draft_app`,
   `add_entities`, `add_field`, `set_field`, `add_page`, `add_automation`, `set_access`,
   `add_summary`, `add_rule`, `add_glossary_term`, `add_decision`, `rename_label`, `apply_recipe`,
   `set_brand`, `where_is`); the list is `product-specs-architect`'s to grow. **Name only an
   operation that ships** (§6, documentation is GREEN-gated): until the one this article needs
   dispatches, the section says so in one line and the Config section is the way to make the
   change.
4. **`## Config`**: the minimal working config, the YAML equivalent of the operation. One fence
   that decodes (`Docs Config Fence Drift` decodes every published fence), with realistic names
   (`invoices`, `due_on`, `Riverside Studio`), never `foo`, and only the keys this article is
   about. A comment on the key that matters beats a sentence after the fence. A CLI-verb article
   shows the command (`bash`) instead. The option table follows as the directive
   `<!-- sovrium:options XSchema -->`, never hand-written.
5. **`## Constraints`**: flat lists, one fact per line, each stated so the reader can act on it.
   A limit with its number, a refusal with its trigger and its fix ("Refused: X with Y. Remove one
   of them."), the default when it is not obvious. No nesting, no paragraph. What the engine
   refuses is what a small model most needs, because it cannot guess it.
   **When the list outgrows a section** (more than the 2,048-byte section target, typical of an
   option-heavy page), split it into several `## Constraints on <topic>` sections, each still a
   flat list (one per sub-option or per request, as `upgrade-rollback-storage.md` does), or split
   the article. Never trim a constraint to fit, and never nest under `###`: the section target
   is measured per `##`, and a reader retrieves one section.
6. **`## Prove it live`**: how the reader confirms the change worked, in commands and observable
   results: `sovrium check`, the page and what it now shows, the record that now exists. One to
   three lines.
7. **`## Related use cases`**: bold titles of use cases (or articles) that a person asking this
   often asks next, each with a colon and one line on what it adds.

**Shapes a command reads.** One fragment shape is parsed, not only read: the console route
inventory in `admin-console-pages.docs.md` and `design-system-console.docs.md` stays a table of
``| `/_admin/…` | what the page is |`` rows, because `sovrium docs admin <page>` answers from those
rows (`Docs CLI Command Drift` fails when they disappear). Rewrite it as a list only with the reader
in `docs-lookup.ts` changed in the same commit.

Sections an article does not need are omitted, not left empty. A feature with several
independent sub-options (`### navigate`, `### openSheet`) keeps one `###` per member under
Config or Constraints. The Behaviour block rendered from the cited user stories still follows
the fragment automatically: do not restate its criteria.

**What goes.** Rationale, history, engine internals and the reasons behind a default are cut:
the decision records and the code keep them. A sentence earns its place only if an AI acting for
the person would do something differently without it.

**`:::details` blocks.** The two-layer page (a human layer with `:::details` collapse below it)
is retired with the human reader. `sovrium docs` and the manual tools print a details block in
full, so an existing one is not wrong, but new prose does not add one, and the rewrite flattens
each into the Constraints list.

### 2a. The use-case shape

A use case links what a person asks for to the config and engine features that answer it. It
lives at `src/docs/use-cases/<slug>.md` (the slug is the request in kebab case:
`overdue-invoice-reminder`), at most 100 lines (`Layout Drift`) and about 2 KB (`Docs
Readability`). It feeds the intent search, `apply_recipe` and the evals. Its parts, in order:

1. `# Title` and `> one-line description`, as in §2.
2. **The intent line**: `Use when the person asks:` and the phrasings.
3. **`## What it means`**: the request restated as what the app must do, in two or three lines,
   naming the business terms the person used and what they map to (an invoice is a record of the
   `invoices` table).
4. **`## Config`**: the change as a config diff, one `yaml` fence, decoding.
5. **`## Engine features`**: a list of the articles the change relies on, bold title and colon,
   each with what it contributes. Never their content.
6. **`## Prove it live`**, as in §2.
7. **`## When they say it's wrong`**: the two or three corrections a person most often asks for
   next ("it sent the reminder twice", "my assistant should not see it"), each with the change
   that answers it.

A use case carries no `sovrium:options` directive and no Behaviour block of its own.

## 3. Voice

- **Present tense, declarative, active.** "Sovrium refuses a `default` that is not a date." The
  reader is an AI acting for a person: call the owner **the person**, never "you" or "the user".
- **Business words first, config spelling second.** "a deadline on each invoice (`due_on`,
  `type: date`)". The person's words are what the reader receives; the config spelling is what it
  writes.
- **One fact per sentence, one sentence per line in a list.** A small model loses the second
  clause of a long sentence. No chained clauses, no stacked qualifiers.
- **Concrete over abstract.** A real value (`180 ms`, `667 000 €`, `2026-12-31`) teaches more
  than a description of the format.
- **Plain claims, no marketing.** No "powerful", "seamless", "simply".
- **Name things by their config spelling** in code font (`placement: footer`, `$app.label`,
  `sovrium validate`) and by their on-screen label in plain text.
- **English only.** French is authored in the website's repository against the generated English,
  so write sentences that translate: no idioms, no puns.
- **No spaced em dash.** An em dash `—` with a space on either side (an ordinary, non-breaking or
  thin space) is the pause of generated prose. Reach for the ladder instead, in this order:
  **split the sentence**; **promote or cut the aside**; a **colon** when what follows explains or
  lists what precedes; a **comma** for a light aside; **parentheses** last. Unaffected: the
  unspaced dash in a range or a compound, the hyphen in a compound word, and a bare `—` standing
  alone as an empty-value placeholder.
  _Ruled 2026-10-29 by the founder._ Enforced by the `Spaced Em Dash Drift` gate over
  `src/docs/**/*.md`, `src/**/*.docs.md` and the `description` / `defaultNote` / `howTo`
  annotations under `src/domain/models/`; a per-file ratchet that only goes down. Runtime
  interface strings are [`voice-and-microcopy.md`](voice-and-microcopy.md)'s and the CLI voice
  standard's ([`terminal-language.md`](terminal-language.md) T19).

## 4. Defaults and environment variables

- **State the default** in the Constraints line about the option, and what the person sees under
  it: "Shown by default." "Off by default; the route mounts only when the operator sets it."
- **An environment variable is named in code font with its effect and its default**:
  "`SOVRIUM_DATA_DIR` sets where data is written. Default: `./.sovrium`." Infrastructure lives in
  the environment and the app in the schema; say which one a setting is, and never document an
  `ECO_*` lever as a schema key. An operation never sets an environment variable: say so when the
  person's request needs one.
- **A changed default is a trigger** (DOCS-SYNC): the line asserting the old one is now wrong,
  wherever it is.

## 5. Links

- Point at another article by its **bold title** (`**Search Overview**`), and give its address
  (`search/overview`) when the reader should open it: an AI follows an address with `sovrium docs
  <address>`, not a link. A relative link may point only at a sibling source file or a
  manifest-guaranteed anchor (ADR-035 D1): fragments are rendered elsewhere.
- Never link to `docs/architecture/`, `docs/user-stories/` or anything else that is not shipped:
  those files are not in the binary.

## 6. Public prose

Fragments, use cases and `src/docs/**` ship verbatim in the binary. They carry none of these,
with no exemption list.

- No `DEC-NNN`, `GD-NNN`, `ADR-NNN` used as a reader-facing reference, US or spec id, or batch
  label. Explain the decision instead of citing it. `Docs Internal Reference Drift` refuses all
  of them, an `ADR-NNN` used as sample data included: pick an id shape no grammar reserves.
- No private host, no internal repository name, no internal tool.
- No customer, prospect or partner name, and no example that identifies one. A use case's
  phrasings are typical requests, never a quotation from a real conversation.
- No promise of unreleased behaviour: documentation is GREEN-gated. An option, an operation or a
  verb that ships without its runtime is not documented as working.
- Acceptance-criterion cells are published too (they render verbatim as the Behaviour block), so
  write them to the same rules.

## 7. Removal and rename

Removal is the higher-risk direction: a documented command or operation that no longer
dispatches is live misinformation, and a small model will call it. The prose goes **with or
before** the capability.

1. Grep every spelling (option, key, command, operation, route) across `src/**/*.docs.md` and
   `src/docs/`, use cases included. Mentions live far from the article that owned the feature.
2. Amend or delete the fragment and its manifest row; `bun run build:docs`.
3. Name every vanished or renamed slug in the handoff, for the French tree and the redirects of
   the website.

## 8. Targets and review checklist

**Targets** (`Docs Readability`, report-only, measured on every byte of the source): an article
or fragment at most **4,096 bytes**; a use case at most **2,048**; no `##` section over **2,048**;
an example fence (a config or a command) and the intent line in every file. They are proposed
numbers sized to a per-change context budget of about 8K tokens; the cross-model evals confirm or
move them, and the constants in `scripts/drift/check-docs-readability.ts` change with them. An
article over target is split along the requests it answers, never trimmed of its constraints.
`bun run scripts/drift/check-docs-readability.ts --explain <path>` prints a file's numbers and
every section over target; the baseline (`scripts/baselines/docs-readability.json`) never goes
up. Not measured: what the renderer adds at read time (option tables, the Behaviour block).

`product-specs-architect` runs this checklist on a lane branch before a manual change merges.
Most of it no gate asks; the items naming a gate are the exceptions.

- [ ] **Would an AI reading the manual now be wrong?** Every changed default, removed option,
      renamed command and renamed operation is reflected, in the article that owns it, in every
      use case that cites it and in every pointer to it.
- [ ] **Placement**: each paragraph sits at the narrowest home it is true of (§1).
- [ ] **Shape** (§2, §2a): intent line first, then the operation, the config, constraints as flat
      lists, how to prove it live, related use cases; no new `:::details` block; no hand-written
      option table.
- [ ] **Self-contained**: the article states every assumption it needs; nothing in it requires
      another article to be read first.
- [ ] **Only shipped operations and verbs** are named (§2 item 3, §6).
- [ ] **Targets** (above): `Docs Readability` reports no rise for the file.
- [ ] **Every fence decodes** (`Docs Config Fence Drift`) and every `sovrium <cmd>` dispatches
      (`Docs CLI Command Drift`).
- [ ] **Voice** per §3 and §4, no spaced em dash (`Spaced Em Dash Drift`).
- [ ] **No internal ids** or other public-prose violations (§6), in the fragment AND in the
      acceptance-criterion cells it renders.
- [ ] **The removal grep ran** for any removal or rename (§7), and the vanished slugs are named.
- [ ] **Rendered once**: `bun run build:docs`, then `sovrium docs <section>/<slug>` read end to
      end as the weakest reader would: does it know what to call, what to write and what is
      refused, from this article alone?
