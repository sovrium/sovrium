# Docs Sync Contract

> **The manual in `src/` IS the documentation.** The annotations, the `*.docs.md` fragments
> and `src/docs/**` are the source; the website is a **derivative** of it and never the
> place a fix is made. The website is maintained separately
> ([ADR-038](../docs/architecture/decisions/038-business-apps-leave-the-engine-repo.md)) and
> generates its English docs from `sovrium docs --export`. Nobody "fixes the docs on the website"
> for a product behaviour: the fix goes in the fragment or the annotation HERE, and the site
> follows. The French text is authored there.

**The manual's reader is an AI**: the non-technical owner of an app
describes their business to an AI, and the AI reads the manual to change the app for them. The
reader to design for is the weakest supported model, with 8K to 32K tokens of context. A wrong
article is therefore not a confused visitor: it is a wrong change made to someone's app. The
article shape that follows from it is `reference-prose.md` §2.

Everything below follows from that, and the six agent charters that point here state it
verbatim. The rule this file exists to enforce: **when the config surface or a user-facing
behavior changes, the prose changes with it.**

Since [ADR-035](../docs/architecture/decisions/035-documentation-co-located-with-code.md)
that sentence has TWO halves, and they have different mechanics:

| Half | Where | When |
|---|---|---|
| **The manual** — an Effect annotation on the option's node, a `<feature>.docs.md` beside the code, an article under `src/docs/` | inside `src/`, shipped in the binary, read offline by `sovrium docs` | **the SAME commit as the code.** There is nothing to pair: the prose is on a product path and travels with the change |
| **The website** — the published EN (generated) and FR (authored) trees | the website's own repository | on that repository's own schedule, after the release that carries the manual change. Nothing in THIS repository writes it |

The English website tree was generated in THIS repository, by `bun run build:website-docs`
and held byte-equal by `Docs Payload Drift`, from ADR-035 Phase 4 until ADR-038 moved the
website out. Both retired here; the generator's renderer did not — it is
`src/application/use-cases/admin/docs-site-export.ts`, and `sovrium docs --export <dir>` is
how the website reaches it. So there is still no English article to write: write the
fragment or the annotation, and the site regenerates it.

The manual half is short, because its whole design is that there is little machinery: a
deleted node deletes its documentation. A fragment that moves or disappears is NOT caught by
`tsc` — `src/docs/docs-fragments.d.ts` declares `module '*.docs.md'` with a wildcard, which
types any path, existing or not, so `bun run typecheck` stays green over a manifest importing a
fragment that is not there. The real guard is Bun's module load: `src/docs/docs-structure.test.ts`
("every article body resolves to a fragment that exists") and `bun run build:docs` both import
the manifests and fail on the missing file. A fragment written outside a declared directory, or
a declared directory left without one, is `Doc File Presence`'s finding.

This is a cross-agent contract. Six agents carry a short duty that points here;
the detail lives here once so it can be corrected in one place.

- `product-specs-architect` — **owner of the manual's CONTENT**: the annotations, the
  fragments, the `src/docs/<area>/` articles, and the `stories:` / `documents:` entries of
  the section manifests. Drafts the prose with the RED spec, lands it at GREEN
- `spec-implementer` — **writes** the annotation and the fragment in its own GREEN commit
  (product path, nothing to pair) and runs `bun run build:docs`; lands and corrects a
  supplied draft rather than silently dropping the delta
- `codebase-refactor-auditor` — **moves** a `*.docs.md` with the code it describes and
  updates its `DOC_BEARING_DIRECTORIES` row; ships the delta when a refactor changes a
  behaviour or a default; detects orphaned prose on rename/removal, and never treats a
  fragment as dead code
- `product-surface-pilot` — `src/admin/**/*.docs.md`; the French twins and the docs zone's
  IA, nav and voice are maintained in the website's own repository
- `repo-toolchain-architect` — owns the payload generators, the manifest SHAPE, and the
  GATES and their baselines — never the prose
- `agent-maintainer` — owns no prose; it **reviews the six-way split itself**, and flags
  the stale shapes listed in the skill `reviewing-agent-configs` (docs described as living in
  a website tree of this repository, which has none, an
  instruction to hand-edit the generated EN tree, a `docs(website):` commit demanded of the
  MANUAL half, or `spec-implementer` still told it never writes documentation)

## Why this exists

Removal and rename commits reliably clean up code and specs but not published prose.
`sovrium agents install` and `sovrium agents list` stayed documented as working commands
after both were removed; a reader following the docs got `Unknown command`.
`scripts/drift/check-docs-cli-commands.ts` was written to make that specific class fail at
commit time — read its header, it is the incident report.

That guard covered **CLI invocations only** when it was written, and the paragraph here
used to say that nothing mechanical checked whether a schema option was documented. That
is no longer true, and the list is worth knowing before you rely on this contract by hand:

| Gate | Asks |
|---|---|
| `Doc Annotation Census` | does every option carry a `description`? Enforcing since 2026-09-23, at zero of 6,778, with no ignore list |
| `Doc File Presence` | does every declared doc-bearing directory hold a `*.docs.md`, and does every fragment sit in a declared directory? Enforcing, both directions |
| `Docs CLI Command Drift` | does every documented `sovrium <cmd>` still dispatch? |
| `Docs Schema Vocabulary Drift` | does every documented `type:` value still exist? |
| `Docs Config Fence Drift` | does every published config fence still decode? |
| `User Story → Docs Coverage` (Tier 2) | is every implemented story cited by exactly one article? |
| `Docs Readability` | does each article fit its retrieval budget (about 4 KB, a use case 2 KB, a section 2 KB), hold a copyable example and open with its intent line? Report-only, shrink-only baseline |

All three `Docs …` gates walk the in-binary manual — `DOCS_ROOTS` in
`scripts/lib/docs-corpus.ts`, which also held the website tree until ADR-038. Whether the
published site still matches the manual is checked in the website's repository. What still has no mechanical check is
whether a description is CORRECT — that a documented behavior still matches the behavior.
That half is this contract.

## The surface

### The manual (inside `src/`)

| Concern | Reality |
|---|---|
| Annotations | `description`, `defaultNote`, `howTo` on the option's own Effect node. **A description carried by one of a node's own `checks` counts as the node's** — `Schema.Finite` and `Schema.Int` ARE checks, so `annotate` after one has nowhere else to land. For NEW prose put `description` BEFORE the checks anyway: a check-carried one reaches the AST but reaches `app.json` unreliably or not at all |
| Fragments | `<feature>.docs.md` beside the code, one per feature. `<!-- sovrium:options XSchema depth=N -->` expands its option table at read time — never hand-write one. Shape (`reference-prose.md` §2): the intent line ("Use when the person asks: …"), the operation, the minimal config, constraints as flat lists, how to prove it live, related use cases; self-contained, about 4 KB at most (`Docs Readability`). Rationale and history are cut. An existing `:::details` block is printed in full by every `sovrium docs` output (ADR-035 A7); new prose adds none |
| Cross-cutting | `src/docs/<area>/*.md`, where `<area>` is `get-started`, `guides` or `operations`. A guide carrying a `sovrium:options` directive is a finding: that is duplication in its observable form |
| Use cases | `src/docs/use-cases/<slug>.md`: one request a person makes, linked to the config and the engine features that answer it, about 2 KB and at most 100 lines. Shape: `reference-prose.md` §2a. Registered in a section manifest like any article, and carrying no directive |
| Manifests | `src/docs/sections/<section>.ts`. `body` is imported `with { type: 'file' }`, `documents` BY VALUE so a deleted schema fails `tsc` here, `stories` names the user stories the Behaviour block renders from |
| Language | **English only.** `--lang` is reserved and refuses anything but `en` |
| Public prose | These files ship in the binary VERBATIM. No `DEC-NNN`, no `ADR-NNN`, no US or spec id, no private host, no customer name. `Docs Internal Reference Drift` refuses one, with no exemption list |
| Payload | `bun run build:docs` regenerates `embedded-docs.generated.ts` and `embedded-docs-behaviour.generated.ts`; `Generated Assets Drift` byte-gates both. **Editing an acceptance-criterion CELL rots the behaviour payload**, which is what makes the manual move with the contract |

### The website (its own repository)

The published site is maintained separately. Two facts are worth keeping here:

- **The EN frontmatter comes from HERE.** `title`, `description`, `keywords`, `order` and
  `sidebarLabel` are read off the article's row in `src/docs/sections/<section>.ts`, and
  `section` off the manifest itself. Editing them is a manifest edit in this repository.
- **Reuse an existing `section`** unless the article genuinely opens a new group, and when it does,
  name it in the handoff.

## Trigger conditions

Fires when:

- A new or changed option, property, enum value, or default in **`src/domain/models/app/`** (AppSchema) — this is Sovrium's public config-as-code contract; an undocumented option does not exist to a user
- A **new user-facing behavior reaches GREEN** — an endpoint, a CLI command, a rendered surface, an observable rule someone can act on
- A capability is **removed, renamed, or deprecated** — the highest-risk direction, see below
- A documented **default changes** — silent and easy to miss; a doc asserting the old default is now actively wrong
- A typed edit **operation** is added, renamed, removed or changes its arguments — every article and use case naming it in its Operation section is now wrong, and a small model will call what it reads

Does **not** fire for: internal refactors with no user-visible surface, layer moves,
test-only changes, type-level cleanups, or performance work that changes no behavior.

When unsure, the question is not "did code change" but **"would an AI reading the manual now
be wrong?"** If yes, it fires.

### Timing: never document ahead of GREEN

A schema option exists before the behavior does — `product-specs-architect` designs the
schema, writes `.fixme()` specs, and hands off. Documenting at that moment would publish
a promise the binary does not keep, which is the same failure as stale prose, pointed the
other way. Specs can sit `.fixme()` for a long time.

So the delta is **drafted at handoff and landed when the behavior is GREEN** — and the
two halves land in different commits, by different hands:

1. `product-specs-architect` drafts the annotation or fragment with the RED spec and
   queues it in its handoff to `spec-implementer` — what it must say, and which article
   it will end up in. A draft written before the behaviour exists is a proposal, not
   prose.
2. `spec-implementer` reaches GREEN and **writes the manual half in that same commit**:
   the annotation on the option's node, the `<feature>.docs.md` beside the code, and
   `bun run build:docs` to refresh the embedded payloads. It is the first party able to
   tell whether the queued draft is true, so it lands the draft and **corrects what it
   implemented differently**. There is nothing to pair here — the prose is on a product
   path and travels with the code.
3. Nothing else lands here. The website regenerates its English from the next release
   it pins, and its French is written there against that output.

If GREEN arrives with no queued draft, step 2 still owes the prose; the absence of a
draft is not an exemption, and `Doc Annotation Census` fails the commit that skips it.

**The manifest entry is GREEN-gated too.** An article reaches a manifest's `documents:`, and so
every `sovrium docs --export`, only with the runtime behind it. No gate checks this: the docs gates
ask whether an option is described, never whether anything reads it.

Removal is the exception and runs the other way round: the prose must go **with or before**
the capability, never after. A documented command that no longer dispatches is live
misinformation from the moment the removal ships.

## The commit-split rule

CLAUDE.md's Public Changelog Classification is automatic and derived **from files
touched**: `src/` is a product path and publishes to the GitHub Release notes strangers
read. Its standing rule is *"never mix product and non-product paths in one commit."*

**The manual half has no split to make, and must not be given one.** An annotation and a
`*.docs.md` are on a product path already, so a commit carrying the code and its prose
mixes nothing — both publish, which is correct, because the prose describes the thing that
shipped. Splitting them would reintroduce exactly the drift this arrangement removes: two
commits can be merged apart, reverted apart, or land in different releases, and the second
one is the one that gets forgotten. That is the incident at the top of this file.

## Procedure

### Adding or changing an article

1. **Find the existing home first.** The corpus already covers most of the config
   surface; the option you added almost always belongs in an article that is already
   there. Extending an existing article beats a net-new one — same instinct as
   extending an existing spec.
2. Write the **fragment or the annotation**, never the English article. The article is
   an output; editing it is lost on the next regeneration.
3. Set `title`, `description`, `keywords`, `order` and `sidebarLabel` on the article's
   row in `src/docs/sections/<section>.ts`. Those five become the EN frontmatter on the
   site, and `order` is an unused value inside that section, positioned where the article
   should read — not appended blindly at the end.
4. Run `bun run build:docs` to refresh the embedded payloads, and preview the result with
   `sovrium docs <address>` (or `bun run src/cli/index.ts docs --export <tmp-dir>` to see
   exactly what the site will receive).
5. Write to the reference-prose doctrine in
   [`docs/architecture/patterns/reference-prose.md`](../docs/architecture/patterns/reference-prose.md):
   the article and use-case shapes, the voice, how defaults and environment variables are
   stated, the public-prose bans. The `writing-sovrium-docs` skill is the procedure. Then read two sibling articles in the same section and match
   their shape. `voice-and-microcopy.md` (ADR-045 D8) governs INTERFACE copy — labels, states,
   confirmations — not the manual.

The French twin is written in the website's repository, after the release that carries this change.

### Removing or renaming a capability

The higher-risk direction, and the one that produced the incident above.

1. **Grep the manual for every mention** — the option name, the CLI command, the operation,
   the route, the config key, across `src/**/*.docs.md` and `src/docs/` (use cases included). Prose references live far
   from the article that owns the feature.
2. Amend or delete the FRAGMENT and its manifest row, and run `bun run build:docs`.
3. Say in the handoff which slugs disappeared or were renamed.

## Both locales

The in-binary manual is **English**. `--lang` is reserved and refuses anything but `en`, so
there is no FR fragment and no FR article under `src/docs/`. French is a website property,
written against the generated English, and the parity rule binds in the website's own
repository.

## Verification

- **`bun run quality`** runs the docs guards by default — `Docs Links Drift` (relative `.md`
  links resolve; `--skip-docs-links-drift`), `Docs CLI-Command Drift` (every `sovrium <cmd>`
  in the manual resolves against the CLI dispatch table; `--skip-docs-cli-drift`), the
  schema-vocabulary and config-fence checks, `Doc File Presence` and `Doc Annotation
  Census`. Do not pass a skip flag to get green.
- Know what those guards do **not** cover: absolute `/`-rooted routes and their anchors,
  external URLs, reference-style links, images — and whether a description is CORRECT.
  Green is not proof the delta is right.
- `bun run build:docs` must leave `Generated Assets Drift` green: an edited fragment or
  acceptance criterion changes the embedded payloads.

### Reference-prose review (before a manual change merges)

No gate can ask whether an article reads well or is still true, so `product-specs-architect`
reviews every manual delta on its lane branch before the merge, against the doctrine in
[`docs/architecture/patterns/reference-prose.md`](../docs/architecture/patterns/reference-prose.md).
The checklist is its last section; in short:

1. **Would an AI reading the manual now be wrong?** Every changed default, removed option,
   renamed command and renamed operation is reflected, in the article that owns it, in every use
   case citing it and in every pointer to it.
2. **Shape.** The article opens with its intent line, names only shipped operations, gives a
   config that decodes, lists its constraints flat, and stands alone: nothing in it requires
   another article to be read first.
3. **Voice** per the style guide: present tense, declarative, the owner called "the person", the
   default and its env var stated plainly, no marketing.
4. **No internal ids**: no `DEC-NNN`, `GD-NNN`, US or spec id, private path or customer name.
5. **The removal grep ran**: for a removal or rename, every mention across `src/**/*.docs.md`
   and `src/docs/` is gone, and the vanished slugs are named in the handoff.
6. **Extended, not added**: a new article exists only because no existing one could take the
   prose — and when prose moved, the old home keeps a pointer, not a copy.

## Routing when it is not yours

Detecting the gap is everyone's duty; writing the article is not.

| You detected | Route to |
|---|---|
| An AppSchema option has no `description` | `product-specs-architect` — the annotation is the narrowest tier and is its prose |
| A feature directory has no `*.docs.md` | `product-specs-architect` — it authors fragments |
| An AppSchema option / behavior needs an article delta | `product-specs-architect` — it owns the semantics and authors the delta |
| The MANIFEST shape is wrong, or a gate is mis-scoped | `repo-toolchain-architect` — it owns `src/docs/sections/`'s shape and every gate; the `stories:` and `documents:` ENTRIES stay `product-specs-architect`'s |
| The delta needs a new `section`, tab, nav or search change | the website's own repository and agent: name the change in the handoff |
| A generated EN article is wrong | `product-specs-architect` — fix the FRAGMENT, the annotation or the acceptance criterion here. Never the article: it is an output of `sovrium docs --export` |
| The FR needs a voice pass, or the copy needs craft | the website's own repository and agent; interface copy follows `docs/architecture/patterns/voice-and-microcopy.md` (ADR-045 D8, which superseded ADR-024 in full), reference prose follows `docs/architecture/patterns/reference-prose.md` |
| Published prose is orphaned by a rename/removal | `product-specs-architect` (state the stale slugs + line refs) |
| A drift *check* is missing or mis-scoped | `repo-toolchain-architect` — it owns `scripts/` guards; never edit the validator to go green |

State the gap concretely — file, locale, line, and what is now wrong. A vague
"docs may need updating" is not a handoff.
