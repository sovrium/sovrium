/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { runCanaries } from '../lib/drift/canaries'
import { IMPORT_CANARIES, importsGate, type CensusGate } from '../lib/drift/row-level-door-imports'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  DOOR_MATRIX_SPEC,
  evaluateRowLevelDoorCensus,
  readCensusInput,
  runRowLevelDoorCensus,
  stepIdsIn,
  assertVerdictExports,
  verdictAdoption,
  unnamedWholeReadVerdicts,
  verdictFailures,
  VERDICT_MODULE,
  WHOLE_READ_VERDICTS,
  type CensusDoor,
  type WholeReadVerdict,
} from './check-row-level-door-census'

const GUARD = 'src/presentation/api/tables/row-level-guard.ts'
const GATES: readonly CensusGate[] = [{ id: 'row-level-guard', module: GUARD }]

const SPEC = [
  "test('@regression', async () => {",
  "  await test.step('APP-X-DOOR-001: the list hides it', async () => {})",
  '  await test.step(`APP-X-DOOR-002: a read hides it`, async () => {})',
  '})',
  '',
].join('\n')

const BASE_FILES: Readonly<Record<string, string>> = {
  [GUARD]: 'export const guard = 1\n',
  'src/presentation/api/tables/list.ts': "import { guard } from './row-level-guard'\n",
  'src/application/read.ts':
    "import type { guard } from '@/presentation/api/tables/row-level-guard'\n",
  'src/presentation/api/tables/list.test.ts': "import { guard } from './row-level-guard'\n",
  'src/presentation/api/mcp/outside.ts': 'export const o = 1\n',
  [DOOR_MATRIX_SPEC]: SPEC,
}

const BASE_DOORS: readonly CensusDoor[] = [
  {
    kind: 'records-list',
    handler: 'src/presentation/api/tables/list.ts',
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-X-DOOR-001',
  },
  {
    kind: 'record-read',
    handler: 'src/application/read.ts',
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason: 'not yet driven',
  },
  {
    kind: 'mcp',
    handler: 'src/presentation/api/mcp/outside.ts',
    gate: 'outside',
    coverage: 'deferred',
    reason: 'its own spec',
  },
]

const scratch: string[] = []

/** A throwaway repository holding `files`, never the real `src/`. */
const fixture = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-door-census-'))
  scratch.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const census = (
  files: Readonly<Record<string, string>>,
  doors: readonly CensusDoor[] = BASE_DOORS
) => evaluateRowLevelDoorCensus(readCensusInput(fixture(files), GATES, doors))

afterAll(() => {
  for (const root of scratch) rmSync(root, { recursive: true, force: true })
})

describe('import detection', () => {
  test('the canary set holds', () => {
    expect(() =>
      runCanaries('test', IMPORT_CANARIES, (source) => importsGate(source, GUARD))
    ).not.toThrow()
  })

  test('a re-export is an import', () => {
    expect(
      importsGate(
        { path: 'src/presentation/api/tables/x.ts', text: "export * from './row-level-guard'\n" },
        GUARD
      )
    ).toBe(true)
  })
})

const adoptionOf = (files: Readonly<Record<string, string>>) =>
  verdictAdoption(readCensusInput(fixture(files), GATES, BASE_DOORS))

const VERDICT_IMPORT =
  "import { authorizeRead, tableGrantAdmits } from '@/application/use-cases/tables/permissions/authorize-record-verbs'\n"

describe('verdictAdoption', () => {
  test('a door naming a verdict-reaching export of its gate maps it', () => {
    const adoption = adoptionOf({
      ...BASE_FILES,
      [GUARD]: `${VERDICT_IMPORT}export const gateFor = () => authorizeRead()\n`,
      'src/application/read.ts':
        "import { gateFor } from '@/presentation/api/tables/row-level-guard'\n",
      'src/presentation/api/tables/list.ts': "import { gateFor } from './row-level-guard'\n",
    })
    expect(adoption.mapping).toEqual([
      'src/application/read.ts',
      'src/presentation/api/tables/list.ts',
    ])
    expect(adoption.recomposing).toEqual(['src/presentation/api/mcp/outside.ts'])
  })

  test('a gate export reaching a verdict through another declaration still counts', () => {
    const adoption = adoptionOf({
      ...BASE_FILES,
      [GUARD]: `${VERDICT_IMPORT}const inner = () => authorizeRead()\nexport const outer = () => inner()\n`,
      'src/presentation/api/tables/list.ts': "import { outer } from './row-level-guard'\n",
    })
    expect(adoption.mapping).toEqual(['src/presentation/api/tables/list.ts'])
  })

  test('importing the gate for a boolean or the caller maps nothing', () => {
    const adoption = adoptionOf({
      ...BASE_FILES,
      [GUARD]:
        `${VERDICT_IMPORT}export const passesGate = () => tableGrantAdmits()\n` +
        'export const guardForTable = () => 1\n',
      'src/application/read.ts':
        "import { passesGate } from '@/presentation/api/tables/row-level-guard'\n",
      'src/presentation/api/tables/list.ts': "import { guardForTable } from './row-level-guard'\n",
    })
    expect(adoption.mapping).toEqual([])
    expect(adoption.recomposing).toEqual([
      'src/application/read.ts',
      'src/presentation/api/mcp/outside.ts',
      'src/presentation/api/tables/list.ts',
    ])
  })

  test('the use-case boolean is no verdict, wherever it is imported from', () => {
    const adoption = adoptionOf({
      ...BASE_FILES,
      'src/presentation/api/mcp/outside.ts':
        "import { tableGrantAdmits } from '@/application/use-cases/tables/permissions/authorize-record-verbs'\n",
    })
    expect(adoption.mapping).toEqual([])
  })

  test('an outside door counts when it names the verdict itself', () => {
    const adoption = adoptionOf({
      ...BASE_FILES,
      'src/presentation/api/mcp/outside.ts':
        "import { authorizeUpdate } from '@/application/use-cases/tables/permissions/authorize-record-verbs'\n",
    })
    expect(adoption.mapping).toEqual(['src/presentation/api/mcp/outside.ts'])
  })

  test('a door importing a mapping door delegates, transitively', () => {
    const adoption = adoptionOf({
      ...BASE_FILES,
      'src/presentation/api/mcp/outside.ts':
        "import { authorizeUpdate } from '@/application/use-cases/tables/permissions/authorize-record-verbs'\n",
      'src/presentation/api/tables/list.ts': "import { x } from '../mcp/outside'\n",
      'src/application/read.ts': "import { y } from '@/presentation/api/tables/list'\n",
    })
    expect(adoption.delegating).toEqual([
      'src/application/read.ts',
      'src/presentation/api/tables/list.ts',
    ])
    expect(adoption.recomposing).toEqual([])
  })

  test('an outside records door is judged by the outside compiler, not counted as recomposing', () => {
    const PROGRAMS = 'src/application/use-cases/tables/outside-record-programs.ts'
    const READER = 'src/presentation/api/pages/outside-page-reader.ts'
    const input = readCensusInput(
      fixture({
        ...BASE_FILES,
        [PROGRAMS]: 'export const listOutsideRecords = 1\n',
        [READER]:
          "import { listOutsideRecords } from '@/application/use-cases/tables/outside-record-programs'\n",
      }),
      [...GATES, { id: 'outside-records', module: PROGRAMS }],
      [
        ...BASE_DOORS,
        {
          kind: 'page-render',
          handler: READER,
          gate: 'outside-records',
          coverage: 'deferred',
          reason: 'fixture',
        },
      ]
    )
    const adoption = verdictAdoption(input)
    expect(adoption.outsideCompiler).toEqual([READER])
    expect(adoption.recomposing).not.toContain(READER)
  })
})

describe('verdictFailures', () => {
  const adoption = {
    mapping: [],
    delegating: [],
    recomposing: ['a.ts'],
    businessRule: [],
    outsideCompiler: [],
  }

  test('a door reaching no verdict fails until it is named', () => {
    expect(verdictFailures(adoption, new Map())[0]).toContain(
      'a.ts: a door reaching no verb verdict'
    )
    expect(verdictFailures(adoption, new Map([['a.ts', 'why']]))).toEqual([])
  })

  test('an exception that now reaches a verdict fails, so the list only shrinks', () => {
    expect(
      verdictFailures({ ...adoption, recomposing: [] }, new Map([['a.ts', 'why']]))[0]
    ).toContain('a.ts: reaches a verdict now')
  })
})

describe('whole-read verdicts (proved on a fixture verdict; the registry is empty today)', () => {
  const PROGRAM = 'src/application/use-cases/tables/whole-read-fixture-program.ts'
  const NAME = 'readsEveryTableInFull'
  const VERDICTS: readonly WholeReadVerdict[] = [
    { module: PROGRAM, names: [NAME], why: 'a fixture verdict deciding the whole read' },
  ]
  const IMPORT_FROM_PROGRAM = '@/application/use-cases/tables/whole-read-fixture-program'
  const WITH_VERDICT = {
    ...BASE_FILES,
    [PROGRAM]: `export const ${NAME} = () => true\nexport const program = 1\n`,
    'src/presentation/api/tables/list.ts': [
      "import { guard } from './row-level-guard'",
      `import { ${NAME}, program } from '${IMPORT_FROM_PROGRAM}'`,
      '',
    ].join('\n'),
  }
  const adoptionWith = (files: Readonly<Record<string, string>>) =>
    verdictAdoption(readCensusInput(fixture(files), GATES, BASE_DOORS), VERDICT_MODULE, VERDICTS)

  test('the shipped registry is empty: no road serves a view written as a query', () => {
    expect(WHOLE_READ_VERDICTS).toEqual([])
  })

  test('a door naming the whole-read verdict maps it', () => {
    expect(adoptionWith(WITH_VERDICT).mapping).toEqual(['src/presentation/api/tables/list.ts'])
  })

  test('without the verdict registered, the same door reaches no verdict', () => {
    expect(adoptionOf(WITH_VERDICT).recomposing).toContain('src/presentation/api/tables/list.ts')
  })

  test('the same door dropping the judgement reaches no verdict, so it fails', () => {
    const dropped = adoptionWith({
      ...WITH_VERDICT,
      'src/presentation/api/tables/list.ts': [
        "import { guard } from './row-level-guard'",
        `import { program } from '${IMPORT_FROM_PROGRAM}'`,
        '',
      ].join('\n'),
    })
    expect(dropped.recomposing).toContain('src/presentation/api/tables/list.ts')
    expect(verdictFailures(dropped, new Map()).join('\n')).toContain(
      'src/presentation/api/tables/list.ts: a door reaching no verb verdict'
    )
  })

  test('an entry no door names is stale and fails', () => {
    const named = readCensusInput(fixture(WITH_VERDICT), GATES, BASE_DOORS)
    expect(unnamedWholeReadVerdicts(named, VERDICTS)).toEqual([])
    const unnamed = readCensusInput(fixture(BASE_FILES), GATES, BASE_DOORS)
    expect(unnamedWholeReadVerdicts(unnamed, VERDICTS)[0]).toContain(
      'no door names this whole-read verdict'
    )
  })

  test('throws when the verdict is no longer declared by its module', () => {
    const declaredAll = [
      'authorizeRead',
      'authorizeCreate',
      'authorizeUpdate',
      'authorizeDelete',
      'authorizeComment',
      'judgeTableGrant',
    ]
      .map((name) => `export const ${name} = 1\n`)
      .join('')
    expect(() =>
      assertVerdictExports(
        {
          gates: [],
          doors: [],
          sources: [
            { path: VERDICT_MODULE, text: declaredAll },
            { path: PROGRAM, text: 'export const somethingElse = 1\n' },
          ],
          matrixSpecText: '',
        },
        VERDICTS
      )
    ).toThrow(`no longer declares ${NAME}`)
  })
})

describe('assertVerdictExports', () => {
  test('throws when a verdict export is no longer declared', () => {
    const sources = [{ path: VERDICT_MODULE, text: 'export const authorizeRead = 1\n' }]
    expect(() =>
      assertVerdictExports({ gates: [], doors: [], sources, matrixSpecText: '' })
    ).toThrow('no longer declares authorizeCreate')
  })
})

describe('stepIdsIn', () => {
  test('reads single-quoted and template-string step titles', () => {
    expect([...stepIdsIn(SPEC)].sort()).toEqual(['APP-X-DOOR-001', 'APP-X-DOOR-002'])
  })
})

describe('the census over a fixture tree', () => {
  test('all green: exit 0 and the summary counts', () => {
    const outcome = census(BASE_FILES)
    expect(outcome).toEqual({
      ok: true,
      report:
        'Row-Level Door Census: 2 door(s) across 1 gate(s) (2 importer(s) found), 1 outside; ' +
        'coverage 1 matrix / 0 unit / 2 deferred; 2 matrix step(s).\n' +
        'Verdict adoption: 0 door module(s) name a verb verdict ' +
        `(${VERDICT_MODULE}, a verdict-reaching export of their gate, or one of ` +
        `${WHOLE_READ_VERDICTS.length} whole-read verdict(s)), 0 delegate to one, ` +
        '3 reach none (src/application/read.ts, src/presentation/api/mcp/outside.ts, ' +
        'src/presentation/api/tables/list.ts); 0 business-rule door(s) are out of scope; 0 outside-table door(s) are judged by the outside permission compiler.',
    })
  })

  test('a module importing the gate with no row fails', () => {
    const outcome = census({
      ...BASE_FILES,
      'src/presentation/api/tables/new-door.ts': "import { guard } from './row-level-guard'\n",
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/presentation/api/tables/new-door.ts (gate row-level-guard): imports the gate but has no row'
    )
    expect(outcome.report).toContain('or mark it deferred with a reason')
  })

  test('a row whose handler no longer imports the gate fails as stale', () => {
    const outcome = census({
      ...BASE_FILES,
      'src/application/read.ts': 'export const read = 1\n',
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/application/read.ts (gate row-level-guard): stale row, the file no longer imports'
    )
  })

  test('a row whose handler is gone fails as stale', () => {
    const { ['src/application/read.ts']: _gone, ...rest } = BASE_FILES
    const outcome = census(rest)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('stale row, the file no longer exists')
  })

  test('a duplicated handler fails', () => {
    const doors = [...BASE_DOORS, BASE_DOORS[0] as CensusDoor]
    const outcome = census(BASE_FILES, doors)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/presentation/api/tables/list.ts (gate row-level-guard): listed 2 times'
    )
  })

  test('a matrix row whose criterion opens no step fails', () => {
    const doors = BASE_DOORS.map((door) =>
      door.coverage === 'matrix' ? { ...door, criterion: 'APP-X-DOOR-099' } : door
    )
    const outcome = census(BASE_FILES, doors)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      `criterion APP-X-DOOR-099 opens no test.step in ${DOOR_MATRIX_SPEC}`
    )
  })

  test('a deferred row with no reason fails', () => {
    const doors = BASE_DOORS.map((door) =>
      door.gate === 'outside' ? { ...door, reason: undefined } : door
    )
    const outcome = census(BASE_FILES, doors)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('a deferred row carries no reason')
  })

  test('an outside row whose file is missing fails', () => {
    const { ['src/presentation/api/mcp/outside.ts']: _gone, ...rest } = BASE_FILES
    const outcome = census(rest)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/presentation/api/mcp/outside.ts (gate outside): the listed blind spot no longer exists'
    )
  })

  test('a second gate is a registry-only change', () => {
    const second = 'src/application/use-cases/tables/permissions/business-rule-gate.ts'
    const files = {
      ...BASE_FILES,
      [second]: 'export const gate = 1\n',
      'src/application/use-cases/tables/write.ts':
        "import { gate } from './permissions/business-rule-gate'\n",
    }
    const gates = [...GATES, { id: 'business-rule-gate', module: second }]
    const unlisted = evaluateRowLevelDoorCensus(readCensusInput(fixture(files), gates, BASE_DOORS))
    expect(unlisted.report).toContain(
      'src/application/use-cases/tables/write.ts (gate business-rule-gate): imports the gate but has no row'
    )
    const listed = evaluateRowLevelDoorCensus(
      readCensusInput(fixture(files), gates, [
        ...BASE_DOORS,
        {
          kind: 'record-update',
          handler: 'src/application/use-cases/tables/write.ts',
          gate: 'business-rule-gate',
          coverage: 'unit',
          reason: 'unit-tested',
        },
      ])
    )
    expect(listed.ok).toBe(true)
  })
})

describe('a gate over several modules and named exports (the table read verdict)', () => {
  const VERDICT = 'src/domain/models/app/auth/table-read-grant-service.ts'
  const PASSWORD = 'src/domain/models/app/auth/read-password-grant-service.ts'
  const EVALUATOR = 'src/domain/models/app/auth/permission-evaluator-service.ts'
  const PASSWORD_SPEC = 'specs/tables/permissions/password-read-grant.spec.ts'
  const READ_GATE: CensusGate = {
    id: 'table-read-verdict',
    module: VERDICT,
    also: [
      { module: PASSWORD },
      { module: EVALUATOR, names: ['hasReadPermissionForRoles', 'hasReadPermissionForCaller'] },
    ],
    matrixSpec: PASSWORD_SPEC,
  }
  const FILES: Readonly<Record<string, string>> = {
    ...BASE_FILES,
    [VERDICT]:
      "import { hasReadPermissionForCaller } from './permission-evaluator-service'\n" +
      'export const judgeTableReadGrant = () => hasReadPermissionForCaller()\n',
    [PASSWORD]: 'export const readPasswordAdmits = () => false\n',
    [EVALUATOR]:
      'export const hasReadPermissionForRoles = () => true\n' +
      'export const hasReadPermissionForCaller = () => true\n' +
      'export const hasCreatePermission = () => true\n',
    [PASSWORD_SPEC]: "await test.step('APP-TABLES-PASSWORD-READ-002: opens', async () => {})\n",
    'src/presentation/api/records.ts':
      "import { judgeTableReadGrant } from '@/domain/models/app/auth/table-read-grant-service'\n",
    'src/presentation/api/history.ts':
      "import { hasReadPermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'\n",
    'src/presentation/api/create.ts':
      "import { hasCreatePermission } from '@/domain/models/app/auth/permission-evaluator-service'\n",
  }
  const DOORS: readonly CensusDoor[] = [
    ...BASE_DOORS,
    {
      kind: 'records-list',
      handler: 'src/presentation/api/records.ts',
      gate: 'table-read-verdict',
      coverage: 'matrix',
      criterion: 'APP-TABLES-PASSWORD-READ-002',
    },
    {
      kind: 'record-read',
      handler: 'src/presentation/api/history.ts',
      gate: 'table-read-verdict',
      coverage: 'deferred',
      reason: 'refuses the password reader: asks the bare evaluator, not the verdict',
    },
  ]
  const run = (files: Readonly<Record<string, string>>, doors: readonly CensusDoor[] = DOORS) =>
    evaluateRowLevelDoorCensus(readCensusInput(fixture(files), [...GATES, READ_GATE], doors))

  test('green when every importer is a row; an importer of another export is no door', () => {
    const outcome = run(FILES)
    expect(outcome.report).not.toContain('create.ts')
    expect(outcome.ok).toBe(true)
  })

  test('a new door asking the verdict with no row fails', () => {
    const outcome = run({
      ...FILES,
      'src/presentation/api/new-read.ts':
        "import { judgeTableReadGrant } from '@/domain/models/app/auth/table-read-grant-service'\n",
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/presentation/api/new-read.ts (gate table-read-verdict): imports the gate but has no row'
    )
  })

  test('a new door asking a bare evaluator, or the password module, with no row fails', () => {
    const outcome = run({
      ...FILES,
      'src/presentation/api/bare.ts':
        "import * as evaluator from '@/domain/models/app/auth/permission-evaluator-service'\n",
      'src/presentation/api/pw.ts':
        "export const load = () => import('@/domain/models/app/auth/read-password-grant-service')\n",
    })
    expect(outcome.report).toContain('src/presentation/api/bare.ts (gate table-read-verdict)')
    expect(outcome.report).toContain('src/presentation/api/pw.ts (gate table-read-verdict)')
  })

  test('a matrix row names a step of the gate own spec, not the door matrix', () => {
    const outcome = run(
      FILES,
      DOORS.map((door) =>
        door.gate === 'table-read-verdict' && door.coverage === 'matrix'
          ? { ...door, criterion: 'APP-X-DOOR-001' }
          : door
      )
    )
    expect(outcome.report).toContain(
      `criterion APP-X-DOOR-001 opens no test.step in ${PASSWORD_SPEC}`
    )
  })

  test('a renamed evaluator fails, rather than every importer vanishing', () => {
    const outcome = run({
      ...FILES,
      [EVALUATOR]: 'export const hasReadPermissionForRoles = () => true\n',
    })
    expect(outcome.report).toContain(`${EVALUATOR} no longer declares hasReadPermissionForCaller`)
  })

  test('its doors stay out of verb-verdict adoption', () => {
    const adoption = verdictAdoption(readCensusInput(fixture(FILES), [...GATES, READ_GATE], DOORS))
    expect(adoption.recomposing).not.toContain('src/presentation/api/records.ts')
    expect(adoption.recomposing).not.toContain('src/presentation/api/history.ts')
  })
})

describe('the real repository', () => {
  test(
    'every door is accounted for on this tree',
    () => {
      const outcome = runRowLevelDoorCensus()
      expect(outcome.report).toStartWith('Row-Level Door Census: ')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
