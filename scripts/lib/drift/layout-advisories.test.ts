/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The report-only layout rules and the `--explain` lines that name them.
 *
 * Every path here is SYNTHETIC (see the rulebook: a fixture under `scripts/**`
 * never spells a real path the next sweep might move), except where a test is
 * explicitly about a real shape that must keep its verdict.
 */

import { describe, expect, test } from 'bun:test'
import { ENFORCED_RULES } from '../../../eslint/layout'
import { auditAdvisories, effectfulFact, runAdvisoryCanaries } from './layout-advisories'
import { explainPath } from './layout-paths'

const rulesFor = (path: string, effectful?: boolean): readonly string[] =>
  auditAdvisories({
    path,
    isTest: false,
    isGenerated: false,
    ...(effectful === undefined ? {} : { effectful }),
  }).map((finding) => finding.rule)

describe('models-child-not-in-manifest', () => {
  test('an undeclared child and a loose models/ file report; a declared child does not', () => {
    expect(rulesFor('src/domain/models/shared/x.ts')).toEqual(['models-child-not-in-manifest'])
    expect(rulesFor('src/domain/models/x.ts')).toEqual(['models-child-not-in-manifest'])
    expect(rulesFor('src/domain/models/process-env/x.ts')).toEqual([])
    expect(rulesFor('src/domain/models/config-types/app-config.ts')).toEqual([])
  })
})

describe('import-subarea', () => {
  test('a cluster file at the root reports; the core does not', () => {
    expect(rulesFor('src/domain/models/import/formula-x.ts')).toEqual(['import-subarea'])
    expect(rulesFor('src/domain/models/import/n8n-x-service.ts')).toEqual(['import-subarea'])
    expect(rulesFor('src/domain/models/import/canonical-x.ts')).toEqual([])
  })

  test('inside a sub-area: the right one is silent, a wrong or undeclared one reports', () => {
    expect(rulesFor('src/domain/models/import/flow/flow-x.ts')).toEqual([])
    expect(rulesFor('src/domain/models/import/vendors/zapier-x.ts')).toEqual([])
    expect(rulesFor('src/domain/models/import/form/flow-x.ts')).toEqual(['import-subarea'])
    expect(rulesFor('src/domain/models/import/misc/x.ts')).toEqual(['import-subarea'])
  })
})

describe('unknown-api-slug', () => {
  test('a non-slug directory reports, an alias names its fold, a slug is silent', () => {
    expect(rulesFor('src/domain/models/api/combinators/x.ts')).toEqual(['unknown-api-slug'])
    const [alias] = auditAdvisories({
      path: 'src/domain/models/api/account/x.ts',
      isTest: false,
      isGenerated: false,
    })
    // A route group names its API_ROUTE_FOLDS home, so the finding says where to
    // move it rather than offering a URL-segment exception.
    expect(alias?.detail).toContain('`models/api/auth/account`')
    const at = (dir: string) =>
      auditAdvisories({
        path: `src/domain/models/api/${dir}/x.ts`,
        isTest: false,
        isGenerated: false,
      })
    expect(at('scim')[0]?.detail).toContain('`models/api/auth/scim`')
    expect(at('active-scope')[0]?.detail).toContain('spelling of `admin`')
    expect(at('combinators')[0]?.detail).not.toContain('URL-segment exception')
    expect(rulesFor('src/domain/models/api/tables/x.ts')).toEqual([])
    // A loose file at the api root is not a directory and has no slug to check.
    expect(rulesFor('src/domain/models/api/index.ts')).toEqual([])
  })
})

describe('loose-use-case and pure-logic-in-application', () => {
  test('a loose use-case reports; one inside a slug does not', () => {
    expect(rulesFor('src/application/use-cases/x.ts')).toEqual(['loose-use-case'])
    expect(rulesFor('src/application/use-cases/tables/x.ts')).toEqual([])
  })

  test('purity reports only on a gathered `false`, never on a barrel or a test', () => {
    expect(rulesFor('src/application/use-cases/tables/x.ts', false)).toEqual([
      'pure-logic-in-application',
    ])
    expect(rulesFor('src/application/use-cases/tables/x.ts', true)).toEqual([])
    expect(rulesFor('src/application/use-cases/tables/index.ts', false)).toEqual([])
    expect(
      auditAdvisories({
        path: 'src/application/use-cases/tables/x.test.ts',
        isTest: true,
        isGenerated: false,
        effectful: false,
      })
    ).toEqual([])
  })

  test('the purity fact reads imports, not prose', () => {
    const at = 'src/application/use-cases/tables/x.ts'
    expect(effectfulFact(at, "import { Effect } from 'effect'")).toBe(true)
    expect(effectfulFact(at, "import type { Schema } from 'effect/Schema'")).toBe(true)
    expect(effectfulFact(at, "import { X } from '@/application/ports/repositories/x'")).toBe(true)
    expect(effectfulFact(at, "import { X } from '../../ports/services/x'")).toBe(true)
    expect(effectfulFact(at, "import { db } from '@/infrastructure/database'")).toBe(true)
    expect(effectfulFact(at, "import { join } from 'node:path'")).toBe(true)
    expect(effectfulFact(at, 'const v = process.env.X')).toBe(true)
    expect(effectfulFact(at, "import { x } from '@/domain/models/app/x'")).toBe(false)
    expect(effectfulFact(at, "// we used to import from 'effect' here")).toBe(false)
    // Off the use-case tree the fact is not gathered at all.
    expect(effectfulFact('src/domain/kernel/x/y.ts', "import { Effect } from 'effect'")).toBe(
      undefined
    )
  })
})

describe('the advisory rules are report-only', () => {
  test('none is in ENFORCED_RULES', () => {
    // `models-child-not-in-manifest`, `import-subarea`, `unknown-api-slug` and
    // `loose-use-case` are not in this list: they enforce for `src/`.
    const ids = ['pure-logic-in-application']
    expect(ids.filter((rule) => ENFORCED_RULES.has(rule))).toEqual([])
  })

  test('unknown-api-slug enforces for src/', () => {
    expect(ENFORCED_RULES.get('unknown-api-slug')?.has('src')).toBe(true)
  })

  test('loose-use-case enforces for src/', () => {
    expect(ENFORCED_RULES.get('loose-use-case')?.has('src')).toBe(true)
  })

  test('the canaries pass against the real classifier', () => {
    expect(() => runAdvisoryCanaries()).not.toThrow()
  })
})

describe('--explain adjudicates every path it is asked about', () => {
  test('a models/app root file: scalar property, composer, or the shared-root line', () => {
    expect(explainPath('src/domain/models/app/version.ts')).toContain('scalar AppSchema property')
    expect(explainPath('src/domain/models/app/app-x.ts')).toContain('composer family')
    expect(explainPath('src/domain/models/app/tailwind-class-list.ts')).toContain(
      'shared vocabulary'
    )
    expect(explainPath('src/domain/models/app/tailwind-class-list.ts')).not.toContain('VERDICT')
  })

  test('a loose use-case names its candidate slug and its verdict', () => {
    const answer = explainPath('src/application/use-cases/list-activity-logs.ts')
    expect(answer).toContain('candidate home `use-cases/activity/`')
    expect(answer).toContain('VERDICT loose-use-case (ENFORCING for src/)')
  })

  test('use-cases/storage/ folds to buckets', () => {
    expect(explainPath('src/application/use-cases/storage/x.ts')).toContain(
      '`storage` folds to `buckets`'
    )
    // ...and the infrastructure AREA of the same name is not a fold.
    expect(explainPath('src/infrastructure/storage/x.ts')).not.toContain('folds to')
  })

  test('presentation paths get a home line', () => {
    expect(explainPath('src/presentation/render/resolve/x.ts')).toContain('server-rendered HTML')
    expect(explainPath('src/presentation/render/widgets/x.ts')).toContain('NOT a render subtree')
    expect(explainPath('src/presentation/islands/x-island.tsx')).toContain('a loose island')
    expect(explainPath('src/presentation/islands/parts/x.tsx')).toContain('tier 2')
    expect(explainPath('src/presentation/islands/gallery/x.tsx')).toContain('component-type')
    expect(explainPath('src/presentation/api/runtime/x.ts')).toContain('is a TIER')
    expect(explainPath('src/presentation/api/tables/x.ts')).toContain('answers HTTP')
    expect(explainPath('src/presentation/design/x.ts')).not.toContain('canonical feature slug')
  })

  test('the import and api trees name their sub-area or slug verdict', () => {
    expect(explainPath('src/domain/models/import/tally-x-service.ts')).toContain(
      'it belongs in `import/vendors/`'
    )
    expect(explainPath('src/domain/models/api/health/x.ts')).toContain('VERDICT unknown-api-slug')
  })
})
