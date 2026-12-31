/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { classifyKeyReadError, isRootSecretConfigured } from './root-secret'

const errno = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: failed`), { code })

describe('classifyKeyReadError', () => {
  test('a missing key file or a missing parent is absent', () => {
    expect(classifyKeyReadError(errno('ENOENT'))).toBe('absent')
  })

  test('a data directory path running through a regular file is absent', () => {
    expect(classifyKeyReadError(errno('ENOTDIR'))).toBe('absent')
  })

  test('an existing key that cannot be read is unreadable, never replaced', () => {
    expect(classifyKeyReadError(errno('EACCES'))).toBe('unreadable')
    expect(classifyKeyReadError(errno('EISDIR'))).toBe('unreadable')
    expect(classifyKeyReadError(errno('EIO'))).toBe('unreadable')
  })

  test('a failure carrying no errno is unreadable', () => {
    expect(classifyKeyReadError(new Error('unknown'))).toBe('unreadable')
  })
})

const modeOf = (path: string): number => statSync(path).mode & 0o777

/**
 * Provision the key in a fresh process (the resolution is memoized per
 * process), with `dataDir` as the data directory and no key in the env.
 */
const provisionIn = (dataDir: string, cwd: string): void => {
  const env: Record<string, string | undefined> = {
    ...process.env,
    SOVRIUM_DATA_DIR: dataDir,
    SOVRIUM_ENCRYPTION_KEY: undefined,
  }
  const script = `import { provisionRootSecret } from ${JSON.stringify(join(import.meta.dir, 'root-secret.ts'))}
provisionRootSecret()`
  const result = Bun.spawnSync([process.execPath, '-e', script], { cwd, env })
  expect(result.exitCode).toBe(0)
}

describe.if(process.platform !== 'win32')('the data directory the key provisions', () => {
  let root = ''

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sovrium-root-secret-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('a missing data directory is created 0700 by the first key written into it', () => {
    const dataDir = join(root, 'data')
    provisionIn(dataDir, root)
    expect(modeOf(dataDir)).toBe(0o700)
    expect(modeOf(join(dataDir, 'encryption-key'))).toBe(0o600)
  })

  test('a data directory an earlier version left 0755 is tightened at provisioning', () => {
    const dataDir = join(root, 'data')
    mkdirSync(dataDir)
    chmodSync(dataDir, 0o755)
    writeFileSync(join(dataDir, 'output.css'), '')
    provisionIn(dataDir, root)
    expect(modeOf(dataDir)).toBe(0o700)
  })
})

describe('isRootSecretConfigured', () => {
  let root = ''

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sovrium-root-secret-configured-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('is true for a key in the environment, whatever the data directory holds', () => {
    const env = { SOVRIUM_ENCRYPTION_KEY: 'k', SOVRIUM_DATA_DIR: join(root, 'absent') }
    expect(isRootSecretConfigured(env)).toBe(true)
  })

  test('is true for a key file a previous run kept', () => {
    writeFileSync(join(root, 'encryption-key'), 'persisted\n')
    expect(isRootSecretConfigured({ SOVRIUM_DATA_DIR: root })).toBe(true)
  })

  test('is false with neither, and provisions nothing', () => {
    const dataDir = join(root, 'data')
    expect(isRootSecretConfigured({ SOVRIUM_DATA_DIR: dataDir })).toBe(false)
    expect(() => statSync(dataDir)).toThrow()
  })

  test('is false for a blank key file, which derives no key', () => {
    writeFileSync(join(root, 'encryption-key'), '  \n')
    expect(isRootSecretConfigured({ SOVRIUM_DATA_DIR: root })).toBe(false)
  })
})
