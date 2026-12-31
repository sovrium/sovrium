# Commit messages and the public changelog — detail

> The long form of the root AGENTS.md section Commit Messages: bump rules, issue references, and how a commit reaches the public changelog.
>
> Moved verbatim out of the root `CLAUDE.md` on 2026-09-26, which keeps only the summary and the standing rules; this is the detail, read on demand. Where the two disagree, the code and the gates win over both.

### Commit Messages (Conventional Commits - REQUIRED)

- `feat:` → Determines **minor** bump when CI analyzes commits at release time
- `fix:`, `perf:` → Determines **patch** bump when CI analyzes commits at release time
- `!` (e.g., `feat!:`) or `BREAKING CHANGE:` in body → Determines **major** bump
- `chore(release):` → Created by CI automated release — **never create manually**
- `release:` → **Triggers CI release gate** (e.g., `release: publish`). `feat:/fix:` commits alone do NOT trigger a release — only a `release:` HEAD commit does.
- `docs:`, `style:`, `refactor:`, `test:`, `chore:`, `ci:`, `build:` → No version bump (appear in changelog only if mixed with releasable commits)

#### GitHub Issue References (Auto-Close on Release)

- Include `Closes #N`, `Fixes #N`, or `Resolves #N` in commit message body to auto-close **GitHub** issues on release
- `#N` refers to **GitHub** issue numbers ; GitHub closes it when the commit reaches `main`
- CI extracts these references and closes issues via GitHub API after a successful release
- Example commit:
  ```
  fix: prevent CSS compilation hang on Linux

  Closes #7
  ```
- For manual releases: `bun run release patch --message "Fix CSS hang" --closes 7`
- **Deferred-release issues**: a finding the founder defers to the next release is filed by `release-manager` as a public issue on `sovrium/sovrium` (never a security-sensitive finding, never one that needs private context to be understood). It carries the `source:release-deferred` label and ends with the fixed footer `_Deferred during the preparation of Sovrium vX.Y.Z._`. The fix commit, in whichever later cycle it lands, carries `Closes #N`, and the next release's preflight reads the open deferred issues back in. Contract: "Deferred findings become GitHub issues" in `.claude/agents/release-manager.md`

#### Claude Code Commit Type Rules (CRITICAL — prevents version inflation)

- **Default to non-bumping types**: When unsure, use `chore:`, `refactor:`, `docs:`, `style:`, `test:`, `ci:`, or `build:` — these do NOT trigger version bumps
- **`feat:` is ONLY for new user-facing features** — a capability that didn't exist before. NOT for: refactoring, improving existing code, adding tests, updating configs, fixing types, improving DX, or internal changes
- **`fix:` is ONLY for correcting broken behavior** — something that was working incorrectly. NOT for: code cleanup, improving error messages, updating dependencies, adjusting styles, or preventive improvements
- **A schema-first commit is `chore(<area>):`** (DEC-1422, 2026-11-10). A commit that only adds a schema option another commit of the same programme implements is `chore(<area>):`, scoped by engine area like any product commit (`chore(tables): add the narrowToReadable key to the link field schema`), with the generated artefacts it regenerates. The implementing commit carries the `feat:` and is the capability's one public line, worded to cover the option and its behaviour together. Not `refactor:`: a widened schema changes what `validate` accepts. A schema change that IS the whole capability (a value `validate` now refuses, an option the schema alone delivers) stays a `feat:`/`fix:` on its own. Why: typing both halves `feat:` printed two public lines for one capability, the first announcing an option that did nothing, and folding them back took hand-written `PUBLIC_CHANGELOG_EXCLUSIONS` rows. A programme that ends with the option still unimplemented lands the implementation or reverts the schema commit before the cut: `chore:` keeps it out of the changelog, not out of the tag
- **When the user asks to commit**, suggest the appropriate non-bumping type and explain why. Only use `feat:`/`fix:` if the user explicitly confirms the change warrants a version bump
- **Examples of WRONG commit types**: `feat: update eslint config` (should be `chore:`), `fix: improve error handling` (should be `refactor:`), `feat: add tests for auth` (should be `test:`), `fix: update documentation` (should be `docs:`)
- **Release is always manual**: The user decides when and what version to release via `bun run release patch/minor/major` or a `release:` commit. Never suggest or create release commits

#### Public Changelog Classification (CRITICAL — commits can become public)

There is **one** changelog, `CHANGELOG.md`, written for the people who run Sovrium. `scripts/release/analyze-commits.ts` generates it, the binary carries it, and `.github/workflows/release.yml` turns each section into the **GitHub Release notes** every user reads.

A commit reaches it when **both** hold:

1. It touched a **product path** — `src/`, `drizzle/`, `scripts/build/`, `desktop/`, `figma-plugin/`, `Dockerfile`, `install.sh`, or `install.ps1`
2. Its type is `feat:`, `fix:`, `perf:`, or it is a breaking change

Everything else (`docs/`, `specs/`, `.github/`, `.claude/`, other `scripts/`) stays internal. **The templates are product** since they moved to `src/templates/` (ADR-035 A4.6, no carve-out): routine template work stays out of the public changelog by its type, `chore(templates):`, and `fix(templates):` is for a template broken for the people scaffolding it. The list is `PRODUCT_PATH_PREFIXES` in `scripts/release/analyze-commits.ts`: read the constant, not this sentence, if they ever disagree. **No `apps/*` path is a product path**: the operator console is `src/admin/` ([ADR-035](../../architecture/decisions/035-documentation-co-located-with-code.md) D3), which `src/` covers, and an app of its own lives in its own repository ([ADR-038](../../architecture/decisions/038-business-apps-leave-the-engine-repo.md)). Classification is **automatic, from files touched** — never from the scope label, because scopes lie: a fix scoped to an app is sometimes a real engine fix and sometimes pure app config.

**`desktop/` and `figma-plugin/` are product paths**: people install the desktop app and the Figma plugin, so a fix there changes what they have. A new product root needs its prefix in `PRODUCT_PATH_PREFIXES` and its scope in `PUBLIC_SCOPES`, together: without the first its fixes are published nowhere, without the second the first `feat` refuses the release.

Three rules follow. They are not bureaucracy — they decide what strangers read about Sovrium:

- **Never mix product and non-product paths in one commit.** A commit touching both `src/` and, say, `.github/` gets published with whatever description it carries. Split it. **Exception — `specs/` moves with the source it covers** (`src/` or `desktop/`; the guard `scripts/hooks/enforce-commit-classification.ts` holds both): deleting or renaming a `src/` module and its `specs/` counterpart must happen in ONE commit, or that commit leaves red tests and a broken bisect point. The rule exists to stop a bad _description_ from publishing, not to force broken intermediate states; a spec is the code's own test, not a separate product.
- **Scope product commits by engine area, not by app.** Write `fix(tables):`, not `fix(crm):`. An app scope on a published line reads as internal jargon and misattributes the fix.
- **Write product-commit descriptions for a stranger.** No `DEC-0xx`, no US/spec IDs, no customer or partner names, no internal batch labels. If it touches `src/`, `desktop/` or `figma-plugin/`, assume it ships.
- **Never mix `desktop/` with a non-product path.** This is the first rule applied to the one boundary that runs _inside_ a directory rather than between directories: a commit touching `desktop/` and `.gitignore`, `knip.config.ts` or `eslint/` publishes a toolchain chore to strangers. A genuine cross-boundary MOVE is landed as two commits, each of which leaves the tree green, rather than as one that mixes.
- **A generated template commits with its sources** (founder ruling, 2026-11-08). A `chore(templates):` commit may carry both `scripts/build/template-sources/**` and the generated `src/templates/**` output that `bun run build:templates` writes from it; splitting them would leave a commit whose `Generated Assets Drift` is red. Both sides are product paths, so this is no exception to the first rule, and `chore` never reaches the public changelog. A template broken for the people scaffolding it is still a `fix(templates):`, sources and output in that one commit.

Preview what a release would publish before cutting it:

```bash
bun run scripts/release/analyze-commits.ts --dry-run   # prints the section and what it left out
```

It exits 1, and the release job with it, when a line carries an internal id or an unknown scope.

**The scopes are an allowlist, `PUBLIC_SCOPES` (`scripts/release/public-scopes.ts`).** Two gates say so before the cut: `Public Changelog Scope Drift` at merge time, and `scripts/release/public-changelog-scopes.test.ts`, which fails when the list lacks a name from any of three published vocabularies — every component-type literal, every catalogue category (`display`, `navigation`, `overlays`, `form-controls`, …), and every literal the shadcn parity census (`SHADCN_PARITY`) promises, minted or not. So for an author:

- **A component type, or the family it belongs to, is always a valid scope** — `feat(marker):`, `fix(navigation):`. Nothing to add by hand.
- **Any other new engine area is one word in the array**, in the same change-set as its first releasable commit, with a comment saying which public surface it names. Never a glob: the list must keep refusing private project and customer names it has never seen. That includes an island or feature scope that is neither a type nor a category: `feat(api-keys):` (2026-10-13) named the API-key manager, which no derived vocabulary carries, and failed the pre-flight until its row was added.
- **Prefer an existing name to a new one.** `fix(interactions):` (2026-10-13) named a component's `interactions` key, a real schema surface, so it was admitted rather than re-described; `pages` would have served as well. Published history is never rewritten to change a scope.

**When the dry run shows a line that is FALSE, suppress the commit — never hand-edit `CHANGELOG.md`, whose sections are generated.** A capability introduced AND removed inside one release window leaves its introducing commit describing something the shipped binary does not have, and commit messages are immutable; add the full 40-character SHA plus a required reason to `PUBLIC_CHANGELOG_EXCLUSIONS` (`scripts/release/public-changelog-exclusions.ts`), then re-run the dry run above to confirm the line is gone. The version bump is unchanged, and the suppression refuses a breaking change outright, since users must always be told what broke.

**When a breaking change shipped WITHOUT its marker, the remedy is a `!` follow-up commit plus an exclusion of the original.** A commit that breaks existing configs but was typed `fix:`/`feat:` with no `!` and no `BREAKING CHANGE:` footer renders as an ordinary line: the bump stays minor/patch and the public "BREAKING CHANGES" section never mentions it. The message is immutable, so:

1. Land a follow-up product commit typed with `!` (e.g. `fix(env)!: …`, touching the same engine area so it classifies as product) whose description and `BREAKING CHANGE:` footer say, for a stranger, what now breaks and how to adapt. That commit carries the **single** public breaking line and drives the major bump.
2. Add the ORIGINAL commit's full SHA to `PUBLIC_CHANGELOG_EXCLUSIONS` with a reason naming the follow-up — otherwise the notes announce the same change twice, once as a harmless fix.
3. Re-run `analyze-commits.ts --dry-run`: the original line is gone, the follow-up sits under **BREAKING CHANGES**, and the computed bump reflects it.

This does not contradict the "never exclude a breaking change" refusal: the original is not marked breaking, and the commit that is stays public. First applied in 0.29.0.

**Internal ids never reach the public changelog — mechanically, not by discipline.** `scripts/release/public-changelog-internal-ids.ts` strips ids written for a reader inside the repository — `DEC-NNN`/`GD-NNN`, US ids, spec ids (`APP-FORMS-109`, `…-001..004 + REGRESSION`), spec families with no number (`APP-AI-CHAT-TOOL`, `APP-PAGES-TWITTER-APP-REGRESSION`, with a `12/13 … specs` pass count), the batch labels `PG-NN`/`CA-NN`/`C-NN`/`API-N` and the `(drain N)` counter — with generic rules (an id-only parenthetical, a leading id group before a dash, a trailing one after it). It runs on every new section, the hand-made `release.ts` entry included. The `--dry-run` pre-flight reads the new section **and the whole committed `CHANGELOG.md`**, and fails on a hit in either: reword the commit.

#### Config Stability at Release ([ADR-039](../decisions/039-config-stability-on-0x.md))

Sovrium stays on 0.x, but a user-facing config key is removed only after **one release** in which it is still accepted and `sovrium validate` / `sovrium start` warn with its replacement (`DEPRECATED_KEYS`, `src/domain/models/app/app-deprecated-keys.ts`). The removal then lands in the `removed-keys.ts` beside the component and in a `Removed | Replace with` table of the upgrade guide's section for that release. The table-view and page-form removals of 2026-10 are the recorded exception, executed before the policy; every later exception is a named, founder-signed amendment in the ADR, unless the founder explicitly delegated that specific exception, as for D2k alone (D2b–D2l: D2j the single-select `conditions` key and D2k a `visibility.record` gate on a `contentDir` page, both refused in 0.46; D2l a `$currentUser` value the engine cannot resolve, refused by `sovrium validate` alone in 0.48). At every cut the release process:

1. **Freezes the release's public configs** once: `bun run scripts/drift/check-config-compatibility.ts --freeze <x.y>` (or `--freeze <x.y> --from-ref v<x.y.z>` after the tag). It copies the skill and asset files the configs name beside them. `Config Compatibility` then holds them, forever, to "valid, or refused naming the replacement".
2. **Checks the deprecation window**: every `DEPRECATED_KEYS` entry whose `removedIn` is this release is removed now or has `removedIn` moved later; an entry whose `removedIn` is already past is a defect.
3. **Checks the upgrade guide** lists every key the release removes in a `Removed | Replace with` table of the release's own `## Upgrading from` section — the rows `Config Compatibility` probes, together with every earlier section's back to the oldest frozen corpus (the notes are one page per release, `src/docs/guides/upgrade-<x>-<y>[-<theme>].md`; every `upgrade-*.md` page is read, `upgrade-rollback.md` first).

The one-release rule itself is NOT mechanical: once a key is gone, no gate can tell whether it was deprecated first. It is held by review and by this checklist.
