/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { TransferFailed } from '@/application/ports/services/file-transfer'
import { ftpRequest } from './ftp-transfer'
import type { Client } from 'basic-ftp'
import type { Readable } from 'node:stream'

/** An FTP reply as basic-ftp rejects with it. */
const reply = (code: number): Error => Object.assign(new Error(String(code)), { code })

/** A fake basic-ftp client over a set of file names, every call recorded. */
const fakeClient = (
  names: readonly string[],
  options: {
    readonly failUpload?: boolean
    /** Names holding a directory: `SIZE` and `MDTM` answer 550, the listing shows them. */
    readonly directories?: readonly string[]
    /** Answer `SIZE` 502 (not implemented), as some servers do. */
    readonly noSize?: boolean
  } = {}
) => {
  const calls: string[] = []
  const sent: { chunk?: Uint8Array } = {}
  const all = [...names, ...(options.directories ?? [])]
  const client = {
    closed: false,
    size: async (path: string) => {
      calls.push(`SIZE ${path}`)
      if (options.noSize === true) throw reply(502)
      if (!names.includes(path)) throw reply(550)
      return 1
    },
    lastMod: async (path: string) => {
      calls.push(`MDTM ${path}`)
      if (!names.includes(path)) throw reply(550)
      return new Date(0)
    },
    list: async (path: string) => {
      calls.push(`LIST ${path}`)
      return all
        .filter((name) => name.slice(0, name.lastIndexOf('/')) === path)
        .map((name) => ({ name: name.slice(name.lastIndexOf('/') + 1) }))
    },
    rename: async (from: string, to: string) => {
      calls.push(`RNFR ${from} RNTO ${to}`)
    },
    remove: async (path: string) => {
      calls.push(`DELE ${path}`)
    },
    sendIgnoringError: async () => undefined,
    uploadFrom: async (source: Readable, path: string) => {
      calls.push(`STOR ${path}`)
      for await (const chunk of source) sent.chunk = chunk as Uint8Array
      if (options.failUpload === true) throw reply(452)
    },
  }
  return { client: client as unknown as Client, calls, sent }
}

const failureOf = async (run: Promise<unknown>): Promise<TransferFailed> => {
  const failure = await run.then(
    () => undefined,
    (error: unknown) => error
  )
  expect(failure).toBeInstanceOf(TransferFailed)
  return failure as TransferFailed
}

const uploadOf = (bytes: Uint8Array) => ({
  kind: 'upload' as const,
  remote: '/out/a.txt',
  temporary: '/out/a.txt.sovrium-0123456789abcdef.part',
  bytes,
  replace: false,
  createDirectories: [],
})

describe('ftpRequest: rename', () => {
  test('a taken name fails before RNFR is sent, nothing marked sent', async () => {
    const { client, calls } = fakeClient(['/in/a.txt', '/out/a.txt'])
    const progress = { sent: false }
    const failure = await failureOf(
      ftpRequest(client, { kind: 'rename', from: '/in/a.txt', to: '/out/a.txt' }, progress)
    )
    expect(failure.stage).toBe('exists')
    expect(calls).toEqual(['SIZE /out/a.txt'])
    expect(progress.sent).toBe(false)
  })

  test('a free name is asked first, then renamed', async () => {
    const { client, calls } = fakeClient(['/in/a.txt'])
    await ftpRequest(
      client,
      { kind: 'rename', from: '/in/a.txt', to: '/out/a.txt' },
      { sent: false }
    )
    expect(calls).toEqual([
      'SIZE /out/a.txt',
      'MDTM /out/a.txt',
      'LIST /out',
      'RNFR /in/a.txt RNTO /out/a.txt',
    ])
  })

  test('a directory at the new name counts as taken, found in the listing', async () => {
    const { client, calls } = fakeClient(['/in/a.txt'], { directories: ['/out/a.txt'] })
    const failure = await failureOf(
      ftpRequest(client, { kind: 'rename', from: '/in/a.txt', to: '/out/a.txt' }, { sent: false })
    )
    expect(failure.stage).toBe('exists')
    expect(calls).toEqual(['SIZE /out/a.txt', 'MDTM /out/a.txt', 'LIST /out'])
  })

  test('a server that does not implement SIZE is asked MDTM, and a free name is renamed', async () => {
    const taken = fakeClient(['/in/a.txt', '/out/a.txt'], { noSize: true })
    const failure = await failureOf(
      ftpRequest(
        taken.client,
        { kind: 'rename', from: '/in/a.txt', to: '/out/a.txt' },
        { sent: false }
      )
    )
    expect(failure.stage).toBe('exists')
    expect(taken.calls).toEqual(['SIZE /out/a.txt', 'MDTM /out/a.txt'])
    const free = fakeClient(['/in/a.txt'], { noSize: true })
    await ftpRequest(
      free.client,
      { kind: 'rename', from: '/in/a.txt', to: '/out/b.txt' },
      { sent: false }
    )
    expect(free.calls.at(-1)).toBe('RNFR /in/a.txt RNTO /out/b.txt')
  })
})

describe('ftpRequest: upload', () => {
  test('the bytes are sent as they are, not copied first', async () => {
    const bytes = new Uint8Array(4096).fill(7)
    const { client, sent } = fakeClient([])
    await ftpRequest(client, uploadOf(bytes), { sent: false })
    expect(sent.chunk?.buffer).toBe(bytes.buffer)
  })

  test('a write refused on a live connection removes the temporary file', async () => {
    const { client, calls } = fakeClient([], { failUpload: true })
    const failure = await failureOf(
      ftpRequest(client, uploadOf(new Uint8Array(8)), { sent: false })
    )
    expect(failure.message).toContain('could not be written')
    expect(calls).toContain('DELE /out/a.txt.sovrium-0123456789abcdef.part')
  })
})
