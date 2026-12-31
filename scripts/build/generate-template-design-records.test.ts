/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  TEMPLATE_DESIGN_RECORDS_FIX,
  templateDesignRecordAssets,
  templateDesignRecordFiles,
  templateSlugs,
} from './generate-template-design-records'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-template-records-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A fake repository root holding the given files (repo-relative path → content). */
const treeOf = (name: string, files: readonly string[]): string => {
  const root = join(scratch, name)
  for (const file of files) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), '')
  }
  return root
}

describe('templateSlugs', () => {
  test('lists each template directory holding an app config, sorted', () => {
    const root = treeOf('slugs', [
      'src/templates/b/app.yaml',
      'src/templates/a/app.ts',
      'src/templates/no-config/template.yaml',
      'src/templates/catalog.json',
    ])
    expect(templateSlugs(root)).toEqual(['a', 'b'])
  })
})

describe('templateDesignRecordFiles', () => {
  test('names DESIGN.md, the sidecar, each brief on disk, then PRODUCT.md', () => {
    const root = treeOf('files', [
      'src/templates/airtable/app.yaml',
      'src/templates/airtable/.impeccable/surfaces/z.md',
      'src/templates/airtable/.impeccable/surfaces/a.md',
      'src/templates/airtable/.impeccable/surfaces/notes.txt',
    ])
    expect(templateDesignRecordFiles('airtable', root)).toEqual([
      'src/templates/airtable/DESIGN.md',
      'src/templates/airtable/.impeccable/design.json',
      'src/templates/airtable/.impeccable/surfaces/a.md',
      'src/templates/airtable/.impeccable/surfaces/z.md',
      'src/templates/airtable/PRODUCT.md',
    ])
  })

  test('a template with no briefs gets the three fixed records', () => {
    const root = treeOf('no-briefs', ['src/templates/api/app.yaml'])
    expect(templateDesignRecordFiles('api', root)).toHaveLength(3)
  })
})

describe('templateDesignRecordAssets', () => {
  test('one row per record, every row on this generator and its fix command', () => {
    const root = treeOf('assets', ['src/templates/a/app.yaml', 'src/templates/b/app.yaml'])
    const rows = templateDesignRecordAssets(root)
    expect(rows).toHaveLength(6)
    expect(new Set(rows.map((row) => row.generator))).toEqual(
      new Set(['scripts/build/generate-template-design-records.ts'])
    )
    expect(rows.every((row) => row.fixCommand === TEMPLATE_DESIGN_RECORDS_FIX)).toBe(true)
  })
})
