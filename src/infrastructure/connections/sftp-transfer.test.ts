/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { TransferFailed } from '@/application/ports/services/file-transfer'
import { sftpRequest } from './sftp-transfer'
import type { SftpSession } from './sftp-session'

type Callback = (error: Error | undefined | null, value?: unknown) => void

/** An SFTP answer with the status code ssh2 sets. */
const status = (code: number): Error => Object.assign(new Error(`status ${String(code)}`), { code })

const attrs = (size: number) => ({
  size,
  mtime: 0,
  isDirectory: () => false,
  isFile: () => true,
})

/**
 * A fake SFTP channel: a map of files, every call recorded. `failWrite`
 * answers the first write with a refusal; `batches` are the READDIR answers.
 */
const fakeSession = (
  files: Record<string, Uint8Array>,
  options: {
    readonly failWrite?: boolean
    readonly batches?: readonly (readonly { filename: string; attrs: unknown }[])[]
    /** Names holding a symbolic link that points nowhere: `lstat` sees it, `stat` does not. */
    readonly danglingLinks?: readonly string[]
  } = {}
) => {
  const calls: string[] = []
  const store = new Map(Object.entries(files))
  const pages = [...(options.batches ?? [])]
  const sftp = {
    stat: (path: string, done: Callback) => {
      calls.push(`stat ${path}`)
      const file = store.get(path)
      done(
        file === undefined ? status(2) : null,
        file === undefined ? undefined : attrs(file.length)
      )
    },
    lstat: (path: string, done: Callback) => {
      calls.push(`lstat ${path}`)
      const file = store.get(path)
      const link = options.danglingLinks?.includes(path) === true
      done(
        file === undefined && !link ? status(2) : null,
        file === undefined && !link ? undefined : attrs(file?.length ?? 0)
      )
    },
    rename: (from: string, to: string, done: Callback) => {
      calls.push(`rename ${from} ${to}`)
      done(null)
    },
    open: (path: string, mode: string, done: Callback) => {
      calls.push(`open ${path} ${mode}`)
      done(null, Buffer.from(path))
    },
    // ssh2's (handle, buffer, offset, length, position, callback).
    write: (...args: readonly unknown[]) => {
      const done = args[5] as Callback
      calls.push('write')
      done(options.failWrite === true ? status(4) : null)
    },
    close: (_h: Buffer, done: Callback) => done(null),
    unlink: (path: string, done: Callback) => {
      calls.push(`unlink ${path}`)
      done(null)
    },
    fstat: (handle: Buffer, done: Callback) =>
      done(null, attrs(store.get(handle.toString())?.length ?? 0)),
    // ssh2's (handle, buffer, offset, length, position, callback).
    read: (...args: readonly unknown[]) => {
      const [handle, buffer, offset, length, position, done] = args as [
        Buffer,
        Buffer,
        number,
        number,
        number,
        (error: Error | undefined, count: number) => void,
      ]
      const file = store.get(handle.toString()) ?? new Uint8Array()
      const slice = file.subarray(position, position + length)
      buffer.set(slice, offset)
      done(undefined, slice.length)
    },
    opendir: (path: string, done: Callback) => done(null, Buffer.from(path)),
    readdir: (_handle: Buffer, done: Callback) => {
      const page = pages.shift()
      done(page === undefined ? status(1) : null, page)
    },
  }
  const session = { client: {}, sftp, lost: new Promise<never>(() => undefined) }
  return { session: session as unknown as SftpSession, calls }
}

/** One READDIR entry of a file. */
const entry = (filename: string) => ({ filename, attrs: attrs(1) })

const failureOf = async (run: Promise<unknown>): Promise<TransferFailed> => {
  const failure = await run.then(
    () => undefined,
    (error: unknown) => error
  )
  expect(failure).toBeInstanceOf(TransferFailed)
  return failure as TransferFailed
}

describe('sftpRequest: rename', () => {
  test('a taken name fails before the rename is sent, nothing marked sent', async () => {
    const { session, calls } = fakeSession({
      '/in/a.csv': new Uint8Array(1),
      '/out/a.csv': new Uint8Array(1),
    })
    const progress = { sent: false }
    const failure = await failureOf(
      sftpRequest(session, { kind: 'rename', from: '/in/a.csv', to: '/out/a.csv' }, progress)
    )
    expect(failure.stage).toBe('exists')
    expect(failure.message).toContain('already has that name')
    expect(calls.some((call) => call.startsWith('rename'))).toBe(false)
    expect(progress.sent).toBe(false)
  })

  test('a free name is asked first, then renamed', async () => {
    const { session, calls } = fakeSession({ '/in/a.csv': new Uint8Array(1) })
    await sftpRequest(
      session,
      { kind: 'rename', from: '/in/a.csv', to: '/out/a.csv' },
      { sent: false }
    )
    expect(calls).toEqual(['lstat /out/a.csv', 'rename /in/a.csv /out/a.csv'])
  })

  test('a symbolic link pointing nowhere holds the new name, and nothing is renamed', async () => {
    const { session, calls } = fakeSession(
      { '/in/a.csv': new Uint8Array(1) },
      { danglingLinks: ['/out/a.csv'] }
    )
    const progress = { sent: false }
    const failure = await failureOf(
      sftpRequest(session, { kind: 'rename', from: '/in/a.csv', to: '/out/a.csv' }, progress)
    )
    expect(failure.stage).toBe('exists')
    expect(calls).toEqual(['lstat /out/a.csv'])
    expect(progress.sent).toBe(false)
  })
})

describe('sftpRequest: upload', () => {
  test('a write refused on a live connection removes the temporary file', async () => {
    const { session, calls } = fakeSession({}, { failWrite: true })
    const failure = await failureOf(
      sftpRequest(
        session,
        {
          kind: 'upload',
          remote: '/out/a.csv',
          temporary: '/out/a.csv.sovrium-0123456789abcdef.part',
          bytes: new Uint8Array(10),
          replace: false,
          createDirectories: [],
        },
        { sent: false }
      )
    )
    expect(failure.message).toContain('could not be written')
    expect(calls).toContain('unlink /out/a.csv.sovrium-0123456789abcdef.part')
    expect(calls.some((call) => call.startsWith('rename'))).toBe(false)
  })
})

describe('sftpRequest: download', () => {
  test('the bytes are held in one buffer of the size the server announced', async () => {
    const file = Uint8Array.from({ length: 100_000 }, (_, index) => index % 251)
    const { session } = fakeSession({ '/in/big.bin': file })
    const answer = await sftpRequest(
      session,
      { kind: 'download', remote: '/in/big.bin', maxBytes: 1_000_000 },
      { sent: false }
    )
    if (answer.kind !== 'downloaded') throw new Error('not a download')
    expect(answer.bytes).toEqual(file)
    // One buffer, exactly the file: no list of chunks, no joined copy beside it.
    expect(answer.bytes.buffer.byteLength).toBe(100_000)
  })

  test('a file past the bound fails as too large', async () => {
    const { session } = fakeSession({ '/in/big.bin': new Uint8Array(5000) })
    const failure = await failureOf(
      sftpRequest(
        session,
        { kind: 'download', remote: '/in/big.bin', maxBytes: 4096 },
        { sent: false }
      )
    )
    expect(failure.stage).toBe('too-large')
  })
})

describe('sftpRequest: list', () => {
  test('a name longer than 1,024 characters is skipped', async () => {
    const { session } = fakeSession(
      {},
      { batches: [[entry('.'), entry('a.csv'), entry('x'.repeat(1025)), entry('b.csv')]] }
    )
    const answer = await sftpRequest(
      session,
      { kind: 'list', remote: '/in', maxScanned: 100 },
      { sent: false }
    )
    if (answer.kind !== 'listed') throw new Error('not a listing')
    expect(answer.entries.map((listed) => listed.name)).toEqual(['a.csv', 'b.csv'])
    expect(answer.cut).toBe(false)
  })

  test('a directory past 8 MiB of names stops there and says it cut', async () => {
    const page = Array.from({ length: 1000 }, (_, index) =>
      entry(`${String(index)}-${'n'.repeat(1000)}`)
    )
    const batches = Array.from({ length: 20 }, () => page)
    const { session } = fakeSession({}, { batches })
    const answer = await sftpRequest(
      session,
      { kind: 'list', remote: '/in', maxScanned: 1_000_000 },
      { sent: false }
    )
    if (answer.kind !== 'listed') throw new Error('not a listing')
    expect(answer.cut).toBe(true)
    expect(answer.entries.length).toBeLessThan(8400)
    expect(answer.entries.length).toBeGreaterThan(8000)
  })
})
