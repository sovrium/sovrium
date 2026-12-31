/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  ATTACHMENT_INDEX_PATH,
  BASEROW_TABLES_PATH,
  adaptBaserowSnapshot,
  baserowFieldsPath,
  baserowRowsPath,
} from './baserow-rest-adapter-service'

/** The REST reads the Baserow fixture folder pins. */
const SAMPLES = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'baselines',
  'import-sources',
  'baserow',
  '2.4.1',
  'samples'
)
const sample = (file: string): unknown => JSON.parse(readFileSync(join(SAMPLES, file), 'utf-8'))

const CONTACTS = '1271919'
const ASSET = `assets/${'b'.repeat(64)}.png`

const raw = new Map<string, unknown>([
  [BASEROW_TABLES_PATH, sample('list-all-tables.real.json')],
  [baserowFieldsPath(CONTACTS), sample('list-fields.real.json')],
  [baserowRowsPath(CONTACTS, 1), sample('list-rows-user-field-names.real.json')],
  [
    ATTACHMENT_INDEX_PATH,
    [
      {
        source:
          'F1XtUr3ImAgEF1XtUr3ImAgEF1XtUr3I_590608bf256237f22d84bbab2a0a1afc0d4f20db6350bbac2c6841f1f3e13b01.png',
        filename: 'logo.png',
        asset: ASSET,
      },
    ],
  ],
])

describe('adaptBaserowSnapshot', () => {
  const read = adaptBaserowSnapshot(raw, '598437')
  const contacts = read.base.tables.find((table) => table.sourceId === CONTACTS)

  test('lists the tables of the database the fetch read, in order', () => {
    expect(read.base.tables.map((table) => table.name)).toEqual(['Companies', 'Contacts'])
  })

  test('reads rows keyed by field name, computed values included', () => {
    const ada = contacts?.records[0]?.values ?? {}
    const byName = new Map((contacts?.fields ?? []).map((field) => [field.name, field.sourceId]))
    expect(ada[byName.get('Name') ?? '']).toBe('Ada')
    expect(ada[byName.get('Greeting') ?? '']).toBe('Hello Ada')
    expect(ada[byName.get('Docs') ?? '']).toContainEqual({
      kind: 'attachment',
      filename: 'logo.png',
      asset: ASSET,
      mimeType: 'image/png',
    })
  })

  test('reports what a database token cannot read', () => {
    expect(read.base.neverImportable.map((entry) => entry.what)).toEqual([
      'Baserow views',
      'Baserow automations',
      'Baserow collaborator emails',
    ])
    expect(contacts?.views).toEqual([])
  })

  test('names a rows page and a fields file the way the fetch writes them', () => {
    expect(baserowRowsPath('12', 3)).toBe('raw/tables/12/rows-0003.json')
    expect(baserowFieldsPath('12')).toBe('raw/tables/12/fields.json')
  })
})
