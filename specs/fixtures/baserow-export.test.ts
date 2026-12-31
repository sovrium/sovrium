/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildBaserowExportZip, exportMemberName } from './baserow-export'

/** The member names of a ZIP, read off its central directory. */
const memberNames = (zip: Buffer): readonly string[] => {
  const names: string[] = []
  for (let offset = 0; offset + 46 <= zip.length; offset++) {
    if (zip.readUInt32LE(offset) !== 0x02_01_4b_50) continue
    const length = zip.readUInt16LE(offset + 28)
    names.push(zip.subarray(offset + 46, offset + 46 + length).toString('utf8'))
  }
  return names
}

describe('the Baserow export ZIP', () => {
  test('drops the .real marker and nothing else', () => {
    expect(exportMemberName('manifest.real.json')).toBe('manifest.json')
    expect(exportMemberName('database__ab_cd.real.json')).toBe('database__ab_cd.json')
    expect(exportMemberName('photo.png')).toBe('photo.png')
  })

  test('holds the manifest, its signature and one member per pinned application', async () => {
    const names = memberNames(await buildBaserowExportZip())
    expect(names).toContain('manifest.json')
    expect(names).toContain('manifest_signature.json')
    expect(
      names.filter((name) => /^[a-z_]+__[0-9a-f]{32}_[0-9a-f]{64}\.json$/.test(name))
    ).toHaveLength(2)
    expect(names.some((name) => name.includes('.real'))).toBe(false)
  })
})
