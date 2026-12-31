/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import {
  MigratedPages,
  PENDING_PAGES_REPORT,
  type MigrationSnapshot,
} from '@/application/ports/services/migrated-pages'
import {
  buildDeflatedZip,
  buildStoredZip,
} from '@/application/use-cases/automations/action-handlers/file/zip'
import { extractedFormSchema } from '@/domain/models/import/extracted-form'
import { IMPORT_SNAPSHOT_FORMAT } from '@/domain/models/import/snapshot-manifest'
import {
  MigratedPagesLive,
  PAGE_EXPORT_LIMITS,
  convertMigratedPages,
  isSafeExportEntryName,
  openPageExport,
} from './pages-converter'
import type { ImportSourceTool } from '@/domain/models/import/import-source'

const ID = '3f2a9c1e7b4d4e0a9f61c2b8d5e7a013'
const encoder = new TextEncoder()
const file = (name: string, text: string) => ({ name, bytes: encoder.encode(text) })

const PAGE = `<html><head><title>Harbour</title></head><body><article><h1>Harbour</h1><p>South quay.</p></article></body></html>`

const snapshotOf = (
  raw: ReadonlyMap<string, Uint8Array>,
  tool: ImportSourceTool = 'notion'
): MigrationSnapshot => ({
  manifest: {
    format: IMPORT_SNAPSHOT_FORMAT,
    version: 1,
    tool,
    exportKind: 'zip',
    fetchedAt: '1970-01-01T00:00:00.000Z',
    source: { uri: 'notion-export.zip', ids: [] },
    domains: ['pages'],
    attachments: { downloaded: 0, skipped: 0 },
    files: [],
    cursors: [],
  },
  raw,
})

describe('isSafeExportEntryName', () => {
  test.each(['Harbour.html', `Harbour ${ID}/Sub ${ID}.html`, 'images/quay 1.png'])(
    'accepts %p',
    (name) => expect(isSafeExportEntryName(name)).toBe(true)
  )

  test.each([
    '',
    '../escape.html',
    'a/../../escape.html',
    '/etc/passwd',
    'a\\b.html',
    'C:/Windows/x.html',
    'nul\u0000byte.html',
    'del\u007f.html',
  ])('refuses %p', (name) => expect(isSafeExportEntryName(name)).toBe(false))
})

describe('openPageExport', () => {
  test('reads every file entry of a DEFLATEd export, folders dropped', () => {
    const read = openPageExport(
      buildDeflatedZip([file('Folder/', ''), file(`Harbour ${ID}.html`, PAGE)])
    )
    expect(read.ok && read.entries.map((entry) => entry.path)).toEqual([`Harbour ${ID}.html`])
  })

  test('refuses an entry whose path leaves the archive, naming it', () => {
    const read = openPageExport(buildStoredZip([file('../../.bashrc', 'x')]))
    expect(read).toEqual({ ok: false, reason: expect.stringContaining('"../../.bashrc"') })
  })

  test('refuses bytes that are not a ZIP', () => {
    expect(openPageExport(encoder.encode('not a zip')).ok).toBe(false)
  })

  test('refuses more entries than the limit, before inflating any', () => {
    const zip = buildStoredZip([file('a.html', 'x'), file('b.html', 'y')])
    expect(openPageExport(zip, { ...PAGE_EXPORT_LIMITS, maxEntries: 1 })).toEqual({
      ok: false,
      reason: expect.stringContaining('more than the 1 allowed'),
    })
  })

  test('refuses an export that inflates past the size limit', () => {
    const zip = buildStoredZip([file('a.html', 'x'.repeat(100))])
    expect(openPageExport(zip, { ...PAGE_EXPORT_LIMITS, maxTotalUncompressedBytes: 10 }).ok).toBe(
      false
    )
  })

  test('refuses an entry that claims to expand far past its compressed size', () => {
    const zip = buildDeflatedZip([file('bomb.html', 'a'.repeat(2_000_000))])
    expect(openPageExport(zip, { ...PAGE_EXPORT_LIMITS, maxCompressionRatio: 10 })).toEqual({
      ok: false,
      reason: expect.stringContaining('bomb.html'),
    })
  })

  test('opens the ZIPs a ZIP of ZIPs wraps, one level down', () => {
    const part = buildDeflatedZip([file(`Harbour ${ID}.html`, PAGE)])
    const read = openPageExport(buildStoredZip([{ name: 'Export-Part-1.zip', bytes: part }]))
    expect(read.ok && read.entries.map((entry) => entry.path)).toEqual([`Harbour ${ID}.html`])
  })

  test('holds the parts of a wrapped export to the limits together', () => {
    const part = buildStoredZip([file('a.html', 'x'), file('b.html', 'y')])
    const zip = buildStoredZip([
      { name: 'Part-1.zip', bytes: part },
      { name: 'Part-2.zip', bytes: part },
    ])
    expect(openPageExport(zip, { ...PAGE_EXPORT_LIMITS, maxEntries: 3 }).ok).toBe(false)
  })

  test('opens each wrapped part within what the parts before it left, never past it', () => {
    const part = buildDeflatedZip([file('a.html', 'x'.repeat(1000))])
    const zip = buildStoredZip([
      { name: 'Part-1.zip', bytes: part },
      { name: 'Part-2.zip', bytes: part },
    ])
    // The second part is refused on its directory, before it is inflated: the
    // first already spent 1000 of the 1500 bytes, so it may only declare 500.
    expect(openPageExport(zip, { ...PAGE_EXPORT_LIMITS, maxTotalUncompressedBytes: 1500 })).toEqual(
      {
        ok: false,
        reason: expect.stringContaining('more than the 500 allowed'),
      }
    )
  })

  test('checks the entry names of a wrapped part too', () => {
    const part = buildStoredZip([file('../escape.html', 'x')])
    expect(openPageExport(buildStoredZip([{ name: 'Part-1.zip', bytes: part }])).ok).toBe(false)
  })
})

describe('convertMigratedPages', () => {
  const exportZip = buildDeflatedZip([file(`Harbour ${ID}.html`, PAGE)])

  test('converts a Notion export ZIP into new pages and the converted section', () => {
    const converted = convertMigratedPages(
      snapshotOf(new Map([['raw/notion-export.zip', exportZip]]))
    )
    expect(converted.ok && converted.plan.pages).toMatchObject([
      { name: 'harbour', path: '/harbour' },
    ])
    expect(converted.ok && converted.plan.report).toMatchObject({
      status: 'converted',
      source: 'notion',
    })
    expect(converted.ok && converted.plan.forms).toEqual([])
  })

  test('refuses a page the config already holds when told what it holds', () => {
    const converted = convertMigratedPages(
      snapshotOf(new Map([['raw/notion-export.zip', exportZip]])),
      {
        pages: [{ name: 'harbour', path: '/' }],
      }
    )
    expect(converted.ok && converted.plan.pages).toEqual([])
  })

  test('leaves the sources it has no converter for pending', () => {
    const converted = convertMigratedPages(snapshotOf(new Map(), 'airtable'))
    expect(converted).toEqual({
      ok: true,
      plan: { pages: [], report: PENDING_PAGES_REPORT, forms: [] },
    })
  })

  test('refuses a Notion snapshot holding no export ZIP, naming the input', () => {
    expect(convertMigratedPages(snapshotOf(new Map()))).toEqual({
      ok: false,
      message:
        'Error: "notion-export.zip" cannot be read as a Notion export: it holds no export ZIP.',
    })
  })

  test('refuses an export holding no page, with the reason', () => {
    const zip = buildStoredZip([file('readme.txt', 'x')])
    const converted = convertMigratedPages(snapshotOf(new Map([['raw/notion-export.zip', zip]])))
    expect(converted).toEqual({
      ok: false,
      message: expect.stringContaining('holds no Notion page'),
    })
  })
})

describe('convertMigratedPages on a Webflow site export', () => {
  const site = buildDeflatedZip([
    file(
      'index.html',
      '<html><head><title>Harbour</title></head><body><div class="row"><h1>Harbour</h1></div>' +
        '<script src="js/webflow.js"></script></body></html>'
    ),
    file(
      'contact.html',
      '<div class="w-form"><form data-name="Contact"><input name="email" type="email"></form></div>'
    ),
    file('css/harbour.webflow.css', '.row{display:flex;gap:1rem}'),
    file('js/webflow.js', '/* runtime */'),
  ])
  const snapshot = snapshotOf(new Map([['raw/harbour.webflow.zip', site]]), 'webflow')

  test('converts each HTML page into a new page, its layout on the config’s scale', () => {
    const converted = convertMigratedPages(snapshot, { spacing: { '4': '1rem' } })
    if (!converted.ok) throw new Error(converted.message)
    expect(converted.plan.pages).toMatchObject([
      { name: 'home', path: '/', components: [{ type: 'flex', props: { className: 'gap-4' } }] },
      { name: 'contact', path: '/contact', components: [{ type: 'form', formRef: 'contact' }] },
    ])
    expect(converted.plan.report).toMatchObject({ status: 'converted', source: 'webflow' })
  })

  test('returns the forms its pages hold as ExtractedForms, for the forms mapper', () => {
    const converted = convertMigratedPages(snapshot)
    const forms = converted.ok ? converted.plan.forms : []
    expect(forms.length).toBeGreaterThan(0)
    for (const form of forms) expect(Schema.is(extractedFormSchema)(form)).toBe(true)
    expect(converted.ok && converted.plan.forms.map((form) => [form.name, form.sourceId])).toEqual([
      ['contact', '/contact#form-0'],
    ])
  })

  test('reports a layout value as off the scale when the config declares none', () => {
    const converted = convertMigratedPages(snapshot)
    expect(converted.ok && converted.plan.report).toMatchObject({
      offScale: [{ property: 'gap', value: '1rem' }],
    })
  })

  test('refuses an export holding no page, naming the source', () => {
    const empty = snapshotOf(
      new Map([['raw/site.webflow.zip', buildStoredZip([file('css/webflow.css', '')])]]),
      'webflow'
    )
    expect(convertMigratedPages(empty)).toEqual({
      ok: false,
      message: expect.stringContaining(
        'cannot be read as a Webflow site export: it holds no Webflow page'
      ),
    })
  })
})

describe('MigratedPagesLive', () => {
  test('installs the converter the import reads through the port', () => {
    const converter = Effect.runSync(MigratedPages.pipe(Effect.provide(MigratedPagesLive)))
    expect(converter.planMigratedPages).toBeFunction()
  })
})
