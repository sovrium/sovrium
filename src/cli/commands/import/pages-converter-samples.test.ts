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
 * The page converter on the Notion samples written with the Notion facts
 * (the `export-sample/` folder of the Notion adapter contract, under
 * `scripts/baselines/design-system-adapters/notion/`): an invented workspace in
 * the shape Notion exports, read only. Each sample folder is zipped in memory
 * the way the export arrives: its `Export-<uuid>/` root inside an
 * `Export-<uuid>-Part-1.zip`, itself wrapped in the download's second ZIP.
 */

const SAMPLES = join(
  import.meta.dir,
  '../../../../scripts/baselines/design-system-adapters/notion/2026-10-19/export-sample'
)

const exportZipOf = (format: 'html' | 'markdown') => {
  const dir = join(SAMPLES, format)
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) =>
    entry.isFile()
  )
  const entries = files.map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return { name: relative(dir, path), bytes: new Uint8Array(readFileSync(path)) }
  })
  const [root = 'Export'] = readdirSync(dir)
  const part = buildDeflatedZip(entries)
  return { part, download: buildDeflatedZip([{ name: `${root}-Part-1.zip`, bytes: part }]) }
}

const snapshotOf = (zip: Uint8Array): MigrationSnapshot => ({
  manifest: {
    format: IMPORT_SNAPSHOT_FORMAT,
    version: 1,
    tool: 'notion',
    exportKind: 'zip',
    fetchedAt: '1970-01-01T00:00:00.000Z',
    source: { uri: 'Export-Part-1.zip', ids: [] },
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

describe('the Notion HTML export sample', () => {
  const { part, download } = exportZipOf('html')
  const plan = converted(convertMigratedPages(snapshotOf(download)))
  const report = plan.report as Report

  test('reads the same pages from the Part-1 ZIP and from the download wrapping it', () => {
    expect(JSON.stringify(converted(convertMigratedPages(snapshotOf(part))))).toBe(
      JSON.stringify(plan)
    )
  })

  test('writes each page, its sub-pages under its path, and skips the workspace index', () => {
    expect(report.created.map(({ name, path }) => ({ name, path }))).toEqual([
      { name: 'library-handbook', path: '/library-handbook' },
      { name: 'boat-photos', path: '/library-handbook/boat-photos' },
      { name: 'care-guide', path: '/library-handbook/care-guide' },
      { name: 'lending-rules', path: '/library-handbook/lending-rules' },
    ])
  })

  test('maps every block the table holds onto its kit type', () => {
    const types = report.structure.reduce<Record<string, number>>(
      (all, page) =>
        Object.entries(page.types).reduce(
          (acc, [type, count]) => ({ ...acc, [type]: (acc[type] ?? 0) + count }),
          all
        ),
      {}
    )
    expect(types).toEqual({
      text: 73,
      link: 5,
      separator: 10,
      toc: 1,
      collapsible: 4,
      code: 2,
      alert: 9,
      image: 1,
    })
  })

  test('links the three sub-pages from the workspace page by their migrated paths', () => {
    const home = plan.pages[0] as { readonly components: readonly Record<string, unknown>[] }
    expect(
      home.components.flatMap((node) =>
        node['type'] === 'link' ? [(node['props'] as { href: string }).href] : []
      )
    ).toEqual([
      '/library-handbook/care-guide',
      '/library-handbook/lending-rules',
      '/library-handbook/boat-photos',
    ])
  })

  test('reports what the table does not hold, by Notion’s block names', () => {
    expect(countBy(report.unmapped.map((item) => item.component))).toEqual({
      file: 5,
      to_do: 1,
      bulleted_list_item: 45,
      numbered_list_item: 5,
      equation: 5,
      bookmark: 1,
      embed: 1,
    })
  })

  test('lists inline equations by their TeX source, never their rendered glyphs', () => {
    expect(report.unbound.map((item) => item.expression)).toContain('$D(m) = P(m)$')
    expect(JSON.stringify(plan.pages)).not.toContain('katex')
  })

  test('keeps a code block’s lines', () => {
    expect(JSON.stringify(plan.pages)).toContain(
      '# One label per boat, printed at the front desk\\nprint(\\"Boat 7 is ready\\")'
    )
  })

  test('names each attached file for the operator to carry', () => {
    expect(report.leftBehind).toHaveLength(5)
    expect(report.leftBehind[0]).toMatchObject({
      page: 'boat-photos',
      what: 'Attached file: red-rowing-boat.jpg',
    })
  })

  test('writes pages the app schema accepts and a section the report schema accepts', () => {
    expect(Schema.decodeUnknownExit(AppSchema)({ name: 'notion', pages: plan.pages })._tag).toBe(
      'Success'
    )
    expect(Schema.decodeUnknownExit(migratedPagesReportSchema)(plan.report)._tag).toBe('Success')
  })
})

describe('the Notion Markdown & CSV export sample', () => {
  const plan = converted(convertMigratedPages(snapshotOf(exportZipOf('markdown').download)))
  const report = plan.report as Report

  test('writes its pages, not the stubs of linked views nor the rows of a database', () => {
    expect(report.created.map((page) => page.path)).toEqual([
      '/borrowing-a-boat',
      '/borrowing-a-boat/what-to-bring',
      '/front-desk',
      '/logbook',
      '/season-plan',
      '/weekly-checklist',
    ])
  })

  test('names each linked view with no file, and the full-page database by its every-property CSV', () => {
    expect(report.leftBehind.map((item) => item.what)).toEqual([
      'Linked database view: Untitled',
      'Linked database view: Open requests',
      'Linked database view: Front desk views',
      'Linked database view: Untitled',
      'Database: Dock Checks, 4 row pages',
    ])
    expect(report.leftBehind[4]?.file).toMatch(/Dock Checks [0-9a-f]{32}_all\.csv$/)
    expect(report.leftBehind.slice(0, 4).every((item) => item.file === undefined)).toBe(true)
  })

  test('reports its to-do and bulleted items', () => {
    expect(countBy(report.unmapped.map((item) => item.component))).toEqual({
      to_do: 6,
      bulleted_list_item: 7,
    })
  })

  test('keeps the sub-page linked from inside a to-do list', () => {
    expect(JSON.stringify(plan.pages)).toContain('/borrowing-a-boat/what-to-bring')
    expect(Schema.decodeUnknownExit(AppSchema)({ name: 'notion', pages: plan.pages })._tag).toBe(
      'Success'
    )
  })
})
