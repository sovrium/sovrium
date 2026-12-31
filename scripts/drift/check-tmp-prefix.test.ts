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
import { findUnprefixed, runTmpPrefixDrift } from './check-tmp-prefix'

const root = mkdtempSync(join(tmpdir(), 'sovrium-tmp-prefix-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const write = (name: string, text: string): string => {
  const path = join(root, name)
  mkdirSync(root, { recursive: true })
  writeFileSync(path, text)
  return path
}

describe('findUnprefixed', () => {
  test('flags an unprefixed name under tmpdir(), with its line', () => {
    const findings = findUnprefixed(
      'a.test.ts',
      "import { x } from 'y'\nconst d = mkdtempSync(join(tmpdir(), 'capture-console-'))\n"
    )
    expect(findings).toEqual([
      {
        file: 'a.test.ts',
        line: 2,
        call: "mkdtempSync(join(tmpdir(), 'capture-console-'))",
      },
    ])
  })

  test('accepts a prefixed string, a prefixed template, and os.tmpdir()', () => {
    const text = [
      "mkdtempSync(join(tmpdir(), 'sovrium-a-'))",
      'await mkdtemp(join(tmpdir(), `sovrium-${id}-`))',
      "fs.mkdtempSync(path.join(os.tmpdir(), 'sovrium-b-'))",
      'mkdtempSync(`${tmpdir()}/sovrium-c-`)',
    ].join('\n')
    expect(findUnprefixed('b.ts', text)).toEqual([])
  })

  test('refuses a name it cannot read and a template with no literal head', () => {
    const text = [
      'await mkdtemp(join(tmpdir(), prefix))',
      'await mkdtemp(join(tmpdir(), `${prefix}-`))',
      'mkdtempSync(`${tmpdir()}/x-`)',
    ].join('\n')
    expect(findUnprefixed('c.ts', text).map((f) => f.line)).toEqual([1, 2, 3])
  })

  test('ignores a directory nested under another one and a call in a comment', () => {
    const text = [
      "await mkdtemp(join(runDir, 'db-'))",
      "// mkdtempSync(join(tmpdir(), 'x-'))",
    ].join('\n')
    expect(findUnprefixed('d.ts', text)).toEqual([])
  })
})

describe('runTmpPrefixDrift', () => {
  test('fails on the files given and names each call', () => {
    const bad = write('bad.test.ts', "mkdtempSync(join(tmpdir(), 'sweep-test-'))\n")
    const good = write('good.test.ts', "mkdtempSync(join(tmpdir(), 'sovrium-sweep-test-'))\n")
    const outcome = runTmpPrefixDrift({ files: [bad, good] })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain("join(tmpdir(), 'sweep-test-')")
    expect(outcome.report).not.toContain('sovrium-sweep-test-')
  })

  test('passes on the real tree', () => {
    expect(runTmpPrefixDrift()).toEqual({ ok: true, report: '' })
  }, 60_000)
})
