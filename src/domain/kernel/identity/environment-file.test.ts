/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isEnvironmentFileName, isEnvironmentFilePath } from './environment-file'

const judged = (names: readonly string[]) => names.filter((name) => isEnvironmentFileName(name))

describe('isEnvironmentFileName', () => {
  test('counts .env and every name that starts with .env.', () => {
    const names = [
      '.env',
      '.env.local',
      '.env.development',
      '.env.production.local',
      '.env.test',
      '.env.staging',
      '.env.example.local',
    ]
    expect(judged(names)).toEqual(names)
  })

  test('leaves the three examples and every ordinary name alone', () => {
    expect(
      judged([
        '.env.example',
        '.env.sample',
        '.env.template',
        '.ENV.Example',
        '.env.example.',
        '.environment',
        '.envrc',
        '.env-notes.md',
        'env',
        'env.yaml',
        'app.env',
        'app.yaml',
        'bunfig.toml',
        '',
        '..',
      ])
    ).toEqual([])
  })

  test('ignores letter case', () => {
    const names = ['.ENV', '.Env', '.eNv.Production', '.ENV.LOCAL']
    expect(judged(names)).toEqual(names)
  })

  test('ignores dots and blanks at the end', () => {
    const names = ['.env.', '.env ', '.env. .', '.env..', '.env\t', '.env\u00A0', '.env.local. ']
    expect(judged(names)).toEqual(names)
  })

  test('ignores characters that draw nothing, wherever they are', () => {
    const names = ['.e\u200Cnv', '\uFEFF.env', '.env\u200B', '.env\u2060.local', '.en\u00ADv']
    expect(judged(names)).toEqual(names)
    expect(judged(['.env.exam\u200Dple'])).toEqual([])
  })

  test('cuts a Windows stream suffix, and a name at its NUL', () => {
    const names = ['.env::$DATA', '.env:notes', '.env.local::$DATA', '.env. ::$DATA', '.env\0.md']
    expect(judged(names)).toEqual(names)
    expect(judged(['.env.example::$DATA'])).toEqual([])
  })

  test('counts the short name Windows gives such a file, and no longer name', () => {
    expect(judged(['ENV~1', 'env~12', 'ENV~1.LOC', 'ENV~1::$DATA'])).toHaveLength(4)
    expect(judged(['env~', 'env~a', 'my-env~1', 'env~1-notes'])).toEqual([])
  })
})

describe('isEnvironmentFilePath', () => {
  test('counts an environment file in any folder, whichever way folders are separated', () => {
    for (const path of ['.env', 'apps/shop/.env.production', 'seed/.ENV', 'apps\\shop\\.env']) {
      expect(isEnvironmentFilePath(path)).toBe(true)
    }
  })

  test('counts what lies in a folder named like one', () => {
    expect(isEnvironmentFilePath('.env/readme.md')).toBe(true)
    expect(isEnvironmentFilePath('config/.env.local/app.yaml')).toBe(true)
    expect(isEnvironmentFilePath('.env.example/readme.md')).toBe(false)
  })

  test('leaves every other path alone', () => {
    for (const path of ['app.yaml', '.env.example', 'env/app.yaml', 'docs/environment.md']) {
      expect(isEnvironmentFilePath(path)).toBe(false)
    }
  })
})
