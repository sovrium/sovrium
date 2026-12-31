/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import {
  decideFolderStore,
  marksPresentIn,
  readLocalMark,
  sampleKeysByMark,
  writeLocalMark,
} from './store-mark'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-store-mark-'))

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

const folder = (name: string): string => {
  const path = join(scratch, name)
  mkdirSync(path, { recursive: true })
  return path
}

const MARK_A = recordedStoreIdentity('local:4f3e2d1c-0b9a-4876-9a5b-4c3d2e1f0a9b')
const MARK_B = recordedStoreIdentity('local:8e7d6c5b-4a39-4281-8f7e-6d5c4b3a2918')

/** Two writers racing to mark `dir`: whether both read the mark the folder holds, and its files after. */
const race = async (dir: string): Promise<{ agreed: boolean; files: string[] }> => {
  const written = await Promise.all([
    writeLocalMark(dir, `local:${crypto.randomUUID()}`),
    writeLocalMark(dir, `local:${crypto.randomUUID()}`),
  ])
  const winner = readLocalMark(dir)
  const agreed = winner.kind === 'mark' && written.every((mark) => Bun.deepEquals(mark, winner))
  return { agreed, files: readdirSync(dir) }
}

describe('reading and writing a folder’s mark', () => {
  test('a folder with no mark, or not there yet, has none', () => {
    expect(readLocalMark(folder('empty'))).toEqual({ kind: 'absent' })
    expect(readLocalMark(join(scratch, 'not-created'))).toEqual({ kind: 'absent' })
  })

  test('the mark written is read back from its first line, and the second line is for people', async () => {
    const dir = folder('written')
    expect(await writeLocalMark(dir, MARK_A)).toEqual({ kind: 'mark', identity: MARK_A })
    expect(readLocalMark(dir)).toEqual({ kind: 'mark', identity: MARK_A })
    const lines = readFileSync(join(dir, '.sovrium-store'), 'utf8').split('\n')
    expect(lines[0]).toBe(MARK_A.slice('local:'.length))
    expect(lines[1]).toContain('Keep it with the files')
  })

  test('a mark is created exclusively: the second writer reads the first one’s mark', async () => {
    const dir = folder('raced')
    const [first, second] = await Promise.all([
      writeLocalMark(dir, MARK_A),
      writeLocalMark(dir, MARK_B),
    ])
    const winner = readLocalMark(dir)
    expect(winner.kind).toBe('mark')
    expect(first).toEqual(winner)
    expect(second).toEqual(winner)
  })

  test('race after race, the losing writer reads the whole mark the winner wrote, and nothing staged is left', async () => {
    // Ten folders at a time, two writers each, thirty rounds: the shape in
    // which a reader could see a mark created but not yet written.
    const outcomes: { agreed: boolean; files: string[] }[] = []
    for (let round = 0; round < 30; round += 1) {
      const settled = await Promise.all(
        Array.from({ length: 10 }, (_, n) =>
          race(join(scratch, `raced-${String(round)}-${String(n)}`))
        )
      )
      outcomes.push(...settled)
    }
    expect(outcomes.filter((outcome) => !outcome.agreed)).toHaveLength(0)
    expect(outcomes.filter((outcome) => outcome.files.length !== 1)).toHaveLength(0)
  })

  test('a mark that is not a store id cannot be trusted', () => {
    const dir = folder('damaged')
    writeFileSync(join(dir, '.sovrium-store'), 'my uploads\n')
    expect(readLocalMark(dir).kind).toBe('invalid')
  })
})

describe('what a folder with no mark is', () => {
  const dir = folder('copied')
  writeFileSync(join(dir, 'lease-4b.pdf'), 'lease')
  writeFileSync(join(dir, 'inventory-4b.pdf'), 'inventory')

  test('holding no file of a recorded store: a new store', () => {
    expect(decideFolderStore(dir, new Map([[MARK_A, ['missing.pdf']]]))).toEqual({ kind: 'new' })
  })

  test('holding files of exactly one store: that store', () => {
    expect(
      decideFolderStore(
        dir,
        new Map([
          [MARK_A, ['lease-4b.pdf', 'inventory-4b.pdf']],
          [MARK_B, ['missing.pdf']],
        ])
      )
    ).toEqual({ kind: 'adopt', identity: MARK_A })
  })

  test('holding files of two stores: a conflict naming each with its count', () => {
    expect(
      decideFolderStore(
        dir,
        new Map([
          [MARK_A, ['lease-4b.pdf']],
          [MARK_B, ['inventory-4b.pdf']],
        ])
      )
    ).toEqual({
      kind: 'conflict',
      stores: [
        { store: MARK_A, present: 1 },
        { store: MARK_B, present: 1 },
      ],
    })
  })

  test('the stores present are those with a file there, each with its count; a file no key names counts for none', () => {
    writeFileSync(join(dir, 'unrecorded-scan.jpg'), 'stray')
    expect(
      marksPresentIn(
        dir,
        new Map([
          [MARK_A, ['lease-4b.pdf', 'inventory-4b.pdf', 'missing.pdf']],
          [MARK_B, ['missing.pdf']],
          ['local:/srv/uploads', ['lease-4b.pdf']],
        ])
      )
    ).toEqual([{ store: MARK_A, present: 2 }])
    expect(marksPresentIn(dir, new Map())).toEqual([])
  })

  test('only marks are sampled, a hundred keys each', () => {
    const rows = [
      ...Array.from({ length: 120 }, (_, n) => ({ store: MARK_A, key: `a-${String(n)}` })),
      { store: 'local:/srv/uploads', key: 'path.pdf' },
      { store: null, key: 'legacy.pdf' },
    ]
    const sampled = sampleKeysByMark(rows)
    expect([...sampled.keys()]).toEqual([MARK_A])
    expect(sampled.get(MARK_A)).toHaveLength(100)
  })
})
