# ADR-035: The Manual Lives With the Code — Annotations, `*.docs.md` Fragments, `src/docs/`

**Status**: Accepted. Amended by A1 to A8 below and by [ADR-038](./038-business-apps-leave-the-engine-repo.md): the published English docs are generated outside this repository from `sovrium docs --export`.
**Date**: 2026-09-22
**Decision Makers**: Founder, `repo-toolchain-architect`, `product-specs-architect`
**Amends**: [ADR-034](./034-placement-architecture-one-derivable-home-per-file.md) — the layer manifest gains two DATA trees by exception; a third (`library`) by [A1](#a1-2026-09-23--srclibrary-is-a-third-data-tree)
**Amended by**: [A1](#a1-2026-09-23--srclibrary-is-a-third-data-tree) (2026-09-23) — `src/library/`, the installable catalogue, is a third DATA tree under the same rules as D2 and D8, plus a lazy-load invariant neither of the first two needed; [A1.5](#a15-2026-09-24--the-generated-operation-sets-and-their-loader) (2026-09-24) — the generated operation sets, their loader contract and their gate
**Related**: [ADR-022](./022-admin-dashboard-operational-data-console.md), [ADR-020](./020-monetization-free-selfhost-paid-hosting.md), [ADR-010](./010-testing-trophy-strategy.md), [ADR-013](./013-ecoconception-as-platform-property.md)

---

## Context

The platform documentation was 217 EN + 217 FR articles stored with the published
website, kept in step with the code by a human contract (`.claude/DOCS-SYNC.md`
D1–D3) and three subtractive drift gates. What that arrangement delivered,
measured:

| Measured                                                | Value                                                                                  | What it means                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Articles with exactly ONE owning source directory       | 153 / 217, 74.4 % of bytes                                                             | three quarters of the manual is already about one directory, and is stored nowhere near it |
| Articles spanning several directories / cross-cutting   | 32 / 28                                                                                | a thin shared tree is needed, and it is small                                              |
| EN corpus composition                                   | 37.6 % markdown tables, 10.7 % config fences, 51.7 % narrative                         | over a third of the corpus is a table a machine could render                               |
| Schema properties carrying a `description`              | 5,663 / 6,822 (83.0 %)                                                                 | the annotations are most of the way there already                                          |
| Defaults documented in prose vs published by the schema | 156 vs 42                                                                              | prose is the authority for 114 defaults nothing checks                                     |
| Feature-organised prose that already exists             | `docs/user-stories/as-developer/` 6.0 MB; JSDoc inside `src/domain/models/app/` 1.9 MB | the work is CONSOLIDATION, not authoring                                                   |
| Markdown under `src/` today                             | 0 files                                                                                | co-location costs nothing to start                                                         |
| `sovrium.com/llms-full.txt`                             | ~3.8 MB — EN + FR + both changelogs                                                    | unusable as an agent's reference, because `generateLlmsFullTxtContent` runs per locale     |

The shape of the problem is not that the articles are wrong. It is that
**nothing binds a paragraph to the thing it is true of.** A schema option can be
deleted and its paragraph survives; a paragraph can be written and no gate asks
whether the option exists. `Docs CLI Command Drift`, `Docs Schema Vocabulary
Drift` and `Docs Config Fence Drift` each close one slice of that, and all three
are subtractive — they catch prose describing something that is gone, never
prose that was never written.

And a binary shipped to an operator with no network carries no manual at all.

## Decision

**Documentation lives as close to the code it describes as possible, ships
inside the binary, and is written in the same commit as the code.**

### D1 — The placement rule

**A paragraph goes to the narrowest thing it is true of.**

| True of…                                                                                         | Home                                                                                                | Guarantee                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| one option                                                                                       | an Effect annotation on that node: `description`, `defaultNote`, `howTo`, `examples`                | deleting the node deletes its doc; `Schema Option Census` + the annotation census                                                                                                         |
| one feature (a schema property directory, a component/field category, a CLI verb, an admin page) | `<feature>.docs.md` beside the code, with `<!-- sovrium:options XSchema depth=N -->` for its tables | `Doc File Presence` (declared denominator, both directions); a fragment moved or deleted fails ~~`tsc`~~ the unit suite and the module load through the manifest import (corrected by A5) |
| a workflow spanning features (get-started, guides, operations policy)                            | `src/docs/{get-started,guides,operations}/*.md` — the only non-co-located prose, small and named    | a guide containing a `sovrium:options` directive is a finding: duplication in its observable form                                                                                         |
| the project rather than the software                                                             | the website                                                                                         | out of the binary                                                                                                                                                                         |

Fragment links point only at sibling source files or manifest-guaranteed article
anchors — they are link-gated in-source and rendered elsewhere. Fragments are
**public prose**: no `DEC-NNN`, no spec IDs, no private address, no customer
names, enforced by a fail-closed check (D7).

This rule is reproduced verbatim in `.claude/rules/layout.md`, which loads
automatically under `src/**`. An ADR a reader cannot act on is a memo.

#### D1a — A description on a node's own `checks` IS the node's description

_Amended 2026-09-22, measured on `effect@4.0.0-rc.108`._

The narrowest tier above says "an annotation on that node", and Effect 4 makes
that phrase ambiguous in a way the first draft did not anticipate.
`Schema.Finite`, `Schema.Int` and every other refinement are **checks on a base
node**, not nodes of their own — `Schema.Finite` is a `Number` carrying one
`isFinite` filter. So `Schema.annotate` piped after one lands on
`ast.checks[0]` and on no node:

```
Finite.pipe(annotate({description}))           ast.annotations = null
                                               ast.checks[0].annotations.description = "…"
String.pipe(annotate({description}), check(…))  ast.annotations.description = "…"
```

Of 300 undescribed nodes sampled under `AppSchema`, **286 were exactly that
shape** — written correctly by an author who had no other place to put them.
Reading them as gaps produced a census of 627 undescribed options against a
real figure of 43.

**The rule: a description carried by a node's own `checks` counts as the node's
description**, for the census and for the walker `sovrium docs` reads. It is
safe for the same reason the whole annotation tier is: a check cannot outlive
its node, so deleting the node deletes the prose with it — the one guarantee
this ADR exists to buy. The alternative was to un-sugar 286 sites into
`Number.pipe(annotate, check(isFinite))`, which would churn the byte-gated
`app.json` and buy a reader nothing.

Both readers implement it through ONE function, `proseAnnotationOf` in
`src/domain/models/app/design/type-introspection.ts`, so the gate and the
manual cannot come to disagree about what "described" means.

**What this does NOT resolve, and why the census keeps printing it.** The AST
and the published `app.json` still diverge here: a `makeFilter` emits no JSON
Schema node for a description to land on, and a structural check buries it in
`allOf[last]`. `sovrium docs` reads the AST and sees the prose; a config
author's editor reads `app.json` and may not. So the advice for NEW prose is
unchanged — **`description` BEFORE the checks, `identifier` after them** — and
`Doc Annotation Census` prints a report-only `described-via-check: N` on every
run rather than declaring the class closed. It read 584 when this landed.

### D2 — `docs` and `admin` are layers by EXCEPTION, and ADR-034 says so

`LAYER_CHILDREN` in `eslint/layout.ts` gains two entries:

```ts
docs: ['sections', 'get-started', 'guides', 'operations'],
admin: ['config', 'assets'],
```

(As written on 2026-09-22. `admin` has since gained `design` — the console's Claude Design
reference — so the live entry is `['config', 'assets', 'design']`; `LAYER_CHILDREN` in
`eslint/layout.ts` is the authority, not this block. A1, A2 and A4 added `library`, `skills` and
`templates`.)

Neither is a layer in the dependency sense the other five are. Nothing flows
through them and the arrow `Presentation → Application → Domain ←
Infrastructure` does not gain two nodes. They are **trees of DATA the binary
ships**, and they are declared in the manifest for a mechanical reason: this
wave closes a fail-open in `layerManifest` (`scripts/drift/check-layout.ts`),
which returned `[]` when `LAYER_CHILDREN[layer]` was `undefined` — so the one
rule whose job is to refuse an undeclared home said nothing at all about a whole
new top-level tree. Measured at the time of the fix, `src/` held exactly the
five declared layers, so the rule enforces from the commit that lands it, and a
sixth tree cannot appear without being written down.

Both are `status: 'target'` in `PINNED` and in `DIRECTORY_POLICY` until the wave
that creates them. `eslint/layout.test.ts` holds the ratchet in both directions:
a declared-but-absent layer must carry a `target` pin, and exactly five layers
exist on disk today — so the wave that creates `src/docs/` fails the test until
it flips the rows.

### D3 — The console lives in `src/admin/`

Every piece of code the binary ships lives under `src/`, the console included: an
`app.ts` and a `config/` tree authored in exactly the declarative surface an
operator authors. The `admin-config` boundary element (D8) holds what it may
import: type-only, `domain-app-root` and `domain-feature`, nothing else. It is a
product path by construction, since `PRODUCT_PATH_PREFIXES` in
`scripts/release/analyze-commits.ts` holds `src/`.

### D4 — The in-binary manual is ENGLISH ONLY

`--lang` is accepted and refuses anything but `en`, by name. French stays
authored with the published site, against the generated EN.

The reason is the byte budget and the honesty of parity. An EN+FR payload
doubles what every operator downloads for a translation most of them will not
read, and a translated manual that drifts is worse than one that is absent —
`sovrium.com/llms-full.txt` is the worked example, at 3.8 MB of EN + FR +
both changelogs. Reserving the flag rather than omitting it is what makes a
future FR payload an addition rather than a breaking change.

### D5 — Tables are expanded at READ time; env vars never are

37.6 % of the EN corpus is markdown tables, and almost all of them are option
tables derivable from the schema. A fragment therefore carries a directive —
`<!-- sovrium:options XSchema depth=N -->` — and `sovrium docs` expands it
against the live Effect AST when the article is read. An unknown identifier is a
refusal by name, never a silently empty table.

**Environment variables are the exception, and the exception is measured.**
`src/domain/models/process-env/eco/eco-levers.ts` writes its eight `ECO_*` levers
out by hand and its own header says why: two of the eight have no parser module
in that directory (`ECO_AI_PROVIDER_PRECEDENCE` parses one directory over;
`ECO_FORM_ANALYTICS` had no parser at all until one was extracted for the
panel), so enumerating the directory yields **six rows that all look entirely
correct** — plausible names, plausible values, plausible provenance — while
silently dropping two real levers. Nothing about the result looks wrong. Env-var
tables in the manual are hand-written for exactly that reason, beside
`src/cli/commands/env-example-template.ts`.

### D6 — The TypeScript 6 ambient shim, and the three facts behind it

`src/docs/docs-fragments.d.ts` declares:

```ts
declare module '*.docs.md' {
  const path: string
  export default path
}
```

Three things were measured on 2026-09-22 against this repository's TypeScript
6.0.3 and Bun 1.4.2, and each one changes what the shim has to be:

1. **The import SITE parses fine under TS 6.** `import body from './x.docs.md'
with { type: 'file' }` produces exactly one diagnostic — `TS2307: Cannot find
module` — which is what the shim above removes. The earlier reading, that the
   attribute syntax itself does not compile under TS 6, is wrong.
2. **What is TS 7.1-only is the ambient PATTERN keyed by an attribute** —
   `declare module "*" with { type: "file" }`, the form
   `node_modules/bun-types/ts7.1/import-attributes.d.ts` uses and which its own
   header says "older compilers reject … even with `skipLibCheck`". Keying the
   shim on the EXTENSION instead sidesteps that entirely, and was verified to
   typecheck clean under TS 6 both with and without the attribute at the import
   site.
3. **The attribute is load-bearing at RUNTIME, and its absence fails silently.**
   Measured with Bun: no attribute renders the markdown to HTML
   (`"<h1>probe</h1>\n"`), `with { type: 'text' }` yields the raw source, and
   `with { type: 'file' }` yields the absolute path. All three satisfy a
   `const path: string` shim, so a fragment imported without the attribute
   typechecks and quietly becomes rendered HTML. `src/docs/docs-structure.test.ts`
   asserts the shape of what is imported; the shim cannot.

`boundaries/dependencies` was probed in the same session and **skips a `.md`
specifier entirely** — with or without the attribute, no `no-unknown` finding
and no parse error. The manifest tree therefore needs no boundary exception for
its fragment imports.

### D7 — Fragments are public prose, and a fail-closed canary says so

A fragment is read by someone who has no checkout. Rather than redact prose written
to be read, fragments are held to the public standard at authoring time, by a
**fail-closed content canary** over `src/**/*.docs.md` and `src/docs/**/*.md`. A
fragment containing `DEC-001` fails. (As decided it ran when the release was
published; since A5.2 and A8 it is `Docs Internal Reference Drift`.)

This is the same rule CLAUDE.md already states for product-commit descriptions —
"write for a stranger" — applied to the other thing that ships.

### D8 — The two boundary element types land WITH their trees, not before

`docs-manifest` (`src/docs/**/*`) and `admin-config` (`src/admin/**/*`) are
**not** declared in this wave, and the reason is mechanical rather than
cautious. `Boundary Pattern Liveness`'s `pattern-matches-nothing` assertion is
ENFORCING with no ignore list and must not acquire one; it was run against a
scratch declaration of both types on 2026-09-22 and reported:

```
Boundary configuration has 2 dead reference(s).
  pattern-matches-nothing  docs-manifest
    `src/docs/**/*` matches no governed file. …
  pattern-matches-nothing  admin-config
    `src/admin/**/*` matches no governed file. …
```

A `target`/`current` mechanism would not help: the gate resolves the REAL
config, so an element gated out of the config is an element ESLint does not have
either — the machinery would be dead weight around a no-op. So the declarations
land in the change-set that creates each tree, and are written here so that
change-set has nothing to invent:

```ts
// BEFORE any parent pattern that could capture them.
{ type: 'docs-manifest', pattern: 'src/docs/**/*', mode: 'file' },
{ type: 'admin-config',  pattern: 'src/admin/**/*', mode: 'file' },
```

with these allow rules:

- **`docs-manifest`** — the `CLI_ALLOWLIST` reach (domain models, application
  use-cases, and the `logging` / `egress` / `process` / `assets` / `server` /
  `config` / `css` infrastructure areas), so `ref(XSchema)` and the admin-preset
  import resolve, plus `admin-config` **type-only**.
- **`admin-config`** — `domain-app-root` and `domain-feature`, **type-only**,
  and nothing else. That is what makes "config DATA, not a fifth home for logic"
  a property rather than a claim, and it is the assertion `check-admin-config-only.ts`
  can then retire — which it did, on the commit that landed the tree.

  **Plus a self-edge, which this design did not anticipate.** `mode: 'file'`
  makes every file its own element INSTANCE, so `app.ts` importing its own page
  modules is an `admin-config -> admin-config` dependency and was refused: same
  TYPE is not same ELEMENT. It is a second rule rather than a third entry in
  the list above, because `dependency: { kind: 'type' }` applies to a whole
  allowance and `app.ts` composes those modules BY VALUE into `pages[]`.

- **`cli-command → docs-manifest`**, for `sovrium docs`.

Both types also need a depth-2 claim so `depth2-dir-unclaimed` stays at zero,
and both must be pinned in `eslint/boundaries.config.test.ts` in the same
change-set.

### D9 — The coverage contract: every implemented feature is documented

The product contract chain already exists and is machine-readable:
`docs/user-stories/FEATURES.md` (a `Status` column) → user stories (`## US-<AREA>-<NAME>:`
headings) → acceptance-criteria tables naming spec IDs → `specs/**`.
`scripts/progress/check-progress.ts` parses all of it. The manual plugs INTO
that chain rather than beside it.

| Rule                                                                                                                        | Mechanism                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A feature is **implemented** when its user story has ≥ 1 acceptance criterion whose spec is authored and not `test.fixme()` | derived by the existing progress parser; never a hand-kept list                                                                                                     |
| Every implemented story is cited by **exactly one** article, via `stories: ['US-…']` in the section manifest                | a new Tier-2 analysis, error severity under `--strict`; an uncited implemented story and a `stories:` entry naming an unknown ID are both errors                    |
| Every `FEATURES.md` row with Status `Covered` maps to a cited story                                                         | transitive check in the same analysis                                                                                                                               |
| Each article's **Behaviour** block is generated from the ✅ acceptance criteria of its cited stories                        | the Criterion cells are already user-facing and already reconciled against test titles by Tier 2; `fixme` rows are omitted from the binary and listed in the census |
| The story → article map ships in the binary                                                                                 | `generate-embedded-docs.ts` emits it, byte-gated by `Generated Assets Drift`, so editing an AC cell regenerates the payload in the same change-set                  |

**What this does not prove, stated plainly.** A ✅ means _the spec is authored
and is not `test.fixme()`_. `bun run progress` never runs Playwright. "Passing"
remains what the CI E2E run asserts, and a wrong criterion still ships if its
spec is wrong. The build-time signal is presence, not correctness.

### D10 — `docs/user-stories/` stays as the product contract

It is not moved, not deleted and not duplicated. It is **harvested**: the
user-facing half of a story becomes fragment prose, the acceptance criteria stay
where `bun run progress` reads them, and the article cites the story by ID. The
same applies to the JSDoc inside `src/domain/models/app/` — its user-facing half
moves to the fragment, its design rationale stays in the code.

The workflow line in `docs/user-stories/README.md` becomes:

> FEATURES.md (what) → User Stories (why + AC) → Schemas (how) → Tests (validates) → Docs (the article cites the story)

## Consequences

**A deleted option deletes its documentation.** That is the whole point of the
annotation tier, and it is the one guarantee the current arrangement cannot
offer at any price.

> **Corrected by A5:** the typecheck does NOT catch this; the wildcard shim accepts any
> `*.docs.md` path. The paragraph below is kept as ratified; read "`tsc`" as the unit suite
> and the module load.

**A `docs:` commit can now fail `tsc`.** A fragment deleted without its manifest
row is a missing module, because the manifest imports `body` by path. This is a
feature — it is the mechanism that makes "moved or deleted" impossible to do
quietly — and it is a cost: documentation edits join the typecheck gate.

**The website's EN docs directory becomes a generated output.** It is rendered
from the binary's manual by `sovrium docs --format md`, byte-compared by a
`Docs Payload Drift` row, and added to `.prettierignore` because Prettier pads
generated tables. The four `project` articles are allow-listed and stay
hand-written; they are about the project rather than the software, which is row
four of D1.

**FR parity becomes a one-way binding.** `.claude/DOCS-SYNC.md` D2 stops
meaning "write both" and starts meaning "the FR tracks the generated EN".

**Markdown enters `src/`, and the scanners had to be told.** `Layout Drift`
walks `.md` under `src/` (and deliberately NOT under `scripts/`, which already
holds three uppercase-stemmed READMEs that `non-kebab` enforces against);
`Path Reference Drift` reads the two in-source shapes; the three docs gates take
a `DOCS_ROOT` list. Every other scanner — the Tailwind harvest, ESLint, Knip,
`Test File Presence`, the Span Census — filters to `.ts`/`.tsx` and is unaffected
by construction.

**A fragment is a sibling, not a member.** `*.docs.md` is exempt from
`DIRECTORY_POLICY`'s `require`/`forbid` and from `MIN_FILES_PER_DIR`, exactly as
`*.test.ts` is, and for the same reason: it is prose ABOUT the file beside it. It
is NOT exempt from naming — `_intro.docs.md` is `non-kebab` — and it carries a
200-line ceiling, because a fragment documents one thing and the second thing has
its own file to sit beside.

**`.claudeignore` is deliberately not extended.** The fragment corpus starts
empty; the threshold for excluding it from passive context is roughly 500 KB, and
that is a decision for the wave that crosses it.

## Alternatives considered

**Keep the website as the source and generate nothing.** This is the status quo,
and its failure mode is measured: 156 defaults documented in prose against 42
published by the schema, and three gates that can only catch prose describing
something that is gone. It also leaves the binary with no manual.

**Generate every table, including env vars.** Rejected on the `eco-levers.ts`
evidence in D5 — a directory enumeration produces six plausible rows and drops
two real levers, and nothing about the output looks wrong.

**One tree, `src/docs/`, holding everything.** Rejected because 74.4 % of the
corpus is already about exactly one directory, and a central tree re-creates the
binding problem this ADR exists to solve: the paragraph and the thing it is true
of are in different places, and only a convention holds them together.

**Redact markdown on the way out, as comments then were.** Rejected in favour of D7:
scrubbing prose written to be read is the wrong direction, and a redaction that
fires on a public document is a document nobody can use. Holding fragments to
the public standard at authoring time, with a fail-closed canary, costs nothing
when the rule is followed and fails loudly when it is not.

## Amendments

### A1 (2026-09-23) — `src/library/` is a third DATA tree

**Decision makers**: Founder (the library programme and its install model),
`repo-toolchain-architect` (placement, boundaries, gates).

**What it is.** The founder approved a catalogue of preconfigured UI blocks,
connections and automation recipes an operator browses in `sovrium docs` and
copies into their own config with a new `sovrium library` command. The founder's
install decision fixes the shape of the data: **copy-in and wire** — the entry
becomes a fragment file the operator owns, and `app.yaml` gains one validated,
sha256-guarded `$ref` line. An entry is therefore a typed config FRAGMENT plus
metadata. It is never executed at install time, and nothing in it runs until
the operator's own config runs it.

**Why it lives under `src/`, beside `docs` and `admin`.** For the reasons D2 gave
for those two, plus one of its own:

- **It ships in the binary.** The catalogue has to work offline and on an
  air-gapped host, like the manual. So it has to be compiled in, and ADR-035 D3
  already placed everything the binary ships under `src/`.
- **It is data, not a layer.** Nothing flows through it, and the `Presentation →
Application → Domain ← Infrastructure` arrow does not gain a node.
- **It is free.** ADR-020 D1 forbids gating operator-side compute, and a local
  copy-in of a file the operator then owns is exactly that. The "config-code-only"
  line of ADR-022 A8 is untouched: `library add` writes the operator's FILE, the
  same class of act as `sovrium init`. It is not a config-mutation transport.

#### A1.1 — The manifest entry

```ts
library: ['manifest', 'block', 'connection', 'recipe', 'generated'],
```

- **`block/`, `connection/`, `recipe/`** hold **one file per entry, named by its
  slug**, so the entry id `connection/qonto` IS the path `connection/qonto.ts`.
  The optional prose sits beside it as `qonto.docs.md`. The files are flat on
  purpose: a directory per entry would hold one file and a fragment, which is the
  shape `singleton-dir` exists to flatten. The three are declared children of the
  layer, so the `MIN_FILES_PER_DIR` floor does not apply to them.
- **`manifest/`** holds the entry shape (`define.ts`, `defineLibraryEntry`) and
  the **catalogue**. The catalogue is the one module anything outside the tree may
  import. Neither sits loose at the layer root: `loose-file-in-slug-parent` would
  refuse both, and neither has the outside authority naming its position that
  justified pinning `src/admin/app.ts`.
- **`generated/`** holds machine output: the per-provider operation tables of the
  plan's Route B (see [A1.5](#a15-2026-09-24--the-generated-operation-sets-and-their-loader)).
  It gets **no `DIRECTORY_POLICY` row**, because its files are
  `.json.gz` and the layout walk reads `.ts`/`.tsx`/`.js`/`.md` only. A row over a
  shape the walk never produces would read as enforcement and govern nothing.
  That tree is held instead by its own generator's drift gate, which lands with
  the generator.
- **`bundle`** (Phase 2) joins the list with the first bundle, not before.

`PINNED` gains `src/library/manifest/catalogue.ts` as a **`'target'`** row. The
catalogue holds one literal lazy-import line per entry, so its length IS the
entry count (the argument that once pinned `action-union.ts`, retired since that union is derived from its schemas). It is also the stable
path the two permitted callers import. `DIRECTORY_POLICY` gains four
**`'target'`** rows, one per directory, so each flips with its own directory. A
brace glob over all four would root at `src/library/` and force all four flips the
day any one of them lands. Every row uses `require: []` plus
`forbid: ['*-routes.ts', '*-live.ts', '*.tsx']`: an entry is data, so it has no
route, no Live layer and no browser code.

#### A1.2 — The lazy-load invariant, and who may import the tree

`docs` and `admin` did not need this. The library does, because it grows without
bound: about 80 entries are planned for Phase 1, and in Phase 2 generated operation tables
the plan budgets at up to 1.5 MB compressed.

1. **Two runtime callers, both lazy.** Only the `library` commands
   (`library*.ts` under the CLI's `commands/`) and the docs renderer (the
   `docs-render.ts` beside them) may import the tree, and each does so through
   `await import()` of the catalogue inside the handler that needs it. The CLI
   dispatcher already reaches every command lazily, so neither module is loaded
   by `sovrium start`.
2. **No other importer, including the docs manifests.** No docs section
   manifest, no application use-case, no presentation module and no
   infrastructure module may import `src/library/`. Two consequences follow:
   - **The library's articles and its search corpus reach the manual at BUILD
     time.** `scripts/build/generate-embedded-docs.ts` is to walk the catalogue and
     render them into the embedded payload, which sits outside the boundary
     graph as `scripts/` does. A `src/docs/sections/library.ts` that imported the
     catalogue would put the whole tree behind every importer of the section
     registry.
   - **A use-case receives an entry as DATA.** `library add` loads the entry
     through the catalogue and passes its fragment to the application layer as a
     parameter. The write path (`_config_write_file`, `ConfigGraphOverlay`) never
     learns the catalogue exists.
3. **Every import specifier is a literal.** A template-literal
   ``import(`../connection/${slug}`)`` is not followed by the bundler, so the
   entry is missing from the compiled binary and nothing fails until a user asks
   for it. A `readdir` over the tree fails the same way, because the binary's
   module paths live under `$bunfs`. The catalogue is therefore an explicit list,
   and the library's own drift gate reconciles that list against the directory in
   both directions.

**Enforcement, and its honest limit.** `boundaries/dependencies` reports an
`import()` exactly like a static import (the note above `CLI_ALLOWLIST` in
`eslint/boundaries.config.ts` records the measurement). So the boundary rules
below decide WHO may import the tree, but they cannot decide HOW. The laziness
is held by a **boot probe**: a child-process module-registry count after a real
boot, with a positive control, matching `[/\\]src[/\\]library[/\\]`. It
follows the `src/infrastructure/assets/embedded-docs-boot.test.ts` pattern and
lands with the first entry.

#### A1.3 — The boundary element types land WITH the tree, not before

This follows D8, for D8's reason. `Boundary Pattern Liveness` fails a pattern
matching zero files and has no ignore list, and neither element below has a file
to match today. They land in the change-set that creates the first entry and its
first caller, and are written here so that change-set has nothing to invent.

Two elements. `cli-library` goes **before** the `cli` element, which would
otherwise claim its files. `library-catalogue` goes at the end of the list,
beside `docs-manifest` and `admin-config`, after any pattern that could capture
it:

```ts
{ type: 'cli-library',       pattern: 'src/cli/commands/library*.ts', mode: 'file' },
// … the existing `cli` element …
{ type: 'library-catalogue', pattern: 'src/library/**/*',             mode: 'file' },
```

Allow rules:

- **`cli-library`** → `[...CLI_ALLOWLIST, t('library-catalogue'), t('cli-library')]`.
  This is the CLI reach, plus the tree, plus its own siblings.
- **`t('cli-library')` joins `CLI_ALLOWLIST`**, beside `cli-database`, so that the
  dispatcher can name the verb. This is safe, and it matters
  why: the reach is granted to the CLI TIER, and the tree is reached only THROUGH
  that tier's own rule.
- **The docs renderer, PATH-scoped**:
  `{ from: [{ type: 'cli', path: 'src/cli/commands/docs-render.ts' }], allow: { to: [t('library-catalogue')] } }`.
  It is path-scoped for the reason the `domain-runtime` rule is: giving the whole
  `cli` type that edge would hand it to `start.ts`.
- **`library-catalogue`**:
  - → `t('library-catalogue')` **by value**. This is the self-edge: `mode: 'file'`
    makes every entry its own element instance, and entries call
    `defineLibraryEntry` while the catalogue imports every entry. The D8
    precedent measured this for `admin-config`.
  - → `[t('domain-app-root'), t('domain-feature')]` **type-only**, so that a
    fragment is typed as an `AppEncoded` partial and nothing at runtime.
  - → `{ dependency: { source: '**/*.docs.md' } }` for the co-located prose, as
    for `docs-manifest`.
  - Nothing else. An entry that needs to decode, fetch or compute has moved into
    code, and belongs in a use-case.

No other rule may name `library-catalogue`. Its absence from every other `to`
list IS the invariant of A1.2, and `boundaries/no-unknown-files` guarantees the
tree cannot land without the element.

As in D8, both elements need a depth-2 claim so `depth2-dir-unclaimed` stays at
zero, and both are pinned in `eslint/boundaries.config.test.ts` in the same
change-set.

#### A1.4 — What the first-entry change-set must flip, all at once

Together, the gates listed here form the whole checklist. Each item fails on its
own if it is skipped.

| Gate                                                                                | What it demands                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eslint/layout.test.ts` — "every TARGET pin does NOT exist yet"                     | flip the `catalogue.ts` pin to `'current'`                                                                                                                                                                                                      |
| `eslint/layout.test.ts` — "no TARGET row describes a directory that already exists" | flip the `DIRECTORY_POLICY` row of every `src/library/<child>/` directory the change-set creates, and only those                                                                                                                                |
| `eslint/layout.test.ts` — the "layers exist today" list                             | add `'library'` to it and rename the test for the new count                                                                                                                                                                                     |
| `boundaries/no-unknown-files` + `Boundary Pattern Liveness`                         | the two elements and five rules of A1.3, plus their `boundaries.config.test.ts` pins                                                                                                                                                            |
| `Doc File Presence`                                                                 | add each `src/library/<kind>` directory that gains a `*.docs.md` to `DOC_BEARING_DIRECTORIES` in `scripts/drift/check-doc-coverage.ts`, because a fragment in an undeclared directory fails. Every fragment carries at least 200 bytes of prose |
| `File Structure Doc Drift`                                                          | `bun run scripts/build/generate-file-structure-doc.ts` — the flipped rows lose their _(target)_ mark and the new directories enter the generated listing                                                                                        |
| Knip                                                                                | an entry nobody imports is an unused file, so the catalogue and its first caller land in the SAME change-set as the first entry                                                                                                                 |
| the boot probe of A1.2                                                              | lands with the first entry, while it still passes for the uninteresting reason, before the regression it exists to catch can happen                                                                                                             |

**Fragments are public prose** (D7). A library `*.docs.md` ships in the binary
verbatim, so it carries no `DEC-NNN`, no US or spec id, and no customer
name. Provider names are fine, because the founder's decision is names only, and
no logos.

#### A1.5 (2026-09-24) — The generated operation sets and their loader

**Decision makers**: `repo-toolchain-architect` (format, loader, gates). The
founder decisions it implements are the plan's: endpoints are reusable actions
declared as `connections[].operations[]`, generated from vendor OpenAPI rather
than hand-written, carrying functional facts only.

**Where things live.**

| What                                                                                         | Path                                                | Shipped?                    |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------- |
| The vendor specification, when a copy is committed                                           | `scripts/library/sources/<provider>/<file>`         | no                          |
| The vendor specification, when it is not committed (`fetched-at-build`, `no-pinned-address`) | `.cache/library-sources/<provider>/<file>`          | no                          |
| The licence text or notice the vendor's licence requires                                     | `scripts/library/sources/<provider>/LICENSE.txt`    | no (`licenses/` copy: yes)  |
| What was pinned: URL, UTC date, sha256, licence as the vendor states it                      | `scripts/library/sources/<provider>/manifest.json`  | no                          |
| What the spec cannot say: base URL, auth, curated subset, renames, exclusions, pagination    | `scripts/library/sources/<provider>/overrides.yaml` | no                          |
| The operation set                                                                            | `src/library/generated/<provider>.json.gz`          | **yes**, embedded as a file |
| The digest of each set, written by the generator                                             | `scripts/baselines/library-operation-sets.json`     | no                          |
| The loader                                                                                   | `src/library/manifest/operations.ts`                | yes                         |

The overrides are YAML rather than the `overrides.ts` the plan sketched, for two
mechanical reasons: a one-file code directory per provider is a `singleton-dir`
under the layout law, and a module nothing imports by a literal specifier is
unused to Knip. YAML keeps the comments an override needs, and the generator
decodes it through an Effect Schema, so a misspelt key fails rather than being
ignored. `scripts/library/` holds no `.ts`, so the scripts layout walk does not
see it and `SCRIPTS_CHILDREN` does not name it; it is data read by
`scripts/build/generate-library-operations.ts`, the way `scripts/baselines/` is.

**The format.** One gzipped JSON document per provider: `format`, `provider`,
`title`, `docsUrl`, the vendor's `baseUrl`, `auth` and `rateLimit` when the
overrides state them, `source` (pin date, stated licences, file URLs and
digests), `groups` (group → sorted operation names) and `operations`, sorted by
name. **Each operation is a `ConnectionOperation` exactly as an operator writes
it** — no extra key — so `library add` copies one verbatim. Gzip because every
set is embedded in every binary whether or not anyone installs from it; at the
first eight providers the whole corpus is under 100 KB compressed.

**The loader contract** (what the `library` commands and the docs renderer
build on):

1. **Attachment is by slug.** The set `stripe` belongs to `connection/stripe`.
   A set never carries credentials and never installs a connection. `library add
stripe/<name>` requires `connection/stripe` (installing it when absent, as a
   recipe requires its connection) and appends the named operations to that
   connection's `operations[]`. The CONNECTION ENTRY's `baseUrl` is the one
   calls go to; the set's `baseUrl` is the vendor's, kept so the two can be
   compared. An operation id is `<provider>/<name>`; `parseOperationId` splits
   it.
2. **One literal import per provider**, `with { type: 'file' }`, in
   `operations.ts` — the catalogue's rule (A1.2.3) for the same reason: a
   computed specifier is not bundled and a directory listing sees `$bunfs`.
   Importing the module costs one path string per provider; `loadOperationSet`
   reads and gunzips ONE set when called. Verified in a compiled binary: the
   paths resolve under `/$bunfs/root/` and every set loads.
3. **Lazy, from the two permitted callers only** (A1.2 unchanged). The boot
   probe in `src/infrastructure/assets/library-boot.test.ts` gained a second
   positive control that loads a set through the loader, so the matcher is
   proved able to see this path too while `sovrium start` still loads zero
   library modules.
4. **The data is trusted because the gate re-derives it**, not because the
   loader decodes it: `Library Operations` holds every set to its recorded
   digest and its pins and decodes every operation on every run, and
   regenerates each set whose pinned bytes are on the machine
   (`bun run library:fetch-sources`). A caller that wants
   a typed failure at use should still decode the one operation it installs
   through `ConnectionOperationSchema`.

**The gates.** `Library Operations` (`scripts/drift/check-library-operations.ts`,
`--skip-library-operations`) holds the pins, reconciliation, sha256, byte-equal
regeneration, the loader round-trip, decoding, the functional-fact allow-list,
the size ceilings and provenance; its contract is in
`.claude/rules/quality-gates.md`. `Performance Budget Drift` reads the same size
ceilings from `scripts/lib/library-sources.ts`. `Library Entry Validity` admits
`generated/<provider>.json.gz` and nothing else that is not TypeScript or a
fragment.

**What is open, and not decided here.** The founder's licence position on
shipping specifications whose vendor states no licence (four of the first
eight). The runtime of `connection.call` against these operations (placement,
encoding, pagination, backoff) is the implementation row, not this one.
Stripe's list endpoints paginate by "last item id" (`starting_after` plus
`has_more`); the operation schema gained the `lastItem` style for them, and the
generator emits it for all 120 (its search endpoints are detected as cursor
pagination).

### A2 (2026-09-24) — Agent Skills: the fourth data tree

**Decision makers**: Founder (one embedded source of skills, written by `sovrium init`,
refreshed by `sovrium skills`, projected read-only over the config MCP),
`repo-toolchain-architect` (placement, payload, gates).

**What it is.** Sovrium ships prefilled Agent Skills — judgement ABOVE the manual: workflow,
patterns, anti-patterns, design and SEO practice — for the AI a user edits their config with.
They are markdown in the open Agent Skills format: one directory per skill holding a `SKILL.md`
entry file (frontmatter `name` + `description`, a short router body) and one level of
`references/` it loads on demand. They replace the per-template `.claude/agents/app-editor.md`
copies, which had no source of their own and were deleted.

**Why under `src/`.** For D2's reasons and A1's: they ship inside the binary (so `sovrium init`
and `sovrium skills` work offline), they are data rather than a layer, and they are free —
writing a file into the user's project is the same class of act as `sovrium init` (ADR-020 D1).

#### A2.1 — The tree, and the two names a format decides

```ts
skills: [
  'sovrium-app',
  'sovrium-data-model',
  'sovrium-pages',
  'sovrium-automations',
  'sovrium-seo-geo',
  'sovrium-report-issue',
  'sovrium-design',
  'sovrium-security',
  'sovrium-performance',
  'sovrium-agents',
],
```

The first five shipped with A2; `sovrium-report-issue` followed, and the four specialists
(`sovrium-design`, `sovrium-security`, `sovrium-performance`, `sovrium-agents`) were registered
together. The list on disk is `LAYER_CHILDREN.skills`; this block is a copy of it.

`LAYER_CHILDREN.skills` names SKILLS rather than kinds, unlike the three trees before it: every
host discovers a skill as `<name>/SKILL.md` with the directory equal to its `name`, so a grouping
directory between `skills/` and the skill would make it undiscoverable. Adding a skill is a
two-owner change — the prose, and one word in this list.

Two things the format decides are therefore not this law's to decide, and each has a PATTERN
exemption in `eslint/layout-policy.ts` rather than a pin:

- **`EXTERNALLY_NAMED_FILES`** lifts `non-kebab` for the FILE NAME only: `<skill>/SKILL.md`, and an
  eval mock named by its raw MCP tool (`evals/mocks/<server>/browser_snapshot.md`). Not a pin,
  because a pin names one path (this names one per skill) and lifts the size ceiling, which is
  wrong here — the format caps an entry file at ~500 lines and `ceilingForPath` holds it there.
  Directory segments, other trees and case variants (`Skill.md`) still report.
- **`EXTERNALLY_SHAPED_DIRS`** lifts the ≥3-file floor under `evals/`, where
  `claude plugin eval` fixes the layout — a case's `graders/`, a server's `mocks/<server>/` —
  whatever the count. Measured when the tree landed: all 25 new `singleton-dir` findings were
  such directories.

Ceilings: `SKILL.md` 500, `references/*.md` 400, `references/*.generated.md` none (generated).
`layout.test.ts` fails a pattern that matches nothing on disk.

#### A2.2 — A skill is not the manual

`isSkillPath` sits beside `isManualPath` in `scripts/lib/docs-corpus.ts` and does not widen it:
`sovrium docs` never renders a skill, a skill never restates an option list the manual owns (it
points at `sovrium docs <address>`), and no `*.docs.md` lives inside the tree. What the two share is
that both are PUBLIC prose — `isPublicProsePath = isManualPath || isSkillPath` — so the gates about
what prose CLAIMS read both, and the gates about the manual as a DOCUMENT read the manual alone.

#### A2.3 — Embedded as a separate payload, lazily

`scripts/build/generate-embedded-skills.ts` (`bun run build:skills`) writes
`src/infrastructure/assets/embedded-skills.generated.ts`: one `with { type: 'file' }` import per
`SKILL.md` and `references/*.md`, never inlined (the CSS-harvest reason of the manual's payload,
through the shared `scripts/lib/embedded-file-module.ts`). It is NOT folded into
`EMBEDDED_DOCS`. The loader `embedded-skills.ts` is reached by `await import()` only;
`embedded-skills-boot.test.ts` proves neither a server boot nor a top-level import of
`src/cli/commands/mcp.ts` loads it, each with a positive control. `build-binary.ts` regenerates it
and refuses a payload under its byte floor or its skill-count floor.

#### A2.4 — Catalogues are generated; the source carries no version

Hand-kept catalogue text drifts, so the five catalogue references (CLI verbs, field types, the
component catalogue, triggers and actions, SEO options) are rendered by
`scripts/build/generate-skill-references.ts` from the schema annotations, the component catalogue,
the dispatch table and the help text, and held byte-equal by `Generated Assets Drift`. Only
judgement prose is hand-written.

**No product-version literal lives in the tree** — not in a reference, not in a `SKILL.md`
frontmatter. A literal would go stale on every release and turn the drift gate red. The COPY a
user receives carries it: `sovrium skills` stamps `metadata.product-version` from the running
binary through `stampProductVersion`, and the MCP `prompts/get` answer strips the frontmatter.

`Skills Reference Drift` (`scripts/drift/check-skills-references.ts`) holds every checkable claim:
skill directories against the declared list, the frontmatter contract, every `sovrium docs`
address through the real renderer, every config tool suffix against the published set, every
`references/` link, and the generated files. The same change-set folded the skills into `Docs CLI
Command Drift`, `Docs Schema Vocabulary Drift`, `Docs Config Fence Drift` and `Path Reference
Drift`.

#### A2.5 — Public prose, and a public scope

`src/skills/**` ships in the binary verbatim, exactly as D7 says of the fragments. The
content canary is `checkPublicProseTree` (`scripts/lib/public-prose-references.ts`),
selecting files by `isPublicProsePath` — the same predicate the gates use — so a skill naming a
decision record, a story or spec id or a self-hosted forge fails the gate (A5.2, A8). `evals/` is not
public prose and is not read. `PUBLIC_SCOPES` gained `skills`; `src/skills/` was already a product
path. Prose-only edits are `docs(skills):`.

#### A2.6 — No boundaries element, and the declared list as a parameter

The tree is markdown only, so it has no boundaries element type: an element matching no `.ts`
file is exactly what `Boundary Pattern Liveness` fails. D8 applies the day a `.ts` lands under it.

`scripts/build/generate-embedded-skills.ts` does not import `LAYER_CHILDREN`: a build step
depends on no lint configuration. The generator takes the declared list as a PARAMETER; its test,
`Layout Drift` (`layer-child-not-in-manifest`) and `Skills Reference Drift` hold the tree to the
list, and the build keeps a skill-count floor.

#### A2.7 — What the first-skill change-set flipped, all at once

| Gate                                                                        | What it demanded                                                                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `eslint/layout.test.ts` — "a layer with no directory yet is DECLARED"       | the placeholder `'target'` pin on `src/skills/sovrium-app/SKILL.md` was DELETED, not flipped            |
| `eslint/layout.test.ts` — "no TARGET row describes a directory that exists" | the three `src/skills` `DIRECTORY_POLICY` rows went `'current'`                                         |
| `eslint/layout.test.ts` — the "layers exist today" list                     | `'skills'` added, the test renamed for nine                                                             |
| `eslint/layout.test.ts` — externally named files                            | each pattern answered by a real file, the target-pin branch removed                                     |
| `File Structure Doc Drift`                                                  | `bun run scripts/build/generate-file-structure-doc.ts`                                                  |
| `Generated Assets Drift`                                                    | the payload row and one row per generated reference, with `build:skills` / `build:skill-references`     |
| Knip                                                                        | the loader, the generators and their callers (`sovrium skills`, the MCP prompts) in the SAME change-set |
| the boot probe of A2.3                                                      | landed with the payload                                                                                 |

#### A2.8 — Evaluations never ship

`src/skills/<name>/evals/` holds `claude plugin eval` suites (`<case>/prompt.md`,
`<case>/graders/*.md`, `mocks/<server>/<tool>.md`; `evals/results/` is gitignored). They describe
how a skill is tested, not what an agent should read, so they are excluded from the embedded
payload, from what `sovrium skills` writes, from the MCP prompts and from every public-prose gate.

#### A2.9 (2026-10-24) — The agent file: a second projection of one source

**Decision makers**: Founder (`model: inherit`, Haiku documented as a tip and never a pinned
alias, reached through the CLI only), `repo-toolchain-architect` (placement, payload, gates).

**What it is.** One hand-written file, `src/skills/sovrium-config-editor.agent.md`, is a Claude Code
subagent: frontmatter `name`, `description`, `model: inherit` and `skills: [sovrium-app]` (the
router preloaded; the body names the specialists to load by request), and a body carrying the
whole loop of an agent working ON a Sovrium project — `sovrium dev`, `status.json`, the config MCP
write order for shell-less clients, the `decisions:` register, what "done" means. `sovrium init`
and `sovrium skills` write it to `.claude/agents/sovrium-config-editor.md`, for the `claude` target
only: nothing goes to `.agents/`, the format is Claude Code's. It is the same generator's second
export, `EMBEDDED_AGENT_FILES`, never a key of `EMBEDDED_SKILLS`, so the MCP prompt list and the
skills catalogue never see it; it is recorded in the same manifest under a top-level `agents` array
(`schemaVersion` stays 1, additive) and refreshed with the same states (current, missing, stale,
edited, foreign).

**Why this is not `app-editor.md` returning.** Those per-template copies had no source and drifted
(A2). This file has ONE source, embedded beside the skills, under the same gates and the same
ownership record as a skill: `isSkillPath` admits it, so the public-prose gates and the release
canary read it, and `Skills Reference Drift` resolves its `sovrium docs` addresses and tool names.

**The ADR-036 D2 boundary holds.** The file is prose plus a CLI verb; Sovrium calls no model and
holds no key. The model is the user's session's (`inherit`); a per-invocation override or an edit
the user makes to their copy (kept on refresh unless `--force`) picks another.

**Placement.** Loose and PINNED in `src/skills/` (`eslint/layout-policy.ts`), because it projects
the SET: every reader of `LAYER_CHILDREN.skills` treats a child directory as a skill, a file inside
one skill would belong to that skill, and a fifth tree for one file is heavier than a pin. The
generator refuses any other loose file. The pin lifts the size ceiling, so `Skills Reference
Drift` holds the file instead: `name` equals the stem, `description` opens "Use when" within 1024
characters, `model` is exactly `inherit` (the ruling as a gate), every `skills:` entry is a declared
skill, and the body is at most **350** lines — raised from the 300 first planned to make room for
the `decisions:` register section, and still well under a skill's 500 because the whole body loads
on every delegation. Its evaluations sit under `sovrium-app/evals/`, the skill it preloads.

### A3 (2026-09-26) — The release notes ship in the binary too

**Decision makers**: Founder (a `sovrium changelog` verb; embedded only, no network; all
releases; it gates 0.29.0), `repo-toolchain-architect` (grammar, payload, gates),
`release-manager` (verifies the embedded notes at every cut).

**What it is.** The binary embeds its own release notes, so an operator — or their AI — can read
what changed in the version they run, and since the one they upgraded from, offline. It is the
same move D1 made for the manual: the text a reader needs ships with the code it describes.

#### A3.1 — One source, and it is the PUBLIC changelog

The notes are `CHANGELOG.public.md`: stranger-safe, scope-filtered by `analyze-commits.ts`. **Never `CHANGELOG.md`**, the internal record, which names
decision records and work that never shipped to users — a published binary is irrevocable, so the
generator refuses that path by name whatever it is asked. (Superseded: there is one changelog now, `CHANGELOG.md`, written
for the people who run Sovrium.)

#### A3.2 — One grammar, parsed at build time only

`src/domain/kernel/markdown/release-notes.ts` is the single reading of the changelog: release
headings, the four `###` kinds (`BREAKING CHANGES`, `Features`, `Bug Fixes`,
`Performance Improvements`) plus `other` for an unknown heading kept verbatim, scoped and unscoped
bullets (the scope class is the changelog canary's), and the "no user-facing changes" note. It fails
closed on any other line — the parse is the last reader before the text is printed forever, so a
line it cannot read is a question for a human, not something to drop. It round-trips the real file
byte for byte, which its unit test holds. The parser never runs on a user's machine.

#### A3.3 — A committed JSON payload, embedded as a file

`scripts/build/generate-embedded-changelog.ts` (`bun run build:changelog [--check]`) writes
`src/infrastructure/assets/embedded-changelog.generated.json`, deterministic (no timestamp) and
under a 60-release floor. JSON rather than a `.ts` literal for the manual's CSS-harvest reason;
`*.generated.json` is Prettier-ignored so the gate compares the generator's bytes. The loader
`embedded-changelog.ts` embeds it with `with { type: 'file' }` and hands the value only to
`Bun.file()` — no key is ever derived from that path, so dev and `$bunfs` behave alike — and it is
reached by `await import()` only. It is COMMITTED, not built by the release jobs, so the tag
holds the exact bytes the binary embeds.

#### A3.4 — Binary X carries X's entry

| Where                          | What runs                                                                                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The job that cuts the release  | `bun run build:changelog` between "Update CHANGELOG" and "Commit release", which already stages `src`                                                          |
| `scripts/release/release.ts`   | the same, after it writes the public entry — now in the grammar (`### Notes` + one bullet) rather than a bare paragraph the parser refuses                     |
| `build-binary.ts`              | `--check` where `CHANGELOG.public.md` exists; the committed payload where it does not; both require an entry for the version being built and the release floor |
| `Generated Assets Drift`       | a row for the payload — a hand edit of the public changelog reds it                                                                                            |
| `analyze-commits.ts --dry-run` | the public-prose pre-flight: the internal-reference pattern on the NEW section, before the tag                                                                 |

The internal-reference check is not applied to the published history: some older entries carry
decision ids and are already public on GitHub. Rewriting published release notes is a founder
call, not a gate's.

(Since the two changelogs became one, the source is `CHANGELOG.md`, and `build-binary.ts` always runs
the `--check`.)

### A4 (2026-10-24) — Templates: the fifth data tree, `src/templates/`

**Decision makers**: Founder (the hosting-provider files dropped from the templates; `src/templates/` is product;
the move lands after the wrappers and the TypeScript twin are gone; the catalogue must be
complete — rulings of 2026-10-24), `repo-toolchain-architect` (placement, generators, gates),
`product-surface-pilot` (each `template.yaml`), `product-specs-architect` (the stories and specs).

**What it is.** The demo apps `sovrium init --template <slug>` scaffolds, which the binary
embeds, move from the repository root (`templates/`) to `src/templates/`, and become pure config
data: the wrapper files a scaffold and a template repository carry are generated at the two exits
from one hand-written `template.yaml` per template.

> **Read with [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md) (2026-12-27).** A4.1 says
> what a template's folder may hold. Which file of `config/` holds which part is the layout every app
> has, and a template is held to it like any other app.

- **A4.1 — The tree.** `src/templates/` joins `docs`, `admin`, `library` and `skills` as a declared DATA tree under `src/` (`LAYER_CHILDREN.templates` in `eslint/layout.ts`, listing the 21 slugs exactly, on the `skills` model). It holds `catalog.json`, one `README.md` (pinned), and one directory per template: `app.yaml`, `config/`, `seed/`, `public/`, content files (`*.md` under the template's content directories), and one `template.yaml`. It holds no `.ts`, `.tsx` or `.js` (the `DIRECTORY_POLICY` row forbids them; a `.ts` there is a `foreign-suffix` finding), no `CLAUDE.md`, no `README.md` below the root, no `.env.example`, no `LICENSE`, and no host manifest.
- **A4.2 — The `template.yaml` contract.** The only hand-written per-template prose, in this order: `title`, `tagline`, `intro`, `glance[]` (markdown bullets), `glanceClose` (the sentence that closes "This app at a glance"), optional `sections[]` (`heading`, `body`: any `CLAUDE.md` section between the glance and "Working on this app with an AI assistant", in order), `assistant`, `whatsInside`, optional `readmeSections[]` (`heading`, `body`: README sections outside the fixed outline, rendered after "What's inside" in order), optional `whatToTry`, and `env[]` (`name`, `section`, `description`, optional `example`) for the variables the template reads that the generated `.env.example` does not cover. The generated file covers the engine's own list (`ENV_EXAMPLE_CONTENT`) plus the feature blocks rendered from facts (`SMTP_*`, `AI_*`, `MCP_*`, `SOVRIUM_SELF_SEED`, `SOVRIUM_SEED_PASSWORD`); an `env[]` entry naming a feature-block variable overrides that block's entry. The README sections outside the manifest (`Use this template`, `Run locally`, `Deploy`, `About this repository`) are one canonical shape generated from facts. Its schema is an Effect Schema in `src/cli/commands/init-template-manifest.ts`. Index data (`name`, `description`, `category`, `topics`, and `headless` on `api-only` and `mcp-server`) stays in `catalog.json`, which is also what `sovrium templates` prints. `template.yaml` content is `product-surface-pilot`'s.
- **A4.3 — Generation at the two exits.** (Since 0.48.1 there is one exit: the template mirror and its publisher were retired by ADR-038 A3, so `sovrium init --template <slug>` is the only place the wrappers are rendered.) The wrappers are generated, never kept: `sovrium init --template <slug>` and the mirror publisher (`scripts/build/publish-template-repos.ts`) render them from `template.yaml`, the facts of `app.yaml` (name, root keys, `$env.X` reads, presence of `seed/` and `public/`) and the engine's constants (`CLAUDE_MD_BODY`, `PUBLIC_README_BODY`, `ENV_EXAMPLE_CONTENT`), through one pure renderer family in `src/cli/commands/init-template-*.ts` with no filesystem and no network access. `init` writes `CLAUDE.md`, `.env.example` and, for a web-facing template, `public/README.md`; the mirror additionally carries `README.md`, an MIT `LICENSE` and the stamped `.sovrium-version`. Both exits are additive (a generated file is written only if absent), neither copies `template.yaml`, and neither carries a hosting provider's files (`Procfile` and the like): they are dropped from the templates, and a template's README points at `sovrium deploy` (founder ruling, 2026-10-24). The identity that proves the renderer is byte equality with the `CLAUDE.md` each template carried before the cut.
- **A4.4 — The flip table.** Moving the tree under `src/` makes every gate that reads `src/` see it, so each one is taught in the same change-set rather than discovered afterwards: the layout law (`LAYER_CHILDREN`, a `DIRECTORY_POLICY` row with an 800-line ceiling, the `PINNED` README, the "not covered" census lines of `check-layout.ts` and `check-file-size-ceilings.ts`, the runtime-artefact patterns in `scripts/lib/drift/walk.ts`); the generated file-structure doc (`src/templates` collapsed to one line per slug); the embedded-static-assets generator and the binary build stamp; one `scripts/lib/template-root.ts` read by every script that names the tree; spec mapping and E2E selection (`src/templates/` consulted before the yaml/json ignore and the `.ts`-only filter); `eslint/base.config.ts`'s ignore; `package.json` `files` and `app:clean`; the CI and release workflow paths; the desktop template plugin; one spec fixture `specs/fixtures/templates.ts` and a one-shot codemod for the spec corpus. A template's `content/` directories are `EXTERNALLY_SHAPED_DIRS` (their shape is the route tree the template's pages serve, so the directory floor does not judge them), and a booted template's `.sovrium*` and `public/sovrium-search/` are runtime artefacts to every walk.
- **A4.5 — The twin retires.** `hello-world/app.ts`, the only TypeScript file a template carried, is deleted with the wrappers; its criteria retire with it. The TypeScript form is taught by `sovrium init --typescript` and `configuration-typescript.docs.md`, which is why a template can be pure data.
- **A4.6 — Templates are product.** A commit under `src/templates/` is a product commit (founder ruling, 2026-10-24): `analyze-commits.ts` carries no carve-out for it. `chore(templates):` stays the default type for content churn, which keeps it out of the public changelog by type rather than by path; `fix(templates):` is for a template broken for its users.
- **A4.7 — What does not move.** `IMAGE_APP_ROOTS` stays `src/admin`: a template's seed images are app data, and its social-card images are the documented carve-out of the AVIF rule. The `sovrium/<slug>-template` repositories remain release-time copies, never edited.

### A5 (2026-10-28) — The real guard for a moved fragment; the canary runs at commit time

**Decision makers**: `repo-toolchain-architect` (gates and machinery), applying the founder's
approval of the 2026-10-28 docs-architecture assessment.

- **A5.1 — `tsc` never guarded a moved or deleted fragment.** D1's table and the second paragraph
  of Consequences said a fragment moved or deleted without its manifest row "fails `tsc`". It does
  not: D6's shim is a wildcard, `declare module '*.docs.md'`, and an ambient wildcard matches any
  specifier with that suffix whether or not a file exists at the path, so `bun check` (ADR-044) and
  TypeScript 6 both accept a dangling import. The loss is still loud, through two runtime guards:
  `src/docs/docs-structure.test.ts` ("every article body resolves to a fragment that exists", and
  its reverse, every fragment on disk registered exactly once) in the unit suite, and Bun's module
  load, which refuses a missing file (`Cannot find module`) the moment anything imports the
  manifest: `bun run build:docs`, and `sovrium docs` itself. The cost Consequences names is
  therefore real but sits in `Unit Tests`, not in `TypeScript`. The shim's own header says so.
- **A5.2 — D7's canary runs at commit time as well as at release.** The fail-closed content canary
  of D7 (`checkPublicProseTree`, one predicate over `isPublicProsePath`) ran
  only when a release was published, after the tag. `Docs Internal Reference Drift`
  (`scripts/drift/check-docs-internal-references.ts`, `--skip-docs-internal-references`, ENFORCING,
  no ignore list) runs the same exported function over the working tree inside the Global Drift
  Check, so a decision, story or spec id, or the host of a self-hosted forge, written
  into public prose fails the commit that wrote it. (The run at publication ended with A8.)
- **A5.3 — The `Doc File Presence` census is ENFORCING.** D9's census ran report-only behind a
  ratchet (`scripts/baselines/doc-coverage-baseline.json`) because the target set was far larger
  than what was written. On 2026-10-28 it reached covered equals total (101 of 101 targets) and
  `CENSUS_ENFORCING` in `scripts/drift/check-doc-coverage.ts` flipped to `true` in the change-set
  that proved it. A target with no fragment now fails the Global Drift Check; the ratchet stays as
  a second line. Half of the Review trigger below is therefore met.

### A6 (2026-11-12) — The manual read by an agent: a port, not a second consumer edge

**Decision makers**: `repo-toolchain-architect` (the seam), for DEC-1532 point 6 (the
`manual.search` and `manual.read` agent tools), decided by `product-specs-architect` on the
founder's delegation.

**Context.** D8 granted the section registry (`docs-manifest`, `src/docs/**`) to one consumer,
`cli-command`, for `sovrium docs`. An agent's tool call runs in the application layer
(`application/use-cases/agents/`), inside a server that an in-process test boots through
`start()` without ever passing the CLI. A Live wired only from a CLI command would therefore
serve the binary and fail every in-process spec, and the application layer may not read the
embedded payload itself (reading a file is behaviour; `APPLICATION_INFRASTRUCTURE_ALLOWLIST` is
never widened).

- **A6.1 — A port carries the read.** `EmbeddedManual` (`src/application/ports/services/embedded-manual.ts`,
  a `Context.Service`) offers the three things only the infrastructure can reach: `sections`
  (the registry, in declaration order), `readBody(key)` (one fragment's markdown) and
  `behaviourFor(slug)` (an article's Behaviour stories). Searching, addressing and rendering stay
  in the application layer, on the projection `sovrium docs` already uses (`docs-manual.ts`,
  `docs-search.ts`), so the agent and the CLI cannot come to disagree about an article.
- **A6.2 — One infrastructure file may name the registry.** The Live is
  `src/infrastructure/assets/embedded-manual-live.ts`, provided in `PortAdapters` of
  `src/infrastructure/layers/app-services-layer.ts`, which every runtime that runs an agent turn
  already composes (it is where `AgentGuard` comes from). `eslint/boundaries.config.ts` grants that
  ONE path the `docs-manifest` edge, beside the `admin-mounts.ts` pin; every other `assets/` file
  is refused, and `boundaries.config.test.ts` probes both. The edge is safe because `src/docs/**`
  imports only domain schemas, `effect` and `*.docs.md` fragments: infrastructure gains no reach
  into the application layer through it.
- **A6.3 — Off the boot path, in all three modes.** The Live reaches the registry and
  `./embedded-docs` with `await import()` only, inside the effect, once per process.
  `embedded-docs-boot.test.ts` fails a static import, and it matches `docs-markdown` too, so the
  use-case reaches `docs-manual.ts` lazily as well. Nothing new is embedded: the binary already
  carries the registry, the fragments and the Behaviour payload for `sovrium docs`. Bodies are
  keyed with `embeddedDocKey(article.body)`, which `readEmbeddedDoc` resolves both as a source path
  and as the `$bunfs` path the compiled binary hands back; no caller keys on a `src/`-relative
  path of its own.
- **A6.4 — The library section is not part of the agent's manual.** `sovrium docs` adds a
  `library` section projected by `src/cli/commands/library/docs.ts` from the catalogue; that
  projection lives in the CLI and the catalogue is reachable from the CLI alone (A1). The agent
  reads the registry's sections. Bringing the library in is a move of that projection out of
  `src/cli/` and a ruling for `product-specs-architect`, not a widening of this edge.
- **A6.5 — Rejected: `application-use-case -> docs-manifest`.** It would put the registry one
  static import away from every agent surface on the boot path, and the body read would still
  need a port, so the port is needed either way and the edge would buy nothing.

### A7 (2026-11-27) — A details layer: the same text for every reader, collapsed on the web

**Decision makers**: the founder (the ruling: the manual's human layer comes first, actionable
edge cases go in a details block, rationale, history and engine internals are cut), with
`repo-toolchain-architect` (the grammar, the refusal and the gate).

**Context.** Measured on 2026-11-27, the manual read at about sixteen words of prose per word of
code, with paragraphs averaging 70 to 85 words, because every fragment carried the edge cases,
the reasons and the history in the same flow as the first example. A reader deciding whether to
use a feature had to read past all of it; an agent reading `sovrium docs` needs the edge cases,
and a second, agent-only copy would drift from the first.

- **A7.1 — The grammar.** A fragment may hold a `:::details <summary>` line, a body, and a bare
  `:::` line. The summary is the rest of the opening line, taken as plain text (an empty one
  reads "Details"). A block holds an actionable edge case: a limit, a refusal or a surprising
  case, stated so the reader can act on it. Rationale, history and engine internals are not
  moved into a block; they are cut, and the decision record and the code keep them. The shape of
  a page around its blocks is `docs/architecture/patterns/reference-prose.md` §2.
- **A7.2 — Every `sovrium docs` output keeps it verbatim.** The markdown, `llms`, `json`,
  `--full` and `--export` outputs and the `manual.read` agent tool (A6) all print the block's
  lines as written. Nothing is rewritten, so an agent and a person who opens the block read the
  same facts, and the export the website consumes carries the block unchanged.
- **A7.3 — The website folds it through the binary's renderer.** Only a page that renders the
  markdown folds the block: the engine's markdown directive renders it as a closed native
  `<details>` element (`src/presentation/render/markdown/markdown-directives.ts`), with the
  summary HTML-escaped after the sanitiser and no island shipped. The website
  runs that renderer from the binary it pins, so it needs no second implementation.
- **A7.4 — The refusal.** A block left unclosed, or one holding another `:::` container, is
  refused by `sovrium docs` with `MalformedDocsDetailsError`, naming the fragment and the line
  (`src/application/use-cases/admin/docs-details-blocks.ts`). Both shapes would publish a page
  that reads as finished while folding the wrong text. The scan skips code fences, so a fragment
  teaching the syntax inside a sample is not a block. `docs-structure.test.ts` renders every
  article, so a malformed fragment fails `Unit Tests` before it ships.
- **A7.5 — The ratchet that holds the human layer.** `Docs Readability`
  (`scripts/drift/check-docs-readability.ts`, `--skip-docs-readability`, report-only) measures
  the human layer only, the text outside details blocks, fences, tables and comments: the lede,
  the prose before the first fence, paragraphs over 60 words and, on a `*.docs.md`, the ratio of
  prose to code. Its baseline (`scripts/baselines/docs-readability.json`) only goes down. A rise
  prints as a WOULD-FAIL line for now; the flip to enforcing is the gate's own commit, recorded
  in its docblock. The targets are in `reference-prose.md` §2.

> **Superseded in part 2026-12-15 (founder ruling).** The manual is written for an AI only. A7's
> human-layer contract (the lede, the prose before the first fence, paragraph length, prose:code)
> is superseded by the AI-reader contract in
> [`reference-prose.md`](../patterns/reference-prose.md). A7.1 to A7.4 stand: the `:::details`
> grammar, its verbatim output and its refusal are unchanged. A7.5's gate keeps its name, file,
> baseline and report-only status, but `Docs Readability` now measures retrieval on every byte
> of the source file, details blocks included: bytes per file and per `## ` section, a copyable
> example fence and the "Use when" intent line, against `reference-prose.md` §8. A7 is kept
> above as it was decided.

### A8 (2026-12-24) — D7 has one guard, at commit time

The repository is published as it is, with no filtered copy and no step between the tree and the
public. The run of D7's canary at publication is gone with that step; `Docs Internal Reference Drift`
(A5.2) is the guard. Its reason stands: this prose ships in the binary, to readers with no checkout.
D7's rule is unchanged.

## Review

**Review date**: 2027-03-22, or the day `Doc File Presence` and the User Story →
Docs Coverage analysis are both enforcing at zero — the latter is the real
trigger, and the date is the backstop.

## References

- `.claude/rules/layout.md` — the placement rule and both decision trees
- `eslint/layout.ts` + `eslint/layout-policy.ts` — `LAYER_CHILDREN`, `DIRECTORY_POLICY`, `PINNED`, `CEILINGS`
- `.claude/rules/quality-gates.md` — each gate's contract and skip flag
- `src/domain/models/process-env/eco/eco-levers.ts` — the worked case for D5's hand-written exception
- [ADR-033](./033-apps-admin-first-class-embedded-app.md) — D1, D5, D6 superseded in location
- [ADR-034](./034-placement-architecture-one-derivable-home-per-file.md) — amended: two DATA trees by exception (five, after A1, A2 and A4)
- [ADR-022](./022-admin-dashboard-operational-data-console.md) — the console is a read-only data console, unchanged by the move
- [ADR-010](./010-testing-trophy-strategy.md) — unchanged; test-file presence is orthogonal to doc presence
- `scripts/drift/check-skills-references.ts` — A2's gate
- `scripts/build/generate-embedded-changelog.ts` + `src/domain/kernel/markdown/release-notes.ts` — A3's generator and grammar
- `scripts/lib/template-root.ts`, `src/cli/commands/init-template-manifest.ts` and `scripts/build/publish-template-repos.ts` — A4's one root, the `template.yaml` schema and the mirror exit (the last retired in 0.48.1, ADR-038 A3)
