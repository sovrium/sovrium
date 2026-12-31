/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { makeFolderFiles } from './computer-folder-files'
import type { ComputerFailure } from '@/application/ports/services/computer-host'

const dirs: string[] = []
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-folder-files-test-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The code an operation failed with, or `ok`. */
const codeOf = async <A>(effect: Effect.Effect<A, ComputerFailure>): Promise<string> => {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) return 'ok'
  const failure = exit.cause.reasons.find((reason) => reason._tag === 'Fail')
  return failure?._tag === 'Fail' ? failure.error.code : 'defect'
}

/** A folder named `inbox` bound to `place`. */
const filesAt = (place: string) => makeFolderFiles((name) => (name === 'inbox' ? place : undefined))

const LIMITS = { replace: false, maxBytes: 1024 }

describe('makeFolderFiles confinement', () => {
  test('refuses a folder whose bound place now leads to the whole disk, reading nothing', async () => {
    const dir = tempDir()
    const swapped = join(dir, 'inbox')
    symlinkSync('/', swapped)
    const files = filesAt(swapped)
    expect(await codeOf(files.list({ folder: 'inbox' }))).toBe('path_refused')
    expect(await codeOf(files.read({ folder: 'inbox', path: 'etc' }, 1024))).toBe('path_refused')
    expect(
      await codeOf(files.search({ folder: 'inbox', query: 'passwd', fileTypes: undefined }))
    ).toBe('path_refused')
  })

  test('refuses a link at the file itself and a link on the way that leaves the folder', async () => {
    const outside = tempDir()
    writeFileSync(join(outside, 'secret.txt'), 'outside')
    const inbox = tempDir()
    symlinkSync(join(outside, 'secret.txt'), join(inbox, 'leaf.txt'))
    symlinkSync(outside, join(inbox, 'away'))
    const files = filesAt(inbox)
    expect(await codeOf(files.read({ folder: 'inbox', path: 'leaf.txt' }, 1024))).toBe(
      'file_type_refused'
    )
    expect(await codeOf(files.read({ folder: 'inbox', path: 'away/secret.txt' }, 1024))).toBe(
      'path_refused'
    )
  })

  test('lists a file with a second name on the disk but neither reads nor copies it', async () => {
    const outside = tempDir()
    writeFileSync(join(outside, 'ledger.csv'), 'outside')
    const inbox = tempDir()
    linkSync(join(outside, 'ledger.csv'), join(inbox, 'ledger.csv'))
    writeFileSync(join(inbox, 'notes.txt'), 'inside')
    const files = filesAt(inbox)
    const listed = await Effect.runPromise(files.list({ folder: 'inbox' }))
    expect(listed.entries.map((entry) => [entry.name, entry.kind])).toEqual([
      ['ledger.csv', 'file'],
      ['notes.txt', 'file'],
    ])
    expect(await codeOf(files.read({ folder: 'inbox', path: 'ledger.csv' }, 1024))).toBe(
      'file_type_refused'
    )
    const to = { folder: 'inbox', path: 'copy.csv' }
    expect(await codeOf(files.copy({ folder: 'inbox', path: 'ledger.csv' }, to, LIMITS))).toBe(
      'file_type_refused'
    )
    expect(await codeOf(files.read({ folder: 'inbox', path: 'notes.txt' }, 1024))).toBe('ok')
  })
})

describe('makeFolderFiles writes', () => {
  test('a written file is never executable and keeps what the umask withholds', async () => {
    const inbox = tempDir()
    await Effect.runPromise(
      filesAt(inbox).write({ folder: 'inbox', path: 'notes.txt' }, Buffer.from('hi'), LIMITS)
    )
    const mode = statSync(join(inbox, 'notes.txt')).mode & 0o777
    expect(mode).toBe(0o644 & ~process.umask())
  })

  test('a copy of an executable file loses its execute bits', async () => {
    const inbox = tempDir()
    writeFileSync(join(inbox, 'run.txt'), 'echo hi')
    chmodSync(join(inbox, 'run.txt'), 0o755)
    await Effect.runPromise(
      filesAt(inbox).copy(
        { folder: 'inbox', path: 'run.txt' },
        { folder: 'inbox', path: 'copy.txt' },
        LIMITS
      )
    )
    expect(statSync(join(inbox, 'copy.txt')).mode & 0o111).toBe(0)
  })

  test('never replaces a file without replace, and leaves no temporary file behind', async () => {
    const inbox = tempDir()
    mkdirSync(join(inbox, 'sub'))
    writeFileSync(join(inbox, 'sub', 'kept.txt'), 'owner')
    const files = filesAt(inbox)
    expect(
      await codeOf(files.write({ folder: 'inbox', path: 'sub/kept.txt' }, Buffer.from('x'), LIMITS))
    ).toBe('file_exists')
    const listed = await Effect.runPromise(files.list({ folder: 'inbox', path: 'sub' }))
    expect(listed.entries.map((entry) => entry.name)).toEqual(['kept.txt'])
  })

  test('refuses a file over the cap before taking it into memory', async () => {
    const inbox = tempDir()
    writeFileSync(join(inbox, 'big.txt'), 'x'.repeat(64))
    expect(await codeOf(filesAt(inbox).read({ folder: 'inbox', path: 'big.txt' }, 16))).toBe(
      'file_too_large'
    )
  })

  test('reads a file of several chunks whole, byte for byte', async () => {
    const inbox = tempDir()
    const bytes = Buffer.alloc(2_500_000, 7)
    writeFileSync(join(inbox, 'scan.bin'), bytes)
    const read = await Effect.runPromise(
      filesAt(inbox).read({ folder: 'inbox', path: 'scan.bin' }, 4_000_000)
    )
    expect(read.size).toBe(bytes.byteLength)
    expect(Buffer.from(read.bytes).equals(bytes)).toBe(true)
  })
})
