/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  hashableContent,
  isDesktopNoticesCurrent,
  parseRecordedInputs,
  shippedCrates,
} from './generate-desktop-notices'

const crate = (id: string, source: string | null = 'registry') => ({
  id,
  name: id,
  version: '1.0.0',
  license: 'MIT',
  manifest_path: `/r/${id}/Cargo.toml`,
  source,
})

describe('shippedCrates', () => {
  test('follows normal dependencies only, and drops path crates', () => {
    const metadata = {
      packages: [crate('root', null), crate('normal'), crate('build-only'), crate('local', null)],
      resolve: {
        root: 'root',
        nodes: [
          {
            id: 'root',
            deps: [
              { pkg: 'normal', dep_kinds: [{ kind: null }] },
              { pkg: 'build-only', dep_kinds: [{ kind: 'build' }] },
              { pkg: 'local', dep_kinds: [{ kind: null }] },
            ],
          },
          { id: 'normal', deps: [] },
          { id: 'build-only', deps: [] },
          { id: 'local', deps: [] },
        ],
      },
    }
    expect(shippedCrates(metadata).map((c) => c.name)).toEqual(['normal'])
  })
})

describe('parseRecordedInputs', () => {
  test('reads the input lines of a header', () => {
    const recorded = parseRecordedInputs('x\ninput: a/b.lock sha256=abc\ninput: c sha256=def\n')
    expect([...recorded]).toEqual([
      ['a/b.lock', 'abc'],
      ['c', 'def'],
    ])
  })
})

/** LF -> CRLF on every bare LF, as a `core.autocrlf=true` checkout writes it. */
const crlf = (text: string): string => text.replace(/\r?\n/g, '\r\n')
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

describe('the input hashes on a Windows (CRLF) checkout', () => {
  const packageJson =
    '{\n  "name": "sovrium-desktop",\n  "version": "1.2.3",\n  "private": true\n}\n'
  const cargoLock =
    'version = 4\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n\n' +
    '[[package]]\nname = "sovrium-desktop"\nversion = "1.2.3"\n'

  test('a plain input hashes the same CRLF as LF, and an LF input is hashed raw', () => {
    const lf = Buffer.from('export const X = 1\n')
    expect(hashableContent('desktop/bun.lock', lf)).toBe(lf)
    expect(sha(hashableContent('desktop/bun.lock', Buffer.from(crlf(lf.toString()))))).toBe(sha(lf))
  })

  test('a versioned input folds CRLF BEFORE normalising the version out', () => {
    for (const [path, text] of [
      ['desktop/package.json', packageJson],
      ['desktop/src-tauri/Cargo.lock', cargoLock],
    ] as const) {
      const fromLf = sha(hashableContent(path, Buffer.from(text)))
      expect(sha(hashableContent(path, Buffer.from(crlf(text))))).toBe(fromLf)
      // The version is still normalised out on the CRLF copy, so a release bump stays current.
      expect(sha(hashableContent(path, Buffer.from(crlf(text.replaceAll('1.2.3', '9.9.9')))))).toBe(
        fromLf
      )
    }
  })

  test('a real dependency change still moves the hash, CRLF or not', () => {
    const path = 'desktop/src-tauri/Cargo.lock'
    const moved = cargoLock.replace(
      'name = "serde"\nversion = "1.0.0"',
      'name = "serde"\nversion = "1.0.1"'
    )
    expect(sha(hashableContent(path, Buffer.from(crlf(moved))))).not.toBe(
      sha(hashableContent(path, Buffer.from(cargoLock)))
    )
  })
})

describe('isDesktopNoticesCurrent', () => {
  const rendered = 'Sovrium desktop app\ninput: a sha256=abc\n\nMIT text\n'

  test('a CRLF committed file matches its LF rendering', () => {
    expect(isDesktopNoticesCurrent(crlf(rendered), rendered)).toBe(true)
  })

  test('a moved hash still fails', () => {
    expect(isDesktopNoticesCurrent(crlf(rendered.replace('abc', 'abd')), rendered)).toBe(false)
  })
})
