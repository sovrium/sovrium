/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  IMPORT_SNAPSHOT_FORMAT,
  ImportSnapshotManifestSchema,
  attachmentIndexOf,
  defaultSnapshotFolder,
  isSnapshotFilePath,
  openCursors,
  type ImportSnapshotManifest,
} from './snapshot-manifest'

const decode = Schema.decodeUnknownResult(ImportSnapshotManifestSchema)

const manifest: ImportSnapshotManifest = {
  format: IMPORT_SNAPSHOT_FORMAT,
  version: 1,
  tool: 'airtable',
  exportKind: 'api',
  apiVersion: 'v0',
  fetchedAt: '2026-10-19T08:30:00.000Z',
  source: { uri: 'airtable:appX9kQ2vLmN7', ids: ['appX9kQ2vLmN7', 'tblContacts'] },
  domains: ['tables', 'data'],
  attachments: { downloaded: 1, skipped: 0 },
  files: [
    {
      path: 'raw/tables/tblContacts/records-0001.json',
      sha256: 'a'.repeat(64),
      bytes: 2048,
    },
    { path: 'assets/' + 'b'.repeat(64) + '.png', sha256: 'b'.repeat(64), bytes: 512 },
  ],
  cursors: [{ resource: 'tables/tblContacts/records', pages: 1, complete: true }],
}

describe('ImportSnapshotManifestSchema', () => {
  test('decodes a complete Airtable snapshot manifest', () => {
    expect(decode(manifest)._tag).toBe('Success')
  })

  test('refuses a file path that leaves the snapshot folder', () => {
    for (const path of [
      'raw/../app.yaml',
      '../raw/x.json',
      '/etc/passwd',
      'raw\\x.json',
      'seed/x.yaml',
      'raw/..',
    ])
      expect(
        decode({ ...manifest, files: [{ path, sha256: 'a'.repeat(64), bytes: 1 }] })._tag
      ).toBe('Failure')
  })

  test('accepts a file name holding two dots that is not a parent segment', () => {
    const files = [{ path: 'raw/forms/form..v2.json', sha256: 'a'.repeat(64), bytes: 1 }]
    expect(decode({ ...manifest, files })._tag).toBe('Success')
  })

  test('refuses a fetch instant that is not a UTC ISO 8601 instant', () => {
    expect(decode({ ...manifest, fetchedAt: '19/10/2026 08:30' })._tag).toBe('Failure')
  })
})

describe('openCursors', () => {
  test('names the resources a fetch has not finished', () => {
    const cursors = [
      { resource: 'tables/tblContacts/records', pages: 3, complete: true },
      { resource: 'tables/tblDeals/records', cursor: 'itr8kQ2/rec9xT4', pages: 2, complete: false },
    ]
    expect(openCursors({ ...manifest, cursors })).toEqual(['tables/tblDeals/records'])
  })
})

describe('defaultSnapshotFolder', () => {
  test('lands under .sovrium-imports, never inside .sovrium, with no colon', () => {
    const folder = defaultSnapshotFolder('airtable', '2026-10-19T08:30:00.000Z')
    expect(folder).toBe('.sovrium-imports/airtable-2026-10-19T083000Z')
    expect(folder.startsWith('.sovrium/')).toBe(false)
  })
})

describe('isSnapshotFilePath', () => {
  test('accepts a path under raw/ or assets/', () => {
    expect(isSnapshotFilePath('raw/tables/tblContacts/records-0001.json')).toBe(true)
    expect(isSnapshotFilePath(`assets/${'a'.repeat(64)}.png`)).toBe(true)
  })

  test('refuses a path a vendor id could make climb out of the folder', () => {
    expect(isSnapshotFilePath('raw/workflows/../../../.bashrc.json')).toBe(false)
    expect(isSnapshotFilePath('raw/..')).toBe(false)
    expect(isSnapshotFilePath('/etc/passwd')).toBe(false)
    expect(isSnapshotFilePath('raw/a\\..\\b.json')).toBe(false)
    expect(isSnapshotFilePath('raw/C:/x.json')).toBe(false)
    expect(isSnapshotFilePath('snapshot.json')).toBe(false)
  })
})

describe('attachmentIndexOf', () => {
  const asset = `assets/${'b'.repeat(64)}.png`

  test('maps each downloaded file by the key the fetch named it with', () => {
    const index = attachmentIndexOf([{ source: 'att1', filename: 'logo.png', asset }])
    expect(index.get('att1')).toEqual({ asset, filename: 'logo.png' })
  })

  test('leaves out an entry that names a file outside the assets folder, or is incomplete', () => {
    const index = attachmentIndexOf([
      { source: 'a', filename: 'x', asset: '../../.ssh/id_rsa' },
      { source: 'b', filename: 'x', asset: 'raw/form.json' },
      { source: 'c', asset },
      'not an entry',
    ])
    expect(index.size).toBe(0)
    expect(attachmentIndexOf(undefined).size).toBe(0)
  })
})
