/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  isPublicDirOptOut,
  missingNamedPublicDir,
  parseBooleanEnv,
  resolveDefaultPublicDir,
  resolveProjectRoot,
} from './option-parsing'

const scratchDirs: string[] = []

/** A fresh directory holding the given relative files (empty contents). */
const scratch = (files: readonly string[]): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-option-parsing-'))
  scratchDirs.splice(scratchDirs.length, 0, root)
  files.forEach((file) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), '{}')
  })
  return root
}

afterEach(() => {
  scratchDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

describe('parseBooleanEnv', () => {
  test('returns true only for the exact string "true"', () => {
    expect(parseBooleanEnv('true')).toBe(true)
  })

  test('returns false only for the exact string "false"', () => {
    expect(parseBooleanEnv('false')).toBe(false)
  })

  test('returns undefined for an unrecognized non-empty string', () => {
    expect(parseBooleanEnv('yes')).toBeUndefined()
    expect(parseBooleanEnv('TRUE')).toBeUndefined()
    expect(parseBooleanEnv('1')).toBeUndefined()
  })

  test('returns undefined for undefined / empty', () => {
    expect(parseBooleanEnv(undefined)).toBeUndefined()
    expect(parseBooleanEnv('')).toBeUndefined()
  })
})

describe('isPublicDirOptOut', () => {
  test('returns true only for the exact sentinel "none"', () => {
    expect(isPublicDirOptOut('none')).toBe(true)
  })

  test('returns false for any path value, including a path literally named "./none"', () => {
    expect(isPublicDirOptOut('/var/www/public')).toBe(false)
    expect(isPublicDirOptOut('./public')).toBe(false)
    expect(isPublicDirOptOut('./none')).toBe(false)
    expect(isPublicDirOptOut('none/')).toBe(false)
  })

  test('returns false for undefined / empty / wrong-case', () => {
    expect(isPublicDirOptOut(undefined)).toBe(false)
    expect(isPublicDirOptOut('')).toBe(false)
    expect(isPublicDirOptOut('NONE')).toBe(false)
    expect(isPublicDirOptOut('None')).toBe(false)
  })
})

describe('resolveDefaultPublicDir', () => {
  test('returns undefined when no config file is provided', () => {
    // Inline schema (APP_SCHEMA=...) or missing positional → no anchor,
    // no default. The caller silently skips serving rather than guessing.
    expect(resolveDefaultPublicDir(undefined)).toBeUndefined()
    expect(resolveDefaultPublicDir('')).toBeUndefined()
  })

  test('resolves to ./public next to the config file (absolute)', () => {
    // The anchor is the config-file directory, NOT process.cwd(). The
    // returned path is absolute so downstream callers do not need to
    // re-resolve against CWD.
    const configPath = '/tmp/sovrium-app/app.yaml'
    const expected = `${dirname(resolve(configPath))}/public`
    expect(resolveDefaultPublicDir(configPath)).toBe(expected)
  })

  test('resolves to ./public next to the config file (relative input)', () => {
    // Relative input is resolved against CWD ONCE here; the consumer never
    // sees the relative form. This stabilizes the default across later cd
    // operations inside the process.
    const result = resolveDefaultPublicDir('./app.yaml')
    expect(result).toBe(`${process.cwd()}/public`)
  })

  test('preserves the directory regardless of the config file extension', () => {
    // YAML / JSON / TS / nested paths all anchor on the parent directory,
    // not the file name. This means a multi-file split (app.yaml + ./config/
    // sidecars) still serves from <repo>/public — the anchor follows the
    // ENTRY file the user passed to start, not whatever happens to be the
    // deepest $ref.
    const cases = ['/tmp/a/app.yaml', '/tmp/a/app.json', '/tmp/a/app.ts', '/tmp/a/sub/dir/app.yaml']
    for (const c of cases) {
      const result = resolveDefaultPublicDir(c)
      expect(result).toBe(`${dirname(c)}/public`)
    }
  })
})

describe('resolveProjectRoot', () => {
  test('is the config directory for a plain project', () => {
    const root = scratch(['app.json'])
    expect(resolveProjectRoot(join(root, 'app.json'))).toBe(root)
  })

  test('is the bundle root for the config entry of an unpacked bundle', () => {
    const root = scratch(['manifest.json', 'project/app.json'])
    expect(resolveProjectRoot(join(root, 'project', 'app.json'))).toBe(root)
    expect(resolveDefaultPublicDir(join(root, 'project', 'app.json'))).toBe(join(root, 'public'))
  })

  test('stays on the config directory when no manifest.json sits at the root', () => {
    const root = scratch(['project/app.json'])
    expect(resolveProjectRoot(join(root, 'project', 'app.json'))).toBe(join(root, 'project'))
  })

  test('stays on the config directory when the file is not the bundle config entry', () => {
    const root = scratch(['manifest.json', 'project/app.yaml', 'config/app.json'])
    expect(resolveProjectRoot(join(root, 'project', 'app.yaml'))).toBe(join(root, 'project'))
    expect(resolveProjectRoot(join(root, 'config', 'app.json'))).toBe(join(root, 'config'))
  })
})

describe('missingNamedPublicDir', () => {
  test('is undefined when nothing is named, or serving is opted out', () => {
    expect(missingNamedPublicDir(undefined)).toBeUndefined()
    expect(missingNamedPublicDir('')).toBeUndefined()
    expect(missingNamedPublicDir('none')).toBeUndefined()
  })

  test('is undefined when the named directory exists', () => {
    const root = scratch([])
    expect(missingNamedPublicDir(root)).toBeUndefined()
  })

  test('is the resolved path when the named directory is absent, or is a file', () => {
    const root = scratch(['site.css'])
    expect(missingNamedPublicDir(join(root, 'never-built'))).toBe(join(root, 'never-built'))
    expect(missingNamedPublicDir(join(root, 'site.css'))).toBe(join(root, 'site.css'))
  })
})
