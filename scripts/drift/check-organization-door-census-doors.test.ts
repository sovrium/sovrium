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
import { assertFloors } from '../lib/drift/floors'
import {
  NAMING_MODULES,
  builderUseOf,
  reachOf,
  selectorsIn,
} from '../lib/drift/organization-door-reach'
import {
  APP_TABLES,
  DOOR_CANARIES,
  NO_FILE,
  censusDoors,
  doorFloors,
  probeProof,
  probeProvenElsewhere,
  probeTree,
  readDoorSources,
  runDoorCensus,
  SPLIT_SPEC,
  SPLIT_STEP,
  type DoorCensusInput,
} from './check-organization-door-census-doors'
import type { OrganizationDoor } from '../../specs/tables/permissions/organization-doors'

const PROBE = 'src/infrastructure/database/probe.ts'
const STEP = 'APP-TABLES-ORGANIZATION-ISOLATION-001'
const BARE = 'const q = sql`SELECT * FROM ${tableIdentifier(name)}`\n'

const DOOR: OrganizationDoor = {
  kind: 'records-list',
  handler: PROBE,
  coverage: 'matrix',
  criterion: STEP,
}

const failuresOf = (text: string, more: Partial<DoorCensusInput> = {}): readonly string[] =>
  censusDoors(probeTree(text, more)).failures

const waiting = (
  modules: Readonly<Record<string, readonly string[]>>
): DoorCensusInput['file'] => ({
  ...NO_FILE,
  unjudged: { probe: { since: '2026-12-23', owner: 'x', owes: 'y', modules } },
})

const judged = (row: Partial<OrganizationDoor>): string =>
  failuresOf(BARE, {
    registry: [{ kind: 'records-list', handler: PROBE, ...row } as OrganizationDoor],
  }).join()

const declared = (uses: number): DoorCensusInput['file'] => ({
  ...NO_FILE,
  beyondOrganizations: { [PROBE]: { uses, reason: 'x' } },
})

const use = (specifier: string) =>
  builderUseOf({
    path: PROBE,
    text: `import { beyondOrganizations } from '${specifier}' // tenant-relation\nbeyondOrganizations(d)\n`,
  })

const NAMES = { objects: new Map(), limited: new Set<string>(), selectors: new Map() }
/** The tables handed out by `export const t = (d) => <body>`. */
const helper = (body: string) =>
  selectorsIn({ path: PROBE, text: `export const t = (d) => ${body}\n` }, new Map()).get('t')
const appReach = (text: string): readonly string[] => reachOf({ path: PROBE, text }, NAMES).app

describe('Organization Door Census, part C', () => {
  for (const canary of DOOR_CANARIES) {
    test(`${canary.expect}s ${canary.name}`, () => {
      expect(censusDoors(canary.input).failures.length > 0).toBe(canary.expect === 'flag')
    })
  }

  test('a door on the registry passes, and is a finding the day its row goes', () => {
    expect(failuresOf(BARE, { registry: [DOOR] })).toEqual([])
    expect(failuresOf(BARE).join()).toContain(`${PROBE}: reaches ${APP_TABLES} and is no door`)
  })

  test('a registry row names a module that exists, once', () => {
    const gone = { ...DOOR, handler: 'src/infrastructure/database/gone.ts' }
    expect(failuresOf('', { registry: [gone] }).join()).toContain('a module that is gone')
    expect(failuresOf(BARE, { registry: [DOOR, DOOR] }).join()).toContain('on 2 rows')
  })

  test('a row says what its coverage asks of it, and nothing else', () => {
    expect(judged({ coverage: 'matrix' })).toContain('names no criterion')
    expect(judged({ coverage: 'outside' })).toContain('carries no reason')
    expect(judged({ coverage: 'deferred' })).toContain('carries no reason')
    expect(judged({ coverage: 'outside', reason: 'x', criterion: STEP })).toContain('only a matrix')
    expect(judged({ coverage: 'deferred', reason: 'x' })).toBe('')
  })

  test('an engine table held to one organisation is named by a row, or waits for one', () => {
    const namedTables = ['system.runs']
    const wait = { since: '2026-12-23', owner: 'x', owes: 'y' }
    const file = { ...NO_FILE, unnamedTables: { 'system.runs': wait } }
    const registry = [{ ...DOOR, tables: namedTables }]
    expect(failuresOf('', { namedTables }).join()).toContain('that no row names')
    expect(failuresOf('', { namedTables, file })).toEqual([])
    expect(failuresOf(BARE, { namedTables, registry })).toEqual([])
    expect(failuresOf(BARE, { namedTables, registry, file }).join()).toContain('no longer waits')
  })

  test('the waiting list only shrinks', () => {
    expect(failuresOf(BARE, { file: waiting({ [PROBE]: [APP_TABLES] }) })).toEqual([])
    expect(failuresOf('', { file: waiting({ [PROBE]: [APP_TABLES] }) }).join()).toContain(
      'reaches nothing any more'
    )
    expect(
      failuresOf(BARE, { file: waiting({ [PROBE]: [APP_TABLES, 'system.runs'] }) }).join()
    ).toContain('no longer reaches system.runs')
    expect(
      failuresOf(BARE, { registry: [DOOR], file: waiting({ [PROBE]: [APP_TABLES] }) }).join()
    ).toContain('covered by the registry')
    expect(
      failuresOf(BARE, { file: waiting({ [PROBE]: [APP_TABLES] }), ceiling: 0 }).join()
    ).toContain('more than the 0')
  })

  test('an outside area covers what it holds, and goes when it holds nothing', () => {
    const file = { ...NO_FILE, outsideAreas: { 'src/infrastructure/database/': 'builds' } }
    expect(failuresOf(BARE, { file })).toEqual([])
    expect(failuresOf('', { file }).join()).toContain('an outside area reaching nothing')
  })

  test('a statement limited to nobody is declared with its count', () => {
    const text = `import { beyondOrganizations } from './table-queries/statement/tenant-relation'\nconst a = beyondOrganizations(d)\n`
    expect(failuresOf(text, { file: declared(1) })).toEqual([])
    expect(failuresOf(text, { file: declared(2) })).toHaveLength(1)
    expect(failuresOf('', { file: declared(1) }).join()).toContain('no longer is')
  })
})

describe('what a module reaches', () => {
  test('a relation is followed through a constant, and a fixed name is not a customer table', () => {
    expect(appReach('const r = quoteSqlIdentifier(t)\nconst q = `DELETE FROM ${r}`\n')).toEqual([
      'r',
    ])
    expect(appReach("const T = 'engine_x'\nconst q = `DELETE FROM ${T}`\n")).toEqual([])
  })

  test('a fragment handed to a tagged statement was named by the module that built it', () => {
    expect(appReach('const f = (r: SQL) => sql`SELECT 1 FROM ${r}`\n')).toEqual([])
    expect(appReach('const f = (r: string) => `SELECT 1 FROM ${r}`\n')).toEqual(['r'])
  })

  test('the FROM of a function or a comparison names no relation', () => {
    expect(appReach('const f = (c: string) => `EXTRACT(EPOCH FROM ${c})`\n')).toEqual([])
    expect(appReach('const f = (c: string) => `SUBSTRING(${c} FROM ${c})`\n')).toEqual([])
    expect(appReach('const f = (c: string) => `a IS DISTINCT FROM ${c}`\n')).toEqual([])
  })

  test('a helper hands out the table it names, and none when it holds the statement itself', () => {
    expect(helper("d.sql.systemTableRef('runs')")).toEqual(['system.runs'])
    expect(helper("sql.identifier('system_runs')")).toEqual(['system.runs'])
    expect(helper("sql`DELETE FROM ${sql.identifier('system_runs')}`")).toBeUndefined()
  })

  test('PostgreSQL names an engine table in two identifiers, and a column is none', () => {
    const limited = new Set(['system.runs', 'system.id'])
    const engine = (text: string) => reachOf({ path: PROBE, text }, { ...NAMES, limited }).engine
    const named = "sql.identifier('system')}.${sql.identifier('runs')"
    expect(engine(`const q = sql\`DELETE FROM \${${named}}\`\n`)).toEqual(['system.runs'])
    expect(
      engine("const q = sql`SELECT ${sql.identifier('system')}, ${sql.identifier('id')}`\n")
    ).toEqual([])
  })

  test('the builder is recognised by the module it comes from, not by its name', () => {
    expect(use('./table-queries/statement/tenant-relation').beyond).toBe(1)
    expect(use('./somewhere-else').beyond).toBe(0)
  })

  test('a re-export and a cast to the limited dialect cannot be read, so they are findings', () => {
    const from = "from './table-queries/statement/tenant-relation'"
    expect(
      builderUseOf({ path: PROBE, text: `export { tenantTarget } ${from}\n` }).unreadable
    ).toBe(true)
    expect(
      builderUseOf({ path: PROBE, text: 'const d = dialect as TenantDialect\n' }).unreadable
    ).toBe(true)
  })
})

const failuresProvenIn = (
  text: string,
  more?: Parameters<typeof probeProvenElsewhere>[1]
): string => censusDoors(probeProvenElsewhere(text, more)).failures.join('\n')

describe('a proof outside the matrix specs', () => {
  const PROOF = probeProof('API-KEYS-030')
  const SPLIT = { criterion: SPLIT_STEP, spec: SPLIT_SPEC }

  test('is refused where the test is a fixme, or no app serves several organisations', () => {
    expect(failuresProvenIn(PROOF)).toBe('')
    expect(failuresProvenIn(`test.fixme(\n  'API-KEYS-030: x')\n${PROOF}`)).toContain(
      'still a fixme'
    )
    expect(failuresProvenIn(PROOF.replace('startTenantApp', ''))).toContain(
      'starts no app of several organisations'
    )
  })

  test('is refused where no sweep runs the step', () => {
    const unswept = 'no live @regression'
    expect(failuresProvenIn(PROOF.replace("test('X", "test.fixme('X"))).toContain(unswept)
    expect(failuresProvenIn(PROOF.replace('@regression', '@spec'))).toContain(unswept)
    // The live regression of the file says nothing of a step in the test after it.
    const later = PROOF.replace("test('X", "test.skip('Y")
    expect(failuresProvenIn(`${probeProof('API-KEYS-031')}${later}`)).toContain(unswept)
  })

  test('is refused for a spec that is gone, and a proof no row stands on', () => {
    const proof = failuresOf('', {
      file: { ...NO_FILE, provenElsewhere: { 'API-KEYS-030': 'specs/x.spec.ts' } },
    }).join('\n')
    expect(proof).toContain('which is gone')
    expect(proof).toContain('no matrix row names it')
  })

  test('may be beside the matrix spec its id names, and nowhere else', () => {
    expect(failuresProvenIn(probeProof(SPLIT_STEP), SPLIT)).toBe('')
    expect(
      failuresProvenIn(probeProof(SPLIT_STEP), { ...SPLIT, spec: 'specs/x.spec.ts' })
    ).toContain('the step stays in specs/tables/permissions/')
  })

  test('is refused while the matrix spec opens the step too', () => {
    expect(failuresProvenIn(probeProof(STEP), { ...SPLIT, criterion: STEP })).toContain(
      'opens a step for it too'
    )
  })
})

describe('a broken instrument throws', () => {
  test('when nothing imports the statement builder any more', () => {
    const input = probeTree(BARE)
    const floors = doorFloors(input, censusDoors(input), 0)
    const importers = floors.filter(({ name }) => name === 'importer(s) of the statement builder')
    expect(importers).toHaveLength(1)
    expect(() => assertFloors(importers)).toThrow('below the floor')
  })

  const root = mkdtempSync(join(tmpdir(), 'sovrium-organization-doors-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const engine = { objects: new Map(), verdicts: new Map() }

  test('when a module naming the tables has moved', () => {
    expect(() => runDoorCensus({ ...engine, sources: [] }, root)).toThrow('repoint NAMING_MODULES')
  })

  test('when the walk reads almost nothing', () => {
    for (const path of [...NAMING_MODULES, 'src/a.ts']) {
      mkdirSync(join(root, dirname(path)), { recursive: true })
      writeFileSync(join(root, path), 'export {}\n')
    }
    expect(() => runDoorCensus({ ...engine, sources: readDoorSources(root) }, root)).toThrow(
      'below the floor'
    )
  })
})
