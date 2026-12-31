/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  DATA_PLAN_DIR,
  LOOPBACK_READER,
  LOOPBACK_RULE,
  LOOPBACK_RULE_CONFIG,
  boundFindings,
  coverageFindings,
  familyOf,
  homeFindings,
  homesOf,
  isBindingFamily,
  isValidEntry,
  loopbackDoorFindings,
  loopbackRuleSeverity,
  loopbackSuppressions,
  planCensusOf,
  runDataPlanCoverage,
  type PlanCompiler,
} from './check-data-plan-coverage'

const SCHEMA = {
  $defs: {
    DataSource: { type: 'object' },
    KpiDataSource: { anyOf: [{ $ref: '#/$defs/DataSource' }] },
    SharedFilterBinding: { type: 'object' },
    PageCollection: { type: 'object' },
    RecordCreateAction: { properties: { source: { $ref: '#/$defs/DataSource' } } },
    PageComponent: {
      anyOf: [
        {
          properties: {
            type: { enum: ['kpi'] },
            dataSource: { $ref: '#/$defs/KpiDataSource' },
            bindTo: { $ref: '#/$defs/SharedFilterBinding' },
          },
        },
        { properties: { type: { enum: ['spreadsheet'] }, table: { type: 'string' } } },
        {
          properties: {
            type: { enum: ['container'] },
            children: { items: { $ref: '#/$defs/PageComponent' } },
            onClick: { $ref: '#/$defs/RecordCreateAction' },
          },
        },
      ],
    },
    Page: {
      properties: {
        collection: { $ref: '#/$defs/PageCollection' },
        components: { items: { $ref: '#/$defs/PageComponent' } },
      },
    },
  },
}

describe('the census', () => {
  const census = planCensusOf(SCHEMA)

  test('a component reaching a binding is data-bearing, with every kind it reaches', () => {
    expect([...(census.componentTypes.get('kpi') ?? [])].toSorted()).toEqual([
      'DataSource',
      'KpiDataSource',
    ])
  })

  test('a top-level table is the direct table kind', () => {
    expect([...(census.componentTypes.get('spreadsheet') ?? [])]).toEqual(['table'])
  })

  test('a child component and an action are not walked into', () => {
    expect(census.componentTypes.has('container')).toBe(false)
    expect(census.allComponentTypes.has('container')).toBe(true)
  })

  test('page-level bindings are binding kinds; an exempted family is not', () => {
    expect(census.bindingKinds.has('PageCollection')).toBe(true)
    expect(census.bindingKinds.has('SharedFilterBinding')).toBe(false)
  })

  test('families drop their numeric suffix', () => {
    expect(familyOf('DataSource_2')).toBe('DataSource')
    expect(isBindingFamily('SelectOptionsFrom')).toBe(true)
    expect(isBindingFamily('RecordTemplate')).toBe(false)
  })
})

const planKpi = (): void => undefined

describe('the manifest', () => {
  const census = planCensusOf(SCHEMA)

  test('a complete manifest has no finding', () => {
    expect(
      coverageFindings(census, {
        componentTypes: { kpi: planKpi, spreadsheet: 'not-planned: the sheet reads after load' },
        bindingKinds: {
          DataSource: planKpi,
          KpiDataSource: planKpi,
          PageCollection: planKpi,
          table: planKpi,
        },
      })
    ).toEqual([])
  })

  test('a missing case, a stale key and a bare string are each named', () => {
    expect(
      coverageFindings(census, {
        componentTypes: { kpi: planKpi, gone: planKpi },
        bindingKinds: { DataSource: 'later', KpiDataSource: planKpi, PageCollection: planKpi },
      })
    ).toEqual([
      "binding kind 'DataSource' is neither a compiler case function nor 'not-planned: <reason>'",
      "binding kind 'table' has no compiler case",
      "component type 'gone' is in the manifest but not in the schema (stale)",
      "component type 'spreadsheet' has no compiler case",
    ])
  })

  test('a not-planned entry needs a reason', () => {
    expect(isValidEntry('not-planned: ')).toBe(false)
    expect(isValidEntry('not-planned: an outside source reads live')).toBe(true)
  })
})

const manifestOf = (reason: string) => ({
  componentTypes: { gallery: reason },
  bindingKinds: {},
})

const plans =
  (...types: readonly string[]): PlanCompiler['plannedReadsOf'] =>
  (type) =>
    types.includes(type) ? [{ key: `/api/tables/probe/${type}` }] : []
const counts =
  (...types: readonly string[]): PlanCompiler['pageReadBound'] =>
  (page) => {
    const [node] = (page as { readonly components: readonly { readonly type: string }[] })
      .components
    return node !== undefined && types.includes(node.type) ? 1 : 0
  }
// A compiler whose case for `type` answers only an element bound to a read model.
const overReadModelOnly =
  (type: string): PlanCompiler['plannedReadsOf'] =>
  (asked, node) => {
    const source = node['dataSource']
    const bound = typeof source === 'object' && source !== null && 'readModel' in source
    return asked === type && bound ? [{}] : []
  }
const other = (): void => undefined

const ruleAt = (severity: string): string => `rules: { '${LOOPBACK_RULE}': '${severity}' },\n`

describe('a not-planned entry names its home', () => {
  test('a case to come, or a decided behaviour, is a home', () => {
    expect(homesOf('not-planned: needs its own case (case to come)')).toEqual(['a case to come'])
    expect(
      homesOf('not-planned: its window is the reader’s; read at mount (decided behaviour)')
    ).toEqual(['decided: read at mount'])
    expect(homesOf('not-planned: a drawer reads its record when the reader opens it')).toEqual([
      'decided: read on open',
    ])
    expect(homesOf('not-planned: drawn by the server in full')).toEqual([
      'decided: read by the server while the page is drawn',
    ])
  })

  test('an entry may name two homes: one per source it draws from', () => {
    expect(
      homesOf(
        'not-planned: over a system source, drawn by the server at render; over tables (case to come)'
      )
    ).toHaveLength(2)
  })

  test('a reason that says only why, never where, is a finding', () => {
    expect(homeFindings(manifestOf('not-planned: the gallery is hard to plan'))).toEqual([
      expect.stringContaining("component type 'gallery' is not planned and names no home"),
    ])
  })

  test('a variant of a planned case is held like any entry', () => {
    expect(
      homeFindings({
        componentTypes: {},
        bindingKinds: {},
        notPlannedVariants: { 'table: grouped': 'not-planned: a group summary, some day' },
      })
    ).toEqual([
      expect.stringContaining("variant 'table: grouped' is not planned and names no home"),
    ])
  })
})

describe('a planned entry is held to the compiler and the read bound', () => {
  const census = planCensusOf(SCHEMA)
  const manifest = {
    componentTypes: { kpi: planKpi, spreadsheet: 'not-planned: its own case (case to come)' },
    bindingKinds: {
      KpiDataSource: planKpi,
      DataSource: planKpi,
      table: 'not-planned: (case to come)',
    },
  }

  test('a planned type the compiler plans and the bound counts has no finding', () => {
    expect(
      boundFindings(census, manifest, {
        plannedReadsOf: plans('kpi'),
        pageReadBound: counts('kpi'),
      })
    ).toEqual([])
  })

  test('a case in the manifest that the dispatcher does not have is a finding', () => {
    expect(
      boundFindings(census, manifest, { plannedReadsOf: plans(), pageReadBound: counts('kpi') })
    ).toEqual([
      expect.stringContaining("'kpi' is planned in the manifest, but the compiler plans no read"),
    ])
  })

  test('a planned type with no unit in the read bound is a finding', () => {
    expect(
      boundFindings(census, manifest, { plannedReadsOf: plans('kpi'), pageReadBound: counts() })
    ).toEqual([expect.stringContaining("'kpi' is planned, but the page's read bound counts 0")])
  })

  test('a not-planned type the bound counts, or the compiler plans, is a finding', () => {
    expect(
      boundFindings(census, manifest, {
        plannedReadsOf: plans('kpi'),
        pageReadBound: counts('kpi', 'spreadsheet'),
      })
    ).toEqual([
      expect.stringContaining(
        "'spreadsheet' is not planned in the manifest, but the read bound counts 1"
      ),
    ])
    expect(
      boundFindings(census, manifest, {
        plannedReadsOf: plans('kpi', 'spreadsheet'),
        pageReadBound: counts('kpi'),
      })
    ).toEqual([
      expect.stringContaining(
        "'spreadsheet' is not planned in the manifest, but the compiler plans a read"
      ),
    ])
  })

  test('a type the compiler plans only over a read model can be marked planned', () => {
    expect(
      boundFindings(census, manifest, {
        plannedReadsOf: overReadModelOnly('kpi'),
        pageReadBound: counts('kpi'),
      })
    ).toEqual([])
  })

  test('a not-planned type the compiler plans over a read model is a finding', () => {
    expect(
      boundFindings(census, manifest, {
        plannedReadsOf: (asked, node) => [
          ...plans('kpi')(asked, node),
          ...overReadModelOnly('spreadsheet')(asked, node),
        ],
        pageReadBound: counts('kpi'),
      })
    ).toEqual([
      expect.stringContaining(
        "'spreadsheet' is not planned in the manifest, but the compiler plans a read"
      ),
    ])
  })

  test('a planned binding kind needs a planned component type carrying it with the same case', () => {
    expect(
      boundFindings(
        census,
        { ...manifest, bindingKinds: { ...manifest.bindingKinds, KpiDataSource: other } },
        { plannedReadsOf: plans('kpi'), pageReadBound: counts('kpi') }
      )
    ).toEqual([
      expect.stringContaining(
        "binding kind 'KpiDataSource' is planned, but no component type reaching it (kpi)"
      ),
    ])
  })
})

describe('the loopback door', () => {
  const door = mkdtempSync(join(tmpdir(), 'sovrium-loopback-door-'))
  afterAll(() => rmSync(door, { recursive: true, force: true }))
  const write = (path: string, text: string): void => {
    mkdirSync(join(door, path, '..'), { recursive: true })
    writeFileSync(join(door, path), text)
  }

  test('shut: the rule at error, no suppression, no reader', () => {
    write(LOOPBACK_RULE_CONFIG, ruleAt('error'))
    write(
      'eslint-suppressions.json',
      JSON.stringify({ 'src/a.ts': { 'sovrium/other': { count: 1 } } })
    )
    expect(loopbackDoorFindings(door)).toEqual([])
  })

  test('a suppression of the rule is refused, whatever its count', () => {
    write(
      'eslint-suppressions.json',
      JSON.stringify({ 'src/presentation/render/x.tsx': { [LOOPBACK_RULE]: { count: 1 } } })
    )
    expect(loopbackDoorFindings(door)).toEqual([
      expect.stringContaining('excuses src/presentation/render/x.tsx'),
    ])
    write('eslint-suppressions.json', '{}')
  })

  test('the rule softened, switched off or gone from its config is a finding', () => {
    expect(loopbackRuleSeverity(ruleAt('warn'))).toBe('warn')
    expect(loopbackRuleSeverity('rules: {}')).toBeUndefined()
    write(LOOPBACK_RULE_CONFIG, ruleAt('warn'))
    expect(loopbackDoorFindings(door)).toEqual([expect.stringContaining("is at 'warn'")])
    write(LOOPBACK_RULE_CONFIG, 'export default []\n')
    expect(loopbackDoorFindings(door)).toEqual([expect.stringContaining('is not switched on')])
    write(LOOPBACK_RULE_CONFIG, ruleAt('error'))
  })

  test('the loopback reader back on disk is a finding', () => {
    write(LOOPBACK_READER, 'export {}\n')
    expect(loopbackDoorFindings(door)).toEqual([expect.stringContaining('exists again')])
  })

  test('the suppression file is read by rule name only', () => {
    expect(loopbackSuppressions({ 'a.ts': { [LOOPBACK_RULE]: { count: 2 } }, 'b.ts': {} })).toEqual(
      ['a.ts']
    )
    expect(loopbackSuppressions(null)).toEqual([])
  })
})

describe('the run on a tree', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-data-plan-coverage-'))
  afterAll(() => rmSync(scratch, { recursive: true, force: true }))
  mkdirSync(join(scratch, 'schemas'))
  cpSync(join(REPO_ROOT, 'schemas/app.json'), join(scratch, 'schemas/app.json'))

  test('without the compiler directory it fails: the check is enforcing', async () => {
    const outcome = await runDataPlanCoverage({ root: scratch })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('does not exist')
    expect(outcome.report).toContain('  kpi: ')
  })

  test('the directory without its manifest fails', async () => {
    mkdirSync(join(scratch, DATA_PLAN_DIR), { recursive: true })
    writeFileSync(join(scratch, DATA_PLAN_DIR, 'compile.ts'), 'export {}\n')
    const outcome = await runDataPlanCoverage({ root: scratch })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('has no coverage.ts')
  })

  test('a partial manifest fails, naming what is missing', async () => {
    writeFileSync(join(scratch, DATA_PLAN_DIR, 'coverage.ts'), 'export {}\n')
    const outcome = await runDataPlanCoverage({
      root: scratch,
      loadManifest: async () => ({ componentTypes: { kpi: () => 0 }, bindingKinds: {} }),
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain("component type 'list' has no compiler case")
    expect(outcome.report).not.toContain("component type 'kpi' has no compiler case")
    // No compiler modules and no lint config in this tree: both are named.
    expect(outcome.report).toContain('does not export plannedReadsOf')
    expect(outcome.report).toContain(`${LOOPBACK_RULE} is not switched on`)
  })

  test('the real tree passes, with every not-planned entry under a home', async () => {
    const outcome = await runDataPlanCoverage()
    expect(outcome.report).toContain('each with a home')
    expect(outcome.ok).toBe(true)
  })
})
