/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test, expect, afterEach } from 'bun:test'
import { parseFlags } from '@/cli/runtime/flag-schema'
import { updateFlags } from './update'
import { lookupFailure } from './update-read-failure'
import { replaceBinary, replaceFailure, stagingPathFor } from './update-replace'

/** A Node-style filesystem error, as `copyFile` and `rename` reject with. */
const fsError = (code: string, message: string): Error =>
  Object.assign(new Error(message), { code })

describe('replacing the binary', () => {
  test('stages beside the current binary, so the final rename stays on one filesystem', () => {
    expect(stagingPathFor('/usr/local/bin/sovrium', '42')).toBe('/usr/local/bin/.sovrium-update-42')
  })

  test('a permission error names the directory and offers sudo or a user-owned reinstall', () => {
    const failure = replaceFailure(
      fsError('EACCES', "EACCES: permission denied, copyfile '…'"),
      '/usr/local/bin/sovrium'
    )
    expect(failure.headline).toBe('Cannot write to /usr/local/bin. Nothing was replaced.')
    expect(failure.guidance).toContain('sudo sovrium update')
    expect(failure.guidance).toContain('https://sovrium.com/install')
  })

  test('EPERM is treated as a permission error too', () => {
    expect(
      replaceFailure(fsError('EPERM', 'operation not permitted'), '/opt/bin/sovrium').headline
    ).toBe('Cannot write to /opt/bin. Nothing was replaced.')
  })

  test('any other error surfaces its own message, and still says nothing was replaced', () => {
    const failure = replaceFailure(fsError('ENOSPC', 'no space left on device'), '/x/sovrium')
    expect(failure.headline).toBe('Could not replace /x/sovrium. Nothing was replaced.')
    expect(failure.detail).toEqual(['no space left on device'])
  })

  test('a thrown non-Error is still described', () => {
    expect(replaceFailure('boom', '/x/sovrium').detail).toEqual(['boom'])
  })

  describe('replaceBinary', () => {
    const dirs: string[] = []
    const scratch = async (): Promise<string> => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-update-test-'))
      dirs.push(dir)
      return dir
    }

    afterEach(async () => {
      await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
    })

    test('swaps the new binary in, executable, with nothing left staged', async () => {
      const source = await scratch()
      const install = await scratch()
      await writeFile(join(source, 'sovrium'), 'new')
      await writeFile(join(install, 'sovrium'), 'old')
      const prepared: string[] = []

      const failure = await replaceBinary(
        join(source, 'sovrium'),
        join(install, 'sovrium'),
        '7',
        (staged) => {
          prepared.push(staged)
        }
      )

      expect(failure).toBeUndefined()
      expect(prepared).toEqual([join(install, '.sovrium-update-7')])
      expect(await readFile(join(install, 'sovrium'), 'utf8')).toBe('new')
      expect((await stat(join(install, 'sovrium'))).mode & 0o111).not.toBe(0)
      expect(await readdir(install)).toEqual(['sovrium'])
    })

    test('returns the error, removes the staged copy and leaves the current binary alone', async () => {
      const source = await scratch()
      const install = await scratch()
      await writeFile(join(source, 'sovrium'), 'new')
      await writeFile(join(install, 'sovrium'), 'old')

      // The staged copy succeeds; the swap is what fails, from inside `prepare`.
      const failure = await replaceBinary(
        join(source, 'sovrium'),
        join(install, 'sovrium'),
        '8',
        () => {
          throw fsError('EACCES', 'permission denied')
        }
      )

      expect((failure as { readonly code?: string }).code).toBe('EACCES')
      expect(await readFile(join(install, 'sovrium'), 'utf8')).toBe('old')
      expect(await readdir(install)).toEqual(['sovrium'])
    })

    test('a missing source is reported, not thrown', async () => {
      const install = await scratch()

      const failure = await replaceBinary(
        join(install, 'does-not-exist'),
        join(install, 'sovrium'),
        '9'
      )

      expect((failure as { readonly code?: string }).code).toBe('ENOENT')
      expect(await readdir(install)).toEqual([])
    })
  })
})

describe('wording a failed newest-release read', () => {
  test('a rate limit names its reset time and the token variable', () => {
    const failure = lookupFailure({ kind: 'rate-limited', reset: undefined })
    expect(failure.headline).toBe('GitHub API rate limit reached. Nothing was replaced.')
    expect(failure.guidance).toContain('GITHUB_TOKEN')
    expect(lookupFailure({ kind: 'http', status: 502 }).headline).toContain('HTTP 502')
  })

  test('an unreadable reply names its status and content type, never the network', () => {
    const failure = lookupFailure({
      kind: 'unreadable',
      status: 200,
      contentType: 'text/html; charset=utf-8',
    })
    expect(failure.headline).toBe(
      'The GitHub releases API answered HTTP 200 with an unreadable reply (content type text/html; charset=utf-8). Nothing was replaced.'
    )
    expect(`${failure.headline} ${failure.guidance}`).not.toMatch(
      /could not reach|check your network/i
    )
  })
})

/** The flags of `sovrium update` followed by `argv`, as the command reads them. */
const flagsOf = (...argv: readonly string[]) => parseFlags(updateFlags, ['update', ...argv])

describe('reading the flags of the check', () => {
  test('--check counts in any spelling, so an update is never installed in its place', () => {
    for (const spelling of ['--check', '--check=true', '--check=false', '--check=']) {
      expect(flagsOf(spelling).check.given).toBe(true)
    }
    expect(flagsOf('--insecure-skip-checksum').check.given).toBe(false)
    expect(flagsOf().check.given).toBe(false)
  })

  test('--json counts in any spelling, so an update is never installed in its place', () => {
    expect(flagsOf('--json').json.given).toBe(true)
    expect(flagsOf('--json=true').json.given).toBe(true)
    expect(flagsOf('--check').json.given).toBe(false)
  })

  test('--latest takes its version after a space or an equals sign', () => {
    const version = { given: true, value: '0.51.0' }
    expect(flagsOf('--check', '--latest', '0.51.0').latest).toEqual(version)
    expect(flagsOf('--check', '--latest=0.51.0').latest).toEqual(version)
    expect(flagsOf('--check', '--latest', '--json').latest).toEqual({ given: true })
  })
})
