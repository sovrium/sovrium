/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deflateRawSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { readZipEntries, readZipEntry } from './update-zip'

interface FileSpec {
  readonly name: string
  readonly content: Buffer
  readonly method: 0 | 8
}

/** Build a minimal zip (no data descriptors, no zip64), the shape 7-Zip writes. */
const buildZip = (files: readonly FileSpec[], comment = ''): Buffer => {
  const parts = files.map((file) => {
    const name = Buffer.from(file.name, 'utf8')
    const data = file.method === 8 ? deflateRawSync(file.content) : file.content
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04_03_4b_50, 0)
    local.writeUInt16LE(file.method, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(file.content.length, 22)
    local.writeUInt16LE(name.length, 26)
    return { file, name, data, local: Buffer.concat([local, name, data]) }
  })
  const offsets = parts.reduce<readonly number[]>(
    (acc, part, index) => [
      ...acc,
      index === 0 ? 0 : acc[index - 1]! + parts[index - 1]!.local.length,
    ],
    []
  )
  const central = Buffer.concat(
    parts.map((part, index) => {
      const entry = Buffer.alloc(46)
      entry.writeUInt32LE(0x02_01_4b_50, 0)
      entry.writeUInt16LE(part.file.method, 10)
      entry.writeUInt32LE(part.data.length, 20)
      entry.writeUInt32LE(part.file.content.length, 24)
      entry.writeUInt16LE(part.name.length, 28)
      entry.writeUInt32LE(offsets[index]!, 42)
      return Buffer.concat([entry, part.name])
    })
  )
  const body = Buffer.concat(parts.map((part) => part.local))
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06_05_4b_50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(body.length, 16)
  end.writeUInt16LE(Buffer.byteLength(comment), 20)
  return Buffer.concat([body, central, end, Buffer.from(comment)])
}

const EXE = 'sovrium-windows-x64.exe'
const PAYLOAD = Buffer.from('MZ'.padEnd(5000, 'sovrium binary bytes '))

describe('readZipEntry', () => {
  test('reads a deflated entry', () => {
    const zip = buildZip([{ name: EXE, content: PAYLOAD, method: 8 }])
    expect(readZipEntry(zip, EXE).equals(PAYLOAD)).toBe(true)
  })

  test('reads a stored entry among others, past an archive comment', () => {
    const zip = buildZip(
      [
        { name: 'README.txt', content: Buffer.from('hello'), method: 8 },
        { name: EXE, content: PAYLOAD, method: 0 },
      ],
      'made by a test'
    )
    expect(readZipEntry(zip, EXE).equals(PAYLOAD)).toBe(true)
  })

  test('refuses an archive without the entry', () => {
    const zip = buildZip([{ name: 'other.exe', content: PAYLOAD, method: 8 }])
    expect(() => readZipEntry(zip, EXE)).toThrow(`${EXE} is not in the archive.`)
  })

  test('refuses bytes that are not a zip', () => {
    expect(() => readZipEntry(Buffer.alloc(100, 1), EXE)).toThrow('Not a zip archive')
  })

  test('refuses an entry whose size does not match the directory', () => {
    const zip = buildZip([{ name: EXE, content: PAYLOAD, method: 0 }])
    const directory = zip.readUInt32LE(zip.length - 22 + 16)
    zip.writeUInt32LE(PAYLOAD.length + 1, directory + 24)
    expect(() => readZipEntry(zip, EXE)).toThrow('Corrupt zip archive')
  })

  test('refuses an unknown compression method', () => {
    const zip = buildZip([{ name: EXE, content: PAYLOAD, method: 0 }])
    const directory = zip.readUInt32LE(zip.length - 22 + 16)
    zip.writeUInt16LE(14, directory + 10)
    expect(() => readZipEntry(zip, EXE)).toThrow('Unsupported zip compression method 14')
  })
})

/** The offset of the central-directory header of the entry named `name`. */
const centralHeaderOf = (zip: Buffer, name: string): number => {
  const count = zip.readUInt16LE(zip.length - 22 + 10)
  const walk = { offset: zip.readUInt32LE(zip.length - 22 + 16) }
  const found = Array.from({ length: count }).findIndex(() => {
    const at = walk.offset
    const nameLength = zip.readUInt16LE(at + 28)
    walk.offset = at + 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) !== name) return false
    walk.offset = at
    return true
  })
  if (found === -1) throw new Error(`${name} is not in the fixture`)
  return walk.offset
}

/** A zip the runtime writes, with true CRC-32s, so both readers can be held to the same bytes. */
const runtimeZip = async (files: Record<string, string | Bun.ArchiveEntryInit>): Promise<Buffer> =>
  Buffer.from(await new Bun.Archive(files, { format: 'zip' }).bytes())

/** `zip` with the entry named `name` turned into a symbolic link (Unix mode 0o120777). */
const asSymlink = (zip: Buffer, name: string): Buffer => {
  const copy = Buffer.from(zip)
  const at = centralHeaderOf(copy, name)
  copy.writeUInt8(3, at + 5)
  copy.writeUInt32LE((0o12_0777 << 16) >>> 0, at + 38)
  return copy
}

describe('readZipEntries against hostile archives', () => {
  test('reports the Unix mode a skill install keeps or refuses on', async () => {
    const zip = asSymlink(
      await runtimeZip({
        'skill/run.sh': { data: '#!/bin/sh\n', mode: 0o755 },
        'skill/SKILL.md': '# Skill\n',
        'skill/link': '/etc/passwd',
      }),
      'skill/link'
    )
    const read = readZipEntries(zip, () => true)
    expect(read.map((entry) => [entry.name, (entry.unixMode ?? 0) & 0o17_0777])).toEqual([
      ['skill/run.sh', 0o10_0755],
      ['skill/SKILL.md', 0o10_0644],
      ['skill/link', 0o12_0777],
    ])
    expect(read.find((entry) => entry.name === 'skill/link')?.bytes.toString()).toBe('/etc/passwd')
  })

  test('reports a path-traversal name verbatim, for the install to refuse by name', () => {
    const names = ['skill/../../escape.md', '/etc/passwd', 'skill/..\\escape.md']
    const zip = buildZip(names.map((name) => ({ name, content: Buffer.from('x'), method: 0 })))
    expect(readZipEntries(zip, () => true).map((entry) => entry.name)).toEqual(names)
  })

  test('reads the first entry of a duplicated name, and lists both', () => {
    const zip = buildZip([
      { name: EXE, content: PAYLOAD, method: 8 },
      { name: EXE, content: Buffer.from('second'), method: 0 },
    ])
    expect(readZipEntry(zip, EXE).equals(PAYLOAD)).toBe(true)
    expect(readZipEntries(zip, () => true)).toHaveLength(2)
  })

  test('refuses a truncated central directory', () => {
    const zip = buildZip([
      { name: 'README.txt', content: Buffer.from('hello'), method: 0 },
      { name: EXE, content: PAYLOAD, method: 8 },
    ])
    const directory = zip.readUInt32LE(zip.length - 22 + 16)
    const truncated = Buffer.concat([
      zip.subarray(0, directory + 30),
      zip.subarray(zip.length - 22),
    ])
    expect(() => readZipEntry(truncated, EXE)).toThrow()
  })

  test('refuses a Zip64 archive by name', () => {
    const zip = buildZip([{ name: EXE, content: PAYLOAD, method: 0 }])
    zip.writeUInt32LE(0xff_ff_ff_ff, zip.length - 22 + 16)
    expect(() => readZipEntry(zip, EXE)).toThrow('Zip64 archives are not supported.')
  })
})

/**
 * Why this reader does not go through the runtime's own zip reader
 * (`Bun.Archive`, which reads zip since Bun 1.5.0). Each test pins one fact
 * the skill install or the self-update needs otherwise; a runtime upgrade that
 * turns one red is a reason to look again.
 */
describe('Bun.Archive cannot stand in for this reader', () => {
  test('its files carry no Unix mode, so an executable mark would be lost', async () => {
    const zip = await runtimeZip({ 'skill/run.sh': { data: '#!/bin/sh\n', mode: 0o755 } })
    const file = (await new Bun.Archive(zip).files()).get('skill/run.sh')
    expect(file).toBeDefined()
    expect(Object.keys(file ?? {})).toEqual([])
    expect('mode' in (file ?? {})).toBe(false)
  })

  test('it drops a symbolic link silently, where the install refuses the archive', async () => {
    const zip = asSymlink(
      await runtimeZip({ 'skill/SKILL.md': '# Skill\n', 'skill/link': '/etc/passwd' }),
      'skill/link'
    )
    expect([...(await new Bun.Archive(zip).files()).keys()]).toEqual(['skill/SKILL.md'])
  })

  test('it rewrites a traversal name, so the install could not refuse it by name', async () => {
    const zip = await runtimeZip({ 'skill/SKILL.md': '# Skill\n' })
    const at = centralHeaderOf(zip, 'skill/SKILL.md')
    const local = zip.readUInt32LE(at + 42)
    // Same length, so every offset stands: "skill/SKILL.md" becomes "../../SKILL.md".
    zip.write('../../SKILL.md', at + 46, 'utf8')
    zip.write('../../SKILL.md', local + 30, 'utf8')
    expect(readZipEntries(zip, () => true).map((entry) => entry.name)).toEqual(['../../SKILL.md'])
    expect([...(await new Bun.Archive(zip).files()).keys()]).toEqual(['SKILL.md'])
  })

  test('it reads only asynchronously, and the install plans synchronously', async () => {
    const zip = await runtimeZip({ [EXE]: 'MZ' })
    expect(new Bun.Archive(zip).files(EXE)).toBeInstanceOf(Promise)
  })
})
