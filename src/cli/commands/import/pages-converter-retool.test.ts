/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { buildDeflatedZip } from '@/application/use-cases/automations/action-handlers/file/zip'
import { AppSchema } from '@/domain/models/app'
import { migratedPagesReportSchema } from '@/domain/models/app/design/adapters/pages/migrate/migrated-pages-report'
import { IMPORT_SNAPSHOT_FORMAT } from '@/domain/models/import/snapshot-manifest'
import { convertMigratedPages, type PageConversion } from './pages-converter'
import type { MigrationSnapshot } from '@/application/ports/services/migrated-pages'

/**
 * The page converter on the REAL Retool classic ToolScript export pinned with
 * the Retool classic facts (`export-sample/toolscript/` beside them, MIT,
 * upstream-verbatim), read only. The members are zipped in memory, the pinned
 * licence left out, as the ZIP Retool hands the operator; and once more under
 * a `GUI/` root, as the repository the sample comes from re-packed it.
 */

const SAMPLE = join(
  import.meta.dir,
  '../../../../scripts/baselines/design-system-adapters/retool/classic-2026-10-19/export-sample/toolscript'
)

const members = (root: string) =>
  readdirSync(SAMPLE, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('LICENSE'))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name)
      return { name: `${root}${relative(SAMPLE, path)}`, bytes: new Uint8Array(readFileSync(path)) }
    })

const snapshotOf = (zip: Uint8Array): MigrationSnapshot => ({
  manifest: {
    format: IMPORT_SNAPSHOT_FORMAT,
    version: 1,
    tool: 'retool-classic',
    exportKind: 'zip',
    fetchedAt: '1970-01-01T00:00:00.000Z',
    source: { uri: 'inventory.toolscript.zip', ids: [] },
    domains: ['pages'],
    attachments: { downloaded: 0, skipped: 0 },
    files: [],
    cursors: [],
  },
  raw: new Map([['raw/export.zip', zip]]),
})

const converted = (conversion: PageConversion) => {
  if (!conversion.ok) throw new Error(conversion.message)
  return conversion.plan
}

const countBy = (items: readonly string[]): Readonly<Record<string, number>> =>
  items.reduce<Record<string, number>>(
    (counts, item) => ({ ...counts, [item]: (counts[item] ?? 0) + 1 }),
    {}
  )

type Report = typeof migratedPagesReportSchema.Type

interface Node {
  readonly type: string
  readonly content?: string
  readonly props?: { readonly className?: string }
  readonly children?: readonly Node[]
}

const nodesOf = (nodes: readonly Node[]): readonly Node[] =>
  nodes.flatMap((node) => [node, ...nodesOf(node.children ?? [])])

describe('the real Retool classic ToolScript export', () => {
  const plan = converted(convertMigratedPages(snapshotOf(buildDeflatedZip(members('')))))
  const report = plan.report as Report
  const pages = plan.pages as readonly {
    readonly name: string
    readonly components: readonly Node[]
  }[]
  const nodesOn = (name: string) =>
    nodesOf(pages.find((page) => page.name === name)?.components ?? [])

  test('reads the same app from a ZIP re-packed under a root folder', () => {
    const wrapped = converted(convertMigratedPages(snapshotOf(buildDeflatedZip(members('GUI/')))))
    expect(wrapped).toEqual(plan)
  })

  test('writes its two screens as two pages, at their own paths, from their own files', () => {
    expect(report.created).toEqual([
      { name: 'inventory', path: '/inventory', file: 'src/inventory.rsx', nodes: 3 },
      { name: 'add-inventory', path: '/add-inventory', file: 'src/addInventory.rsx', nodes: 12 },
    ])
  })

  test('counts each page’s nodes by kit type', () => {
    expect(report.structure.map(({ page, depth, types }) => ({ page, depth, types }))).toEqual([
      { page: 'inventory', depth: 2, types: { tabs: 1, table: 1, container: 1 } },
      {
        page: 'add-inventory',
        depth: 4,
        types: {
          container: 1,
          text: 2,
          form: 1,
          textarea: 2,
          'number-input': 2,
          select: 1,
          input: 1,
          flex: 1,
          button: 1,
        },
      },
    ])
  })

  test('reports the two charts and, on each page, the header’s navigation', () => {
    expect(countBy(report.unmapped.map((entry) => `${entry.page} ${entry.component}`))).toEqual({
      'inventory Navigation': 1,
      'inventory Chart': 2,
      'add-inventory Navigation': 1,
    })
  })

  test('lists its seven expressions verbatim, and no JSX object prop', () => {
    expect(
      report.unbound.map(({ page, component, expression }) => `${page} ${component} ${expression}`)
    ).toEqual([
      'inventory Container {{ self.viewKeys[0] }}',
      'inventory Tabs {{ self.values[0] }}',
      'inventory Table {{ getInventoryPaginated.data }}',
      'inventory Table {{ getTableSize.data.count[0] }}',
      'inventory Column {{ _.startCase(item) }}',
      'add-inventory Select {{ getLocations.data }}',
      'add-inventory Select {{ item.location }}',
    ])
    expect(JSON.stringify(plan.pages)).not.toContain('{{')
  })

  test('names its six queries for the data migration, five with their SQL file', () => {
    expect(report.leftBehind).toHaveLength(6)
    expect(report.leftBehind.filter((entry) => entry.file !== undefined)).toHaveLength(5)
  })

  test('keeps the add-inventory form unbound, its fields in row order and Submit aligned to the end', () => {
    expect(report.forms).toEqual([])
    const add = nodesOn('add-inventory')
    expect(
      add.filter((node) => node.type !== 'text' && node.type !== 'flex').map((node) => node.type)
    ).toEqual([
      'container',
      'form',
      'textarea',
      'textarea',
      'number-input',
      'number-input',
      'select',
      'input',
      'button',
    ])
    const row = add.find((node) => node.children?.some((child) => child.content === 'Submit'))
    expect(row?.props?.className).toBe('justify-end')
    expect(add.some((node) => /(?:^|\s)h-/.test(node.props?.className ?? ''))).toBe(false)
  })

  test('writes pages the app schema accepts, and a section the report schema accepts', () => {
    expect(Schema.decodeUnknownExit(AppSchema)({ name: 'inventory', pages: plan.pages })._tag).toBe(
      'Success'
    )
    expect(Schema.is(migratedPagesReportSchema)(plan.report)).toBe(true)
  })
})

const refusal = (conversion: PageConversion): string => (conversion.ok ? '' : conversion.message)

describe('a Retool classic ZIP the converter refuses', () => {
  test('one of a ToolScript version the pinned facts do not describe', () => {
    const future = members('').map((entry) =>
      entry.name === 'metadata.json'
        ? {
            ...entry,
            bytes: new TextEncoder().encode(JSON.stringify({ toolscriptVersion: '2.0.0' })),
          }
        : entry
    )
    const message = refusal(convertMigratedPages(snapshotOf(buildDeflatedZip(future))))
    expect(message).toContain('Retool classic ToolScript ZIP')
    expect(message).toContain('2.0.0')
    expect(message).toContain('retool/classic-2026-10-19')
  })

  test('one holding an entry whose path leaves the archive', () => {
    const slip = [...members(''), { name: '../outside.rsx', bytes: new Uint8Array([60]) }]
    expect(refusal(convertMigratedPages(snapshotOf(buildDeflatedZip(slip))))).toContain(
      'a path that leaves the archive'
    )
  })
})
