/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readTarEntries } from './tar-entries'

const encode = (value: string): Uint8Array => new TextEncoder().encode(value)

interface Spec {
  readonly name: string
  readonly flag?: string
  readonly mode?: number
  readonly body?: Uint8Array
  readonly prefix?: string
  readonly link?: string
}

const octal = (value: number, width: number): string =>
  `${value.toString(8).padStart(width - 1, '0')}\0`

const header = (spec: Spec, size: number): Uint8Array => {
  const block = new Uint8Array(512)
  const put = (value: string, offset: number, length: number): void => {
    block.set(encode(value).subarray(0, length), offset)
  }
  put(spec.name, 0, 100)
  put(octal(spec.mode ?? 0o644, 8), 100, 8)
  put(octal(size, 12), 124, 12)
  put('        ', 148, 8)
  put(spec.flag ?? '0', 156, 1)
  put(spec.link ?? '', 157, 100)
  put('ustar\0', 257, 6)
  put('00', 263, 2)
  put(spec.prefix ?? '', 345, 155)
  const sum = block.reduce((total, byte) => total + byte, 0)
  put(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8)
  return block
}

const tar = (specs: readonly Spec[]): Uint8Array =>
  new Uint8Array(
    Buffer.concat([
      ...specs.flatMap((spec) => {
        const body = spec.body ?? new Uint8Array()
        const padded = new Uint8Array(Math.ceil(body.byteLength / 512) * 512)
        padded.set(body)
        return [header(spec, body.byteLength), padded]
      }),
      new Uint8Array(1024),
    ])
  )

describe('readTarEntries', () => {
  test('reads every entry with its type, mode and body, in archive order', () => {
    const entries = readTarEntries(
      tar([
        { name: 'public/robots.txt', body: encode('User-agent: *\n') },
        { name: 'public/', flag: '5', mode: 0o755 },
        { name: 'public/passwd', flag: '2', link: '/etc/passwd' },
        { name: 'public/copy', flag: '1', link: 'public/robots.txt' },
        { name: 'seed/pipe', flag: '6' },
        { name: 'public/null', flag: '3' },
        { name: 'public/disk', flag: '4' },
        { name: 'public/odd', flag: 'Z' },
        { name: 'public/run.sh', mode: 0o4755, body: encode('#!/bin/sh\n') },
      ])
    )
    expect(entries?.map(({ path, type, mode }) => [path, type, mode])).toEqual([
      ['public/robots.txt', 'file', 0o644],
      ['public', 'directory', 0o755],
      ['public/passwd', 'symlink', 0o644],
      ['public/copy', 'hardlink', 0o644],
      ['seed/pipe', 'fifo', 0o644],
      ['public/null', 'char-device', 0o644],
      ['public/disk', 'block-device', 0o644],
      ['public/odd', 'other', 0o644],
      ['public/run.sh', 'file', 0o4755],
    ])
    expect(new TextDecoder().decode(entries?.[0]?.bytes)).toBe('User-agent: *\n')
  })

  test('joins the ustar prefix, and reads a pax path or a GNU long name over 100 bytes', () => {
    const long = `public/${'a'.repeat(120)}.txt`
    const pax = encode(`${String(long.length + 9)} path=${long}\n`)
    const entries = readTarEntries(
      tar([
        { name: 'robots.txt', prefix: 'public', body: encode('x') },
        { name: 'PaxHeaders/x', flag: 'x', body: pax },
        { name: 'truncated', body: encode('pax') },
        { name: '././@LongLink', flag: 'L', body: encode(`${long}\0`) },
        { name: 'truncated', body: encode('gnu') },
        { name: 'pax_global_header', flag: 'g', body: encode('20 comment=ignored\n') },
        { name: 'public/last.txt', body: encode('last') },
      ])
    )
    expect(entries?.map((entry) => entry.path)).toEqual([
      'public/robots.txt',
      long,
      long,
      'public/last.txt',
    ])
  })

  test('refuses bytes that are not a tar: a broken checksum, a short body, too few bytes', () => {
    const good = tar([{ name: 'public/a.txt', body: encode('hello') }])
    const corrupt = new Uint8Array(good)
    corrupt[10] = 0x41
    expect(readTarEntries(corrupt)).toBeUndefined()
    expect(readTarEntries(good.subarray(0, 512))).toBeUndefined()
    expect(readTarEntries(encode('<html>Access denied</html>'))).toBeUndefined()
  })

  test('reads a long archive without running out of stack', () => {
    const specs = Array.from({ length: 5000 }, (_, index) => ({
      name: `public/${String(index)}.txt`,
    }))
    expect(readTarEntries(tar(specs))).toHaveLength(5000)
  })

  test('reads 80,000 entries in linear time and constant stack', () => {
    // Past the depth where a non-tail recursion overflows, and large enough
    // that a walk copying the list per entry blows the test timeout.
    const count = 80_000
    const one = header({ name: 'a.txt' }, 0)
    const archive = new Uint8Array((count + 2) * 512)
    Array.from({ length: count }, (_, index) => index * 512).forEach((offset) => {
      archive.set(one, offset)
    })
    expect(readTarEntries(archive)).toHaveLength(count)
  })
})
