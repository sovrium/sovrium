/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pins the ONE path-scoped allowance in `eslint/boundaries.config.ts`: the edge
 * `src/infrastructure/server/domain-runtime.ts -> infrastructure-app-layer`.
 *
 * WHY THIS NEEDS A TEST
 *
 * `infrastructure-app-layer` is a single-file category split out of
 * `infrastructure-layer` for one purpose — to make every importer of
 * `createAppLayer` visible, because importing it drags the whole runtime in,
 * and on a recovery path that is a boot deadlock. The allowance for the
 * server's domain runtime is therefore narrowed by a `file: { path }` matcher
 * rather than by element TYPE, and that narrowing is the entire safety
 * property: widen it to `t('infrastructure-server')` and every file under
 * `src/infrastructure/server/**` may reach `createAppLayer`, with nothing
 * anywhere failing.
 *
 * ANTI-VACUITY
 *
 * "domain-runtime.ts may import app-layer" is an assertion about an ABSENCE,
 * and a `boundaries/dependencies` rule that stopped applying to this tree — or
 * a `path` matcher that silently matched nothing and fell through — would
 * satisfy it just as well as a correctly narrowed allowance. Every negative
 * case therefore asserts the rule is PRESENT and still firing, naming both
 * element types, so a disabled or mis-scoped config fails here rather than
 * passing quietly.
 *
 * WHY `lintText` OVER REAL FIXTURE FILES
 *
 * The negative cases need a server file that imports `createAppLayer`, which
 * must not exist in the tree. `lintText` supplies the source and an EXISTING
 * file path, so the element resolves the way the real thing would. The path
 * must be a real file: typed linting rejects a virtual one outright
 * (`Parsing error: ESLint was configured to run on <tsconfigRootDir>/...`),
 * which would report as `ruleId: null` and is exactly the failure the message
 * assertions below catch.
 */

import { describe, expect, test } from 'bun:test'
import { untypedEslint } from './untyped-eslint'
import { MEASURED_INFRA_AREAS, PLANNED_FILES } from './layout'
import boundariesConfig, { ALL_INFRASTRUCTURE } from './boundaries.config'

const REPO_ROOT = new URL('..', import.meta.url).pathname

/** The one file the path-scoped allowance names. */
const DOMAIN_RUNTIME = 'src/infrastructure/server/domain-runtime.ts'

/**
 * Real files standing in for "some OTHER file in a tree that must not reach the
 * app layer". Two siblings of the allowed file plus one presentation module, so
 * a regression that widened the allowance by type and one that dropped the
 * `to`-side restriction altogether are distinguishable.
 */
const FORBIDDEN_IMPORTERS = [
  'src/infrastructure/server/server-reload.ts',
  'src/infrastructure/server/lifecycle.ts',
  'src/presentation/render/resolve/app-vars-resolver.ts',
]

const IMPORTS_APP_LAYER = [
  "import { createAppLayer } from '@/infrastructure/layers/app-layer'",
  '',
  'export const probe = createAppLayer',
  '',
].join('\n')

/**
 * WHY THIS INSTANCE OPTS OUT OF SINGLE-RUN MODE — `CI=true` IS THE TRIGGER
 *
 * `inferSingleRun`
 * (`node_modules/@typescript-eslint/typescript-estree/dist/parseSettings/inferSingleRun.js`)
 * turns single-run mode ON whenever `process.env.CI === 'true'` and the resolved
 * config carries `parserOptions.project` — which this repo's does, via
 * `eslint/functional.config.ts` and `eslint/total-dispatch.config.ts`. In that
 * mode typescript-eslint builds its Programs ONCE from the files on disk and
 * never honours the in-memory text `lintText` supplies, so the type-aware rules
 * below run an on-disk AST underneath a four-line `SourceCode` and crash on the
 * mismatch (`line.match is not a function`, then `path.includes is not a
 * function`). CI sets `CI=true` for every job, so without this the
 * 14 `lintText` cases here pass locally and fail in CI, deterministically.
 *
 * The opt-out is scoped to THIS `ESLint` instance rather than set as the
 * `TSESTREE_SINGLE_RUN=false` environment variable, because `bun test` runs
 * every test file in one process and an env mutation would leak both ways
 * across sibling files. The real `bun run lint` keeps single-run mode and the
 * speed that comes with it — only this harness needs per-call text.
 */
/**
 * WHY THIS INSTANCE BUILDS NO TYPESCRIPT PROGRAM
 *
 * The real config WITHOUT `parserOptions.project` and without the rules that
 * need types (`./untyped-eslint`, which carries the measurements): building the
 * program made this file alone peak at 12.8 GB, the whole of CI unit shard 1's
 * peak. Nothing here needs types: `boundaries/*` reads import specifiers and
 * resolved paths. The type-aware rules still run over these files in the
 * `Lint` gate. With no program the single-run trap above cannot fire; the
 * opt-out stays set inside the helper in case a project ever comes back.
 */
const eslint = await untypedEslint(REPO_ROOT, DOMAIN_RUNTIME)

const boundariesMessagesFor = async (
  filePath: string,
  source: string = IMPORTS_APP_LAYER
): Promise<readonly string[]> => {
  const [result] = await eslint.lintText(source, { filePath })
  const messages = result?.messages ?? []
  // A `null` ruleId is a fatal parse error, not a boundaries verdict — surface
  // it rather than letting it read as "no violation".
  expect(
    messages.filter((m) => m.ruleId === null).map((m) => m.message),
    `${filePath} must parse under the real config`
  ).toEqual([])
  return messages.filter((m) => m.ruleId === 'boundaries/dependencies').map((m) => m.message)
}

describe('boundaries.config — the server domain-runtime composition root', () => {
  test('domain-runtime.ts may import the app layer', async () => {
    expect(await boundariesMessagesFor(DOMAIN_RUNTIME)).toEqual([])
  }, 180_000)

  test('the real domain-runtime.ts lints clean under the real config', async () => {
    const [result] = await eslint.lintFiles([DOMAIN_RUNTIME])
    expect(result?.messages.map((m) => `${m.ruleId}: ${m.message}`)).toEqual([])
    expect(result?.errorCount).toBe(0)
    expect(result?.warningCount).toBe(0)
  }, 180_000)

  test.each(FORBIDDEN_IMPORTERS)(
    'no other file may import the app layer: %s',
    async (filePath) => {
      const messages = await boundariesMessagesFor(filePath)
      expect(messages.length, `${filePath} must still be refused the app layer`).toBe(1)
      expect(messages[0]).toContain('infrastructure-app-layer')
    },
    180_000
  )
})

/**
 * Pins `infrastructure-server -> presentation`: NOTHING is allowed.
 *
 * A file that holds nothing but refusals is indistinguishable from a harness
 * that has stopped reporting. So the positive case is a CONTROL: a file
 * importing another infrastructure area, which the policy permits. It asserts
 * the harness still speaks; it pins no exception.
 *
 * The real assertions are the negative ones, TWO of them:
 *
 *   1. a `route-setup/` file is refused presentation. This is the half that
 *      fails if someone "unblocks" a new file by restoring
 *      `t('presentation-api-middleware')` to the `infrastructure-server` rule.
 *   2. a NON-server infrastructure area is refused. This is the anti-vacuity
 *      half: it fails if the rule stopped applying to the tree at all rather
 *      than becoming narrower.
 *
 * Both assert the message names `presentation-api`, which is a prefix of every
 * element the `api/` tree resolves to — `presentation-api` with a slug,
 * `presentation-api-middleware`, `presentation-api-runtime`. The assertion is
 * written not to care which.
 *
 * THE SPECIFIERS BELOW ARE REAL PATHS AND MUST TRACK THE TREE. They are written
 * `@/presentation/…`, with no `src/` prefix, so a path-rewriting codemod whose
 * token pattern is anchored at `src/` cannot see them. An unresolvable specifier
 * yields NO boundaries message, so the allow-tests go on passing because they
 * expect `[]`, and the refusal-tests fail because they expect exactly one. If
 * these ever fail together again, check that the path still resolves BEFORE
 * reading the failure as a rule change.
 */

/** The `to` side under test: the client-ip accessor, in the middleware tier. */
const IMPORTS_API_MIDDLEWARE = [
  "import { getRequestClientIp } from '@/presentation/api/middleware/client-ip'",
  '',
  'export const probe = getRequestClientIp',
  '',
].join('\n')

/**
 * A legal edge, for the POSITIVE CONTROL: an `infrastructure-server` file
 * reaching another infrastructure area.
 *
 * What is left without it is a file of refusals, and a file of refusals passes
 * vacuously the moment the harness stops producing messages at all. This
 * asserts the other direction once: the same harness, the same fixture shape,
 * an import the rules permit, and `[]` back.
 */
const IMPORTS_INFRASTRUCTURE_EGRESS = [
  "import { withFetchTimeout } from '@/infrastructure/egress/with-fetch-timeout'",
  '',
  'export const probe = withFetchTimeout',
  '',
].join('\n')

/**
 * The two files of `route-setup/`.
 *
 * Neither may name a presentation module. `static-assets.ts` serves build
 * artefacts (it is the one standing `hono-route` carve-out in
 * `CAPABILITY_HOMES`); `island-dir-sweep.ts` reads the island chunk directory
 * off disk at boot.
 *
 * Two entries, because that is what catches a path-scoped rule that names one
 * file and misses its neighbour: letting a refusal set shrink as the tree moves
 * is how a negative test quietly stops covering anything.
 *
 */
const FORBIDDEN_ROUTE_SETUP_IMPORTERS = [
  'src/infrastructure/server/route-setup/static-assets.ts',
  'src/infrastructure/server/route-setup/island-dir-sweep.ts',
]

/**
 * A NON-server infrastructure area. `infrastructure-database` falls under the
 * base `INFRASTRUCTURE_WITHOUT_SERVER` rule, whose `to:` list names no
 * presentation type at all — so it must still be refused the exact specifier
 * the three files above are still allowed.
 */
const FORBIDDEN_API_UTIL_IMPORTERS = [
  'src/infrastructure/database/account-purge.ts',
  'src/infrastructure/database/activity-log-retention.ts',
]

describe('boundaries.config — what W5c left of infrastructure -> presentation', () => {
  // The POSITIVE CONTROL, and the only test in this file that expects `[]`.
  //
  // Every other assertion here is a refusal, and a refusal is indistinguishable
  // from a harness that has stopped reporting. This one fails if the rule
  // engine goes silent, if the fixture stops resolving, or if someone narrows
  // `infrastructure-server` far enough to break its own area — none of which
  // the refusals below can see.
  test('a stayer may still import another infrastructure area', async () => {
    expect(
      await boundariesMessagesFor(
        'src/infrastructure/server/route-setup/static-assets.ts',
        IMPORTS_INFRASTRUCTURE_EGRESS
      )
    ).toEqual([])
  }, 180_000)

  // No exception list remains, so "everything else" is now simply EVERYTHING:
  // both `route-setup/` stayers and a non-server infrastructure area, all
  // refused the same specifier.
  test.each([...FORBIDDEN_ROUTE_SETUP_IMPORTERS, ...FORBIDDEN_API_UTIL_IMPORTERS])(
    'every infrastructure file is refused the presentation tree: %s',
    async (filePath) => {
      const messages = await boundariesMessagesFor(filePath, IMPORTS_API_MIDDLEWARE)
      expect(messages.length, `${filePath} must still be refused presentation middleware`).toBe(1)
      expect(messages[0]).toContain('presentation-api')
    },
    180_000
  )
})

/**
 * Pins the DIRECTION of the island tier ladder.
 *
 * With ONE element type and a self-allowance, `shared/x.ts -> components/y.tsx`
 * would be as legal as the reverse. The ladder has four element types —
 * `presentation-island-{runtime,hooks,parts}` plus the `presentation-island`
 * catch-all — and each tier's `to:` list holds its own tier and the ones below
 * it.
 *
 * ANTI-VACUITY, and it is the whole reason this block exists. "An up-edge is
 * refused" is an assertion about an ABSENCE, and it would be satisfied just as
 * well by an element pattern that matched nothing — which is the exact failure
 * mode these patterns are exposed to, because they are declared BEFORE the
 * `presentation-island` catch-all pattern and a reordering makes all three
 * govern an empty set in silence. So the down-edge is asserted too: if the
 * tier types stopped claiming their files, the refusal below would still pass
 * (the catch-all's self-allowance would permit everything) but nothing would be
 * enforcing the ladder, and only the second test can tell the difference.
 *
 * THE PATHS MUST TRACK THE TREE. The specifiers are written `@/presentation/…`,
 * which a path-rewriting codemod cannot see — its token pattern is anchored at
 * `src/`. An unresolvable specifier yields NO boundaries message, so a stale
 * one makes the refusal test fail and the allowance test pass, which is the
 * signature to check for before reading a failure here as a rule change.
 */

/** A `parts/` module — the tier ABOVE `runtime/` and `hooks/`. */
const IMPORTS_ISLAND_PARTS = [
  "import { useDeferredComponent } from '@/presentation/islands/parts/deferred-component'",
  '',
  'export const probe = useDeferredComponent',
  '',
].join('\n')

/** A `runtime/` module — the FLOOR of the ladder, legal from every tier. */
const IMPORTS_ISLAND_RUNTIME = [
  "import { createIslandQueryClient } from '@/presentation/islands/runtime/query-client'",
  '',
  'export const probe = createIslandQueryClient',
  '',
].join('\n')

/**
 * One file per tier that may NOT reach `parts/`: the floor and the middle rung.
 *
 * Two entries rather than one, for the reason the `route-setup/` list above
 * records: a single entry cannot catch a rule that names one tier and forgets
 * its neighbour.
 */
const FORBIDDEN_PARTS_IMPORTERS = [
  'src/presentation/islands/runtime/query-client.ts',
  'src/presentation/islands/hooks/use-debounced-value.ts',
]

describe('boundaries.config — the island tier ladder', () => {
  // The POSITIVE CONTROL. Down the ladder is legal from every tier, and this is
  // what fails if the three tier patterns stop claiming their files or the
  // `to:` lists lose the floor.
  test.each([
    'src/presentation/islands/hooks/use-debounced-value.ts',
    'src/presentation/islands/parts/deferred-component.ts',
  ])(
    'a tier may import DOWN to runtime/: %s',
    async (filePath) => {
      expect(await boundariesMessagesFor(filePath, IMPORTS_ISLAND_RUNTIME)).toEqual([])
    },
    180_000
  )

  test.each(FORBIDDEN_PARTS_IMPORTERS)(
    'no tier may import UP to parts/: %s',
    async (filePath) => {
      const messages = await boundariesMessagesFor(filePath, IMPORTS_ISLAND_PARTS)
      expect(messages.length, `${filePath} must be refused the parts tier`).toBe(1)
      expect(messages[0]).toContain('presentation-island-parts')
    },
    180_000
  )
})

/**
 * The area list and the element list are ONE list, and this is what says so.
 *
 * `ALL_INFRASTRUCTURE` is the `to:` side of every rule that lets a layer reach
 * infrastructure; the elements are what the plugin matches files against. Two
 * hand-written enumerations of the same areas can go out of step invisibly: an
 * area present as an element but absent from `ALL_INFRASTRUCTURE` is a
 * directory nothing may import and nothing reports, while the reverse is a rule
 * naming a type the plugin THROWS on — a whole-lint-run outage waiting for
 * someone to lint a matching file.
 *
 * The elements are now derived from `MEASURED_INFRA_AREAS`. `ALL_INFRASTRUCTURE`
 * is deliberately written out, because each entry carries the note saying why
 * that area is registered — prose a `.map()` would delete. This test is what
 * makes keeping the prose safe.
 */
describe('boundaries.config — the infrastructure area list', () => {
  test('ALL_INFRASTRUCTURE names exactly the derived area elements', () => {
    const derived = MEASURED_INFRA_AREAS.filter((area) => area !== 'layers')
      .map((area) => `infrastructure-${area}`)
      .sort()
    const declared = [...ALL_INFRASTRUCTURE].map((entry) => entry.element.type).sort()
    expect(declared).toEqual(derived)
  })

  test('`layers` is excluded from the derivation and declared by hand', () => {
    // Two elements in a fixed order, and the only type name that is singular.
    // If the filter ever drops, `infrastructure-layers` appears as a third
    // element claiming the same files as `infrastructure-layer` — and since
    // boundaries stops at the FIRST match, whichever comes first silently wins.
    expect(MEASURED_INFRA_AREAS).toContain('layers')
    expect([...ALL_INFRASTRUCTURE].map((entry) => entry.element.type)).not.toContain(
      'infrastructure-layers'
    )
  })
})

/**
 * `docs-manifest` — the in-binary manual's typed manifests (ADR-035 D8).
 *
 * Two directions, because the element is wide by design and a wide element is
 * only worth declaring if something still stops at its edge: the real registry
 * must lint clean (the manifests name domain schemas by VALUE, which is the
 * whole mechanism), and a manifest reaching the whole-runtime Layer must not.
 *
 * `infrastructure-app-layer` is the probe deliberately: it is the one area the
 * CLI itself is denied, so a regression that replaced `CLI_ALLOWLIST` with
 * "everything" is visible here and nowhere else.
 */
describe('boundaries.config — the docs manifest tree', () => {
  const DOCS_REGISTRY = 'src/docs/sections/registry.ts'

  test('the real section registry lints clean under the real config', async () => {
    const [result] = await eslint.lintFiles([DOCS_REGISTRY])
    expect(result?.messages.map((m) => `${m.ruleId}: ${m.message}`)).toEqual([])
    expect(result?.errorCount).toBe(0)
    expect(result?.warningCount).toBe(0)
  }, 180_000)

  test('a manifest may not reach the whole-runtime app layer', async () => {
    const messages = await boundariesMessagesFor(DOCS_REGISTRY)
    expect(messages.length).toBeGreaterThan(0)
  }, 180_000)

  /**
   * The fragment allowance — `allow: { dependency: { source: '**\/*.docs.md' } }`
   * — and why it is pinned in BOTH directions from the SAME element.
   *
   * ADR-035 co-locates a `*.docs.md` with the code it documents, and
   * `boundaries` types a file by the directory it sits in, so a fragment
   * inherits its NEIGHBOURS' element type. Once the manual grew articles about
   * routes, manifests began naming fragments typed `presentation-api` — an
   * element `CLI_ALLOWLIST` does not cover and must never cover, because the
   * same element also holds the route handlers.
   *
   * The allowance is therefore keyed on the import SPECIFIER, not on the target
   * element. That claim is only worth something if the closed half is asserted
   * beside the open one: a rule that had silently stopped applying to this tree
   * would satisfy "the handler is refused" perfectly. So both cases name the
   * same directory, the same element and the same slug, and differ only in the
   * shape of the specifier.
   */
  const IMPORTS_FRAGMENT = [
    "import body from '@/presentation/api/tables/records-crud.docs.md' with { type: 'file' }",
    '',
    'export const probe = body',
    '',
  ].join('\n')

  const IMPORTS_ROUTE_HANDLER = [
    "import { handleListRecords } from '@/presentation/api/tables/record-handlers'",
    '',
    'export const probe = handleListRecords',
    '',
  ].join('\n')

  test('a manifest may name a fragment outside the CLI allowlist', async () => {
    expect(await boundariesMessagesFor(DOCS_REGISTRY, IMPORTS_FRAGMENT)).toEqual([])
  }, 180_000)

  test('a manifest may NOT import code from that same element', async () => {
    const messages = await boundariesMessagesFor(DOCS_REGISTRY, IMPORTS_ROUTE_HANDLER)
    expect(messages).toHaveLength(1)
    // Name both element types: a regression that widened the allowance from a
    // specifier match to a `docs-manifest -> presentation-api` type edge is
    // exactly what this string stops reading as a pass.
    expect(messages[0]).toContain('"docs-manifest"')
    expect(messages[0]).toContain('"presentation-api"')
  }, 180_000)
})

/**
 * `admin-config` — the operator console as declarative config (ADR-035 D8).
 *
 * The element exists to hold ONE property: a console file may name the config
 * TYPES an operator names, and nothing else, by TYPE ONLY. That is not a
 * layering preference — the standalone binary loads `src/admin/app.ts` with
 * module specifiers left unresolved, so a value import is a config that fails
 * to load in the shipped product, while a type import is erased at transpile
 * time and cannot be.
 *
 * Before the move that property rested on the `sovrium` package specifier
 * resolving to types and nothing else. Under `src/` the console names
 * `@/domain/models/app`, which exports values too, so the property needed a
 * rule — and the rule needs the three probes below, because only the pair of
 * them separates "type-only is enforced" from "everything is allowed".
 */
describe('boundaries.config — the operator console config tree', () => {
  const CONSOLE_PAGE = 'src/admin/config/pages/home.ts'

  const TYPE_FROM_DOMAIN = [
    "import type { Page as PageConfig } from '@/domain/models/app'",
    '',
    'export const probe: PageConfig | undefined = undefined',
    '',
  ].join('\n')

  const VALUE_FROM_DOMAIN = [
    "import { AppSchema } from '@/domain/models/app'",
    '',
    'export const probe = AppSchema',
    '',
  ].join('\n')

  const TYPE_FROM_INFRASTRUCTURE = [
    "import type { AppLayer } from '@/infrastructure/layers/app-layer'",
    '',
    'export const probe: AppLayer | undefined = undefined',
    '',
  ].join('\n')

  test('the real console entry point lints clean under the real config', async () => {
    const [result] = await eslint.lintFiles(['src/admin/app.ts'])
    expect(result?.messages.map((m) => `${m.ruleId}: ${m.message}`)).toEqual([])
    expect(result?.errorCount).toBe(0)
    expect(result?.warningCount).toBe(0)
  }, 180_000)

  test('a console page may name a config type', async () => {
    expect(await boundariesMessagesFor(CONSOLE_PAGE, TYPE_FROM_DOMAIN)).toEqual([])
  }, 180_000)

  test('a console page may NOT import the same module by value', async () => {
    // The whole of the rule. Same specifier, same element, same slug as the
    // test above — only the import KIND differs, so a regression that dropped
    // `dependency: { kind: 'type' }` is visible here and in no other assertion.
    const messages = await boundariesMessagesFor(CONSOLE_PAGE, VALUE_FROM_DOMAIN)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"admin-config"')
    expect(messages[0]).toContain('"domain-app-root"')
  }, 180_000)

  test('a console page may NOT reach outside the domain models, even by type', async () => {
    // The other half: type-only is a narrowing of the two permitted elements,
    // not a licence over every element. `infrastructure-app-layer` is the probe
    // for the reason the docs-manifest block gives — it is the one area even
    // the CLI is denied.
    const messages = await boundariesMessagesFor(CONSOLE_PAGE, TYPE_FROM_INFRASTRUCTURE)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"admin-config"')
    expect(messages[0]).toContain('"infrastructure-app-layer"')
  }, 180_000)
})

/**
 * `cli-library` and `library-catalogue` — the installable library (ADR-035 A1.3).
 *
 * The invariant is an ABSENCE: nothing but the `library` commands and the docs
 * renderer may name the catalogue, and the catalogue names nothing but itself
 * and the config TYPES its fragments are typed against. So every closed edge is
 * probed beside an open one from the same element, for the reason the
 * docs-manifest block gives — a rule that had stopped applying would satisfy
 * "this is refused" perfectly on its own.
 */
describe('boundaries.config — the installable library', () => {
  const ENTRY = 'src/library/connection/qonto.ts'
  const OTHER_CLI_COMMAND = 'src/cli/commands/start.ts'

  const IMPORTS_CATALOGUE = [
    "export const probe = async () => import('@/library/manifest/catalogue')",
    '',
  ].join('\n')

  const TYPE_FROM_DOMAIN = [
    "import type { AppEncoded } from '@/domain/models/app'",
    '',
    'export const probe: AppEncoded | undefined = undefined',
    '',
  ].join('\n')

  const VALUE_FROM_DOMAIN = [
    "import { AppSchema } from '@/domain/models/app'",
    '',
    'export const probe = AppSchema',
    '',
  ].join('\n')

  test('the real catalogue, an entry, the verb and the docs renderer lint clean', async () => {
    const results = await eslint.lintFiles([
      'src/library/manifest/catalogue.ts',
      ENTRY,
      'src/cli/commands/library.ts',
      'src/cli/commands/docs-render.ts',
    ])
    expect(results.flatMap((r) => r.messages.map((m) => `${m.ruleId}: ${m.message}`))).toEqual([])
  }, 180_000)

  test('the library verb may import the catalogue', async () => {
    expect(await boundariesMessagesFor('src/cli/commands/library.ts', IMPORTS_CATALOGUE)).toEqual(
      []
    )
  }, 180_000)

  test('any other CLI command may NOT import the catalogue', async () => {
    const messages = await boundariesMessagesFor(OTHER_CLI_COMMAND, IMPORTS_CATALOGUE)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"cli"')
    expect(messages[0]).toContain('"library-catalogue"')
  }, 180_000)

  test('an entry may name a config type', async () => {
    expect(await boundariesMessagesFor(ENTRY, TYPE_FROM_DOMAIN)).toEqual([])
  }, 180_000)

  test('an entry may NOT import the same module by value', async () => {
    const messages = await boundariesMessagesFor(ENTRY, VALUE_FROM_DOMAIN)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"library-catalogue"')
    expect(messages[0]).toContain('"domain-app-root"')
  }, 180_000)

  test('an entry may NOT reach the whole-runtime app layer', async () => {
    const messages = await boundariesMessagesFor(ENTRY)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"library-catalogue"')
    expect(messages[0]).toContain('"infrastructure-app-layer"')
  }, 180_000)
})

/**
 * `assets/embedded-manual-live.ts -> docs-manifest` (ADR-035 A6) — the second
 * consumer of the section registry, granted to ONE path so an agent's manual
 * tools can read the manual from the server's own Layer graph.
 *
 * The refused half runs today, from a real sibling in the same element: a
 * regression that widened the pin to its folder (or to the type) turns it green.
 * The allowed half needs the file, which the implementing commit creates; it is
 * switched on by the file's `PLANNED_FILES` row flipping to `current`, which
 * `layout.test.ts` forces in that same commit. A `lintText` on a path that does
 * not exist is a parse error under typed linting, so it cannot run earlier.
 */
describe('boundaries.config — the manual read by an agent', () => {
  const MANUAL_LIVE = 'src/infrastructure/assets/embedded-manual-live.ts'
  const SIBLING = 'src/infrastructure/assets/design-kit-assets-live.ts'
  const IMPORTS_REGISTRY = [
    "export const probe = async () => (await import('@/docs/sections')).SECTIONS",
    '',
  ].join('\n')
  const arrived = PLANNED_FILES.some((row) => row.path === MANUAL_LIVE && row.status === 'current')

  test('the Live is a planned file, so the pin below names a path the law accepts', () => {
    expect(PLANNED_FILES.map((row) => row.path)).toContain(MANUAL_LIVE)
  })

  test('another assets file may NOT name the section registry', async () => {
    const messages = await boundariesMessagesFor(SIBLING, IMPORTS_REGISTRY)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"infrastructure-assets"')
    expect(messages[0]).toContain('"docs-manifest"')
  }, 180_000)

  test.if(arrived)(
    'the Live may name the section registry',
    async () => {
      expect(await boundariesMessagesFor(MANUAL_LIVE, IMPORTS_REGISTRY)).toEqual([])
    },
    180_000
  )
})

/**
 * Plugin v7 moved element descriptors to FOLDERS, and these probes hold the
 * three mechanisms the migration off the v6 `mode: 'file'` descriptors rests on.
 * Each one failing open would be silent: nothing in the plugin reports a policy
 * that has stopped applying.
 *
 *   1. `checkInternals: true`. A folder element makes every import between two
 *      of its files "internal", which the rule skips by default; under v6 every
 *      file was its own element and every such import was checked.
 *   2. Host categories. A single-file type (`infrastructure-app-layer`, the
 *      `cli-database*` capability files) is a `boundaries/files` category, and
 *      the folder that holds it is named on both layers (`hostType()`), so the
 *      child is not the host to any rule. Named on the element alone, every
 *      allowance to `infrastructure-layer` would reach `app-layer.ts` too.
 *   3. `file: { path }` pins. Under folder elements `element.path` is the
 *      FOLDER, so a v6 `{ element: { path: <file> } }` selector matches nothing
 *      and its allowance silently disappears. Each pin is probed beside a
 *      refused sibling from the same element, so a pin that widened to its
 *      folder fails as loudly as one that matched nothing.
 *
 * The migration itself was proved by a one-off verdict matrix (every
 * representative file of every element type and capture, against every other,
 * as a value and as a type import, plus every file the config pins: 57,826
 * probes, identical before and after). These are the cases from that matrix
 * whose verdict flips if one of the three mechanisms is undone.
 */
describe('boundaries.config — plugin v7 folder elements and file categories', () => {
  const importing = (specifier: string): string =>
    [`import * as target from '${specifier}'`, '', 'export const probe = target', ''].join('\n')

  type Block = {
    readonly settings: Record<string, unknown>
    readonly rules: Record<string, unknown>
  }
  const block = (boundariesConfig as readonly Block[])[0] as Block

  test('every element is a v7 folder descriptor, so no `mode` deprecation is printed', () => {
    const elements = block.settings['boundaries/elements'] as readonly Record<string, unknown>[]
    expect(elements.filter((element) => 'mode' in element).map((e) => e['type'])).toEqual([])
    expect(
      elements.filter((element) => element['partialMatch'] !== false).map((e) => e['type'])
    ).toEqual([])
    expect(block.settings['boundaries/files-single-match']).toBe(true)
    const [, options] = block.rules['boundaries/dependencies'] as readonly [
      string,
      Record<string, unknown>,
    ]
    expect(options['checkInternals']).toBe(true)
  })

  test('an import inside one folder element is still checked', async () => {
    // Both files are in the `src/infrastructure/layers` element; v7 calls the
    // edge internal. Without `checkInternals` it is skipped and reads clean.
    const messages = await boundariesMessagesFor(
      'src/infrastructure/layers/ai-embedding-repository-layer.ts',
      importing('./app-layer')
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"infrastructure-app-layer"')
  }, 180_000)

  test('a capability file reaches the host folder but not the category it holds', async () => {
    // `cli-database-write` may import `infrastructure-layer`; `app-layer.ts`
    // sits in that element's folder and must not inherit the allowance.
    expect(
      await boundariesMessagesFor(
        'src/cli/commands/seed.ts',
        importing('@/infrastructure/layers/table-layer')
      )
    ).toEqual([])
    const messages = await boundariesMessagesFor(
      'src/cli/commands/seed.ts',
      importing('@/infrastructure/layers/app-layer')
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('"infrastructure-app-layer"')
  }, 180_000)

  test.each([
    {
      pin: 'src/presentation/api/mcp/write-tool-rules.ts',
      sibling: 'src/presentation/api/mcp/action-call.ts',
      specifier: '@/presentation/api/tables/activity-feed-routes',
    },
    {
      pin: 'src/infrastructure/server/compose-hono-app.ts',
      sibling: 'src/infrastructure/server/server-reload.ts',
      specifier: '@/presentation/api/middleware/client-ip',
    },
    {
      pin: 'src/infrastructure/layers/page-renderer-layer.ts',
      sibling: 'src/infrastructure/layers/process-env-layer.ts',
      specifier: '@/presentation/api/middleware/client-ip',
    },
    {
      pin: 'src/cli/commands/docs-render.ts',
      sibling: 'src/cli/commands/backup.ts',
      specifier: '@/library/manifest/catalogue',
    },
  ])(
    'a `file: { path }` pin admits its file and refuses its sibling: $pin',
    async ({ pin, sibling, specifier }) => {
      expect(await boundariesMessagesFor(pin, importing(specifier))).toEqual([])
      const messages = await boundariesMessagesFor(sibling, importing(specifier))
      expect(messages, `${sibling} must still be refused ${specifier}`).toHaveLength(1)
    },
    180_000
  )
})

/**
 * No route reaches `infrastructure/{storage,realtime,ai}` (ADR-072): those
 * capabilities are behind ports, and NOTHING re-allows the areas to a route.
 * The importers are one real route file per area; each is refused by value AND
 * by type, and the message names the fix.
 */
describe('boundaries.config — no route reaches storage, realtime or AI', () => {
  const FORMERLY_LISTED = [
    ['src/presentation/api/buckets/streamed-upload.ts', 'storage/upload-spool', 'openUploadSpool'],
    [
      'src/presentation/api/tables/subscribe-handlers.ts',
      'realtime/channel-manager',
      'publishToChannel',
    ],
    [
      'src/presentation/api/agents/chat-request.ts',
      'ai/agents/chat-rate-limit',
      'checkChatRateLimit',
    ],
  ] as const

  test.each(FORMERLY_LISTED)(
    'a value import is refused: %s -> %s',
    async (filePath, module, name) => {
      const source = `import { ${name} } from '@/infrastructure/${module}'\n\nexport const probe = ${name}\n`
      const messages = await boundariesMessagesFor(filePath, source)
      expect(messages.length, `${filePath} must be refused ${module}`).toBe(1)
      expect(messages[0]).toContain('ports-for-route-behaviour.md')
    },
    180_000
  )

  test.each(FORMERLY_LISTED)(
    'a type import is refused too: %s -> %s',
    async (filePath, module, name) => {
      const source = `import type { ${name} } from '@/infrastructure/${module}'\n\nexport type Probe = typeof ${name}\n`
      const messages = await boundariesMessagesFor(filePath, source)
      expect(messages.length, `${filePath} must be refused ${module} by type`).toBe(1)
      expect(messages[0]).toContain('ports-for-route-behaviour.md')
    },
    180_000
  )
})
