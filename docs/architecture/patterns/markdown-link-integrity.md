# Markdown Link Integrity (paths and `#anchors`)

**Enforced by**: `scripts/drift/check-docs-links.ts`, run as `Docs Link Drift` inside
the Global Drift Check of `bun run quality`.
**Baseline file**: `.docs-links-ignore` (repo root).
**Skip flag**: `--skip-docs-links-drift`.

## Rationale

Sovrium's documentation corpus is ~2000 markdown files across two audiences:
the in-binary manual (`src/**/*.docs.md`, `src/docs/**`), which strangers read
through `sovrium docs` and on sovrium.com, and `docs/**`, which contributors read on
the forge. Both are navigated almost entirely by
in-corpus links. A link that lands on the wrong page — or silently lands at the
top of the right page instead of the section it named — is indistinguishable
from working documentation until a human follows it.

Anchors are checked as well as paths: deleting a heading breaks every `#anchor`
link pointing at it, and no path check sees it.

## The load-bearing detail: two renderers, two slug algorithms

A slug algorithm that disagrees with the renderer producing the real `id=`
attribute makes this check **worse than no check** — it fails links that work
and passes links that do not. This corpus is rendered by two different engines,
so the check picks its algorithm per **target file**:

| Target tree                             | Rendered by                        | Slug source                                                                                       | Behaviour                                                                            |
| --------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| the manual (`*.docs.md`, `src/docs/**`) | Sovrium's own markdown-it pipeline | `slugify()` in `src/infrastructure/markdown/markdown-it-renderer.ts` — **imported, never copied** | Strips non-ASCII entirely (`Propriétés` → `proprits`); **collapses** hyphen runs     |
| everything else                         | GitHub web view                    | `forgeSlugify()` — a documented approximation of `github-slugger`                                 | **Keeps** accents; does **not** collapse hyphen runs; suffixes duplicates `-1`, `-2` |

The non-collapsing rule is the one that bites. `## Community & Support` renders
as `#community--support` on the forge and as `#community-support` on the site.

**Measured, on the first full run**: applying the Sovrium algorithm to the whole
corpus reported 36 broken anchors — of which **28 were the double-hyphen
artefact**, i.e. correct links the wrong algorithm condemned. Selecting the
algorithm per target file left 8, all genuine, all fixed. That 78% false-positive
rate is what "a gate that disagrees with production is worse than no gate" looks
like in numbers.

## What is checked

Three link forms, all resolved against the target file's real ATX headings:

```md
[same page](#a-section) → the source file's own headings
[relative](../guide.md#a-section) → that file's headings
```

A third form, the site route (`[x](/en/docs/search-overview#x)`), is **not checked
here**: the site it resolves on is generated outside this repository
([ADR-038](../decisions/038-business-apps-leave-the-engine-repo.md)).

## Scope limits (printed on every run, pass or fail)

The check logs its own blind spots each time it runs, so a green line is never
read as "everything is verified":

- absolute `/`-rooted **paths** and their anchors are not verified (site routes,
  served by the website, generated in its own repository)
- the forge slug algorithm is an approximation, not an import
- external URLs are never fetched
- reference-style links (`[a][ref]`) and raw `<a href>` are not parsed
- images are skipped
- `.claude/`, `SPEC-PROGRESS.md` and `SPEC-WARNINGS.md` are not scanned as sources

## Baseline

`.docs-links-ignore` holds `source|target` pairs, each above a `#` justification.
The key is the target **exactly as written**, so anchors participate for free:
`docs/a.md|./b.md#gone` is silenced independently of `docs/a.md|./b.md`.

**Anchor validation shipped with a zero backlog.** The 8 breaks it found were
repaired outright rather than listed, so every entry in the file is still a path.
Keep it that way: an ignore list is for links that _cannot_ resolve, never for
ones nobody got round to fixing.

## Decision — generated root-level markdown is excluded by NAME, not by gitignore

**Status**: settled. Do not reopen without reading this.

`bun run progress` writes `SPEC-WARNINGS.md` to the repo root. Before the fix,
`Docs Link Drift` scanned it, failed on links inside it, and — because the
Global Drift Check is fail-fast — TypeScript, Unit, Knip and E2E never ran. A
clean tree looked like a regression. CI never saw it, because CI never had the
artifact. Three separate agents lost time to it.

The fix is a two-name skip list in `check-docs-links.ts`:

```ts
const SKIP_FILES: ReadonlySet<string> = new Set(['SPEC-PROGRESS.md', 'SPEC-WARNINGS.md'])
```

A generic "skip anything gitignored" source filter was proposed as the
principled alternative. **It was evaluated and rejected**, on evidence:

1. **It would not cover the committed file.** `SPEC-PROGRESS.md` is generated, committed and deliberately
   not gitignored: a gitignore-aware filter would still scan it and fail on a finding nobody can fix by
   hand.
2. **It costs more.** The filter adds a `git` dependency and an ignore-semantics evaluation to a check
   that is otherwise pure filesystem, across ~2000 files.
3. **The population is bounded and tiny**: 10 markdown files at the repo root,
   exactly 2 of them generated. Both are named.
4. **This skip list cannot silence a real bug.** The usual objection to ignore
   lists — that they hide fixable findings — does not apply: a finding in either
   file is unfixable by hand, since the next `progress` run overwrites the edit.
   That is a categorical exclusion, not a suppressed defect. It is why the
   right-shaped fix here happens to look like the forbidden one.

**Named residual risk**: any _future_ generated `.md` written to the repo root re-triggers the class. The
mitigation is one line in `SKIP_FILES`.

## Decision — `forgeSlugify` stays an approximation (closed)

**Status**: closed. Not tracked as an open item; do not re-report it as one.

`forgeSlugify()` (`scripts/drift/check-docs-links.ts`) approximates `github-slugger`
rather than importing it. That is settled here explicitly:

- **It is exact on the current corpus** — all 403 anchors resolve identically to
  the real algorithm. There is no measured divergence to fix.
- **The boundary is already disclosed three times**: in the scope line the check
  prints on every run, in the file header, and in the Scope-limits section above.
  It is not a hidden assumption.
- **Its failure mode is benign and self-announcing.** A divergence produces a
  loud false _positive_ — a link reported broken that in fact resolves — which a
  human sees immediately and can silence via `.docs-links-ignore`. It cannot
  produce a silent miss, which is the failure class this gate exists to prevent.

Importing `github-slugger` remains the correct move **if** a real divergence
ever appears; adding the dependency before then buys nothing. Reopen on
evidence — a specific anchor that resolves in the forge web view and fails here
— not on principle.

## Common pitfalls

- **Do not re-implement `slugify`.** Import it. Its own docstring says it is the
  single source of truth; a second copy is how the gate starts lying.
- **Do not "normalise" the forge slug by collapsing hyphens.** That single line
  is what produced 28 false failures.
- **Do not add an anchor to the ignore list because the heading moved.** Point
  the link at the heading that exists; the ignore list is for the unresolvable.
- **Do not assume a green run means every link is verified.** Read the scope
  line it prints — reference-style links, `<a href>`, and absolute paths are not
  covered.

## Related

- `smart-e2e-detection-strategy.md` — the sibling gate in the same run, and the
  same class of defect (reporting green while having checked nothing)
- `../../../.docs-links-ignore` — the baseline file and its rules
- `../../../CLAUDE.md` — Published Docs Sync standing rules D1–D3
