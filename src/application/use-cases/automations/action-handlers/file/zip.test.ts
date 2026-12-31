/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDeflatedZip, buildStoredZip } from './zip'
import { readZipEntries } from './zip-read'

const encoder = new TextEncoder()

const ENTRIES = [
  { name: 'manifest.json', bytes: encoder.encode(`${JSON.stringify({ a: 1 })}\n`) },
  { name: 'css/theme.css', bytes: encoder.encode(':root { --primary: #6b7f5e; }\n'.repeat(40)) },
  { name: 'fonts/empty.woff2', bytes: new Uint8Array() },
]

describe('buildStoredZip / buildDeflatedZip', () => {
  test('a stored archive starts with the local-file magic and reads back byte for byte', () => {
    const archive = buildStoredZip(ENTRIES)
    expect([...archive.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04])
    expect(readZipEntries(archive)).toEqual(ENTRIES)
  })

  test('a deflated archive is smaller for repetitive text and reads back byte for byte', () => {
    const stored = buildStoredZip(ENTRIES)
    const deflated = buildDeflatedZip(ENTRIES)
    expect(deflated.byteLength).toBeLessThan(stored.byteLength)
    expect(readZipEntries(deflated)).toEqual(ENTRIES)
  })

  test('the same entries always produce the same bytes', () => {
    expect(buildDeflatedZip(ENTRIES)).toEqual(buildDeflatedZip(ENTRIES))
  })

  test('entries keep the order they were given', () => {
    expect(readZipEntries(buildDeflatedZip(ENTRIES))?.map((entry) => entry.name)).toEqual([
      'manifest.json',
      'css/theme.css',
      'fonts/empty.woff2',
    ])
  })
})

/**
 * Why archives are not written through the runtime's own zip writer
 * (`Bun.Archive`, which writes zip since Bun 1.5.0). Each test pins one fact
 * that the writers above guarantee otherwise; a runtime upgrade that turns one
 * red is a reason to look again.
 */
describe('Bun.Archive cannot stand in for this writer', () => {
  test('it takes its entries from an object, which moves an integer-like name first', async () => {
    const theirs = await new Bun.Archive({ 'b.txt': 'b', '2': 'two' }, { format: 'zip' }).bytes()
    expect([...(await new Bun.Archive(theirs).files()).keys()]).toEqual(['2', 'b.txt'])
  })

  test('it rewrites a name it is given, where this writer keeps it as given', async () => {
    const theirs = await new Bun.Archive({ 'a//b/../c.txt': 'c' }, { format: 'zip' }).bytes()
    expect([...(await new Bun.Archive(theirs).files()).keys()]).toEqual(['a/c.txt'])
    const ours = buildStoredZip([{ name: 'a//b/../c.txt', bytes: encoder.encode('c') }])
    expect(readZipEntries(ours)?.map((entry) => entry.name)).toEqual(['a//b/../c.txt'])
  })

  test('it writes only asynchronously, and the Office and bundle writers are synchronous', () => {
    expect(new Bun.Archive({ 'a.txt': 'a' }, { format: 'zip' }).bytes()).toBeInstanceOf(Promise)
  })
})
