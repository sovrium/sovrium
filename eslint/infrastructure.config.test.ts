/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pins Block B2 of `eslint/infrastructure.config.ts` — the single-file
 * exception that lets `src/domain/models/api/schema-defaults.ts` name
 * `Effect`, which Effect 4 forces because it has no value-taking way to spell a
 * schema default.
 *
 * WHY THIS NEEDS A TEST
 *
 * The exception works only because flat config does NOT merge same-named rules:
 * Block B2 wins for its one path purely by being declared AFTER Block B. That
 * is invisible in the file — reordering the two blocks, or adding a later block
 * matching `src/domain/**`, silently restores the ban or silently widens it,
 * and neither shows up as a failure anywhere else. `calculateConfigForFile`
 * resolves the REAL `eslint.config.ts` for a path, so it answers exactly the
 * question at issue: which `no-restricted-imports` actually applies here.
 *
 * ANTI-VACUITY
 *
 * "The bridge may import Effect" is an assertion about an ABSENCE, and an
 * absent rule would satisfy it just as well as a correctly relaxed one. Every
 * case therefore asserts the rule is PRESENT first, and the sibling cases
 * assert the ban is still in force — so a config that stopped applying to this
 * tree fails here rather than passing quietly.
 *
 * Note that the co-located `schema-defaults.test.ts` is NOT a valid probe for
 * any of this: `eslint/testing.config.ts` loads last and re-declares
 * `no-restricted-imports` for `src/**\/*.test.ts` with only the Playwright ban,
 * so every other restriction is off in a test file.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../scripts/lib/real-tree-test-budget'
import functionalConfig from './functional.config'
import { FUNCTIONAL_RULES, UNSTABLE_AI_PATTERNS } from './infrastructure.config'
import { untypedEslint } from './untyped-eslint'

const REPO_ROOT = new URL('..', import.meta.url).pathname
const BRIDGE = 'src/domain/models/api/schema-defaults.ts'
const SIBLINGS = ['src/domain/models/api/common.ts', 'src/domain/models/api/tables/tables.ts']

/**
 * The real config WITHOUT a TypeScript program (`./untyped-eslint`, which carries
 * the measurements). Built with one, this file peaked at 4.0 GB, and Bun 1.4.5's
 * `--isolate` kept that heap for the rest of the CI shard: the next 199 files
 * peaked at 13.6 GB together, 1.7 GB without it. The rules under test here
 * (`no-restricted-imports`) read import specifiers, never types, and the
 * type-aware rules still run over the bridge file in the `Lint` gate.
 */
const eslint = await untypedEslint(REPO_ROOT, BRIDGE)

type RestrictedPath = { readonly name: string; readonly importNames?: readonly string[] }

const pathsFor = async (filePath: string): Promise<readonly RestrictedPath[]> => {
  const config = await eslint.calculateConfigForFile(filePath)
  const rule = config.rules?.['no-restricted-imports'] as
    readonly [unknown, { readonly paths?: readonly RestrictedPath[] }] | undefined
  expect(rule, `no-restricted-imports must apply to ${filePath}`).toBeDefined()
  return rule?.[1]?.paths ?? []
}

const effectBanFor = async (filePath: string): Promise<RestrictedPath | undefined> =>
  (await pathsFor(filePath)).find((p) => p.name === 'effect')

/**
 * Every tree under `src/`, one representative file each, spanning all six
 * `no-restricted-imports` blocks.
 *
 * The point is the COVERAGE, not any one path: flat config resolves exactly one
 * block per file, so a package banned in five blocks and forgotten in the sixth
 * is banned "repo-wide" everywhere except the one tree that matters.
 */
const EVERY_BLOCK = [
  'src/domain/models/app/badge/badge.ts', // Block A
  'src/domain/models/app/automations/actions/ref.ts', // Block A2
  'src/domain/models/api/tables/tables.ts', // Block B
  BRIDGE, // Block B2
  'src/application/use-cases/auth/bootstrap-token.ts', // Block C1
  'src/infrastructure/server/server.ts', // Block C2
  'src/presentation/api/runtime/effect-validator.ts', // Block C2
  'src/cli/index.ts', // Block C2
]

describe('infrastructure.config Block B2 — the api/ Effect bridge', () => {
  test.each(SIBLINGS)(
    'a wire-format sibling still has Effect banned: %s',
    async (sibling) => {
      const ban = await effectBanFor(sibling)
      expect(ban, `the 'effect' path ban must apply to ${sibling}`).toBeDefined()
      expect(ban?.importNames).toContain('Effect')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the bridge file may import Effect',
    async () => {
      const ban = await effectBanFor(BRIDGE)
      expect(ban, "the 'effect' path ban must still be declared for the bridge").toBeDefined()
      expect(ban?.importNames).not.toContain('Effect')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the bridge file keeps every other Effect-runtime name banned',
    async () => {
      const ban = await effectBanFor(BRIDGE)
      expect([...(ban?.importNames ?? [])].sort()).toEqual(['Context', 'Layer', 'flow', 'pipe'])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the bridge file lints clean under the real config',
    async () => {
      const [result] = await eslint.lintFiles([BRIDGE])
      expect(result?.messages.map((m) => `${m.ruleId}: ${m.message}`)).toEqual([])
      expect(result?.errorCount).toBe(0)
      expect(result?.warningCount).toBe(0)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

/**
 * Block A2 — the explicit list of `src/domain/models/app/**` files that may name
 * `Effect` for a schema decoding default. Pinned in BOTH directions: every
 * listed file is exempt AND still imports `Effect` (a listed file that stopped
 * needing it is a dead exemption — `trigger/cron.ts` sat in the list after its
 * `timezone` default was removed), and a Block A neighbour keeps the ban.
 */
const A2_FILES = [
  'src/domain/models/app/automations/actions/ref.ts',
  'src/domain/models/app/pages/components/component-types/content/code-element.ts',
  'src/domain/models/app/pages/components/component-types/display/timeline/schema.ts',
  'src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts',
]

describe('infrastructure.config Block A2 — the domain decoding-default exception', () => {
  test.each(A2_FILES)(
    'Effect is permitted, Context/Layer stay banned: %s',
    async (filePath) => {
      const ban = await effectBanFor(filePath)
      expect(ban, `the 'effect' path ban must still be declared for ${filePath}`).toBeDefined()
      expect([...(ban?.importNames ?? [])].sort()).toEqual(['Context', 'Layer', 'flow', 'pipe'])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test.each(A2_FILES)(
    'the exemption is still used — imports Effect: %s',
    async (filePath) => {
      const source = await Bun.file(`${REPO_ROOT}${filePath}`).text()
      expect(source).toMatch(/^import \{[^}]*\bEffect\b[^}]*\} from 'effect'/m)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'a file that left the list is back under the full ban',
    async () => {
      const ban = await effectBanFor('src/domain/models/app/automations/trigger/cron.ts')
      expect(ban?.importNames).toContain('Effect')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('infrastructure.config — the removed validation packages are banned in EVERY block', () => {
  test.each(EVERY_BLOCK)(
    'zod is banned for: %s',
    async (filePath) => {
      const names = (await pathsFor(filePath)).map((p) => p.name)
      expect(names, `no block bans 'zod' for ${filePath}`).toContain('zod')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test.each(EVERY_BLOCK)(
    '@hono/zod-validator is banned for: %s',
    async (filePath) => {
      const names = (await pathsFor(filePath)).map((p) => p.name)
      expect(names, `no block bans '@hono/zod-validator' for ${filePath}`).toContain(
        '@hono/zod-validator'
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'every representative path actually exists',
    async () => {
      // Anti-vacuity. `calculateConfigForFile` answers happily for a path that
      // does not exist, so a renamed or deleted representative would keep passing
      // above while silently no longer standing for its block.
      const checked = await Promise.all(
        EVERY_BLOCK.map(async (p) => ({
          path: p,
          exists: await Bun.file(`${REPO_ROOT}${p}`).exists(),
        }))
      )
      expect(checked.filter((c) => !c.exists).map((c) => c.path)).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the ban message points at the replacement, not just at a prohibition',
    async () => {
      // The packages are uninstalled, which makes it tempting to call the ban
      // dead. It is not: an unresolved specifier raises nothing here, so deleting
      // these entries would let Zod back in silently. Pinning the message keeps
      // the entry pointing at Effect Schema rather than degrading to a bare ban.
      const zod = (await pathsFor(BRIDGE)).find((p) => p.name === 'zod') as
        { readonly message?: string } | undefined
      expect(zod?.message).toContain('Effect Schema')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

/**
 * The functional-rule scoping: the whole `functional/*` family OFF in the
 * imperative zones, ON in domain and application. Each probe asserts the
 * resolved severity on a REAL file, so a reordered block, a renamed tree or a
 * glob that stopped matching fails here instead of silently re-arming (or
 * disarming) a thousand call sites.
 */
describe('infrastructure.config — functional/* scoped by layer', () => {
  const severityOf = async (filePath: string, rule: string): Promise<string> => {
    const config = await eslint.calculateConfigForFile(filePath)
    const entry = config.rules?.[rule] as unknown
    const level = Array.isArray(entry) ? entry[0] : entry
    return level === 0 ? 'off' : level === 1 ? 'warn' : level === 2 ? 'error' : String(level)
  }

  const OFF_PROBES = [
    'src/infrastructure/database/table-queries/batch/batch-update.ts',
    'src/infrastructure/server/server.ts',
    'src/cli/commands/start.ts',
    'src/presentation/api/runtime/effect-validator.ts',
    'src/presentation/islands/data-table/editable-cell.tsx',
    'src/index.ts',
  ]
  const ON_PROBES = [
    'src/domain/models/app/badge/badge.ts',
    'src/application/use-cases/tables/table-operations.ts',
  ]

  test('FUNCTIONAL_RULES lists exactly the rules functional.config.ts arms', () => {
    const armed = functionalConfig.flatMap((block) => Object.keys(block.rules ?? {}))
    expect([...armed].sort()).toEqual([...FUNCTIONAL_RULES].sort())
  })

  test.each(OFF_PROBES)(
    'every functional rule is off in an imperative zone: %s',
    async (filePath) => {
      for (const rule of FUNCTIONAL_RULES) {
        expect(await severityOf(filePath, rule), `${rule} in ${filePath}`).toBe('off')
      }
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test.each(ON_PROBES)(
    'functional rules stay armed in domain/application: %s',
    async (filePath) => {
      for (const rule of [
        'functional/no-throw-statements',
        'functional/no-let',
        'functional/immutable-data',
      ]) {
        expect(await severityOf(filePath, rule), `${rule} in ${filePath}`).toBe('error')
      }
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'render keeps the family but no-expression-statements',
    async () => {
      const file = 'src/presentation/render/page/analytics-builders.tsx'
      expect(await severityOf(file, 'functional/no-expression-statements')).toBe('off')
      expect(await severityOf(file, 'functional/no-throw-statements')).toBe('error')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

/**
 * Gate 3 of the shadcn parity (ADR-045): the dependency allow-list. Every block
 * carries the bans. Each wrapper's exception lifts exactly one ban and keeps
 * the rest: a block over a path with no file fails ESLint Files Liveness, so
 * each lands with its wrapper.
 */
type RestrictedPattern = { readonly group: readonly string[] }

const patternsFor = async (filePath: string): Promise<readonly RestrictedPattern[]> => {
  const config = await eslint.calculateConfigForFile(filePath)
  const rule = config.rules?.['no-restricted-imports'] as
    readonly [unknown, { readonly patterns?: readonly RestrictedPattern[] }] | undefined
  return rule?.[1]?.patterns ?? []
}

describe('infrastructure.config — gate 3, the shadcn dependency allow-list', () => {
  test.each(EVERY_BLOCK)(
    'cn, date-fns and @tanstack/react-virtual are banned: %s',
    async (path) => {
      const names = (await pathsFor(path)).map((p) => p.name)
      expect(names).toEqual(expect.arrayContaining(['cn', 'date-fns', '@tanstack/react-virtual']))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test.each(EVERY_BLOCK)(
    '@radix-ui/* and date-fns/* are banned: %s',
    async (path) => {
      const groups = (await patternsFor(path)).flatMap((p) => p.group)
      expect(groups).toEqual(expect.arrayContaining(['@radix-ui/*', 'date-fns/*']))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the react-day-picker wrapper lifts date-fns and nothing else',
    async () => {
      const wrapper = 'src/presentation/islands/parts/day-picker.tsx'
      const names = (await pathsFor(wrapper)).map((p) => p.name)
      const groups = (await patternsFor(wrapper)).flatMap((p) => p.group)
      expect(names).not.toContain('date-fns')
      expect(groups).not.toContain('date-fns/*')
      expect(names).toEqual(
        expect.arrayContaining(['zod', '@hono/zod-validator', 'cn', '@tanstack/react-virtual'])
      )
      expect(groups).toContain('@radix-ui/*')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

/**
 * ADR-066 D1, D2: the sign-in protocol packages are banned in every block,
 * the two lifting wrappers included, until each adapter lands with its own
 * lifting block. The islands and the AI adapter tree are named on purpose: the
 * AI block restates C2 minus a different ban, and an island must never reach
 * either package.
 */
const CONFINED_AUTH_PROTOCOL_GROUPS = [
  'ldapts',
  'ldapts/*',
  '@noble/curves',
  '@noble/curves/*',
  '@noble/hashes',
  '@noble/hashes/*',
]

describe('infrastructure.config — ADR-066, the sign-in protocol packages', () => {
  test.each([
    ...EVERY_BLOCK,
    'src/presentation/islands/parts/day-picker.tsx',
    'src/infrastructure/ai/ai-service-live.ts',
    'src/presentation/islands/island-registry.ts',
  ])(
    'ldapts, @noble/curves and @noble/hashes are banned: %s',
    async (path) => {
      const groups = (await patternsFor(path)).flatMap((p) => p.group)
      expect(groups).toEqual(expect.arrayContaining(CONFINED_AUTH_PROTOCOL_GROUPS))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the Ethereum signature adapter lifts @noble/curves and @noble/hashes, and nothing else',
    async () => {
      const groups = (
        await patternsFor('src/infrastructure/auth/wallet/ethereum-signature.ts')
      ).flatMap((p) => p.group)
      expect(groups).not.toContain('@noble/curves')
      expect(groups).not.toContain('@noble/hashes/*')
      expect(groups).toEqual(expect.arrayContaining(['ldapts', 'ldapts/*', '@radix-ui/*']))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

/**
 * ADR-061 D6, DEC-1552 part 2a: `postal-mime` is banned in every block, the
 * lifting blocks (the day picker, the sheet island, the AI tree, the wallet
 * adapter) included, but the inbound-mail adapter's own lifting block. Each
 * lifting block restates C2 by hand, so each is named here: the one a future
 * edit forgets is the one tree where the parser would pass lint.
 */
const CONFINED_INBOUND_MAIL_GROUPS = ['postal-mime', 'postal-mime/*']

describe('infrastructure.config — ADR-061, the inbound-mail parser', () => {
  test.each([
    ...EVERY_BLOCK,
    'src/presentation/islands/parts/day-picker.tsx',
    'src/presentation/islands/sheet/sheet-client.ts',
    'src/infrastructure/ai/ai-service-live.ts',
    'src/infrastructure/auth/wallet/ethereum-signature.ts',
    'src/presentation/islands/island-registry.ts',
  ])(
    'postal-mime is banned: %s',
    async (path) => {
      const groups = (await patternsFor(path)).flatMap((p) => p.group)
      expect(groups).toEqual(expect.arrayContaining(CONFINED_INBOUND_MAIL_GROUPS))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the inbound-mail adapter lifts postal-mime, and nothing else',
    async () => {
      const groups = (
        await patternsFor('src/infrastructure/email/inbound/inbound-mail-parser-live.ts')
      ).flatMap((p) => p.group)
      expect(groups).not.toContain('postal-mime')
      expect(groups).not.toContain('postal-mime/*')
      expect(groups).toEqual(expect.arrayContaining(['ldapts', 'ldapts/*', '@radix-ui/*']))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

/**
 * ADR-046 D7: `effect/ai` and the `@effect/ai-*` providers only under
 * `src/infrastructure/ai/`. Two halves, because each can fail alone:
 *
 *  - CONFIG: every block carries the ban and the AI tree's lifting block
 *    lifts exactly it, read off the REAL config for real files;
 *  - BEHAVIOUR: the resolved rule, run over source text, refuses the shapes
 *    Effect Diagnostics cannot see (a type-only import, a re-export) and
 *    leaves `effect` and `effect/http` alone — a pattern that matched nothing,
 *    or everything, would pass the config half.
 */
const AI_TREE_FILE = 'src/infrastructure/ai/openai-compat-model.ts'
const AI_GROUPS = UNSTABLE_AI_PATTERNS.flatMap((p) => p.group)

describe('infrastructure.config — effect/ai confined to src/infrastructure/ai (ADR-046 D7)', () => {
  test.each([...EVERY_BLOCK, 'src/presentation/islands/parts/day-picker.tsx'])(
    'effect/ai and @effect/ai-* are banned: %s',
    async (path) => {
      const groups = (await patternsFor(path)).flatMap((p) => p.group)
      expect(groups).toEqual(expect.arrayContaining(AI_GROUPS))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the AI adapter tree lifts the AI ban and nothing else',
    async () => {
      const names = (await pathsFor(AI_TREE_FILE)).map((p) => p.name)
      const groups = (await patternsFor(AI_TREE_FILE)).flatMap((p) => p.group)
      for (const group of AI_GROUPS) expect(groups).not.toContain(group)
      expect(names).toEqual(
        expect.arrayContaining(['zod', '@hono/zod-validator', 'cn', 'date-fns'])
      )
      expect(groups).toEqual(expect.arrayContaining(['@radix-ui/*', 'date-fns/*']))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  // A use of the lift is an import of ANY specifier the ban refuses: the bare
  // `effect/ai` index or one of its `effect/ai/<Module>` subpaths, which the
  // AI tree imports per module so the bundle carries only what it calls. A
  // check for the bare index alone read that switch as a dead lift.
  test(
    'the lift is still used — the AI tree imports effect/ai or an effect/ai/* module',
    async () => {
      const source = await Bun.file(`${REPO_ROOT}${AI_TREE_FILE}`).text()
      expect(source).toMatch(/from 'effect\/ai(?:\/[A-Za-z]+)?'/)
      expect(source).toContain("from '@effect/ai-openai-compat'")
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  const verifyAs = async (path: string, source: string): Promise<readonly string[]> => {
    const config = await eslint.calculateConfigForFile(path)
    const rule = config.rules?.['no-restricted-imports'] as Linter.RuleEntry
    const linter = new Linter({ configType: 'flat' })
    return linter
      .verify(
        source,
        [
          {
            files: ['**/*.ts'],
            languageOptions: { parser, ecmaVersion: 2022, sourceType: 'module' },
            rules: { 'no-restricted-imports': rule },
          },
        ] as Linter.Config[],
        'probe.ts'
      )
      .map((m) => `${String(m.ruleId)}: ${m.message}`)
  }

  const REFUSED = [
    "import { LanguageModel } from 'effect/ai'",
    "import type { LanguageModel } from 'effect/ai'",
    "export { LanguageModel } from 'effect/ai'",
    "export * from 'effect/ai'",
    "import * as LanguageModel from 'effect/ai/LanguageModel'",
    "import { OpenAiClient } from '@effect/ai-openai-compat'",
    "import { AnthropicClient } from '@effect/ai-anthropic/AnthropicClient'",
  ]

  test.each(REFUSED)(
    'a use-case is refused: %s',
    async (source) => {
      const messages = await verifyAs(
        'src/application/use-cases/tables/table-operations.ts',
        source
      )
      expect(messages).toHaveLength(1)
      expect(messages[0]).toContain('ADR-046 D7')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test.each(REFUSED)(
    'the AI adapter tree may: %s',
    async (source) => {
      expect(await verifyAs(AI_TREE_FILE, source)).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test.each([
    "import { Effect } from 'effect'",
    "import { HttpClient } from 'effect/http'",
    "import { AiService } from '@/application/ports/services/ai-service'",
  ])(
    'a neighbouring specifier is not caught: %s',
    async (source) => {
      expect(await verifyAs('src/presentation/api/runtime/effect-validator.ts', source)).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
