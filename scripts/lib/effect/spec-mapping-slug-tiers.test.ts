/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test, expect, describe } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { posixRelative } from '../posix-path'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../real-tree-test-budget'
import { FileSystemServiceLive } from './file-system-service'
import { SpecMappingServiceLive, getSpecsToRun } from './spec-mapping-service'
import { SLUG_TIER_ROWS } from './spec-mapping-slug-tiers'

/** `scripts/lib/effect/` -> the repository root. */
const REPO_ROOT = join(import.meta.dir, '..', '..', '..')

/** The Smart E2E cap of `check-quality.ts` (`MAX_E2E_SPECS`). */
const CAP = 24

const TestLayer = Layer.provide(SpecMappingServiceLive, FileSystemServiceLive)

const select = (changedFiles: readonly string[]): Promise<readonly string[]> =>
  Effect.runPromise(getSpecsToRun(changedFiles).pipe(Effect.provide(TestLayer)))

const FUNCTIONS = 'specs/tables/table-advanced/database-functions.spec.ts'
const TRIGGERS = 'specs/tables/table-advanced/database-triggers.spec.ts'
const SECRETS = 'specs/tables/table-advanced/database-secrets.spec.ts'
const CATALOGUE = 'specs/templates/catalogue-on-both-databases.spec.ts'

describe('pinned slug-tier specs', () => {
  test('every pinned spec file exists, since a missing one is dropped silently', () => {
    const pinned = SLUG_TIER_ROWS.flatMap(([, , files]) => files ?? [])
    expect(pinned.length).toBeGreaterThan(0)
    expect(pinned.filter((file) => !existsSync(join(REPO_ROOT, file)))).toEqual([])
  })

  // A source the `postgres` block's SQL lives in -> the spec files it must select.
  // The selection matches paths, so a probe holds whether or not its file exists.
  const CASES: readonly (readonly [string, readonly string[]])[] = [
    ['src/domain/models/app/postgres/functions/function.ts', [FUNCTIONS]],
    ['src/domain/models/app/postgres/triggers/trigger.ts', [TRIGGERS]],
    ['src/domain/models/app/postgres/secrets/secret.ts', [SECRETS]],
    ['src/domain/models/app/postgres/postgres.ts', [FUNCTIONS, TRIGGERS, SECRETS]],
    [
      'src/infrastructure/database/schema/postgres-functions-ddl.ts',
      [FUNCTIONS, TRIGGERS, SECRETS],
    ],
    ['src/infrastructure/database/schema/postgres-triggers-ddl.ts', [FUNCTIONS, TRIGGERS, SECRETS]],
    [
      'src/infrastructure/database/repositories/tables/database-function-repository-live.ts',
      [FUNCTIONS, SECRETS],
    ],
    ['src/application/use-cases/tables/call-database-function-program.ts', [FUNCTIONS, SECRETS]],
    ['src/application/use-cases/tables/database-secret-settings.ts', [SECRETS]],
    ['src/application/ports/contracts/trigger-secrets.ts', [SECRETS]],
    ['src/infrastructure/database/secret-settings.ts', [SECRETS]],
    ['src/presentation/api/tables/trigger-secrets-gate.ts', [SECRETS]],
    ['src/infrastructure/server/run-request-effect.ts', [SECRETS]],
    ['src/infrastructure/webhooks/webhook-outbox-queries.ts', [SECRETS]],
    ['src/application/use-cases/automations/tracked-background.ts', [SECRETS]],
    ['src/domain/models/app/tables/function-reach-service.ts', [FUNCTIONS]],
    ['src/presentation/api/tables/database-function-routes.ts', [FUNCTIONS]],
    ['src/infrastructure/database/engine-write.ts', [TRIGGERS]],
    ['src/infrastructure/database/ai-compute-listener.ts', [TRIGGERS]],
    ['src/infrastructure/database/ai-knowledge-listener.ts', [TRIGGERS]],
    ['src/infrastructure/database/table-queries/statement/error-handling.ts', [TRIGGERS]],
    ['src/domain/errors/driver-failure.ts', [TRIGGERS]],
    ['src/infrastructure/database/formula/formula-translator.ts', [CATALOGUE]],
    ['src/infrastructure/database/lookup/lookup-expressions.ts', [CATALOGUE]],
    ['src/infrastructure/database/schema/schema-initializer.ts', [CATALOGUE]],
  ]

  for (const [source, expected] of CASES) {
    test(`${source} keeps its spec file inside the ${CAP}-spec cap`, async () => {
      const kept = (await select([source])).slice(0, CAP)
      expect({ source, missing: expected.filter((spec) => !kept.includes(spec)) }).toEqual({
        source,
        missing: [],
      })
    })
  }
})

/** Every TypeScript file under `specs/`, with the `specs/` files it imports, by either spelling. */
const importsOfSpecs = (): ReadonlyMap<string, readonly string[]> =>
  new Map(
    readdirSync(join(REPO_ROOT, 'specs'), { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.ts'))
      .map((path) => {
        const file = join(REPO_ROOT, 'specs', path)
        const imported = [
          ...readFileSync(file, 'utf8').matchAll(/from '((?:\.{1,2}|@\/specs)\/[^']+)'/g),
        ]
        return [
          posixRelative(REPO_ROOT, file),
          imported.map(([, target = '']) =>
            target.startsWith('@/')
              ? `${target.slice(2)}.ts`
              : posixRelative(REPO_ROOT, `${resolve(dirname(file), target)}.ts`)
          ),
        ] as const
      })
  )

/** The spec files reaching `helper`, directly or through another helper. */
const specsReaching = (
  helper: string,
  imports: ReadonlyMap<string, readonly string[]>
): readonly string[] => {
  const reached = new Set([helper])
  // A Set visits what is added while it is walked, so this follows the chain to its end.
  for (const target of reached) {
    for (const [file, targets] of imports) if (targets.includes(target)) reached.add(file)
  }
  return [...reached].filter((file) => file.endsWith('.spec.ts'))
}

describe('the helpers the organisation specs share', () => {
  test(
    'a change to one alone selects every spec that imports it',
    async () => {
      const imports = importsOfSpecs()
      const helpers = [
        'specs/admin/organizations/_joiners-office.ts',
        'specs/authentication/_organizations.ts',
        'specs/helpers/two-organizations.ts',
        'specs/pages/organizations/_larkfield.ts',
        ...[...imports.keys()].filter((file) =>
          file.startsWith('specs/tables/permissions/_organization-')
        ),
      ]
      expect(helpers.length).toBeGreaterThan(5)
      for (const helper of helpers) {
        const reaching = specsReaching(helper, imports)
        expect({ helper, some: reaching.length > 0 }).toEqual({ helper, some: true })
        const kept = (await select([helper])).slice(0, CAP)
        expect({ helper, missing: reaching.filter((spec) => !kept.includes(spec)) }).toEqual({
          helper,
          missing: [],
        })
      }
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a helper no row names still selects nothing, and so does the registry', async () => {
    expect(await select(['specs/helpers/project-notes.ts'])).toEqual([])
    expect(await select(['specs/tables/permissions/organization-doors.ts'])).toEqual([])
  })
})
