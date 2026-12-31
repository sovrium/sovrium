/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps `eslint/layout.ts` honest.
 *
 * The module is DATA with no I/O — deliberately, since an ESLint config cannot
 * import a filesystem walk — and that is exactly the property that lets it rot
 * silently. A slug list nothing compares to the tree stays green while the tree
 * moves underneath it; a pinned path that was deleted last month reads as an
 * enforced exception; an alias table with a typo folds nothing and reports
 * nothing.
 *
 * So this file is the reconciliation the module cannot do for itself. Three
 * kinds of assertion, and the third is the one that earns its keep:
 *
 *   1. **Internal consistency** — no duplicate slug, no alias that is itself
 *      canonical, kebab everywhere. Cheap, and catches a paste.
 *   2. **Derivation** — {@link INFRA_AREAS} really is measured − retired ∪
 *      added. A hand-edited derived list is a second source of truth.
 *   3. **Contact with the tree** — every `'current'` pin exists on disk, every
 *      `'target'` pin does not, and the measured infrastructure areas are the
 *      real ones. This is the only assertion that can fail because of something
 *      OUTSIDE this directory, which is what makes it worth having.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { AppSchema } from '@/domain/models/app'
import {
  ALL_RULES,
  API_CROSS_SLUG_EDGES,
  BANNED_DIR_NAMES,
  CEILINGS,
  CLI_VERB_HELPER_DIRS,
  DIRECTORY_POLICY,
  DOMAIN_PROPERTY_SLUGS,
  ENFORCED_RULES,
  EXTERNALLY_NAMED_FILES,
  EXTERNALLY_SHAPED_DIRS,
  IMPORT_SUBAREAS,
  IMPORT_VENDORS,
  INFRA_AREAS,
  ISLAND_TIERS,
  KERNEL_TOPICS,
  LAYER_CHILDREN,
  MEASURED_INFRA_AREAS,
  MODELS_CHILDREN,
  NON_PROPERTY_SLUGS,
  NON_SLUG_KINDS,
  PENDING_FLIPS,
  PINNED,
  PLANNED_FILES,
  RENDER_CHILDREN,
  RETIRED_INFRA_AREAS,
  SCHEMA_ONLY_MIRRORS,
  SCRIPTS_CHILDREN,
  SCRIPTS_REGISTRIES,
  SLUGS,
  SLUG_ALIASES,
  SLUG_FOLDS,
  API_ROUTE_FOLDS,
  RULE_ROOTS,
  SRC_DEFERRED,
  isBannedDirName,
  importSubareaFor,
  isDomainProperty,
  isExternallyNamed,
  isSlug,
  islandTierRank,
  type DirectoryPolicy,
} from './layout'

const REPO_ROOT = join(import.meta.dir, '..')

/** Kebab-case, the only naming this law permits for a directory. */
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * The fixed directory prefix of a policy glob — every segment before the first
 * wildcard. `src/docs/guides/*.md` -> `src/docs/guides`.
 *
 * Deliberately NOT a glob match against the tree: a row is unenforced from the
 * moment its DIRECTORY exists, whether or not a conforming file has landed in
 * it yet, and asking "does any file match" would let an empty directory keep a
 * row `'target'` indefinitely.
 */
const globRoot = (glob: string): string => {
  const segments = glob.split('/')
  const firstWildcard = segments.findIndex((segment) => segment.includes('*'))
  return segments.slice(0, firstWildcard === -1 ? segments.length - 1 : firstWildcard).join('/')
}

describe('feature slugs', () => {
  test('the canonical list has no duplicate', () => {
    expect(new Set(SLUGS).size).toBe(SLUGS.length)
  })

  test('every slug is kebab-case', () => {
    expect(SLUGS.filter((slug) => !KEBAB.test(slug))).toEqual([])
  })

  test('every alias folds to a CANONICAL slug', () => {
    const unknown = Object.entries(SLUG_ALIASES)
      .filter(([, canonical]) => !isSlug(canonical))
      .map(([alias, canonical]) => `${alias} -> ${canonical}`)
    expect(unknown).toEqual([])
  })

  test('no alias is itself canonical', () => {
    // A fold whose left-hand side is already a slug is a no-op that reads as a
    // rule: the gate would flag the canonical spelling as an alias of itself.
    expect(Object.keys(SLUG_ALIASES).filter(isSlug)).toEqual([])
  })

  test('no spelling folds two ways', () => {
    const spellings = SLUG_FOLDS.flatMap((fold) => fold.aliases)
    expect(new Set(spellings).size).toBe(spellings.length)
  })

  test('every fold carries a reason', () => {
    expect(SLUG_FOLDS.filter((fold) => fold.why.trim().length < 10)).toEqual([])
  })

  test('every schema-only mirror has a LOGIC home in the fold table', () => {
    // The mirror directory stays (check-progress.ts reads it by name); the logic
    // that grew beside it folds. A mirror absent from the fold table is a
    // directory whose logic has nowhere to go.
    const homeless = SCHEMA_ONLY_MIRRORS.filter((name) => SLUG_ALIASES[name] === undefined)
    expect(homeless).toEqual([])
  })

  test('a non-slug KIND is not mistaken for an unknown slug', () => {
    expect(NON_SLUG_KINDS.filter(isSlug)).toEqual([])
    expect(NON_SLUG_KINDS).toContain('markdown')
  })
})

describe('domain property slugs', () => {
  test('the list IS AppSchema, kebab-cased', () => {
    // The strongest assertion in this file. The module cannot import
    // `AppSchema` (it is consumed by ESLint configs, which must not pull in
    // `src/`), so this is where the two meet. A property added, renamed or
    // removed in the schema fails HERE, on its own commit, instead of failing
    // later in a Tier-2 gate.
    const kebab = (name: string): string =>
      name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
    const real = Object.keys(AppSchema.fields).map(kebab).sort()
    expect([...DOMAIN_PROPERTY_SLUGS].sort()).toEqual(real)
  })

  test('every property name is kebab-case, unique, and not banned', () => {
    expect(DOMAIN_PROPERTY_SLUGS.filter((name) => !KEBAB.test(name))).toEqual([])
    expect(new Set(DOMAIN_PROPERTY_SLUGS).size).toBe(DOMAIN_PROPERTY_SLUGS.length)
    expect(DOMAIN_PROPERTY_SLUGS.filter((name) => isBannedDirName('src', name))).toEqual([])
  })

  test('every top-level directory under models/app IS a property', () => {
    // Contact with the tree, and the direction that matters: a directory nobody
    // can name a property for is `app/ai/` again.
    const appRoot = join(REPO_ROOT, 'src', 'domain', 'models', 'app')
    if (!existsSync(appRoot)) return
    const onDisk = readdirSync(appRoot, { withFileTypes: true })
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name)
    expect(onDisk.filter((name) => !isDomainProperty(name))).toEqual([])
    // Non-vacuous: this would pass over an empty directory listing.
    expect(onDisk.length).toBeGreaterThan(15)
  })

  test('the non-property slugs are DERIVED, and `seed` is the eighth', () => {
    expect([...NON_PROPERTY_SLUGS].sort()).toEqual(
      ['activity', 'ai', 'config', 'mcp', 'realtime', 'search', 'seed', 'server'].sort()
    )
    // `seed` is a slug and not a property, and that is correct rather than a
    // gap: `src/domain/models/seed/` is a sibling of `app/`, so the top-level
    // property rule never reaches it. The amended rule in `docs/architecture/layout.md`
    // names the SEVEN that are fold targets inside `models/app/`; this is the
    // assertion that the eighth is accounted for rather than forgotten.
    expect(NON_PROPERTY_SLUGS).toContain('seed')
    expect(existsSync(join(REPO_ROOT, 'src', 'domain', 'models', 'seed'))).toBe(true)
    expect(existsSync(join(REPO_ROOT, 'src', 'domain', 'models', 'app', 'seed'))).toBe(false)
  })

  test('a schema-only mirror is a property, never merely a slug', () => {
    // The two vocabularies overlap and are not nested: `palette`, `env`,
    // `llms`, `actions`, `components` and `system-sources` are properties AND
    // fold aliases. Treating a mirror as "just an alias" is how a directory
    // `check-progress.ts` reads by name gets deleted.
    expect(SCHEMA_ONLY_MIRRORS.filter((name) => !isDomainProperty(name))).toEqual([])
    expect(SCHEMA_ONLY_MIRRORS.filter(isSlug)).toEqual([])
  })
})

describe('kernel topics', () => {
  test('frozen at ten, kebab, no duplicate', () => {
    expect(KERNEL_TOPICS.length).toBe(10)
    expect(new Set(KERNEL_TOPICS).size).toBe(10)
    expect(KERNEL_TOPICS.filter((topic) => !KEBAB.test(topic))).toEqual([])
  })

  // ONE direction, and the asymmetry is the point.
  //
  // "Every directory on disk is a listed topic" catches the thing worth catching
  // — a twelfth topic coined by whoever needed somewhere to put a file — and it
  // is vacuous while `src/domain/kernel/` does not exist.
  //
  // The reverse ("every listed topic has a directory") is deliberately NOT
  // asserted. `Boundary Pattern Liveness` holds that half for the tree as a
  // whole.
  test('a topic directory that exists is a listed topic', () => {
    const kernel = join(REPO_ROOT, 'src', 'domain', 'kernel')
    if (!existsSync(kernel)) return
    const onDisk = readdirSync(kernel, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
    expect(onDisk.filter((topic) => !KERNEL_TOPICS.includes(topic))).toEqual([])
  })
})

describe('CLI verb helper directories', () => {
  const commands = join(REPO_ROOT, 'src', 'cli', 'commands')

  test('the CLI verb helper directories ARE the real tree', () => {
    // The refusal the policy row cannot make: `foreign-suffix` judges only the
    // files a row matches, so a directory the enumerated glob does not name
    // matches no row and passes. A seventh `commands/<verb>/` is a law change.
    const real = readdirSync(commands, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
    expect([...CLI_VERB_HELPER_DIRS].sort()).toEqual(real)
  })

  test('every helper directory sits beside its verb entry', () => {
    // The folder holds a verb's PRIVATE helpers; the dispatcher resolves the
    // verb at `commands/<verb>.ts`. A directory with no entry is a grab-bag
    // wearing a verb's name.
    expect(
      CLI_VERB_HELPER_DIRS.filter((verb) => !existsSync(join(commands, `${verb}.ts`)))
    ).toEqual([])
  })

  test('the policy row is built from the list, so the two cannot disagree', () => {
    const row = DIRECTORY_POLICY.find((policy) => policy.glob.startsWith('src/cli/commands/{'))
    expect(row?.glob).toBe(`src/cli/commands/{${CLI_VERB_HELPER_DIRS.join(',')}}/*.ts`)
  })
})

describe('infrastructure areas', () => {
  test('the measured list IS the real tree', () => {
    // The one assertion that can fail because of something outside eslint/.
    const real = readdirSync(join(REPO_ROOT, 'src', 'infrastructure'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
    expect([...MEASURED_INFRA_AREAS].sort()).toEqual(real)
  })

  test('the target list is DERIVED, not hand-written', () => {
    const derived = [
      ...new Set([
        ...MEASURED_INFRA_AREAS.filter((area) => !RETIRED_INFRA_AREAS.includes(area)),
        'egress',
        'process',
        'layers',
        'server',
        'browser',
        'computer',
      ]),
    ].sort()
    expect([...INFRA_AREAS]).toEqual(derived)
  })

  test('a retired area is gone from the target list', () => {
    expect(INFRA_AREAS.filter((area) => RETIRED_INFRA_AREAS.includes(area))).toEqual([])
  })
})

describe('island tiers', () => {
  test('ranked strictly, lowest first', () => {
    expect(islandTierRank('runtime')).toBe(0)
    expect(islandTierRank('parts')).toBe(ISLAND_TIERS.length - 1)
    expect(islandTierRank('data-table')).toBe(-1)
  })

  test('no tier name is a banned grab-bag', () => {
    expect(ISLAND_TIERS.filter((tier) => BANNED_DIR_NAMES.includes(tier))).toEqual([])
  })

  // There is no `bus` tier: it would have one member.
  test('`bus` is not a tier — the directory it named held one file', () => {
    expect(islandTierRank('bus')).toBe(-1)
    expect([...ISLAND_TIERS]).toEqual(['runtime', 'hooks', 'parts'])
  })
})

describe('layer manifests', () => {
  test('every declared child is kebab-case', () => {
    const bad = Object.entries(LAYER_CHILDREN).flatMap(([layer, children]) =>
      children.filter((child) => !KEBAB.test(child)).map((child) => `${layer}/${child}`)
    )
    expect(bad).toEqual([])
  })

  test('no layer declares a banned child name', () => {
    const banned = Object.entries(LAYER_CHILDREN).flatMap(([layer, children]) =>
      children.filter((child) => isBannedDirName('src', child)).map((child) => `${layer}/${child}`)
    )
    expect(banned).toEqual([])
  })

  test('a layer with no directory yet is DECLARED as a target, not merely absent', () => {
    // A layer may be declared BEFORE its tree exists, because `layerManifest`
    // in `scripts/drift/check-layout.ts` fails CLOSED on an undeclared layer —
    // so the declaration has to land first, or the tree cannot land at all.
    //
    // Deleting the assertion would lose what it catches: a layer that was
    // removed and left in the manifest, which reads as governed and governs
    // nothing. So it still asks, and accepts exactly one answer for an absent
    // layer — a `'target'` PINNED row underneath it. That ties the two
    // ratchets together, since `PINNED` already asserts every `'target'` path
    // does NOT exist: a layer cannot stay "planned" once its files arrive.
    const targets = PINNED.filter((pin) => pin.status === 'target').map((pin) => pin.path)
    const unexplained = Object.keys(LAYER_CHILDREN).filter(
      (layer) =>
        !existsSync(join(REPO_ROOT, 'src', layer)) &&
        !targets.some((path) => path.startsWith(`src/${layer}/`))
    )
    expect(unexplained).toEqual([])
  })

  test('ten layers exist today', () => {
    // Non-vacuous: the test above would pass over a manifest of nothing but
    // targets. This is the measurement, and the ratchet's other half: a newly
    // declared layer needs a `'target'` pin (the test above), and the day its
    // files land THIS list is what fails. The fix is what it forces: flip the
    // pin to `'current'` in `PINNED` and name the layer here.
    const onDisk = Object.keys(LAYER_CHILDREN)
      .filter((layer) => existsSync(join(REPO_ROOT, 'src', layer)))
      .sort()
    expect(onDisk).toEqual([
      'admin',
      'application',
      'cli',
      'docs',
      'domain',
      'infrastructure',
      'library',
      'presentation',
      'skills',
      'templates',
    ])
  })
})

describe('externally named files (ADR-035 A2)', () => {
  const srcFiles = (): readonly string[] =>
    [...new Bun.Glob('src/**/*').scanSync({ cwd: REPO_ROOT })].map((path) =>
      path.split('\\').join('/')
    )

  test('every pattern names a real file', () => {
    // The list lifts `non-kebab` by PATTERN, so an entry nothing matches is an
    // exemption over the empty set — the silent shape this repository keeps
    // paying for. (The skills tree was declared one change-set ahead of its
    // first file under a placeholder `'target'` pin, and this test accepted the
    // pin while the tree was absent; the pin went when the tree arrived, and so
    // did that branch.)
    const files = srcFiles()
    const orphaned = EXTERNALLY_NAMED_FILES.filter(
      ({ pattern }) => !files.some((file) => pattern.test(file))
    ).map(({ pattern }) => pattern.source)
    expect(orphaned).toEqual([])
  })

  test('every externally shaped subtree holds at least one real directory', () => {
    const dirs = new Set(srcFiles().map((file) => file.slice(0, file.lastIndexOf('/'))))
    const orphaned = EXTERNALLY_SHAPED_DIRS.filter(
      ({ pattern }) => ![...dirs].some((dir) => pattern.test(dir))
    ).map(({ pattern }) => pattern.source)
    expect(orphaned).toEqual([])
  })

  test('every entry names its authority', () => {
    expect(EXTERNALLY_NAMED_FILES.filter((entry) => entry.authority.trim().length < 10)).toEqual([])
  })

  test('the allowance is exact: tree, directory spelling and case all still matter', () => {
    expect(isExternallyNamed('src/skills/sovrium-app/SKILL.md')).toBe(true)
    expect(isExternallyNamed('src/skills/sovrium-app/Skill.md')).toBe(false)
    expect(isExternallyNamed('src/docs/SKILL.md')).toBe(false)
    expect(isExternallyNamed('src/skills/X_Y/SKILL.md')).toBe(false)
    expect(isExternallyNamed('src/skills/sovrium-app/references/SKILL.md')).toBe(false)
    // eval mocks: the raw MCP tool name, suite-wide or per case, and nowhere else
    expect(
      isExternallyNamed('src/skills/sovrium-app/evals/mocks/playwright/browser_snapshot.md')
    ).toBe(true)
    expect(
      isExternallyNamed('src/skills/sovrium-app/evals/add-a-field/mocks/sovrium/_server.md')
    ).toBe(true)
    expect(isExternallyNamed('src/skills/sovrium-app/evals/add_a_field/prompt.md')).toBe(false)
    expect(
      isExternallyNamed('src/skills/sovrium-app/evals/add-a-field/graders/Top_Rubric.md')
    ).toBe(false)
    expect(isExternallyNamed('src/docs/mocks/x/browser_snapshot.md')).toBe(false)
    // a template's design records: the slug root only, exact case
    expect(isExternallyNamed('src/templates/jotform/DESIGN.md')).toBe(true)
    expect(isExternallyNamed('src/templates/notion/PRODUCT.md')).toBe(true)
    expect(isExternallyNamed('src/templates/jotform/Design.md')).toBe(false)
    expect(isExternallyNamed('src/templates/jotform/config/DESIGN.md')).toBe(false)
    expect(isExternallyNamed('src/templates/jotform/content/PRODUCT.md')).toBe(false)
    expect(isExternallyNamed('src/templates/DESIGN.md')).toBe(false)
    expect(isExternallyNamed('src/admin/DESIGN.md')).toBe(false)
  })

  test('every entry names the tree it lives in, and the pattern is anchored inside it', () => {
    expect(
      EXTERNALLY_NAMED_FILES.filter(
        ({ pattern, tree }) => !pattern.source.startsWith(`^${tree.split('/').join('\\/')}\\/`)
      ).map(({ pattern }) => pattern.source)
    ).toEqual([])
  })

  test('the skills tree children are the published skill names, kebab and unique', () => {
    const skills = LAYER_CHILDREN['skills'] ?? []
    expect(skills.length).toBeGreaterThan(0)
    expect(skills.filter((name) => !KEBAB.test(name) || name.length > 64)).toEqual([])
    expect(new Set(skills).size).toBe(skills.length)
  })

  test('the templates tree children are exactly the catalogue slugs (ADR-035 A4)', () => {
    // Each child IS a published name — the `--template` slug and the
    // `sovrium/<slug>-template` repository — so the manifest and the catalogue
    // `sovrium init` resolves against must name the same set, in both directions.
    const templates = LAYER_CHILDREN['templates'] ?? []
    expect(templates.filter((name) => !KEBAB.test(name))).toEqual([])
    expect(new Set(templates).size).toBe(templates.length)
    const catalogPath = join(REPO_ROOT, 'src', 'templates', 'catalog.json')
    const catalogue = Object.keys(JSON.parse(readFileSync(catalogPath, 'utf8')) as object)
    expect([...templates].sort()).toEqual([...catalogue].sort())
  })

  test('the `templates` LAYER and the `templates` infrastructure AREA are both declared, deliberately', () => {
    // No uniqueness rule spans layer names and area names, because they never
    // meet — a layer is `src/<layer>/`, an area `src/infrastructure/<area>/`.
    // This pins the decision to keep both words: renaming either to dodge a
    // collision that no rule reads would cost an honest name for nothing.
    expect(Object.keys(LAYER_CHILDREN)).toContain('templates')
    expect(INFRA_AREAS).toContain('templates')
  })
})

describe('banned directory names', () => {
  test('`lib` is banned under src/ and exempt under scripts/', () => {
    // The single per-root difference in the whole law, and the one most likely
    // to be "simplified" away by someone reading only the name list.
    expect(isBannedDirName('src', 'lib')).toBe(true)
    expect(isBannedDirName('scripts', 'lib')).toBe(false)
  })

  test('every other banned name is banned in both trees', () => {
    const asymmetric = BANNED_DIR_NAMES.filter(
      (name) => name !== 'lib' && isBannedDirName('src', name) !== isBannedDirName('scripts', name)
    )
    expect(asymmetric).toEqual([])
  })
})

describe('scripts/ manifest', () => {
  test('children are kebab and unique', () => {
    expect(new Set(SCRIPTS_CHILDREN).size).toBe(SCRIPTS_CHILDREN.length)
    expect(SCRIPTS_CHILDREN.filter((child) => !KEBAB.test(child))).toEqual([])
  })

  test('there are SIX registries', () => {
    // Six, not the four a first census found. Dropping one reports every
    // script it invokes as dead.
    expect(SCRIPTS_REGISTRIES.length).toBe(6)
    expect(new Set(SCRIPTS_REGISTRIES).size).toBe(6)
  })

  test('the non-script registries exist on disk today', () => {
    // The `scripts/…` entries are written in their TARGET spelling and do not
    // resolve yet; the four registries that are not scripts already do.
    const external = SCRIPTS_REGISTRIES.filter((entry) => !entry.startsWith('scripts/'))
    const missing = external.filter(
      (entry) => !entry.includes('*') && !existsSync(join(REPO_ROOT, entry))
    )
    expect(missing).toEqual([])
  })
})

describe('pinned paths', () => {
  test('every CURRENT pin exists on disk', () => {
    const missing = PINNED.filter(
      (pin) => pin.status === 'current' && !existsSync(join(REPO_ROOT, pin.path))
    ).map((pin) => pin.path)
    expect(missing).toEqual([])
  })

  test('every TARGET pin does NOT exist yet', () => {
    // The ratchet. When a change creates one of these, this test fails until the
    // row is flipped to 'current' in the same change-set — which is how a pin
    // gets adopted rather than silently landing unenforced.
    const arrived = PINNED.filter(
      (pin) => pin.status === 'target' && existsSync(join(REPO_ROOT, pin.path))
    ).map((pin) => pin.path)
    expect(arrived).toEqual([])
  })

  test('every TARGET planned file does NOT exist yet, and every CURRENT one does', () => {
    // The same ratchet as the target pins, for files named ahead of time (the
    // shadcn sidebar split). Their LEGALITY is proved in check-layout.test.ts.
    const arrived = PLANNED_FILES.filter(
      (row) => row.status === 'target' && existsSync(join(REPO_ROOT, row.path))
    ).map((row) => row.path)
    const missing = PLANNED_FILES.filter(
      (row) => row.status === 'current' && !existsSync(join(REPO_ROOT, row.path))
    ).map((row) => row.path)
    expect(arrived).toEqual([])
    expect(missing).toEqual([])
    expect(new Set(PLANNED_FILES.map((row) => row.path)).size).toBe(PLANNED_FILES.length)
    expect(PLANNED_FILES.filter((row) => PINNED.some((pin) => pin.path === row.path))).toEqual([])
  })

  test('every pin carries a reason and appears once', () => {
    expect(PINNED.filter((pin) => pin.reason.trim().length < 10)).toEqual([])
    expect(new Set(PINNED.map((pin) => pin.path)).size).toBe(PINNED.length)
  })
})

describe('directory policy', () => {
  test('globs are unique', () => {
    const globs = DIRECTORY_POLICY.map((row) => row.glob)
    expect(new Set(globs).size).toBe(globs.length)
  })

  test('every row sits under the root it declares', () => {
    const stray = DIRECTORY_POLICY.filter((row) => !row.glob.startsWith(`${row.root}/`)).map(
      (row) => row.glob
    )
    expect(stray).toEqual([])
  })

  test('every row states a purpose and a ceiling', () => {
    expect(DIRECTORY_POLICY.filter((row) => row.purpose.trim().length < 10)).toEqual([])
    expect(DIRECTORY_POLICY.filter((row) => row.maxLines <= 0)).toEqual([])
  })

  test('both trees are covered', () => {
    expect(DIRECTORY_POLICY.some((row) => row.root === 'src')).toBe(true)
    expect(DIRECTORY_POLICY.some((row) => row.root === 'scripts')).toBe(true)
  })

  test('no TARGET row describes a directory that already exists', () => {
    // The half of the ratchet `PINNED` does not cover. `PINNED` asserts every
    // `'target'` PATH is still absent; nothing asserted the same of a policy ROW,
    // and the difference is not cosmetic: three separate consumers skip a
    // non-`'current'` row — `suffixes()` in `scripts/drift/check-layout.ts`,
    // `namingPattern` in `eslint/file-naming.config.ts`, and the suffix table
    // `scripts/build/generate-file-structure-doc.ts` renders, which marks it
    // `*(target)*` and drops its purpose from the tree. So a row left `'target'`
    // after its directory exists reads as "planned" while it means "unenforced",
    // and every gate stays green over it.
    const arrived = DIRECTORY_POLICY.filter(
      (row) => row.status === 'target' && existsSync(join(REPO_ROOT, globRoot(row.glob)))
    ).map((row) => row.glob)
    expect(arrived).toEqual([])
  })

  test('the target ratchet fires — the predicate is not vacuous', () => {
    // Every row is `'current'` today, so the assertion above passes over an
    // empty filter and would keep passing if `globRoot` silently returned the
    // wrong thing. The positive control runs the same predicate over a
    // synthetic `'target'` row naming a directory that certainly exists.
    const synthetic = {
      root: 'src',
      glob: 'src/domain/kernel/*.ts',
      purpose: 'a row that would be unenforced against a tree that is already here',
      require: ['*.ts'],
      forbid: [],
      maxLines: 400,
      status: 'target',
    } as const satisfies DirectoryPolicy

    expect(globRoot(synthetic.glob)).toBe('src/domain/kernel')
    expect(existsSync(join(REPO_ROOT, globRoot(synthetic.glob)))).toBe(true)
  })
})

describe('ceilings', () => {
  test('the barrel ceiling is FIRST, so it beats every tree ceiling', () => {
    expect(CEILINGS[0]?.glob).toBe('**/index.{ts,tsx}')
    expect(CEILINGS[0]?.maxLines).toBe(60)
  })

  test('the default is LAST, so anything more specific wins', () => {
    expect(CEILINGS.at(-1)?.glob).toBe('src/**/*.{ts,tsx}')
    expect(CEILINGS.at(-1)?.maxLines).toBe(400)
  })

  test('every ceiling explains itself', () => {
    expect(CEILINGS.filter((ceiling) => ceiling.why.trim().length < 10)).toEqual([])
  })
})

describe('the src/ deferral list', () => {
  test('every entry is a real rule id', () => {
    // The list names strings another module owns, so a typo would read as "this
    // rule is deferred" while naming no rule at all — the failure mode of every
    // such list.
    expect(SRC_DEFERRED.filter((rule) => !ALL_RULES.includes(rule))).toEqual([])
  })

  test('no deferred rule is enforcing for src/', () => {
    // The two sets have to stay disjoint. A rule that is both deferred and
    // enforcing would fail the build on work the table says somebody else owns,
    // which is how a handoff turns into a blocked branch.
    const enforced = SRC_DEFERRED.filter((rule) => ENFORCED_RULES.get(rule)?.has('src') === true)
    expect(enforced).toEqual([])
  })

  test('every rule NOT deferred is enforcing for src/, or is scripts-only', () => {
    // The ratchet that makes the deferral list honest rather than decorative:
    // the only reason for a `src/` rule to be report-only is an entry above.
    // Add one without the entry and this fails: "report-only" needs an owner.
    const unexplained = ALL_RULES.filter(
      (rule) =>
        (RULE_ROOTS[rule] ?? []).includes('src') &&
        !SRC_DEFERRED.includes(rule) &&
        !PENDING_FLIPS.has(rule) &&
        ENFORCED_RULES.get(rule)?.has('src') !== true
    )
    expect(unexplained).toEqual([])
  })
})

describe('pending flips', () => {
  test('every pending rule is a real rule id with a condition and an exit', () => {
    const bad = [...PENDING_FLIPS].filter(
      ([rule, flip]) => !ALL_RULES.includes(rule) || flip.until.length < 10 || flip.exit.length < 20
    )
    expect(bad).toEqual([])
  })

  test('no pending rule is enforcing yet — the flip deletes its row', () => {
    // The change that drains a rule adds `src` to ENFORCED_RULES AND deletes the
    // PENDING_FLIPS row in one change-set. A rule in both tables is a flip
    // half-done: the report would still say "report-only until" over a gate that
    // already fails.
    expect([...PENDING_FLIPS.keys()].filter((rule) => ENFORCED_RULES.has(rule))).toEqual([])
  })
})

describe('domain models manifest', () => {
  const MODELS_DIR = join(REPO_ROOT, 'src', 'domain', 'models')
  const onDisk = readdirSync(MODELS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

  test('every models/ directory on disk is declared', () => {
    expect(onDisk.filter((dir) => !MODELS_CHILDREN.includes(dir))).toEqual([])
  })

  test('a declared child absent from disk is PLANNED, not merely absent', () => {
    // A child may be declared ahead of its files only behind a `'target'`
    // PLANNED_FILES row. Without this, a child deleted from the tree would
    // linger in the manifest as a permission nobody uses.
    const absent = MODELS_CHILDREN.filter((child) => !onDisk.includes(child))
    const unplanned = absent.filter(
      (child) =>
        !PLANNED_FILES.some(
          (row) => row.status === 'target' && row.path.startsWith(`src/domain/models/${child}/`)
        )
    )
    expect(unplanned).toEqual([])
  })

  test('the import sub-areas are kebab, and every vendor prefix names a real adapter', () => {
    expect(IMPORT_SUBAREAS.filter((name) => !KEBAB.test(name))).toEqual([])
    const importRoot = join(MODELS_DIR, 'import')
    const files = [
      ...readdirSync(importRoot),
      ...(existsSync(join(importRoot, 'vendors')) ? readdirSync(join(importRoot, 'vendors')) : []),
    ]
    expect(IMPORT_VENDORS.filter((v) => !files.some((f) => f.startsWith(`${v}-`)))).toEqual([])
  })

  test('the sub-area classifier: formula is not form, the core has no sub-area', () => {
    expect(importSubareaFor('formula-ast.ts')).toBe('formula')
    expect(importSubareaFor('form-logic-service.ts')).toBe('form')
    expect(importSubareaFor('flow-step-service.ts')).toBe('flow')
    expect(importSubareaFor('zapier-node-service.ts')).toBe('vendors')
    expect(importSubareaFor('canonical-flow.ts')).toBeUndefined()
    expect(importSubareaFor('csv-export-adapter-service.ts')).toBeUndefined()
  })
})

describe('render subtrees', () => {
  test('RENDER_CHILDREN is the real tree', () => {
    const dir = join(REPO_ROOT, 'src', 'presentation', 'render')
    const onDisk = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
    expect([...RENDER_CHILDREN].sort()).toEqual(onDisk)
  })
})

describe('api cross-slug edges', () => {
  // Each row becomes an ESLint `allow` rule, so a row is a PERMISSION. The
  // census in `check-layout.ts` reads slug pairs only (on purpose), so nothing
  // else checks that a `fromPath` narrowing still points at a file that uses it:
  // a moved or emptied file would leave an allowance over nothing, and a later
  // file at that path would inherit it unannounced.
  test('every row states its reason, names two distinct slugs, and is unique', () => {
    for (const edge of API_CROSS_SLUG_EDGES) {
      expect(edge.why.length).toBeGreaterThan(40)
      expect(edge.from).not.toBe(edge.to)
    }
    const keys = API_CROSS_SLUG_EDGES.map((e) => `${e.from} -> ${e.to} ${e.fromPath ?? ''}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('every `fromPath` exists, sits in its `from` slug, and still imports the `to` slug', () => {
    for (const edge of API_CROSS_SLUG_EDGES.filter((e) => e.fromPath !== undefined)) {
      const path = edge.fromPath as string
      expect(path.startsWith(`src/presentation/api/${edge.from}/`)).toBe(true)
      expect(existsSync(join(REPO_ROOT, path))).toBe(true)
      const source = readFileSync(join(REPO_ROOT, path), 'utf8')
      const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '')
      expect(
        imports.some(
          (specifier) =>
            specifier.startsWith(`@/presentation/api/${edge.to}/`) ||
            specifier.startsWith(`../${edge.to}/`)
        )
      ).toBe(true)
    }
  })

  test('the MCP write tools reach the records API rules through ONE file', () => {
    // An MCP write IS a records-API write over another transport, so it runs
    // `record-rules` rather than a drifting copy. Slug-wide, the allowance
    // would cover every MCP file; the narrowing is the decision, so it is
    // pinned.
    const rows = API_CROSS_SLUG_EDGES.filter((e) => e.from === 'mcp' && e.to === 'tables')
    expect(rows.map((e) => e.fromPath)).toEqual(['src/presentation/api/mcp/write-tool-rules.ts'])
  })
})

describe('wire-contract route folds (models/api)', () => {
  test('every fold lands in a CANONICAL slug, from a segment that is not one', () => {
    // A segment that is already a slug needs no row — its directory IS its home —
    // and a row whose target is not a slug would send a contract into a
    // directory `unknown-api-slug` fails.
    const wrong = API_ROUTE_FOLDS.filter((row) => isSlug(row.segment) || !isSlug(row.slug)).map(
      (row) => `${row.segment} -> ${row.slug}`
    )
    expect(wrong).toEqual([])
  })

  test('a row agrees with SLUG_FOLDS wherever that table already folds the segment', () => {
    // Two tables naming two different slugs for one spelling is the defect this
    // table was written to end, one level down.
    const disagree = API_ROUTE_FOLDS.filter(
      (row) => SLUG_ALIASES[row.segment] !== undefined && SLUG_ALIASES[row.segment] !== row.slug
    ).map((row) => `${row.segment}: ${row.slug} here, ${SLUG_ALIASES[row.segment]} in SLUG_FOLDS`)
    expect(disagree).toEqual([])
  })

  test('no segment folds twice, no two groups share one home, every home is kebab-case', () => {
    const segments = API_ROUTE_FOLDS.map((row) => row.segment)
    const homes = API_ROUTE_FOLDS.map((row) => `${row.slug}/${row.home}`)
    expect(new Set(segments).size).toBe(segments.length)
    expect(new Set(homes).size).toBe(homes.length)
    expect(API_ROUTE_FOLDS.filter((row) => !KEBAB.test(row.home))).toEqual([])
  })

  test('every fold carries a reason', () => {
    expect(API_ROUTE_FOLDS.filter((row) => row.why.trim().length < 10)).toEqual([])
  })
})
