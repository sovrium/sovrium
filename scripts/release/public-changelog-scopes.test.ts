/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `PUBLIC_SCOPES` allowlist (`public-scopes.ts`), gated at COMMIT time
 * instead of at release time.
 *
 * ─── WHY THIS FILE EXISTS ──────────────────────────────────────────────────
 *
 * The release reads every `- **scope**:` line of the changelog it generates and
 * stops on any scope the allowlist has never seen. Failing closed is correct —
 * an unknown scope may be a private project or customer name, and this
 * repository must not enumerate those in order to protect them. But a MISS is
 * found on the day of the cut rather than on the commit that caused it.
 *
 * A frozen census is a snapshot of a tree that keeps moving, so refreshing it
 * is a step someone has to REMEMBER. What closes that gap is the standing check
 * in `analyze-commits.ts --dry-run`, which re-derives the comparison from the
 * changelog it just generated, every time, against the list itself.
 *
 * ─── THE TWO HALVES ────────────────────────────────────────────────────────
 *
 * The component vocabulary is derived from three published sources, so it cannot go
 * stale silently: adding or renaming a type, adding a category, or promising a type in
 * the shadcn parity census fails HERE, and the repair is one word in an array. The
 * three are the type literals ({@link liveComponentTypes}), the catalogue categories
 * ({@link componentCategories}) and the parity census ({@link plannedComponentTypes}).
 * A commit spanning one family is scoped by the family's name, which is why the
 * categories are derived too. Everything else is curated, and {@link FROZEN_CENSUS}
 * records what was audited rather than re-deriving it — a `git log` over a range would
 * be unrunnable on the depth-1 CI checkout, and a test that skips in CI is a test that
 * does not run in CI.
 *
 * ─── WHAT THIS DOES NOT ASSERT ─────────────────────────────────────────────
 *
 * That the allowlist is MINIMAL. A name nothing uses is dead weight but harms
 * nothing, so there is no ratchet-down rule here — unlike the design-token
 * gate's `islandFallback` set, where a spent exception hides a real repair.
 */

import { describe, expect, test } from 'bun:test'
import {
  CATALOG_COMPONENT_CATEGORIES,
  EXCLUDED_TYPES,
  SHADCN_PARITY,
  catalogedTypesOf,
} from '../../src/domain/models/app/pages/components/component-types/catalog'
import { ComponentTypeSchema } from '../../src/domain/models/app/pages/components/component-types/component-type-union-definitions'
import { changelogScopes, unknownChangelogScopes } from './analyze-commits'
import { PUBLIC_SCOPES } from './public-scopes'

/**
 * Every component-type literal the catalogue publishes, plus the ones it names
 * and refuses to draw.
 *
 * `EXCLUDED_TYPES` is included deliberately: a type the CONSOLE will not draw
 * is still a shipped schema literal that a user-facing fix can be scoped by.
 * The catalogue's refusal is about rendering a specimen, not about whether the
 * type exists.
 */
const liveComponentTypes = (): readonly string[] => [
  ...new Set([
    ...CATALOG_COMPONENT_CATEGORIES.flatMap((category) => catalogedTypesOf(category)),
    ...Object.keys(EXCLUDED_TYPES),
    ...registeredTypeLiterals().filter(isScopeToken),
  ]),
]

/**
 * The scope grammar the release reads (`[a-z0-9-]+`). A literal outside it —
 * `customHTML` today — renders a `- **customHTML**:` line that pattern never
 * extracts, so the release cannot refuse it and the allowlist has nothing to say
 * about it. Filtering here keeps the membership test about names the release
 * can actually see.
 */
const isScopeToken = (name: string): boolean => /^[a-z0-9-]+$/.test(name)

/**
 * Every literal of the registered `type:` union, catalogued or not.
 *
 * The catalogue reads category MODULES, and a type registered in the union but
 * filed under no published category would be missed by it alone. Reading the
 * union too closes that, with no second list to keep in step.
 */
const registeredTypeLiterals = (): readonly string[] =>
  ComponentTypeSchema.members.map((member) => String(member.literal))

/**
 * The published component-type categories (`display`, `navigation`,
 * `overlays`, `form-controls`, …). A commit spanning one family is scoped by
 * the family's name, and each name is public: the catalogue and the manual
 * title their sections with it.
 */
const componentCategories = (): readonly string[] => [...CATALOG_COMPONENT_CATEGORIES]

/**
 * Every literal the shadcn parity census promises, minted or not.
 *
 * A `new` row names a type still to be added. Its first commit is a
 * `feat(<literal>):`, and on the day it lands the type is in the union — but
 * the commit lands ahead of any release, so the release that ships it is
 * already bound by the name. Admitting the census rows ahead is the same move
 * as {@link ADMITTED_AHEAD}, derived instead of hand-kept.
 */
const plannedComponentTypes = (): readonly string[] => [
  ...new Set(
    SHADCN_PARITY.map((row) => row.literal).filter((literal): literal is string => literal !== null)
  ),
]

/**
 * Scopes carried by a releasable-type commit on a product path since the last
 * release tag — the exact population the release reads.
 *
 * Refresh with (from the last release tag):
 *
 * ```bash
 * git log --format=%s v0.24.0..HEAD -- src drizzle scripts/build desktop Dockerfile install.sh \
 *   | grep -oE '^(feat|fix|perf)!?\([a-z0-9-]+\)' \
 *   | sed -E 's/^[a-z]+!?\(([a-z0-9-]+)\)/\1/' | sort -u
 * ```
 *
 * The path list and the type list are not arbitrary — they mirror
 * `PRODUCT_PATH_PREFIXES` / `PRODUCT_PATH_FILES` and `PUBLIC_CHANGELOG_TYPES`
 * in `analyze-commits.ts`, which is what decides whether a commit publishes.
 * Widen this alongside those, never independently.
 *
 * That command is a HEURISTIC — it asks git which commits touched a product
 * path, where `analyze-commits.ts` classifies each commit's own file list and
 * additionally applies `PUBLIC_CHANGELOG_EXCLUSIONS`. The authoritative
 * population is the generated changelog itself:
 *
 * ```bash
 * bun run scripts/release/analyze-commits.ts --dry-run \
 *   | awk '/^Changelog:/{f=1;next} f' \
 *   | rg -o '^- \*\*[a-z0-9-]+\*\*:' | sed -E 's/^- \*\*(.+)\*\*:$/\1/' | sort -u
 * ```
 *
 * Prefer the authoritative one when they disagree: it is the string the
 * release actually reads. (Use `rg`; `grep` on a dev machine may be `ugrep`,
 * which has silent UTF-8 false negatives.)
 */
const FROZEN_CENSUS: readonly string[] = [
  'account',
  'admin',
  'admin-api',
  'admin-console',
  'admin-dashboard',
  'ai',
  'ai-chat',
  'api',
  'app',
  'assets',
  'auth',
  'automations',
  'build',
  'charts',
  'cli',
  'comments',
  'components',
  'database',
  'design',
  'design-system',
  'email',
  'forms',
  'i18n',
  'islands',
  'kanban',
  'overlays',
  'pages',
  'realtime',
  'records-api',
  'rendering',
  'rich-text',
  'schema',
  'server',
  'sidebar',
  'storage',
  'tables',
  'telemetry',
  'theme',
  'timeline',
  'types',
]

/**
 * Scopes that must STAY refused.
 *
 * None is an engine area. A stranger reading `- **unit**: …` in release notes
 * learns nothing, so a releasable commit carrying one of these SHOULD stop the
 * release and be re-scoped. Asserting the refusal keeps a future bulk-add from
 * swallowing them by accident.
 */
const DELIBERATELY_REFUSED: readonly string[] = ['apps', 'scripts', 'unit']

/**
 * Engine areas admitted BEFORE their first releasable commit.
 *
 * The census above is backward-looking: it can only name a scope some commit
 * already used. A new engine area whose first commit is a `feat(<area>):` would
 * therefore strand the release that ships it — exactly the failure this file
 * exists to move to commit time. So a new area is listed here in the same
 * change-set that admits it to `PUBLIC_SCOPES`, and this test holds the pair.
 *
 * - `skills` — the Agent Skills Sovrium ships to its users (`src/skills/`,
 *   ADR-035 A2). It is under `src/`, so `PRODUCT_PATH_PREFIXES` already
 *   classifies its commits as product commits; only the scope was missing.
 *   A `docs(skills):` prose edit never publishes, being a non-releasable type.
 * - `signatures` — the native e-signature engine area (`app.signatures`, its
 *   signing endpoints, the `signature/*` actions), admitted before its first
 *   `feat(signatures):` commit reaches a release window.
 */
const ADMITTED_AHEAD: readonly string[] = ['signatures', 'skills']

describe('PUBLIC_SCOPES', () => {
  test('every name is one the release can read', () => {
    const scopes = PUBLIC_SCOPES
    expect(scopes.filter((scope) => !isScopeToken(scope))).toEqual([])
  })

  test('the array stays sorted and free of duplicates', () => {
    // Not cosmetic: the block is edited by hand, and an unsorted list makes an
    // addition's diff unreadable while a duplicate hides one behind another.
    const scopes = PUBLIC_SCOPES
    expect([...scopes]).toEqual([...scopes].sort())
    expect(scopes.length).toBe(new Set(scopes).size)
  })
})

describe('the component-type vocabulary is accepted', () => {
  test('the catalogue derivation is non-empty', () => {
    // Same vacuity guard: if `catalogedTypesOf` ever returns nothing, the
    // membership test below succeeds over an empty set.
    expect(liveComponentTypes().length).toBeGreaterThan(60)
  })

  test('every live component type is a publishable scope', () => {
    const scopes = new Set(PUBLIC_SCOPES)
    const missing = liveComponentTypes()
      .filter((type) => !scopes.has(type))
      .sort()
    // Repair: add the name to PUBLIC_SCOPES in scripts/release/public-scopes.ts.
    // A component type is public by construction — it ships in the JSON Schema
    // `sovrium schema` prints — so naming it here leaks nothing.
    expect(missing).toEqual([])
  })

  test('the registered union is read, not just the catalogue', () => {
    // Vacuity guard for the union derivation: an Effect upgrade that renamed
    // `members` or `literal` would otherwise collapse it to nothing silently.
    const literals = registeredTypeLiterals()
    expect(literals.length).toBeGreaterThan(60)
    expect(literals).toContain('table')
  })

  test('every component category is a publishable scope', () => {
    // `display` and `navigation` are family scopes a releasable commit can carry.
    const scopes = new Set(PUBLIC_SCOPES)
    const missing = componentCategories()
      .filter((category) => !scopes.has(category))
      .sort()
    expect(missing).toEqual([])
  })

  test('every type the shadcn parity census promises is a publishable scope', () => {
    const planned = plannedComponentTypes()
    expect(planned.length).toBeGreaterThan(40)
    const scopes = new Set(PUBLIC_SCOPES)
    const missing = planned.filter((literal) => !scopes.has(literal)).sort()
    expect(missing).toEqual([])
  })
})

describe('the audited commit census is accepted', () => {
  test('every scope a product commit used since v0.24.0 is publishable', () => {
    const scopes = new Set(PUBLIC_SCOPES)
    const missing = FROZEN_CENSUS.filter((scope) => !scopes.has(scope)).sort()
    expect(missing).toEqual([])
  })

  test('the census names components, email, timeline', () => {
    // A guard on the census itself: refreshed by overwriting rather than by
    // re-deriving, it could lose these names.
    expect(FROZEN_CENSUS).toContain('components')
    expect(FROZEN_CENSUS).toContain('email')
    expect(FROZEN_CENSUS).toContain('timeline')
  })

  test('the census names admin-api, overlays, rich-text', () => {
    // A second set of names that a census refreshed by overwriting would lose the
    // same way.
    expect(FROZEN_CENSUS).toContain('admin-api')
    expect(FROZEN_CENSUS).toContain('overlays')
    expect(FROZEN_CENSUS).toContain('rich-text')
  })

  test('`languages` stays publishable', () => {
    // The `app.languages` key and the built-in UI string catalogue it drives.
    // No derivation covers it, so it is curated, and pinned here so a later
    // rewrite of the array cannot drop it silently.
    expect(PUBLIC_SCOPES).toContain('languages')
  })

  test('`seed` stays publishable', () => {
    // The `sovrium seed` CLI verb and the seed files it reads; curated.
    expect(PUBLIC_SCOPES).toContain('seed')
  })

  test('`instance` stays publishable', () => {
    // The `type: instance` automation action family; curated.
    expect(PUBLIC_SCOPES).toContain('instance')
  })

  test('`interactions` stays publishable', () => {
    // A component's `interactions` key and the page-animation runtime that
    // plays it. It is a schema key, not a catalogue category (`interactive` is
    // the category), so no derivation covers it and it is curated.
    expect(PUBLIC_SCOPES).toContain('interactions')
  })

  test('`buttons` stays publishable', () => {
    // `button` is the type literal; the plural names the family across
    // surfaces, so no derivation covers it and it is curated.
    expect(PUBLIC_SCOPES).toContain('buttons')
  })

  test('`read-models` stays publishable', () => {
    // The root `readModels` key, the `/api/read-models/:name` route and a
    // component's `dataSource.readModel` binding. No derivation covers it (it
    // is neither a component type nor a category), so it is curated.
    expect(PUBLIC_SCOPES).toContain('read-models')
  })

  test('the census is sorted and free of duplicates', () => {
    // It is hand-maintained and pasted in from a `sort -u`, so a stray
    // duplicate or a name dropped out of order is a paste error, not a finding.
    expect([...FROZEN_CENSUS]).toEqual([...FROZEN_CENSUS].sort())
    expect(FROZEN_CENSUS.length).toBe(new Set(FROZEN_CENSUS).size)
  })
})

describe('the --dry-run scope pre-flight', () => {
  // The release's grammar, reproduced here as fixtures rather than
  // described in prose: these are the exact line shapes the real changelog
  // renders, plus the near-misses that must NOT be read as scopes.
  const CHANGELOG = [
    '## [0.25.0](https://github.com/sovrium/sovrium/compare/v0.24.0...v0.25.0) (2026-09-20)',
    '',
    '### BREAKING CHANGES',
    '',
    '- **admin-api**: list share links in the standard { items, total } envelope',
    '',
    '### Features',
    '',
    '- **pages**: a form submit can name its visual weight',
    '- **pages**: a second line under the same scope collapses to one name',
    '- **rich-text**: insert the block a reader picks out of the slash menu',
    '',
    '### Bug Fixes',
    '',
    '- an unscoped entry carries no scope at all',
    '  - **indented**: a nested bullet is not a top-level changelog entry',
    'prose mentioning - **quoted**: mid-line is not an entry either',
    '',
  ].join('\n')

  test('scopes are extracted, de-duplicated and sorted', () => {
    expect(changelogScopes(CHANGELOG)).toEqual(['admin-api', 'pages', 'rich-text'])
  })

  test('only line-initial entries count, matching what the release reads', () => {
    // The pattern anchors with `^`, so an indented or mid-line
    // occurrence is invisible to it. Reporting one here would send someone
    // hunting a scope the release never complains about.
    const scopes = changelogScopes(CHANGELOG)
    expect(scopes).not.toContain('indented')
    expect(scopes).not.toContain('quoted')
  })

  test('an empty changelog yields no scopes rather than throwing', () => {
    // The real no-op release path renders a version header plus
    // `_No user-facing changes in this release._` and must pre-flight clean.
    expect(changelogScopes('')).toEqual([])
  })

  test('the difference is empty when every scope is allowlisted', () => {
    const allowlist = ['admin-api', 'pages', 'rich-text', 'unused-but-harmless']
    expect(unknownChangelogScopes(CHANGELOG, allowlist)).toEqual([])
  })

  test('the difference names exactly the missing scopes, sorted', () => {
    // A list holding the sibling names but not these two still strands the
    // release.
    expect(unknownChangelogScopes(CHANGELOG, ['pages'])).toEqual(['admin-api', 'rich-text'])
  })

  test('an empty allowlist refuses everything rather than passing vacuously', () => {
    // Direction matters: a parse that collapsed must report every scope as
    // unknown (loud), never zero (silently green).
    expect(unknownChangelogScopes(CHANGELOG, [])).toEqual(['admin-api', 'pages', 'rich-text'])
  })
})

describe('engine areas admitted ahead of their first commit', () => {
  test('every admitted-ahead area is a publishable scope', () => {
    const scopes = new Set(PUBLIC_SCOPES)
    expect(ADMITTED_AHEAD.filter((scope) => !scopes.has(scope))).toEqual([])
  })
})

describe('non-engine scopes stay refused', () => {
  test('a scope that means nothing to a stranger is not allowlisted', () => {
    const scopes = new Set(PUBLIC_SCOPES)
    const wronglyAccepted = DELIBERATELY_REFUSED.filter((scope) => scopes.has(scope))
    expect(wronglyAccepted).toEqual([])
  })
})
