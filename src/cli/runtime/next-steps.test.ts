/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { nextSteps, shellQuote } from './next-steps'

describe('shellQuote', () => {
  test('a word of safe characters stays bare', () => {
    expect(shellQuote('my-app', 'darwin')).toBe('my-app')
    expect(shellQuote('apps/crm_v2.1', 'linux')).toBe('apps/crm_v2.1')
    expect(shellQuote('C:\\Users\\ana\\my-app', 'win32')).toBe('C:\\Users\\ana\\my-app')
  })

  test('POSIX single-quotes anything else, writing a quote as quote-escape-quote', () => {
    expect(shellQuote('projet test', 'darwin')).toBe("'projet test'")
    expect(shellQuote('$HOME', 'linux')).toBe("'$HOME'")
    expect(shellQuote("l'atelier", 'linux')).toBe("'l'\\''atelier'")
    expect(shellQuote('', 'linux')).toBe("''")
  })

  test('Windows double-quotes anything else', () => {
    expect(shellQuote('projet test', 'win32')).toBe('"projet test"')
    expect(shellQuote('100%', 'win32')).toBe('"100%"')
  })
})

describe('nextSteps', () => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-next-steps-'))
  mkdirSync(join(root, 'projet test'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('a relative folder is entered as written, quoted', () => {
    expect(nextSteps('projet test', { cwd: root, platform: 'darwin', run: 'dev' })).toEqual([
      "cd 'projet test'",
      'sovrium dev',
    ])
  })

  test('an absolute folder under the working directory is entered relatively', () => {
    const cwd = realpathSync(root)
    expect(nextSteps(join(root, 'projet test'), { cwd, platform: 'darwin', run: 'start' })).toEqual(
      ["cd 'projet test'", 'sovrium start']
    )
  })

  test('the working directory itself needs no cd, however it is spelt', () => {
    expect(nextSteps(root, { cwd: realpathSync(root), platform: 'linux', run: 'dev' })).toEqual([
      'sovrium dev',
    ])
    expect(nextSteps('.', { cwd: root, platform: 'linux', run: 'dev' })).toEqual(['sovrium dev'])
  })

  test('a folder beside the working directory is entered through ..', () => {
    const cwd = join(root, 'projet test')
    expect(nextSteps(join(root, 'elsewhere'), { cwd, platform: 'linux', run: 'dev' })).toEqual([
      'cd ../elsewhere',
      'sovrium dev',
    ])
  })
})
